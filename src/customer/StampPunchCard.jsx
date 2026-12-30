import { memo } from "react";

const StampPunchCard = memo(function StampPunchCard({
  stampCount = 0,
  threshold = 5,
  rewardAvailable = false,
  noteAdded = false,
  isLoggedIn = true,
  variant = "cart",
  onToggleRedeem,
  onOrderNow,
}) {
  const safeThreshold = Math.max(1, Math.min(12, Number(threshold) || 5));
  const filled = Math.min(safeThreshold, Math.max(0, Number(stampCount) || 0));
  const remaining = Math.max(0, safeThreshold - filled);
  const pct = Math.min(100, Math.round((filled / safeThreshold) * 100));
  const isHome = variant === "home";

  const headline = rewardAvailable
    ? "🎉 FREE Stamp Reward Unlocked!"
    : !isLoggedIn
      ? `Collect ${safeThreshold} Stamps, Get FREE Reward`
      : filled === 0
        ? `Start Your Stamp Card (0/${safeThreshold})`
        : `${filled}/${safeThreshold} Stamps Earned!`;

  const subtitle = rewardAvailable
    ? "Is order par FREE reward redeem karein — bas tap karein!"
    : !isLoggedIn
      ? `Har app order pe 1 stamp · ${safeThreshold} stamps par special FREE gift!`
      : remaining === 1
        ? "Bas 1 order aur — agla order aapka FREE Reward unlock karega! 🔥"
        : `Sirf ${remaining} orders aur — app se order karo & FREE Reward pao!`;

  const canClickAction = rewardAvailable ? Boolean(onToggleRedeem) : Boolean(onOrderNow);
  const actionLabel = rewardAvailable
    ? (noteAdded ? "✓ Added" : "Redeem FREE")
    : isHome
      ? (filled === 0 ? "Order & Earn" : "Add Stamp +")
      : (filled === 0 ? "Login & Earn" : `${remaining} left`);

  return (
    <section
      aria-label="Stamp Loyalty Card"
      style={{
        position: "relative",
        overflow: "hidden",
        borderRadius: 20,
        padding: isHome ? "14px 14px 13px" : "13px 13px 12px",
        background: rewardAvailable
          ? "linear-gradient(135deg, #16A34A 0%, #15803D 52%, #0F5132 100%)"
          : "linear-gradient(135deg, #1F1218 0%, #3B1220 48%, #9F1239 100%)",
        color: "#FFFFFF",
        boxShadow: rewardAvailable
          ? "0 10px 26px rgba(22, 163, 74, 0.28)"
          : "0 10px 24px rgba(159, 18, 57, 0.22)",
        border: rewardAvailable ? "1.5px solid #86EFAC" : "1.5px solid rgba(251, 191, 36, 0.45)",
        textAlign: "left",
        fontFamily: "Poppins, system-ui, -apple-system, sans-serif",
      }}
    >
      {/* Subtle decorative glow */}
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          top: -36,
          right: -28,
          width: 120,
          height: 120,
          borderRadius: "50%",
          background: "radial-gradient(circle, rgba(251, 191, 36, 0.34) 0%, transparent 70%)",
          pointerEvents: "none",
        }}
      />

      <div style={{ position: "relative", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "2px 8px", borderRadius: 999, background: "rgba(255,255,255,0.16)", border: "1px solid rgba(251,191,36,0.45)", fontSize: 10, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "#FDE68A" }}>
            <span>🎁</span>
            <span>App Exclusive Reward</span>
          </div>
          <div style={{ marginTop: 6, fontSize: isHome ? 15.5 : 14, fontWeight: 700, lineHeight: 1.25, color: "#FFFFFF" }}>
            {headline}
          </div>
          <div style={{ marginTop: 3, fontSize: 11.5, fontWeight: 500, lineHeight: 1.35, color: "rgba(255,255,255,0.88)" }}>
            {subtitle}
          </div>
        </div>

        <button
          type="button"
          aria-pressed={rewardAvailable ? noteAdded : undefined}
          disabled={!canClickAction}
          onClick={() => {
            if (rewardAvailable && onToggleRedeem) onToggleRedeem();
            else if (onOrderNow) onOrderNow();
          }}
          className="ep-cust-press ep-z-compact"
          style={{
            flexShrink: 0,
            height: 36,
            minHeight: 36,
            padding: "0 12px",
            borderRadius: 12,
            border: "none",
            background: rewardAvailable
              ? (noteAdded ? "#FFFFFF" : "#FDE047")
              : "linear-gradient(135deg, #FBBF24 0%, #F59E0B 100%)",
            color: rewardAvailable && noteAdded ? "#15803D" : "#1F2937",
            fontSize: 11.5,
            fontWeight: 800,
            cursor: canClickAction ? "pointer" : "default",
            boxShadow: "0 4px 12px rgba(0,0,0,0.2)",
            whiteSpace: "nowrap",
          }}
        >
          {actionLabel}
        </button>
      </div>

      {/* Stamp circles */}
      <div
        aria-label={`${filled} of ${safeThreshold} stamps earned`}
        style={{
          position: "relative",
          display: "grid",
          gridTemplateColumns: `repeat(${Math.min(safeThreshold, 6)}, minmax(0, 1fr))`,
          gap: 7,
          marginTop: 12,
        }}
      >
        {Array.from({ length: safeThreshold }, (_, idx) => {
          const isFilled = idx < filled;
          const isGoal = idx === safeThreshold - 1;
          return (
            <div
              key={idx}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                height: 44,
                borderRadius: 13,
                border: isFilled
                  ? "1.5px solid #FDE047"
                  : isGoal
                    ? "1.5px dashed #FDE047"
                    : "1.5px dashed rgba(255,255,255,0.38)",
                background: isFilled
                  ? "linear-gradient(135deg, #FACC15 0%, #F59E0B 100%)"
                  : isGoal
                    ? "rgba(251, 191, 36, 0.16)"
                    : "rgba(255,255,255,0.09)",
                color: isFilled ? "#1C1917" : isGoal ? "#FDE68A" : "rgba(255,255,255,0.8)",
                fontSize: isFilled ? 16 : isGoal ? 16 : 13,
                fontWeight: 800,
                boxShadow: isFilled ? "0 4px 10px rgba(250,204,21,0.35)" : "none",
              }}
            >
              <span>{isFilled ? "★" : isGoal ? "🎁" : idx + 1}</span>
              <span style={{ fontSize: 8.5, fontWeight: 700, lineHeight: 1, marginTop: 1, letterSpacing: "0.02em" }}>
                {isGoal ? "FREE" : isFilled ? "DONE" : `ORD ${idx + 1}`}
              </span>
            </div>
          );
        })}
      </div>

      {/* Progress bar */}
      <div style={{ marginTop: 11 }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, fontWeight: 700, color: "rgba(255,255,255,0.88)", marginBottom: 4 }}>
          <span>{filled} / {safeThreshold} stamps collected</span>
          <span style={{ color: "#FDE68A" }}>{rewardAvailable ? "100% READY!" : `${pct}%`}</span>
        </div>
        <div style={{ height: 7, borderRadius: 999, background: "rgba(255,255,255,0.2)", overflow: "hidden" }}>
          <div
            style={{
              height: "100%",
              width: `${Math.max(filled > 0 ? 10 : 0, pct)}%`,
              borderRadius: 999,
              background: rewardAvailable
                ? "#FFFFFF"
                : "linear-gradient(90deg, #FDE047 0%, #FB923C 100%)",
              transition: "width 0.35s ease",
            }}
          />
        </div>
      </div>
    </section>
  );
});

export default StampPunchCard;
