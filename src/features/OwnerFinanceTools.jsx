import React, { Component, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addDoc, collection, doc, getDoc, getDocs, onSnapshot } from "firebase/firestore";
import { auth, db } from "../firebase";

const OWNER_DARK = "#110C09";
const OWNER_SURFACE = "#1C1613";
const OWNER_ORANGE = "#F97316";
const OWNER_TEXT = "#F5E7DC";
const OWNER_MUTED = "#B7A394";
const COSTS_STORAGE_KEY = "eatpark_owner_cost_prices";
const FIXED_COST_STORAGE_KEY = "eatpark_owner_monthly_fixed_cost";
const PAYROLL_STORAGE_KEY = "eatpark_owner_daily_payroll";
const DISCOUNT_THRESHOLD_KEY = "eatpark_owner_discount_threshold";
const CASH_COUNT_STORAGE_KEY = "eatpark_owner_day_close_cash";

const cardStyle = {
  background: OWNER_SURFACE,
  border: "1px solid #493326",
  borderRadius: 12,
  padding: 14,
  color: OWNER_TEXT,
};

const fieldStyle = {
  width: "100%",
  boxSizing: "border-box",
  border: "1px solid #674632",
  borderRadius: 8,
  padding: "9px 10px",
  background: OWNER_DARK,
  color: "#fff",
};

const actionStyle = {
  border: `1px solid ${OWNER_ORANGE}`,
  borderRadius: 9,
  background: OWNER_DARK,
  color: "#FDBA74",
  padding: "9px 12px",
  fontWeight: 800,
  cursor: "pointer",
};

class FeatureErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error(`${this.props.label || "Owner tool"} failed:`, error);
  }

  render() {
    if (this.state.failed) {
      return <div role="alert" style={{ ...cardStyle, color: "#FCA5A5" }}>{this.props.label || "This owner tool"} is unavailable. The POS remains available.</div>;
    }
    return this.props.children;
  }
}

function readStoredJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (error) {
    console.warn(`Could not read ${key}:`, error);
    return fallback;
  }
}

function toLocalDateKey(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  let date;
  try {
    date = value && typeof value.toDate === "function" ? value.toDate() : new Date(value);
  } catch {
    return "";
  }
  if (!date || Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function todayKey() {
  return toLocalDateKey(new Date());
}

function offsetDayKey(day, offset) {
  const [year, month, date] = day.split("-").map(Number);
  const localDate = new Date(year, month - 1, date + offset);
  return toLocalDateKey(localDate);
}

function readCashCount(day) {
  try {
    const saved = window.localStorage.getItem(`${CASH_COUNT_STORAGE_KEY}_${day}`);
    return saved == null ? "" : saved;
  } catch (error) {
    console.warn("Could not read saved physical cash count:", error);
    return "";
  }
}

function amountOf(record = {}) {
  const value = record.amount ?? record.amountPaid ?? record.paidAmount ?? record.cashAmount ?? record.paymentAmount ?? record.advanceAmount ?? record.value;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
}

function dateOf(record = {}, fallback = "") {
  return record.timestamp ?? record.createdAt ?? record.paidAt ?? record.date ?? record.at ?? fallback;
}

function methodOf(record = {}) {
  return String(record.paymentMethod ?? record.paymentMode ?? record.method ?? record.mode ?? record.paymentType ?? record.payment ?? "").toLowerCase();
}

function isCash(record = {}) {
  return record.cash === true || record.isCash === true || /cash/.test(methodOf(record));
}

function rowsFromSnapshot(snapshot) {
  return snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
}

function historyEntries(record, keys) {
  for (const key of keys) {
    if (Array.isArray(record?.[key]) && record[key].length) return record[key];
  }
  return [];
}

function cashAmountForToday(entries, day = todayKey(), fallbackDate = "") {
  return (entries || []).reduce((total, entry) => {
    const entryDate = dateOf(entry, entry._fallbackDate || fallbackDate);
    return toLocalDateKey(entryDate) === day && isCash(entry) ? total + amountOf(entry) : total;
  }, 0);
}

function salesByPaymentMode(orders, day = todayKey()) {
  const totals = { cash: 0, upi: 0, card: 0, other: 0, all: 0 };
  for (const order of orders || []) {
    if (order.status === "cancelled" || order.paid === false && Number(order.amountPaid || order.advanceReceived || 0) <= 0) continue;
    const paymentDate = dateOf(order);
    if (toLocalDateKey(paymentDate) !== day) continue;
    const paymentRows = historyEntries(order, ["payments", "paymentHistory", "transactions"]);
    const transactions = paymentRows.length ? paymentRows : [{
      ...order,
      amount: order.amountPaid ?? order.advanceReceived ?? (order.paid ? order.finalTotal ?? order.total : 0),
      paymentMethod: order.paymentMethod ?? order.paymentMode ?? order.payment,
      date: paymentDate,
    }];
    for (const transaction of transactions) {
      if (toLocalDateKey(dateOf(transaction, paymentDate)) !== day) continue;
      const amount = amountOf(transaction);
      if (amount <= 0) continue;
      const method = methodOf(transaction);
      const mode = /cash/.test(method) ? "cash"
        : /upi|phonepe|gpay|google.?pay|paytm/.test(method) ? "upi"
          : /card|debit|credit/.test(method) ? "card" : "other";
      totals[mode] += amount;
      totals.all += amount;
    }
  }
  return totals;
}

function downloadText(filename, mimeType, text) {
  let objectUrl;
  try {
    const blob = new Blob([text], { type: mimeType });
    objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    if (objectUrl) {
      try { URL.revokeObjectURL(objectUrl); } catch (error) { console.warn("Download URL cleanup failed:", error); }
    }
  }
}

function formatRupees(value) {
  const amount = Number(value);
  return `₹${(Number.isFinite(amount) ? amount : 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function auditActor(entry, staffRows) {
  const actorIds = ["uid", "userId", "staffId", "by", "actorUid", "createdBy"]
    .map((key) => entry[key])
    .filter((value) => typeof value === "string" && value.trim());
  const matchedStaff = staffRows.find((member) => {
    const memberIds = [member.id, member.uid, member.userId, member.staffId, member.authUid]
      .filter((value) => typeof value === "string")
      .map(String);
    return actorIds.some((actorId) => memberIds.includes(actorId));
  });
  if (matchedStaff) {
    const name = matchedStaff.name || matchedStaff.displayName || matchedStaff.fullName || matchedStaff.email || "Staff";
    return `${name}${matchedStaff.role ? ` · ${matchedStaff.role}` : ""}`;
  }

  const savedName = String(entry.staffName || entry.actorName || "").trim();
  if (savedName && !actorIds.includes(savedName)) {
    const role = entry.role || entry.staffRole;
    return `${savedName}${role ? ` · ${role}` : ""}`;
  }
  const email = String(entry.email || entry.actorEmail || "").trim();
  if (email) return email;
  const actorId = actorIds[0] || "";
  return actorId ? `${actorId.slice(0, 8)}${actorId.length > 8 ? "…" : ""}` : "Unknown staff";
}

function auditFieldText(value) {
  if (value == null || value === "") return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return "";
  if (typeof value === "object") {
    const total = value.total ?? value.finalTotal ?? value.amount ?? value.value;
    return total == null ? "" : formatRupees(total);
  }
  return "";
}

function auditItemSummary(items) {
  if (!Array.isArray(items) || !items.length) return "";
  const labels = items.map((item) => {
    if (typeof item === "string") return item;
    const name = item?.name || item?.itemName || item?.item || item?.title || "Item";
    const quantity = item?.qty ?? item?.quantity ?? item?.count;
    return quantity == null ? String(name) : `${name} × ${quantity}`;
  }).filter(Boolean);
  return labels.length ? `Items: ${labels.join(", ")}` : "";
}

function auditSummary(entry) {
  const parts = [];
  ["details", "message", "reason", "note"].forEach((key) => {
    const text = auditFieldText(entry[key]);
    if (text && !parts.includes(text)) parts.push(text);
  });
  const table = auditFieldText(entry.table ?? entry.tableNumber);
  if (table) parts.push(`Table ${table}`);
  const discount = auditFieldText(entry.discount ?? entry.discountPct ?? entry.discountPercent);
  if (discount) parts.push(`Discount ${discount}${String(discount).includes("%") ? "" : "%"}`);
  const items = auditItemSummary(entry.removedItems) || auditItemSummary(entry.items);
  if (items) parts.push(items);
  const before = auditFieldText(entry.before ?? entry.beforeTotal ?? entry.oldTotal);
  const after = auditFieldText(entry.after ?? entry.afterTotal ?? entry.newTotal);
  if (before) parts.push(`Before: ${before}`);
  if (after) parts.push(`After: ${after}`);
  const amount = auditFieldText(entry.amount);
  if (amount) parts.push(`Amount: ${amount}`);
  return parts.length ? parts.join(" · ") : "Existing audit record";
}

function AuditObserver({ threshold, onError }) {
  const thresholdRef = useRef(threshold);
  useEffect(() => { thresholdRef.current = threshold; }, [threshold]);

  useEffect(() => {
    let unsubscribe;
    const previousOrders = new Map();
    let initialized = false;
    const append = async (record) => {
      try {
        let staffName = "Staff";
        try { staffName = auth.currentUser?.displayName || auth.currentUser?.email || staffName; }
        catch (error) { console.warn("Could not read audit actor:", error); }
        await addDoc(collection(db, "auditLogs"), {
          ...record,
          staffName,
          timestamp: Date.now(),
          locked: true,
        });
      } catch (error) {
        console.error("Could not append audit event:", error);
        onError(`Audit event could not be saved: ${error.message || "permission or network error"}`);
      }
    };
    const sumItems = (items) => (items || []).reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.qty) || 0), 0);
    const removedAmount = (oldItems, newItems) => {
      const remaining = new Map();
      (newItems || []).forEach((item) => {
        const key = `${item.itemId || item.name}|${Number(item.price) || 0}`;
        remaining.set(key, (remaining.get(key) || 0) + (Number(item.qty) || 0));
      });
      return (oldItems || []).reduce((sum, item) => {
        const key = `${item.itemId || item.name}|${Number(item.price) || 0}`;
        const priorQty = Number(item.qty) || 0;
        const leftQty = remaining.get(key) || 0;
        const removedQty = Math.max(0, priorQty - leftQty);
        remaining.set(key, Math.max(0, leftQty - priorQty));
        return sum + removedQty * (Number(item.price) || 0);
      }, 0);
    };
    try {
      unsubscribe = onSnapshot(collection(db, "orders"), (snapshot) => {
        const nextOrders = new Map(snapshot.docs.map((entry) => [entry.id, entry.data()]));
        if (!initialized) {
          nextOrders.forEach((value, key) => previousOrders.set(key, value));
          initialized = true;
          return;
        }
        snapshot.docChanges().forEach((change) => {
          const current = change.doc.data();
          const old = previousOrders.get(change.doc.id);
          if (!old) return;
          const amount = Number(current.finalTotal ?? current.total) || sumItems(current.items);
          const hadKot = (old.kots || []).length > 0 || (old.items || []).some((item) => Number(item.kotNumber) > 0);
          if (change.type === "removed") {
            if (hadKot) append({
              action: "order_removed_after_kot",
              amount: Number(old.finalTotal ?? old.total) || sumItems(old.items),
              reason: "Order record removed after a kitchen ticket was created.",
              orderId: change.doc.id,
              highRisk: true,
            });
            return;
          }
          if (old.status !== "cancelled" && current.status === "cancelled") {
            append({ action: "order_cancelled", amount, reason: "Order cancelled after creation.", orderId: change.doc.id, highRisk: true });
          } else {
            const voidAmount = hadKot ? removedAmount(old.items, current.items) : 0;
            if (voidAmount > 0) {
              append({ action: "item_void_after_kot", amount: voidAmount, reason: "Item quantity removed after a kitchen ticket was created.", orderId: change.doc.id, highRisk: true });
            } else if (old.billEditedAt !== current.billEditedAt || Number(old.finalTotal || 0) !== Number(current.finalTotal || 0)) {
              append({ action: "bill_edited", amount, reason: "Bill totals or saved bill details changed.", orderId: change.doc.id, highRisk: false });
            }
          }
          const oldDiscount = Math.max(Number(old.discount) || 0, Number(old.billDiscountPct) || 0);
          const newDiscount = Math.max(Number(current.discount) || 0, Number(current.billDiscountPct) || 0);
          if (newDiscount > thresholdRef.current && newDiscount > oldDiscount) {
            append({ action: "high_discount", amount, reason: `Discount increased to ${newDiscount}% (threshold ${thresholdRef.current}%).`, orderId: change.doc.id, highRisk: true });
          }
        });
        previousOrders.clear();
        nextOrders.forEach((value, key) => previousOrders.set(key, value));
      }, (error) => {
        console.error("Order audit listener failed:", error);
        onError(`Order audit monitoring unavailable: ${error.message || "permission or network error"}`);
      });
    } catch (error) {
      console.error("Could not start order audit listener:", error);
      onError(`Order audit monitoring unavailable: ${error.message || "browser or Firestore error"}`);
    }
    return () => {
      try { if (unsubscribe) unsubscribe(); }
      catch (error) { console.warn("Could not stop order audit listener:", error); }
    };
  }, [onError]);

  return null;
}

function DayClosePanel({ dailyOrders, orderLoadError }) {
  const [ancillary, setAncillary] = useState({ vendors: [], attendance: [], expenses: [] });
  const [sourceWarnings, setSourceWarnings] = useState([]);
  const [day, setDay] = useState(todayKey);
  const [actualCash, setActualCash] = useState(() => readCashCount(todayKey()));
  const [loadError, setLoadError] = useState("");
  const [cashSaveError, setCashSaveError] = useState("");

  const selectDay = (nextDay) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDay)) return;
    setDay(nextDay);
    setActualCash(readCashCount(nextDay));
    setCashSaveError("");
  };

  const updateActualCash = (value) => {
    setActualCash(value);
    try {
      if (value === "") window.localStorage.removeItem(`${CASH_COUNT_STORAGE_KEY}_${day}`);
      else window.localStorage.setItem(`${CASH_COUNT_STORAGE_KEY}_${day}`, value);
      setCashSaveError("");
    } catch (error) {
      console.error("Could not save physical cash count:", error);
      setCashSaveError("Cash count could not be saved on this device.");
    }
  };

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const names = ["vendors", "attendance", "expenses"];
      const results = await Promise.allSettled(names.map((name) => getDocs(collection(db, name))));
      if (cancelled) return;
      const next = { vendors: [], attendance: [], expenses: [] };
      const warnings = [];
      results.forEach((result, index) => {
        const name = names[index];
        if (result.status === "fulfilled") next[name] = rowsFromSnapshot(result.value);
        else {
          warnings.push(`${name}: ${result.reason?.message || "unavailable"}`);
          console.error(`Could not load ${name} for day close:`, result.reason);
        }
      });
      setAncillary(next);
      setSourceWarnings(warnings);
      if (warnings.length) setLoadError("Some cash outflow sources are unavailable; verify the totals before closing.");
    };
    try { load().catch((error) => { console.error("Day-close data load failed:", error); if (!cancelled) setLoadError(error.message || "Could not load day-close data."); }); }
    catch (error) { console.error("Day-close data load failed:", error); setLoadError(error.message || "Could not load day-close data."); }
    return () => { cancelled = true; };
  }, []);

  const figures = useMemo(() => {
    const sales = salesByPaymentMode(dailyOrders, day);
    const vendorEntries = ancillary.vendors.flatMap((vendor) => {
      const entries = historyEntries(vendor, ["recordedPayments", "payments", "paymentHistory"]);
      return entries.map((entry) => ({ ...entry, _fallbackDate: vendor.date || vendor.updatedAt }));
    });
    const expenses = ancillary.expenses;
    const vendorExpenseEntries = expenses.filter((entry) => /vendor/.test(`${entry.type || ""} ${entry.category || ""} ${entry.description || ""}`));
    const vendorCash = vendorEntries.length
      ? cashAmountForToday(vendorEntries, day)
      : cashAmountForToday(vendorExpenseEntries, day);
    const attendanceEntries = ancillary.attendance.flatMap((record) => {
      const entries = historyEntries(record, ["advances", "advanceHistory", "advancePayments"]);
      return entries.map((entry) => ({ ...entry, _fallbackDate: record.date || record.day }));
    });
    const advanceExpenseEntries = expenses.filter((entry) => /staff.?advance|employee.?advance/.test(`${entry.type || ""} ${entry.category || ""} ${entry.description || ""}`));
    const staffAdvances = advanceExpenseEntries.length
      ? cashAmountForToday(advanceExpenseEntries, day)
      : cashAmountForToday(attendanceEntries, day);
    const payrollExpenses = expenses.filter((entry) => /payroll|salary|wages/.test(`${entry.type || ""} ${entry.category || ""} ${entry.description || ""}`));
    const dailyPayroll = payrollExpenses.reduce((sum, entry) =>
      toLocalDateKey(dateOf(entry, entry.id)) === day ? sum + amountOf(entry) : sum, 0
    );
    return { sales, vendorCash, staffAdvances, dailyPayroll };
  }, [ancillary, dailyOrders, day]);

  const expectedCash = figures.sales.cash - figures.vendorCash - figures.staffAdvances;
  const counted = actualCash === "" ? null : Number(actualCash);
  const variance = counted == null || !Number.isFinite(counted) ? null : counted - expectedCash;

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={cardStyle}>
        <div style={{ display: "flex", alignItems: "end", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          <label style={{ display: "grid", gap: 4, color: OWNER_TEXT, fontSize: 11, fontWeight: 800 }}>
            Closing date
            <input aria-label="Day close date" type="date" value={day} onChange={(event) => selectDay(event.target.value)} style={{ ...fieldStyle, width: 180 }} />
          </label>
          <button type="button" aria-pressed={day === todayKey()} onClick={() => selectDay(todayKey())} style={{ ...actionStyle, background: day === todayKey() ? OWNER_ORANGE : OWNER_DARK, color: day === todayKey() ? OWNER_DARK : "#FDBA74" }}>Today</button>
          <button type="button" aria-pressed={day === offsetDayKey(todayKey(), -1)} onClick={() => selectDay(offsetDayKey(todayKey(), -1))} style={{ ...actionStyle, background: day === offsetDayKey(todayKey(), -1) ? OWNER_ORANGE : OWNER_DARK, color: day === offsetDayKey(todayKey(), -1) ? OWNER_DARK : "#FDBA74" }}>Yesterday</button>
        </div>
        <div style={{ color: "#FDBA74", fontWeight: 900, fontSize: 18 }}>Day Close · {day}</div>
        <div style={{ color: OWNER_MUTED, fontSize: 12, marginTop: 4 }}>Expected cash = cash sales − cash vendor payments − cash staff advances.</div>
        {(orderLoadError || loadError) && <div role="alert" style={{ color: "#FCA5A5", fontSize: 12, marginTop: 8 }}>{orderLoadError || loadError}</div>}
        {sourceWarnings.length > 0 && <div style={{ color: "#FDBA74", fontSize: 11, marginTop: 6 }}>{sourceWarnings.join(" · ")}</div>}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8, marginTop: 14 }}>
          {[
            ["Cash sales", figures.sales.cash],
            ["Cash vendor payments", figures.vendorCash],
            ["Cash staff advances", figures.staffAdvances],
            ["Expected cash drawer", expectedCash],
            ["UPI sales", figures.sales.upi],
            ["Card sales", figures.sales.card],
          ].map(([label, amount]) => (
            <div key={label} style={{ ...cardStyle, padding: 11, background: OWNER_DARK }}>
              <div style={{ color: OWNER_MUTED, fontSize: 11, fontWeight: 700 }}>{label}</div>
              <div style={{ color: label === "Expected cash drawer" ? "#FDBA74" : "#fff", fontSize: 18, fontWeight: 900, marginTop: 4 }}>{formatRupees(amount)}</div>
            </div>
          ))}
        </div>
        <label style={{ display: "block", maxWidth: 320, marginTop: 14, color: OWNER_TEXT, fontSize: 12, fontWeight: 800 }}>
          Actual physical cash counted (₹)
          <input type="number" min="0" step="0.01" value={actualCash} onChange={(event) => updateActualCash(event.target.value)} style={{ ...fieldStyle, marginTop: 5 }} />
        </label>
        {cashSaveError && <div role="alert" style={{ color: "#FCA5A5", fontSize: 11, marginTop: 6 }}>{cashSaveError}</div>}
        {variance != null && (
          <div role="status" style={{ marginTop: 10, padding: 10, borderRadius: 8, background: variance >= 0 ? "#12351F" : "#471C18", color: variance >= 0 ? "#86EFAC" : "#FCA5A5", fontWeight: 900 }}>
            {variance >= 0 ? "Surplus" : "Shortage"}: {formatRupees(Math.abs(variance))}
          </div>
        )}
      </div>
      <div style={{ color: OWNER_MUTED, fontSize: 11 }}>Daily payroll expense found: {formatRupees(figures.dailyPayroll)}. Vendor due and payroll calculations are read-only and unchanged.</div>
    </div>
  );
}

function AuditTrailPanel({ threshold, onThresholdChange, auditRows, auditError, staffRows, staffLoadError }) {
  const [thresholdError, setThresholdError] = useState("");
  const saveThreshold = (value) => {
    const next = Math.max(0, Math.min(100, Number(value) || 0));
    onThresholdChange(next);
    try {
      window.localStorage.setItem(DISCOUNT_THRESHOLD_KEY, String(next));
      setThresholdError("");
    } catch (error) {
      console.error("Could not persist discount threshold:", error);
      setThresholdError("Threshold could not be saved on this device.");
    }
  };
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={cardStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div>
            <div style={{ color: "#FDBA74", fontWeight: 900, fontSize: 18 }}>Anti-Fraud Audit Trail</div>
            <div style={{ color: OWNER_MUTED, fontSize: 11, marginTop: 4 }}>Append-only view; records are never edited or deleted by this tool.</div>
          </div>
          <label style={{ width: 180, color: OWNER_TEXT, fontSize: 11, fontWeight: 800 }}>
            High-discount threshold (%)
            <input type="number" min="0" max="100" step="1" value={threshold} onChange={(event) => saveThreshold(event.target.value)} style={{ ...fieldStyle, marginTop: 4 }} />
          </label>
        </div>
        {(auditError || staffLoadError || thresholdError) && <div role="alert" style={{ color: "#FCA5A5", fontSize: 12, marginTop: 8 }}>{auditError || staffLoadError || thresholdError}</div>}
      </div>
      <div style={{ display: "grid", gap: 8 }}>
        {auditRows.length === 0 && <div style={cardStyle}>No audit events are available yet.</div>}
        {auditRows.map((entry) => {
          const highRisk = entry.highRisk || /void|cancel|discount|removed/i.test(entry.action || "");
          const when = entry.timestamp ?? entry.at;
          return (
            <div key={entry.id} style={{ ...cardStyle, borderColor: highRisk ? "#B91C1C" : "#493326", background: highRisk ? "#2A1411" : OWNER_SURFACE }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <strong style={{ color: highRisk ? "#FCA5A5" : "#FDBA74" }}>{String(entry.action || "event").replaceAll("_", " ")}</strong>
                <span style={{ color: OWNER_MUTED, fontSize: 11 }}>{when ? new Date(typeof when?.toDate === "function" ? when.toDate() : when).toLocaleString("en-IN") : "Time unavailable"}</span>
              </div>
              <div style={{ fontSize: 12, marginTop: 6 }}>{auditSummary(entry)}</div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 6, color: OWNER_MUTED, fontSize: 11 }}>
                <span>{auditActor(entry, staffRows)}{entry.orderId ? ` · Order ${entry.orderId}` : ""}</span>
                {entry.amount != null && <strong style={{ color: OWNER_TEXT }}>{formatRupees(entry.amount)}</strong>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BreakEvenPanel({ menu, dailyOrders, menuLoadError }) {
  const [costPrices, setCostPrices] = useState(() => {
    const stored = readStoredJson(COSTS_STORAGE_KEY, {});
    return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  });
  const [monthlyFixed, setMonthlyFixed] = useState(() => readStoredJson(FIXED_COST_STORAGE_KEY, ""));
  const [payrollOverride, setPayrollOverride] = useState(() => readStoredJson(PAYROLL_STORAGE_KEY, ""));
  const [storageError, setStorageError] = useState("");
  const day = todayKey();
  const sales = salesByPaymentMode(dailyOrders, day).all;
  const margins = useMemo(() => (menu || [])
    .map((item) => {
      const cost = Number(costPrices[item.id]);
      return { item, cost: Number.isFinite(cost) && cost >= 0 ? cost : null, margin: Number.isFinite(cost) && cost >= 0 ? Number(item.price || 0) - cost : null };
    })
    .filter((entry) => entry.cost != null)
    .sort((a, b) => b.margin - a.margin), [menu, costPrices]);
  const dailyFixed = (Number(monthlyFixed) || 0) / 30;
  const dailyPayroll = Number(payrollOverride) || 0;
  const breakEven = dailyFixed + dailyPayroll;
  const progress = breakEven > 0 ? Math.min(100, Math.max(0, sales / breakEven * 100)) : 0;
  const persist = (key, value) => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      setStorageError("");
    } catch (error) {
      console.error("Could not save owner finance input:", error);
      setStorageError("Owner finance inputs could not be saved on this device.");
    }
  };
  const updateCost = (itemId, value) => {
    setCostPrices((previous) => {
      const next = { ...previous };
      if (value === "") delete next[itemId];
      else next[itemId] = Number(value);
      persist(COSTS_STORAGE_KEY, next);
      return next;
    });
  };

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={cardStyle}>
        <div style={{ color: "#FDBA74", fontWeight: 900, fontSize: 18 }}>Live Break-Even · {day}</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10, marginTop: 12 }}>
          <label style={{ fontSize: 11, fontWeight: 800, color: OWNER_TEXT }}>Monthly fixed cost (rent + utilities)
            <input type="number" min="0" step="0.01" value={monthlyFixed} onChange={(event) => { setMonthlyFixed(event.target.value); persist(FIXED_COST_STORAGE_KEY, event.target.value); }} style={{ ...fieldStyle, marginTop: 4 }} />
          </label>
          <label style={{ fontSize: 11, fontWeight: 800, color: OWNER_TEXT }}>Today's staff payroll (₹)
            <input type="number" min="0" step="0.01" value={payrollOverride} onChange={(event) => { setPayrollOverride(event.target.value); persist(PAYROLL_STORAGE_KEY, event.target.value); }} style={{ ...fieldStyle, marginTop: 4 }} />
          </label>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 14, fontSize: 12, fontWeight: 800 }}>
          <span>Today's sales {formatRupees(sales)}</span><span>Daily break-even {formatRupees(breakEven)}</span>
        </div>
        <div role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin="0" aria-valuemax="100" style={{ height: 14, background: OWNER_DARK, borderRadius: 99, overflow: "hidden", marginTop: 7 }}>
          <div style={{ width: `${progress}%`, height: "100%", background: progress >= 100 ? "#22C55E" : OWNER_ORANGE, transition: "width 250ms ease" }} />
        </div>
        <div style={{ color: progress >= 100 ? "#86EFAC" : OWNER_MUTED, fontSize: 11, marginTop: 5 }}>{breakEven > 0 ? `${progress.toFixed(1)}% of break-even${sales >= breakEven ? " · Reached" : ""}` : "Enter fixed costs and payroll to calculate break-even."}</div>
        {storageError && <div role="alert" style={{ color: "#FCA5A5", fontSize: 11, marginTop: 6 }}>{storageError}</div>}
      </div>
      <div style={cardStyle}>
        <div style={{ color: "#FDBA74", fontWeight: 900, fontSize: 17 }}>Dish Margin Leaderboard</div>
        <div style={{ color: OWNER_MUTED, fontSize: 11, marginTop: 4 }}>Optional costs are stored on this device; menu documents and menu schema are unchanged.</div>
        {menuLoadError && <div role="alert" style={{ color: "#FCA5A5", fontSize: 11, marginTop: 6 }}>{menuLoadError}</div>}
        <div style={{ display: "grid", gridTemplateColumns: "minmax(120px, 1fr) 92px 92px", gap: 7, marginTop: 12, color: OWNER_MUTED, fontSize: 10, fontWeight: 800 }}>
          <span>Dish</span><span>Cost price</span><span>Margin / dish</span>
        </div>
        {(menu || []).map((item) => {
          const entry = margins.find((row) => row.item.id === item.id);
          return (
            <div key={item.id} style={{ display: "grid", gridTemplateColumns: "minmax(120px, 1fr) 92px 92px", gap: 7, alignItems: "center", padding: "6px 0", borderTop: "1px solid #493326" }}>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 11 }}>{item.name} · ₹{item.price}</span>
              <input aria-label={`${item.name} cost price`} type="number" min="0" step="0.01" value={costPrices[item.id] ?? ""} onChange={(event) => updateCost(item.id, event.target.value)} style={{ ...fieldStyle, padding: "6px" }} />
              <strong style={{ color: entry ? (entry.margin >= 0 ? "#86EFAC" : "#FCA5A5") : OWNER_MUTED, fontSize: 11 }}>{entry ? formatRupees(entry.margin) : "—"}</strong>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BackupPanel({ onExport, busy, status, error }) {
  return (
    <div style={cardStyle}>
      <div style={{ color: "#FDBA74", fontWeight: 900, fontSize: 18 }}>One-Click Backup Export</div>
      <div style={{ color: OWNER_MUTED, fontSize: 12, marginTop: 5 }}>Downloads browser-generated JSON and CSV exports for orders, menu, vendors, attendance, and expenses.</div>
      <button type="button" disabled={busy} onClick={onExport} style={{ ...actionStyle, marginTop: 14, background: OWNER_ORANGE, color: OWNER_DARK, opacity: busy ? 0.6 : 1 }}>
        {busy ? "Preparing backup…" : "⬇ Export JSON + CSV"}
      </button>
      {status && <div role="status" style={{ color: "#86EFAC", fontSize: 12, marginTop: 10 }}>{status}</div>}
      {error && <div role="alert" style={{ color: "#FCA5A5", fontSize: 12, marginTop: 10 }}>{error}</div>}
    </div>
  );
}

function OwnerFinanceToolsInner({ menu = [], orders = [], auditMonitoring = true }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("day-close");
  const [storedMenu, setStoredMenu] = useState([]);
  const [menuLoadError, setMenuLoadError] = useState("");
  const [dailyOrders, setDailyOrders] = useState([]);
  const [orderLoadError, setOrderLoadError] = useState("");
  const [auditRows, setAuditRows] = useState([]);
  const [auditError, setAuditError] = useState("");
  const [staffRows, setStaffRows] = useState([]);
  const [staffLoadError, setStaffLoadError] = useState("");
  const [auditWriteError, setAuditWriteError] = useState("");
  const [threshold, setThreshold] = useState(() => {
    try {
      const stored = window.localStorage.getItem(DISCOUNT_THRESHOLD_KEY);
      return stored == null ? 10 : Math.max(0, Math.min(100, Number(stored) || 0));
    } catch (error) {
      console.warn("Could not read discount threshold:", error);
      return 10;
    }
  });
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupStatus, setBackupStatus] = useState("");
  const [backupError, setBackupError] = useState("");
  const setWriteError = useCallback((message) => setAuditWriteError(message), []);

  useEffect(() => {
    let cancelled = false;
    try {
      getDoc(doc(db, "settings", "menu"))
        .then((snapshot) => {
          if (cancelled || !snapshot.exists()) return;
          const data = snapshot.data();
          const items = Array.isArray(data.items) ? data.items : Array.isArray(data.menu) ? data.menu : [];
          setStoredMenu(items.map((item, index) => ({
            ...item,
            id: item.id || item.itemId || String(index),
          })));
          setMenuLoadError("");
        })
        .catch((error) => {
          console.error("Could not load menu for owner tools:", error);
          if (!cancelled) setMenuLoadError(`Menu data unavailable: ${error.message || "permission or network error"}`);
        });
    } catch (error) {
      console.error("Could not start menu load for owner tools:", error);
      setMenuLoadError(`Menu data unavailable: ${error.message || "browser or Firestore error"}`);
    }
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let unsubscribe;
    try {
      unsubscribe = onSnapshot(collection(db, "orders"), (snapshot) => {
        setDailyOrders(rowsFromSnapshot(snapshot));
        setOrderLoadError("");
      }, (error) => {
        console.error("Could not load orders for owner tools:", error);
        setOrderLoadError(`Sales data unavailable: ${error.message || "permission or network error"}`);
      });
    } catch (error) {
      console.error("Could not subscribe to orders:", error);
      setOrderLoadError(`Sales data unavailable: ${error.message || "browser or Firestore error"}`);
    }
    return () => {
      try { if (unsubscribe) unsubscribe(); }
      catch (error) { console.warn("Could not stop orders listener:", error); }
    };
  }, []);

  useEffect(() => {
    let unsubscribe;
    try {
      unsubscribe = onSnapshot(collection(db, "staff"), (snapshot) => {
        setStaffRows(rowsFromSnapshot(snapshot));
        setStaffLoadError("");
      }, (error) => {
        console.error("Could not load staff names for audit trail:", error);
        setStaffLoadError(`Staff names unavailable: ${error.message || "permission or network error"}`);
      });
    } catch (error) {
      console.error("Could not subscribe to staff names:", error);
      setStaffLoadError(`Staff names unavailable: ${error.message || "browser or Firestore error"}`);
    }
    return () => {
      try { if (unsubscribe) unsubscribe(); }
      catch (error) { console.warn("Could not stop staff names listener:", error); }
    };
  }, []);

  useEffect(() => {
    let unsubscribe;
    try {
      unsubscribe = onSnapshot(collection(db, "auditLogs"), (snapshot) => {
        const rows = rowsFromSnapshot(snapshot).sort((a, b) => {
          const getMillis = (value) => {
            try { return value && typeof value.toDate === "function" ? value.toDate().getTime() : Number(value) || new Date(value).getTime() || 0; }
            catch { return 0; }
          };
          return getMillis(b.timestamp ?? b.at) - getMillis(a.timestamp ?? a.at);
        });
        setAuditRows(rows.slice(0, 200));
        setAuditError("");
      }, (error) => {
        console.error("Could not load audit trail:", error);
        setAuditError(`Audit log unavailable: ${error.message || "permission or network error"}`);
      });
    } catch (error) {
      console.error("Could not subscribe to audit trail:", error);
      setAuditError(`Audit log unavailable: ${error.message || "browser or Firestore error"}`);
    }
    return () => {
      try { if (unsubscribe) unsubscribe(); }
      catch (error) { console.warn("Could not stop audit log listener:", error); }
    };
  }, []);

  const exportBackup = async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    setBackupError("");
    setBackupStatus("");
    try {
      const [ordersSnap, menuSnap, vendorsSnap, attendanceSnap, expensesSnap] = await Promise.all([
        getDocs(collection(db, "orders")),
        getDoc(doc(db, "settings", "menu")),
        getDocs(collection(db, "vendors")),
        getDocs(collection(db, "attendance")),
        getDocs(collection(db, "expenses")),
      ]);
      const data = {
        exportedAt: new Date().toISOString(),
        orders: rowsFromSnapshot(ordersSnap),
        menu: menuSnap.exists() ? (menuSnap.data().items || menuSnap.data()) : [],
        vendors: rowsFromSnapshot(vendorsSnap),
        attendance: rowsFromSnapshot(attendanceSnap),
        expenses: rowsFromSnapshot(expensesSnap),
      };
      const csvRows = [["collection", "documentId", "data"]];
      Object.entries(data).forEach(([name, value]) => {
        if (!Array.isArray(value)) {
          csvRows.push([name, "", JSON.stringify(value)]);
          return;
        }
        value.forEach((entry, index) => csvRows.push([name, entry.id || String(index), JSON.stringify(entry)]));
      });
      const csv = csvRows.map((row) => row.map((cell) => `"${String(cell ?? "").replaceAll('"', '""')}"`).join(",")).join("\r\n");
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      downloadText(`eat-park-backup-${stamp}.json`, "application/json;charset=utf-8", JSON.stringify(data, null, 2));
      downloadText(`eat-park-backup-${stamp}.csv`, "text/csv;charset=utf-8", csv);
      setBackupStatus("Backup JSON and CSV downloaded.");
    } catch (error) {
      console.error("Backup export failed:", error);
      setBackupError(`Backup export failed: ${error.message || "browser or Firestore error"}`);
    } finally {
      setBackupBusy(false);
    }
  };

  const tabs = [
    ["day-close", "Day Close"],
    ["audit", "Audit Trail"],
    ["break-even", "Break-Even & Margins"],
    ["backup", "Backup"],
  ];
  const menuForTools = menu.length ? menu : storedMenu;

  return (
    <>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" onClick={() => setOpen(true)} style={actionStyle}>Owner Finance Tools</button>
        <button type="button" disabled={backupBusy} onClick={exportBackup} style={{ ...actionStyle, background: OWNER_ORANGE, color: OWNER_DARK, opacity: backupBusy ? 0.6 : 1 }}>
          {backupBusy ? "Preparing backup…" : "⬇ Backup Now"}
        </button>
      </div>
      {auditMonitoring && <FeatureErrorBoundary label="Anti-fraud monitor">
        <AuditObserver threshold={threshold} onError={setWriteError} />
      </FeatureErrorBoundary>}
      {open && (
        <div role="dialog" aria-modal="true" aria-label="Owner finance tools" onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 1200, background: "rgba(17,12,9,0.82)", display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
          <div onClick={(event) => event.stopPropagation()} style={{ width: "min(900px, 100%)", maxHeight: "92vh", overflowY: "auto", background: OWNER_DARK, border: "1px solid #674632", borderRadius: 16, padding: 16, boxSizing: "border-box", color: OWNER_TEXT }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div style={{ color: "#FDBA74", fontSize: 21, fontWeight: 900 }}>Owner Tools</div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close owner tools" style={{ ...actionStyle, padding: "5px 10px", fontSize: 18 }}>×</button>
            </div>
            <div style={{ display: "flex", gap: 6, overflowX: "auto", margin: "12px 0", paddingBottom: 4 }}>
              {tabs.map(([id, label]) => (
                <button key={id} type="button" onClick={() => setTab(id)} style={{ ...actionStyle, whiteSpace: "nowrap", background: tab === id ? OWNER_ORANGE : OWNER_SURFACE, color: tab === id ? OWNER_DARK : "#FDBA74" }}>{label}</button>
              ))}
            </div>
            {auditWriteError && <div role="alert" style={{ color: "#FCA5A5", fontSize: 11, marginBottom: 8 }}>{auditWriteError}</div>}
            {tab === "day-close" && <FeatureErrorBoundary label="Day-close screen"><DayClosePanel dailyOrders={dailyOrders.length || !orderLoadError ? dailyOrders : orders} orderLoadError={orderLoadError} /></FeatureErrorBoundary>}
            {tab === "audit" && <FeatureErrorBoundary label="Audit log view"><AuditTrailPanel threshold={threshold} onThresholdChange={setThreshold} auditRows={auditRows} auditError={auditError} staffRows={staffRows} staffLoadError={staffLoadError} /></FeatureErrorBoundary>}
            {tab === "break-even" && <FeatureErrorBoundary label="Break-even screen"><BreakEvenPanel menu={menuForTools} menuLoadError={menuLoadError} dailyOrders={dailyOrders.length || !orderLoadError ? dailyOrders : orders} /></FeatureErrorBoundary>}
            {tab === "backup" && <FeatureErrorBoundary label="Backup exporter"><BackupPanel onExport={exportBackup} busy={backupBusy} status={backupStatus} error={backupError} /></FeatureErrorBoundary>}
          </div>
        </div>
      )}
    </>
  );
}

export default function OwnerFinanceTools(props) {
  return (
    <FeatureErrorBoundary label="Owner finance tools">
      <OwnerFinanceToolsInner {...props} />
    </FeatureErrorBoundary>
  );
}
