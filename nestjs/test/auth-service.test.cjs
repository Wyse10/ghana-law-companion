const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AuthService } = require("../dist/auth/auth.service");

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
