import { memo } from "react";

const StampPunchCard = memo(function StampPunchCard({
  stampCount = 0,
  threshold = 5,
  rewardAvailable = false,
  noteAdded = false,
  onToggleRedeem,
}) {
  const safeThreshold = Math.max(1, Math.min(12, Number(threshold) || 5));
  const filled = Math.min(safeThreshold, Math.max(0, Number(stampCount) || 0));
  const remaining = Math.max(0, safeThreshold - filled);

  return (
    <div className={`ep-cust-punch-card${rewardAvailable ? " is-ready" : ""}`}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 800, color: "#7c2d12" }}>
            {rewardAvailable ? "🎉 Free Stamp Reward Unlocked!" : "✨ Stamp Loyalty Card"}
          </div>
          <div style={{ fontSize: 11.5, color: "#9a3412", marginTop: 2, fontWeight: 600 }}>
            {rewardAvailable
              ? `${filled}/${safeThreshold} stamps complete — tap to redeem on this order`
              : `${filled}/${safeThreshold} stamps · ${remaining} more order${remaining === 1 ? "" : "s"} for a reward`}
          </div>
        </div>
        <button
          type="button"
          aria-pressed={noteAdded}
          disabled={!rewardAvailable}
          onClick={onToggleRedeem}
          className="ep-cust-press"
          style={{
            minHeight: 36,
            padding: "0 12px",
            border: 0,
            borderRadius: 10,
            background: noteAdded ? "#15803d" : rewardAvailable ? "#c2410c" : "#e7e5e4",
            color: rewardAvailable || noteAdded ? "#fff" : "#78716c",
            fontWeight: 700,
            fontSize: 12,
            cursor: rewardAvailable ? "pointer" : "not-allowed",
          }}
        >
          {noteAdded ? "✓ Reward added" : rewardAvailable ? "Redeem Now" : "Locked"}
        </button>
      </div>

      <div className="ep-cust-stamp-row" aria-label={`${filled} of ${safeThreshold} stamps earned`}>
        {Array.from({ length: safeThreshold }, (_, idx) => {
          const isFilled = idx < filled;
          const isGoal = idx === safeThreshold - 1;
          return (
            <span
              key={idx}
              className={`ep-cust-stamp${isFilled ? " is-filled" : ""}`}
            >
              {isFilled ? "✓" : isGoal ? "🎁" : idx + 1}
            </span>
          );
        })}
      </div>
    </div>
  );
});

export default StampPunchCard;
