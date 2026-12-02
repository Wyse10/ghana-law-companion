from __future__ import annotations

from typing import Any
from uuid import UUID, uuid4

from psycopg.errors import UniqueViolation
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

from src.api.config import get_settings
from src.api.memory import ChatMessage, ConversationMemory

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS app_users (
    id UUID PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS oauth_identities (
    provider TEXT NOT NULL,
    provider_subject TEXT NOT NULL,
    user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, provider_subject)
);

CREATE TABLE IF NOT EXISTS conversations (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'New Chat',
    messages JSONB NOT NULL DEFAULT '[]'::jsonb,
    summary TEXT NOT NULL DEFAULT '',
    total_turns INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS conversations_user_updated_idx
    ON conversations (user_id, updated_at DESC);
"""


class DuplicateEmailError(ValueError):
    """Raised when an account already exists for an email address."""


class ConversationNotFoundError(LookupError):
    """Raised when a conversation does not belong to the requested account."""


class PostgresPersistence:
    """PostgreSQL account and conversation repository."""

    def __init__(
        self,
        database_url: str,
        min_size: int = 1,
        max_size: int = 10,
    ) -> None:
        connection_string = database_url.replace(
            "postgresql+psycopg://", "postgresql://"
        )
        self._pool = ConnectionPool(
            conninfo=connection_string,
            kwargs={"row_factory": dict_row},
            min_size=min_size,
            max_size=max_size,
        )

    def ensure_schema(self) -> None:
        with self._pool.connection() as connection:
            connection.execute(SCHEMA_SQL)

    def create_user(self, email: str, password_hash: str) -> dict[str, Any]:
        user_id = uuid4()
        try:
            with self._pool.connection() as connection:
                row = connection.execute(
                    """
                    INSERT INTO app_users (id, email, password_hash)
                    VALUES (%s, %s, %s)
                    RETURNING id, email, password_hash
                    """,
                    (user_id, email, password_hash),
                ).fetchone()
        except UniqueViolation as error:
            raise DuplicateEmailError("An account already exists.") from error
        if row is None:
            raise RuntimeError("Account creation returned no user.")
        return row

    def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        with self._pool.connection() as connection:
            return connection.execute(
                """
                SELECT id, email, password_hash
                FROM app_users
                WHERE email = %s
                """,
                (email,),
            ).fetchone()

    def get_user_by_id(self, user_id: str) -> dict[str, Any] | None:
        with self._pool.connection() as connection:
            return connection.execute(
                "SELECT id, email FROM app_users WHERE id = %s",
                (UUID(user_id),),
            ).fetchone()

    def get_or_create_google_user(
        self, subject: str, email: str
    ) -> dict[str, Any]:
        with self._pool.connection() as connection:
            with connection.transaction():
                identity = connection.execute(
                    """
                    SELECT app_users.id, app_users.email
                    FROM oauth_identities
                    JOIN app_users ON app_users.id = oauth_identities.user_id
                    WHERE provider = 'google' AND provider_subject = %s
                    """,
                    (subject,),
                ).fetchone()
                if identity is not None:
                    return identity

                user = connection.execute(
                    "SELECT id, email FROM app_users WHERE email = %s FOR UPDATE",
                    (email,),
                ).fetchone()
                if user is None:
                    user = connection.execute(
                        """
                        INSERT INTO app_users (id, email)
                        VALUES (%s, %s)
                        RETURNING id, email
                        """,
                        (uuid4(), email),
                    ).fetchone()
                connection.execute(
                    """
                    INSERT INTO oauth_identities
                        (provider, provider_subject, user_id)
                    VALUES ('google', %s, %s)
                    """,
                    (subject, user["id"]),
                )
                return user

    def create_conversation(self, user_id: str) -> str:
        conversation_id = uuid4()
        with self._pool.connection() as connection:
            connection.execute(
                "INSERT INTO conversations (id, user_id) VALUES (%s, %s)",
                (conversation_id, UUID(user_id)),
            )
        return str(conversation_id)

    def get_conversation(
        self, user_id: str, conversation_id: str
    ) -> dict[str, Any]:
        with self._pool.connection() as connection:
            row = connection.execute(
                """
                SELECT id, user_id, title, messages, summary, total_turns,
                       created_at, updated_at
                FROM conversations
                WHERE id = %s AND user_id = %s
                """,
                (UUID(conversation_id), UUID(user_id)),
            ).fetchone()
        if row is None:
            raise ConversationNotFoundError("Conversation not found.")
        return row

    def list_conversations(self, user_id: str) -> list[dict[str, Any]]:
        with self._pool.connection() as connection:
            return connection.execute(
                """
                SELECT id, title, summary, total_turns, created_at, updated_at
                FROM conversations
                WHERE user_id = %s
                ORDER BY updated_at DESC
                """,
                (UUID(user_id),),
            ).fetchall()

    def replace_messages(
        self,
        user_id: str,
        conversation_id: str,
        messages: list[ChatMessage],
        summary: str,
        total_turns: int,
    ) -> list[ChatMessage]:
        serialized = [message.model_dump(mode="json") for message in messages]
        with self._pool.connection() as connection:
            with connection.transaction():
                row = connection.execute(
                    """
                    UPDATE conversations
                    SET messages = %s, summary = %s, total_turns = %s,
                        updated_at = now()
                    WHERE id = %s AND user_id = %s
                    RETURNING id
                    """,
                    (
                        Jsonb(serialized),
                        summary,
                        total_turns,
                        UUID(conversation_id),
                        UUID(user_id),
                    ),
                ).fetchone()
                if row is None:
                    raise ConversationNotFoundError("Conversation not found.")
        return messages

    def add_turn(
        self,
        user_id: str,
        conversation_id: str,
        user_query: str,
        assistant_answer: str,
        citations: list[str] | None,
        max_turns: int,
        summary_max_chars: int,
    ) -> list[ChatMessage]:
        with self._pool.connection() as connection:
            with connection.transaction():
                row = connection.execute(
                    """
                    SELECT messages, summary, total_turns
                    FROM conversations
                    WHERE id = %s AND user_id = %s
                    FOR UPDATE
                    """,
                    (UUID(conversation_id), UUID(user_id)),
                ).fetchone()
                if row is None:
                    raise ConversationNotFoundError("Conversation not found.")

                messages = [
                    ChatMessage.model_validate(message)
                    for message in row["messages"]
                ]
                messages.extend(
                    [
                        ChatMessage(role="user", content=user_query),
                        ChatMessage(
                            role="assistant",
                            content=assistant_answer,
                            citations=citations or [],
                        ),
                    ]
                )
                summary = _summarize_old_messages(
                    row["summary"],
                    messages,
                    max_turns=max_turns,
                    summary_max_chars=summary_max_chars,
                )
                title = user_query[:42] + ("..." if len(user_query) > 42 else "")
                connection.execute(
                    """
                    UPDATE conversations
                    SET title = CASE
                            WHEN total_turns = 0 THEN %s
                            ELSE title
                        END,
                        messages = %s,
                        summary = %s,
                        total_turns = total_turns + 1,
                        updated_at = now()
                    WHERE id = %s AND user_id = %s
                    """,
                    (
                        title,
                        Jsonb([message.model_dump(mode="json") for message in messages]),
                        summary,
                        UUID(conversation_id),
                        UUID(user_id),
                    ),
                )
        return messages

    def delete_conversation(self, user_id: str, conversation_id: str) -> bool:
        with self._pool.connection() as connection:
            cursor = connection.execute(
                "DELETE FROM conversations WHERE id = %s AND user_id = %s",
                (UUID(conversation_id), UUID(user_id)),
            )
        return cursor.rowcount > 0

    def close(self) -> None:
        """Close the PostgreSQL connection pool."""
        self._pool.close()


def get_persistence_for_app(application: Any) -> PostgresPersistence:
    """Return the app's lazily initialized account and conversation store."""
    persistence = application.state.persistence
    if persistence is None:
        settings = get_settings()
        persistence = PostgresPersistence(
            settings.database_url,
            min_size=settings.database_pool_min_size,
            max_size=settings.database_pool_max_size,
        )
        persistence.ensure_schema()
        application.state.persistence = persistence
    return persistence


class PostgresConversationMemory(ConversationMemory):
    """Conversation-memory interface backed by account-owned PostgreSQL rows."""

    def __init__(self, persistence: PostgresPersistence, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.persistence = persistence

    def get_or_create_session(
        self, session_id: str | None = None, owner_id: str | None = None
    ) -> str:
        if owner_id is None:
            raise ValueError("An authenticated account is required.")
        if session_id:
            conversation = self.persistence.get_conversation(owner_id, session_id)
            return str(conversation["id"])
        return self.persistence.create_conversation(owner_id)

    def get_history(
        self, session_id: str, owner_id: str | None = None
    ) -> list[ChatMessage]:
        return [
            ChatMessage.model_validate(message)
            for message in self._get_conversation(owner_id, session_id)["messages"]
        ]

    def get_history_dicts(
        self, session_id: str, owner_id: str | None = None
    ) -> list[dict[str, Any]]:
        return [
            message.model_dump()
            for message in self.get_history(session_id, owner_id)
        ]

    def get_summary(
        self, session_id: str, owner_id: str | None = None
    ) -> str:
        return str(self._get_conversation(owner_id, session_id)["summary"])

    def get_turn_count(
        self, session_id: str, owner_id: str | None = None
    ) -> int:
        return int(self._get_conversation(owner_id, session_id)["total_turns"])

    def get_session_citations(
        self, session_id: str, owner_id: str | None = None
    ) -> set[str]:
        citations: set[str] = set()
        for message in self.get_history(session_id, owner_id):
            citations.update(message.citations)
        return citations

    def add_turn(
        self,
        session_id: str,
        user_query: str,
        assistant_answer: str,
        citations: list[str] | None = None,
        owner_id: str | None = None,
    ) -> list[ChatMessage]:
        if owner_id is None:
            raise ValueError("An authenticated account is required.")
        return self.persistence.add_turn(
            owner_id,
            session_id,
            user_query,
            assistant_answer,
            citations,
            self.max_turns,
            self.summary_max_chars,
        )

    def set_history(
        self,
        session_id: str,
        messages: list[ChatMessage],
        owner_id: str | None = None,
    ) -> None:
        if owner_id is None:
            raise ValueError("An authenticated account is required.")
        summary = _summarize_old_messages(
            "",
            messages,
            max_turns=self.max_turns,
            summary_max_chars=self.summary_max_chars,
        )
        self.persistence.replace_messages(
            owner_id,
            session_id,
            messages,
            summary,
            sum(1 for message in messages if message.role == "user"),
        )

    def clear_session(
        self, session_id: str, owner_id: str | None = None
    ) -> bool:
        if owner_id is None:
            raise ValueError("An authenticated account is required.")
        return self.persistence.delete_conversation(owner_id, session_id)

    def _get_conversation(
        self, owner_id: str | None, session_id: str
    ) -> dict[str, Any]:
        if owner_id is None:
            raise ValueError("An authenticated account is required.")
        return self.persistence.get_conversation(owner_id, session_id)


def _summarize_old_messages(
    _existing_summary: str,
    messages: list[ChatMessage],
    max_turns: int,
    summary_max_chars: int,
) -> str:
    max_messages = max_turns * 2
    archived = messages[:-max_messages] if len(messages) > max_messages else []
    if not archived:
        return existing_summary

    lines = ["Earlier conversation:"]
    for message in archived:
        role = "User" if message.role == "user" else "Assistant"
        lines.append(f"{role}: {message.content}")
        if message.citations:
            lines.append(f"Citations: {', '.join(message.citations)}")

    summary = "\n".join(lines)
    if len(summary) > summary_max_chars:
        prefix = "Earlier conversation (oldest details truncated):\n"
        if summary_max_chars <= len(prefix):
            return prefix[:summary_max_chars]
        return prefix + summary[-(summary_max_chars - len(prefix)) :]
    return summary
