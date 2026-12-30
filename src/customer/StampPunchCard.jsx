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
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <div className="text-[13px] font-bold text-[#1C1C1C]">
            {rewardAvailable ? "🎉 Free Stamp Reward Unlocked!" : "✨ Stamp Loyalty Card"}
          </div>
          <div className="mt-0.5 text-[11.5px] font-medium text-[#4B5563]">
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
          className="ep-cust-press ep-z-compact h-9 rounded-xl border-0 px-3 text-xs font-bold"
          style={{
            background: noteAdded ? "#1C9D49" : rewardAvailable ? "#E23744" : "#E5E7EB",
            color: rewardAvailable || noteAdded ? "#fff" : "#6B7280",
            cursor: rewardAvailable ? "pointer" : "not-allowed",
          }}
        >
          {noteAdded ? "✓ Added" : rewardAvailable ? "Redeem" : "Locked"}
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
