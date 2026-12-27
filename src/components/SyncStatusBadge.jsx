import React, { useEffect, useRef, useState } from "react";
import { onSnapshotsInSync } from "firebase/firestore";
import { db } from "../firebase";

export function useSyncStatus() {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine
  );
  const [syncing, setSyncing] = useState(false);
  const reconnectingRef = useRef(false);
  const fallbackTimerRef = useRef(null);

  useEffect(() => {
    const clearTimer = () => {
      if (fallbackTimerRef.current) {
        clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    };

    const handleOffline = () => {
      clearTimer();
      reconnectingRef.current = false;
      setOnline(false);
      setSyncing(false);
    };

    const handleOnline = () => {
      setOnline(true);
      reconnectingRef.current = true;
      setSyncing(true);
      // Fallback in case no active snapshot listener triggers onSnapshotsInSync immediately.
      clearTimer();
      fallbackTimerRef.current = setTimeout(() => {
        reconnectingRef.current = false;
        setSyncing(false);
      }, 4000);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    let unsubSync = () => {};
    try {
      unsubSync = onSnapshotsInSync(db, () => {
        if (reconnectingRef.current) {
          clearTimer();
          reconnectingRef.current = false;
          setSyncing(false);
        }
      });
    } catch (error) {
      console.warn("onSnapshotsInSync unavailable:", error);
    }

    return () => {
      clearTimer();
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      try {
        unsubSync();
      } catch {
        // Safe cleanup
      }
    };
  }, []);

  if (!online) return "offline";
  if (syncing) return "syncing";
  return "online";
}

const STATUS_META = {
  dark: {
    online: {
      label: "Online • Synced",
      shortLabel: "Online",
      dot: "#22C55E",
      bg: "rgba(22,163,74,0.22)",
      border: "rgba(134,239,172,0.5)",
      color: "#DCFCE7",
    },
    syncing: {
      label: "Syncing...",
      shortLabel: "Syncing...",
      dot: "#38BDF8",
      bg: "rgba(14,165,233,0.24)",
      border: "rgba(125,211,252,0.55)",
      color: "#E0F2FE",
    },
    offline: {
      label: "Offline Mode • Saving Locally",
      shortLabel: "Offline",
      dot: "#F59E0B",
      bg: "rgba(217,119,6,0.28)",
      border: "rgba(252,211,77,0.6)",
      color: "#FEF3C7",
    },
  },
  light: {
    online: {
      label: "Online • Synced",
      shortLabel: "Online",
      dot: "#16A34A",
      bg: "#ECFDF5",
      border: "#86EFAC",
      color: "#166534",
    },
    syncing: {
      label: "Syncing...",
      shortLabel: "Syncing...",
      dot: "#0284C7",
      bg: "#F0F9FF",
      border: "#7DD3FC",
      color: "#075985",
    },
    offline: {
      label: "Offline Mode • Saving Locally",
      shortLabel: "Offline",
      dot: "#D97706",
      bg: "#FFFBEB",
      border: "#FCD34D",
      color: "#92400E",
    },
  },
};

export default function SyncStatusBadge({ compact = false, tone = "dark", style }) {
  const status = useSyncStatus();
  const palette = STATUS_META[tone] || STATUS_META.dark;
  const meta = palette[status];

  return (
    <span
      role="status"
      aria-live="polite"
      title={meta.label}
      className="ep-sync-badge"
      data-sync-status={status}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: compact ? "4px 7px" : "4px 9px",
        borderRadius: 999,
        background: meta.bg,
        border: `1px solid ${meta.border}`,
        color: meta.color,
        fontSize: compact ? 10 : 11,
        fontWeight: 700,
        lineHeight: 1,
        whiteSpace: "nowrap",
        flexShrink: 0,
        letterSpacing: "0.01em",
        ...style,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: meta.dot,
          flexShrink: 0,
          boxShadow: `0 0 0 2px ${meta.dot}33`,
        }}
      />
      <span>{compact ? meta.shortLabel : meta.label}</span>
    </span>
  );
}
