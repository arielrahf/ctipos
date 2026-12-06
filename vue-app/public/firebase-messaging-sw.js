const firebaseConfig = JSON.parse(
  new URL(self.location.href).searchParams.get("firebaseConfig") || "{}"
);

importScripts(
  "https://www.gstatic.com/firebasejs/12.7.0/firebase-app-compat.js",
  "https://www.gstatic.com/firebasejs/12.7.0/firebase-messaging-compat.js"
);

firebase.initializeApp(firebaseConfig);

const messaging = firebase.messaging();

messaging.onBackgroundMessage(payload => {
  const data = payload.data || {};
  const notification = payload.notification || {};
  return self.registration.showNotification(
    notification.title || data.title || "KoPinisi Hub",
    {
      body: notification.body || data.body || "",
      icon: "/favicon.webp",
      badge: "/favicon.webp",
      data
    }
  );
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const data = event.notification.data || {};
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true
    });
    for (const client of windows) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      await client.focus();
      client.postMessage({ type: "KOPINISI_PUSH_OPEN", data });
      return;
    }

    const target = new URL("/", self.location.origin);
    for (const key of [
      "page",
      "request_type",
      "request_id",
      "operational_date",
      "reminder_type",
      "preparation_order_id"
    ]) {
      const value = data[key];
      if (typeof value === "string" && value) target.searchParams.set(`push_${key}`, value);
    }
    await self.clients.openWindow(target.toString());
  })());
});
