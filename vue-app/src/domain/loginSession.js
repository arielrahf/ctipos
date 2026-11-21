export const LOGIN_SESSION_DURATION_MS = 2 * 60 * 60 * 1000;

export function getLoginSessionTimeRemaining(role, loginStartedAt, now = Date.now()) {
  if (role === "Kasir") return null;

  const startedAt = Number(loginStartedAt);
  if (!Number.isFinite(startedAt) || startedAt <= 0 || startedAt > now) {
    return LOGIN_SESSION_DURATION_MS;
  }

  return Math.max(0, LOGIN_SESSION_DURATION_MS - (now - startedAt));
}
