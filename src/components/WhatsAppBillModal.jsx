import { useEffect, useRef, useState } from "react";
import { doc, getDoc, increment, setDoc, updateDoc } from "firebase/firestore";
import { db } from "../firebase";
import { DEFAULT_STAMP_REWARD_THRESHOLD, normalizeStampRewardThreshold } from "../lib/stampRewards";
import {
  buildWhatsAppBillUrl,
  cleanIndianWhatsAppNumber,
} from "../lib/whatsappBill";

const createReceiptId = () => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

const initialPhoneFromOrder = (order) => {
  const raw = String(order?.customer?.phone || order?.phone || order?.duePhone || "").trim();
  if (!raw || /^walk[-\s]*in$/i.test(raw)) return "";
  const cleaned = cleanIndianWhatsAppNumber(raw);
  return cleaned.valid ? cleaned.digits : raw;
};

const initialNameFromOrder = (order) => {
  const raw = String(order?.customer?.name || order?.dueName || "").trim();
  return raw && !/^walk[-\s]*in$/i.test(raw) ? raw : "";
};

export default function WhatsAppBillModal({ C = {}, isMobile = false, order, onClose }) {
  const [phoneInput, setPhoneInput] = useState(() => initialPhoneFromOrder(order));
  const [nameInput, setNameInput] = useState(() => initialNameFromOrder(order));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [whatsAppUrl, setWhatsAppUrl] = useState("");
  const receiptIdRef = useRef("");
  const receiptSavedRef = useRef(false);
  const customerSavedPhoneRef = useRef("");

  useEffect(() => {
    setPhoneInput(initialPhoneFromOrder(order));
    setNameInput(initialNameFromOrder(order));
    setError("");
    setSaving(false);
    setWhatsAppUrl("");
    receiptIdRef.current = createReceiptId();
    receiptSavedRef.current = false;
    customerSavedPhoneRef.current = "";
  }, [order]);

  if (!order) return null;

  const billNo = String(order.id || "").trim();
  const displayBillNo = billNo
    ? (billNo.startsWith("o") && billNo.length > 1 ? billNo.slice(1, 9) : billNo.slice(0, 8)).toUpperCase()
    : "ORDER";
  const grandTotal = Number(order.finalTotal) || 0;
  const modeLabel = order.payment ? String(order.payment).toUpperCase() : "";

  const handleSend = async (event) => {
    event.preventDefault();
    if (saving) return;
    const check = cleanIndianWhatsAppNumber(phoneInput);
    if (!check.valid) {
      setError(check.error);
      return;
    }
    const items = (Array.isArray(order?.items) ? order.items : []).map((item) => ({
      name: String(item?.name || "Item"),
      ...(item?.portion ? { portion: String(item.portion) } : {}),
      qty: Number(item?.qty) || 0,
      price: Number(item?.price) || 0,
    }));
    if (items.length === 0) {
      setError("Cannot send an e-receipt with no items.");
      return;
    }
    const subtotal = order?.subtotal != null
      ? Number(order.subtotal) || 0
      : items.reduce((sum, item) => sum + item.qty * item.price, 0);
    const gstAmount = Number(order?.gstAmount ?? order?.gst) || 0;
    const discountAmount = (Number(order?.billDiscount ?? order?.discount) || 0)
      + (Number(order?.cashDiscount) || 0)
      + (Number(order?.settleDiscount) || 0);
    const deliveryFee = Math.max(0, Number(order?.deliveryFee) || 0);
    const rawTotal = subtotal - discountAmount + gstAmount + deliveryFee;
    const finalTotal = order?.finalTotal != null
      ? Number(order.finalTotal) || 0
      : Math.max(0, rawTotal);
    const roundOffDiff = Number((finalTotal - rawTotal).toFixed(2));
    const roundOff = order?.roundOff != null
      ? Number(order.roundOff) || 0
      : (Math.abs(roundOffDiff) >= 0.01 && Math.abs(roundOffDiff) <= 1 ? roundOffDiff : 0);
    const orderType = order?.orderType === "parcel" ? "parcel" : "dine_in";
    const paymentMode = String(order?.payment || order?.settlementPaymentMode || "paid").trim().slice(0, 32) || "paid";
    const safeBillNo = displayBillNo.slice(0, 32) || "ORDER";
    const receiptId = receiptIdRef.current || createReceiptId();
    receiptIdRef.current = receiptId;

    setError("");
    setSaving(true);
    try {
      if (!receiptSavedRef.current) {
        await setDoc(
          doc(db, "receipts", receiptId),
          {
            billNo: safeBillNo,
            orderType,
            ...(order?.fulfillmentMode ? { fulfillmentMode: String(order.fulfillmentMode).slice(0, 20) } : {}),
            ...(orderType !== "parcel" && order?.table != null && order.table !== "" ? { table: order.table } : {}),
            createdAt: Number(order?.createdAt) || Date.now(),
            items,
            subtotal,
            gstAmount,
            discountAmount,
            ...(deliveryFee > 0 ? { deliveryFee } : {}),
            ...(roundOff !== 0 ? { roundOff } : {}),
            finalTotal,
            paymentMode,
          },
        );
        receiptSavedRef.current = true;
      }
    } catch (err) {
      console.error("Failed to save e-receipt:", err);
      setError("Could not save the e-receipt. Please check connection and try again.");
      setSaving(false);
      return;
    }

    const rawName = String(nameInput || order?.customer?.name || order?.dueName || "").trim();
    const cleanName = rawName && !/^walk[-\s]*in$/i.test(rawName) ? rawName.slice(0, 80) : "";
    const customerRef = doc(db, "customers", check.digits);
    const now = Date.now();
    if (customerSavedPhoneRef.current !== check.digits) {
      try {
        const [customerSnap, rewardSettingsSnap] = await Promise.all([
          getDoc(customerRef).catch(() => null),
          getDoc(doc(db, "settings", "customerLoyalty")).catch(() => null),
        ]);
        const exists = customerSnap?.exists() === true;
        const currentStamps = exists ? Number(customerSnap.data().stamps) || 0 : 0;
        const threshold = normalizeStampRewardThreshold(
          rewardSettingsSnap?.exists()
            ? rewardSettingsSnap.data().stampRewardThreshold
            : DEFAULT_STAMP_REWARD_THRESHOLD,
        );
        const nextStamps = currentStamps + 1;
        await setDoc(
          customerRef,
          {
            phone: check.digits,
            ...(cleanName ? { name: cleanName } : {}),
            ...(!exists ? { createdAt: now } : {}),
            source: "whatsapp_bill",
            lastBillNo: safeBillNo,
            lastReceiptId: receiptId,
            lastOrderAmount: finalTotal,
            lastOrderAt: now,
            totalSpent: increment(finalTotal),
            visitCount: increment(1),
            stamps: increment(1),
            rewardUnlocked: nextStamps >= threshold,
            ...(nextStamps >= threshold ? { rewardRedeemed: false } : {}),
            updatedAt: now,
          },
          { merge: true },
        );
        customerSavedPhoneRef.current = check.digits;
        if (billNo) {
          updateDoc(doc(db, "orders", billNo), {
            "customer.phone": check.digits,
            ...(cleanName ? { "customer.name": cleanName } : {}),
            updatedAt: now,
          }).catch((orderErr) => console.warn("Could not attach phone to order:", orderErr));
        }
      } catch (err) {
        console.error("Failed to save customer phone to database:", err);
        setError("Customer number save nahi ho paaya. Connection check karke dobara try karein.");
        setSaving(false);
        return;
      }
    }

    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const shortMessage = [
      "*Eat & Park*",
      `Bill No.: #${safeBillNo}`,
      `Total: *₹${finalTotal.toLocaleString("en-IN", { maximumFractionDigits: 2 })}* (${paymentMode.toUpperCase()})`,
      `View your receipt here: ${origin}/bill/${encodeURIComponent(receiptId)}`,
    ].join("\n");

    const url = buildWhatsAppBillUrl(check.digits, shortMessage);
    setSaving(false);
    const opened = window.open(url, "_blank", "noopener,noreferrer");
    if (opened) {
      onClose();
    } else {
      setWhatsAppUrl(url);
    }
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

        <label style={{ display: "grid", gap: 6, fontSize: 12, fontWeight: 700, color: C.gray || "#cbd5e1" }}>
          Customer Name (optional)
          <input
            type="text"
            placeholder="e.g. Rahul Kumar"
            value={nameInput}
            onChange={(event) => setNameInput(event.target.value)}
            maxLength={80}
            style={{
              width: "100%",
              minWidth: 0,
              padding: "10px 12px",
              borderRadius: 10,
              border: `1px solid ${C.line || "#2e3646"}`,
              background: C.cardAlt || "#10141c",
              color: C.ink || "#f5f7fb",
              fontSize: 14,
              fontWeight: 600,
              boxSizing: "border-box",
            }}
          />
          <span style={{ fontSize: 10.5, fontWeight: 500, color: C.gray || "#9ca3af" }}>
            Ye number automatically Customers database mein save hoga.
          </span>
        </label>

        {whatsAppUrl ? (
          <div style={{ display: "grid", gap: 8 }}>
            <div style={{ fontSize: 12, color: C.green || "#22c55e", fontWeight: 700 }}>
              Receipt saved! Tap below to send on WhatsApp.
            </div>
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
                Done
              </button>
              <a
                href={whatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={onClose}
                style={{
                  flex: 1.5,
                  minHeight: 44,
                  borderRadius: 10,
                  background: "#25D366",
                  color: "#fff",
                  fontWeight: 800,
                  fontSize: 14,
                  display: "grid",
                  placeItems: "center",
                  textDecoration: "none",
                }}
              >
                Open WhatsApp
              </a>
            </div>
          </div>
        ) : (
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              style={{
                flex: 1,
                minHeight: 44,
                borderRadius: 10,
                border: `1px solid ${C.line || "#2e3646"}`,
                background: "transparent",
                color: C.ink || "#f5f7fb",
                fontWeight: 700,
                fontSize: 14,
                cursor: saving ? "not-allowed" : "pointer",
                fontFamily: "inherit",
                opacity: saving ? 0.6 : 1,
              }}
            >
              Skip
            </button>
            <button
              type="submit"
              disabled={saving}
              style={{
                flex: 1.5,
                minHeight: 44,
                borderRadius: 10,
                border: "none",
                background: "#25D366",
                color: "#fff",
                fontWeight: 800,
                fontSize: 14,
                cursor: saving ? "wait" : "pointer",
                fontFamily: "inherit",
                opacity: saving ? 0.75 : 1,
              }}
            >
              {saving ? "Saving receipt…" : "Send on WhatsApp"}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
