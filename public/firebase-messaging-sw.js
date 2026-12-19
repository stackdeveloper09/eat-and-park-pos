/* eslint-disable no-undef */
importScripts("https://www.gstatic.com/firebasejs/12.15.0/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/12.15.0/firebase-messaging-compat.js");

const firebaseConfig = {
  apiKey: "AIzaSyC67vNT4nVAHm31Dohgjl4K5lJ5EQS7pe4",
  authDomain: "enpmenu.firebaseapp.com",
  projectId: "enpmenu",
  storageBucket: "enpmenu.firebasestorage.app",
  messagingSenderId: "942888978604",
  appId: "1:942888978604:web:2a666ebd59ff26d0cc7709",
};

firebase.initializeApp(firebaseConfig);

const messaging = firebase.messaging();
const DEFAULT_ICON = "/icons/customer-192.png";

messaging.onBackgroundMessage((payload) => {
  const title = payload?.notification?.title || payload?.data?.title || "Eat & Park Restaurant";
  const body = payload?.notification?.body || payload?.data?.body || "You have a new notification.";
  const targetUrl = payload?.data?.url || payload?.fcmOptions?.link || "/";
  const icon = payload?.notification?.icon || payload?.data?.icon || DEFAULT_ICON;

  return self.registration.showNotification(title, {
    body,
    icon,
    badge: DEFAULT_ICON,
    tag: payload?.data?.tag || undefined,
    data: {
      ...(payload?.data || {}),
      url: targetUrl,
    },
  });
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const rawUrl = event.notification?.data?.url || "/";
  const targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url === targetUrl && "focus" in client) {
          return client.focus();
        }
      }
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && "focus" in client) {
          if ("navigate" in client) {
            return client.navigate(targetUrl).then((navigated) => navigated?.focus?.() || client.focus());
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
