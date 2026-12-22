import React from "react";

const CHUNK_ERR_PATTERN = /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk \d+ failed|ChunkLoadError|error loading dynamically imported module/i;
const CHUNK_RELOAD_KEY = "ep_chunk_reload_ts";

function tryChunkReload(error) {
  if (!error) return false;
  const msg = String(error.message || error.name || error);
  if (!CHUNK_ERR_PATTERN.test(msg)) return false;
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

async function hardReloadApp() {
  try {
    if ("caches" in window) {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith("eat-and-park-shell-"))
          .map((name) => caches.delete(name)),
      );
    }
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((reg) => reg.update().catch(() => {})));
    }
  } catch {
    // Fall back to regular reload.
  }
  window.location.reload();
}

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error("[Route ErrorBoundary]", error, info?.componentStack);
    tryChunkReload(error);
  }

  reset = () => {
    this.setState({ hasError: false, error: null });
    if (typeof this.props.onReset === "function") this.props.onReset();
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    const errorMsg = String(this.state.error?.message || "").trim();

    return (
      <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 20, background: "#0B111A", color: "#F8FAFC", boxSizing: "border-box", fontFamily: "system-ui, sans-serif" }}>
        <section role="alert" style={{ width: "min(380px, 100%)", textAlign: "center", background: "#161F2F", border: "1px solid #273449", borderRadius: 14, padding: 22 }}>
          <div style={{ fontSize: 42, marginBottom: 8 }}>⚠️</div>
          <h1 style={{ margin: "0 0 8px", fontSize: 20 }}>Ye page abhi load nahi hua</h1>
          <p style={{ margin: "0 0 12px", color: "#AAB4C3", fontSize: 13, lineHeight: 1.5 }}>Screen reload karke dobara try karein. Agar dikkat rahe, internet aur app page check karein.</p>
          {errorMsg && (
            <p style={{ margin: "0 0 14px", color: "#FCA5A5", fontSize: 11, wordBreak: "break-word", opacity: 0.9 }}>
              {errorMsg}
            </p>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <button type="button" onClick={this.reset} style={{ minHeight: 44, border: "1px solid #475569", borderRadius: 8, background: "transparent", color: "#F8FAFC", fontWeight: 800, cursor: "pointer" }}>Dobara try karo</button>
            <button type="button" onClick={hardReloadApp} style={{ minHeight: 44, border: 0, borderRadius: 8, background: "#F97316", color: "#fff", fontWeight: 800, cursor: "pointer" }}>Page reload</button>
          </div>
        </section>
      </main>
    );
  }
}
