import test from "node:test";
import assert from "node:assert/strict";
import { LOGIN_SESSION_DURATION_MS, getLoginSessionTimeRemaining } from "../src/domain/loginSession.js";

test("Kasir sessions have no application expiry", () => {
  assert.equal(getLoginSessionTimeRemaining("Kasir", 1, 10_000), null);
});

test("other roles expire two hours after login, including across reloads", () => {
  const startedAt = 1_000_000;

  assert.equal(getLoginSessionTimeRemaining("admin", startedAt, startedAt), LOGIN_SESSION_DURATION_MS);
  assert.equal(
    getLoginSessionTimeRemaining("waiter", startedAt, startedAt + 90 * 60 * 1000),
    30 * 60 * 1000
  );
  assert.equal(
    getLoginSessionTimeRemaining("barista", startedAt, startedAt + LOGIN_SESSION_DURATION_MS),
    0
  );
});
