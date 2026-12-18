from __future__ import annotations

from src.schemas import LegalChunkMetadata, VectorSearchResult


class PostgresVectorStore:
    """PostgreSQL/pgvector implementation of the vector-store protocol."""

    def __init__(
        self,
        database_url: str,
        source_sha256: str | None = None,
        min_size: int = 1,
        max_size: int = 10,
    ) -> None:
        from psycopg.rows import dict_row
        from psycopg_pool import ConnectionPool

        self._database_url = database_url.replace(
            "postgresql+psycopg://", "postgresql://"
        )
        normalized_hashes = [
            item.strip()
            for item in (source_sha256 or "").split(",")
            if item.strip() and item.strip().lower() not in {"all", "*"}
        ]
        self._source_sha256_list = normalized_hashes
        self._pool = ConnectionPool(
            conninfo=self._database_url,
            kwargs={"row_factory": dict_row},
            min_size=min_size,
            max_size=max_size,
        )
        self.payloads = self._load_payloads()

    def _document_ids(self) -> list[int]:
        with self._pool.connection() as connection:
            if self._source_sha256_list:
                rows = connection.execute(
                    "SELECT id FROM documents WHERE source_sha256 = ANY(%s) ORDER BY id",
                    (self._source_sha256_list,),
                ).fetchall()
            else:
                rows = connection.execute(
                    "SELECT id FROM documents ORDER BY id"
                ).fetchall()
        if not rows:
            raise ValueError("No PostgreSQL document matches the configured source.")
        return [int(row["id"]) for row in rows]

    def _load_payloads(self) -> list[LegalChunkMetadata]:
        document_ids = self._document_ids()
        with self._pool.connection() as connection:
            rows = connection.execute(
                """
                SELECT doc_type, document_title, chapter_number, chapter_title,
                       article_number, article_title, clause_number, part_number,
                       section_number, subsection_number, page, cross_references,
                       text, documents.source_name
                FROM document_chunks
                JOIN documents ON documents.id = document_chunks.document_id
                WHERE document_id = ANY(%s)
                ORDER BY document_id, chunk_index
                """,
                (document_ids,),
            ).fetchall()
        return [
            LegalChunkMetadata.model_validate(
                {
                    **row,
                    "source": row["source_name"],
                }
            )
            for row in rows
        ]

    def query(self, vector: list[float], limit: int) -> list[VectorSearchResult]:
        if limit < 1:
            raise ValueError("limit must be at least 1")
        document_ids = self._document_ids()
        vector_literal = "[" + ",".join(str(value) for value in vector) + "]"
        with self._pool.connection() as connection:
            rows = connection.execute(
                """
                SELECT doc_type, document_title, chapter_number, chapter_title,
                       article_number, article_title, clause_number, part_number,
                       section_number, subsection_number, page, cross_references,
                       text, documents.source_name,
                       1 - (embedding <=> %s::vector) AS score
                FROM document_chunks
                JOIN documents ON documents.id = document_chunks.document_id
                WHERE document_id = ANY(%s)
                ORDER BY embedding <=> %s::vector
                LIMIT %s
                """,
                (vector_literal, document_ids, vector_literal, limit),
            ).fetchall()
        return [
            VectorSearchResult(
                score=float(row["score"]),
                metadata=LegalChunkMetadata.model_validate(
                    {
                        **row,
                        "source": row["source_name"],
                    }
                ),
            )
            for row in rows
        ]

    def close(self) -> None:
        """Close all pooled database connections."""
        self._pool.close()
