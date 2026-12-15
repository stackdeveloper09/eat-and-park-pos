import { cashReconciliation, dayCloseFigures, toLocalDateKey } from "./dayCloseMath";

export const OWNER_FIXED_COST_STORAGE_KEY = "eatpark_owner_monthly_fixed_cost";
export const OWNER_PAYROLL_STORAGE_KEY = "eatpark_owner_daily_payroll";
export const OWNER_CASH_COUNT_STORAGE_KEY = "eatpark_owner_day_close_cash";

function storedNumber(storage, key) {
  try {
    const raw = storage.getItem(key);
    const value = raw == null ? 0 : Number(JSON.parse(raw));
    return Number.isFinite(value) ? Math.max(0, value) : 0;
  } catch (error) {
    console.warn(`Could not read ${key}:`, error);
    return 0;
  }
}

export function readDailyBreakEvenTarget(storage = window.localStorage) {
  return storedNumber(storage, OWNER_FIXED_COST_STORAGE_KEY) / 30
    + storedNumber(storage, OWNER_PAYROLL_STORAGE_KEY);
}

export function readPhysicalCashCount(date, storage = window.localStorage) {
  try {
    return storage.getItem(`${OWNER_CASH_COUNT_STORAGE_KEY}_${date}`) ?? "";
  } catch (error) {
    console.warn("Could not read saved physical cash count:", error);
    return "";
  }
}

function formatRupees(value) {
  return `₹${(Number(value) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function auditTime(entry) {
  return entry?.timestamp ?? entry?.at ?? entry?.createdAt;
}

export function buildOwnerHealthReport({
  date,
  orders = [],
  expenses = [],
  breakEvenTarget = 0,
  openingCash = 0,
  countedCash = "",
  cashOut = 0,
  lowStockCount = 0,
  auditRows = [],
  generatedAt = Date.now(),
  generatedBy = "",
}) {
  const figures = dayCloseFigures(orders, expenses, date);
  const drawer = cashReconciliation(figures, openingCash, countedCash, cashOut);
  const target = Math.max(0, Number(breakEvenTarget) || 0);
  const shortBy = Math.max(0, target - figures.sales.bikri);
  const orderById = new Map((orders || []).map(order => [String(order.id || ""), order]));
  const todaysAudit = (auditRows || []).filter(entry => toLocalDateKey(auditTime(entry)) === date);
  const adminPostPaidOrderEdits = todaysAudit.filter(entry => (
    entry.action === "order_edited"
    && String(entry.beforePaymentStatus || "").toLowerCase() === "paid"
    && orderById.has(String(entry.orderId || ""))
  )).length;
  const cancelledOrVoidItems = todaysAudit.filter(entry => (
    ["order_cancelled", "order_deleted", "item_void_after_kot", "order_removed_after_kot"].includes(entry.action)
  )).length;
  const counted = drawer.counted == null ? "Not counted" : formatRupees(drawer.counted);
  const variance = drawer.fark == null ? "Pending" : formatRupees(drawer.fark);
  const message = [
    "Eat & Park Restaurant, Arrah",
    `Date: ${date} | Total Bikri: ${formatRupees(figures.sales.bikri)} | Daily Break-Even: ${formatRupees(target)} — ${shortBy > 0 ? `SHORT by ${formatRupees(shortBy)}` : "HIT"}`,
    `Payment Split: Cash ${formatRupees(figures.sales.cash)} | UPI ${formatRupees(figures.sales.upi)} | Due ${formatRupees(figures.sales.due)}`,
    `Total Kharcha: ${formatRupees(figures.totalKharcha)} | Net Profit: ${formatRupees(figures.netProfit)}`,
    `Drawer Status: System Cash ${formatRupees(drawer.systemCash)} | Counted ${counted} | Cash Out ${formatRupees(cashOut)} | Fark ${variance}`,
    `Risk & Anomaly: Admin post-paid edits ${adminPostPaidOrderEdits} | cancelled/void items ${cancelledOrVoidItems} | low-stock kitchen items ${Math.max(0, Number(lowStockCount) || 0)}`,
  ].join("\n");

  return {
    date,
    restaurant: "Eat & Park Restaurant, Arrah",
    generatedAt,
    generatedBy,
    sales: {
      total: figures.sales.bikri,
      cash: figures.sales.cash,
      upi: figures.sales.upi,
      due: figures.sales.due,
    },
    breakEven: {
      target,
      hit: shortBy === 0,
      shortBy,
    },
    expenses: {
      total: figures.totalKharcha,
      cash: figures.cashKharcha,
      upi: figures.upiKharcha,
    },
    netProfit: figures.netProfit,
    drawer: {
      systemCash: drawer.systemCash,
      countedCash: drawer.counted,
      cashOut: Number(cashOut) || 0,
      variance: drawer.fark,
    },
    risk: {
      adminPostPaidOrderEdits,
      cancelledOrVoidItems,
      lowStockKitchenItems: Math.max(0, Number(lowStockCount) || 0),
    },
    message,
  };
}
