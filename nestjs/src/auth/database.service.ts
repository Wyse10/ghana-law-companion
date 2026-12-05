import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Pool, PoolClient, QueryResult, QueryResultRow } from "pg";

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly connectionString = (
    process.env.AUTH_DATABASE_URL ??
    process.env.DATABASE_URL ??
    "postgresql://ghana_law:local-development-only@127.0.0.1:5432/ghana_law"
  ).replace(/^postgresql\+psycopg:/, "postgresql:");

  private readonly pool = new Pool({
    connectionString: this.connectionString,
  });

  async onModuleInit(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS app_users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT NOT NULL UNIQUE,
        name TEXT,
        password_hash TEXT,
        google_subject TEXT UNIQUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CHECK (password_hash IS NOT NULL OR google_subject IS NOT NULL)
      );
      ALTER TABLE app_users DROP COLUMN IF EXISTS email_verified;
      CREATE TABLE IF NOT EXISTS auth_sessions (
        token_hash CHAR(64) PRIMARY KEY,
        user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS auth_sessions_user_idx
        ON auth_sessions (user_id);
      CREATE TABLE IF NOT EXISTS auth_tokens (
        token_hash CHAR(64) PRIMARY KEY,
        user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
        purpose TEXT NOT NULL CHECK (purpose = 'password_reset'),
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      DELETE FROM auth_tokens WHERE purpose = 'verify_email';
      DO $$
      DECLARE
        purpose_constraint TEXT;
      BEGIN
        SELECT pg_get_constraintdef(oid)
        INTO purpose_constraint
        FROM pg_constraint
        WHERE conrelid = 'auth_tokens'::regclass
          AND conname = 'auth_tokens_purpose_check';
        IF purpose_constraint IS NULL THEN
          ALTER TABLE auth_tokens
            ADD CONSTRAINT auth_tokens_purpose_check
            CHECK (purpose = 'password_reset');
        ELSIF position('verify_email' IN purpose_constraint) > 0 THEN
          ALTER TABLE auth_tokens
            DROP CONSTRAINT auth_tokens_purpose_check;
          ALTER TABLE auth_tokens
            ADD CONSTRAINT auth_tokens_purpose_check
            CHECK (purpose = 'password_reset');
        END IF;
      END $$;
      CREATE INDEX IF NOT EXISTS auth_tokens_user_purpose_idx
        ON auth_tokens (user_id, purpose);
      CREATE TABLE IF NOT EXISTS user_conversations (
        session_id TEXT PRIMARY KEY,
        user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
        title TEXT NOT NULL DEFAULT 'New conversation',
        history JSONB NOT NULL DEFAULT '[]'::jsonb,
        context_history JSONB NOT NULL DEFAULT '[]'::jsonb,
        summary TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      ALTER TABLE user_conversations
        ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT 'Previous conversation';
      ALTER TABLE user_conversations
        ADD COLUMN IF NOT EXISTS history JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE user_conversations
        ADD COLUMN IF NOT EXISTS context_history JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE user_conversations
        ADD COLUMN IF NOT EXISTS summary TEXT NOT NULL DEFAULT '';
      ALTER TABLE user_conversations
        ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
      CREATE INDEX IF NOT EXISTS user_conversations_user_updated_idx
        ON user_conversations (user_id, updated_at DESC);
    `);
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }

  query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<Row>> {
    return this.pool.query<Row>(text, values);
  }

  async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await operation(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
