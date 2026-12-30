import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";

const INVALID_TOKEN_CODES = new Set([
  "messaging/invalid-registration-token",
  "messaging/registration-token-not-registered",
]);

function getFirebaseAdminApp() {
  const existing = getApps();
  if (existing.length > 0) return existing[0];

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const rawPrivateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (!projectId || !clientEmail || !rawPrivateKey) {
    return null;
  }

  return initializeApp({
    credential: cert({
      projectId,
      clientEmail,
      privateKey: rawPrivateKey.replace(/\\n/g, "\n"),
    }),
  });
}

function parseBody(body) {
  if (!body) return {};
  if (typeof body === "string") {
    try {
      return JSON.parse(body);
    } catch {
      return {};
    }
  }
  return typeof body === "object" ? body : {};
}

function sanitizeId(value) {
  return String(value || "").trim().replace(/[^a-zA-Z0-9_-]/g, "");
}

const RATE_WINDOW_MS = 60_000;
const MAX_PUSH_PER_WINDOW = 20;
const MAX_RATE_KEYS = 500;
const pushWindows = new Map();

function allowPushRequest(uid) {
  const now = Date.now();
  for (const [key, entry] of pushWindows) {
    if (now - entry.startedAt >= RATE_WINDOW_MS) pushWindows.delete(key);
  }
  const existing = pushWindows.get(uid);
  if (!existing || now - existing.startedAt >= RATE_WINDOW_MS) {
    if (pushWindows.size >= MAX_RATE_KEYS) {
      const oldestKey = pushWindows.keys().next().value;
      if (oldestKey !== undefined) pushWindows.delete(oldestKey);
    }
    pushWindows.set(uid, { startedAt: now, count: 1 });
    return true;
  }
  if (existing.count >= MAX_PUSH_PER_WINDOW) return false;
  existing.count += 1;
  return true;
}

function sanitizeRelativeUrl(value) {
  const raw = String(value || "").trim().slice(0, 300);
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/";
  return raw;
}

function sanitizeRole(value) {
  const role = String(value || "").trim().toLowerCase();
  if (role === "admin" || role === "staff" || role === "vendor") return role;
  return "";
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ success: false, error: "Method not allowed" });
  }

  const app = getFirebaseAdminApp();
  if (!app) {
    return res.status(503).json({
      success: false,
      error: "Firebase Admin credentials are not configured.",
    });
  }

  const authHeader = String(req.headers?.authorization || "");
  if (!authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ success: false, error: "Unauthorized" });
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    return res.status(401).json({ success: false, error: "Unauthorized" });
  }

  let decodedToken;
  try {
    decodedToken = await getAuth(app).verifyIdToken(idToken);
  } catch {
    return res.status(401).json({ success: false, error: "Invalid or expired auth token." });
  }

  if (!allowPushRequest(decodedToken.uid)) {
    return res.status(429).json({ success: false, error: "Too many notification requests." });
  }

  const payload = parseBody(req.body);
  const targetRole = sanitizeRole(payload.targetRole);
  const targetId = sanitizeId(payload.targetId);
  const title = String(payload.title || "").trim().slice(0, 120);
  const body = String(payload.body || "").trim().slice(0, 500);
  const url = sanitizeRelativeUrl(payload.url);

  if (!targetRole || !targetId || !title) {
    return res.status(400).json({
      success: false,
      error: "targetRole, targetId, and title are required.",
    });
  }

  try {
    const db = getFirestore(app);
    const staffSnap = await db.collection("staff").doc(decodedToken.uid).get();
    const staffData = staffSnap.exists ? staffSnap.data() : null;
    const staffRole = String(staffData?.role || "").trim().toLowerCase();
    const isActiveStaff = Boolean(staffData) && staffData.active !== false
      && ["admin", "owner", "manager", "chef", "cashier", "waiter", "delivery", "staff"].includes(staffRole);
    let isVendorCaller = false;
    if (!isActiveStaff) {
      if (decodedToken.vendorRole === "vendor" && typeof decodedToken.vendorId === "string") {
        const vendorSnap = await db.collection("vendors").doc(decodedToken.vendorId).get();
        const vendor = vendorSnap.exists ? vendorSnap.data() : null;
        isVendorCaller = Boolean(vendor) && vendor.active !== false && vendor.loginEnabled === true;
      }
      if (!isVendorCaller && typeof decodedToken.phone_number === "string") {
        const phoneMatch = /^\+91([6-9][0-9]{9})$/.exec(decodedToken.phone_number);
        if (phoneMatch) {
          const vendors = await db.collection("vendors").where("phone", "==", phoneMatch[1]).limit(5).get();
          isVendorCaller = vendors.docs.some((vendorSnap) => {
            const vendor = vendorSnap.data();
            return vendor.active !== false && vendor.loginEnabled === true;
          });
        }
      }
    }

    if (targetRole === "vendor" && !isActiveStaff) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    if (targetRole === "staff" && !isActiveStaff) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    if (targetRole === "admin" && !isActiveStaff && !(isVendorCaller && targetId === "all")) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    const tokenOwners = new Map();

    if (targetRole === "admin" && targetId === "all") {
      const snap = await db.collection("pushTokens").where("role", "==", "admin").get();
      for (const docSnap of snap.docs) {
        const list = Array.isArray(docSnap.data()?.tokens) ? docSnap.data().tokens : [];
        for (const token of list) {
          if (typeof token !== "string" || !token.trim()) continue;
          if (!tokenOwners.has(token)) tokenOwners.set(token, new Set());
          tokenOwners.get(token).add(docSnap.ref.path);
        }
      }
    } else {
      const docRef = db.collection("pushTokens").doc(`${targetRole}_${targetId}`);
      const docSnap = await docRef.get();
      if (docSnap.exists) {
        const list = Array.isArray(docSnap.data()?.tokens) ? docSnap.data().tokens : [];
        for (const token of list) {
          if (typeof token !== "string" || !token.trim()) continue;
          if (!tokenOwners.has(token)) tokenOwners.set(token, new Set());
          tokenOwners.get(token).add(docRef.path);
        }
      }
    }

    const tokens = [...tokenOwners.keys()];
    if (tokens.length === 0) {
      return res.status(200).json({
        success: true,
        sentCount: 0,
        failureCount: 0,
        cleanedTokens: 0,
      });
    }

    const response = await getMessaging(app).sendEachForMulticast({
      tokens,
      notification: {
        title,
        body,
      },
      data: {
        url,
        targetRole,
        title,
        body,
      },
      webpush: {
        notification: {
          icon: "/icons/customer-192.png",
          badge: "/icons/customer-192.png",
          requireInteraction: true,
        },
        fcmOptions: {
          link: url,
        },
      },
    });

    const staleByDocPath = new Map();
    let cleanedTokens = 0;

    response.responses.forEach((result, index) => {
      if (result.success) return;
      const code = result.error?.code;
      if (!INVALID_TOKEN_CODES.has(code)) return;

      const badToken = tokens[index];
      cleanedTokens += 1;
      const ownerPaths = tokenOwners.get(badToken) || new Set();
      for (const path of ownerPaths) {
        if (!staleByDocPath.has(path)) staleByDocPath.set(path, []);
        staleByDocPath.get(path).push(badToken);
      }
    });

    await Promise.all(
      [...staleByDocPath.entries()].map(([path, badTokens]) =>
        db.doc(path).update({
          tokens: FieldValue.arrayRemove(...badTokens),
          updatedAt: Date.now(),
        }),
      ),
    );

    return res.status(200).json({
      success: true,
      sentCount: response.successCount,
      failureCount: response.failureCount,
      cleanedTokens,
    });
  } catch (error) {
    console.error("send-push error:", error?.message || error);
    return res.status(500).json({
      success: false,
      error: "Failed to send push notification.",
    });
  }
}
