import { memo, useState } from "react";
import {
  formatOrderShortId,
  getOrderMode,
  getTrackingSteps,
  WAITER_QUICK_ACTIONS,
} from "./orderTracking";

const SmartOrderTracker = memo(function SmartOrderTracker({
  orders,
  formatPrice,
  getOrderTotal,
  onClose,
  onCancelOrder,
  onAddMoreItems,
  onTableService,
  ratingOrderId,
  orderRating,
  setOrderRating,
  orderComment,
  setOrderComment,
  submitOrderRating,
  fieldStyle,
}) {
  const [sendingAction, setSendingAction] = useState("");

  const handleQuickAction = async (tableNo, action) => {
    if (!onTableService || sendingAction) return;
    setSendingAction(action.id);
    try {
      await onTableService(tableNo, action);
    } finally {
      setTimeout(() => setSendingAction(""), 800);
    }
  };

  return (
    <>
      <div className="mb-4 flex items-center justify-between border-b border-gray-100 pb-3">
        <div>
          <div className="text-lg font-bold text-[#1C1C1C]" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>
            Live Order Tracking
          </div>
          <div className="mt-0.5 text-[11.5px] text-[#6B7280]">
            Real-time kitchen updates
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close tracking"
          className="ep-z-compact grid h-9 w-9 cursor-pointer place-items-center rounded-full border-0 bg-[#F4F5F7] text-lg text-[#1C1C1C]"
        >
          ×
        </button>
      </div>

      {(!orders || orders.length === 0) ? (
        <div className="px-5 py-12 text-center text-[#6B7280]">
          <div className="mb-2.5 text-[44px]">😴</div>
          <div className="mb-1.5 text-base font-bold text-[#1C1C1C]">Koi active order nahi hai</div>
          <div className="text-[13px]">Aapke purane orders "Orders" mein dikhenge.</div>
        </div>
      ) : (
        orders.map((o) => {
          const mode = getOrderMode(o);
          const steps = getTrackingSteps(o);
          const currentIndex = steps.findIndex((s) => s.id === o.status);
          const activeIndex = currentIndex === -1 ? 0 : currentIndex;
          const totalSteps = steps.length;
          const modeLabel = mode === "delivery"
            ? "🛵 Home Delivery"
            : mode === "takeaway"
              ? "🛍️ Takeaway"
              : `🍽️ Dine-in · Table ${o.table || "?"}`;
          const canAddMore = !o.paid && ["new", "preparing", "ready"].includes(o.status) && onAddMoreItems;
          const showServiceBar = mode === "dine_in" && Number(o.table) >= 1 && Number(o.table) <= 20 && onTableService;

          return (
            <div
              key={o.id}
              className="mb-4 rounded-2xl border border-gray-100 bg-white p-4 text-[#1C1C1C] shadow-sm"
            >
              <div className="mb-3.5 flex items-start justify-between gap-2.5">
                <div>
                  <div className="text-lg font-bold text-[#1C1C1C]" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>
                    Order {formatOrderShortId(o.id, o.orderNumber)}
                  </div>
                  <div className="mt-0.5 text-[12.5px] font-semibold text-[#4B5563]">
                    {modeLabel}
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-[#6B7280]">
                    {new Date(o.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                    {o.estimatedTime ? ` · Est. ~${o.estimatedTime} min` : ""}
                  </div>
                </div>
                <div className="shrink-0 rounded-xl bg-[#EEF4FF] px-3 py-1.5 text-[13px] font-bold text-[#E23744]">
                  {formatPrice(getOrderTotal(o))}
                </div>
              </div>

              <div
                className="ep-status-progress"
                style={{ "--ep-primary": "#E23744", "--ep-success": "#1C9D49", "--ep-border": "#D1D5DB", "--ep-surface": "#fff", "--ep-text-muted": "#6B7280" }}
                role="progressbar"
                aria-label="Order status"
                aria-valuemin={1}
                aria-valuemax={totalSteps}
                aria-valuenow={activeIndex + 1}
              >
                {steps.map((step, idx) => {
                  const state = idx < activeIndex ? "done" : idx === activeIndex ? "current" : "pending";
                  return (
                    <div key={step.id} className="ep-status-progress__step" data-state={state}>
                      {step.label.split(" ")[0]}
                    </div>
                  );
                })}
              </div>

              <div className="my-4 pl-1.5">
                {steps.map((step, idx) => {
                  const isDone = idx < activeIndex;
                  const isCurrent = idx === activeIndex;
                  const dotColor = isDone ? "#1C9D49" : isCurrent ? "#E23744" : "#D1D5DB";
                  return (
                    <div key={step.id} className="relative flex gap-3.5" style={{ paddingBottom: idx === steps.length - 1 ? 4 : 22 }}>
                      {idx !== steps.length - 1 && (
                        <div className="absolute bottom-0 left-[14px] top-[30px] z-0 w-0.5" style={{ background: isDone ? "#1C9D49" : "#E5E7EB" }} />
                      )}
                      <div
                        className={`z-10 flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-[13px]${isCurrent ? " ep-cust-live-dot" : ""}`}
                        style={{
                          background: isDone ? "#1C9D49" : isCurrent ? "#FFF1F2" : "#fff",
                          border: `2px solid ${dotColor}`,
                        }}
                      >
                        {isDone ? <span className="font-extrabold text-white">✓</span> : step.icon}
                      </div>
                      <div className="pt-0.5">
                        <div className="text-[13.5px] font-bold leading-snug" style={{ color: isDone || isCurrent ? "#1C1C1C" : "#6B7280" }}>
                          {step.label}
                        </div>
                        {isCurrent && (
                          <div className="mt-0.5 text-xs leading-snug text-[#4B5563]">
                            {step.desc}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {showServiceBar && (
                <div className="mt-2 border-t border-dashed border-gray-200 pt-3">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                    Need something at Table {o.table}?
                  </div>
                  <div className="ep-cust-service-grid">
                    {WAITER_QUICK_ACTIONS.map((action) => (
                      <button
                        key={action.id}
                        type="button"
                        className="ep-cust-service-btn"
                        disabled={sendingAction === action.id}
                        onClick={() => handleQuickAction(Number(o.table), action)}
                      >
                        <span className="text-[17px]">{action.icon}</span>
                        <span>{sendingAction === action.id ? "Sent!" : action.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {o.status === "served" && ratingOrderId !== o.id && (
                <div className="mt-3 rounded-2xl border border-[#D6E4FF] bg-[#EEF4FF] p-3">
                  <div className="mb-1.5 text-[13.5px] font-bold text-[#1C1C1C]">Order kaisa laga? Rate karein</div>
                  <div className="mb-2 flex gap-1">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setOrderRating(n)}
                        aria-label={`${n} stars`}
                        className="ep-z-compact h-10 w-10 cursor-pointer border-0 bg-transparent text-2xl"
                        style={{ filter: orderRating >= n ? "none" : "grayscale(1) opacity(.35)" }}
                      >
                        ⭐
                      </button>
                    ))}
                  </div>
                  <input
                    value={orderComment}
                    onChange={(e) => setOrderComment(e.target.value)}
                    placeholder="Dish / service ke baare mein comment"
                    style={{ ...fieldStyle, marginBottom: 8 }}
                  />
                  <button
                    type="button"
                    onClick={() => submitOrderRating(o)}
                    className="h-11 w-full cursor-pointer rounded-xl border-0 bg-[#E23744] font-bold text-white"
                  >
                    Submit Rating
                  </button>
                </div>
              )}
              {ratingOrderId === o.id && (
                <div className="mt-3 text-center text-[12.5px] font-bold text-[#1C9D49]">
                  ⭐ Rating submitted — thank you!
                </div>
              )}

              <div className="mt-3.5 flex flex-wrap gap-2 border-t border-dashed border-gray-200 pt-3">
                {canAddMore && (
                  <button
                    type="button"
                    onClick={() => onAddMoreItems(o.id)}
                    className="ep-cust-press h-11 flex-1 cursor-pointer rounded-xl border-0 bg-[#E23744] px-3 text-[13px] font-bold text-white"
                  >
                    + Add More Items
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="h-11 flex-1 cursor-pointer rounded-xl border border-gray-300 bg-white px-2.5 text-[13px] font-semibold text-[#1C1C1C]"
                >
                  Close
                </button>
                {o.status === "new" && (
                  <button
                    type="button"
                    onClick={() => onCancelOrder(o.id)}
                    className="h-11 flex-1 cursor-pointer rounded-xl border border-[#E23744] bg-white px-2.5 text-[13px] font-semibold text-[#E23744]"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}
    </>
  );
});

export default SmartOrderTracker;
