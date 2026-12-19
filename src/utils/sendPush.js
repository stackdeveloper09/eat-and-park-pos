import { auth } from "../firebase";

export async function sendPushNotification({
  targetRole,
  targetId,
  title,
  body = "",
  url = "/",
} = {}) {
  if (!targetRole || !targetId || !title) {
    return { ok: false, skipped: true };
  }

  try {
    const headers = {
      "Content-Type": "application/json",
    };

    const currentUser = auth?.currentUser;
    if (currentUser && typeof currentUser.getIdToken === "function") {
      try {
        const idToken = await currentUser.getIdToken();
        if (idToken) headers.Authorization = `Bearer ${idToken}`;
      } catch (tokenError) {
        console.warn("Could not attach auth token for push:", tokenError?.message || tokenError);
      }
    }

    const response = await fetch("/api/send-push", {
      method: "POST",
      headers,
      body: JSON.stringify({
        targetRole,
        targetId,
        title,
        body,
        url,
      }),
    });

    if (!response.ok) {
      console.warn("Push notification request failed:", response.status);
      return { ok: false, status: response.status };
    }

    const data = await response.json().catch(() => ({}));
    return { ok: true, data };
  } catch (error) {
    console.warn("Push notification failed silently:", error?.message || error);
    return { ok: false, error: error?.message || "network-error" };
  }
}
