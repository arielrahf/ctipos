export const LOGIN_IDLE_DURATION_MS = 8 * 60 * 60 * 1000;
export const LOGIN_SESSION_WARNING_MS = 5 * 60 * 1000;

export function getLoginSessionTimeRemaining(role, lastActivityAt, now = Date.now()) {
  if (role === "Kasir") return null;

  const activityAt = Number(lastActivityAt);
  if (!Number.isFinite(activityAt) || activityAt <= 0 || activityAt > now) {
    return LOGIN_IDLE_DURATION_MS;
  }

  return Math.max(0, LOGIN_IDLE_DURATION_MS - (now - activityAt));
}
