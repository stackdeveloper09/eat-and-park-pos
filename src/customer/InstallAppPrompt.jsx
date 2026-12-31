import { memo, useEffect, useRef, useState } from "react";

const DISMISS_KEY = "enp_install_prompt_dismissed";

function isStandaloneApp() {
  if (typeof window === "undefined") return true;
  return Boolean(
    window.matchMedia?.("(display-mode: standalone)").matches
    || window.navigator?.standalone === true
    || document.referrer?.includes("android-app://")
  );
}

function detectInstallPlatform(ua = "", maxTouchPoints = 0, uaPlatform = "") {
  const s = String(ua || "");
  const p = String(uaPlatform || "");
  const isIos = /iPad|iPhone|iPod/i.test(s) || (/Macintosh/i.test(s) && maxTouchPoints > 1);
  const isAndroid = /Android/i.test(s) || /Android/i.test(p);
  const isInApp = /FBAN|FBAV|Instagram|WhatsApp|Line\/|Twitter|Snapchat|MicroMessenger/i.test(s);
  return { isIos, isAndroid, isMobile: isIos || isAndroid, isInApp };
}

const ShareIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#2563EB" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ display: "inline", verticalAlign: "-3px" }}>
    <path d="M12 3v12" />
    <path d="M7.5 7.5L12 3l4.5 4.5" />
    <path d="M5 13v6a2 2 0 002 2h10a2 2 0 002-2v-6" />
  </svg>
);

const InstallAppPrompt = memo(function InstallAppPrompt({ onShowToast }) {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [visible, setVisible] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [installing, setInstalling] = useState(false);
  const toastRef = useRef(onShowToast);
  useEffect(() => {
    toastRef.current = onShowToast;
  }, [onShowToast]);
  const [platform] = useState(() => {
    if (typeof navigator === "undefined") return { isIos: false, isAndroid: false, isMobile: false, isInApp: false };
    return detectInstallPlatform(
      navigator.userAgent,
      navigator.maxTouchPoints || 0,
      navigator.userAgentData?.platform || ""
    );
  });

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    if (isStandaloneApp()) return undefined;
    try {
      if (sessionStorage.getItem(DISMISS_KEY) === "1") return undefined;
    } catch { /* ignore */ }

    const applyPrompt = (e) => {
      if (!e) return;
      window.__epDeferredInstallPrompt = e;
      setDeferredPrompt(e);
      setVisible(true);
      setShowSteps(false);
    };

    const onBeforeInstall = (e) => {
      e.preventDefault();
      applyPrompt(e);
    };

    const onEarlyPromptReady = () => {
      if (window.__epDeferredInstallPrompt) {
        applyPrompt(window.__epDeferredInstallPrompt);
      }
    };

    const onAppInstalled = () => {
      window.__epDeferredInstallPrompt = null;
      setDeferredPrompt(null);
      setVisible(false);
      toastRef.current?.("🎉 Eat & Park app installed!", "success");
    };

    // Pick up event captured early in main.jsx before lazy App.jsx mounted
    if (window.__epDeferredInstallPrompt) {
      applyPrompt(window.__epDeferredInstallPrompt);
    }

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("ep-install-prompt-ready", onEarlyPromptReady);
    window.addEventListener("appinstalled", onAppInstalled);

    // Show immediately on link open for iOS & Android (even when beforeinstallprompt doesn't fire, like iOS Safari / in-app browsers)
    let timer;
    if (platform.isMobile) {
      timer = setTimeout(() => {
        setVisible(true);
        if (!window.__epDeferredInstallPrompt && (platform.isIos || (platform.isAndroid && platform.isInApp))) {
          setShowSteps(true);
        }
      }, 600);
    }

    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("ep-install-prompt-ready", onEarlyPromptReady);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, [platform.isMobile, platform.isIos, platform.isAndroid, platform.isInApp]);

  const handleDismiss = () => {
    setVisible(false);
    try { sessionStorage.setItem(DISMISS_KEY, "1"); } catch { /* ignore */ }
  };

  const handleInstall = async () => {
    if (deferredPrompt && !installing) {
      setInstalling(true);
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice?.outcome === "accepted") {
          setVisible(false);
          if (onShowToast) onShowToast("🎉 App install ho raha hai!", "success");
        }
      } catch {
        setShowSteps(true);
      } finally {
        window.__epDeferredInstallPrompt = null;
        setDeferredPrompt(null);
        setInstalling(false);
      }
      return;
    }
    setShowSteps((prev) => !prev);
  };

  if (!visible || isStandaloneApp()) return null;

  return (
    <div
      role="dialog"
      aria-label="Install Eat & Park App"
      style={{
        position: "fixed",
        left: "50%",
        bottom: "max(14px, env(safe-area-inset-bottom))",
        transform: "translateX(-50%)",
        width: "min(410px, calc(100% - 20px))",
        zIndex: 220,
        background: "#fff",
        color: "#1C1C1C",
        colorScheme: "light",
        borderRadius: 20,
        border: "1px solid #ECEEF2",
        boxShadow: "0 16px 44px rgba(17, 24, 39, 0.24)",
        padding: 14,
        textAlign: "left",
        fontFamily: "Poppins, system-ui, -apple-system, sans-serif",
      }}
      className="ep-cust-sheet"
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <img
          src="/icons/customer-192.png"
          alt="Eat & Park"
          style={{
            width: 48,
            height: 48,
            borderRadius: 14,
            objectFit: "cover",
            flexShrink: 0,
            border: "1px solid #ECEEF2",
            boxShadow: "0 4px 12px rgba(226,55,68,0.18)",
          }}
        />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: "#111827", lineHeight: 1.25 }}>
            Install Eat &amp; Park App
          </div>
          <div style={{ fontSize: 11.5, fontWeight: 500, color: "#4B5563", marginTop: 2, lineHeight: 1.3 }}>
            Faster ordering, live KOT tracking &amp; instant offers
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Close install popup"
          className="ep-z-compact"
          style={{
            width: 30,
            height: 30,
            minHeight: 30,
            padding: 0,
            borderRadius: "50%",
            border: "none",
            background: "#F3F4F6",
            color: "#374151",
            fontSize: 18,
            lineHeight: 1,
            cursor: "pointer",
            flexShrink: 0,
            display: "grid",
            placeItems: "center",
          }}
        >
          ×
        </button>
      </div>

      {showSteps && (
        <div
          style={{
            marginTop: 11,
            padding: "10px 12px",
            borderRadius: 14,
            background: "#EEF4FF",
            border: "1px solid #BFDBFE",
            fontSize: 12,
            color: "#1E3A8A",
            lineHeight: 1.45,
          }}
        >
          {platform.isIos ? (
            <>
              {platform.isInApp && (
                <div style={{ fontWeight: 700, color: "#B91C1C", marginBottom: 4 }}>
                  Pehle Safari browser mein open karein:
                </div>
              )}
              <div>
                <strong>1.</strong> Browser ke <strong>Share</strong> icon (<ShareIcon />) par tap karein
              </div>
              <div style={{ marginTop: 3 }}>
                <strong>2.</strong> Neeche scroll karke <strong>Add to Home Screen (+)</strong> chunein
              </div>
              <div style={{ marginTop: 3 }}>
                <strong>3.</strong> Top right mein <strong>Add</strong> par tap karein — done!
              </div>
            </>
          ) : (
            <>
              {platform.isInApp && (
                <div style={{ fontWeight: 700, color: "#B91C1C", marginBottom: 4 }}>
                  Pehle Chrome browser mein open karein:
                </div>
              )}
              <div>
                <strong>1.</strong> Browser menu <strong>(⋮)</strong> par tap karein
              </div>
              <div style={{ marginTop: 3 }}>
                <strong>2.</strong> <strong>Install app</strong> ya <strong>Add to Home screen</strong> chunein
              </div>
            </>
          )}
        </div>
      )}

      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button
          type="button"
          onClick={handleDismiss}
          className="ep-z-compact"
          style={{
            flex: "0 0 auto",
            height: 40,
            minHeight: 40,
            padding: "0 16px",
            borderRadius: 12,
            border: "1px solid #E5E7EB",
            background: "#F9FAFB",
            color: "#374151",
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          Later
        </button>
        <button
          type="button"
          onClick={handleInstall}
          disabled={installing}
          className="ep-z-compact ep-cust-press"
          style={{
            flex: 1,
            height: 40,
            minHeight: 40,
            padding: "0 14px",
            borderRadius: 12,
            border: "none",
            background: "linear-gradient(135deg, #E23744, #C82333)",
            color: "#fff",
            fontSize: 13.5,
            fontWeight: 700,
            cursor: "pointer",
            boxShadow: "0 6px 16px rgba(226,55,68,0.28)",
          }}
        >
          {deferredPrompt
            ? (installing ? "Installing..." : "⬇ Install App Now")
            : platform.isIos
              ? (showSteps ? "Got it — Hide Steps" : "How to Install (iPhone)")
              : (showSteps ? "Hide Steps" : "How to Install (Android)")}
        </button>
      </div>
    </div>
  );
});

export default InstallAppPrompt;
