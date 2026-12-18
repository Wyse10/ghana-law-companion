import json
import hashlib
from pathlib import Path
from fastembed import TextEmbedding

from src.schemas import LegalChunk, validate_chunks

MODEL_NAME = "BAAI/bge-base-en-v1.5"
from .store import LocalVectorStore


def _load_cached_vectors(db_path: str) -> dict[str, list[float]]:
    """Return cached vectors keyed by chunk text when the existing store matches."""
    db_dir = Path(db_path)
    manifest_path = db_dir / "manifest.json"
    if not manifest_path.exists():
        return {}
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        if manifest.get("embedding_model") != MODEL_NAME:
            return {}
        existing = LocalVectorStore(db_path)
    except (OSError, ValueError, json.JSONDecodeError):
        return {}

    cached: dict[str, list[float]] = {}
    for idx, payload in enumerate(existing.payloads):
        text = getattr(payload, "text", None) or payload.model_dump().get("text")
        if isinstance(text, str) and idx < len(existing.vectors):
            cached[text] = existing.vectors[idx].tolist()
    return cached


def index_chunks(
    json_path: str, db_path: str = "./data/qdrant_db"
) -> LocalVectorStore:
    with open(json_path, "r", encoding="utf-8") as f:
        chunks = json.load(f)

    validated_chunks = validate_chunks(chunks)
    documents = [chunk.text for chunk in validated_chunks]
    payloads = [
        {**chunk.metadata.model_dump(mode="json"), "text": chunk.text}
        for chunk in validated_chunks
    ]

    cached_vectors = _load_cached_vectors(db_path)
    missing_indices = [
        idx for idx, text in enumerate(documents) if text not in cached_vectors
    ]
    print(
        f"Indexing {len(chunks)} chunks locally "
        f"(reusing {len(documents) - len(missing_indices)} cached, "
        f"embedding {len(missing_indices)} new)...",
        flush=True,
    )

    vectors: list[list[float] | None] = [
        cached_vectors.get(text) for text in documents
    ]
    if missing_indices:
        model = TextEmbedding(model_name=MODEL_NAME)
        batch_size = 16
        for start in range(0, len(missing_indices), batch_size):
            batch_ids = missing_indices[start : start + batch_size]
            batch_texts = [documents[i] for i in batch_ids]
            batch_vecs = [
                vector.tolist()
                for vector in model.embed(batch_texts, batch_size=batch_size)
            ]
            for idx, vec in zip(batch_ids, batch_vecs):
                vectors[idx] = vec
            done = min(start + len(batch_ids), len(missing_indices))
            print(
                f"Embedded {done}/{len(missing_indices)} new chunks...",
                flush=True,
            )

    final_vectors = [vec for vec in vectors if vec is not None]
    store = LocalVectorStore(db_path)
    store.reset()
    store.add(final_vectors, payloads)
    source_hash = hashlib.sha256(Path(json_path).read_bytes()).hexdigest()
    store.write_manifest(
        embedding_model=MODEL_NAME,
        source_sha256=source_hash,
    )

    print("Indexing complete!", flush=True)
    return store
