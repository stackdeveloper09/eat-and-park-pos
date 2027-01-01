import {
  flushErrorQueue,
  isAuthTokenError,
  isIgnoredBrowserNoise,
  isNetworkError,
  reportAppError,
  sanitizeCorruptLocalStorage,
  trySilentTokenRefresh,
} from "./lib/errorGuard";

const RELOAD_FLAG = "ep_fs_recover_ts";
const CHUNK_RELOAD_FLAG = "ep_chunk_recover_ts";
const RELOAD_COOLDOWN_MS = 60_000;
const FS_ERROR_PATTERN = /INTERNAL ASSERTION FAILED|isCorePipeline|getTargetData/i;
const CHUNK_ERROR_PATTERN = /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk \d+ failed|ChunkLoadError|error loading dynamically imported module|reading 'default'/i;

function getErrorMessage(err) {
  if (!err) return "";
  const reasonMsg = err.reason && typeof err.reason === "object" && err.reason.message;
  return String(err.message || reasonMsg || err.reason || err);
}

function isFirestoreCrash(err) {
  return FS_ERROR_PATTERN.test(getErrorMessage(err));
}

export function isChunkLoadError(err) {
  return CHUNK_ERROR_PATTERN.test(getErrorMessage(err));
}

async function clearAppCachesAndUpdateSW() {
  try {
    if ("caches" in window) {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => /workbox|eat-and-park-shell|precache/i.test(name))
          .map((name) => caches.delete(name).catch(() => {})),
      );
    }
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        regs.map(async (reg) => {
          try {
            await reg.update();
            if (reg.waiting) reg.waiting.postMessage({ type: "SKIP_WAITING" });
          } catch (_) {}
        }),
      );
    }
  } catch (e) { console.warn("[recover] cache clear failed:", e); }
}

async function wipeFirestoreIndexedDB() {
  if (typeof indexedDB === "undefined") return;
  try {
    const dbs = indexedDB.databases ? await indexedDB.databases() : [];
    await Promise.all(
      dbs.filter((d) => d.name && d.name.toLowerCase().includes("firestore"))
        .map((d) => new Promise((res) => {
          const r = indexedDB.deleteDatabase(d.name);
          r.onsuccess = r.onerror = r.onblocked = () => res();
        }))
    );
  } catch (e) { console.warn("[recover] IDB wipe failed:", e); }
}

export async function hardReloadWithFreshCache() {
  await clearAppCachesAndUpdateSW();
  const url = new URL(window.location.href);
  url.searchParams.set("_r", String(Date.now()));
  window.location.replace(url.toString());
}

export async function tryRecover(err) {
  if (isChunkLoadError(err)) {
    try {
      const last = Number(sessionStorage.getItem(CHUNK_RELOAD_FLAG) || 0);
      if (Date.now() - last < RELOAD_COOLDOWN_MS) return false;
      sessionStorage.setItem(CHUNK_RELOAD_FLAG, String(Date.now()));
    } catch (_) {}
    console.warn("[recover] Stale chunk after deploy → refresh cache + reload");
    await hardReloadWithFreshCache();
    return true;
  }
  if (!isFirestoreCrash(err)) return false;
  try {
    const last = Number(sessionStorage.getItem(RELOAD_FLAG) || 0);
    if (Date.now() - last < RELOAD_COOLDOWN_MS) return false;
    sessionStorage.setItem(RELOAD_FLAG, String(Date.now()));
  } catch (_) {}
  console.warn("[recover] Firestore crash → wipe cache + reload");
  await wipeFirestoreIndexedDB();
  window.location.reload();
  return true;
}

function showRuntimeBanner(message, tone = "error") {
  try {
    let banner = document.getElementById("ep-runtime-banner");
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "ep-runtime-banner";
      banner.setAttribute("role", "status");
      Object.assign(banner.style, {
        position: "fixed", left: "12px", right: "12px", bottom: "12px", zIndex: "100000",
        maxWidth: "420px", margin: "0 auto", padding: "10px 12px", borderRadius: "10px",
        fontSize: "12px", fontWeight: "800",
        boxSizing: "border-box", textAlign: "center", boxShadow: "0 8px 24px rgba(0,0,0,.25)",
      });
      document.body.appendChild(banner);
    }
    if (tone === "ok") {
      banner.style.background = "#14532D";
      banner.style.color = "#DCFCE7";
    } else if (tone === "info") {
      banner.style.background = "#1E293B";
      banner.style.color = "#FCD34D";
    } else {
      banner.style.background = "#451A1A";
      banner.style.color = "#FCA5A5";
    }
    banner.textContent = message;
    window.clearTimeout(window.__epRuntimeBannerTimer);
    window.__epRuntimeBannerTimer = window.setTimeout(() => banner?.remove(), 7000);
  } catch (_) {}
}

async function handleSelfHeal(err, source) {
  if (isAuthTokenError(err)) {
    try {
      const { auth } = await import("./firebase");
      const refreshed = await trySilentTokenRefresh(() => auth.currentUser);
      if (refreshed) {
        showRuntimeBanner("Session auto-refresh ho gaya — dobara try karein.", "info");
      }
    } catch (_) {}
  }
  void reportAppError(err, { source, route: window.location?.pathname || "/" });
}

if (typeof window !== "undefined") {
  sanitizeCorruptLocalStorage();
  window.addEventListener("online", () => {
    void flushErrorQueue();
    showRuntimeBanner("Internet wapas aa gaya — sync chal raha hai ✓", "ok");
  });
  window.addEventListener("offline", () => {
    showRuntimeBanner("Internet disconnect hua — reconnect hote hi resume hoga.", "info");
  });
  window.setTimeout(() => {
    void flushErrorQueue();
  }, 4500);
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((err) => {
        console.warn("[sw] registration skipped:", err?.message || err);
      });
    });
  }
  window.addEventListener("vite:preloadError", (e) => {
    e.preventDefault();
    showRuntimeBanner("Naya update load ho raha hai...", "info");
    void reportAppError(e.payload || "Failed to fetch dynamically imported module", {
      source: "vite-preload",
      route: window.location?.pathname || "/",
    });
    void tryRecover(e.payload || "Failed to fetch dynamically imported module");
  });
  window.addEventListener("error", (e) => {
    const err = e.error || e.message;
    if (isIgnoredBrowserNoise(err)) return;
    void tryRecover(err);
    void handleSelfHeal(err, "window-error");
    if (isChunkLoadError(err)) {
      showRuntimeBanner("Naya update load ho raha hai...", "info");
    } else if (isNetworkError(err)) {
      showRuntimeBanner("Network reconnect ho raha hai — dobara try karein.", "info");
    } else {
      showRuntimeBanner("Kuch galat hua. Error Guard ne report kar diya hai — page chalta rahega.");
    }
  });
  window.addEventListener("unhandledrejection", (e) => {
    if (isIgnoredBrowserNoise(e.reason)) return;
    void tryRecover(e.reason);
    void handleSelfHeal(e.reason, "unhandled-rejection");
    if (isChunkLoadError(e.reason)) {
      showRuntimeBanner("Naya update load ho raha hai...", "info");
    } else if (isNetworkError(e.reason)) {
      showRuntimeBanner("Network issue aaya — reconnect hote hi retry karein.", "info");
    } else {
      showRuntimeBanner("Network ya app action fail hua. Error Guard ne log kar liya hai.");
    }
  });
}
