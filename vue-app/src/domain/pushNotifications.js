import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";

const PUSH_CHANNEL_ID = "kopinisihub_updates";
const PUSH_ENABLED_ROLES = new Set(["admin", "waiter", "barista", "kitchen"]);

let activeClient = null;
let activeUserId = "";
let activeToken = "";
let registeredForUserId = "";
let listenersPromise = null;

function dispatchPushError(error) {
  window.dispatchEvent(new CustomEvent("kopinisihub:push-error", {
    detail: { message: error?.message || String(error) }
  }));
}

async function saveDeviceToken() {
  if (!activeClient || !activeUserId || !activeToken) return;
  const { error } = await activeClient.rpc("register_push_notification_device", {
    p_token: activeToken
  });
  if (error) throw error;
}

async function removeDeviceToken(client, token) {
  if (!client || !token) return;
  const { error } = await client.rpc("unregister_push_notification_device", {
    p_token: token
  });
  if (error) throw error;
}

async function ensurePushListeners() {
  if (listenersPromise) return listenersPromise;
  listenersPromise = (async () => {
    await PushNotifications.addListener("registration", ({ value }) => {
      activeToken = value;
      void saveDeviceToken().catch(dispatchPushError);
    });
    await PushNotifications.addListener("registrationError", dispatchPushError);
    await PushNotifications.addListener("pushNotificationReceived", notification => {
      window.dispatchEvent(new CustomEvent("kopinisihub:push-received", {
        detail: notification
      }));
    });
    await PushNotifications.addListener("pushNotificationActionPerformed", action => {
      window.dispatchEvent(new CustomEvent("kopinisihub:push-open", {
        detail: action.notification?.data || {}
      }));
    });
  })().catch(error => {
    listenersPromise = null;
    throw error;
  });
  return listenersPromise;
}

export async function initializePushNotificationListeners() {
  if (Capacitor.getPlatform() !== "android") return;
  await ensurePushListeners();
}

export async function connectPushNotifications(client, user) {
  if (Capacitor.getPlatform() !== "android" || !user?.id) return;
  const role = String(user.app_metadata?.role || "").toLowerCase();
  if (!PUSH_ENABLED_ROLES.has(role)) return;

  if (activeUserId && activeUserId !== user.id) {
    await removeDeviceToken(activeClient, activeToken);
    registeredForUserId = "";
  }
  activeClient = client;
  activeUserId = user.id;
  await ensurePushListeners();

  if (registeredForUserId === user.id) {
    await saveDeviceToken();
    return;
  }

  const permission = await PushNotifications.checkPermissions();
  const result = permission.receive === "prompt"
    ? await PushNotifications.requestPermissions()
    : permission;
  if (result.receive !== "granted") {
    throw new Error("Izin notifikasi Android belum diberikan.");
  }

  await PushNotifications.createChannel({
    id: PUSH_CHANNEL_ID,
    name: "Notifikasi KoPinisi Hub",
    description: "Pembaruan shift, absensi, dan Daily Inventory.",
    importance: 4,
    visibility: 1,
    vibration: true
  });
  registeredForUserId = user.id;
  await PushNotifications.register();
}

export async function disconnectPushNotifications() {
  if (!activeClient && !activeUserId && !activeToken && !registeredForUserId) return;
  const client = activeClient;
  const token = activeToken;
  activeClient = null;
  activeUserId = "";
  activeToken = "";
  registeredForUserId = "";

  let registrationError = null;
  try {
    await removeDeviceToken(client, token);
  } catch (error) {
    registrationError = error;
  }

  if (Capacitor.getPlatform() === "android") {
    await PushNotifications.unregister();
  }
  if (registrationError) throw registrationError;
}
