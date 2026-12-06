import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { getApps, initializeApp } from "@firebase/app";
import {
  deleteToken,
  getMessaging,
  getToken,
  isSupported,
  onMessage
} from "@firebase/messaging";

const PUSH_CHANNEL_ID = "kopinisihub_updates";
const PUSH_ENABLED_ROLES = new Set(["admin", "superadmin", "waiter", "barista", "kitchen"]);
const FIREBASE_CONFIG = Object.freeze({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || ""
});
const FIREBASE_VAPID_KEY = import.meta.env.VITE_FIREBASE_VAPID_KEY || "";
const WEB_PUSH_OPT_OUT_KEY = "kopinisihub.webPushOptOut.v1";

let activeClient = null;
let activeUserId = "";
let activeToken = "";
let activePlatform = "";
let registeredForUserId = "";
let androidListenersPromise = null;
let webMessagingPromise = null;
let webServiceWorkerPromise = null;
let webMessageUnsubscribe = null;
let webServiceWorkerMessageAttached = false;

function dispatchPushError(error) {
  window.dispatchEvent(new CustomEvent("kopinisihub:push-error", {
    detail: { message: error?.message || String(error) }
  }));
}

function isPushRole(user) {
  return PUSH_ENABLED_ROLES.has(String(user?.app_metadata?.role || "").toLowerCase());
}

export function isWebPushConfigured() {
  return Boolean(
    FIREBASE_CONFIG.apiKey &&
    FIREBASE_CONFIG.authDomain &&
    FIREBASE_CONFIG.projectId &&
    FIREBASE_CONFIG.messagingSenderId &&
    FIREBASE_CONFIG.appId &&
    FIREBASE_VAPID_KEY
  );
}

export function canOfferWebPush() {
  return Capacitor.getPlatform() === "web" &&
    isWebPushConfigured() &&
    typeof window !== "undefined" &&
    "Notification" in window &&
    "serviceWorker" in navigator;
}

export function getWebPushPermission() {
  return typeof window !== "undefined" && "Notification" in window
    ? Notification.permission
    : "unsupported";
}

export async function dismissPreparationOrderNotification(ticketId, previousNotificationTag = "") {
  const normalizedTicketId = String(ticketId || "");
  const notificationTag = `preparation-order:${normalizedTicketId}`;
  if (!normalizedTicketId) return;

  if (Capacitor.getPlatform() === "android") {
    const { notifications } = await PushNotifications.getDeliveredNotifications();
    const matchingNotifications = notifications.filter(
      notification =>
        notification.tag === notificationTag ||
        notification.tag === previousNotificationTag
    );
    if (matchingNotifications.length) {
      await PushNotifications.removeDeliveredNotifications({
        notifications: matchingNotifications
      });
    }
    return;
  }

  if (Capacitor.getPlatform() === "web" && "serviceWorker" in navigator) {
    const registration = await getWebServiceWorker();
    const notifications = await registration.getNotifications();
    notifications
      .filter(notification =>
        notification.tag === notificationTag ||
        notification.tag === previousNotificationTag ||
        notification.data?.preparation_order_id === normalizedTicketId
      )
      .forEach(notification => notification.close());
  }
}

function isIosDevice() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isHomeScreenApp() {
  return window.matchMedia("(display-mode: standalone)").matches ||
    navigator.standalone === true;
}

async function saveDeviceToken() {
  if (!activeClient || !activeUserId || !activeToken || !activePlatform) return;
  const rpcName = activePlatform === "web"
    ? "register_web_push_notification_device"
    : "register_push_notification_device";
  const { error } = await activeClient.rpc(rpcName, { p_token: activeToken });
  if (error) throw error;
}

async function removeDeviceToken(client, token) {
  if (!client || !token) return;
  const { error } = await client.rpc("unregister_push_notification_device", {
    p_token: token
  });
  if (error) throw error;
}

async function ensureAndroidListeners() {
  if (androidListenersPromise) return androidListenersPromise;
  androidListenersPromise = (async () => {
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
    androidListenersPromise = null;
    throw error;
  });
  return androidListenersPromise;
}

async function getWebMessaging() {
  if (!isWebPushConfigured()) {
    throw new Error("Konfigurasi Firebase Web Push belum diisi.");
  }
  if (!webMessagingPromise) {
    webMessagingPromise = (async () => {
      if (!await isSupported()) {
        throw new Error("Browser ini belum mendukung Web Push.");
      }
      const appName = "kopinisihub-web-push";
      const app = getApps().find(candidate => candidate.name === appName) ||
        initializeApp(FIREBASE_CONFIG, appName);
      return getMessaging(app);
    })().catch(error => {
      webMessagingPromise = null;
      throw error;
    });
  }
  return webMessagingPromise;
}

async function getWebServiceWorker() {
  if (!webServiceWorkerPromise) {
    webServiceWorkerPromise = (async () => {
      const scriptUrl = new URL("/firebase-messaging-sw.js", window.location.origin);
      scriptUrl.searchParams.set("firebaseConfig", JSON.stringify(FIREBASE_CONFIG));
      return navigator.serviceWorker.register(scriptUrl.toString(), { scope: "/" });
    })().catch(error => {
      webServiceWorkerPromise = null;
      throw error;
    });
  }
  return webServiceWorkerPromise;
}

async function ensureWebListeners() {
  const messaging = await getWebMessaging();
  if (!webMessageUnsubscribe) {
    webMessageUnsubscribe = onMessage(messaging, payload => {
      const notification = payload.notification || payload.data || {};
      window.dispatchEvent(new CustomEvent("kopinisihub:push-received", {
        detail: {
          ...notification,
          data: payload.data || {}
        }
      }));
    });
  }
  ensureWebServiceWorkerMessageListener();
}

function ensureWebServiceWorkerMessageListener() {
  if (webServiceWorkerMessageAttached || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("message", event => {
    if (event.data?.type !== "KOPINISI_PUSH_OPEN") return;
    window.dispatchEvent(new CustomEvent("kopinisihub:push-open", {
      detail: event.data.data || {}
    }));
  });
  webServiceWorkerMessageAttached = true;
}

async function registerWebDevice(client, user) {
  activeClient = client;
  activeUserId = user.id;
  activePlatform = "web";
  await ensureWebListeners();
  const serviceWorker = await getWebServiceWorker();
  const messaging = await getWebMessaging();
  const token = await getToken(messaging, {
    vapidKey: FIREBASE_VAPID_KEY,
    serviceWorkerRegistration: serviceWorker
  });
  if (!token) throw new Error("Firebase tidak memberikan token Web Push.");
  activeToken = token;
  registeredForUserId = user.id;
  await saveDeviceToken();
  return true;
}

export async function initializePushNotificationListeners() {
  if (Capacitor.getPlatform() === "android") {
    await ensureAndroidListeners();
    return;
  }
  if (Capacitor.getPlatform() === "web" && canOfferWebPush()) {
    ensureWebServiceWorkerMessageListener();
  }
}

export async function connectPushNotifications(client, user) {
  if (!user?.id || !isPushRole(user)) return false;

  if (activeUserId && activeUserId !== user.id) {
    await removeDeviceToken(activeClient, activeToken);
    activeToken = "";
    registeredForUserId = "";
  }

  if (Capacitor.getPlatform() === "android") {
    activeClient = client;
    activeUserId = user.id;
    activePlatform = "android";
    await ensureAndroidListeners();

    if (registeredForUserId === user.id) {
      await saveDeviceToken();
      return true;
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
    return true;
  }

  if (
    Capacitor.getPlatform() !== "web" ||
    !canOfferWebPush() ||
    Notification.permission !== "granted" ||
    localStorage.getItem(WEB_PUSH_OPT_OUT_KEY) === "true"
  ) return false;

  if (registeredForUserId === user.id && activeToken) {
    activeClient = client;
    activePlatform = "web";
    await saveDeviceToken();
    return true;
  }
  return registerWebDevice(client, user);
}

export async function enableWebPushNotifications(client, user) {
  if (!canOfferWebPush()) {
    throw new Error("Web Push belum dikonfigurasi untuk website ini.");
  }
  if (!user?.id || !isPushRole(user)) {
    throw new Error("Role akun ini tidak menerima notifikasi push.");
  }
  if (isIosDevice() && !isHomeScreenApp()) {
    throw new Error("Di iPhone, tambahkan KoPinisi Hub ke Home Screen terlebih dahulu.");
  }
  if (Notification.permission === "denied") {
    throw new Error("Izin notifikasi diblokir. Ubah izin KoPinisi Hub di pengaturan Safari/iPhone.");
  }

  const permission = Notification.permission === "granted"
    ? "granted"
    : await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Izin notifikasi belum diberikan.");
  }
  localStorage.removeItem(WEB_PUSH_OPT_OUT_KEY);
  return registerWebDevice(client, user);
}

export async function disableWebPushNotifications() {
  if (activePlatform !== "web") return;
  localStorage.setItem(WEB_PUSH_OPT_OUT_KEY, "true");
  const client = activeClient;
  const token = activeToken;
  const messaging = await getWebMessaging();
  activeClient = null;
  activeUserId = "";
  activeToken = "";
  activePlatform = "";
  registeredForUserId = "";

  let removeError = null;
  try {
    await removeDeviceToken(client, token);
  } catch (error) {
    removeError = error;
  }
  const deleted = await deleteToken(messaging);
  if (!deleted && removeError) throw removeError;
  if (removeError) throw removeError;
}

export async function disconnectPushNotifications() {
  if (!activeClient && !activeUserId && !activeToken && !registeredForUserId) return;
  const client = activeClient;
  const token = activeToken;
  const platform = activePlatform;
  activeClient = null;
  activeUserId = "";
  activeToken = "";
  activePlatform = "";
  registeredForUserId = "";

  let registrationError = null;
  try {
    await removeDeviceToken(client, token);
  } catch (error) {
    registrationError = error;
  }

  if (platform === "android") {
    await PushNotifications.unregister();
  } else if (platform === "web" && token) {
    const messaging = await getWebMessaging();
    await deleteToken(messaging);
  }
  if (registrationError) throw registrationError;
}
