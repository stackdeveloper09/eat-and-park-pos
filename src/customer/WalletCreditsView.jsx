import { memo, useState } from "react";

const TOP_UP_AMOUNTS = [100, 200, 500, 1000];

const WalletCreditsView = memo(function WalletCreditsView({
  balanceCoins = 0,
  tierName = "Bronze",
  coinLogs = [],
  coupons = [],
  onApplyCoupon,
  onShowToast,
  onClose,
}) {
  const [selectedTopUp, setSelectedTopUp] = useState(500);
  const cashbackCoupons = (coupons || []).filter((c) => c && c.active).slice(0, 3);

  const handleAddMoney = () => {
    if (onShowToast) {
      onShowToast(`₹${selectedTopUp} wallet top-up coming soon! Pay at counter to add EatCoins.`, "info");
    }
  };

  return (
    <div className="text-[#1C1C1C]">
      <div className="mb-4 flex items-center justify-between border-b border-gray-100 pb-3">
        <div>
          <div className="text-lg font-bold text-[#1C1C1C]" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>
            Wallet & Credits
          </div>
          <div className="text-[11.5px] text-[#6B7280]">EatCoins balance & recent activity</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close wallet"
          className="ep-z-compact grid h-9 w-9 cursor-pointer place-items-center rounded-full border-0 bg-[#F4F5F7] text-lg text-[#1C1C1C]"
        >
          ×
        </button>
      </div>

      {/* Balance card */}
      <div className="rounded-2xl border border-[#D6E4FF] bg-[#EEF4FF] p-4 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#2563EB]">
              Available Balance · {tierName}
            </div>
            <div className="mt-1 text-3xl font-extrabold text-[#1C1C1C]" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>
              {balanceCoins} <span className="text-base font-semibold text-[#4B5563]">Coins</span>
            </div>
          </div>
          <button
            type="button"
            onClick={handleAddMoney}
            className="ep-cust-press ep-z-compact h-10 shrink-0 cursor-pointer rounded-xl border-0 bg-[#E23744] px-3.5 text-xs font-bold text-white shadow-sm"
          >
            + Add Money
          </button>
        </div>

        <div className="mt-3.5 grid grid-cols-4 gap-2">
          {TOP_UP_AMOUNTS.map((amt) => {
            const active = selectedTopUp === amt;
            return (
              <button
                key={amt}
                type="button"
                onClick={() => setSelectedTopUp(amt)}
                className="ep-z-compact h-9 cursor-pointer rounded-xl text-xs font-bold transition"
                style={{
                  border: active ? "1.5px solid #E23744" : "1px solid #D6E4FF",
                  background: active ? "#FFF1F2" : "#fff",
                  color: active ? "#E23744" : "#1C1C1C",
                }}
              >
                ₹{amt}
              </button>
            );
          })}
        </div>
        <div className="mt-2.5 text-[11px] text-[#4B5563]">
          Earn EatCoins on every order. Selected quick top-up: <strong>₹{selectedTopUp}</strong> (counter preview).
        </div>
      </div>

      {/* Cashback coupon row */}
      {cashbackCoupons.length > 0 && (
        <div className="mt-4">
          <div className="mb-2 text-xs font-bold uppercase tracking-wider text-[#6B7280]">
            Cashback & Promo Coupons
          </div>
          <div className="ep-cust-coupon-rail">
            {cashbackCoupons.map((c) => (
              <button
                key={c.code}
                type="button"
                className="ep-cust-coupon-pill ep-z-compact"
                onClick={() => {
                  if (onApplyCoupon) onApplyCoupon(c.code);
                  onClose();
                }}
              >
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-[#1C1C1C]">{c.code}</div>
                  <div className="mt-0.5 text-[11px] text-[#4B5563]">
                    {c.discount}% off{c.min ? ` above ₹${c.min}` : ""}
                  </div>
                </div>
                <span className="shrink-0 text-[11px] font-bold text-[#E23744]">APPLY</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Recent transactions */}
      <div className="mt-4">
        <div className="mb-2 text-xs font-bold uppercase tracking-wider text-[#6B7280]">
          Recent Transactions
        </div>
        {coinLogs.length === 0 ? (
          <div className="rounded-2xl border border-gray-100 bg-[#F4F5F7] px-4 py-8 text-center text-xs text-[#6B7280]">
            No wallet transactions yet. Place an order to earn coins!
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {[...coinLogs].reverse().slice(0, 15).map((log, idx) => {
              const positive = Number(log.coins) > 0;
              return (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-gray-100 bg-white px-3.5 py-3 shadow-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-[#1C1C1C]">{log.reason || "Wallet update"}</div>
                    <div className="mt-0.5 text-[11px] text-[#6B7280]">
                      {new Date(log.timestamp).toLocaleString("en-IN")}
                    </div>
                  </div>
                  <div
                    className="shrink-0 text-[13px] font-bold"
                    style={{ color: positive ? "#1C9D49" : "#E23744" }}
                  >
                    {positive ? `+${log.coins}` : log.coins} 🪙
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
});

export default WalletCreditsView;
