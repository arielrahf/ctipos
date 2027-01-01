import { createClient } from "npm:@supabase/supabase-js@2";
import {
  getInventoryReminderWindow,
  getShiftLabel,
  getReminderBucket,
  getShiftWindow,
  isShiftActiveAt,
  isInventoryComplete,
  isOutletClosedDate,
  normalizeOutletScheduleSettings,
  scheduleIdentity
} from "../_shared/shiftSchedule.js";

const PUSH_CHANNEL_ID = "kopinisihub_updates";
const REMINDER_INTERVAL_MS = 90 * 60_000;
const MAX_OUTBOX_ATTEMPTS = 5;

type JsonObject = Record<string, unknown>;

function jsonResponse(body: JsonObject, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function constantTimeEqual(left: string, right: string) {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  let difference = leftBytes.length ^ rightBytes.length;
  const length = Math.max(leftBytes.length, rightBytes.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (leftBytes[index] || 0) ^ (rightBytes[index] || 0);
  }
  return difference === 0;
}

function jakartaDate(value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function roleForDivision(division: unknown) {
  const value = String(division || "").trim().toLowerCase();
  if (value === "server" || value === "waiter") return "waiter";
  if (value === "barista") return "barista";
  if (value === "kitchen") return "kitchen";
  if (value === "admin") return "admin";
  return "";
}

function roleForUser(user: any) {
  const role = String(user.app_metadata?.role || "").trim().toLowerCase();
  return ["waiter", "barista", "kitchen", "admin"].includes(role) ? role : "";
}

function userName(user: any) {
  return user.user_metadata?.full_name || user.user_metadata?.name || "";
}

function scheduleEmployeeMatches(employee: any, user: any, outletId: string) {
  const expectedRole = roleForUser(user);
  if (!expectedRole || roleForDivision(employee.division) !== expectedRole) return false;
  const userOutletId = user.app_metadata?.outlet_id;
  if (String(userOutletId || "") !== outletId) return false;
  const accountId = String(employee.account_id || "");
  if (accountId) return accountId === user.id;
  return scheduleIdentity(employee.name) === scheduleIdentity(userName(user));
}

async function fetchAllPages(buildQuery: () => any) {
  const rows: any[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await buildQuery().range(offset, offset + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) return rows;
  }
}

async function listAuthUsers(admin: any) {
  const users: any[] = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    users.push(...data.users);
    if (data.users.length < 1000) return users;
  }
}

async function getSchedulesForDate(admin: any, date: string) {
  const { data, error } = await admin
    .from("work_schedules")
    .select("outlet_id, week_start, week_end, schedule")
    .lte("week_start", date)
    .gte("week_end", date)
    .order("week_start", { ascending: false });
  if (error) throw error;
  return data || [];
}

async function enqueueReminder(admin: any, event: {
  event_key: string;
  recipient_user_id: string;
  title: string;
  body: string;
  data: JsonObject;
}) {
  const { error } = await admin
    .from("push_notification_outbox")
    .upsert(event, { onConflict: "event_key", ignoreDuplicates: true });
  if (error) throw error;
}

async function enqueueReminderForShift(
  admin: any,
  user: any,
  role: string,
  date: string,
  shiftCode: string,
  division: string,
  attendance: any,
  sessions: any[],
  movements: any[],
  scheduleSettings: any,
  now: number
) {
  const shift = getShiftWindow(date, shiftCode, role, scheduleSettings, division);
  if (!shift) return;
  const shiftLabel = getShiftLabel(shiftCode, scheduleSettings);

  if (!attendance && isShiftActiveAt(now, shift)) {
    const bucket = getReminderBucket(now, shift.startAt, REMINDER_INTERVAL_MS);
    await enqueueReminder(admin, {
      event_key: `attendance:clock-in:${user.id}:${date}:${bucket}`,
      recipient_user_id: user.id,
      title: "Pengingat Clock In",
      body: `Shift ${shiftLabel} (${shiftCode}) kamu dimulai pukul ${shift.startLabel} WIB. Jangan lupa Clock In.`,
      data: { page: "attendance", reminder_type: "clock_in", operational_date: date }
    });
  }

  if (attendance && !attendance.clock_out_at && now >= shift.endAt) {
    const bucket = getReminderBucket(now, shift.endAt, REMINDER_INTERVAL_MS);
    await enqueueReminder(admin, {
      event_key: `attendance:clock-out:${user.id}:${date}:${bucket}`,
      recipient_user_id: user.id,
      title: "Pengingat Clock Out",
      body: `Shift ${shiftLabel} (${shiftCode}) kamu berakhir pukul ${shift.endLabel} WIB. Jangan lupa Clock Out.`,
      data: { page: "attendance", reminder_type: "clock_out", operational_date: date }
    });
  }

  if (!attendance?.clock_in_at) return;
  const inventoryWindow = getInventoryReminderWindow(
    date,
    role,
    shiftCode,
    scheduleSettings,
    division
  );
  if (!inventoryWindow) return;
  if (!isShiftActiveAt(now, shift)) return;
  if (isInventoryComplete(role, shiftCode, date, sessions, movements, scheduleSettings)) return;

  const reminderStart = Math.max(
    new Date(attendance.clock_in_at).getTime() + REMINDER_INTERVAL_MS,
    inventoryWindow.firstAvailableAt
  );
  if (now < reminderStart || now >= inventoryWindow.deadlineAt) return;
  const bucket = getReminderBucket(now, reminderStart, REMINDER_INTERVAL_MS);
  await enqueueReminder(admin, {
    event_key: `inventory:${user.id}:${date}:${bucket}`,
    recipient_user_id: user.id,
    title: "Pengingat Daily Inventory",
    body: "Daily Inventory shift kamu belum selesai. Silakan lengkapi sebelum batas pengisian.",
    data: { page: "inventory", operational_date: date }
  });
}

async function enqueueDueReminders(admin: any, now = Date.now()) {
  const today = jakartaDate(new Date(now));
  const dates = [addDays(today, -1), today];
  const startDate = dates[0];
  const users = await listAuthUsers(admin);
  const [attendance, openAttendance, sessions, movements, outlets] = await Promise.all([
    fetchAllPages(() => admin
      .from("attendance_records")
      .select("user_id, attendance_date, clock_in_at, clock_out_at")
      .gte("attendance_date", startDate)
      .lte("attendance_date", today)),
    fetchAllPages(() => admin
      .from("attendance_records")
      .select("user_id, attendance_date, clock_in_at, clock_out_at")
      .is("clock_out_at", null)),
    fetchAllPages(() => admin
      .from("inventory_sessions")
      .select("operational_date, area, shift, is_submitted")
      .gte("operational_date", startDate)
      .lte("operational_date", today)),
    fetchAllPages(() => admin
      .from("inventory_daily_movements")
      .select("operational_date, area")
      .gte("operational_date", startDate)
      .lte("operational_date", today)),
    admin.from("outlets").select("id, settings")
  ]);
  if (outlets.error) throw outlets.error;
  const settingsByOutlet = new Map((outlets.data || []).map((outlet: any) => [
    String(outlet.id),
    normalizeOutletScheduleSettings(outlet.settings?.workSchedule)
  ]));
  const attendanceByUserDate = new Map();
  for (const row of [...attendance, ...openAttendance]) {
    attendanceByUserDate.set(`${row.user_id}:${row.attendance_date}`, row);
  }
  const scheduleDates = [...new Set([
    ...dates,
    ...openAttendance.map((row: any) => row.attendance_date)
  ])].sort();
  const createdSchedules = new Set<string>();

  for (const date of scheduleDates) {
    const schedules = await getSchedulesForDate(admin, date);
    for (const schedule of schedules) {
      const outletId = String(schedule.outlet_id || "");
      const scheduleSettings = settingsByOutlet.get(outletId);
      if (!outletId || isOutletClosedDate(date, scheduleSettings)) continue;
      const employees = schedule.schedule?.employees;
      if (!Array.isArray(employees)) continue;

      for (const employee of employees) {
        const shiftCode = String(employee.shifts?.[date] || "").trim().toUpperCase();
        if (!shiftCode || shiftCode === "OFF") continue;
        const user = users.find((candidate: any) =>
          scheduleEmployeeMatches(employee, candidate, outletId)
        );
        const role = user ? roleForUser(user) : "";
        if (!user || !role) continue;
        const uniqueKey = `${user.id}:${date}`;
        if (createdSchedules.has(uniqueKey)) continue;
        createdSchedules.add(uniqueKey);
        await enqueueReminderForShift(
          admin,
          user,
          role,
          date,
          shiftCode,
          String(employee.division || ""),
          attendanceByUserDate.get(uniqueKey),
          sessions,
          movements,
          scheduleSettings,
          now
        );
      }
    }
  }
}

function base64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function encodeJson(value: JsonObject) {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

async function getFcmAccessToken(serviceAccount: any) {
  if (!serviceAccount.client_email || !serviceAccount.private_key || !serviceAccount.project_id) {
    throw new Error("FCM_SERVICE_ACCOUNT_JSON tidak memuat client_email, private_key, dan project_id.");
  }

  const tokenUri = serviceAccount.token_uri || "https://oauth2.googleapis.com/token";
  const issuedAt = Math.floor(Date.now() / 1000);
  const header = encodeJson({ alg: "RS256", typ: "JWT" });
  const payload = encodeJson({
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: tokenUri,
    iat: issuedAt,
    exp: issuedAt + 3600
  });
  const unsignedToken = `${header}.${payload}`;
  const privateKey = serviceAccount.private_key
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const keyBytes = Uint8Array.from(atob(privateKey), character => character.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    keyBytes,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = new Uint8Array(await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsignedToken)
  ));
  const assertion = `${unsignedToken}.${base64Url(signature)}`;
  const response = await fetch(tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  const result = await response.json();
  if (!response.ok || !result.access_token) {
    throw new Error(`OAuth FCM gagal (${response.status}): ${result.error_description || result.error || "respons tidak valid"}`);
  }
  return result.access_token as string;
}

async function sendFcmMessage(
  admin: any,
  accessToken: string,
  projectId: string,
  device: { token: string; platform: string },
  event: any
) {
  const data = Object.fromEntries(
    Object.entries(event.data || {}).map(([key, value]) => [key, String(value)])
  );
  const isWeb = device.platform === "web";
  const message: JsonObject = {
    token: device.token,
    data: isWeb
      ? { ...data, title: String(event.title), body: String(event.body) }
      : data
  };
  const isPreparationOrderCancellation =
    data.action === "cancel_preparation_order";
  if (isWeb) {
    message.webpush = {
      headers: { Urgency: "high", TTL: "86400" }
    };
  } else {
    message.android = {
      priority: "HIGH",
      ...(isPreparationOrderCancellation
        ? { ttl: "86400s" }
        : {
            notification: {
              channel_id: PUSH_CHANNEL_ID,
              tag: data.preparation_order_id
                ? `preparation-order:${String(data.preparation_order_id)}`
                : event.id
            }
          })
    };
    if (!isPreparationOrderCancellation) {
      message.notification = { title: event.title, body: event.body };
    }
  }
  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ message })
    }
  );
  const responseText = await response.text();
  if (response.ok) return;
  if (responseText.includes("UNREGISTERED")) {
    const { error } = await admin
      .from("push_notification_devices")
      .delete()
      .eq("token", device.token);
    if (error) throw error;
    return;
  }
  throw new Error(`FCM mengembalikan ${response.status}: ${responseText.slice(0, 1000)}`);
}

async function dispatchOutbox(admin: any, serviceAccount: any) {
  const { data: events, error } = await admin.rpc("claim_push_notification_outbox", {
    p_batch_size: 100
  });
  if (error) throw error;
  if (!events?.length) return { claimed: 0, sent: 0, failed: 0 };

  const accessToken = await getFcmAccessToken(serviceAccount);
  let sent = 0;
  let failed = 0;
  for (const event of events) {
    try {
      const { data: devices, error: deviceError } = await admin
        .from("push_notification_devices")
        .select("token, platform")
        .eq("user_id", event.recipient_user_id);
      if (deviceError) throw deviceError;
      for (const device of devices || []) {
        await sendFcmMessage(admin, accessToken, serviceAccount.project_id, device, event);
      }
      const { error: updateError } = await admin
        .from("push_notification_outbox")
        .update({
          status: "sent",
          sent_at: new Date().toISOString(),
          locked_at: null,
          last_error: null
        })
        .eq("id", event.id);
      if (updateError) throw updateError;
      sent += 1;
    } catch (error) {
      const attempts = Number(event.attempts || 0) + 1;
      const isTerminal = attempts >= MAX_OUTBOX_ATTEMPTS;
      const delaySeconds = Math.min(3600, 30 * (2 ** (attempts - 1)));
      const { error: updateError } = await admin
        .from("push_notification_outbox")
        .update({
          status: isTerminal ? "failed" : "pending",
          attempts,
          next_attempt_at: new Date(Date.now() + delaySeconds * 1000).toISOString(),
          locked_at: null,
          last_error: errorMessage(error).slice(0, 2000)
        })
        .eq("id", event.id);
      if (updateError) throw updateError;
      failed += 1;
      console.error(`Push outbox ${event.id} gagal:`, error);
    }
  }
  return { claimed: events.length, sent, failed };
}

Deno.serve(async request => {
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const expectedSecret = Deno.env.get("PUSH_CRON_SECRET") || "";
  const providedSecret = request.headers.get("x-push-cron-secret") ||
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!expectedSecret) {
    console.error("PUSH_CRON_SECRET belum dikonfigurasi.");
    return jsonResponse({ error: "Push worker belum dikonfigurasi." }, 500);
  }
  if (!constantTimeEqual(providedSecret, expectedSecret)) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const serviceAccountJson = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON");
    if (!supabaseUrl || !serviceRoleKey || !serviceAccountJson) {
      throw new Error("SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, dan FCM_SERVICE_ACCOUNT_JSON wajib dikonfigurasi.");
    }
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    await enqueueDueReminders(admin);
    const result = await dispatchOutbox(admin, JSON.parse(serviceAccountJson));
    return jsonResponse({ ok: true, ...result });
  } catch (error) {
    console.error("Push notification worker gagal:", error);
    return jsonResponse({ error: errorMessage(error) || "Push worker gagal." }, 500);
  }
});
