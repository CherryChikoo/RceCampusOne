/*
 * CampusOne service worker — phone / desktop notifications only.
 * (No page caching: the portal always loads fresh from the server.)
 *
 * push: always shows the device notification — also while the portal is open
 *       (the in-portal alert shows as well).
 * notificationclick: opens the portal on the right screen (reusing an open tab).
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: "CampusOne", body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    (async () => {
      const urgent = data.level === "URGENT";
      await self.registration.showNotification(data.title || "CampusOne", {
        body: data.body || "",
        icon: "/brand/icon-192.png",
        badge: "/brand/badge-96.png",
        tag: data.tag || undefined,
        renotify: !!data.tag,
        requireInteraction: urgent,
        vibrate: urgent ? [180, 80, 180, 80, 180] : [120, 60, 120],
        data: { link: data.link || "/" },
      });
    })()
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || "/";
  const url = new URL(link, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of windows) {
        if (new URL(w.url).origin === self.location.origin && "focus" in w) {
          await w.focus();
          // The open portal moves there itself (no reload: a form or scan in progress is kept)
          w.postMessage({ type: "gatepass:open", link });
          return;
        }
      }
      await self.clients.openWindow(url);
    })()
  );
});
