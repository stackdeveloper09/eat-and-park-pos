import React, { Component, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addDoc, collection, doc, getDoc, getDocs, onSnapshot, setDoc } from "firebase/firestore";
import { auth, db } from "../firebase";
import { cashReconciliation, dayCloseFigures, salesByPaymentMode, toLocalDateKey } from "./dayCloseMath";
import { DEFAULT_HAPPY_HOUR_OFFER, normalizeHappyHourOffer } from "../lib/happyHour";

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

function rowsFromSnapshot(snapshot) {
  return snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
}

function closeSales(record = {}) {
  const cash = Number(record.cash) || 0;
  const upi = Number(record.upi) || 0;
  const card = Number(record.card) || 0;
  const due = Number(record.due) || 0;
  const revenue = Number(record.revenue);
  return { cash, upi, card, due, bikri: Number.isFinite(revenue) ? revenue : cash + upi + card + due };
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[character]));
}

function csvText(rows) {
  return rows.map((row) => row.map((cell) => {
    let value = String(cell ?? "");
    if (typeof cell === "string" && /^[=+\-@\t\r]/.test(value)) value = `'${value}`;
    return `"${value.replaceAll('"', '""')}"`;
  }).join(",")).join("\r\n");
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
  const discount = auditFieldText(entry.afterDiscount ?? entry.discount ?? entry.discountPct ?? entry.discountPercent);
  if (discount) parts.push(`Discount ${discount}${String(discount).includes("%") ? "" : "%"}`);
  const beforeItems = auditItemSummary(entry.beforeItems);
  const afterItems = auditItemSummary(entry.afterItems);
  if (beforeItems && afterItems) parts.push(`${beforeItems} → ${afterItems}`);
  else {
    const items = auditItemSummary(entry.removedItems) || auditItemSummary(entry.items);
    if (items) parts.push(items);
  }
  const before = auditFieldText(entry.beforeFinalTotal ?? entry.before ?? entry.beforeTotal ?? entry.oldTotal);
  const after = auditFieldText(entry.afterFinalTotal ?? entry.after ?? entry.afterTotal ?? entry.newTotal);
  if (before || after) parts.push(`Total ${before || "—"} → ${after || "—"}`);
  const beforeMode = auditFieldText(entry.beforePaymentMode);
  const afterMode = auditFieldText(entry.afterPaymentMode);
  if (beforeMode || afterMode) parts.push(`Payment ${beforeMode || "—"} → ${afterMode || "—"}`);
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
  const [expenses, setExpenses] = useState([]);
  const [closeRecords, setCloseRecords] = useState([]);
  const [day, setDay] = useState(todayKey);
  const [actualCash, setActualCash] = useState(() => readCashCount(todayKey()));
  const [openingCash, setOpeningCash] = useState("");
  const [cashOut, setCashOut] = useState("");
  const [cashOutNote, setCashOutNote] = useState("");
  const [viewMode, setViewMode] = useState("day");
  const [month, setMonth] = useState(() => todayKey().slice(0, 7));
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveStatus, setSaveStatus] = useState("");

  const selectDay = (nextDay) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDay)) return;
    setDay(nextDay);
    setViewMode("day");
    setSaveStatus("");
    setActionError("");
  };

  const updateActualCash = (value) => {
    setActualCash(value);
    try {
      if (value === "") window.localStorage.removeItem(`${CASH_COUNT_STORAGE_KEY}_${day}`);
      else window.localStorage.setItem(`${CASH_COUNT_STORAGE_KEY}_${day}`, value);
    } catch (error) {
      console.error("Could not save physical cash count:", error);
      setActionError("Cash count could not be saved on this device.");
    }
  };

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const snapshot = await getDocs(collection(db, "expenses"));
        if (!cancelled) {
          setExpenses(rowsFromSnapshot(snapshot));
          setLoadError("");
        }
      } catch (error) {
        console.error("Could not load expenses for day close:", error);
        if (!cancelled) setLoadError(`Expenses unavailable: ${error.message || "permission or network error"}`);
      }
    };
    load();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let unsubscribe;
    try {
      unsubscribe = onSnapshot(collection(db, "dayClose"), (snapshot) => {
        setCloseRecords(rowsFromSnapshot(snapshot));
      }, (error) => {
        console.error("Could not load Day Close history:", error);
        setLoadError(`Day Close history unavailable: ${error.message || "permission or network error"}`);
      });
    } catch (error) {
      console.error("Could not subscribe to Day Close history:", error);
      setLoadError(`Day Close history unavailable: ${error.message || "browser or Firestore error"}`);
    }
    return () => {
      try { if (unsubscribe) unsubscribe(); }
      catch (error) { console.warn("Could not stop Day Close listener:", error); }
    };
  }, []);

  useEffect(() => {
    const saved = closeRecords.find((record) => record.date === day);
    const previous = closeRecords.find((record) => record.date === offsetDayKey(day, -1));
    setOpeningCash(String(saved?.openingCash ?? previous?.remainingCash ?? "0"));
    setActualCash(saved?.countedCash == null ? readCashCount(day) : String(saved.countedCash));
    setCashOut(saved?.cashOut == null ? "" : String(saved.cashOut));
    setCashOutNote(String(saved?.cashOutNote || ""));
  }, [closeRecords, day]);

  const figures = useMemo(() => dayCloseFigures(dailyOrders, expenses, day), [dailyOrders, expenses, day]);
  const { opening, counted, systemCash, fark: variance, remainingCash } = cashReconciliation(figures, openingCash, actualCash, cashOut);
  const currentRecord = {
    date: day,
    revenue: figures.sales.bikri,
    cash: figures.sales.cash,
    upi: figures.sales.upi,
    card: figures.sales.card,
    due: figures.sales.due,
    expenses: figures.totalKharcha,
    cashExpenses: figures.cashKharcha,
    upiExpenses: figures.upiKharcha,
    profit: figures.netProfit,
    openingCash: opening,
    systemCash,
    expectedCash: systemCash,
    countedCash: counted,
    fark: variance,
    cashDiff: variance,
    cashOut: Number(cashOut) || 0,
    cashOutNote: cashOutNote.trim(),
    remainingCash,
  };
  const monthRecords = closeRecords.filter((record) => String(record.date || "").startsWith(month))
    .sort((left, right) => String(right.date).localeCompare(String(left.date)));
  const monthTotals = monthRecords.reduce((totals, record) => {
    const sales = closeSales(record);
    totals.bikri += sales.bikri;
    totals.cash += sales.cash;
    totals.upi += sales.upi;
    totals.kharcha += Number(record.expenses) || 0;
    totals.cashOut += Number(record.cashOut) || 0;
    totals.fark += Number(record.fark ?? record.cashDiff) || 0;
    return totals;
  }, { bikri: 0, cash: 0, upi: 0, kharcha: 0, cashOut: 0, fark: 0 });

  const reportLines = (record) => {
    const sales = closeSales(record);
    const expensesTotal = Number(record.expenses) || 0;
    const cashExpense = Number(record.cashExpenses) || 0;
    const upiExpense = Number(record.upiExpenses) || Math.max(0, expensesTotal - cashExpense);
    const profit = Number(record.profit ?? sales.bikri - expensesTotal) || 0;
    const system = Number(record.systemCash ?? record.expectedCash) || 0;
    const varianceValue = Number(record.fark ?? record.cashDiff) || 0;
    const note = record.cashOutNote ? ` (${record.cashOutNote})` : "";
    return [
      "Eat & Park — Day Close Report",
      `Date: ${record.date}`,
      `Total Sales (Bikri): ${formatRupees(sales.bikri)}`,
      `Cash ${formatRupees(sales.cash)} | UPI ${formatRupees(sales.upi)} | Card ${formatRupees(sales.card)} | Due ${formatRupees(sales.due)}`,
      `Total Kharcha: ${formatRupees(expensesTotal)} — Cash ${formatRupees(cashExpense)} | UPI ${formatRupees(upiExpense)}`,
      `Net Profit: ${formatRupees(profit)}`,
      `Opening Cash ${formatRupees(Number(record.openingCash) || 0)} | System Cash ${formatRupees(system)} | Counted Cash ${formatRupees(Number(record.countedCash) || 0)} | Fark ${formatRupees(varianceValue)}`,
      `Cash Out (Owner Handover): ${formatRupees(Number(record.cashOut) || 0)}${note}`,
      `Remaining Cash (Next Day Opening): ${formatRupees(Number(record.remainingCash) || 0)}`,
    ];
  };
  const shareRecord = (record) => {
    try {
      const popup = window.open(`https://wa.me/?text=${encodeURIComponent(reportLines(record).join("\n"))}`, "_blank");
      if (!popup) throw new Error("WhatsApp could not be opened; allow pop-ups and try again.");
      setActionError("");
    } catch (error) {
      console.error("Day Close WhatsApp share failed:", error);
      setActionError(error.message || "Could not share the Day Close report.");
    }
  };
  const monthMessage = () => [
    `Eat & Park — Day Close · ${month}`,
    `Monthly Bikri: ${formatRupees(monthTotals.bikri)}`,
    `Cash Sales: ${formatRupees(monthTotals.cash)} | UPI Sales: ${formatRupees(monthTotals.upi)}`,
    `Total Kharcha: ${formatRupees(monthTotals.kharcha)}`,
    `Total Cash Out: ${formatRupees(monthTotals.cashOut)} | Net Fark: ${formatRupees(monthTotals.fark)}`,
  ].join("\n");
  const printReport = (records, title, includeSummary = records.length > 1) => {
    try {
      const popup = window.open("", "_blank");
      if (!popup) throw new Error("Print window was blocked; allow pop-ups and try again.");
      const content = records.map((record) => {
        const sales = closeSales(record);
        const expense = Number(record.expenses) || 0;
        return `<tr><td>${escapeHtml(record.date)}</td><td>${escapeHtml(formatRupees(sales.bikri))}</td><td>${escapeHtml(formatRupees(sales.cash))}</td><td>${escapeHtml(formatRupees(sales.upi))}</td><td>${escapeHtml(formatRupees(sales.card))}</td><td>${escapeHtml(formatRupees(sales.due))}</td><td>${escapeHtml(formatRupees(expense))}</td><td>${escapeHtml(formatRupees(Number(record.cashOut) || 0))}</td><td>${escapeHtml(formatRupees(Number(record.fark ?? record.cashDiff) || 0))}</td></tr>`;
      }).join("");
      const summary = includeSummary
        ? `<p>Monthly Bikri ${escapeHtml(formatRupees(monthTotals.bikri))} · Cash ${escapeHtml(formatRupees(monthTotals.cash))} · UPI ${escapeHtml(formatRupees(monthTotals.upi))} · Kharcha ${escapeHtml(formatRupees(monthTotals.kharcha))} · Cash Out ${escapeHtml(formatRupees(monthTotals.cashOut))} · Net Fark ${escapeHtml(formatRupees(monthTotals.fark))}</p>`
        : "";
      const detail = records.length === 1
        ? `<table style="margin-top:16px"><tbody><tr><th>Opening Cash</th><td>${escapeHtml(formatRupees(Number(records[0].openingCash) || 0))}</td><th>System Cash</th><td>${escapeHtml(formatRupees(Number(records[0].systemCash ?? records[0].expectedCash) || 0))}</td></tr><tr><th>Counted Cash</th><td>${escapeHtml(formatRupees(Number(records[0].countedCash) || 0))}</td><th>Fark</th><td>${escapeHtml(formatRupees(Number(records[0].fark ?? records[0].cashDiff) || 0))}</td></tr><tr><th>Net Profit</th><td>${escapeHtml(formatRupees(Number(records[0].profit) || 0))}</td><th>Cash Out</th><td>${escapeHtml(formatRupees(Number(records[0].cashOut) || 0))}${records[0].cashOutNote ? ` · ${escapeHtml(records[0].cashOutNote)}` : ""}</td></tr><tr><th>Remaining Cash (Next Day Opening)</th><td colspan="3">${escapeHtml(formatRupees(Number(records[0].remainingCash) || 0))}</td></tr></tbody></table>`
        : "";
      popup.document.open();
      popup.document.write(`<!doctype html><html><head><title>${escapeHtml(title)}</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font:14px Arial,sans-serif;max-width:1000px;margin:28px auto;padding:16px;color:#22160f}h1{font-size:22px}table{width:100%;border-collapse:collapse;font-size:12px;margin-bottom:8px}th,td{text-align:right;border-bottom:1px solid #ccc;padding:8px 5px}th:first-child,td:first-child{text-align:left}th{background:#eee}@media print{body{margin:0;max-width:none}}</style></head><body><h1>Eat &amp; Park — Day Close Report</h1><p>${escapeHtml(title)}</p>${summary}<table><thead><tr><th>Date</th><th>Bikri</th><th>Cash</th><th>UPI</th><th>Card</th><th>Due</th><th>Kharcha</th><th>Cash Out</th><th>Fark</th></tr></thead><tbody>${content || "<tr><td colspan='9'>No closed days for this period.</td></tr>"}</tbody></table>${detail}<script>window.onload=()=>window.print()</script></body></html>`);
      popup.document.close();
      setActionError("");
    } catch (error) {
      console.error("Day Close print failed:", error);
      setActionError(error.message || "Could not open the Day Close print report.");
    }
  };
  const exportRecords = (records, filename) => {
    const rows = [["Date", "Bikri", "Cash Sales", "UPI Sales", "Card Sales", "Due", "Kharcha", "Cash Kharcha", "UPI Kharcha", "Net Profit", "Opening Cash", "System Cash", "Counted Cash", "Fark", "Cash Out", "Cash Out Note", "Remaining Cash (Next Day Opening)"]];
    records.forEach((record) => {
      const sales = closeSales(record);
      rows.push([
        record.date, sales.bikri, sales.cash, sales.upi, sales.card, sales.due,
        Number(record.expenses) || 0, Number(record.cashExpenses) || 0, Number(record.upiExpenses) || 0,
        Number(record.profit) || 0, Number(record.openingCash) || 0,
        Number(record.systemCash ?? record.expectedCash) || 0, Number(record.countedCash) || 0,
        Number(record.fark ?? record.cashDiff) || 0, Number(record.cashOut) || 0,
        record.cashOutNote || "", Number(record.remainingCash) || 0,
      ]);
    });
    downloadText(filename, "text/csv;charset=utf-8", csvText(rows));
  };
  const monthLabel = new Date(`${month}-01T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
  const saveDayClose = async () => {
    if (saveBusy) return;
    setSaveBusy(true);
    setSaveStatus("");
    setActionError("");
    try {
      const [ordersSnapshot, expensesSnapshot] = await Promise.all([
        getDocs(collection(db, "orders")),
        getDocs(collection(db, "expenses")),
      ]);
      const freshFigures = dayCloseFigures(rowsFromSnapshot(ordersSnapshot), rowsFromSnapshot(expensesSnapshot), day);
      const {
        opening: freshOpening,
        counted: freshCounted,
        systemCash: freshSystemCash,
        fark: freshFark,
        remainingCash: freshRemaining,
      } = cashReconciliation(freshFigures, openingCash, actualCash, cashOut);
      const record = {
        date: day,
        revenue: freshFigures.sales.bikri,
        cash: freshFigures.sales.cash,
        upi: freshFigures.sales.upi,
        card: freshFigures.sales.card,
        due: freshFigures.sales.due,
        otherSales: freshFigures.sales.other,
        expenses: freshFigures.totalKharcha,
        cashExpenses: freshFigures.cashKharcha,
        upiExpenses: freshFigures.upiKharcha,
        profit: freshFigures.netProfit,
        openingCash: freshOpening,
        systemCash: freshSystemCash,
        expectedCash: freshSystemCash,
        countedCash: freshCounted,
        fark: freshFark,
        cashDiff: freshFark,
        cashOut: Number(cashOut) || 0,
        cashOutNote: cashOutNote.trim(),
        remainingCash: freshRemaining,
        at: Date.now(),
      };
      await setDoc(doc(db, "dayClose", day), record);
      setSaveStatus(`Day Close saved for ${day} with the latest orders and expenses.`);
      setLoadError("");
    } catch (error) {
      console.error("Day Close save failed:", error);
      setActionError(`Day Close could not be saved: ${error.message || "permission or network error"}`);
    } finally {
      setSaveBusy(false);
    }
  };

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
        <div style={{ color: OWNER_MUTED, fontSize: 12, marginTop: 4 }}>System Cash uses opening cash + cash sales − cash-only expenses. UPI expenses do not reduce drawer cash.</div>
        {(orderLoadError || loadError) && <div role="alert" style={{ color: "#FCA5A5", fontSize: 12, marginTop: 8 }}>{orderLoadError || loadError}</div>}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8, marginTop: 14 }}>
          {[
            ["Cash sales", figures.sales.cash],
            ["UPI sales", figures.sales.upi],
            ["Card sales", figures.sales.card],
            ["Due sales", figures.sales.due],
            ["Total Bikri", figures.sales.bikri],
            ["Total Kharcha", figures.totalKharcha],
            ["Cash Kharcha", figures.cashKharcha],
            ["UPI Kharcha", figures.upiKharcha],
          ].map(([label, amount]) => (
            <div key={label} style={{ ...cardStyle, padding: 11, background: OWNER_DARK }}>
              <div style={{ color: OWNER_MUTED, fontSize: 11, fontWeight: 700 }}>{label}</div>
              <div style={{ color: label === "Cash Kharcha" ? "#FDBA74" : "#fff", fontSize: 18, fontWeight: 900, marginTop: 4 }}>{formatRupees(amount)}</div>
            </div>
          ))}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10, marginTop: 12 }}>
          <label style={{ color: OWNER_TEXT, fontSize: 12, fontWeight: 800 }}>OPENING CASH (₹)
            <input aria-label="Opening cash" type="number" min="0" step="0.01" value={openingCash} onChange={(event) => setOpeningCash(event.target.value)} style={{ ...fieldStyle, marginTop: 5 }} />
          </label>
          <label style={{ color: OWNER_TEXT, fontSize: 12, fontWeight: 800 }}>COUNTED CASH (₹)
            <input aria-label="Counted cash" type="number" min="0" step="0.01" value={actualCash} onChange={(event) => updateActualCash(event.target.value)} style={{ ...fieldStyle, marginTop: 5 }} />
          </label>
          <label style={{ color: OWNER_TEXT, fontSize: 12, fontWeight: 800 }}>CASH OUT (₹)
            <input aria-label="Cash out" type="number" min="0" step="0.01" value={cashOut} onChange={(event) => setCashOut(event.target.value)} style={{ ...fieldStyle, marginTop: 5 }} />
          </label>
          <label style={{ color: OWNER_TEXT, fontSize: 12, fontWeight: 800 }}>Cash out note (optional)
            <input aria-label="Cash out note" value={cashOutNote} onChange={(event) => setCashOutNote(event.target.value)} placeholder="Owner cash out" style={{ ...fieldStyle, marginTop: 5 }} />
          </label>
        </div>
        <div style={{ marginTop: 12, color: OWNER_MUTED, fontSize: 12 }}>
          <strong style={{ color: "#FDBA74" }}>System Cash: {formatRupees(systemCash)}</strong>
          <div style={{ marginTop: 3 }}>Opening {formatRupees(opening)} + Cash Sales {formatRupees(figures.sales.cash)} - Cash Kharcha {formatRupees(figures.cashKharcha)} = {formatRupees(systemCash)}</div>
        </div>
        <div role="status" style={{ marginTop: 9, padding: 10, borderRadius: 8, background: variance == null || variance >= 0 ? "#12351F" : "#471C18", color: variance == null || variance >= 0 ? "#86EFAC" : "#FCA5A5", fontWeight: 900 }}>
          Fark: {variance == null ? "Counted cash not entered" : formatRupees(variance)}
        </div>
        <div role="status" style={{ marginTop: 8, padding: 10, borderRadius: 8, background: OWNER_DARK, color: OWNER_TEXT, fontWeight: 800 }}>
          Remaining Cash (Next Day Opening): {formatRupees(remainingCash)}
          <span style={{ color: OWNER_MUTED, fontWeight: 500 }}> · Counted cash (or System Cash if blank) − Cash Out</span>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 13 }}>
          <button type="button" disabled={saveBusy} onClick={saveDayClose} style={{ ...actionStyle, background: OWNER_ORANGE, color: OWNER_DARK, opacity: saveBusy ? 0.6 : 1 }}>
            {saveBusy ? "Saving Day Close…" : "Aaj ka din band karo"}
          </button>
          <button type="button" onClick={() => shareRecord(currentRecord)} style={actionStyle}>WhatsApp</button>
          <button type="button" onClick={() => printReport([currentRecord], `Day-wise · ${day}`)} style={actionStyle}>PDF / Print</button>
          <button type="button" onClick={() => exportRecords([currentRecord], `eat-park-day-close-${day}.csv`)} style={actionStyle}>Excel</button>
        </div>
        {saveStatus && <div role="status" style={{ color: "#86EFAC", fontSize: 12, marginTop: 8 }}>{saveStatus}</div>}
        {actionError && <div role="alert" style={{ color: "#FCA5A5", fontSize: 12, marginTop: 8 }}>{actionError}</div>}
        <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid #493326" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "end", gap: 10, flexWrap: "wrap" }}>
            <div style={{ color: "#FDBA74", fontWeight: 900, fontSize: 16 }}>Day Close History</div>
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" aria-pressed={viewMode === "day"} onClick={() => setViewMode("day")} style={{ ...actionStyle, background: viewMode === "day" ? OWNER_ORANGE : OWNER_DARK, color: viewMode === "day" ? OWNER_DARK : "#FDBA74" }}>Day-wise</button>
              <button type="button" aria-pressed={viewMode === "month"} onClick={() => setViewMode("month")} style={{ ...actionStyle, background: viewMode === "month" ? OWNER_ORANGE : OWNER_DARK, color: viewMode === "month" ? OWNER_DARK : "#FDBA74" }}>Month-wise</button>
            </div>
          </div>
          {viewMode === "day" ? (
            <div style={{ marginTop: 10 }}>
              <div style={{ color: OWNER_MUTED, fontSize: 11 }}>Selected day: {day} · {closeRecords.some((record) => record.date === day) ? "Saved record available" : "Not saved yet"}</div>
              {closeRecords.filter((record) => record.date === day).map((record) => (
                <div key={record.id} style={{ ...cardStyle, marginTop: 8, padding: 10 }}>
                  <div style={{ fontSize: 12 }}>Saved {formatRupees(record.revenue)} Bikri · Fark {formatRupees(record.fark ?? record.cashDiff)} · Cash Out {formatRupees(record.cashOut)}</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                    <button type="button" onClick={() => shareRecord(record)} style={actionStyle}>WhatsApp</button>
                    <button type="button" onClick={() => printReport([record], `Day-wise · ${record.date}`)} style={actionStyle}>PDF / Print</button>
                    <button type="button" onClick={() => exportRecords([record], `eat-park-day-close-${record.date}.csv`)} style={actionStyle}>Excel</button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ marginTop: 10 }}>
              <label style={{ display: "grid", gap: 4, maxWidth: 220, color: OWNER_TEXT, fontSize: 11, fontWeight: 800 }}>
                Month
                <input aria-label="Day Close month" type="month" value={month} onChange={(event) => setMonth(event.target.value)} style={fieldStyle} />
              </label>
              <div style={{ ...cardStyle, marginTop: 10, borderColor: OWNER_ORANGE }}>
                <strong style={{ color: "#FDBA74" }}>Monthly Totals Summary · {monthLabel}</strong>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 8, marginTop: 9, fontSize: 12 }}>
                  <span>Total Bikri: <strong>{formatRupees(monthTotals.bikri)}</strong></span>
                  <span>Cash Sales: <strong>{formatRupees(monthTotals.cash)}</strong></span>
                  <span>UPI Sales: <strong>{formatRupees(monthTotals.upi)}</strong></span>
                  <span>Total Kharcha: <strong>{formatRupees(monthTotals.kharcha)}</strong></span>
                  <span>Total Cash Out: <strong>{formatRupees(monthTotals.cashOut)}</strong></span>
                  <span>Net Fark: <strong>{formatRupees(monthTotals.fark)}</strong></span>
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "9px 0" }}>
                <button type="button" onClick={() => { const popup = window.open(`https://wa.me/?text=${encodeURIComponent(monthMessage())}`, "_blank"); if (!popup) setActionError("WhatsApp could not be opened; allow pop-ups and try again."); }} style={actionStyle}>WhatsApp</button>
                <button type="button" onClick={() => printReport(monthRecords, `Month-wise · ${monthLabel}`, true)} style={actionStyle}>PDF / Print</button>
                <button type="button" onClick={() => exportRecords(monthRecords, `eat-park-day-close-${month}.csv`)} style={actionStyle}>Excel</button>
              </div>
              <div style={{ display: "grid", gap: 7 }}>
                {monthRecords.length === 0 && <div style={{ ...cardStyle, color: OWNER_MUTED }}>No Day Close records found for {monthLabel}.</div>}
                {monthRecords.map((record) => {
                  const sales = closeSales(record);
                  return (
                    <div key={record.id} role="button" tabIndex={0} onClick={() => selectDay(record.date)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") selectDay(record.date); }} style={{ ...cardStyle, cursor: "pointer", padding: 11 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                        <strong style={{ color: "#FDBA74" }}>{record.date}</strong>
                        <span>Bikri {formatRupees(sales.bikri)} · Kharcha {formatRupees(record.expenses)} · Fark {formatRupees(record.fark ?? record.cashDiff)}</span>
                      </div>
                      <div style={{ color: OWNER_MUTED, fontSize: 11, marginTop: 4 }}>Cash {formatRupees(sales.cash)} · UPI {formatRupees(sales.upi)} · Card {formatRupees(sales.card)} · Due {formatRupees(sales.due)} · Cash Out {formatRupees(record.cashOut)}</div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }} onClick={(event) => event.stopPropagation()}>
                        <button type="button" onClick={() => shareRecord(record)} style={actionStyle}>WhatsApp</button>
                        <button type="button" onClick={() => printReport([record], `Day-wise · ${record.date}`)} style={actionStyle}>PDF / Print</button>
                        <button type="button" onClick={() => exportRecords([record], `eat-park-day-close-${record.date}.csv`)} style={actionStyle}>Excel</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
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
            <div style={{ color: "#FDBA74", fontWeight: 900, fontSize: 18 }}>Audit Trail</div>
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
          <label style={{ fontSize: 11, fontWeight: 800, color: OWNER_TEXT }}>Monthly fixed costs (rent + utilities + misc)
            <input type="number" min="0" step="0.01" value={monthlyFixed} onChange={(event) => { setMonthlyFixed(event.target.value); persist(FIXED_COST_STORAGE_KEY, event.target.value); }} style={{ ...fieldStyle, marginTop: 4 }} />
          </label>
          <label style={{ fontSize: 11, fontWeight: 800, color: OWNER_TEXT }}>Today's salaries / payroll (₹)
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

function HappyHourPanel({ menu }) {
  const [offer, setOffer] = useState(DEFAULT_HAPPY_HOUR_OFFER);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState("");
  const categories = [...new Set((menu || []).map(item => String(item.category || "").trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));

  useEffect(() => {
    let active = true;
    const unsubscribe = onSnapshot(doc(db, "settings", "happyHour"), snapshot => {
      if (!active) return;
      setOffer(normalizeHappyHourOffer(snapshot.exists() ? snapshot.data() : null));
      setLoadError("");
    }, error => {
      console.error("Happy Hour settings load failed:", error);
      if (active) setLoadError(`Happy Hour settings unavailable: ${error.message || "permission or network error"}`);
    });
    return () => { active = false; unsubscribe(); };
  }, []);

  const toggleCategory = category => {
    setOffer(previous => ({
      ...previous,
      categories: previous.categories.includes(category)
        ? previous.categories.filter(value => value !== category)
        : [...previous.categories, category],
    }));
  };

  const save = async () => {
    if (saving) return;
    const percent = Number(offer.percent);
    if (!Number.isFinite(percent) || percent < 1 || percent > 100) {
      setSaveError("Enter a discount percentage from 1 to 100.");
      return;
    }
    setSaving(true);
    setSaveError("");
    setSaved("");
    try {
      const next = normalizeHappyHourOffer({ ...offer, percent });
      await setDoc(doc(db, "settings", "happyHour"), {
        ...next,
        startTime: "12:00",
        endTime: "16:00",
        updatedAt: Date.now(),
        updatedBy: auth.currentUser?.uid || "",
      });
      setOffer(next);
      setSaved("Happy Hour settings saved.");
    } catch (error) {
      console.error("Happy Hour settings save failed:", error);
      setSaveError(`Happy Hour settings could not be saved: ${error.message || "permission or network error"}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section style={{ ...cardStyle, display: "grid", gap: 10 }}>
      <div>
        <div style={{ color: "#FDBA74", fontWeight: 900, fontSize: 18 }}>Happy Hour Offers · 12 PM–4 PM</div>
        <div style={{ color: OWNER_MUTED, fontSize: 11, marginTop: 4 }}>The offer is hidden outside these India-local hours. It applies to the whole bill when a selected category is present.</div>
      </div>
      {loadError && <div role="alert" style={{ color: "#FCA5A5", fontSize: 12 }}>{loadError}</div>}
      <label style={{ display: "flex", alignItems: "center", gap: 8, color: OWNER_TEXT, fontSize: 12, fontWeight: 800 }}>
        <input aria-label="Enable Happy Hour offers" type="checkbox" checked={offer.enabled} onChange={event => setOffer(previous => ({ ...previous, enabled: event.target.checked }))} />
        Enable automatic daytime offer
      </label>
      <label style={{ display: "grid", gap: 4, maxWidth: 240, color: OWNER_TEXT, fontSize: 11, fontWeight: 800 }}>
        Discount percentage
        <input aria-label="Happy Hour discount percentage" type="number" min="1" max="100" step="1" value={offer.percent} onChange={event => setOffer(previous => ({ ...previous, percent: event.target.value }))} style={fieldStyle} />
      </label>
      {categories.length > 0 && (
        <fieldset style={{ margin: 0, padding: 10, border: "1px solid #493326", borderRadius: 9 }}>
          <legend style={{ color: OWNER_TEXT, fontSize: 11, fontWeight: 800 }}>Eligible categories (none = all)</legend>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 14px" }}>
            {categories.map(category => (
              <label key={category} style={{ display: "flex", alignItems: "center", gap: 5, color: OWNER_TEXT, fontSize: 11 }}>
                <input type="checkbox" checked={offer.categories.includes(category)} onChange={() => toggleCategory(category)} />
                {category}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <button type="button" disabled={saving} onClick={save} style={{ ...actionStyle, background: OWNER_ORANGE, color: OWNER_DARK, opacity: saving ? 0.6 : 1 }}>
          {saving ? "Saving…" : "Save Happy Hour Offer"}
        </button>
        {saved && <span role="status" style={{ color: "#86EFAC", fontSize: 11 }}>{saved}</span>}
        {saveError && <span role="alert" style={{ color: "#FCA5A5", fontSize: 11 }}>{saveError}</span>}
      </div>
    </section>
  );
}

function BackupPanel({ onExport, busy, status, error }) {
  return (
    <div style={cardStyle}>
      <div style={{ color: "#FDBA74", fontWeight: 900, fontSize: 18 }}>One-Click Backup Export</div>
      <div style={{ color: OWNER_MUTED, fontSize: 12, marginTop: 5 }}>Downloads browser-generated JSON and CSV exports for orders, menu, inventory, inventory history, vendors, attendance, and expenses.</div>
      <button type="button" disabled={busy} onClick={onExport} style={{ ...actionStyle, marginTop: 14, background: OWNER_ORANGE, color: OWNER_DARK, opacity: busy ? 0.6 : 1 }}>
        {busy ? "Preparing backup…" : "⬇ Export JSON + CSV"}
      </button>
      {status && <div role="status" style={{ color: "#86EFAC", fontSize: 12, marginTop: 10 }}>{status}</div>}
      {error && <div role="alert" style={{ color: "#FCA5A5", fontSize: 12, marginTop: 10 }}>{error}</div>}
    </div>
  );
}

function OwnerFinanceToolsInner({ menu = [], orders = [] }) {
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
      const [ordersSnap, menuSnap, inventorySnap, inventoryHistorySnap, vendorsSnap, attendanceSnap, expensesSnap] = await Promise.all([
        getDocs(collection(db, "orders")),
        getDoc(doc(db, "settings", "menu")),
        getDocs(collection(db, "inventory")),
        getDocs(collection(db, "inventoryHistory")),
        getDocs(collection(db, "vendors")),
        getDocs(collection(db, "attendance")),
        getDocs(collection(db, "expenses")),
      ]);
      const data = {
        exportedAt: new Date().toISOString(),
        orders: rowsFromSnapshot(ordersSnap),
        menu: menuSnap.exists() ? (menuSnap.data().items || menuSnap.data()) : [],
        inventory: rowsFromSnapshot(inventorySnap),
        inventoryHistory: rowsFromSnapshot(inventoryHistorySnap),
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

  const menuForTools = menu.length ? menu : storedMenu;

  return (
    <div style={{ display: "grid", gap: 14, paddingBottom: 96 }}>
      <HappyHourPanel menu={menuForTools} />
      <FeatureErrorBoundary label="Anti-fraud monitor">
        <AuditObserver threshold={threshold} onError={setWriteError} />
      </FeatureErrorBoundary>
      {auditWriteError && <div role="alert" style={{ color: "#FCA5A5", fontSize: 12 }}>{auditWriteError}</div>}
      <section style={{ display: "grid", gap: 10 }}>
        <h2 style={{ margin: 0, color: "#FDBA74", fontSize: 18, fontWeight: 900 }}>Break-Even &amp; Daily Sales Target</h2>
        <FeatureErrorBoundary label="Break-even screen">
          <BreakEvenPanel menu={menuForTools} menuLoadError={menuLoadError} dailyOrders={dailyOrders.length || !orderLoadError ? dailyOrders : orders} />
        </FeatureErrorBoundary>
      </section>
      <section style={{ display: "grid", gap: 10 }}>
        <h2 style={{ margin: 0, color: "#FDBA74", fontSize: 18, fontWeight: 900 }}>Audit Trail</h2>
        <FeatureErrorBoundary label="Audit log view">
          <AuditTrailPanel threshold={threshold} onThresholdChange={setThreshold} auditRows={auditRows} auditError={auditError} staffRows={staffRows} staffLoadError={staffLoadError} />
        </FeatureErrorBoundary>
      </section>
      <section style={{ display: "grid", gap: 10 }}>
        <h2 style={{ margin: 0, color: "#FDBA74", fontSize: 18, fontWeight: 900 }}>Backup Now</h2>
        <FeatureErrorBoundary label="Backup exporter">
          <BackupPanel onExport={exportBackup} busy={backupBusy} status={backupStatus} error={backupError} />
        </FeatureErrorBoundary>
      </section>
    </div>
  );
}

export default function OwnerFinanceTools(props) {
  return (
    <FeatureErrorBoundary label="Owner finance tools">
      <OwnerFinanceToolsInner {...props} />
    </FeatureErrorBoundary>
  );
}
