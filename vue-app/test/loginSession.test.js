import test from "node:test";
import assert from "node:assert/strict";
import {
  LOGIN_IDLE_DURATION_MS,
  LOGIN_SESSION_WARNING_MS,
  getLoginSessionTimeRemaining
} from "../src/domain/loginSession.js";

test("Kasir sessions have no application expiry", () => {
  assert.equal(getLoginSessionTimeRemaining("Kasir", 1, 10_000), null);
});

test("other roles expire after eight hours without activity, including across reloads", () => {
  const lastActivityAt = 1_000_000;

  assert.equal(
    getLoginSessionTimeRemaining("admin", lastActivityAt, lastActivityAt),
    LOGIN_IDLE_DURATION_MS
  );
  assert.equal(
    getLoginSessionTimeRemaining("waiter", lastActivityAt, lastActivityAt + 90 * 60 * 1000),
    LOGIN_IDLE_DURATION_MS - 90 * 60 * 1000
  );
  assert.equal(
    getLoginSessionTimeRemaining("barista", lastActivityAt, lastActivityAt + LOGIN_IDLE_DURATION_MS),
    0
  );
});

test("session warning begins five minutes before inactivity expiry", () => {
  const lastActivityAt = 1_000_000;
  const warningStartsAt = lastActivityAt + LOGIN_IDLE_DURATION_MS - LOGIN_SESSION_WARNING_MS;

  assert.equal(
    getLoginSessionTimeRemaining("kitchen", lastActivityAt, warningStartsAt),
    LOGIN_SESSION_WARNING_MS
  );
});
