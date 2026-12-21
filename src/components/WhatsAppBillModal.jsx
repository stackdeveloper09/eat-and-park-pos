import { useEffect, useState } from "react";
import { doc, setDoc } from "firebase/firestore";
import { db } from "../firebase";
import {
  buildWhatsAppBillUrl,
  cleanIndianWhatsAppNumber,
} from "../lib/whatsappBill";

const initialPhoneFromOrder = (order) => {
  const raw = String(order?.customer?.phone || order?.phone || order?.duePhone || "").trim();
  if (!raw || /^walk[-\s]*in$/i.test(raw)) return "";
  const cleaned = cleanIndianWhatsAppNumber(raw);
  return cleaned.valid ? cleaned.digits : raw;
};

export default function WhatsAppBillModal({ C = {}, isMobile = false, order, onClose }) {
  const [phoneInput, setPhoneInput] = useState(() => initialPhoneFromOrder(order));
  const [error, setError] = useState("");

  useEffect(() => {
    setPhoneInput(initialPhoneFromOrder(order));
    setError("");
  }, [order]);

  if (!order) return null;

  const billNo = String(order.id || "").trim();
  const displayBillNo = billNo
    ? (billNo.startsWith("o") && billNo.length > 1 ? billNo.slice(1, 9) : billNo.slice(0, 8)).toUpperCase()
    : "ORDER";
  const grandTotal = Number(order.finalTotal) || 0;
  const modeLabel = order.payment ? String(order.payment).toUpperCase() : "";

  const handleSend = (event) => {
    event.preventDefault();
    const check = cleanIndianWhatsAppNumber(phoneInput);
    if (!check.valid) {
      setError(check.error);
      return;
    }
    const rawOrderId = String(order?.id || "").trim();
    const safeBillId = (rawOrderId || displayBillNo).replace(/[^a-zA-Z0-9_-]/g, "") || displayBillNo;
    const items = (Array.isArray(order?.items) ? order.items : []).map((item) => ({
      name: String(item?.name || "Item"),
      ...(item?.portion ? { portion: String(item.portion) } : {}),
      qty: Number(item?.qty) || 0,
      price: Number(item?.price) || 0,
    }));
    const subtotal = order?.subtotal != null
      ? Number(order.subtotal) || 0
      : items.reduce((sum, item) => sum + item.qty * item.price, 0);
    const gstAmount = Number(order?.gstAmount ?? order?.gst) || 0;
    const discountAmount = (Number(order?.billDiscount ?? order?.discount) || 0)
      + (Number(order?.cashDiscount) || 0)
      + (Number(order?.settleDiscount) || 0);
    const finalTotal = order?.finalTotal != null
      ? Number(order.finalTotal) || 0
      : Math.max(0, subtotal - discountAmount + gstAmount);
    const paymentMode = String(order?.payment || order?.settlementPaymentMode || "paid").trim();
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const shortMessage = [
      "*Eat & Park*",
      `Bill No.: #${displayBillNo}`,
      `Total: *₹${finalTotal.toLocaleString("en-IN", { maximumFractionDigits: 2 })}* (${paymentMode.toUpperCase()})`,
      `View your receipt here: ${origin}/bill/${encodeURIComponent(safeBillId)}`,
    ].join("\n");

    const url = buildWhatsAppBillUrl(check.digits, shortMessage);
    window.open(url, "_blank", "noopener,noreferrer");

    try {
      void setDoc(
        doc(db, "publicBills", safeBillId),
        {
          billNo: displayBillNo,
          orderType: order?.orderType || "dine_in",
          ...(order?.fulfillmentMode ? { fulfillmentMode: String(order.fulfillmentMode) } : {}),
          ...(order?.table ? { table: order.table } : {}),
          createdAt: Number(order?.createdAt) || Date.now(),
          items,
          subtotal,
          gstAmount,
          discountAmount,
          finalTotal,
          paymentMode,
        },
        { merge: true },
      ).catch(() => {});
    } catch {
      // Never block WhatsApp sharing or billing if public bill save fails.
    }

    const rawName = String(order?.customer?.name || order?.dueName || "").trim();
    const cleanName = rawName && !/^walk[-\s]*in$/i.test(rawName) ? rawName : "";
    try {
      void setDoc(
        doc(db, "customers", check.digits),
        {
          phone: check.digits,
          ...(cleanName ? { name: cleanName } : {}),
          updatedAt: Date.now(),
        },
        { merge: true },
      ).catch(() => {});
    } catch {
      // Never block WhatsApp sharing or billing if customer save fails.
    }
    onClose();
  };

  return (
    <div
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1300,
        display: "grid",
        placeItems: "center",
        padding: isMobile ? 12 : 16,
        background: "rgba(0,0,0,0.72)",
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="whatsapp-bill-modal-title"
        onSubmit={handleSend}
        style={{
          width: "min(420px, 100%)",
          background: C.card || "#181d27",
          color: C.ink || "#f5f7fb",
          border: `1px solid ${C.line || "#2e3646"}`,
          borderRadius: 16,
          padding: isMobile ? 16 : 20,
          boxShadow: "0 20px 55px rgba(0,0,0,0.45)",
          display: "grid",
          gap: 14,
          boxSizing: "border-box",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 800, color: "#25D366", letterSpacing: 0.4, textTransform: "uppercase" }}>
              Payment Collected
            </div>
            <h2 id="whatsapp-bill-modal-title" style={{ margin: "2px 0 0", fontSize: 18, fontWeight: 800 }}>
              Send Bill on WhatsApp
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close WhatsApp bill popup"
            onClick={onClose}
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              border: `1px solid ${C.line || "#2e3646"}`,
              background: "transparent",
              color: C.gray || "#9ca3af",
              fontSize: 18,
              cursor: "pointer",
              lineHeight: 1,
            }}
          >
            ×
          </button>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
            padding: "10px 12px",
            borderRadius: 10,
            background: C.cardAlt || "#10141c",
            border: `1px solid ${C.line || "#2e3646"}`,
            fontSize: 13,
          }}
        >
          <span>
            Bill <strong>#{displayBillNo}</strong>
            {modeLabel ? ` · ${modeLabel}` : ""}
          </span>
          <strong style={{ color: C.green || "#22c55e", fontFamily: "monospace", fontSize: 16 }}>
            ₹{grandTotal.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
          </strong>
        </div>

        <label style={{ display: "grid", gap: 6, fontSize: 12, fontWeight: 700, color: C.gray || "#cbd5e1" }}>
          Customer WhatsApp Number (optional)
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span
              style={{
                padding: "11px 10px",
                borderRadius: 10,
                border: `1px solid ${C.line || "#2e3646"}`,
                background: C.cardAlt || "#10141c",
                color: C.ink || "#f5f7fb",
                fontWeight: 800,
                fontSize: 14,
              }}
            >
              +91
            </span>
            <input
              type="tel"
              inputMode="tel"
              autoFocus={!isMobile}
              placeholder="10-digit mobile number"
              value={phoneInput}
              onChange={(event) => {
                setPhoneInput(event.target.value);
                if (error) setError("");
              }}
              maxLength={18}
              style={{
                flex: 1,
                minWidth: 0,
                padding: "11px 12px",
                borderRadius: 10,
                border: `1px solid ${error ? (C.red || "#ef4444") : (C.line || "#2e3646")}`,
                background: C.cardAlt || "#10141c",
                color: C.ink || "#f5f7fb",
                fontSize: 15,
                fontWeight: 700,
                boxSizing: "border-box",
              }}
            />
          </div>
          {error && (
            <span role="alert" style={{ color: C.red || "#f87171", fontSize: 11, fontWeight: 700 }}>
              {error}
            </span>
          )}
        </label>

        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              flex: 1,
              minHeight: 44,
              borderRadius: 10,
              border: `1px solid ${C.line || "#2e3646"}`,
              background: "transparent",
              color: C.ink || "#f5f7fb",
              fontWeight: 700,
              fontSize: 14,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            Skip
          </button>
          <button
            type="submit"
            style={{
              flex: 1.5,
              minHeight: 44,
              borderRadius: 10,
              border: "none",
              background: "#25D366",
              color: "#fff",
              fontWeight: 800,
              fontSize: 14,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            Send on WhatsApp
          </button>
        </div>
      </form>
    </div>
  );
}
