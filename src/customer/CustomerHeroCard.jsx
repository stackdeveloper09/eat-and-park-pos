import { memo } from "react";
import { getRestaurantOpenStatus } from "./orderTracking";

const CustomerHeroCard = memo(function CustomerHeroCard({
  restaurantName,
  phone,
  reviewUrl,
  table,
  fulfillmentMode,
  onOpenAi,
  onOpenOffers,
  onCallWaiter,
}) {
  const status = getRestaurantOpenStatus();
  const showWaiterBtn = fulfillmentMode === "dine_in" && Number(table) >= 1 && Number(table) <= 20;

  return (
    <section className="ep-cust-hero" aria-label="Restaurant highlights">
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontFamily: "Poppins, system-ui, sans-serif", fontSize: 17, fontWeight: 700, color: "#1f1f1f", lineHeight: 1.2 }}>
            {restaurantName}
          </div>
          <div style={{ marginTop: 4, fontSize: 12, color: "#6b6b6b", fontWeight: 500 }}>
            Freshly cooked to order · {status.hoursText}
          </div>
        </div>
        <span
          className="ep-cust-status-pill"
          style={{
            background: status.isOpen ? "#dcfce7" : "#fee2e2",
            color: status.isOpen ? "#15803d" : "#b91c1c",
            flexShrink: 0,
          }}
        >
          <span
            className="ep-cust-status-dot"
            style={{ background: status.isOpen ? "#15803d" : "#b91c1c" }}
          />
          {status.label}
        </span>
      </div>

      <div className="ep-cust-hero-actions enp-hs">
        {showWaiterBtn && (
          <button type="button" className="ep-cust-hero-chip ep-cust-hero-chip--primary" onClick={onCallWaiter}>
            🛎️ Call Waiter
          </button>
        )}
        <button type="button" className="ep-cust-hero-chip" onClick={onOpenAi}>
          ✨ Ask AI
        </button>
        <button type="button" className="ep-cust-hero-chip" onClick={onOpenOffers}>
          🎁 Offers
        </button>
        {phone && (
          <a href={`tel:${phone}`} className="ep-cust-hero-chip">
            📞 Call
          </a>
        )}
        {reviewUrl && (
          <a href={reviewUrl} target="_blank" rel="noopener noreferrer" className="ep-cust-hero-chip">
            ⭐ Rate us
          </a>
        )}
      </div>
    </section>
  );
});

export default CustomerHeroCard;
