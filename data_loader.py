from __future__ import annotations

import json
import os

from src.config import (
    COMBINED_CHUNKS_PATH,
    COURTS_ACT_CHUNKS_PATH,
    COURTS_ACT_MD_PATH,
    COURTS_ACT_PDF_PATH,
    DEFAULT_MD_PATH,
    DEFAULT_PDF_PATH,
    KNOWLEDGE_BASE_DIR,
    PROCESSED_CHUNKS_PATH,
    VECTOR_DB_PATH,
)
from src.ingestion.legal_chunker import (
    fetch_documents,
    process_constitution_rag,
    process_statute_rag,
    validate_legal_chunks,
)
from src.ingestion.pdf_converter import (
    convert_pdf_to_markdown,
    extract_markdown_chapters,
)
from src.schemas import validate_chunks
from src.vectorstore.embedder import index_chunks
from src.vectorstore.store import init_vector_store


def load_and_index_data() -> None:
    """Convert, chunk, embed, and index the constitution and statutes for querying."""
    print("--- Starting one-time Legal RAG data loading ---")

    os.makedirs(os.path.dirname(DEFAULT_MD_PATH), exist_ok=True)
    os.makedirs(os.path.dirname(PROCESSED_CHUNKS_PATH), exist_ok=True)

    if not os.path.exists(DEFAULT_PDF_PATH):
        raise FileNotFoundError(
            f"Raw PDF file not found at '{DEFAULT_PDF_PATH}'. "
            "Place Ghana_1996-en.pdf in data/raw/ and try again."
        )

    print("\n1. Converting Constitution PDF to Markdown...")
    markdown_text = convert_pdf_to_markdown(DEFAULT_PDF_PATH, DEFAULT_MD_PATH)
    print(f"Full Markdown file generated at: '{DEFAULT_MD_PATH}'.")

    print("\n2. Extracting Constitution chapters...")
    chapters = extract_markdown_chapters(markdown_text)
    chapters_dir = os.path.join(os.path.dirname(DEFAULT_MD_PATH), "chapters")
    os.makedirs(chapters_dir, exist_ok=True)
    for chapter_number, chapter_text in chapters.items():
        chapter_path = os.path.join(
            chapters_dir, f"chapter_{chapter_number:02d}.md"
        )
        with open(chapter_path, "w", encoding="utf-8") as chapter_file:
            chapter_file.write(chapter_text + "\n")
    print(f"Extracted {len(chapters)} chapters into '{chapters_dir}'.")

    print("\n3. Loading Markdown source documents...")
    documents = fetch_documents(KNOWLEDGE_BASE_DIR)
    print(f"Loaded {len(documents)} documents from '{KNOWLEDGE_BASE_DIR}'.")

    print("\n4. Preparing structural legal chunks...")
    try:
        constitution_chunks = validate_legal_chunks(
            process_constitution_rag(DEFAULT_PDF_PATH)
        )
    except ValueError as error:
        if not os.path.exists(PROCESSED_CHUNKS_PATH):
            raise
        print(
            "Warning: fresh Constitution PDF validation failed "
            f"({str(error).splitlines()[0]}); reusing existing verified "
            f"chunks from '{PROCESSED_CHUNKS_PATH}'."
        )
        with open(PROCESSED_CHUNKS_PATH, "r", encoding="utf-8") as json_file:
            raw_existing = json.load(json_file)
        constitution_chunks = [
            chunk
            for chunk in validate_chunks(raw_existing)
            if (chunk.metadata.doc_type or "constitution") == "constitution"
        ]
    print(f"Constitution chunks ready: {len(constitution_chunks)}")

    legal_chunks = list(constitution_chunks)
    if os.path.exists(COURTS_ACT_PDF_PATH):
        print("\n4b. Processing Courts Act, 1993 (Act 459)...")
        courts_act_chunks = validate_legal_chunks(
            process_statute_rag(
                COURTS_ACT_PDF_PATH,
                document_title="Courts Act, 1993 (Act 459)",
                act_number="Act 459",
                md_out_path=COURTS_ACT_MD_PATH,
            )
        )
        with open(COURTS_ACT_CHUNKS_PATH, "w", encoding="utf-8") as json_file:
            json.dump(
                [chunk.model_dump(mode="json") for chunk in courts_act_chunks],
                json_file,
                indent=2,
                ensure_ascii=False,
            )
        print(
            f"Courts Act (Act 459) chunks generated: {len(courts_act_chunks)} "
            f"(saved to '{COURTS_ACT_CHUNKS_PATH}')"
        )
        legal_chunks.extend(courts_act_chunks)
    else:
        print(
            f"\n4b. Skipping Courts Act (not found at '{COURTS_ACT_PDF_PATH}')."
        )

    print(f"Total structural chunks combined: {len(legal_chunks)}")

    print(f"\n5. Saving combined chunks to '{COMBINED_CHUNKS_PATH}'...")
    with open(COMBINED_CHUNKS_PATH, "w", encoding="utf-8") as json_file:
        json.dump(
            [chunk.model_dump(mode="json") for chunk in legal_chunks],
            json_file,
            indent=2,
            ensure_ascii=False,
        )

    print("\n6. Embedding and indexing chunks...")
    vector_store = index_chunks(
        json_path=COMBINED_CHUNKS_PATH,
        db_path=VECTOR_DB_PATH,
    )
    print(f"Indexed point count: {len(vector_store.payloads)}")
    print("\nData loading complete. You can now run main.py.")


if __name__ == "__main__":
    load_and_index_data()
