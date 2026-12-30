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
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, paddingBottom: 12, borderBottom: "1px solid #eeeeee" }}>
        <div>
          <div style={{ color: "#1f1f1f", fontSize: 18, fontWeight: 700, fontFamily: "Poppins, system-ui, sans-serif" }}>
            Live Order Tracking
          </div>
          <div style={{ fontSize: 11.5, color: "#6b6b6b", marginTop: 2 }}>
            Real-time kitchen updates
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close tracking"
          style={{ width: 40, height: 40, minHeight: 40, border: 0, borderRadius: "50%", background: "#f4f4f5", color: "#1f1f1f", fontSize: 18, cursor: "pointer" }}
        >
          ×
        </button>
      </div>

      {(!orders || orders.length === 0) ? (
        <div style={{ textAlign: "center", padding: "48px 20px", color: "#6b6b6b" }}>
          <div style={{ fontSize: 44, marginBottom: 10 }}>😴</div>
          <div style={{ fontWeight: 700, fontSize: 16, color: "#1f1f1f", marginBottom: 6 }}>Koi active order nahi hai</div>
          <div style={{ fontSize: 13 }}>Aapke purane orders "Order History" mein dikhenge.</div>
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
              style={{
                background: "#fff",
                border: "1px solid #eeeeee",
                borderRadius: 18,
                padding: 16,
                marginBottom: 16,
                color: "#1f1f1f",
                boxShadow: "0 6px 20px rgba(31,31,31,0.05)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 14 }}>
                <div>
                  <div style={{ fontSize: 18, fontWeight: 700, color: "#1f1f1f", fontFamily: "Poppins, system-ui, sans-serif" }}>
                    Order {formatOrderShortId(o.id, o.orderNumber)}
                  </div>
                  <div style={{ fontSize: 12.5, color: "#6b6b6b", fontWeight: 600, marginTop: 3 }}>
                    {modeLabel}
                  </div>
                  <div style={{ fontSize: 11.5, color: "#71717a", marginTop: 2 }}>
                    {new Date(o.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                    {o.estimatedTime ? ` · Est. ~${o.estimatedTime} min` : ""}
                  </div>
                </div>
                <div style={{ background: "#fff3ea", padding: "6px 12px", borderRadius: 10, fontSize: 13, fontWeight: 700, color: "#c2410c", flexShrink: 0 }}>
                  {formatPrice(getOrderTotal(o))}
                </div>
              </div>

              <div
                className="ep-status-progress"
                style={{ "--ep-primary": "#C2410C", "--ep-success": "#15803D", "--ep-border": "#D4D4D8", "--ep-surface": "#fff", "--ep-text-muted": "#6B6B6B" }}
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

              <div style={{ margin: "18px 0 12px", paddingLeft: 6 }}>
                {steps.map((step, idx) => {
                  const isDone = idx < activeIndex;
                  const isCurrent = idx === activeIndex;
                  const dotColor = isDone ? "#15803d" : isCurrent ? "#c2410c" : "#d4d4d8";
                  return (
                    <div key={step.id} style={{ display: "flex", gap: 14, position: "relative", paddingBottom: idx === steps.length - 1 ? 4 : 22 }}>
                      {idx !== steps.length - 1 && (
                        <div style={{ position: "absolute", left: 14, top: 30, bottom: 0, width: 2, background: isDone ? "#15803d" : "#e4e4e7", zIndex: 0 }} />
                      )}
                      <div
                        className={isCurrent ? "ep-cust-live-dot" : undefined}
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: "50%",
                          background: isDone ? "#15803d" : isCurrent ? "#fff3ea" : "#fff",
                          border: `2px solid ${dotColor}`,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          zIndex: 1,
                          fontSize: 13,
                          flexShrink: 0,
                        }}
                      >
                        {isDone ? <span style={{ color: "#fff", fontWeight: 800 }}>✓</span> : step.icon}
                      </div>
                      <div style={{ paddingTop: 2 }}>
                        <div style={{ fontSize: 13.5, fontWeight: 700, color: isDone || isCurrent ? "#1f1f1f" : "#71717a", lineHeight: 1.25 }}>
                          {step.label}
                        </div>
                        {isCurrent && (
                          <div style={{ fontSize: 12, color: "#6b6b6b", marginTop: 3, lineHeight: 1.35 }}>
                            {step.desc}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {showServiceBar && (
                <div style={{ borderTop: "1px dashed #e4e4e7", paddingTop: 12, marginTop: 8 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "#6b6b6b", textTransform: "uppercase", letterSpacing: "0.04em" }}>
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
                        <span style={{ fontSize: 17 }}>{action.icon}</span>
                        <span>{sendingAction === action.id ? "Sent!" : action.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {o.status === "served" && ratingOrderId !== o.id && (
                <div style={{ background: "#fffaf5", border: "1px solid #fed7aa", borderRadius: 14, padding: 12, marginTop: 12 }}>
                  <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 6, color: "#1f1f1f" }}>Order kaisa laga? Rate karein</div>
                  <div style={{ display: "flex", gap: 4, marginBottom: 8 }}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setOrderRating(n)}
                        aria-label={`${n} stars`}
                        style={{ width: 42, height: 42, border: "none", background: "transparent", cursor: "pointer", fontSize: 24, filter: orderRating >= n ? "none" : "grayscale(1) opacity(.35)" }}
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
                    style={{ width: "100%", height: 48, border: "none", borderRadius: 14, background: "#c2410c", color: "#fff", fontWeight: 700, cursor: "pointer" }}
                  >
                    Submit Rating
                  </button>
                </div>
              )}
              {ratingOrderId === o.id && (
                <div style={{ textAlign: "center", color: "#15803d", fontWeight: 700, fontSize: 12.5, marginTop: 12 }}>
                  ⭐ Rating submitted — thank you!
                </div>
              )}

              <div style={{ borderTop: "1px dashed #e4e4e7", paddingTop: 12, marginTop: 14, display: "flex", gap: 8, flexWrap: "wrap" }}>
                {canAddMore && (
                  <button
                    type="button"
                    onClick={() => onAddMoreItems(o.id)}
                    className="ep-cust-press"
                    style={{ flex: 1, minHeight: 44, background: "#c2410c", color: "#fff", border: "none", borderRadius: 14, padding: "0 12px", fontWeight: 700, cursor: "pointer", fontSize: 13 }}
                  >
                    + Add More Items
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  style={{ flex: 1, minHeight: 44, background: "#fff", color: "#c2410c", border: "1.5px solid #c2410c", borderRadius: 14, padding: "0 10px", fontWeight: 600, cursor: "pointer", fontSize: 13 }}
                >
                  Close
                </button>
                {o.status === "new" && (
                  <button
                    type="button"
                    onClick={() => onCancelOrder(o.id)}
                    style={{ flex: 1, minHeight: 44, background: "#fff", color: "#b91c1c", border: "1.5px solid #b91c1c", borderRadius: 14, padding: "0 10px", fontWeight: 600, cursor: "pointer", fontSize: 13 }}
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
