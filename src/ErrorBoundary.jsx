import React from "react";
import { hardReloadWithFreshCache, isChunkLoadError, tryRecover } from "./recover";
import { reportAppError } from "./lib/errorGuard";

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
    void reportAppError(error, {
      source: "error-boundary",
      route: typeof window !== "undefined" ? window.location.pathname : "/",
      context: String(info?.componentStack || "").slice(0, 180),
    });
    void tryRecover(error);
  }

  reset = () => {
    this.setState({ hasError: false, error: null });
    if (typeof this.props.onReset === "function") this.props.onReset();
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    const isStaleChunk = isChunkLoadError(this.state.error);
    const errorMsg = String(this.state.error?.message || "").trim();

    return (
      <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 20, background: "#0B111A", color: "#F8FAFC", boxSizing: "border-box", fontFamily: "system-ui, sans-serif" }}>
        <section role="alert" style={{ width: "min(380px, 100%)", textAlign: "center", background: "#161F2F", border: "1px solid #273449", borderRadius: 14, padding: 22 }}>
          <div style={{ fontSize: 42, marginBottom: 8 }}>{isStaleChunk ? "🔄" : "⚠️"}</div>
          <h1 style={{ margin: "0 0 8px", fontSize: 20 }}>
            {isStaleChunk ? "Naya app update aaya hai" : "Ye page abhi load nahi hua"}
          </h1>
          <p style={{ margin: "0 0 12px", color: "#AAB4C3", fontSize: 13, lineHeight: 1.5 }}>
            {isStaleChunk
              ? "App ka naya version load karne ke liye ek baar reload karein."
              : "Screen reload karke dobara try karein. Agar dikkat rahe, internet aur app page check karein."}
          </p>
          {!isStaleChunk && errorMsg && (
            <p style={{ margin: "0 0 14px", color: "#FCA5A5", fontSize: 11, wordBreak: "break-word", opacity: 0.9 }}>
              {errorMsg}
            </p>
          )}
          <div style={{ display: "grid", gridTemplateColumns: isStaleChunk ? "1fr" : "1fr 1fr", gap: 8 }}>
            {!isStaleChunk && (
              <button type="button" onClick={this.reset} style={{ minHeight: 44, border: "1px solid #475569", borderRadius: 8, background: "transparent", color: "#F8FAFC", fontWeight: 800, cursor: "pointer" }}>Dobara try karo</button>
            )}
            <button type="button" onClick={hardReloadWithFreshCache} style={{ minHeight: 44, border: 0, borderRadius: 8, background: "#F97316", color: "#fff", fontWeight: 800, cursor: "pointer" }}>Page reload</button>
          </div>
        </section>
      </main>
    );
  }
}
