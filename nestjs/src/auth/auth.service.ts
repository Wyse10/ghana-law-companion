import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { PoolClient } from "pg";
import { DatabaseService } from "./database.service";
import { EmailService } from "./email.service";
import { createOpaqueToken, hashPassword, hashToken, verifyPassword } from "./password";

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
}

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
  citations: string[];
  timestamp: number;
}

export interface UserConversation {
  session_id: string;
  title: string;
  created_at: Date;
  updated_at: Date;
  message_count: number;
}

interface AccountRow extends AuthUser {
  password_hash: string | null;
  google_subject: string | null;
  email_verified: boolean;
}

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
}

interface GoogleProfile {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly database: DatabaseService,
    private readonly email: EmailService,
  ) {}

  get appOrigin(): string {
    const port = process.env.PORT || "3000";
    return (process.env.APP_ORIGIN || `http://localhost:${port}`).replace(/\/$/, "");
  }

  get googleSignInEnabled(): boolean {
    return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  }

  async register(email: string, password: string): Promise<{ message: string }> {
    this.email.assertConfigured();
    const passwordHash = await hashPassword(password);
    const result = await this.database.query<AccountRow>(
      `INSERT INTO app_users (email, password_hash)
       VALUES ($1, $2)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, email, name, password_hash, google_subject, email_verified`,
      [this.normalizeEmail(email), passwordHash],
    );
    const account = result.rows[0];
    if (!account) {
      return {
        message:
          "If an account can be created for this address, a verification email will be sent.",
      };
    }

    try {
      await this.issueEmailToken(account.id, "verify_email", 24);
      return {
        message:
          "If an account can be created for this address, a verification email will be sent.",
      };
    } catch (error) {
      await this.database.query(
        `DELETE FROM app_users
         WHERE id = $1 AND email_verified = FALSE AND google_subject IS NULL`,
        [account.id],
      );
      throw error;
    }
  }

  async login(email: string, password: string): Promise<{ user: AuthUser; token: string }> {
    const result = await this.database.query<AccountRow>(
      `SELECT id, email, name, password_hash, google_subject, email_verified
       FROM app_users WHERE email = $1`,
      [this.normalizeEmail(email)],
    );
    const account = result.rows[0];
    if (!account?.password_hash || !(await verifyPassword(password, account.password_hash))) {
      throw new UnauthorizedException("Email or password is incorrect.");
    }
    if (!account.email_verified) {
      throw new UnauthorizedException("Verify your email address before signing in.");
    }
    const token = await this.createSession(account.id);
    return { user: this.publicUser(account), token };
  }

  async logout(token: string | undefined): Promise<void> {
    if (token) {
      await this.database.query(
        "DELETE FROM auth_sessions WHERE token_hash = $1",
        [hashToken(token)],
      );
    }
  }

  async currentUser(token: string | undefined): Promise<AuthUser | null> {
    if (!token) return null;
    const result = await this.database.query<AuthUser>(
      `SELECT app_users.id, app_users.email, app_users.name
       FROM auth_sessions
       JOIN app_users ON app_users.id = auth_sessions.user_id
       WHERE auth_sessions.token_hash = $1
         AND auth_sessions.expires_at > now()
         AND app_users.email_verified = TRUE`,
      [hashToken(token)],
    );
    return result.rows[0] ?? null;
  }

  async authenticate(token: string | undefined): Promise<AuthUser> {
    const user = await this.currentUser(token);
    if (!user) throw new UnauthorizedException("Sign in to continue.");
    return user;
  }

  async resendVerification(email: string): Promise<{ message: string }> {
    this.email.assertConfigured();
    const normalizedEmail = this.normalizeEmail(email);
    const result = await this.database.query<{ id: string }>(
      `SELECT id FROM app_users
       WHERE email = $1 AND email_verified = FALSE`,
      [normalizedEmail],
    );
    if (result.rows[0]) {
      await this.issueEmailToken(result.rows[0].id, "verify_email", 24);
    }
    return { message: "If the account needs verification, an email will be sent." };
  }

  async verifyEmail(token: string): Promise<{ message: string }> {
    return this.database.transaction(async (client) => {
      const result = await client.query<{ user_id: string }>(
        `UPDATE auth_tokens
         SET used_at = now()
         WHERE token_hash = $1 AND purpose = 'verify_email'
           AND used_at IS NULL AND expires_at > now()
         RETURNING user_id`,
        [hashToken(token)],
      );
      const userId = result.rows[0]?.user_id;
      if (!userId) throw new UnauthorizedException("Verification link is invalid or expired.");
      await client.query(
        "UPDATE app_users SET email_verified = TRUE WHERE id = $1",
        [userId],
      );
      return { message: "Email verified. You can now sign in." };
    });
  }

  async requestPasswordReset(email: string): Promise<{ message: string }> {
    this.email.assertConfigured();
    const result = await this.database.query<{ id: string; email: string }>(
      "SELECT id, email FROM app_users WHERE email = $1 AND password_hash IS NOT NULL",
      [this.normalizeEmail(email)],
    );
    if (result.rows[0]) {
      await this.issueEmailToken(result.rows[0].id, "password_reset", 1);
    }
    return { message: "If an account exists, a password reset email will be sent." };
  }

  async confirmPasswordReset(
    token: string,
    password: string,
  ): Promise<{ message: string }> {
    const passwordHash = await hashPassword(password);
    await this.database.transaction(async (client) => {
      const result = await client.query<{ user_id: string }>(
        `UPDATE auth_tokens
         SET used_at = now()
         WHERE token_hash = $1 AND purpose = 'password_reset'
           AND used_at IS NULL AND expires_at > now()
         RETURNING user_id`,
        [hashToken(token)],
      );
      const userId = result.rows[0]?.user_id;
      if (!userId) throw new UnauthorizedException("Password reset link is invalid or expired.");
      await client.query(
        "UPDATE app_users SET password_hash = $1 WHERE id = $2",
        [passwordHash, userId],
      );
      await client.query("DELETE FROM auth_sessions WHERE user_id = $1", [userId]);
    });
    return { message: "Password updated. Sign in with your new password." };
  }

  async createGoogleAuthorizationUrl(state: string): Promise<string> {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      throw new ServiceUnavailableException("Google sign-in is not configured.");
    }
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: `${this.appOrigin}/api/auth/google/callback`,
      response_type: "code",
      scope: "openid email profile",
      state,
      prompt: "select_account",
    }).toString();
    return url.toString();
  }

  async completeGoogleSignIn(code: string): Promise<{ user: AuthUser; token: string }> {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      throw new ServiceUnavailableException("Google sign-in is not configured.");
    }

    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${this.appOrigin}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const tokenData = (await tokenResponse.json()) as GoogleTokenResponse;
    if (!tokenResponse.ok || !tokenData.access_token) {
      throw new UnauthorizedException("Google sign-in could not be completed.");
    }

    const profileResponse = await fetch(
      "https://openidconnect.googleapis.com/v1/userinfo",
      {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    const profile = (await profileResponse.json()) as GoogleProfile;
    if (
      !profileResponse.ok ||
      !profile.sub ||
      !profile.email ||
      profile.email_verified !== true
    ) {
      throw new UnauthorizedException("Google did not provide a verified email address.");
    }

    const user = await this.database.transaction(async (client) =>
      this.upsertGoogleAccount(client, profile),
    );
    const token = await this.createSession(user.id);
    return { user, token };
  }

  async assertConversationOwner(userId: string, sessionId: string | null | undefined): Promise<void> {
    if (!sessionId) return;
    const result = await this.database.query<{ user_id: string }>(
      "SELECT user_id FROM user_conversations WHERE session_id = $1",
      [sessionId],
    );
    if (result.rows[0]?.user_id !== userId) {
      throw new NotFoundException("Conversation not found.");
    }
  }

  async listConversations(userId: string): Promise<UserConversation[]> {
    const result = await this.database.query<UserConversation>(
      `SELECT session_id, title, created_at, updated_at,
              jsonb_array_length(history) AS message_count
       FROM user_conversations
       WHERE user_id = $1 AND jsonb_array_length(history) > 0
       ORDER BY updated_at DESC`,
      [userId],
    );
    return result.rows;
  }

  async getConversation(
    userId: string,
    sessionId: string,
  ): Promise<{
    session_id: string;
    title: string;
    summary: string;
    messages: ConversationMessage[];
    context_history: ConversationMessage[];
  }> {
    const result = await this.database.query<{
      session_id: string;
      title: string;
      summary: string;
      history: ConversationMessage[];
      context_history: ConversationMessage[];
    }>(
      `SELECT session_id, title, summary, history, context_history
       FROM user_conversations
       WHERE session_id = $1 AND user_id = $2`,
      [sessionId, userId],
    );
    const conversation = result.rows[0];
    if (!conversation) throw new NotFoundException("Conversation not found.");
    return {
      session_id: conversation.session_id,
      title: conversation.title,
      summary: conversation.summary,
      messages: conversation.history,
      context_history: conversation.context_history,
    };
  }

  async saveConversation(
    userId: string,
    sessionId: string,
    query: string,
    answer: string,
    citations: string[],
    contextHistory: ConversationMessage[],
    summary: string,
  ): Promise<void> {
    const timestamp = Date.now() / 1000;
    const newMessages: ConversationMessage[] = [
      { role: "user", content: query, citations: [], timestamp },
      { role: "assistant", content: answer, citations, timestamp },
    ];
    const result = await this.database.query(
      `INSERT INTO user_conversations (
        session_id, user_id, title, history, context_history, summary
       )
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)
       ON CONFLICT (session_id) DO UPDATE
       SET history = user_conversations.history || EXCLUDED.history,
           context_history = EXCLUDED.context_history,
           summary = EXCLUDED.summary,
           updated_at = now()
       WHERE user_conversations.user_id = EXCLUDED.user_id
       RETURNING session_id`,
      [
        sessionId,
        userId,
        query.trim().slice(0, 100),
        JSON.stringify(newMessages),
        JSON.stringify(contextHistory),
        summary,
      ],
    );
    if (result.rowCount !== 1) throw new NotFoundException("Conversation not found.");
  }

  async deleteConversation(userId: string, sessionId: string): Promise<void> {
    const result = await this.database.query(
      "DELETE FROM user_conversations WHERE session_id = $1 AND user_id = $2",
      [sessionId, userId],
    );
    if (result.rowCount !== 1) throw new NotFoundException("Conversation not found.");
  }

  private async upsertGoogleAccount(
    client: PoolClient,
    profile: GoogleProfile,
  ): Promise<AuthUser> {
    const email = this.normalizeEmail(profile.email!);
    const bySubject = await client.query<AuthUser>(
      "SELECT id, email, name FROM app_users WHERE google_subject = $1 FOR UPDATE",
      [profile.sub],
    );
    if (bySubject.rows[0]) return bySubject.rows[0];

    const byEmail = await client.query<AccountRow>(
      `SELECT id, email, name, password_hash, google_subject, email_verified
       FROM app_users WHERE email = $1 FOR UPDATE`,
      [email],
    );
    if (byEmail.rows[0]) {
      const account = byEmail.rows[0];
      if (account.google_subject) {
        throw new UnauthorizedException("This email is linked to another Google account.");
      }
      const updated = await client.query<AuthUser>(
        `UPDATE app_users
         SET google_subject = $1, email_verified = TRUE,
             name = COALESCE(name, $2)
         WHERE id = $3
         RETURNING id, email, name`,
        [profile.sub, profile.name ?? null, account.id],
      );
      return updated.rows[0];
    }

    const created = await client.query<AuthUser>(
      `INSERT INTO app_users (email, name, google_subject, email_verified)
       VALUES ($1, $2, $3, TRUE)
       RETURNING id, email, name`,
      [email, profile.name ?? null, profile.sub],
    );
    return created.rows[0];
  }

  private async createSession(userId: string): Promise<string> {
    const token = createOpaqueToken();
    await this.database.query(
      `INSERT INTO auth_sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, now() + ($3 * interval '1 second'))`,
      [hashToken(token), userId, SESSION_TTL_SECONDS],
    );
    return token;
  }

  private async issueEmailToken(
    userId: string,
    purpose: "verify_email" | "password_reset",
    ttlHours: number,
  ): Promise<void> {
    const token = createOpaqueToken();
    await this.database.query(
      "UPDATE auth_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL",
      [userId, purpose],
    );
    await this.database.query(
      `INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at)
       VALUES ($1, $2, $3, now() + ($4 * interval '1 hour'))`,
      [hashToken(token), userId, purpose, ttlHours],
    );

    const account = await this.database.query<{ email: string }>(
      "SELECT email FROM app_users WHERE id = $1",
      [userId],
    );
    const email = account.rows[0]?.email;
    if (!email) throw new NotFoundException("Account not found.");
    try {
      if (purpose === "verify_email") {
        await this.email.sendVerification(email, token);
      } else {
        await this.email.sendPasswordReset(email, token);
      }
    } catch (error) {
      await this.database.query(
        "UPDATE auth_tokens SET used_at = now() WHERE token_hash = $1",
        [hashToken(token)],
      );
      throw error;
    }
  }

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private publicUser(account: AuthUser): AuthUser {
    return { id: account.id, email: account.email, name: account.name };
  }
}
