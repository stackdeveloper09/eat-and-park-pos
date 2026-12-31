import { memo } from "react";
import { getRestaurantOpenStatus } from "./orderTracking";

const CustomerHeroCard = memo(function CustomerHeroCard({
  restaurantName,
  heroTitle,
  heroSubtitle,
  phone,
  reviewUrl,
  table,
  fulfillmentMode,
  onChangeTable,
  onOpenAi,
  onOpenOffers,
  onOpenWallet,
  onCallWaiter,
}) {
  const status = getRestaurantOpenStatus();
  const showWaiterBtn = fulfillmentMode === "dine_in" && Number(table) >= 1 && Number(table) <= 20;

  return (
    <section
      className="ep-cust-hero mx-3.5 mt-2.5 rounded-2xl border border-[#D6E4FF] bg-[#EEF4FF] p-3.5 text-[#1C1C1C]"
      aria-label="Restaurant highlights"
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0">
          {fulfillmentMode === "dine_in" && onChangeTable ? (
            <button
              type="button"
              onClick={onChangeTable}
              className="ep-z-compact inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#BFDBFE] bg-white/80 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#2563EB]"
            >
              <span>Table {table} · Change</span>
              <span aria-hidden="true">▾</span>
            </button>
          ) : (
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#2563EB]">
              {fulfillmentMode === "dine_in" ? `Table ${table} · Live Ordering` : "Special Offers & Fast Service"}
            </div>
          )}
          <div className="mt-0.5 text-[17px] font-bold leading-snug text-[#1C1C1C]" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>
            {heroTitle || restaurantName}
          </div>
          <div className="mt-1 text-xs font-medium text-[#4B5563]">
            {heroSubtitle || `Freshly cooked to order · ${status.hoursText}`}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span
            className="ep-cust-status-pill"
            style={{
              background: status.isOpen ? "#E6F6EC" : "#FEE2E2",
              color: status.isOpen ? "#1C9D49" : "#B91C1C",
            }}
          >
            <span
              className="ep-cust-status-dot"
              style={{ background: status.isOpen ? "#1C9D49" : "#B91C1C" }}
            />
            {status.label}
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-[#1C9D49] px-1.5 py-0.5 text-[11px] font-bold text-white">
            4.5 ★
          </span>
        </div>
      </div>

      <div className="ep-cust-hero-actions enp-hs">
        {showWaiterBtn && (
          <button
            type="button"
            className="ep-cust-hero-chip ep-cust-hero-chip--primary ep-z-compact h-9"
            onClick={onCallWaiter}
          >
            🛎️ Call Waiter
          </button>
        )}
        <button type="button" className="ep-cust-hero-chip ep-z-compact h-9" onClick={onOpenOffers}>
          🎁 Offers
        </button>
        {onOpenWallet && (
          <button type="button" className="ep-cust-hero-chip ep-z-compact h-9" onClick={onOpenWallet}>
            💳 Wallet
          </button>
        )}
        {onOpenAi && (
          <button type="button" className="ep-cust-hero-chip ep-z-compact h-9" onClick={onOpenAi}>
            ✨ Ask AI
          </button>
        )}
        {phone && (
          <a href={`tel:${phone}`} className="ep-cust-hero-chip ep-z-compact h-9">
            📞 Call
          </a>
        )}
        {reviewUrl && (
          <a href={reviewUrl} target="_blank" rel="noopener noreferrer" className="ep-cust-hero-chip ep-z-compact h-9">
            ⭐ Rate us
          </a>
        )}
      </div>
    </section>
  );
});

export default CustomerHeroCard;
