import { memo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import StampPunchCard from "./StampPunchCard";
import { DEFAULT_STAMP_REWARD_THRESHOLD } from "../lib/stampRewards";

const TOP_UP_AMOUNTS = [100, 200, 500, 1000];

const WalletCreditsView = memo(function WalletCreditsView({
  balanceCoins = 0,
  tierName = "Bronze",
  stampCount = 0,
  stampThreshold = DEFAULT_STAMP_REWARD_THRESHOLD,
  stampRewardAvailable = false,
  isLoggedIn = true,
  coinLogs = [],
  coupons = [],
  upiId = "",
  restaurantName = "Eat & Park",
  whatsapp = "",
  custName = "",
  custPhone = "",
  table = 1,
  onPayUpi,
  onNotifyTopUp,
  onApplyCoupon,
  onShowToast,
  onClose,
}) {
  const [selectedTopUp, setSelectedTopUp] = useState(500);
  const [customAmount, setCustomAmount] = useState("");
  const [showTopUpPay, setShowTopUpPay] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notifying, setNotifying] = useState(false);
  const [notified, setNotified] = useState(false);

  const cashbackCoupons = (coupons || []).filter((c) => c && c.active).slice(0, 3);
  const topUpAmount = customAmount.trim() !== ""
    ? Math.max(0, Math.round(Number(customAmount) || 0))
    : selectedTopUp;
  const isValidAmount = topUpAmount >= 10 && topUpAmount <= 50000;
  const upiNote = `Wallet TopUp ${custPhone || custName || "Guest"}`.slice(0, 40);
  const upiUrl = upiId && isValidAmount
    ? `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(restaurantName)}&am=${topUpAmount}&cu=INR&tn=${encodeURIComponent(upiNote)}`
    : "";

  const handleAddMoneyClick = () => {
    if (!isValidAmount) {
      if (onShowToast) onShowToast("⚠️ ₹10 se ₹50,000 ke beech amount daalo", "error");
      return;
    }
    if (!upiId) {
      if (onShowToast) onShowToast("⚠️ UPI ID configured nahi hai — counter par pay karein", "warning");
      return;
    }
    setNotified(false);
    setShowTopUpPay((prev) => !prev);
  };

  const handleCopyUpi = async () => {
    if (!upiId) return;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(upiId);
    } catch { /* ignore */ }
    setCopied(true);
    if (onShowToast) onShowToast(`📋 UPI ID copied: ${upiId}`, "success");
    setTimeout(() => setCopied(false), 1800);
  };

  const handleNotifyStaff = async () => {
    if (notifying || !isValidAmount) return;
    setNotifying(true);
    try {
      if (onNotifyTopUp) {
        const ok = await onNotifyTopUp(topUpAmount);
        if (ok) {
          setNotified(true);
          if (onShowToast) onShowToast(`✅ Staff ko ₹${topUpAmount} wallet top-up alert bhej diya!`, "success");
        } else if (onShowToast) {
          onShowToast("⚠️ Alert nahi gaya — WhatsApp ya counter par confirmation dikhao", "warning");
        }
      }
    } finally {
      setNotifying(false);
    }
  };

  const handleWhatsAppConfirm = () => {
    if (!whatsapp) return;
    const text = `💳 *WALLET TOP-UP*\nName: ${custName || "Guest"}\nPhone: ${custPhone || "N/A"}\nTable: ${table}\nAmount Paid: ₹${topUpAmount}\n\nPlease add EatCoins to my wallet.`;
    window.open(`https://wa.me/${whatsapp}?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="text-[#1C1C1C]">
      <div className="mb-4 flex items-center justify-between border-b border-gray-100 pb-3">
        <div>
          <div className="text-lg font-bold text-[#1C1C1C]" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>
            Wallet & Credits
          </div>
          <div className="text-[11.5px] text-[#6B7280]">EatCoins balance, UPI top-up & recent activity</div>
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
            onClick={handleAddMoneyClick}
            className="ep-cust-press ep-z-compact h-10 shrink-0 cursor-pointer rounded-xl border-0 bg-[#E23744] px-3.5 text-xs font-bold text-white shadow-sm"
          >
            {showTopUpPay ? "Hide Pay" : `+ Add ₹${topUpAmount || 0}`}
          </button>
        </div>

        <div className="mt-3.5 grid grid-cols-4 gap-2">
          {TOP_UP_AMOUNTS.map((amt) => {
            const active = customAmount.trim() === "" && selectedTopUp === amt;
            return (
              <button
                key={amt}
                type="button"
                onClick={() => { setSelectedTopUp(amt); setCustomAmount(""); setNotified(false); }}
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

        <div className="mt-2.5 flex items-center gap-2">
          <input
            type="number"
            inputMode="numeric"
            min={10}
            max={50000}
            placeholder="Custom amount (₹10 - ₹50,000)"
            value={customAmount}
            onChange={(e) => { setCustomAmount(e.target.value.replace(/[^\d]/g, "").slice(0, 5)); setNotified(false); }}
            className="h-10 flex-1 rounded-xl border border-[#D6E4FF] bg-white px-3 text-sm font-semibold text-[#1C1C1C] outline-none"
          />
          <button
            type="button"
            onClick={handleAddMoneyClick}
            className="ep-z-compact h-10 shrink-0 cursor-pointer rounded-xl border-0 bg-[#1C9D49] px-3.5 text-xs font-bold text-white"
          >
            Pay UPI
          </button>
        </div>

        {showTopUpPay && upiUrl && (
          <div className="mt-3 rounded-2xl border border-[#BBF7D0] bg-white p-3.5 text-center shadow-xs">
            <div className="text-[12.5px] font-bold text-[#14532D]">
              Pay ₹{topUpAmount} via UPI to Top Up Wallet
            </div>
            <div className="mx-auto mt-2.5 inline-block rounded-xl border border-gray-100 bg-white p-2 shadow-xs">
              <QRCodeSVG value={upiUrl} size={146} />
            </div>
            <div className="mt-2 flex items-center justify-center gap-2 text-[11.5px] text-[#4B5563]">
              <span className="truncate font-semibold">{upiId}</span>
              <button
                type="button"
                onClick={handleCopyUpi}
                className="ep-z-compact cursor-pointer rounded-lg border border-gray-200 bg-[#F4F5F7] px-2 py-0.5 text-[10.5px] font-bold text-[#1C1C1C]"
              >
                {copied ? "Copied ✓" : "Copy"}
              </button>
            </div>

            <div className="mt-3 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => (onPayUpi ? onPayUpi(topUpAmount, `TOPUP${custPhone || ""}`) : (window.location.href = upiUrl))}
                className="ep-cust-press h-11 w-full cursor-pointer rounded-xl border-0 bg-[#1C9D49] text-[13px] font-extrabold text-white shadow-sm"
              >
                📱 Open GPay / PhonePe / Paytm
              </button>
              <div className="grid grid-cols-2 gap-2">
                {onNotifyTopUp && (
                  <button
                    type="button"
                    disabled={notifying || notified}
                    onClick={handleNotifyStaff}
                    className="ep-z-compact h-10 cursor-pointer rounded-xl border border-[#1C9D49] bg-[#F0FDF4] text-[11.5px] font-bold text-[#14532D]"
                    style={{ opacity: notifying ? 0.6 : 1 }}
                  >
                    {notified ? "Staff Notified ✓" : notifying ? "Sending..." : "I Paid · Alert Staff"}
                  </button>
                )}
                {whatsapp && (
                  <button
                    type="button"
                    onClick={handleWhatsAppConfirm}
                    className="ep-z-compact h-10 cursor-pointer rounded-xl border border-[#D6E4FF] bg-[#EEF4FF] text-[11.5px] font-bold text-[#1D4ED8]"
                  >
                    WhatsApp Proof
                  </button>
                )}
              </div>
            </div>
            <div className="mt-2 text-[10.5px] font-medium text-[#6B7280]">
              Payment confirm hote hi staff aapke wallet mein EatCoins add kar denge.
            </div>
          </div>
        )}
      </div>

      {/* Stamp Loyalty Card */}
      <div className="mt-4">
        <StampPunchCard
          stampCount={stampCount}
          threshold={stampThreshold}
          rewardAvailable={stampRewardAvailable}
          isLoggedIn={isLoggedIn}
          onOrderNow={onClose}
        />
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
