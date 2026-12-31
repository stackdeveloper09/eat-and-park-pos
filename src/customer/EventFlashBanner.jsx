import { memo } from "react";
import { formatEventPriceSummary } from "../lib/eventBooking";

const EventFlashBanner = memo(function EventFlashBanner({ event, onBookNow }) {
  if (!event || !event.enabled) return null;

  const priceSummary = formatEventPriceSummary(event);

  return (
    <div style={{ padding: "12px 14px 0" }}>
      <style>{`
        @keyframes epEventPulse {
          0%, 100% { box-shadow: 0 8px 24px rgba(225, 29, 72, 0.34), 0 0 0 0 rgba(251, 191, 36, 0.55); }
          50% { box-shadow: 0 10px 30px rgba(225, 29, 72, 0.5), 0 0 0 5px rgba(251, 191, 36, 0); }
        }
        @keyframes epEventDot {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.35; transform: scale(1.25); }
        }
        @keyframes epEventShine {
          0% { transform: translateX(-120%); }
          60%, 100% { transform: translateX(220%); }
        }
      `}</style>
      <section
        role="button"
        tabIndex={0}
        aria-label={`${event.title} — ${event.ctaLabel || "Book Now"}`}
        onClick={onBookNow}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onBookNow?.();
          }
        }}
        style={{
          position: "relative",
          overflow: "hidden",
          borderRadius: 18,
          padding: "13px 14px",
          background: "linear-gradient(125deg, #1E1033 0%, #9F1239 48%, #EA580C 100%)",
          border: "1.5px solid #FDE047",
          color: "#FFFFFF",
          cursor: "pointer",
          animation: "epEventPulse 2s ease-in-out infinite",
          fontFamily: "Poppins, system-ui, -apple-system, sans-serif",
          textAlign: "left",
        }}
      >
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            background: "linear-gradient(105deg, transparent 30%, rgba(255,255,255,0.22) 50%, transparent 70%)",
            animation: "epEventShine 3.2s ease-in-out infinite",
            pointerEvents: "none",
          }}
        />
        <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "2px 8px", borderRadius: 999, background: "rgba(253, 224, 71, 0.22)", border: "1px solid rgba(253, 224, 71, 0.65)", fontSize: 9.5, fontWeight: 800, letterSpacing: "0.06em", color: "#FEF08A" }}>
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#FDE047", animation: "epEventDot 1s ease-in-out infinite" }} />
              <span>{event.badge || "TONIGHT'S EVENT"}</span>
            </div>
            <div style={{ marginTop: 5, fontSize: 16, fontWeight: 800, lineHeight: 1.2, color: "#FFFFFF" }}>
              🎉 {event.title}
            </div>
            <div style={{ marginTop: 2, fontSize: 11.5, color: "rgba(255,255,255,0.9)", lineHeight: 1.3 }}>
              {event.subtitle}
            </div>
            <div style={{ marginTop: 5, display: "flex", flexWrap: "wrap", gap: 6, fontSize: 10.5, fontWeight: 700, color: "#FEF08A" }}>
              <span>📅 {event.date} · {event.time}</span>
              <span>· {priceSummary}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onBookNow?.();
            }}
            className="ep-cust-press ep-z-compact"
            style={{
              flexShrink: 0,
              height: 38,
              padding: "0 14px",
              borderRadius: 12,
              border: "none",
              background: "linear-gradient(135deg, #FDE047 0%, #F59E0B 100%)",
              color: "#1C1917",
              fontSize: 12,
              fontWeight: 800,
              cursor: "pointer",
              boxShadow: "0 4px 14px rgba(0,0,0,0.28)",
              whiteSpace: "nowrap",
            }}
          >
            {event.ctaLabel || "Book Now"} ›
          </button>
        </div>
      </section>
    </div>
  );
});

export default EventFlashBanner;
