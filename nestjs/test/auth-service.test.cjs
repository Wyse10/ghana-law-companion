const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AuthService } = require("../dist/auth/auth.service");
const { hashPassword } = require("../dist/auth/password");

test("account registration creates the account without email delivery", async () => {
  const service = new AuthService(
    {
      query: async (sql, values) => {
        assert.match(sql, /INSERT INTO app_users \(email, password_hash\)/);
        assert.doesNotMatch(sql, /email_verified|auth_tokens/);
        assert.deepEqual(values[0], "person@example.com");
        return { rows: [] };
      },
    },
    {
      assertConfigured() {
        throw new Error("Signup should not require SMTP.");
      },
    },
  );

  const result = await service.register(
    "Person@Example.com",
    "correct horse battery staple",
  );

  assert.match(result.message, /sign in/);
});

test("new email accounts can sign in without verification state", async () => {
  const password = "correct horse battery staple";
  const passwordHash = await hashPassword(password);
  const service = new AuthService(
    {
      query: async (sql) => {
        if (sql.includes("FROM app_users")) {
          assert.doesNotMatch(sql, /email_verified/);
          return {
            rows: [{
              id: "user-1",
              email: "person@example.com",
              name: null,
              password_hash: passwordHash,
              google_subject: null,
            }],
          };
        }
        return { rows: [] };
      },
    },
    {},
  );

  const result = await service.login("person@example.com", password);

  assert.equal(result.user.id, "user-1");
  assert.ok(result.token);
});

test("conversation sessions cannot be accessed by another account", async () => {
  const service = new AuthService(
    {
      query: async (_sql, [sessionId]) => ({
        rows: sessionId === "owned-session" ? [{ user_id: "user-1" }] : [],
      }),
    },
    {},
  );

  await service.assertConversationOwner("user-1", "owned-session");
  await assert.rejects(
    service.assertConversationOwner("user-2", "owned-session"),
    (error) => error.getStatus() === 404,
  );
  await assert.rejects(
    service.assertConversationOwner("user-1", "unknown-session"),
    (error) => error.getStatus() === 404,
  );
});

test("conversation history is scoped to the requesting account", async () => {
  const service = new AuthService(
    {
      query: async (sql, values) => {
        assert.match(sql, /WHERE session_id = \$1 AND user_id = \$2/);
        assert.deepEqual(values, ["session-1", "user-2"]);
        return { rows: [] };
      },
    },
    {},
  );

  await assert.rejects(
    service.getConversation("user-2", "session-1"),
    (error) => error.getStatus() === 404,
  );
});

test("conversation context loads the saved summary buffer separately from transcript", async () => {
  const contextHistory = [
    { role: "user", content: "Recent question", citations: [], timestamp: 1 },
  ];
  const service = new AuthService(
    {
      query: async (sql) => {
        assert.match(sql, /SELECT session_id, title, summary, history, context_history/);
        return {
          rows: [{
            session_id: "session-1",
            title: "Conversation",
            summary: "Older discussion.",
            history: [{ role: "user", content: "Old question" }],
            context_history: contextHistory,
          }],
        };
      },
    },
    {},
  );

  const conversation = await service.getConversation("user-1", "session-1");

  assert.deepEqual(conversation.messages, [
    { role: "user", content: "Old question" },
  ]);
  assert.deepEqual(conversation.context_history, contextHistory);
  assert.equal(conversation.summary, "Older discussion.");
});

test("conversation lists query only the signed-in account", async () => {
  const service = new AuthService(
    {
      query: async (sql, values) => {
        assert.match(sql, /WHERE user_id = \$1 AND jsonb_array_length\(history\) > 0/);
        assert.deepEqual(values, ["user-2"]);
        return { rows: [] };
      },
    },
    {},
  );

  assert.deepEqual(await service.listConversations("user-2"), []);
});

test("conversation saves append messages only for the owning account", async () => {
  let savedValues;
  const service = new AuthService(
    {
      query: async (sql, values) => {
        assert.match(sql, /history = user_conversations\.history \|\| EXCLUDED\.history/);
        assert.match(sql, /WHERE user_conversations\.user_id = EXCLUDED\.user_id/);
        savedValues = values;
        return { rowCount: 1 };
      },
    },
    {},
  );

  await service.saveConversation(
    "user-1",
    "session-1",
    "Question",
    "Answer",
    ["Article 14"],
    [{ role: "user", content: "Question", citations: [], timestamp: 1 }],
    "Older discussion summary.",
  );
  const messages = JSON.parse(savedValues[3]);
  assert.equal(messages[0].role, "user");
  assert.equal(messages[0].content, "Question");
  assert.equal(messages[1].role, "assistant");
  assert.equal(messages[1].content, "Answer");
  assert.deepEqual(messages[1].citations, ["Article 14"]);
  assert.deepEqual(JSON.parse(savedValues[4]), [
    { role: "user", content: "Question", citations: [], timestamp: 1 },
  ]);
  assert.equal(savedValues[5], "Older discussion summary.");
});
