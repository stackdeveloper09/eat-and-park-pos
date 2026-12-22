import { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../firebase";

const money = (value) =>
  `₹${(Number(value) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const formatDateTime = (value) => {
  if (!value) return "—";
  const date = new Date(Number(value) || value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const formatOrderType = (bill) => {
  if (bill?.orderType === "parcel") {
    return String(bill?.fulfillmentMode || "").toLowerCase() === "delivery"
      ? "Delivery"
      : "Takeaway";
  }
  return "Dine-in";
};

const formatPaymentMode = (mode) => {
  const raw = String(mode || "").trim().toLowerCase();
  if (!raw) return "—";
  if (raw === "upi") return "UPI";
  if (raw === "cash") return "Cash";
  if (raw === "card") return "Card";
  if (raw === "split") return "Split (Cash + UPI)";
  return raw.toUpperCase();
};

export default function PublicBillView({ billId }) {
  const [bill, setBill] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!billId) {
        setBill(null);
        setNotFound(true);
        setError("");
        setLoading(false);
        return;
      }
      setLoading(true);
      setNotFound(false);
      setError("");
      try {
        const snap = await getDoc(doc(db, "receipts", billId));
        if (cancelled) return;
        if (!snap.exists()) {
          setBill(null);
          setNotFound(true);
        } else {
          setBill({ id: snap.id, ...snap.data() });
        }
      } catch (err) {
        console.error("Failed to load e-receipt:", err);
        if (!cancelled) {
          setBill(null);
          setError(
            err?.code === "permission-denied"
              ? "This receipt cannot be accessed right now. Please contact the restaurant."
              : "Could not load this receipt right now. Please check your internet connection and try again.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [billId]);

  const items = Array.isArray(bill?.items) ? bill.items : [];
  const subtotal = bill?.subtotal != null
    ? Number(bill.subtotal) || 0
    : items.reduce((sum, item) => sum + (Number(item?.qty) || 0) * (Number(item?.price) || 0), 0);
  const gstAmount = Number(bill?.gstAmount) || 0;
  const discountAmount = Number(bill?.discountAmount) || 0;
  const deliveryFee = Number(bill?.deliveryFee) || 0;
  const roundOff = Number(bill?.roundOff) || 0;
  const grandTotal = bill?.finalTotal != null
    ? Number(bill.finalTotal) || 0
    : Math.max(0, subtotal - discountAmount + gstAmount + deliveryFee + roundOff);

  return (
    <main
      style={{
        minHeight: "100dvh",
        background: "#f3f4f6",
        color: "#111827",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        padding: "20px 12px 40px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        boxSizing: "border-box",
        colorScheme: "light",
      }}
    >
      <style>{`
        @media print {
          body { background: #ffffff !important; margin: 0 !important; }
          main { background: #ffffff !important; padding: 0 !important; min-height: auto !important; }
          .print-hidden { display: none !important; }
          .ep-public-receipt { box-shadow: none !important; border: none !important; max-width: 100% !important; width: 100% !important; }
        }
      `}</style>

      {loading && (
        <div role="status" style={{ padding: 32, fontSize: 14, color: "#4b5563" }}>
          Loading receipt…
        </div>
      )}

      {!loading && notFound && (
        <div
          role="alert"
          style={{
            width: "min(420px, 100%)",
            background: "#fff",
            border: "1px solid #e5e7eb",
            borderRadius: 12,
            padding: 24,
            textAlign: "center",
            boxShadow: "0 8px 24px rgba(0,0,0,0.06)",
          }}
        >
          <h1 style={{ margin: "0 0 8px", fontSize: 18 }}>Bill not found</h1>
          <p style={{ margin: 0, color: "#4b5563", fontSize: 14 }}>
            This receipt link is invalid or the bill could not be found.
          </p>
        </div>
      )}

      {!loading && !notFound && error && (
        <div
          role="alert"
          style={{
            width: "min(420px, 100%)",
            background: "#fff",
            border: "1px solid #e5e7eb",
            borderRadius: 12,
            padding: 24,
            textAlign: "center",
            boxShadow: "0 8px 24px rgba(0,0,0,0.06)",
          }}
        >
          <h1 style={{ margin: "0 0 8px", fontSize: 18 }}>Eat &amp; Park</h1>
          <p style={{ margin: 0, color: "#dc2626", fontSize: 14 }}>{error}</p>
        </div>
      )}

      {!loading && bill && (
        <>
          <article
            className="ep-public-receipt"
            style={{
              width: "min(400px, 100%)",
              background: "#ffffff",
              border: "1px solid #e5e7eb",
              borderRadius: 12,
              padding: "22px 18px",
              boxShadow: "0 10px 30px rgba(0,0,0,0.08)",
              boxSizing: "border-box",
              fontSize: 13,
              lineHeight: 1.5,
            }}
          >
            <header style={{ textAlign: "center", borderBottom: "1px dashed #9ca3af", paddingBottom: 12, marginBottom: 12 }}>
              <h1 style={{ margin: 0, fontSize: 22, fontWeight: 900, letterSpacing: 0.4 }}>Eat &amp; Park</h1>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#c2410c", marginTop: 2 }}>Your Second Kitchen</div>
              <div style={{ fontSize: 11, color: "#4b5563", marginTop: 2 }}>Girja More, Arrah</div>
            </header>

            <section style={{ display: "grid", gap: 4, fontSize: 12, borderBottom: "1px dashed #9ca3af", paddingBottom: 10, marginBottom: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span style={{ color: "#4b5563" }}>Bill No.</span>
                <strong>#{bill.billNo || bill.id}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span style={{ color: "#4b5563" }}>Date &amp; Time</span>
                <span style={{ textAlign: "right" }}>{formatDateTime(bill.createdAt)}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span style={{ color: "#4b5563" }}>Order Type</span>
                <strong>{formatOrderType(bill)}</strong>
              </div>
              {bill.orderType !== "parcel" && bill.table ? (
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ color: "#4b5563" }}>Table</span>
                  <strong>Table {bill.table}</strong>
                </div>
              ) : null}
            </section>

            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, marginBottom: 12 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid #d1d5db", color: "#374151" }}>
                  <th style={{ textAlign: "left", padding: "6px 0" }}>Item</th>
                  <th style={{ textAlign: "center", padding: "6px 4px" }}>Qty</th>
                  <th style={{ textAlign: "right", padding: "6px 4px" }}>Rate</th>
                  <th style={{ textAlign: "right", padding: "6px 0" }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => {
                  const qty = Number(item?.qty) || 0;
                  const rate = Number(item?.price) || 0;
                  return (
                    <tr key={`${item?.name || "item"}-${idx}`} style={{ borderBottom: "1px dotted #e5e7eb" }}>
                      <td style={{ padding: "7px 4px 7px 0", wordBreak: "break-word" }}>
                        {item?.name || "Item"}
                        {item?.portion ? <span style={{ color: "#6b7280", fontSize: 11 }}> ({item.portion})</span> : null}
                      </td>
                      <td style={{ textAlign: "center", padding: "7px 4px" }}>{qty}</td>
                      <td style={{ textAlign: "right", padding: "7px 4px", whiteSpace: "nowrap" }}>{money(rate)}</td>
                      <td style={{ textAlign: "right", padding: "7px 0", fontWeight: 700, whiteSpace: "nowrap" }}>{money(qty * rate)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <section style={{ display: "grid", gap: 4, borderTop: "1px dashed #9ca3af", paddingTop: 10, fontSize: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "#4b5563" }}>Subtotal</span>
                <span>{money(subtotal)}</span>
              </div>
              {discountAmount > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", color: "#059669" }}>
                  <span>Discount</span>
                  <span>-{money(discountAmount)}</span>
                </div>
              )}
              {gstAmount > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "#4b5563" }}>GST</span>
                  <span>{money(gstAmount)}</span>
                </div>
              )}
              {deliveryFee > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "#4b5563" }}>Delivery Fee</span>
                  <span>{money(deliveryFee)}</span>
                </div>
              )}
              {roundOff !== 0 && (
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "#4b5563" }}>Round Off</span>
                  <span>{roundOff > 0 ? `+${money(roundOff)}` : `-${money(Math.abs(roundOff))}`}</span>
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "space-between", borderTop: "1px solid #111827", marginTop: 6, paddingTop: 8, fontSize: 16, fontWeight: 900 }}>
                <span>Grand Total</span>
                <span>{money(grandTotal)}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4, fontSize: 12 }}>
                <span style={{ color: "#4b5563" }}>Payment Mode</span>
                <strong>{formatPaymentMode(bill.paymentMode)}</strong>
              </div>
            </section>

            <footer style={{ textAlign: "center", borderTop: "1px dashed #9ca3af", marginTop: 16, paddingTop: 12, fontSize: 12, color: "#374151" }}>
              Thank you for dining with Eat &amp; Park!
            </footer>
          </article>

          <button
            type="button"
            className="print-hidden print:hidden"
            onClick={() => window.print()}
            style={{
              marginTop: 16,
              padding: "12px 22px",
              borderRadius: 10,
              border: "none",
              background: "#c2410c",
              color: "#ffffff",
              fontWeight: 800,
              fontSize: 14,
              cursor: "pointer",
              fontFamily: "system-ui, sans-serif",
              boxShadow: "0 6px 16px rgba(194,65,12,0.28)",
            }}
          >
            Print / Save PDF
          </button>
        </>
      )}
    </main>
  );
}
