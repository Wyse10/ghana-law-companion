import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import numpy as np
from langchain_core.language_models.fake_chat_models import FakeListChatModel

from src.eval.eval import calculate_mrr, calculate_ndcg
from src.ingestion.legal_chunker import (
    split_article_body,
    split_statute_section_body,
    validate_constitution_chunks,
    validate_legal_chunks,
)
from src.rag.generator import (
    build_rag_prompt,
    parse_generated_answer,
    summarize_conversation,
    trim_contexts_to_budget,
    validate_answer_citations,
)
from src.schemas import LegalAnswer, LegalChunk, TestQuestion, VectorSearchResult
from src.vectorstore.retriever import retrieve_relevant_context
from src.vectorstore.store import LocalVectorStore


def make_chunk(article: str = "1", text: str = "Valid constitutional text") -> LegalChunk:
    return LegalChunk.model_validate(
        {
            "text": text,
            "metadata": {
                "chapter_number": "1",
                "chapter_title": "The Constitution",
                "article_number": article,
                "article_title": "Test article",
                "page": 1,
                "cross_references": [],
                "source": "test.pdf",
            },
        }
    )


class IngestionValidationTests(unittest.TestCase):
    def test_accepts_valid_chunks(self) -> None:
        chunks = validate_constitution_chunks([make_chunk()])
        self.assertEqual(len(chunks), 1)

    def test_rejects_duplicate_articles(self) -> None:
        with self.assertRaisesRegex(ValueError, "duplicate article metadata"):
            validate_constitution_chunks([make_chunk(), make_chunk()])

    def test_accepts_distinct_article_clauses(self) -> None:
        first = make_chunk().model_copy(
            deep=True,
            update={"metadata": make_chunk().metadata.model_copy(update={"clause_number": "1"})},
        )
        second = make_chunk().model_copy(
            deep=True,
            update={"metadata": make_chunk().metadata.model_copy(update={"clause_number": "2"})},
        )
        self.assertEqual(len(validate_constitution_chunks([first, second])), 2)

    def test_rejects_extraction_artifacts(self) -> None:
        with self.assertRaisesRegex(ValueError, "replacement characters"):
            validate_constitution_chunks([make_chunk(text="Bad\ufffdtext")])

    def test_splits_numbered_clauses_and_keeps_lettered_paragraphs(self) -> None:
        sections = split_article_body(
            [
                "Article heading",
                "**1.** First clause.",
                "- **a.** First paragraph.",
                "**2.** Second clause.",
                "- **a.** Second paragraph.",
                "**2. a.** Continued paragraph.",
            ]
        )
        self.assertEqual([clause for clause, _ in sections], [None, "1", "2"])
        self.assertIn("First paragraph", sections[1][1])
        self.assertIn("Second paragraph", sections[2][1])

    def test_splits_statute_subsections_and_keeps_paragraphs(self) -> None:
        subsections = split_statute_section_body(
            [
                "(1) The High Court shall have—",
                "(a) original jurisdiction;",
                "(1a) Recognisance is a sentence.",
                "(2) Subject to rules of court.",
            ]
        )
        self.assertEqual([sub for sub, _ in subsections], ["1", "1a", "2"])
        self.assertIn("original jurisdiction", subsections[0][1])

    def test_accepts_same_unit_numbers_across_distinct_sources(self) -> None:
        constitution_chunk = make_chunk("1")
        statute_chunk = LegalChunk.model_validate(
            {
                "text": "Courts Act Section 1 text",
                "metadata": {
                    "doc_type": "statute",
                    "document_title": "Courts Act, 1993 (Act 459)",
                    "chapter_number": "Act 459 - Part I",
                    "chapter_title": "SUPERIOR COURTS OF JUDICATURE",
                    "article_number": "1",
                    "article_title": "Composition of Supreme Court",
                    "part_number": "I",
                    "section_number": "1",
                    "page": 8,
                    "cross_references": [],
                    "source": "Courts_Act_1993_Act_459.pdf",
                },
            }
        )
        validated = validate_legal_chunks([constitution_chunk, statute_chunk])
        self.assertEqual(len(validated), 2)


class VectorStoreIntegrityTests(unittest.TestCase):
    def test_rejects_mismatched_vector_and_payload_counts(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            np.save(path / "vectors.npy", np.zeros((2, 3), dtype=np.float32))
            (path / "payloads.json").write_text(
                json.dumps([make_chunk().metadata.model_dump(mode="json")]),
                encoding="utf-8",
            )
            with self.assertRaisesRegex(ValueError, "number of vectors"):
                LocalVectorStore(directory)

    def test_rejects_query_dimension_mismatch(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            store = LocalVectorStore(directory)
            store.add([[1.0, 0.0]], [make_chunk().metadata])
            with self.assertRaisesRegex(ValueError, "dimension"):
                store.query([1.0], 1)

    def test_query_uses_cosine_similarity(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            store = LocalVectorStore(directory)
            store.add([[10.0, 0.0], [1.0, 1.0]], [make_chunk("1").metadata, make_chunk("2").metadata])
            results = store.query([1.0, 0.0], 2)
            self.assertAlmostEqual(results[0].score, 1.0)
            self.assertAlmostEqual(results[1].score, 2 ** -0.5)

    def test_rejects_zero_length_vectors(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            store = LocalVectorStore(directory)
            with self.assertRaisesRegex(ValueError, "non-zero length"):
                store.add([[0.0, 0.0]], [make_chunk().metadata])

    def test_persists_and_queries_valid_vectors(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            store = LocalVectorStore(directory)
            store.add(
                [[1.0, 0.0], [0.0, 1.0]],
                [make_chunk("1").metadata, make_chunk("2").metadata],
            )
            reloaded = LocalVectorStore(directory)
            results = reloaded.query([1.0, 0.0], 1)
            self.assertEqual(len(results), 1)
            self.assertEqual(results[0].metadata.article_number, "1")

    def test_validates_manifest_metadata(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            store = LocalVectorStore(directory)
            store.add([[1.0, 0.0]], [make_chunk().metadata])
            store.write_manifest(embedding_model="test-model")

            manifest_path = Path(directory) / "manifest.json"
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            manifest["chunk_count"] = 99
            manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

            with self.assertRaisesRegex(ValueError, "chunk count"):
                LocalVectorStore(directory)


class RetrieverDocumentFilterTests(unittest.TestCase):
    def test_document_filter_excludes_other_types_from_results(self) -> None:
        constitution = make_chunk(
            text="The Supreme Court has original constitutional jurisdiction."
        )
        statute = LegalChunk.model_validate(
            {
                "text": "The Supreme Court has original jurisdiction under the Courts Act.",
                "metadata": {
                    "doc_type": "statute",
                    "document_title": "Courts Act, 1993 (Act 459)",
                    "chapter_number": "Act 459 - Part I",
                    "chapter_title": "SUPERIOR COURTS OF JUDICATURE",
                    "article_number": "15",
                    "article_title": "Jurisdiction of High Court",
                    "section_number": "15",
                    "page": 16,
                    "cross_references": [],
                    "source": "Courts_Act_1993_Act_459.pdf",
                },
            }
        )
        payloads = [
            chunk.metadata.model_copy(update={"text": chunk.text})
            for chunk in (constitution, statute)
        ]
        vector_store = MagicMock()
        vector_store.payloads = payloads
        vector_store.query.return_value = [
            VectorSearchResult(score=0.9, metadata=payload)
            for payload in payloads
        ]
        embedding_model = MagicMock()
        embedding_model.embed.return_value = iter([np.array([0.1, 0.2])])

        with patch(
            "src.vectorstore.retriever._get_embedding_model",
            return_value=embedding_model,
        ):
            results = retrieve_relevant_context(
                query="Supreme Court original jurisdiction",
                vector_store=vector_store,
                document_type_filter="statute",
            )

        self.assertTrue(results)
        self.assertTrue(
            all(result["metadata"]["doc_type"] == "statute" for result in results)
        )


class GroundingTests(unittest.TestCase):
    def test_builds_personal_liberty_prompt_with_json_example(self) -> None:
        context = {
            "text": "Personal liberty may be restricted under Article 14.",
            "chapter_number": "5",
            "article_number": "14",
            "score": 1.0,
            "metadata": make_chunk("14").metadata.model_copy(
                update={"chapter_number": "5"}
            ).model_dump(mode="json"),
        }

        prompt = build_rag_prompt(
            "What are the personal liberty rights?",
            [context],
        )

        self.assertIn(
            '{"answer": "grounded answer text", "citations": ["Article 20(1)", "Chapter 5"]}',
            prompt,
        )

    def test_summary_is_included_as_context_not_legal_authority(self) -> None:
        prompt = build_rag_prompt(
            "Does that exception apply?",
            [],
            summary="The user asked about Article 14.",
        )

        self.assertIn("The user asked about Article 14.", prompt)
        self.assertIn("context only; not a legal authority", prompt)

    def test_prompt_keeps_history_until_the_summary_buffer_compacts_it(self) -> None:
        history = [
            {"role": "user", "content": f"Earlier question {turn}"}
            for turn in range(10)
        ]

        prompt = build_rag_prompt("Current question", [], history=history)

        self.assertIn("Earlier question 0", prompt)
        self.assertIn("Earlier question 9", prompt)

    def test_summary_model_uses_langchain_and_preserves_returned_summary(self) -> None:
        with (
            patch("src.rag.generator.GROQ_API_KEY", "test-key"),
            patch(
                "src.rag.generator.ChatOpenAI",
                return_value=FakeListChatModel(
                    responses=["The discussion concerns Article 14."]
                ),
            ),
        ):
            summary = summarize_conversation(
                "Existing discussion.",
                [{"role": "user", "content": "What does Article 14 provide?"}],
            )

        self.assertEqual(summary, "The discussion concerns Article 14.")

    def test_parses_json_generation(self) -> None:
        answer = parse_generated_answer(
            '{"answer": "Grounded answer.", "citations": ["Article 20(1)"]}'
        )
        self.assertEqual(answer.answer, "Grounded answer.")
        self.assertEqual(answer.citations, ["Article 20(1)"])

    def test_parses_fenced_json_generation(self) -> None:
        answer = parse_generated_answer(
            '```json\n{"answer": "Grounded answer.", "citations": ["Article 20"]}\n```'
        )
        self.assertEqual(answer.citations, ["Article 20"])

    def test_rejects_non_json_generation(self) -> None:
        with self.assertRaisesRegex(ValueError, "invalid JSON"):
            parse_generated_answer("依据")

    def test_context_budget_keeps_retrieved_context_bounded(self) -> None:
        context = {
            "text": "a" * 100,
            "chapter_number": "1",
            "article_number": "1",
            "score": 1.0,
            "metadata": make_chunk().metadata.model_dump(mode="json"),
        }
        trimmed = trim_contexts_to_budget([context], max_chars=20)
        self.assertEqual(len(trimmed), 1)
        self.assertIn("[context truncated]", trimmed[0]["text"])
        self.assertLessEqual(len(trimmed[0]["text"]), 40)

    def test_rejects_citation_outside_retrieved_context(self) -> None:
        answer = LegalAnswer(answer="Answer", citations=["Article 99"])
        context = {
            "text": "Source",
            "chapter_number": "1",
            "article_number": "1",
            "score": 1.0,
            "metadata": make_chunk().metadata.model_dump(mode="json"),
        }
        with self.assertRaisesRegex(ValueError, "unsupported citations"):
            validate_answer_citations(answer, [context])

    def test_accepts_citation_from_retrieved_context(self) -> None:
        answer = LegalAnswer(answer="Answer", citations=["Article 1"])
        context = {
            "text": "Source",
            "chapter_number": "1",
            "article_number": "1",
            "score": 1.0,
            "metadata": make_chunk().metadata.model_dump(mode="json"),
        }
        validated = validate_answer_citations(answer, [context])
        self.assertEqual(validated.citations, ["Article 1"])

    def test_rejects_citation_supported_only_by_summary(self) -> None:
        answer = LegalAnswer(answer="Answer", citations=["Article 99"])
        context = {
            "text": "Source",
            "chapter_number": "1",
            "article_number": "1",
            "score": 1.0,
            "metadata": make_chunk().metadata.model_dump(mode="json"),
        }

        with self.assertRaisesRegex(ValueError, "unsupported citations"):
            validate_answer_citations(answer, [context], history=[
                {"role": "assistant", "content": "Article 99 was discussed."},
            ])

    def test_accepts_citation_from_prior_assistant_citation_metadata(self) -> None:
        answer = LegalAnswer(answer="Answer", citations=["Article 99"])
        context = {
            "text": "Source",
            "chapter_number": "1",
            "article_number": "1",
            "score": 1.0,
            "metadata": make_chunk().metadata.model_dump(mode="json"),
        }

        validated = validate_answer_citations(
            answer,
            [context],
            history=[
                {
                    "role": "assistant",
                    "content": "Earlier answer.",
                    "citations": ["Article 99"],
                },
            ],
        )

        self.assertEqual(validated.citations, ["Article 99"])

    def test_accepts_abbreviated_clause_citations(self) -> None:
        answer = LegalAnswer(
            answer="Property may be compulsorily acquired subject to constitutional conditions.",
            citations=[f"Art. 20({clause})" for clause in range(1, 7)],
        )
        property_chunk = make_chunk("20").metadata.model_copy(
            update={"chapter_number": "5"}
        )
        context = {
            "text": "Compulsory acquisition of property",
            "chapter_number": "5",
            "article_number": "20",
            "score": 1.0,
            "metadata": property_chunk.model_dump(mode="json"),
        }

        validated = validate_answer_citations(answer, [context])

        self.assertEqual(len(validated.citations), 6)

    def test_accepts_chapter_citation(self) -> None:
        answer = LegalAnswer(answer="Answer", citations=["Chapter 5"])
        context = {
            "text": "Source",
            "chapter_number": "5",
            "article_number": "20",
            "score": 1.0,
            "metadata": make_chunk("20").metadata.model_copy(
                update={"chapter_number": "5"}
            ).model_dump(mode="json"),
        }

        validated = validate_answer_citations(answer, [context])

        self.assertEqual(validated.citations, ["Chapter 5"])

    def test_accepts_statute_section_and_part_citations(self) -> None:
        statute_meta = {
            "doc_type": "statute",
            "document_title": "Courts Act, 1993 (Act 459)",
            "chapter_number": "Act 459 - Part I",
            "chapter_title": "SUPERIOR COURTS OF JUDICATURE",
            "article_number": "15",
            "article_title": "Jurisdiction of High Court",
            "part_number": "I",
            "section_number": "15",
            "page": 16,
            "cross_references": [],
            "source": "Courts_Act_1993_Act_459.pdf",
        }
        context = {
            "text": "Section 15(1) High Court jurisdiction.",
            "doc_type": "statute",
            "document_title": "Courts Act, 1993 (Act 459)",
            "chapter_number": "Act 459 - Part I",
            "article_number": "15",
            "section_number": "15",
            "score": 1.0,
            "metadata": statute_meta,
        }
        answer = LegalAnswer(
            answer="The High Court has original jurisdiction in all matters.",
            citations=[
                "Section 15(1) of the Courts Act, 1993 (Act 459)",
                "Part I of Act 459",
            ],
        )

        validated = validate_answer_citations(answer, [context])
        self.assertEqual(len(validated.citations), 2)

        bad_answer = LegalAnswer(
            answer="Bad citation.",
            citations=["Section 999 of the Courts Act, 1993 (Act 459)"],
        )
        with self.assertRaisesRegex(ValueError, "unsupported citations"):
            validate_answer_citations(bad_answer, [context])


class EvaluationMetricTests(unittest.TestCase):
    def test_retrieval_metrics_use_article_and_chapter_metadata(self) -> None:
        test = TestQuestion(
            id="property",
            query="property",
            expected_chapter="5",
            expected_articles=["20"],
            ground_truth_answer="answer",
            category="rights",
        )
        matching_context = {
            "text": "This text does not contain the article label.",
            "chapter_number": "5",
            "article_number": "20",
            "score": 1.0,
            "metadata": make_chunk("20").metadata.model_copy(
                update={"chapter_number": "5"}
            ).model_dump(mode="json"),
        }
        wrong_chapter_context = {
            "text": "Article 20 appears in this text.",
            "chapter_number": "26",
            "article_number": "20",
            "score": 0.9,
            "metadata": make_chunk("20").metadata.model_dump(mode="json"),
        }

        documents = [wrong_chapter_context, matching_context]

        self.assertEqual(calculate_mrr(test, "20", documents), 0.5)
        self.assertAlmostEqual(
            calculate_ndcg(test, "20", documents),
            1 / 1.584962500721156,
        )


class PostgresVectorStoreTests(unittest.TestCase):
    def test_loads_and_queries_all_documents_when_source_sha_is_omitted(self) -> None:
        from contextlib import nullcontext
        from unittest.mock import MagicMock

        from src.vectorstore.postgres_store import PostgresVectorStore

        sample_rows = [
            {
                "doc_type": "constitution",
                "document_title": "Constitution of the Republic of Ghana, 1992",
                "chapter_number": "1",
                "chapter_title": "The Constitution",
                "article_number": "1",
                "article_title": "Supremacy",
                "clause_number": None,
                "part_number": None,
                "section_number": None,
                "subsection_number": None,
                "page": 7,
                "cross_references": [],
                "text": "Constitution Article 1 text",
                "source_name": "Ghana_1996-en.pdf",
                "score": 0.91,
            },
            {
                "doc_type": "statute",
                "document_title": "Courts Act, 1993 (Act 459)",
                "chapter_number": "Act 459 - Part I",
                "chapter_title": "SUPERIOR COURTS OF JUDICATURE",
                "article_number": "15",
                "article_title": "Jurisdiction of High Court",
                "clause_number": "1",
                "part_number": "I",
                "section_number": "15",
                "subsection_number": "1",
                "page": 16,
                "cross_references": [],
                "text": "Courts Act Section 15(1) text",
                "source_name": "Courts_Act_1993_Act_459.pdf",
                "score": 0.95,
            },
        ]

        fake_conn = MagicMock()

        def execute_side_effect(sql, params=None):
            cursor = MagicMock()
            if "SELECT id FROM documents" in sql:
                cursor.fetchall.return_value = [{"id": 1}, {"id": 2}]
            else:
                cursor.fetchall.return_value = sample_rows
            return cursor

        fake_conn.execute.side_effect = execute_side_effect
        fake_pool = MagicMock()
        fake_pool.connection.return_value = nullcontext(fake_conn)

        with patch("psycopg_pool.ConnectionPool", return_value=fake_pool):
            store = PostgresVectorStore(
                database_url="postgresql+psycopg://u:p@localhost:5432/db",
                source_sha256=None,
            )
            self.assertEqual(len(store.payloads), 2)
            self.assertEqual(store.payloads[0].doc_type, "constitution")
            self.assertEqual(store.payloads[1].doc_type, "statute")
            self.assertEqual(store.payloads[1].section_number, "15")

            results = store.query([0.1, 0.2], limit=2)
            self.assertEqual(len(results), 2)
            self.assertEqual(results[1].metadata.document_title, "Courts Act, 1993 (Act 459)")


if __name__ == "__main__":
    unittest.main()
