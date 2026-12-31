import { memo } from "react";
import { DEFAULT_STAMP_REWARD_THRESHOLD } from "../lib/stampRewards";

const StampPunchCard = memo(function StampPunchCard({
  stampCount = 0,
  threshold = DEFAULT_STAMP_REWARD_THRESHOLD,
  rewardAvailable = false,
  noteAdded = false,
  isLoggedIn = true,
  onToggleRedeem,
  onOrderNow,
}) {
  const safeThreshold = Math.max(1, Math.min(100, Math.round(Number(threshold) || DEFAULT_STAMP_REWARD_THRESHOLD)));
  const showPunchGrid = safeThreshold <= 12;
  const filled = Math.min(safeThreshold, Math.max(0, Number(stampCount) || 0));
  const remaining = Math.max(0, safeThreshold - filled);
  const pct = Math.min(100, Math.round((filled / safeThreshold) * 100));

  const triggerPrimaryAction = () => {
    if (rewardAvailable && onToggleRedeem) onToggleRedeem();
    else if (onOrderNow) onOrderNow();
  };

  const canClick = rewardAvailable ? Boolean(onToggleRedeem) : Boolean(onOrderNow);

  const headline = rewardAvailable
    ? "🎉 FREE Reward Unlocked!"
    : !isLoggedIn
      ? `${safeThreshold} Stamps = FREE Gift`
      : filled === 0
        ? `Stamp Card (0/${safeThreshold})`
        : `${filled}/${safeThreshold} Stamps Done`;

  const subtitle = rewardAvailable
    ? "Tap karke is order pe redeem karein"
    : !isLoggedIn
      ? "Tap to order & collect stamp #1"
      : remaining === 1
        ? "Bas 1 order aur — FREE gift! Tap to order"
        : `${remaining} orders left · Tap to order`;

  return (
    <section
      role={canClick ? "button" : undefined}
      tabIndex={canClick ? 0 : undefined}
      aria-label="Stamp Loyalty Card"
      onClick={canClick ? triggerPrimaryAction : undefined}
      onKeyDown={canClick ? (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          triggerPrimaryAction();
        }
      } : undefined}
      style={{
        position: "relative",
        overflow: "hidden",
        borderRadius: 15,
        padding: "10px 12px",
        cursor: canClick ? "pointer" : "default",
        background: rewardAvailable
          ? "linear-gradient(135deg, #16A34A 0%, #15803D 100%)"
          : "linear-gradient(135deg, #2B1018 0%, #881337 100%)",
        color: "#FFFFFF",
        boxShadow: rewardAvailable
          ? "0 6px 16px rgba(22, 163, 74, 0.24)"
          : "0 6px 16px rgba(136, 19, 55, 0.2)",
        border: rewardAvailable ? "1px solid #86EFAC" : "1px solid rgba(251, 191, 36, 0.45)",
        textAlign: "left",
        fontFamily: "Poppins, system-ui, -apple-system, sans-serif",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.2, color: "#FFFFFF" }}>
              {headline}
            </span>
            <span style={{ fontSize: 9, fontWeight: 800, padding: "1px 6px", borderRadius: 999, background: "rgba(251,191,36,0.22)", color: "#FDE68A", border: "1px solid rgba(251,191,36,0.4)" }}>
              {rewardAvailable ? "READY" : `${pct}%`}
            </span>
          </div>
          <div style={{ marginTop: 1, fontSize: 10.5, fontWeight: 500, color: "rgba(255,255,255,0.86)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {subtitle}
          </div>
        </div>

        <button
          type="button"
          aria-pressed={rewardAvailable ? noteAdded : undefined}
          disabled={!canClick}
          onClick={(e) => {
            e.stopPropagation();
            triggerPrimaryAction();
          }}
          className="ep-cust-press ep-z-compact"
          style={{
            flexShrink: 0,
            height: 28,
            minHeight: 28,
            padding: "0 10px",
            borderRadius: 9,
            border: "none",
            background: rewardAvailable
              ? (noteAdded ? "#FFFFFF" : "#FDE047")
              : "linear-gradient(135deg, #FBBF24 0%, #F59E0B 100%)",
            color: rewardAvailable && noteAdded ? "#15803D" : "#1F2937",
            fontSize: 10.5,
            fontWeight: 800,
            cursor: canClick ? "pointer" : "default",
            whiteSpace: "nowrap",
          }}
        >
          {rewardAvailable ? (noteAdded ? "✓ Added" : "Redeem") : "Order ›"}
        </button>
      </div>

      {/* Compact clickable stamp strip */}
      {showPunchGrid ? (
        <div
          aria-label={`${filled} of ${safeThreshold} stamps earned`}
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${Math.min(safeThreshold, 6)}, minmax(0, 1fr))`,
            gap: 5,
            marginTop: 8,
          }}
        >
          {Array.from({ length: safeThreshold }, (_, idx) => {
            const isFilled = idx < filled;
            const isGoal = idx === safeThreshold - 1;
            return (
              <button
                key={idx}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  triggerPrimaryAction();
                }}
                aria-label={isGoal ? "Free reward stamp — tap to order" : `Stamp ${idx + 1} — tap to order`}
                className="ep-z-compact"
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 2,
                  height: 26,
                  minHeight: 26,
                  padding: 0,
                  borderRadius: 8,
                  cursor: canClick ? "pointer" : "default",
                  border: isFilled
                    ? "1px solid #FDE047"
                    : isGoal
                      ? "1px dashed #FDE047"
                      : "1px dashed rgba(255,255,255,0.35)",
                  background: isFilled
                    ? "linear-gradient(135deg, #FACC15 0%, #F59E0B 100%)"
                    : isGoal
                      ? "rgba(251, 191, 36, 0.18)"
                      : "rgba(255,255,255,0.08)",
                  color: isFilled ? "#1C1917" : isGoal ? "#FDE68A" : "rgba(255,255,255,0.85)",
                  fontSize: 10.5,
                  fontWeight: 800,
                }}
              >
                <span>{isFilled ? "★" : isGoal ? "🎁" : idx + 1}</span>
                {isGoal && <span style={{ fontSize: 8.5, fontWeight: 800 }}>FREE</span>}
              </button>
            );
          })}
        </div>
      ) : (
        <div style={{ marginTop: 8, display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, fontWeight: 700, color: "rgba(255,255,255,0.9)" }}>
          <span>⭐ {filled} earned</span>
          <span style={{ color: "#FDE68A" }}>🎁 Goal: {safeThreshold} stamps</span>
        </div>
      )}

      {/* Slim progress bar */}
      <div style={{ marginTop: 7, height: 4, borderRadius: 999, background: "rgba(255,255,255,0.2)", overflow: "hidden" }}>
        <div
          style={{
            height: "100%",
            width: `${Math.max(filled > 0 ? 8 : 0, pct)}%`,
            borderRadius: 999,
            background: rewardAvailable ? "#FFFFFF" : "linear-gradient(90deg, #FDE047, #FB923C)",
            transition: "width 0.3s ease",
          }}
        />
      </div>
    </section>
  );
});

export default StampPunchCard;
