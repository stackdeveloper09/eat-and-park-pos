import React, { Component, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { auth, db } from "../firebase";
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { getTodayIST, indiaMonthKey } from "../lib/staffShifts";
import {
  buildRentRecordId,
  buildRentWhatsAppUrl,
  calculateRentSummary,
  formatMonthYearLabel as formatMonthYear,
  formatRentCurrency,
  formatRentTimestamp,
  isValidDateKey,
  isValidMonthKey,
  RENT_PAYMENT_MODES,
  RENT_STATUSES,
  resolveRentRecordForMonth as mergePropertyWithRentRecord,
  sanitizeIndianPhone10 as sanitizeLandlordPhone,
  shiftMonthKey,
  toNonNegativeNumber as nonNegativeMoney,
} from "../lib/rentManagement";
import "../AdminShell.css";

const normalizeDueDay = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return 5;
  return Math.min(31, Math.max(1, Math.round(num)));
};

const calculateRentTotals = ({ rentAmount = 0, extraCharges = 0, paidAmount = 0, status = "" }) => (
  calculateRentSummary({ rentAmount, extraCharges, paidAmount, statusOverride: status })
);

const deriveRentStatus = ({ rentAmount = 0, extraCharges = 0, paidAmount = 0 }) => (
  calculateRentSummary({ rentAmount, extraCharges, paidAmount }).status
);

const buildRentRecordPayload = ({
  propertyId,
  outletName,
  landlordName,
  phone,
  month,
  rentAmount,
  extraCharges,
  paidAmount,
  status,
  paymentDate,
  paymentMode,
  note,
  dueDay,
  existingRecord = null,
  actorUid = "",
  nowMs = Date.now(),
}) => {
  const id = buildRentRecordId(propertyId, month);
  if (!id) throw new Error("Valid propertyId aur YYYY-MM month zaroori hai.");
  const totals = calculateRentTotals({ rentAmount, extraCharges, paidAmount, status });
  const cleanedPhone = phone ? sanitizeLandlordPhone(phone) : "";
  const cleanedMode = RENT_PAYMENT_MODES.includes(paymentMode) ? paymentMode : "";
  const cleanedDate = isValidDateKey(paymentDate) ? String(paymentDate) : "";

  return {
    id,
    data: {
      propertyId: String(propertyId).trim(),
      outletName: String(outletName || "").trim().slice(0, 120),
      landlordName: String(landlordName || "").trim().slice(0, 120),
      phone: cleanedPhone,
      month: String(month).trim(),
      rentAmount: totals.rentAmount,
      extraCharges: totals.extraCharges,
      totalDue: totals.totalDue,
      paidAmount: totals.paidAmount,
      balanceDue: totals.balanceDue,
      status: totals.status,
      paymentDate: cleanedDate,
      paymentMode: cleanedMode,
      note: String(note || "").trim().slice(0, 500),
      dueDay: normalizeDueDay(dueDay),
      createdAt: typeof existingRecord?.createdAt === "number" ? existingRecord.createdAt : nowMs,
      updatedAt: nowMs,
      updatedBy: String(actorUid || ""),
    },
  };
};

const createWhatsAppResult = (phone, entry) => {
  const url = buildRentWhatsAppUrl(phone, entry);
  if (!url) {
    return {
      ok: false,
      phone: "",
      url: "",
      error: "Valid 10-digit Indian mobile number enter karein (e.g. 9876543210).",
    };
  }
  return {
    ok: true,
    phone: sanitizeLandlordPhone(phone),
    url,
    error: "",
  };
};

class RentErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error("Rent Management section error:", error);
  }

  render() {
    if (this.state.failed) {
      return (
        <div role="alert" style={{ padding: 16, borderRadius: 12, background: "#451A1A", color: "#FCA5A5", fontSize: 13 }}>
          Rent Management section load karne mein dikkat aayi. Page refresh karke dobara try karein. Baaki Staff features normal kaam kar rahe hain.
        </div>
      );
    }
    return this.props.children;
  }
}

const getErrorMessage = (error) => (
  error instanceof Error ? error.message : "Something went wrong. Please try again."
);

const EMPTY_PROPERTY_FORM = {
  id: "",
  outletName: "",
  landlordName: "",
  phone: "",
  monthlyRent: "",
  extraCharges: "",
  dueDay: "5",
};

function statusBadgeColors(status, C) {
  if (status === "Paid") {
    return { color: C.green || "#4ADE80", bg: "rgba(34, 197, 94, 0.14)", border: "rgba(34, 197, 94, 0.4)" };
  }
  if (status === "Partial") {
    return { color: C.gold || "#F59E0B", bg: "rgba(245, 158, 11, 0.14)", border: "rgba(245, 158, 11, 0.42)" };
  }
  return { color: "#FCA5A5", bg: "rgba(239, 68, 68, 0.14)", border: "rgba(239, 68, 68, 0.4)" };
}

function RentPrintStyles() {
  return (
    <style>{`
      .ep-rent-print-backdrop {
        position: fixed;
        inset: 0;
        z-index: 2000;
        background: rgba(0, 0, 0, 0.78);
        display: grid;
        place-items: center;
        padding: 14px;
      }
      .ep-rent-print-card {
        width: min(440px, 100%);
        max-height: 92vh;
        overflow-y: auto;
        background: #ffffff;
        color: #111827;
        border-radius: 12px;
        padding: 20px;
        box-sizing: border-box;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
      }
      .ep-rent-receipt-table {
        width: 100%;
        border-collapse: collapse;
        margin-top: 12px;
        font-size: 13px;
      }
      .ep-rent-receipt-table th,
      .ep-rent-receipt-table td {
        padding: 7px 2px;
        border-bottom: 1px dashed #d1d5db;
        vertical-align: top;
      }
      .ep-rent-receipt-table th {
        text-align: left;
        color: #4b5563;
        font-weight: 600;
      }
      .ep-rent-receipt-table td {
        text-align: right;
        color: #111827;
        font-weight: 700;
      }
      .ep-rent-receipt-total th,
      .ep-rent-receipt-total td {
        border-top: 1.5px solid #111827;
        border-bottom: 1.5px solid #111827;
        font-size: 14px;
        color: #111827;
        padding: 9px 2px;
      }
      @media print {
        body.ep-rent-printing > *:not(.ep-rent-print-backdrop) {
          display: none !important;
        }
        body.ep-rent-printing {
          background: #ffffff !important;
          margin: 0 !important;
          padding: 0 !important;
        }
        .ep-rent-print-backdrop {
          position: static !important;
          inset: auto !important;
          background: #ffffff !important;
          display: block !important;
          padding: 0 !important;
        }
        .ep-rent-print-card {
          width: 100% !important;
          max-width: 420px !important;
          max-height: none !important;
          margin: 0 auto !important;
          padding: 14px !important;
          box-shadow: none !important;
          border: 1px solid #d1d5db !important;
          border-radius: 0 !important;
        }
        .ep-rent-no-print {
          display: none !important;
        }
      }
    `}</style>
  );
}

function RentManagementInner({ C, isMobile }) {
  const [selectedMonth, setSelectedMonth] = useState(() => indiaMonthKey());
  const [properties, setProperties] = useState([]);
  const [rentRecords, setRentRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [busyKey, setBusyKey] = useState("");

  // Property Setup (Add / Edit)
  const [setupOpen, setSetupOpen] = useState(false);
  const [propertyForm, setPropertyForm] = useState(EMPTY_PROPERTY_FORM);

  // Payment / Edit modal for a specific outlet + month
  const [entryModal, setEntryModal] = useState(null); // { mode: "pay" | "edit", entry, form }

  // Print receipt modal
  const [printEntry, setPrintEntry] = useState(null);

  // WhatsApp phone prompt modal when landlord number is missing/invalid
  const [waPrompt, setWaPrompt] = useState(null); // { entry, phone, saveToOutlet, error }

  // History filter
  const [historyFilterProperty, setHistoryFilterProperty] = useState("all");

  useEffect(() => {
    let propsReady = false;
    let recordsReady = false;
    const finish = () => {
      if (propsReady && recordsReady) setLoading(false);
    };

    const unsubProps = onSnapshot(
      collection(db, "rentProperties"),
      (snapshot) => {
        const list = snapshot.docs
          .map((snap) => ({ id: snap.id, ...snap.data() }))
          .sort((a, b) => String(a.outletName || "").localeCompare(String(b.outletName || "")));
        setProperties(list);
        propsReady = true;
        finish();
      },
      (error) => {
        console.error("Rent properties load failed:", error);
        setLoadError(`Rent outlets load nahi hue: ${getErrorMessage(error)}`);
        propsReady = true;
        finish();
      },
    );

    const unsubRecords = onSnapshot(
      collection(db, "rentRecords"),
      (snapshot) => {
        const list = snapshot.docs
          .map((snap) => ({ id: snap.id, ...snap.data() }))
          .sort((a, b) => (
            String(b.month || "").localeCompare(String(a.month || ""))
            || String(a.outletName || "").localeCompare(String(b.outletName || ""))
          ));
        setRentRecords(list);
        recordsReady = true;
        finish();
      },
      (error) => {
        console.error("Rent records load failed:", error);
        setLoadError(`Rent records load nahi hue: ${getErrorMessage(error)}`);
        recordsReady = true;
        finish();
      },
    );

    return () => {
      unsubProps();
      unsubRecords();
    };
  }, []);

  useEffect(() => {
    if (!printEntry) {
      document.body.classList.remove("ep-rent-printing");
      return undefined;
    }
    document.body.classList.add("ep-rent-printing");
    return () => {
      document.body.classList.remove("ep-rent-printing");
    };
  }, [printEntry]);

  const recordsById = useMemo(() => {
    const map = new Map();
    rentRecords.forEach((record) => map.set(record.id, record));
    return map;
  }, [rentRecords]);

  const monthRows = useMemo(() => {
    const rows = [];
    const seenIds = new Set();

    properties
      .filter((property) => property.active !== false)
      .forEach((property) => {
        const recordId = `${property.id}_${selectedMonth}`;
        const existingRecord = recordsById.get(recordId) || null;
        const merged = mergePropertyWithRentRecord(property, existingRecord, selectedMonth);
        rows.push(merged);
        seenIds.add(merged.id);
      });

    // Include any saved records for this month whose property was deactivated or removed
    rentRecords
      .filter((record) => record.month === selectedMonth && !seenIds.has(record.id))
      .forEach((record) => {
        const matchingProp = properties.find((p) => p.id === record.propertyId) || null;
        rows.push(mergePropertyWithRentRecord(matchingProp, record, selectedMonth));
      });

    return rows.sort((a, b) => String(a.outletName || "").localeCompare(String(b.outletName || "")));
  }, [properties, recordsById, rentRecords, selectedMonth]);

  const monthSummary = useMemo(() => {
    return monthRows.reduce(
      (acc, row) => {
        acc.totalDue += row.totalDue;
        acc.totalPaid += row.paidAmount;
        acc.balanceDue += row.balanceDue;
        if (row.status === "Paid") acc.paidCount += 1;
        return acc;
      },
      { totalDue: 0, totalPaid: 0, balanceDue: 0, paidCount: 0 },
    );
  }, [monthRows]);

  const filteredHistory = useMemo(() => {
    return rentRecords
      .filter((record) => historyFilterProperty === "all" || record.propertyId === historyFilterProperty)
      .map((record) => {
        const prop = properties.find((p) => p.id === record.propertyId) || null;
        return mergePropertyWithRentRecord(prop, record, record.month);
      });
  }, [historyFilterProperty, properties, rentRecords]);

  const flashNotice = (msg) => {
    setActionNotice(msg);
    setActionError("");
    window.setTimeout(() => {
      setActionNotice((current) => (current === msg ? "" : current));
    }, 3500);
  };

  const handleSaveProperty = async (event) => {
    event.preventDefault();
    setActionError("");
    const outletName = propertyForm.outletName.trim();
    const landlordName = propertyForm.landlordName.trim();
    const rawPhone = propertyForm.phone.trim();
    const cleanedPhone = rawPhone ? sanitizeLandlordPhone(rawPhone) : "";
    const monthlyRent = nonNegativeMoney(propertyForm.monthlyRent);
    const extraCharges = nonNegativeMoney(propertyForm.extraCharges);
    const dueDay = normalizeDueDay(propertyForm.dueDay);

    if (!outletName) {
      setActionError("Outlet Name enter karein (e.g. Girja More Outlet).");
      return;
    }
    if (!landlordName) {
      setActionError("Landlord / Owner Name enter karein.");
      return;
    }
    if (rawPhone && !cleanedPhone) {
      setActionError("Valid 10-digit Indian mobile number enter karein ya khali chhodein.");
      return;
    }

    const nowMs = Date.now();
    const actorUid = String(auth.currentUser?.uid || "");
    setBusyKey("save-property");
    try {
      if (propertyForm.id) {
        await updateDoc(doc(db, "rentProperties", propertyForm.id), {
          outletName: outletName.slice(0, 120),
          landlordName: landlordName.slice(0, 120),
          phone: cleanedPhone,
          monthlyRent,
          extraCharges,
          dueDay,
          updatedAt: nowMs,
          updatedBy: actorUid,
        });
        flashNotice(`"${outletName}" update ho gaya.`);
      } else {
        await addDoc(collection(db, "rentProperties"), {
          outletName: outletName.slice(0, 120),
          landlordName: landlordName.slice(0, 120),
          phone: cleanedPhone,
          monthlyRent,
          extraCharges,
          dueDay,
          active: true,
          createdAt: nowMs,
          updatedAt: nowMs,
          updatedBy: actorUid,
        });
        flashNotice(`"${outletName}" add ho gaya.`);
      }
      setPropertyForm(EMPTY_PROPERTY_FORM);
      setSetupOpen(false);
    } catch (error) {
      console.error("Save rent property failed:", error);
      setActionError(`Outlet save nahi hua: ${getErrorMessage(error)}`);
    } finally {
      setBusyKey("");
    }
  };

  const openEditProperty = (property) => {
    setPropertyForm({
      id: property.id,
      outletName: String(property.outletName || ""),
      landlordName: String(property.landlordName || ""),
      phone: String(property.phone || ""),
      monthlyRent: String(property.monthlyRent ?? ""),
      extraCharges: String(property.extraCharges ?? ""),
      dueDay: String(normalizeDueDay(property.dueDay ?? 5)),
    });
    setSetupOpen(true);
    setActionError("");
  };

  const openEntryModal = (entry, mode = "pay") => {
    setActionError("");
    const defaultPaid = mode === "pay" && entry.paidAmount <= 0
      ? String(entry.totalDue || 0)
      : String(entry.paidAmount ?? 0);
    const initialStatus = mode === "pay"
      ? deriveRentStatus({
        rentAmount: entry.rentAmount,
        extraCharges: entry.extraCharges,
        paidAmount: defaultPaid,
      })
      : entry.status;

    setEntryModal({
      mode,
      entry,
      form: {
        rentAmount: String(entry.rentAmount ?? 0),
        extraCharges: String(entry.extraCharges ?? 0),
        paidAmount: defaultPaid,
        paymentDate: entry.paymentDate || getTodayIST(),
        paymentMode: entry.paymentMode || "Cash",
        status: initialStatus,
        note: entry.note || "",
        phone: entry.phone || "",
      },
    });
  };

  const handleEntryFormChange = (field, value) => {
    setEntryModal((current) => {
      if (!current) return current;
      const nextForm = { ...current.form, [field]: value };
      if (["rentAmount", "extraCharges", "paidAmount"].includes(field)) {
        nextForm.status = deriveRentStatus({
          rentAmount: nextForm.rentAmount,
          extraCharges: nextForm.extraCharges,
          paidAmount: nextForm.paidAmount,
        });
      }
      return { ...current, form: nextForm };
    });
  };

  const handleSaveEntry = async (event) => {
    event.preventDefault();
    if (!entryModal) return;
    setActionError("");
    const { entry, form, mode } = entryModal;
    const existingRecord = recordsById.get(entry.id) || null;
    const rawPhone = String(form.phone || "").trim();
    if (rawPhone && !sanitizeLandlordPhone(rawPhone)) {
      setActionError("Valid 10-digit Indian mobile number enter karein.");
      return;
    }

    const { id, data } = buildRentRecordPayload({
      propertyId: entry.propertyId,
      outletName: entry.outletName,
      landlordName: entry.landlordName,
      phone: rawPhone || entry.phone,
      month: entry.month,
      rentAmount: form.rentAmount,
      extraCharges: form.extraCharges,
      paidAmount: form.paidAmount,
      status: form.status,
      paymentDate: form.paymentDate,
      paymentMode: form.paymentMode,
      note: form.note,
      dueDay: entry.dueDay,
      existingRecord,
      actorUid: auth.currentUser?.uid || "",
      nowMs: Date.now(),
    });

    setBusyKey(`save-entry-${id}`);
    try {
      await setDoc(doc(db, "rentRecords", id), data);
      setEntryModal(null);
      flashNotice(
        mode === "edit"
          ? `${entry.outletName} · ${formatMonthYear(entry.month)} update ho gaya.`
          : `${entry.outletName} · ${formatMonthYear(entry.month)} payment save ho gaya (${data.status}).`,
      );
    } catch (error) {
      console.error("Save rent record failed:", error);
      setActionError(`Rent record save nahi hua: ${getErrorMessage(error)}`);
    } finally {
      setBusyKey("");
    }
  };

  const launchWhatsApp = (entry, phoneOverride = null) => {
    const targetPhone = phoneOverride !== null ? phoneOverride : entry.phone;
    const result = createWhatsAppResult(targetPhone, entry);
    if (!result.ok) {
      setWaPrompt({
        entry,
        phone: String(targetPhone || ""),
        saveToOutlet: Boolean(entry.propertyId),
        error: targetPhone ? result.error : "",
      });
      return;
    }
    const opened = window.open(result.url, "_blank");
    if (opened) opened.opener = null;
    else {
      setActionError("WhatsApp window block ho gayi. Pop-ups allow karke dobara try karein.");
    }
  };

  const handleConfirmWaPrompt = async (event) => {
    event.preventDefault();
    if (!waPrompt) return;
    const result = createWhatsAppResult(waPrompt.phone, waPrompt.entry);
    if (!result.ok) {
      setWaPrompt((current) => (current ? { ...current, error: result.error } : null));
      return;
    }

    if (waPrompt.saveToOutlet && waPrompt.entry.propertyId) {
      try {
        await updateDoc(doc(db, "rentProperties", waPrompt.entry.propertyId), {
          phone: result.phone,
          updatedAt: Date.now(),
          updatedBy: String(auth.currentUser?.uid || ""),
        });
      } catch (error) {
        console.warn("Could not save landlord phone to outlet:", error);
      }
      if (waPrompt.entry.hasSavedRecord && waPrompt.entry.id) {
        try {
          await updateDoc(doc(db, "rentRecords", waPrompt.entry.id), {
            phone: result.phone,
            updatedAt: Date.now(),
            updatedBy: String(auth.currentUser?.uid || ""),
          });
        } catch (error) {
          console.warn("Could not update landlord phone on rent record:", error);
        }
      }
    }

    const opened = window.open(result.url, "_blank");
    if (opened) opened.opener = null;
    setWaPrompt(null);
  };

  const inputStyle = {
    width: "100%",
    minWidth: 0,
    boxSizing: "border-box",
    padding: "9px 11px",
    color: C.ink,
    background: C.bg,
    border: `1px solid ${C.line}`,
    borderRadius: 9,
    font: "inherit",
    fontSize: 13,
  };
  const buttonStyle = {
    border: 0,
    borderRadius: 9,
    padding: "9px 13px",
    background: C.gold,
    color: "#0B111A",
    fontWeight: 800,
    cursor: "pointer",
    font: "inherit",
    fontSize: 12,
    whiteSpace: "nowrap",
  };
  const secondaryButtonStyle = {
    ...buttonStyle,
    background: C.cardAlt,
    color: C.ink,
    border: `1px solid ${C.line}`,
  };
  const whatsappButtonStyle = {
    ...buttonStyle,
    background: "#14532D",
    color: "#DCFCE7",
    border: "1px solid #22C55E",
  };
  const cardStyle = {
    background: C.card,
    border: `1px solid ${C.line}`,
    borderRadius: 14,
    padding: 15,
  };
  const labelStyle = {
    display: "grid",
    gap: 5,
    color: C.gray,
    fontSize: 12,
    fontWeight: 700,
  };

  return (
    <section aria-label="Month-wise rent management" style={{ display: "grid", gap: 14 }}>
      <RentPrintStyles />

      {/* Header & Month-Year Selector */}
      <div className="adm-card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", background: "radial-gradient(ellipse at 92% 0%, rgba(249,115,22,0.14), transparent 52%), #181310" }}>
        <div>
          <span className="adm-eyebrow">OUTLET FINANCE</span>
          <h3 className="adm-card-title" style={{ fontSize: 19 }}>Month-Wise Rent Management</h3>
          <div style={{ marginTop: 4, color: "var(--adm-muted)", fontSize: 12 }}>
            Outlet rent setup, monthly payment tracking, past month corrections, receipts &amp; WhatsApp reminders.
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            aria-label="Previous month"
            onClick={() => setSelectedMonth((m) => shiftMonthKey(m, -1))}
            className="adm-btn adm-btn-sm"
          >
            ‹
          </button>
          <input
            type="month"
            aria-label="Select rent month and year"
            value={selectedMonth}
            onChange={(event) => {
              if (isValidMonthKey(event.target.value)) setSelectedMonth(event.target.value);
            }}
            style={{ ...inputStyle, width: 158, minHeight: 34, padding: "5px 9px" }}
          />
          <button
            type="button"
            aria-label="Next month"
            onClick={() => setSelectedMonth((m) => shiftMonthKey(m, 1))}
            className="adm-btn adm-btn-sm"
          >
            ›
          </button>
          <button
            type="button"
            onClick={() => {
              setPropertyForm(EMPTY_PROPERTY_FORM);
              setSetupOpen((open) => !open);
            }}
            className={`adm-btn ${setupOpen ? "" : "adm-btn-primary"}`}
          >
            {setupOpen ? "✕ Close Setup" : "+ Add Outlet / Landlord"}
          </button>
        </div>
      </div>

      {loadError && (
        <div role="alert" style={{ padding: 11, borderRadius: 10, background: "#451A1A", color: "#FCA5A5", fontSize: 12 }}>
          {loadError}
        </div>
      )}
      {actionError && (
        <div role="alert" style={{ padding: 11, borderRadius: 10, background: "#451A1A", color: "#FCA5A5", fontSize: 12 }}>
          {actionError}
        </div>
      )}
      {actionNotice && (
        <div role="status" style={{ padding: 11, borderRadius: 10, background: "rgba(34, 197, 94, 0.14)", border: "1px solid rgba(34, 197, 94, 0.4)", color: C.green || "#4ADE80", fontSize: 12 }}>
          {actionNotice}
        </div>
      )}

      {/* Rent Properties / Landlord Setup Panel */}
      {(setupOpen || (!loading && properties.length === 0)) && (
        <section style={{ ...cardStyle, borderColor: C.gold }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <h4 style={{ margin: 0, color: C.ink, fontSize: 15 }}>
              {propertyForm.id ? "Edit Rent Outlet / Landlord" : "Rent Properties / Landlord Setup"}
            </h4>
            {propertyForm.id && (
              <button
                type="button"
                onClick={() => setPropertyForm(EMPTY_PROPERTY_FORM)}
                style={{ ...secondaryButtonStyle, padding: "6px 10px" }}
              >
                + New Outlet
              </button>
            )}
          </div>
          <form
            onSubmit={handleSaveProperty}
            style={{
              display: "grid",
              gridTemplateColumns: isMobile ? "1fr" : "repeat(3, minmax(0, 1fr))",
              gap: 10,
              alignItems: "end",
            }}
          >
            <label style={labelStyle}>
              Outlet Name *
              <input
                required
                maxLength={120}
                placeholder="e.g. Girja More Outlet"
                value={propertyForm.outletName}
                onChange={(event) => setPropertyForm((f) => ({ ...f, outletName: event.target.value }))}
                style={inputStyle}
              />
            </label>
            <label style={labelStyle}>
              Landlord / Owner Name *
              <input
                required
                maxLength={120}
                placeholder="e.g. Rajesh Kumar"
                value={propertyForm.landlordName}
                onChange={(event) => setPropertyForm((f) => ({ ...f, landlordName: event.target.value }))}
                style={inputStyle}
              />
            </label>
            <label style={labelStyle}>
              10-digit Phone Number
              <input
                inputMode="tel"
                maxLength={15}
                placeholder="9876543210"
                value={propertyForm.phone}
                onChange={(event) => setPropertyForm((f) => ({ ...f, phone: event.target.value }))}
                style={inputStyle}
              />
            </label>
            <label style={labelStyle}>
              Monthly Rent (₹) *
              <input
                required
                type="number"
                min="0"
                step="0.01"
                placeholder="25000"
                value={propertyForm.monthlyRent}
                onChange={(event) => setPropertyForm((f) => ({ ...f, monthlyRent: event.target.value }))}
                style={inputStyle}
              />
            </label>
            <label style={labelStyle}>
              Electricity / Fixed Extra (₹)
              <input
                type="number"
                min="0"
                step="0.01"
                placeholder="Optional (0)"
                value={propertyForm.extraCharges}
                onChange={(event) => setPropertyForm((f) => ({ ...f, extraCharges: event.target.value }))}
                style={inputStyle}
              />
            </label>
            <label style={labelStyle}>
              Due Day of Month (1–31)
              <input
                type="number"
                min="1"
                max="31"
                step="1"
                value={propertyForm.dueDay}
                onChange={(event) => setPropertyForm((f) => ({ ...f, dueDay: event.target.value }))}
                style={inputStyle}
              />
            </label>
            <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8, flexWrap: "wrap", marginTop: 2 }}>
              <button type="submit" disabled={busyKey === "save-property"} style={buttonStyle}>
                {busyKey === "save-property"
                  ? "Saving..."
                  : propertyForm.id ? "Update Outlet" : "Save Outlet"}
              </button>
              {properties.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setPropertyForm(EMPTY_PROPERTY_FORM);
                    setSetupOpen(false);
                  }}
                  style={secondaryButtonStyle}
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          {properties.length > 0 && (
            <div style={{ marginTop: 14, borderTop: `1px solid ${C.line}`, paddingTop: 12, display: "grid", gap: 8 }}>
              <div style={{ color: C.gray, fontSize: 11, fontWeight: 700 }}>CONFIGURED OUTLETS ({properties.length})</div>
              {properties.map((property) => (
                <div
                  key={property.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                    flexWrap: "wrap",
                    padding: "9px 11px",
                    borderRadius: 9,
                    background: C.bg,
                    border: `1px solid ${C.line}`,
                    fontSize: 12,
                  }}
                >
                  <div style={{ color: C.ink }}>
                    <strong>{property.outletName}</strong> · {property.landlordName}
                    <div style={{ color: C.gray, marginTop: 2 }}>
                      Rent {formatRentCurrency(property.monthlyRent)}
                      {nonNegativeMoney(property.extraCharges) > 0
                        ? ` + Extra ${formatRentCurrency(property.extraCharges)}`
                        : ""}
                      {" · "}Due {normalizeDueDay(property.dueDay)}th
                      {property.phone ? ` · +91 ${property.phone}` : " · No phone"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditProperty(property)}
                    style={{ ...secondaryButtonStyle, padding: "6px 10px" }}
                  >
                    Edit Outlet
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* KPI Strip for Selected Month */}
      <div className="adm-kpi-grid" style={{ gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(4, minmax(0, 1fr))" }}>
        {[
          [`Total Rent · ${formatMonthYear(selectedMonth)}`, formatRentCurrency(monthSummary.totalDue), "is-blue"],
          ["Total Paid", formatRentCurrency(monthSummary.totalPaid), "is-green"],
          ["Balance Due", formatRentCurrency(monthSummary.balanceDue), monthSummary.balanceDue > 0 ? "is-red" : "is-green"],
          ["Outlets Paid", `${monthSummary.paidCount} / ${monthRows.length}`, "is-accent is-highlight"],
        ].map(([label, value, tone]) => (
          <div key={label} className={`adm-kpi-card ${tone}`}>
            <span className="adm-kpi-label">{label}</span>
            <strong className="adm-kpi-value">{value}</strong>
          </div>
        ))}
      </div>

      {/* Selected Month Outlet Cards */}
      <section style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <h4 style={{ margin: 0, color: C.ink, fontSize: 15 }}>
            {formatMonthYear(selectedMonth)} — Outlet Rent Status
          </h4>
          {loading && <span style={{ color: C.gray, fontSize: 12 }}>Loading rent records...</span>}
        </div>

        {!loading && monthRows.length === 0 ? (
          <div style={{ ...cardStyle, color: C.gray, fontSize: 13 }}>
            Abhi koi outlet/landlord add nahi hai. Upar form mein outlet add karke month-wise rent track karein.
          </div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fit, minmax(360px, 1fr))", gap: 12 }}>
            {monthRows.map((row) => {
              const badge = statusBadgeColors(row.status, C);
              return (
                <article key={row.id} style={{ ...cardStyle, display: "grid", gap: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                    <div>
                      <strong style={{ color: C.ink, fontSize: 15 }}>{row.outletName}</strong>
                      <div style={{ color: C.gray, fontSize: 12, marginTop: 2 }}>
                        Landlord: {row.landlordName || "—"} · Due {row.dueDay}th
                        {row.phone ? ` · +91 ${row.phone}` : ""}
                      </div>
                    </div>
                    <span
                      style={{
                        flexShrink: 0,
                        padding: "4px 10px",
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 800,
                        color: badge.color,
                        background: badge.bg,
                        border: `1px solid ${badge.border}`,
                      }}
                    >
                      {row.status}
                    </span>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 7, background: C.bg, borderRadius: 10, padding: 10, border: `1px solid ${C.line}` }}>
                    <div>
                      <div style={{ color: C.gray, fontSize: 10 }}>Rent</div>
                      <strong style={{ color: C.ink, fontSize: 13 }}>{formatRentCurrency(row.rentAmount)}</strong>
                    </div>
                    <div>
                      <div style={{ color: C.gray, fontSize: 10 }}>Extra / Elec.</div>
                      <strong style={{ color: C.ink, fontSize: 13 }}>{formatRentCurrency(row.extraCharges)}</strong>
                    </div>
                    <div>
                      <div style={{ color: C.gray, fontSize: 10 }}>Total Due</div>
                      <strong style={{ color: C.gold, fontSize: 13 }}>{formatRentCurrency(row.totalDue)}</strong>
                    </div>
                    <div>
                      <div style={{ color: C.gray, fontSize: 10 }}>Paid</div>
                      <strong style={{ color: C.green || "#4ADE80", fontSize: 13 }}>{formatRentCurrency(row.paidAmount)}</strong>
                    </div>
                    <div>
                      <div style={{ color: C.gray, fontSize: 10 }}>Balance Due</div>
                      <strong style={{ color: row.balanceDue > 0 ? "#FCA5A5" : (C.green || "#4ADE80"), fontSize: 13 }}>
                        {formatRentCurrency(row.balanceDue)}
                      </strong>
                    </div>
                    <div>
                      <div style={{ color: C.gray, fontSize: 10 }}>Mode / Date</div>
                      <strong style={{ color: C.ink, fontSize: 12 }}>
                        {row.hasSavedRecord && row.paymentMode ? row.paymentMode : "—"}
                      </strong>
                      {row.paymentDate && (
                        <div style={{ color: C.gray, fontSize: 10 }}>{row.paymentDate}</div>
                      )}
                    </div>
                  </div>

                  {row.note && (
                    <div style={{ color: C.gray, fontSize: 12, fontStyle: "italic" }}>
                      Note: {row.note}
                    </div>
                  )}
                  {row.updatedAt && (
                    <div style={{ color: C.gray, fontSize: 10 }}>
                      Last updated: {formatRentTimestamp(row.updatedAt)}
                    </div>
                  )}

                  <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginTop: 2 }}>
                    <button
                      type="button"
                      onClick={() => openEntryModal(row, "pay")}
                      style={buttonStyle}
                    >
                      {row.status === "Paid" ? "Update Payment" : "Mark Paid / Record Payment"}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEntryModal(row, "edit")}
                      style={secondaryButtonStyle}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintEntry(row)}
                      style={secondaryButtonStyle}
                    >
                      Print Receipt
                    </button>
                    <button
                      type="button"
                      onClick={() => launchWhatsApp(row)}
                      style={whatsappButtonStyle}
                    >
                      Send WhatsApp
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Rent History Table (All Saved Months) */}
      <section style={cardStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          <div>
            <h4 style={{ margin: 0, color: C.ink, fontSize: 15 }}>Rent History (All Months)</h4>
            <div style={{ color: C.gray, fontSize: 11, marginTop: 2 }}>
              Kisi bhi purane month ko Edit karke correct kar sakte hain (same document update hota hai, duplicate nahi banta).
            </div>
          </div>
          {properties.length > 0 && (
            <select
              aria-label="Filter rent history by outlet"
              value={historyFilterProperty}
              onChange={(event) => setHistoryFilterProperty(event.target.value)}
              style={{ ...inputStyle, width: 200 }}
            >
              <option value="all">All outlets</option>
              {properties.map((property) => (
                <option key={property.id} value={property.id}>{property.outletName}</option>
              ))}
            </select>
          )}
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 880, color: C.ink, fontSize: 12 }}>
            <thead>
              <tr style={{ background: C.cardAlt, textAlign: "left", color: C.gray }}>
                {["Month", "Outlet", "Landlord", "Rent + Extra", "Paid", "Balance", "Mode / Date", "Status", "Updated", "Actions"].map((head) => (
                  <th key={head} style={{ padding: 9, borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap" }}>{head}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredHistory.map((row) => {
                const badge = statusBadgeColors(row.status, C);
                return (
                  <tr key={row.id}>
                    <td style={{ padding: 9, borderBottom: `1px solid ${C.line}`, fontWeight: 700, whiteSpace: "nowrap" }}>
                      {formatMonthYear(row.month)}
                    </td>
                    <td style={{ padding: 9, borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap" }}>
                      {row.outletName}
                    </td>
                    <td style={{ padding: 9, borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap" }}>
                      {row.landlordName || "—"}
                    </td>
                    <td style={{ padding: 9, borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap" }}>
                      {formatRentCurrency(row.totalDue)}
                      {row.extraCharges > 0 && (
                        <div style={{ color: C.gray, fontSize: 10 }}>
                          ({formatRentCurrency(row.rentAmount)} + {formatRentCurrency(row.extraCharges)})
                        </div>
                      )}
                    </td>
                    <td style={{ padding: 9, borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap", color: C.green || "#4ADE80", fontWeight: 700 }}>
                      {formatRentCurrency(row.paidAmount)}
                    </td>
                    <td style={{ padding: 9, borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap", color: row.balanceDue > 0 ? "#FCA5A5" : (C.green || "#4ADE80") }}>
                      {formatRentCurrency(row.balanceDue)}
                    </td>
                    <td style={{ padding: 9, borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap" }}>
                      {row.hasSavedRecord && row.paymentMode ? row.paymentMode : "—"}
                      {row.paymentDate && <div style={{ color: C.gray, fontSize: 10 }}>{row.paymentDate}</div>}
                    </td>
                    <td style={{ padding: 9, borderBottom: `1px solid ${C.line}` }}>
                      <span
                        style={{
                          padding: "3px 8px",
                          borderRadius: 999,
                          fontSize: 10,
                          fontWeight: 800,
                          color: badge.color,
                          background: badge.bg,
                          border: `1px solid ${badge.border}`,
                        }}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td style={{ padding: 9, borderBottom: `1px solid ${C.line}`, color: C.gray, fontSize: 10, whiteSpace: "nowrap" }}>
                      {formatRentTimestamp(row.updatedAt) || "—"}
                    </td>
                    <td style={{ padding: 9, borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap" }}>
                      <div style={{ display: "flex", gap: 5 }}>
                        <button
                          type="button"
                          onClick={() => openEntryModal(row, "edit")}
                          style={{ ...secondaryButtonStyle, padding: "5px 9px", fontSize: 11 }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setPrintEntry(row)}
                          style={{ ...secondaryButtonStyle, padding: "5px 9px", fontSize: 11 }}
                        >
                          Print
                        </button>
                        <button
                          type="button"
                          onClick={() => launchWhatsApp(row)}
                          style={{ ...whatsappButtonStyle, padding: "5px 9px", fontSize: 11 }}
                        >
                          WhatsApp
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredHistory.length === 0 && (
                <tr>
                  <td colSpan={10} style={{ padding: 16, textAlign: "center", color: C.gray }}>
                    Abhi tak koi saved rent history record nahi hai.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Record Payment / Edit Past Month Modal */}
      {entryModal && (() => {
        const { entry, form, mode } = entryModal;
        const preview = calculateRentTotals({
          rentAmount: form.rentAmount,
          extraCharges: form.extraCharges,
          paidAmount: form.paidAmount,
          status: form.status,
        });
        const saving = busyKey === `save-entry-${entry.id}`;
        return (
          <div
            role="presentation"
            onClick={() => setEntryModal(null)}
            style={{ position: "fixed", inset: 0, zIndex: 1500, background: "rgba(0,0,0,0.75)", display: "grid", placeItems: "center", padding: 14 }}
          >
            <form
              role="dialog"
              aria-modal="true"
              aria-labelledby="rent-entry-modal-title"
              onSubmit={handleSaveEntry}
              onClick={(event) => event.stopPropagation()}
              style={{ ...cardStyle, width: "min(500px, 100%)", maxHeight: "92vh", overflowY: "auto", display: "grid", gap: 11, boxSizing: "border-box" }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                <div>
                  <h3 id="rent-entry-modal-title" style={{ margin: 0, color: C.ink, fontSize: 17 }}>
                    {mode === "edit" ? "Edit / Correct Rent Record" : "Record Rent Payment"}
                  </h3>
                  <div style={{ color: C.gray, fontSize: 12, marginTop: 3 }}>
                    {entry.outletName} · {formatMonthYear(entry.month)}
                    {entry.landlordName ? ` · ${entry.landlordName}` : ""}
                  </div>
                </div>
                <button type="button" onClick={() => setEntryModal(null)} style={{ ...secondaryButtonStyle, padding: "6px 10px" }}>
                  Close
                </button>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label style={labelStyle}>
                  Rent Amount (₹)
                  <input
                    required
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.rentAmount}
                    onChange={(event) => handleEntryFormChange("rentAmount", event.target.value)}
                    style={inputStyle}
                  />
                </label>
                <label style={labelStyle}>
                  Electricity / Extra (₹)
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.extraCharges}
                    onChange={(event) => handleEntryFormChange("extraCharges", event.target.value)}
                    style={inputStyle}
                  />
                </label>
                <label style={labelStyle}>
                  Paid Amount (₹)
                  <input
                    required
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.paidAmount}
                    onChange={(event) => handleEntryFormChange("paidAmount", event.target.value)}
                    style={inputStyle}
                  />
                </label>
                <label style={labelStyle}>
                  Status
                  <select
                    value={form.status}
                    onChange={(event) => handleEntryFormChange("status", event.target.value)}
                    style={inputStyle}
                  >
                    {RENT_STATUSES.map((status) => (
                      <option key={status} value={status}>{status}</option>
                    ))}
                  </select>
                </label>
                <label style={labelStyle}>
                  Payment Date
                  <input
                    type="date"
                    value={form.paymentDate}
                    onChange={(event) => handleEntryFormChange("paymentDate", event.target.value)}
                    style={inputStyle}
                  />
                </label>
                <label style={labelStyle}>
                  Payment Mode
                  <select
                    value={form.paymentMode}
                    onChange={(event) => handleEntryFormChange("paymentMode", event.target.value)}
                    style={inputStyle}
                  >
                    {RENT_PAYMENT_MODES.map((paymentMode) => (
                      <option key={paymentMode} value={paymentMode}>{paymentMode}</option>
                    ))}
                  </select>
                </label>
              </div>

              <label style={labelStyle}>
                Landlord Phone (optional, 10 digits)
                <input
                  inputMode="tel"
                  maxLength={15}
                  placeholder="9876543210"
                  value={form.phone}
                  onChange={(event) => handleEntryFormChange("phone", event.target.value)}
                  style={inputStyle}
                />
              </label>

              <label style={labelStyle}>
                Note (e.g. adjustment or advance deduction)
                <textarea
                  rows={2}
                  maxLength={500}
                  value={form.note}
                  onChange={(event) => handleEntryFormChange("note", event.target.value)}
                  style={{ ...inputStyle, resize: "vertical" }}
                />
              </label>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", background: C.bg, borderRadius: 9, padding: "9px 11px", border: `1px solid ${C.line}`, fontSize: 12 }}>
                <span style={{ color: C.gray }}>Total: <strong style={{ color: C.ink }}>{formatRentCurrency(preview.totalDue)}</strong></span>
                <span style={{ color: C.gray }}>Paid: <strong style={{ color: C.green || "#4ADE80" }}>{formatRentCurrency(preview.paidAmount)}</strong></span>
                <span style={{ color: C.gray }}>Balance: <strong style={{ color: preview.balanceDue > 0 ? "#FCA5A5" : (C.green || "#4ADE80") }}>{formatRentCurrency(preview.balanceDue)}</strong></span>
              </div>

              {actionError && (
                <div role="alert" style={{ padding: 9, borderRadius: 8, background: "#451A1A", color: "#FCA5A5", fontSize: 12 }}>
                  {actionError}
                </div>
              )}

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="submit" disabled={saving} style={buttonStyle}>
                  {saving ? "Saving..." : mode === "edit" ? "Save Corrections" : "Save Payment"}
                </button>
                <button
                  type="button"
                  onClick={() => handleEntryFormChange("paidAmount", String(preview.totalDue))}
                  style={secondaryButtonStyle}
                >
                  Fill Full Amount
                </button>
                <button type="button" onClick={() => setEntryModal(null)} style={secondaryButtonStyle}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* WhatsApp Phone Prompt Modal */}
      {waPrompt && (
        <div
          role="presentation"
          onClick={() => setWaPrompt(null)}
          style={{ position: "fixed", inset: 0, zIndex: 1600, background: "rgba(0,0,0,0.78)", display: "grid", placeItems: "center", padding: 14 }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="rent-wa-prompt-title"
            onSubmit={handleConfirmWaPrompt}
            onClick={(event) => event.stopPropagation()}
            style={{ ...cardStyle, width: "min(400px, 100%)", display: "grid", gap: 11, boxSizing: "border-box" }}
          >
            <h3 id="rent-wa-prompt-title" style={{ margin: 0, color: C.ink, fontSize: 16 }}>
              Enter Landlord WhatsApp Number
            </h3>
            <div style={{ color: C.gray, fontSize: 12 }}>
              {waPrompt.entry.outletName} · {formatMonthYear(waPrompt.entry.month)} ke liye 10-digit Indian mobile number enter karein.
            </div>
            <label style={labelStyle}>
              10-digit Mobile Number (+91 auto-added)
              <input
                required
                autoFocus
                inputMode="tel"
                maxLength={15}
                placeholder="9876543210"
                value={waPrompt.phone}
                onChange={(event) => setWaPrompt((current) => (current ? { ...current, phone: event.target.value, error: "" } : null))}
                style={inputStyle}
              />
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, color: C.ink, fontSize: 12 }}>
              <input
                type="checkbox"
                checked={waPrompt.saveToOutlet}
                onChange={(event) => setWaPrompt((current) => (current ? { ...current, saveToOutlet: event.target.checked } : null))}
              />
              Save this number to outlet profile
            </label>
            {waPrompt.error && (
              <div role="alert" style={{ color: "#FCA5A5", fontSize: 12 }}>{waPrompt.error}</div>
            )}
            <div style={{ display: "flex", gap: 8 }}>
              <button type="submit" style={whatsappButtonStyle}>Open WhatsApp</button>
              <button type="button" onClick={() => setWaPrompt(null)} style={secondaryButtonStyle}>Cancel</button>
            </div>
          </form>
        </div>
      )}

      {/* Printable Rent Receipt Modal (Portal to body for clean @media print) */}
      {printEntry && typeof document !== "undefined" && createPortal(
        <div
          className="ep-rent-print-backdrop"
          role="presentation"
          onClick={() => setPrintEntry(null)}
        >
          <section
            className="ep-rent-print-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rent-receipt-print-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header style={{ textAlign: "center", borderBottom: "2px solid #111827", paddingBottom: 10 }}>
              <h2 id="rent-receipt-print-title" style={{ margin: 0, fontSize: 20, letterSpacing: "0.01em", color: "#111827" }}>
                Eat &amp; Park Restaurant
              </h2>
              <div style={{ fontSize: 12, color: "#4b5563", marginTop: 3, fontWeight: 600 }}>
                RENT PAYMENT RECEIPT
              </div>
              <div style={{ fontSize: 11, color: "#6b7280", marginTop: 2 }}>
                {formatMonthYear(printEntry.month)}
              </div>
            </header>

            <table className="ep-rent-receipt-table">
              <tbody>
                <tr>
                  <th>Outlet</th>
                  <td>{printEntry.outletName}</td>
                </tr>
                <tr>
                  <th>Month-Year</th>
                  <td>{formatMonthYear(printEntry.month)}</td>
                </tr>
                <tr>
                  <th>Landlord</th>
                  <td>{printEntry.landlordName || "—"}</td>
                </tr>
                {printEntry.phone && (
                  <tr>
                    <th>Phone</th>
                    <td>+91 {printEntry.phone}</td>
                  </tr>
                )}
                <tr>
                  <th>Monthly Rent</th>
                  <td>{formatRentCurrency(printEntry.rentAmount)}</td>
                </tr>
                <tr>
                  <th>Extra / Electricity</th>
                  <td>{formatRentCurrency(printEntry.extraCharges)}</td>
                </tr>
                <tr className="ep-rent-receipt-total">
                  <th>Total Amount</th>
                  <td>{formatRentCurrency(printEntry.totalDue)}</td>
                </tr>
                <tr>
                  <th>Total Paid</th>
                  <td>{formatRentCurrency(printEntry.paidAmount)}</td>
                </tr>
                <tr>
                  <th>Balance Due</th>
                  <td>{formatRentCurrency(printEntry.balanceDue)}</td>
                </tr>
                <tr>
                  <th>Payment Mode</th>
                  <td>{printEntry.hasSavedRecord && printEntry.paymentMode ? printEntry.paymentMode : "—"}</td>
                </tr>
                <tr>
                  <th>Payment Date</th>
                  <td>{printEntry.paymentDate || "—"}</td>
                </tr>
                <tr>
                  <th>Status</th>
                  <td style={{ textTransform: "uppercase" }}>{printEntry.status}</td>
                </tr>
                {printEntry.note && (
                  <tr>
                    <th>Note</th>
                    <td style={{ maxWidth: 220, overflowWrap: "anywhere", fontWeight: 500 }}>{printEntry.note}</td>
                  </tr>
                )}
              </tbody>
            </table>

            {printEntry.updatedAt && (
              <div style={{ marginTop: 10, fontSize: 10, color: "#6b7280", textAlign: "center" }}>
                Updated: {formatRentTimestamp(printEntry.updatedAt)}
              </div>
            )}

            <div className="ep-rent-no-print" style={{ display: "flex", gap: 8, marginTop: 16 }}>
              <button
                type="button"
                onClick={() => window.print()}
                style={{
                  flex: 1,
                  border: 0,
                  borderRadius: 8,
                  padding: "10px 12px",
                  background: "#111827",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                Print / Save PDF
              </button>
              <button
                type="button"
                onClick={() => launchWhatsApp(printEntry)}
                style={{
                  flex: 1,
                  border: 0,
                  borderRadius: 8,
                  padding: "10px 12px",
                  background: "#15803d",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                WhatsApp
              </button>
              <button
                type="button"
                onClick={() => setPrintEntry(null)}
                style={{
                  border: "1px solid #d1d5db",
                  borderRadius: 8,
                  padding: "10px 12px",
                  background: "#f3f4f6",
                  color: "#111827",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </section>
  );
}

export default function RentManagement(props) {
  return (
    <RentErrorBoundary>
      <RentManagementInner {...props} />
    </RentErrorBoundary>
  );
}
