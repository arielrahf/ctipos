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
  if (data.action === "cancel_preparation_order" && data.preparation_order_id) {
    return self.registration.getNotifications().then(notifications => {
      notifications
        .filter(item =>
          item.tag === `preparation-order:${data.preparation_order_id}` ||
          item.tag === data.previous_notification_tag ||
          item.data?.preparation_order_id === data.preparation_order_id
        )
        .forEach(item => item.close());
    });
  }

  const ticketId = data.page === "orders" ? data.preparation_order_id : "";
  return self.registration.showNotification(
    notification.title || data.title || "CTI POS",
    {
      body: notification.body || data.body || "",
      icon: "/assets/favicon.png",
      badge: "/assets/favicon.png",
      data,
      ...(ticketId ? { tag: `preparation-order:${ticketId}`, renotify: false } : {})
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
