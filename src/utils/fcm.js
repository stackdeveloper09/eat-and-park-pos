import { arrayUnion, doc, setDoc } from "firebase/firestore";
import { getMessaging, getToken, isSupported, onMessage } from "firebase/messaging";
import { app, db } from "../firebase";

export const FCM_SW_PATH = "/firebase-messaging-sw.js";
export const FCM_SW_SCOPE = "/firebase-cloud-messaging-push-scope";

let messagingInstancePromise = null;

export function isPushSupported() {
  return (
    typeof window !== "undefined"
    && typeof Notification !== "undefined"
    && typeof Notification.requestPermission === "function"
    && typeof navigator !== "undefined"
    && "serviceWorker" in navigator
    && typeof navigator.serviceWorker?.register === "function"
  );
}

export function getNotificationPermission() {
  if (!isPushSupported()) return "unsupported";
  try {
    return Notification.permission || "default";
  } catch {
    return "unsupported";
  }
}

async function getMessagingInstance() {
  if (!isPushSupported()) return null;
  if (!messagingInstancePromise) {
    messagingInstancePromise = isSupported()
      .then((supported) => (supported ? getMessaging(app) : null))
      .catch(() => null);
  }
  return messagingInstancePromise;
}

function waitForActiveWorker(registration) {
  if (!registration || registration.active) return Promise.resolve(registration);
  const candidate = registration.installing || registration.waiting;
  if (!candidate) return Promise.resolve(registration);

  return new Promise((resolve) => {
    const finish = () => {
      candidate.removeEventListener("statechange", onStateChange);
      resolve(registration);
    };
    const onStateChange = () => {
      if (candidate.state === "activated" || candidate.state === "redundant") {
        finish();
      }
    };
    candidate.addEventListener("statechange", onStateChange);
    // Avoid hanging forever if the browser stalls worker activation.
    setTimeout(finish, 8000);
  });
}

function normalizeId(value) {
  return String(value || "").trim().replace(/[^a-zA-Z0-9_-]/g, "");
}

function normalizeRole(role) {
  const cleaned = String(role || "").trim().toLowerCase();
  if (cleaned === "owner" || cleaned === "manager" || cleaned === "admin") return "admin";
  if (cleaned === "vendor") return "vendor";
  return "staff";
}

export async function registerForPushNotifications(userId, role) {
  const safeUserId = normalizeId(userId);
  const safeRole = normalizeRole(role);

  if (!safeUserId) {
    return { ok: false, status: "invalid", message: "Sign in required to enable notifications." };
  }

  if (!isPushSupported()) {
    return { ok: false, status: "unsupported", message: "Push notifications are not supported in this browser." };
  }

  try {
    const messaging = await getMessagingInstance();
    if (!messaging) {
      return { ok: false, status: "unsupported", message: "Push notifications are not supported in this browser." };
    }

    const permission = await Notification.requestPermission();
    if (permission === "denied") {
      return { ok: false, status: "denied", message: "Permission Blocked" };
    }
    if (permission !== "granted") {
      return { ok: false, status: "default", message: "Permission not granted" };
    }

    const vapidKey = String(import.meta.env.VITE_FIREBASE_VAPID_KEY || "").trim();
    if (!vapidKey) {
      return { ok: false, status: "error", message: "Missing notification configuration (VAPID key)." };
    }

    const registration = await navigator.serviceWorker.register(FCM_SW_PATH, {
      scope: FCM_SW_SCOPE,
    });
    const activeRegistration = await waitForActiveWorker(registration);

    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: activeRegistration,
    });

    if (!token) {
      return { ok: false, status: "error", message: "Could not obtain notification token." };
    }

    const docId = `${safeRole}_${safeUserId}`;
    await setDoc(
      doc(db, "pushTokens", docId),
      {
        tokens: arrayUnion(token),
        role: safeRole,
        userId: safeUserId,
        updatedAt: Date.now(),
      },
      { merge: true },
    );

    return { ok: true, status: "granted", token, docId, message: "Notifications Active" };
  } catch (error) {
    console.warn("FCM registration failed safely:", error);
    return {
      ok: false,
      status: getNotificationPermission() === "denied" ? "denied" : "error",
      message: getNotificationPermission() === "denied"
        ? "Permission Blocked"
        : (error?.message || "Could not enable notifications."),
    };
  }
}

export function listenForegroundMessages(callback) {
  if (typeof callback !== "function" || !isPushSupported()) {
    return () => {};
  }

  let cancelled = false;
  let unsubscribe = () => {};

  getMessagingInstance()
    .then((messaging) => {
      if (cancelled || !messaging) return;
      unsubscribe = onMessage(messaging, (payload) => {
        try {
          callback(payload);
        } catch (error) {
          console.warn("Foreground notification callback error:", error);
        }
      });
    })
    .catch((error) => {
      console.warn("Could not attach foreground message listener:", error);
    });

  return () => {
    cancelled = true;
    try {
      unsubscribe();
    } catch {
      // Safe no-op on unmount
    }
  };
}
