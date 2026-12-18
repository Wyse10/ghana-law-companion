from __future__ import annotations

from collections import defaultdict
import hashlib
import json
import os
from pathlib import Path
import re

import numpy as np
import psycopg

from src.api.config import get_settings


ROOT = Path(__file__).resolve().parents[1]
VECTOR_DIR = ROOT / "data" / "qdrant_db"
DEFAULT_DATABASE_URL = (
    "postgresql://ghana_law:local-development-only@localhost:5432/ghana_law"
)
EMBEDDING_MODEL = "BAAI/bge-base-en-v1.5"

_SOURCE_VERSIONS = {
    "Ghana_1996-en.pdf": "constitution-1996",
    "Courts_Act_1993_Act_459.pdf": "courts-act-1993-act-459",
}


def _resolve_database_url() -> str:
    raw = os.getenv("DATABASE_URL") or get_settings().database_url or DEFAULT_DATABASE_URL
    return raw.replace("postgresql+psycopg://", "postgresql://")


def _source_version_for(source_path: Path) -> str:
    if source_path.name in _SOURCE_VERSIONS:
        return _SOURCE_VERSIONS[source_path.name]
    return re.sub(r"[^a-z0-9]+", "-", source_path.stem.lower()).strip("-") or "legal-document"


def _ensure_chunk_columns(cursor: psycopg.Cursor) -> None:
    cursor.execute(
        """
        ALTER TABLE document_chunks
        ADD COLUMN IF NOT EXISTS doc_type TEXT NOT NULL DEFAULT 'constitution',
        ADD COLUMN IF NOT EXISTS document_title TEXT NOT NULL DEFAULT 'Constitution of the Republic of Ghana, 1992',
        ADD COLUMN IF NOT EXISTS part_number TEXT,
        ADD COLUMN IF NOT EXISTS section_number TEXT,
        ADD COLUMN IF NOT EXISTS subsection_number TEXT
        """
    )


def migrate() -> None:
    """Copy all documents in the validated local vector index into PostgreSQL."""
    payloads = json.loads((VECTOR_DIR / "payloads.json").read_text(encoding="utf-8"))
    vectors = np.load(VECTOR_DIR / "vectors.npy", allow_pickle=False)
    if not payloads or len(payloads) != vectors.shape[0] or vectors.shape[1] != 768:
        raise ValueError("Local vector index has invalid payload or dimension counts.")

    grouped: dict[str, list[tuple[dict, np.ndarray]]] = defaultdict(list)
    for payload, vector in zip(payloads, vectors):
        grouped[str(payload["source"])].append((payload, vector))

    database_url = _resolve_database_url()
    with psycopg.connect(database_url) as connection:
        with connection.cursor() as cursor:
            _ensure_chunk_columns(cursor)
            for source_str, items in grouped.items():
                source_path = Path(source_str)
                source_hash = hashlib.sha256(source_path.read_bytes()).hexdigest()
                source_version = _source_version_for(source_path)

                cursor.execute(
                    """
                    INSERT INTO documents (source_name, source_sha256, source_version)
                    VALUES (%s, %s, %s)
                    ON CONFLICT (source_sha256) DO UPDATE
                    SET source_name = EXCLUDED.source_name,
                        source_version = EXCLUDED.source_version
                    RETURNING id
                    """,
                    (source_path.name, source_hash, source_version),
                )
                document_id = cursor.fetchone()[0]
                cursor.execute(
                    "DELETE FROM document_chunks WHERE document_id = %s",
                    (document_id,),
                )
                for index, (payload, vector) in enumerate(items):
                    cursor.execute(
                        """
                        INSERT INTO document_chunks (
                            document_id, chunk_index, text, doc_type,
                            document_title, chapter_number, chapter_title,
                            article_number, article_title, clause_number,
                            part_number, section_number, subsection_number,
                            page, cross_references, embedding_model, embedding
                        ) VALUES (
                            %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                            %s, %s, %s, %s, %s::jsonb, %s, %s
                        )
                        """,
                        (
                            document_id,
                            index,
                            payload["text"],
                            payload.get("doc_type", "constitution"),
                            payload.get(
                                "document_title",
                                "Constitution of the Republic of Ghana, 1992",
                            ),
                            payload["chapter_number"],
                            payload["chapter_title"],
                            payload["article_number"],
                            payload["article_title"],
                            payload.get("clause_number"),
                            payload.get("part_number"),
                            payload.get("section_number"),
                            payload.get("subsection_number"),
                            payload["page"],
                            json.dumps(payload.get("cross_references", [])),
                            EMBEDDING_MODEL,
                            vector.tolist(),
                        ),
                    )
                print(
                    f"Migrated {len(items)} chunks for '{source_path.name}' "
                    f"(sha256={source_hash[:12]}...)"
                )
        connection.commit()


if __name__ == "__main__":
    migrate()
