import { memo, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  calcCustomerOrderBill,
  CUSTOMER_GST_PCT,
  formatOrderShortId,
  getOrderMode,
  getTrackingSteps,
  WAITER_QUICK_ACTIONS,
} from "./orderTracking";

const fmtMoney = (n) => {
  const val = Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  return Number.isInteger(val) ? `₹${val}` : `₹${val.toFixed(2)}`;
};

const SmartOrderTracker = memo(function SmartOrderTracker({
  orders,
  formatPrice,
  getOrderTotal,
  onClose,
  onCancelOrder,
  onAddMoreItems,
  onTableService,
  upiId = "",
  restaurantName = "Eat & Park",
  onPayUpi,
  onCopyUpi,
  focusOrderId = null,
  ratingOrderId,
  orderRating,
  setOrderRating,
  orderComment,
  setOrderComment,
  submitOrderRating,
  fieldStyle,
}) {
  const [sendingAction, setSendingAction] = useState("");
  const [upiOpenId, setUpiOpenId] = useState(null);
  const [copiedId, setCopiedId] = useState("");
  const [itemsOpenMap, setItemsOpenMap] = useState(() => (focusOrderId ? { [focusOrderId]: true } : {}));

  useEffect(() => {
    if (focusOrderId) {
      setItemsOpenMap((prev) => ({ ...prev, [focusOrderId]: true }));
    }
  }, [focusOrderId]);

  const handleQuickAction = async (tableNo, action) => {
    if (!onTableService || sendingAction) return;
    setSendingAction(action.id);
    try {
      await onTableService(tableNo, action);
    } finally {
      setTimeout(() => setSendingAction(""), 800);
    }
  };

  const handleCopyUpiId = async (orderId) => {
    if (!upiId) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(upiId);
      }
      setCopiedId(orderId);
      if (onCopyUpi) onCopyUpi(upiId);
      setTimeout(() => setCopiedId(""), 1800);
    } catch {
      if (onCopyUpi) onCopyUpi(upiId);
    }
  };

  return (
    <>
      <div className="mb-4 flex items-center justify-between border-b border-gray-100 pb-3">
        <div>
          <div className="text-lg font-bold text-[#1C1C1C]" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>
            Live Order &amp; Running Bill
          </div>
          <div className="mt-0.5 text-[11.5px] text-[#6B7280]">
            Order items, 5% GST bill &amp; UPI payment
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
          <div className="text-[13px]">Aapke purane orders &ldquo;Orders&rdquo; mein dikhenge.</div>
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

          const bill = calcCustomerOrderBill(o, CUSTOMER_GST_PCT);
          const displayTotal = bill.finalTotal > 0 ? bill.finalTotal : (getOrderTotal ? getOrderTotal(o) : 0);
          const orderItems = Array.isArray(o.items) ? o.items : [];
          const kotList = Array.isArray(o.kots) ? o.kots : [];
          const maxKot = kotList.reduce((m, k) => Math.max(m, Number(k?.kotNumber) || 1), 1);
          const hasRunningKots = kotList.some((k) => k?.isRunning);
          const isItemsOpen = itemsOpenMap[o.id] ?? (focusOrderId === o.id || hasRunningKots || orders.length === 1);
          const canPayUpi = !o.paid && o.status !== "cancelled" && Boolean(upiId) && displayTotal > 0;
          const isUpiOpen = upiOpenId === o.id;
          const upiNote = `Order ${String(o.id || "").replace(/^O/i, "").slice(0, 6).toUpperCase()}`;
          const upiUrl = canPayUpi
            ? `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(restaurantName)}&am=${displayTotal}&cu=INR&tn=${encodeURIComponent(upiNote)}`
            : "";

          return (
            <div
              key={o.id}
              className="mb-4 rounded-2xl border border-gray-100 bg-white p-4 text-[#1C1C1C] shadow-sm"
            >
              <div className="mb-3.5 flex items-start justify-between gap-2.5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-lg font-bold text-[#1C1C1C]" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>
                      Order {formatOrderShortId(o.id, o.orderNumber)}
                    </span>
                    {hasRunningKots && (
                      <span className="rounded-full bg-[#FFF1F2] px-2 py-0.5 text-[10.5px] font-bold text-[#E23744]">
                        Running · {kotList.length} KOTs
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[12.5px] font-semibold text-[#4B5563]">
                    {modeLabel}
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-[#6B7280]">
                    {new Date(o.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                    {o.estimatedTime ? ` · Est. ~${o.estimatedTime} min` : ""}
                    {o.paid ? " · PAID" : " · Bill Pending"}
                  </div>
                </div>
                <div className="shrink-0 rounded-xl bg-[#EEF4FF] px-3 py-1.5 text-right">
                  <div className="text-[14px] font-extrabold leading-none text-[#E23744]">
                    {formatPrice(displayTotal)}
                  </div>
                  <div className="mt-0.5 text-[9.5px] font-semibold text-[#2563EB]">
                    {bill.gstRate > 0 ? `incl. ${bill.gstRate}% GST` : "No GST"}
                    {bill.billEditedByStaff ? " · Updated" : ""}
                  </div>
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
                    <div key={step.id} className="relative flex gap-3.5" style={{ paddingBottom: idx === steps.length - 1 ? 4 : 20 }}>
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

              {/* Order Items & 5% GST Running Bill Card */}
              <div className="mb-3 overflow-hidden rounded-2xl border border-[#ECEEF2] bg-[#F8F9FB]">
                <button
                  type="button"
                  onClick={() => setItemsOpenMap((prev) => ({ ...prev, [o.id]: !isItemsOpen }))}
                  className="ep-z-compact flex w-full cursor-pointer items-center justify-between gap-2 border-0 bg-transparent px-3.5 py-2.5 text-left"
                >
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-bold text-[#1C1C1C]">
                      🧾 Your Order Items ({orderItems.reduce((s, it) => s + (Number(it.qty) || 0), 0)})
                    </div>
                    <div className="text-[11px] font-medium text-[#6B7280]">
                      {isItemsOpen ? "Hide bill breakdown" : "Tap to view items & 5% GST bill"}
                    </div>
                  </div>
                  <span className="shrink-0 text-xs font-bold text-[#E23744]">
                    {isItemsOpen ? "Hide ▲" : "View ▼"}
                  </span>
                </button>

                {isItemsOpen && (
                  <div className="border-t border-[#E5E7EB] bg-white px-3.5 py-3">
                    {orderItems.length === 0 ? (
                      <div className="py-2 text-xs text-[#6B7280]">No items found.</div>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {orderItems.map((it, idx) => {
                          const isNewlyAdded = maxKot > 1 && Number(it.kotNumber) === maxKot;
                          return (
                            <div key={`${it.itemId || it.name}-${idx}`} className="flex items-start justify-between gap-2 text-[12.5px]">
                              <div className="min-w-0 flex-1">
                                <span className="font-bold text-[#1C1C1C]">{it.qty}× </span>
                                <span className="font-medium text-[#1F2937]">{it.name}</span>
                                {it.portion ? <span className="ml-1 text-[11px] text-[#6B7280]">({it.portion})</span> : null}
                                {isNewlyAdded && (
                                  <span className="ml-1.5 inline-block rounded bg-[#E6F6EC] px-1.5 py-0.5 text-[9.5px] font-bold text-[#1C9D49]">
                                    KOT #{it.kotNumber}
                                  </span>
                                )}
                              </div>
                              <strong className="shrink-0 text-[#1C1C1C]">
                                {formatPrice((Number(it.price) || 0) * (Number(it.qty) || 0))}
                              </strong>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="mt-3 border-t border-dashed border-gray-200 pt-2.5 text-[12px]">
                      {bill.billEditedByStaff && (
                        <div className="mb-1.5 inline-flex items-center gap-1 rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-bold text-[#15803D]">
                          ✓ Updated by Restaurant
                        </div>
                      )}
                      <div className="flex justify-between py-0.5 text-[#4B5563]">
                        <span>Item Subtotal</span>
                        <strong className="text-[#1C1C1C]">{fmtMoney(bill.subtotal)}</strong>
                      </div>
                      {bill.discountTotal > 0 && (
                        <div className="flex justify-between gap-2 py-0.5 text-[#1C9D49]">
                          <span className="truncate">
                            Discount{bill.discountReason ? ` (${bill.discountReason})` : bill.billDiscountPct > 0 ? ` (${bill.billDiscountPct}%)` : ""}
                          </span>
                          <strong className="shrink-0">-{fmtMoney(bill.discountTotal)}</strong>
                        </div>
                      )}
                      {bill.gstRate > 0 && (
                        <>
                          <div className="flex justify-between py-0.5 text-[#4B5563]">
                            <span>CGST ({bill.gstRate / 2}%)</span>
                            <strong className="text-[#1C1C1C]">+{fmtMoney(bill.cgst)}</strong>
                          </div>
                          <div className="flex justify-between py-0.5 text-[#4B5563]">
                            <span>SGST ({bill.gstRate / 2}%)</span>
                            <strong className="text-[#1C1C1C]">+{fmtMoney(bill.sgst)}</strong>
                          </div>
                          <div className="flex justify-between py-0.5 font-semibold text-[#1D4ED8]">
                            <span>Total GST ({bill.gstRate}%)</span>
                            <strong>+{fmtMoney(bill.gstAmount)}</strong>
                          </div>
                        </>
                      )}
                      {bill.deliveryFee > 0 && (
                        <div className="flex justify-between py-0.5 text-[#4B5563]">
                          <span>Delivery</span>
                          <strong className="text-[#1C1C1C]">+{fmtMoney(bill.deliveryFee)}</strong>
                        </div>
                      )}
                      <div className="mt-1.5 flex items-center justify-between border-t border-gray-200 pt-2 text-[14px] font-extrabold">
                        <span className="text-[#1C1C1C]">Grand Total</span>
                        <span className="text-[#E23744]">{formatPrice(displayTotal)}</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Pay Bill via UPI Panel */}
              {canPayUpi && (
                <div className="mb-3 rounded-2xl border border-[#C7E7D1] bg-[#F0FDF4] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-bold text-[#14532D]">
                        💳 Pay Bill via UPI
                      </div>
                      <div className="text-[11px] text-[#166534]">
                        {bill.gstRate > 0 ? `Total incl. ${bill.gstRate}% GST` : "Updated final bill"} · {formatPrice(displayTotal)}
                        {bill.discountTotal > 0 ? ` (Saved ${fmtMoney(bill.discountTotal)})` : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setUpiOpenId((cur) => (cur === o.id ? null : o.id))}
                      className="ep-z-compact ep-cust-press h-9 shrink-0 cursor-pointer rounded-xl border-0 bg-[#1C9D49] px-3.5 text-xs font-extrabold text-white shadow-xs"
                    >
                      {isUpiOpen ? "Hide QR" : `Pay ${formatPrice(displayTotal)}`}
                    </button>
                  </div>

                  {isUpiOpen && (
                    <div className="mt-3 rounded-xl border border-[#BBF7D0] bg-white p-3 text-center">
                      <div className="mb-2.5 rounded-lg bg-[#FEF3C7] px-2.5 py-2 text-left text-[11px] font-medium leading-snug text-[#92400E]">
                        <strong>Security tip:</strong> PhonePe / GPay kabhi-kabhi browser ke direct link ko block kar dete hain. Best tarika: <strong>UPI ID copy</strong> karke apne app mein paste karein ya <strong>QR scan</strong> karein.
                      </div>
                      <div className="mx-auto inline-block rounded-xl border border-gray-100 bg-white p-2 shadow-xs">
                        <QRCodeSVG value={upiUrl} size={148} />
                      </div>
                      <div className="mt-2 text-[13px] font-extrabold text-[#1C1C1C]">
                        Amount: <span className="text-[#1C9D49]">{formatPrice(displayTotal)}</span>
                      </div>
                      <div className="mt-2 rounded-xl border border-gray-200 bg-[#F8FAFC] px-3 py-2 text-center">
                        <div className="text-[10px] font-bold uppercase tracking-wide text-[#6B7280]">UPI ID</div>
                        <div className="truncate text-[13px] font-extrabold text-[#1C1C1C]">{upiId}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyUpiId(o.id)}
                        className="ep-cust-press mt-2.5 h-11 w-full cursor-pointer rounded-xl border-0 bg-[#1C9D49] text-[13px] font-extrabold text-white shadow-sm"
                      >
                        {copiedId === o.id ? "✓ UPI ID Copied! Ab App mein Paste karein" : `📋 Copy UPI ID & Pay ${formatPrice(displayTotal)}`}
                      </button>
                      <button
                        type="button"
                        onClick={() => (onPayUpi ? onPayUpi(displayTotal, o.id) : (window.location.href = upiUrl))}
                        className="ep-cust-press mt-2 h-10 w-full cursor-pointer rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] text-[12px] font-bold text-[#166534]"
                      >
                        📱 Try Direct App Open (GPay / PhonePe)
                      </button>
                      <div className="mt-1.5 text-[10.5px] font-medium text-[#6B7280]">
                        Agar direct link block ho, to GPay/PhonePe kholkar copied UPI ID paste karke <strong>{formatPrice(displayTotal)}</strong> pay karein aur staff ko confirmation dikhayein.
                      </div>
                    </div>
                  )}
                </div>
              )}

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
