// ============================================================================
// WariTrack Closeuse Service Worker — Push Notifications Hors-Écran & PWA
// ============================================================================

// 0. Suivi des fenêtres PWA standalone installées
const standaloneClientIds = new Set();

self.addEventListener("message", (event) => {
  if (event.data?.type === "WARITRACK_CLIENT_IDENTITY") {
    if (event.data.isStandalone && event.source?.id) {
      standaloneClientIds.add(event.source.id);
    }
  }
});

self.addEventListener("install", (event) => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(clients.claim());
});

function toAbsolute(path) {
  if (!path) return self.location.origin + "/";
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  const origin = self.location.origin;
  return `${origin}${path.startsWith("/") ? "" : "/"}${path}`;
}

function resolveSafeIcon(url, fallback) {
  return typeof url === "string" && url.startsWith("https://") ? url : fallback;
}

async function getWhiteLabelBranding() {
  try {
    const cache = await caches.open("waritrack-whitelabel");
    const res = await cache.match("/whitelabel.json");
    if (!res) return null;
    return await res.json();
  } catch {
    return null;
  }
}

// ============================================================================
// 1. ÉCOUTEUR PUSH NATIF SYNCHRONE — GARANTIT L'AFFICHAGE MÊME SI L'APP EST FERMÉE
// Exécuté immédiatement sans dépendance externe réseau, fonctionne hors-ligne ou écran éteint.
// ============================================================================
self.addEventListener("push", (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      try {
        data = { body: event.data.text() };
      } catch {
        data = {};
      }
    }
  }

  // Support exhaustif : payload FCM standard (notification + data), WebPush standard, ou data plat
  const fcmNotif = data.notification || data.webpush?.notification || {};
  const fcmData = data.data || {};

  const orderId = fcmData.orderId || fcmNotif.data?.orderId || data.orderId || "";
  const title =
    fcmNotif.title ||
    fcmData.title ||
    data.title ||
    "WariTrack — Closeuse";

  const body =
    fcmNotif.body ||
    fcmData.body ||
    data.body ||
    (orderId ? `Nouvelle commande COD #${orderId}` : "Nouvelle commande à confirmer");

  const targetUrl = toAbsolute(
    fcmData.url ||
    fcmNotif.click_action ||
    fcmNotif.data?.url ||
    data.url ||
    (orderId ? `/?orderId=${orderId}` : "/")
  );

  const rawImage =
    fcmNotif.imageUrl ||
    fcmNotif.image ||
    fcmData.imageUrl ||
    fcmData.image ||
    fcmData.productImageUrl ||
    data.imageUrl ||
    data.image;

  const hasImage =
    typeof rawImage === "string" &&
    rawImage.startsWith("http") &&
    !rawImage.includes("waritrack-brand-banner");
  const image = hasImage ? rawImage : undefined;

  const defaultIcon = toAbsolute("/icons/app-closeuse-native.png");
  const badge = toAbsolute("/icons/badge-96.png");
  const tag =
    fcmData.tag ||
    fcmNotif.tag ||
    (orderId ? `waritrack-order-${orderId}` : `waritrack-closeuse-${Date.now()}`);

  const notificationOptions = {
    body,
    icon: image || defaultIcon,
    badge,
    tag,
    renotify: true,
    requireInteraction: true,
    vibrate: [250, 100, 250, 100, 250],
    data: {
      orderId,
      url: targetUrl,
      FCM_MSG: data,
    },
    ...(image ? { image } : {}),
  };

  event.waitUntil(
    (async () => {
      try {
        const wl = await getWhiteLabelBranding();
        let displayTitle = title;
        if (wl?.brandName && !title.includes(wl.brandName)) {
          displayTitle = `${wl.brandName} — ${title}`;
        }
        const resolvedIcon = resolveSafeIcon(wl?.logoUrl, notificationOptions.icon);
        await self.registration.showNotification(displayTitle, {
          ...notificationOptions,
          icon: image || resolvedIcon,
        });
      } catch (err) {
        await self.registration.showNotification(title, {
          ...notificationOptions,
          icon: toAbsolute("/icons/icon-192.png"),
        });
      }
    })()
  );
});

// ============================================================================
// 2. ÉCOUTEUR CLIC NOTIFICATION — FOCALISE OU OUVRE LA PWA INSTALLEE
// ============================================================================
self.addEventListener("notificationclick", (event) => {
  event.stopImmediatePropagation();
  event.notification.close();

  const rawData = event.notification.data || {};
  const fcmMsg = rawData.FCM_MSG || {};
  const fcmData = fcmMsg.data || {};
  const orderId = rawData.orderId || fcmData.orderId || "";
  const targetUrl = toAbsolute(
    rawData.url ||
    fcmData.url ||
    (orderId ? `/?orderId=${orderId}` : "/")
  );

  event.waitUntil(
    (async () => {
      const windowClients = await clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      // 1. Chercher en priorité absolue une fenêtre PWA standalone installée
      let targetClient = windowClients.find(
        (c) => c.url && c.url.startsWith(self.location.origin) && standaloneClientIds.has(c.id)
      );

      // 2. Si aucune fenêtre explicitement marquée standalone n'est trouvée, chercher toute fenêtre du même origin
      if (!targetClient) {
        targetClient = windowClients.find(
          (c) => c.url && c.url.startsWith(self.location.origin)
        );
      }

      // 3. Repli si une fenêtre waritrack existe
      if (!targetClient) {
        targetClient = windowClients.find(
          (c) => c.url && c.url.includes("waritrack")
        );
      }

      // 4. Si une fenêtre active existe : la focaliser et naviguer dedans
      if (targetClient && "focus" in targetClient) {
        try {
          const focused = await targetClient.focus();
          const activeClient = focused || targetClient;
          if (activeClient && "navigate" in activeClient) {
            try {
              await activeClient.navigate(targetUrl);
            } catch {}
          }
          if (orderId) {
            activeClient.postMessage({ type: "NAVIGATE_ORDER", orderId, url: targetUrl });
          }
          return;
        } catch {}
      }

      // 5. Si aucune fenêtre n'est ouverte (PWA fermée) : ouvrir la PWA installée directement
      if (clients.openWindow) {
        try {
          return await clients.openWindow(targetUrl);
        } catch {}
      }
    })()
  );
});

// ============================================================================
// 3. SECONDE COUCHE COMPATIBILITÉ FIREBASE SDK (SI CACHÉ / DISPONIBLE)
// ============================================================================
try {
  importScripts("https://www.gstatic.com/firebasejs/10.13.0/firebase-app-compat.js");
  importScripts("https://www.gstatic.com/firebasejs/10.13.0/firebase-messaging-compat.js");

  if (!firebase.apps.length) {
    firebase.initializeApp({
      apiKey: "AIzaSyBaH9nab7GenUzF_tHuDwQOPhAUGQH-oWU",
      authDomain: "meta-capi-app.firebaseapp.com",
      projectId: "meta-capi-app",
      storageBucket: "meta-capi-app.firebasestorage.app",
      messagingSenderId: "972779076968",
      appId: "1:972779076968:web:5d27459e5bbb30dba82add",
    });
  }

  const messaging = firebase.messaging();

  messaging.onBackgroundMessage(async (payload) => {
    const wl = await getWhiteLabelBranding();
    const title =
      payload?.notification?.title ||
      payload?.data?.title ||
      (wl?.brandName ? `${wl.brandName} — Closeuse` : "WariTrack — Closeuse");
    const body = payload?.notification?.body || payload?.data?.body || "";
    const orderId = payload?.data?.orderId || "";
    const targetUrl = toAbsolute(payload?.data?.url || (orderId ? `/?orderId=${orderId}` : "/"));
    const icon = resolveSafeIcon(wl?.logoUrl, toAbsolute("/icons/app-closeuse-native.png"));
    const badge = toAbsolute("/icons/badge-96.png");

    const rawImage =
      payload?.notification?.imageUrl ||
      payload?.notification?.image ||
      payload?.data?.imageUrl ||
      payload?.data?.image ||
      payload?.data?.productImageUrl;
    const hasProductImage =
      typeof rawImage === "string" &&
      rawImage.startsWith("http") &&
      !rawImage.includes("waritrack-brand-banner");
    const image = hasProductImage ? rawImage : undefined;

    const tag = payload?.data?.tag || (orderId ? `waritrack-order-${orderId}` : `waritrack-closeuse-${Date.now()}`);

    const notificationOptions = {
      body,
      icon: image || icon,
      badge,
      tag,
      renotify: true,
      requireInteraction: true,
      data: { orderId, url: targetUrl },
      ...(image ? { image } : {}),
    };

    try {
      await self.registration.showNotification(title, notificationOptions);
    } catch {
      await self.registration.showNotification(title, {
        ...notificationOptions,
        icon: toAbsolute("/icons/icon-192.png"),
      });
    }
  });
} catch (err) {
  // Ignoré : l'écouteur natif self.addEventListener("push") a déjà pris en charge la notification
}
