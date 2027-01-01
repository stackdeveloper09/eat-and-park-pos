const QUEUE_KEY = "ep_error_guard_queue_v1";
const DEDUPE_WINDOW_MS = 10 * 60 * 1000;
const MAX_REPORTS_PER_SESSION = 20;
const MAX_QUEUE_SIZE = 10;
const TOKEN_REFRESH_COOLDOWN_MS = 30_000;

const CHUNK_PATTERN = /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk \d+ failed|ChunkLoadError|error loading dynamically imported module|reading 'default'/i;
const FIRESTORE_CRASH_PATTERN = /INTERNAL ASSERTION FAILED|isCorePipeline|getTargetData/i;
const AUTH_TOKEN_PATTERN = /auth\/id-token-expired|auth\/user-token-expired|auth\/network-request-failed|unauthenticated|token.*expired/i;
const PERMISSION_PATTERN = /permission-denied|Missing or insufficient permissions|ROLE_FORBIDDEN/i;
const NETWORK_PATTERN = /unavailable|Failed to fetch|NetworkError|network-request-failed|Load failed|ERR_INTERNET_DISCONNECTED|offline/i;
const QUOTA_PATTERN = /QuotaExceededError|storage quota|resource-exhausted/i;
const GPS_PATTERN = /geolocation|location.*denied|GPS timeout|PositionError/i;
const IGNORED_NOISE_PATTERN = /WebViewJavaScriptBridge|ResizeObserver loop (?:limit exceeded|completed with undelivered notifications)|^Script error\.?$|Java object is gone|webkit\.messageHandlers|Failed to register a ServiceWorker.*(?:Timed out while trying to start|user denied permission|SecurityError|InvalidStateError)/i;

export function isIgnoredBrowserNoise(err) {
  const msg = getErrorMessage(err).trim();
  return Boolean(msg) && IGNORED_NOISE_PATTERN.test(msg);
}

const reportedFingerprints = new Map();
let sessionReportCount = 0;
let lastTokenRefreshAt = 0;
let isReporting = false;
let flushingPromise = null;

export function getErrorMessage(err) {
  if (!err) return "";
  if (typeof err === "string") return err;
  const reasonMsg = err.reason && typeof err.reason === "object" && err.reason.message;
  return String(err.message || reasonMsg || err.reason || err);
}

export function getErrorStack(err) {
  if (!err || typeof err === "string") return "";
  const raw = err.stack || err.reason?.stack || "";
  return redactSensitive(String(raw)).slice(0, 1800);
}

export function redactSensitive(value) {
  return String(value || "")
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[api-key]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [token]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\b(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, "[phone]")
    .replace(/-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----/g, "[private-key]")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeRoutePath(pathname) {
  const path = String(pathname || "/").replace(/\/+$/, "") || "/";
  if (path.startsWith("/bill/")) return "/bill/:id";
  if (path.startsWith("/attendance")) return "/attendance";
  if (path.startsWith("/delivery")) return "/delivery";
  if (path.startsWith("/vendor")) return "/vendor";
  if (path.startsWith("/staff")) return "/staff";
  if (path.startsWith("/menu")) return "/menu";
  return path.slice(0, 60);
}

export function buildErrorFingerprint({ route = "/", source = "runtime", message = "" } = {}) {
  const normalized = redactSensitive(message)
    .toLowerCase()
    .replace(/\?[_a-z0-9=&-]+/g, "")
    .replace(/\b[0-9a-f]{16,}\b/g, "<id>")
    .replace(/\b\d{3,}\b/g, "<n>")
    .slice(0, 140);
  const input = `${normalizeRoutePath(route)}|${String(source).slice(0, 32)}|${normalized}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `err_${(hash >>> 0).toString(36)}`;
}

export function classifyErrorSeverity({ message = "", source = "" } = {}) {
  const text = String(message || "");
  if (FIRESTORE_CRASH_PATTERN.test(text) || source === "error-boundary") return "critical";
  if (CHUNK_PATTERN.test(text) || PERMISSION_PATTERN.test(text) || AUTH_TOKEN_PATTERN.test(text)) return "warning";
  if (NETWORK_PATTERN.test(text) || GPS_PATTERN.test(text)) return "info";
  return "warning";
}

export function isAuthTokenError(err) {
  return AUTH_TOKEN_PATTERN.test(getErrorMessage(err));
}

export function isNetworkError(err) {
  return NETWORK_PATTERN.test(getErrorMessage(err));
}

export function diagnoseErrorLocally(errorLike) {
  const message = typeof errorLike === "string"
    ? errorLike
    : `${errorLike?.message || ""} ${errorLike?.stack || ""}`;
  if (CHUNK_PATTERN.test(message)) {
    return {
      severity: "warning",
      likelyCause: "Naya app update deploy hua hai aur phone/browser ke paas purani cached JS file reh gayi hai.",
      quickFix: "Error Guard ne cache clear + fresh reload trigger kar diya hai. User ko bas ek hard reload (Ctrl+Shift+R) ya app close/reopen karna hai.",
      autoHandled: true,
    };
  }
  if (FIRESTORE_CRASH_PATTERN.test(message)) {
    return {
      severity: "critical",
      likelyCause: "Firestore local cache / WebChannel state corrupt ho gaya tha (aksar multi-tab ya old cache se).",
      quickFix: "Error Guard ne Firestore IndexedDB cache wipe karke reload kiya hai. Dobara aaye to open tabs band karke fresh login karein.",
      autoHandled: true,
    };
  }
  if (AUTH_TOKEN_PATTERN.test(message)) {
    return {
      severity: "warning",
      likelyCause: "Login session token expire ho gaya ya auth network call fail hui.",
      quickFix: "Silent token refresh trigger hua hai. Agar fir bhi aaye to Logout → dubara Login karein.",
      autoHandled: true,
    };
  }
  if (PERMISSION_PATTERN.test(message)) {
    return {
      severity: "warning",
      likelyCause: "Firestore security rule ne request block ki (wrong role, inactive account, ya undeployed rules).",
      quickFix: "Check karein: user ka `role` aur `active` sahi hai ya nahi, aur agar rules edit hui hain to `firebase deploy --only firestore:rules` run karein.",
      autoHandled: false,
    };
  }
  if (NETWORK_PATTERN.test(message)) {
    return {
      severity: "info",
      likelyCause: "Internet slow/disconnect hua ya server temporary unavailable tha.",
      quickFix: "Internet reconnect hote hi queued error/action retry ho jayega. Agar baar-baar ho to Wi-Fi/mobile data check karein.",
      autoHandled: true,
    };
  }
  if (QUOTA_PATTERN.test(message)) {
    return {
      severity: "warning",
      likelyCause: "Browser storage (localStorage / cache) full ho gaya hai ya Firebase quota hit hua.",
      quickFix: "Health tab se 'Clear Cache' button dabayein. Agar `resource-exhausted` ho to Firebase console mein daily quota check karein.",
      autoHandled: false,
    };
  }
  if (GPS_PATTERN.test(message)) {
    return {
      severity: "info",
      likelyCause: "Phone mein Location permission band thi ya GPS accuracy weak thi.",
      quickFix: "Browser settings mein Location → Allow aur Precise/Exact Location ON karein.",
      autoHandled: false,
    };
  }
  if (/ServiceWorker/i.test(message)) {
    return {
      severity: "info",
      likelyCause: "Slow phone/network par PWA Service Worker start hone mein timeout hua.",
      quickFix: "App normally chalta rehta hai; next reload par Service Worker dobara register ho jayega.",
      autoHandled: true,
    };
  }
  return {
    severity: "warning",
    likelyCause: "Runtime JavaScript ya component render error aaya hai.",
    quickFix: "'AI Diagnose' dabayein ya Stack trace dekhkar exact file/line developer ko bhejein.",
    autoHandled: false,
  };
}

export async function trySilentTokenRefresh(getCurrentUser) {
  if (typeof Date.now !== "function") return false;
  if (Date.now() - lastTokenRefreshAt < TOKEN_REFRESH_COOLDOWN_MS) return false;
  try {
    const user = typeof getCurrentUser === "function" ? getCurrentUser() : null;
    if (!user || typeof user.getIdToken !== "function") return false;
    lastTokenRefreshAt = Date.now();
    await user.getIdToken(true);
    return true;
  } catch {
    return false;
  }
}

export function sanitizeCorruptLocalStorage() {
  if (typeof localStorage === "undefined") return 0;
  let removed = 0;
  try {
    const keys = Object.keys(localStorage);
    for (const key of keys) {
      if (!/^ep_/i.test(key) && !key.startsWith("eat_and_park")) continue;
      if (key === QUEUE_KEY) {
        try {
          const parsed = JSON.parse(localStorage.getItem(key) || "[]");
          if (!Array.isArray(parsed)) {
            localStorage.removeItem(key);
            removed += 1;
          }
        } catch {
          localStorage.removeItem(key);
          removed += 1;
        }
        continue;
      }
      const raw = localStorage.getItem(key);
      if (raw && (raw.startsWith("{") || raw.startsWith("["))) {
        try {
          JSON.parse(raw);
        } catch {
          localStorage.removeItem(key);
          removed += 1;
        }
      }
    }
  } catch {
    return removed;
  }
  return removed;
}

export function buildErrorPayload(err, { source = "runtime", route = "/", context = "" } = {}) {
  const message = redactSensitive(getErrorMessage(err)).slice(0, 400);
  if (!message) return null;
  const safeRoute = normalizeRoutePath(route);
  const safeSource = String(source || "runtime").slice(0, 40);
  const safeContext = redactSensitive(context).slice(0, 200);
  const localDiag = diagnoseErrorLocally({ message, stack: getErrorStack(err) });
  const fingerprint = buildErrorFingerprint({ route: safeRoute, source: safeSource, message });
  const severity = classifyErrorSeverity({ message, source: safeSource });
  const userAgent = typeof navigator !== "undefined" ? String(navigator.userAgent || "").slice(0, 180) : "";

  return {
    fingerprint,
    route: safeRoute,
    source: safeSource,
    severity,
    message,
    stack: getErrorStack(err),
    context: safeContext,
    status: "open",
    autoHandled: Boolean(localDiag.autoHandled),
    likelyCause: localDiag.likelyCause.slice(0, 300),
    quickFix: localDiag.quickFix.slice(0, 300),
    userAgent,
    createdAt: Date.now(),
  };
}

function readQueue() {
  if (typeof localStorage === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.slice(-MAX_QUEUE_SIZE) : [];
  } catch {
    return [];
  }
}

function writeQueue(items) {
  if (typeof localStorage === "undefined") return;
  try {
    if (!items.length) localStorage.removeItem(QUEUE_KEY);
    else localStorage.setItem(QUEUE_KEY, JSON.stringify(items.slice(-MAX_QUEUE_SIZE)));
  } catch {
    // Ignore storage errors inside error reporter.
  }
}

export function shouldReportFingerprint(fingerprint, now = Date.now()) {
  if (!fingerprint || sessionReportCount >= MAX_REPORTS_PER_SESSION) return false;
  const last = reportedFingerprints.get(fingerprint);
  if (last !== undefined && now - last < DEDUPE_WINDOW_MS) return false;
  reportedFingerprints.set(fingerprint, now);
  sessionReportCount += 1;
  return true;
}

export function resetErrorGuardStateForTests() {
  reportedFingerprints.clear();
  sessionReportCount = 0;
  lastTokenRefreshAt = 0;
  isReporting = false;
  flushingPromise = null;
}

async function persistErrorEntry(entry) {
  const { auth, db } = await import("../firebase");
  const { addDoc, collection } = await import("firebase/firestore");
  const currentUser = auth.currentUser;
  if (!currentUser) return false;
  await addDoc(collection(db, "appErrors"), {
    fingerprint: entry.fingerprint,
    route: entry.route,
    source: entry.source,
    severity: entry.severity,
    message: entry.message,
    stack: entry.stack || "",
    context: entry.context || "",
    status: "open",
    autoHandled: Boolean(entry.autoHandled),
    likelyCause: entry.likelyCause || "",
    quickFix: entry.quickFix || "",
    userAgent: entry.userAgent || "",
    uid: String(currentUser.uid || "").slice(0, 128),
    isAnonymous: Boolean(currentUser.isAnonymous),
    createdAt: Number(entry.createdAt) || Date.now(),
  });
  return true;
}

export function flushErrorQueue() {
  if (typeof window === "undefined" || (typeof navigator !== "undefined" && !navigator.onLine)) {
    return Promise.resolve(0);
  }
  if (flushingPromise) return flushingPromise;
  flushingPromise = (async () => {
    const queue = readQueue();
    if (!queue.length) return 0;
    const remaining = [];
    let sent = 0;
    for (const item of queue) {
      try {
        const ok = await persistErrorEntry(item);
        if (ok) sent += 1;
        else remaining.push(item);
      } catch {
        remaining.push(item);
      }
    }
    writeQueue(remaining);
    return sent;
  })().finally(() => {
    flushingPromise = null;
  });
  return flushingPromise;
}

export async function reportAppError(err, options = {}) {
  if (typeof window === "undefined" || isReporting) return false;
  if (isIgnoredBrowserNoise(err)) return false;
  const route = options.route || window.location?.pathname || "/";
  const payload = buildErrorPayload(err, { ...options, route });
  if (!payload) return false;
  if (!shouldReportFingerprint(payload.fingerprint)) return false;

  isReporting = true;
  try {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const queue = readQueue();
      queue.push(payload);
      writeQueue(queue);
      return false;
    }
    const ok = await persistErrorEntry(payload);
    if (!ok) {
      const queue = readQueue();
      queue.push(payload);
      writeQueue(queue);
    }
    return ok;
  } catch {
    const queue = readQueue();
    queue.push(payload);
    writeQueue(queue);
    return false;
  } finally {
    isReporting = false;
  }
}

export function getQueuedErrorCount() {
  return readQueue().length;
}
