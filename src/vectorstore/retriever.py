from __future__ import annotations

from functools import lru_cache
import re
from typing import Any

from fastembed import TextEmbedding
from src.schemas import QueryRequest, RetrievedContext, VectorSearchResult

MODEL_NAME = "BAAI/bge-base-en-v1.5"
from .protocol import VectorStore

_STOP_WORDS = {
    "a", "about", "an", "and", "are", "as", "at", "be", "by", "can", "does",
    "for", "from", "how", "in", "is", "it", "may", "of", "on", "or", "the",
    "this", "to", "under", "was", "what", "when", "which", "who", "with",
}


def _terms(text: str) -> set[str]:
    return {
        term
        for term in re.findall(r"[a-z0-9]+", text.lower())
        if len(term) > 2 and term not in _STOP_WORDS
    }


def _build_chunk(result: VectorSearchResult) -> RetrievedContext | None:
    payload = result.metadata.model_dump(mode="json")
    text_content = payload.get("text", "")
    if not text_content:
        return None
    return RetrievedContext.model_validate(
        {
            "text": text_content,
            "doc_type": payload.get("doc_type"),
            "document_title": payload.get("document_title"),
            "chapter_number": payload.get("chapter_number"),
            "article_number": payload.get("article_number"),
            "section_number": payload.get("section_number"),
            "score": result.score,
            "metadata": payload,
        }
    )


@lru_cache(maxsize=1)
def _get_embedding_model() -> TextEmbedding:
    return TextEmbedding(model_name=MODEL_NAME)


def warm_up_embedding_model() -> None:
    """Load the embedding model before the first user query."""
    _get_embedding_model()


def retrieve_relevant_context(
    query: str,
    vector_store: VectorStore,
    top_k: int = 5,
    chapter_filter: str | None = None,
    document_type_filter: str | None = None,
) -> list[dict[str, Any]]:
    """Embed a query and retrieve matching chunks from the configured vector store."""
    request = QueryRequest(query=query)
    model = _get_embedding_model()
    query_vector = next(model.embed([request.query])).tolist()
    candidate_limit = max(top_k * 5, 50)
    semantic_results = vector_store.query(vector=query_vector, limit=candidate_limit)
    query_terms = _terms(query)
    candidates: dict[
        tuple[str, str, str, str, str], tuple[RetrievedContext, float]
    ] = {}
    semantic_scores: dict[tuple[str, str, str], float] = {}
    top_semantic_key: tuple[str, str, str, str, str] | None = None
    top_semantic_score = 0.0

    for result_index, result in enumerate(semantic_results):
        chunk = _build_chunk(result)
        if chunk is None:
            continue
        chunk_data = chunk.model_dump(mode="json")
        payload = chunk_data["metadata"]
        if chapter_filter is not None and payload.get("chapter_number") != chapter_filter:
            continue
        if (
            document_type_filter is not None
            and payload.get("doc_type", "constitution") != document_type_filter
        ):
            continue
        article_key = (
            str(payload.get("source", "")),
            str(payload.get("chapter_number", "")),
            str(payload.get("article_number", "")),
        )
        semantic_scores[article_key] = max(
            semantic_scores.get(article_key, 0.0), chunk.score
        )
        key = (
            *article_key,
            str(payload.get("clause_number", "")),
            chunk.text,
        )
        if result_index == 0:
            top_semantic_key = key
            top_semantic_score = chunk.score
        candidates[key] = (chunk, chunk.score)

    for payload_model in vector_store.payloads:
        payload = payload_model.model_dump(mode="json")
        if chapter_filter is not None and payload.get("chapter_number") != chapter_filter:
            continue
        if (
            document_type_filter is not None
            and payload.get("doc_type", "constitution") != document_type_filter
        ):
            continue
        text = str(payload.get("text", ""))
        searchable_text = (
            f"{payload.get('document_title', '')} "
            f"{payload.get('article_title', '')} "
            f"{text}"
        )
        matching_terms = len(query_terms & _terms(searchable_text))
        if not matching_terms:
            continue
        chunk = _build_chunk(
            VectorSearchResult(metadata=payload_model, score=0.0)
        )
        if chunk is None:
            continue
        article_key = (
            str(payload.get("source", "")),
            str(payload.get("chapter_number", "")),
            str(payload.get("article_number", "")),
        )
        key = (
            *article_key,
            str(payload.get("clause_number", "")),
            text,
        )
        semantic_score = semantic_scores.get(article_key, 0.0)
        candidates[key] = (chunk, semantic_score)

    key_phrases = (
        "supreme court",
        "court of appeal",
        "high court",
        "regional tribunal",
        "circuit court",
        "district court",
        "juvenile court",
        "courts act",
        "act 459",
    )
    query_lower = query.lower()
    ranked: list[tuple[float, int, RetrievedContext]] = []
    for index, (chunk, semantic_score) in enumerate(candidates.values()):
        chunk_data = chunk.model_dump(mode="json")
        meta = chunk_data["metadata"]
        searchable_text = (
            f"{meta.get('document_title', '')} "
            f"{meta.get('article_title', '')} "
            f"{chunk.text}"
        ).lower()
        title_terms = _terms(
            f"{meta.get('document_title', '')} {meta.get('article_title', '')}"
        )
        matching_terms = len(query_terms & _terms(searchable_text))
        coverage = matching_terms / max(len(query_terms), 1)
        title_coverage = len(query_terms & title_terms) / max(len(query_terms), 1)
        phrase_bonus = (
            0.15
            if any(
                phrase in query_lower and phrase in searchable_text
                for phrase in key_phrases
            )
            else 0.0
        )
        hybrid_score = (
            semantic_score
            + (0.3 * coverage)
            + (0.25 * title_coverage)
            + phrase_bonus
        )
        ranked.append((hybrid_score, -index, chunk))

    ranked.sort(reverse=True, key=lambda item: (item[0], item[1]))
    if (
        top_semantic_score < 0.74
        or top_semantic_key is None
        or top_semantic_key not in candidates
    ):
        return [chunk.model_dump(mode="json") for _, _, chunk in ranked[:top_k]]

    top_semantic_chunk = candidates[top_semantic_key][0]
    ranked = [
        item
        for item in ranked
        if (
            str(item[2].metadata.source),
            str(item[2].metadata.chapter_number),
            str(item[2].metadata.article_number),
            str(item[2].metadata.clause_number or ""),
            item[2].text,
        )
        != top_semantic_key
    ]
    return [top_semantic_chunk.model_dump(mode="json")] + [
        chunk.model_dump(mode="json") for _, _, chunk in ranked[: top_k - 1]
    ]