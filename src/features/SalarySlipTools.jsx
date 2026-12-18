import React, { Component, useMemo, useState } from "react";

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "\"": "&quot;",
  "'": "&#39;",
}[character]));

const money = (value) => `₹${(Number(value) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

class FeatureErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error("Salary slip feature failed:", error);
  }

  render() {
    if (this.state.failed) return <span role="alert" style={{ color: "#FCA5A5" }}>Salary slip unavailable.</span>;
    return this.props.children;
  }
}

function SalarySlipToolsInner({
  staffName,
  staffRole = "Staff",
  month,
  monthlySalary,
  perDayRate,
  attendanceDays,
  paidLeaveDays = 0,
  grossSalary,
  lateFineDays = 0,
  lateFineDeduction = 0,
  advanceDeduction,
  advanceDetails = "",
  netPayout,
  payoutDate,
  paidAmount,
  balanceDue,
  phone,
  language = "en",
  buttonLabel = "Salary Slip",
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const hindi = language === "hi";
  const rows = useMemo(() => [
    [hindi ? "कर्मचारी" : "Staff", staffName || "Staff"],
    [hindi ? "पद" : "Role", staffRole],
    [hindi ? "वेतन माह" : "Salary month", month || "—"],
    [hindi ? "मासिक वेतन" : "Monthly salary", money(monthlySalary)],
    [hindi ? "प्रतिदिन दर (मासिक ÷ 30)" : "Daily rate (monthly ÷ 30)", money(perDayRate)],
    [hindi ? "उपस्थिति दिवस" : "Attendance days", attendanceDays ?? 0],
    [hindi ? "वेतन सहित अवकाश" : "Paid leave days", paidLeaveDays],
    [hindi ? "सकल वेतन" : "Gross salary", money(grossSalary)],
    ...(Number(lateFineDeduction) > 0
      ? [[hindi ? `देरी जुर्माना (${lateFineDays || 0} दिन × ₹100)` : `Late fine (${lateFineDays || 0} days × ₹100)`, `− ${money(lateFineDeduction)}`]]
      : []),
    [hindi ? "13वीं–12वीं advance कटौती" : "Advance deduction (13th–12th cycle)", `− ${money(advanceDeduction)}`],
    ...(advanceDetails ? [[hindi ? "Advance विवरण" : "Advance breakdown", advanceDetails]] : []),
    [hindi ? "12 तारीख भुगतान" : "12th payout date", payoutDate || "—"],
    [hindi ? "शुद्ध देय" : "Net payout", money(netPayout)],
    ...(paidAmount == null ? [] : [[hindi ? "भुगतान" : "Paid", money(paidAmount)]]),
    ...(balanceDue == null ? [] : [[hindi ? "शेष" : "Balance due", money(balanceDue)]]),
  ], [advanceDeduction, advanceDetails, attendanceDays, balanceDue, grossSalary, hindi, lateFineDays, lateFineDeduction, month, monthlySalary, paidAmount, paidLeaveDays, payoutDate, perDayRate, staffName, staffRole, netPayout]);
  const message = ["Eat & Park · Salary Slip", ...rows.map(([label, value]) => `${label}: ${value}`)].join("\n");

  const share = () => {
    try {
      const digits = String(phone || "").replace(/\D/g, "");
      const internationalPhone = digits.length === 10 ? `91${digits}` : digits;
      const phonePath = internationalPhone ? `/${internationalPhone}` : "";
      const opened = window.open(`https://wa.me${phonePath}?text=${encodeURIComponent(message)}`, "_blank");
      if (!opened) throw new Error("WhatsApp could not be opened; allow pop-ups and try again.");
      opened.opener = null;
      setError("");
      setNotice("");
    } catch (caught) {
      console.error("Salary slip sharing failed:", caught);
      setError(caught instanceof Error ? caught.message : "Could not share the salary slip.");
    }
  };

  const print = () => {
    try {
      const popup = window.open("", "_blank");
      if (!popup) throw new Error("Print window was blocked; allow pop-ups and try again.");
      const body = rows.map(([label, value], index) => (
        `<tr${index === rows.length - 1 ? ' class="net"' : ""}><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`
      )).join("");
      popup.document.open();
      popup.document.write(`<!doctype html><html><head><title>Salary Slip ${escapeHtml(month || "")}</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font:14px Arial,sans-serif;max-width:680px;margin:32px auto;padding:18px;color:#22160f}h1{font-size:22px;margin-bottom:4px}p{color:#66564d}table{width:100%;border-collapse:collapse;margin-top:18px}th,td{text-align:left;border-bottom:1px solid #ddd;padding:9px 5px}td{text-align:right}.net{font-weight:bold;font-size:16px}</style></head><body><h1>Eat &amp; Park</h1><p>${hindi ? "वेतन पर्ची" : "Salary Slip"} · ${escapeHtml(month || "")}</p><table>${body}</table><script>window.onload=()=>window.print()</script></body></html>`);
      popup.document.close();
      setError("");
      setNotice("");
    } catch (caught) {
      console.error("Salary slip print failed:", caught);
      setError(caught instanceof Error ? caught.message : "Could not print the salary slip.");
    }
  };

  return (
    <>
      <button type="button" onClick={(event) => { event.stopPropagation(); setOpen(true); setError(""); setNotice(""); }} style={{ border: "1px solid #F97316", borderRadius: 8, padding: "7px 9px", background: "#1C1613", color: "#FDBA74", cursor: "pointer", fontWeight: 800, fontSize: 11 }}>
        {buttonLabel}
      </button>
      {open && (
        <div role="presentation" onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) setOpen(false); }} style={{ position: "fixed", inset: 0, zIndex: 1600, display: "grid", placeItems: "center", padding: 12, background: "rgba(0,0,0,.78)" }}>
          <section role="dialog" aria-modal="true" aria-labelledby="salary-slip-title" onClick={(event) => event.stopPropagation()} style={{ width: "min(520px, 100%)", maxHeight: "90vh", overflowY: "auto", boxSizing: "border-box", padding: 16, border: "1px solid #674632", borderRadius: 14, background: "#110C09", color: "#F5E7DC" }}>
            <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <div>
                <h2 id="salary-slip-title" style={{ margin: 0, color: "#FDBA74", fontSize: 18 }}>{hindi ? "वेतन पर्ची" : "Salary Slip"}</h2>
                <small style={{ color: "#B7A394" }}>{month || "—"} · {staffName || "Staff"}</small>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close salary slip" style={{ border: "1px solid #674632", borderRadius: 8, padding: "6px 9px", background: "#1C1613", color: "#FDBA74" }}>Close</button>
            </header>
            <div style={{ display: "grid", gap: 7, marginTop: 14 }}>
              {rows.map(([label, value]) => (
                <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 10, paddingBottom: 6, borderBottom: "1px solid #493326", fontSize: 12 }}>
                  <span style={{ color: "#B7A394" }}>{label}</span>
                  <strong style={{ textAlign: "right", overflowWrap: "anywhere" }}>{value}</strong>
                </div>
              ))}
            </div>
            {error && <div role="alert" style={{ color: "#FCA5A5", fontSize: 12, marginTop: 10 }}>{error}</div>}
            {notice && <div role="status" style={{ color: "#86EFAC", fontSize: 12, marginTop: 10 }}>{notice}</div>}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
              <button type="button" onClick={print} style={{ flex: "1 1 130px", border: 0, borderRadius: 8, padding: 10, background: "#F97316", color: "#110C09", fontWeight: 900, cursor: "pointer" }}>Print / Save PDF</button>
              <button type="button" onClick={share} style={{ flex: "1 1 130px", border: "1px solid #22C55E", borderRadius: 8, padding: 10, background: "#14532D", color: "#DCFCE7", fontWeight: 900, cursor: "pointer" }}>Share on WhatsApp</button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

export default function SalarySlipTools(props) {
  return (
    <FeatureErrorBoundary>
      <SalarySlipToolsInner {...props} />
    </FeatureErrorBoundary>
  );
}
