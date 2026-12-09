import React, { Component, useState } from "react";

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "\"": "&quot;",
  "'": "&#39;",
}[character]));

class FeatureErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error("Vendor receipt feature failed:", error);
  }

  render() {
    if (this.state.failed) return <span role="alert" style={{ color: "#FCA5A5" }}>Receipt actions unavailable.</span>;
    return this.props.children;
  }
}

export function RateSpikeBadge({ currentRate, lastRate, currentUnit = "", lastUnit = "" }) {
  const current = Number(currentRate);
  const previous = Number(lastRate);
  const unitsMatch = String(currentUnit || "").trim().toLowerCase() === String(lastUnit || "").trim().toLowerCase();
  if (!unitsMatch || !Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0 || current <= previous * 1.05) return null;
  const increase = ((current - previous) / previous) * 100;
  return (
    <FeatureErrorBoundary>
      <small role="status" style={{ display: "inline-flex", alignItems: "center", marginTop: 4, padding: "2px 6px", borderRadius: 999, background: "#7F1D1D", color: "#FECACA", fontSize: 10, fontWeight: 900, whiteSpace: "nowrap" }}>
        +{increase.toFixed(1)}% vs last rate
      </small>
    </FeatureErrorBoundary>
  );
}

function VendorReceiptButtonInner({ vendorName, phone, receipt, className = "vendor-button" }) {
  const [error, setError] = useState("");

  const receiptLines = [
    `Eat & Park ${receipt.kind || "Vendor"} Receipt`,
    `Vendor: ${vendorName || "Vendor"}`,
    `Date: ${receipt.date || "—"}`,
    ...(receipt.items || []).map((item) => {
      const quantity = item.receivedQuantity ?? item.quantity ?? item.qty ?? "";
      const unit = item.unit || "";
      const rate = item.unitPrice == null ? "" : ` · ${Number(item.unitPrice).toFixed(2)}/${item.rateUnit || unit}`;
      return `• ${item.name || item.item || "Item"} — ${quantity} ${unit}${rate}`.trim();
    }),
    ...(receipt.mode ? [`Payment: ${String(receipt.mode).toUpperCase()}`] : []),
    ...(receipt.reference ? [`Reference: ${receipt.reference}`] : []),
    ...(receipt.note ? [`Note: ${receipt.note}`] : []),
    `Amount: ₹${Number(receipt.amount || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
  ];

  const share = () => {
    try {
      const digits = String(phone || "").replace(/\D/g, "");
      const internationalPhone = digits.length === 10 ? `91${digits}` : digits;
      const phonePath = internationalPhone ? `/${internationalPhone}` : "";
      const url = `https://wa.me${phonePath}?text=${encodeURIComponent(receiptLines.join("\n"))}`;
      const opened = window.open(url, "_blank");
      if (!opened) throw new Error("WhatsApp could not be opened; allow pop-ups and try again.");
      opened.opener = null;
      setError("");
    } catch (caught) {
      console.error("Vendor receipt sharing failed:", caught);
      setError(caught instanceof Error ? caught.message : "Could not share the receipt.");
    }
  };

  const print = () => {
    try {
      const popup = window.open("", "_blank");
      if (!popup) throw new Error("Print window was blocked; allow pop-ups and try again.");
      const lines = receiptLines.map((line) => `<p>${escapeHtml(line)}</p>`).join("");
      popup.document.open();
      popup.document.write(`<!doctype html><html><head><title>Vendor receipt</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font:15px Arial,sans-serif;max-width:680px;margin:32px auto;padding:16px;color:#22160f}p{padding:7px 0;border-bottom:1px solid #ddd;white-space:pre-wrap}</style></head><body>${lines}<script>window.onload=()=>window.print()</script></body></html>`);
      popup.document.close();
      setError("");
    } catch (caught) {
      console.error("Vendor receipt print failed:", caught);
      setError(caught instanceof Error ? caught.message : "Could not print the receipt.");
    }
  };

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
      <button type="button" className={className} onClick={share} aria-label={`Share ${receipt.kind || "vendor"} receipt for ${vendorName || "vendor"}`}>
        Share Receipt
      </button>
      <button type="button" className={className} onClick={print} aria-label={`Print ${receipt.kind || "vendor"} receipt`}>
        Print
      </button>
      {error && <small role="alert" style={{ color: "#FCA5A5", flexBasis: "100%" }}>{error}</small>}
    </span>
  );
}

export default function VendorReceiptButton(props) {
  return (
    <FeatureErrorBoundary>
      <VendorReceiptButtonInner {...props} />
    </FeatureErrorBoundary>
  );
}
