import { useEffect, useRef, useState } from "react";
import { collection, doc, onSnapshot, runTransaction, setDoc } from "firebase/firestore";
import { db } from "../firebase";
import { calculateVendorDue, getConfirmedVendorPayments } from "./vendorLedger";

export const PROFIT_LOSS_SETTINGS_KEY = "staff_profit_loss_settings";
export const PROFIT_LOSS_SETTINGS_REF = doc(db, "settings", "profitLoss");
export const OPERATING_EXPENSE_CATEGORIES = [
  "Gas / Coyla",
  "Bijli / Pani",
  "Local Sabzi / Bazar (Cash)",
  "Packing",
  "Repair",
  "Marketing",
  "Anya",
];
export const DEFAULT_PROFIT_LOSS_SETTINGS = {
  restaurantRent: 28000,
  roomRent: 5000,
  miscellaneousCost: 0,
  foodCostPercent: 35,
  defaultFoodCostPercent: 35,
  onlineCommissionPercent: 0,
  foodCostMode: "recipe",
  manualDailyTarget: 0,
  manualStaffSalaryEnabled: false,
  manualStaffSalary: 0,
};

const readLocalSettings = () => {
  try {
    const saved = JSON.parse(window.localStorage.getItem(PROFIT_LOSS_SETTINGS_KEY) || "{}");
    return { ...DEFAULT_PROFIT_LOSS_SETTINGS, ...saved };
  } catch {
    return DEFAULT_PROFIT_LOSS_SETTINGS;
  }
};

const toMillis = (value) => {
  if (typeof value === "number") return value;
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (typeof value?.seconds === "number") return value.seconds * 1000;
  return Number(value) || 0;
};

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const istDateParts = (timestamp) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(timestamp));
  return Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]));
};

const dateKeyFromTimestamp = (timestamp) => {
  const { year, month, day } = istDateParts(timestamp);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

export const getIndiaDateKey = dateKeyFromTimestamp;

export function getAccountingCycle(now, offset = 0) {
  const today = istDateParts(now);
  const currentMonthIndex = today.year * 12 + today.month - 1;
  const startMonthIndex = currentMonthIndex - (today.day <= 12 ? 1 : 0) + offset;
  const startYear = Math.floor(startMonthIndex / 12);
  const startMonth = startMonthIndex - startYear * 12 + 1;
  const endMonthIndex = startMonthIndex + 1;
  const endYear = Math.floor(endMonthIndex / 12);
  const endMonth = endMonthIndex - endYear * 12 + 1;
  const nextMonthIndex = endMonthIndex + 1;
  const nextYear = Math.floor(nextMonthIndex / 12);
  const nextMonth = nextMonthIndex - nextYear * 12 + 1;
  const startKey = `${startYear}-${String(startMonth).padStart(2, "0")}-13`;
  const endKey = `${endYear}-${String(endMonth).padStart(2, "0")}-12`;
  const nextStartKey = `${nextYear}-${String(nextMonth).padStart(2, "0")}-13`;
  const startDay = Date.UTC(startYear, startMonth - 1, 13) / DAY_MS;
  const endDay = Date.UTC(endYear, endMonth - 1, 12) / DAY_MS;
  const totalCycleDays = endDay - startDay + 1;
  const startAt = Date.UTC(startYear, startMonth - 1, 13) - IST_OFFSET_MS;
  const endAtExclusive = Date.UTC(endYear, endMonth - 1, 13) - IST_OFFSET_MS;
  const todayDay = Date.UTC(today.year, today.month - 1, today.day) / DAY_MS;
  const daysElapsed = offset < 0
    ? totalCycleDays
    : Math.min(totalCycleDays, Math.max(0, todayDay - startDay + 1));
  const dateLabel = (key) => {
    const [year, month, day] = key.split("-").map(Number);
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "UTC",
      day: "numeric",
      month: "short",
    }).format(new Date(Date.UTC(year, month - 1, day)));
  };

  return {
    offset,
    startKey,
    endKey,
    nextStartKey,
    startAt,
    endAtExclusive,
    totalCycleDays,
    daysElapsed,
    remainingDays: Math.max(0, totalCycleDays - daysElapsed),
    label: `${dateLabel(startKey)} – ${dateLabel(endKey)}`,
  };
}

const entryDateKey = (entry, preferredFields = ["date"]) => {
  for (const field of preferredFields) {
    const value = entry?.[field];
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
    const timestamp = toMillis(value);
    if (timestamp > 0) return dateKeyFromTimestamp(timestamp);
  }
  const createdAt = toMillis(entry?.createdAt);
  return createdAt > 0 ? dateKeyFromTimestamp(createdAt) : "";
};

const entryInCycle = (entry, cycle, preferredFields, throughKey = cycle.endKey) => {
  const dateKey = entryDateKey(entry, preferredFields);
  return dateKey >= cycle.startKey && dateKey <= throughKey;
};

const staffSalary = (member) => {
  const salary = Number(member?.monthlySalary ?? member?.salary ?? member?.monthlySalaryValue ?? 0);
  return Number.isFinite(salary) && salary > 0 ? salary : 0;
};

const activeOrderForCost = (order) => order.status !== "cancelled" && order.status !== "deleted"
  && order.status !== "voided" && order.deleted !== true && order.isDeleted !== true && !order.deletedAt;

const receivedRequirement = (entry) => ["received", "partial"].includes(String(entry.status || "").toLowerCase())
  || (String(entry.status || "").toLowerCase() === "approved" && entry.receiptRequired !== true);

const requirementAmount = (entry) => {
  const amount = Number(entry.receivedAmount ?? entry.amount);
  if (Number.isFinite(amount) && amount >= 0) return amount;
  const items = Array.isArray(entry.receivedItems) ? entry.receivedItems : Array.isArray(entry.items) ? entry.items : [];
  return items.reduce((total, item) => {
    const lineAmount = Number(item.total ?? (Number(item.quantity) * Number(item.unitPrice)));
    return total + (Number.isFinite(lineAmount) && lineAmount > 0 ? lineAmount : 0);
  }, 0);
};

const firstAmount = (...values) => {
  for (const value of values) {
    if (value === null || value === undefined || value === "") continue;
    const amount = Number(value);
    if (Number.isFinite(amount) && amount >= 0) return amount;
  }
  return null;
};

const isOnlinePlatformOrder = (order) => {
  if (order?.isOnlinePlatformOrder === true || order?.onlinePlatformOrder === true) return true;
  const platform = [
    order?.platform,
    order?.onlinePlatform,
    order?.deliveryPlatform,
    order?.deliveryPartner,
    order?.salesChannel,
    order?.orderSource,
    order?.channel,
    order?.source,
  ].filter(Boolean).join(" ").toLowerCase();
  return /zomato|swiggy|uber\s*eats|foodpanda|third.?party|online.?platform/.test(platform);
};

export function getOrderSalesBreakdown(order, onlineCommissionPercent = 0) {
  const finalTotal = firstAmount(order?.finalTotal, order?.grandTotal, order?.total) || 0;
  const subtotal = firstAmount(order?.subtotal, order?.subTotal);
  const cashDiscount = firstAmount(order?.cashDiscount) || 0;
  const settleDiscount = firstAmount(order?.settleDiscount) || 0;
  const storedBillDiscount = firstAmount(order?.billDiscount, order?.discountAmount);
  const legacyDiscountPercent = Number(order?.discount);
  const hasLegacyDiscountPercent = Number.isFinite(legacyDiscountPercent)
    && legacyDiscountPercent > 0 && legacyDiscountPercent <= 100;
  const taxRate = Number(order?.gstRate);
  const inferredTaxable = Math.max(0, finalTotal + cashDiscount + settleDiscount)
    / (Number.isFinite(taxRate) && taxRate > 0 ? 1 + taxRate / 100 : 1);
  const inferredSubtotal = hasLegacyDiscountPercent && legacyDiscountPercent < 100
    ? inferredTaxable / (1 - legacyDiscountPercent / 100)
    : inferredTaxable;
  const billDiscount = storedBillDiscount ?? (
    hasLegacyDiscountPercent
      ? (subtotal ?? inferredSubtotal) * legacyDiscountPercent / 100
      : 0
  );
  const discounts = billDiscount + cashDiscount + settleDiscount;
  const explicitTax = firstAmount(order?.gstAmount);
  const splitTax = firstAmount(order?.cgst) !== null || firstAmount(order?.sgst) !== null
    ? (firstAmount(order?.cgst) || 0) + (firstAmount(order?.sgst) || 0)
    : null;
  const rate = taxRate;
  const gstCollected = explicitTax ?? splitTax ?? (
    Number.isFinite(rate) && rate > 0
      ? subtotal !== null
        ? Math.max(0, subtotal - billDiscount) * rate / 100
        : Math.max(0, finalTotal + cashDiscount + settleDiscount) * rate / (100 + rate)
      : 0
  );
  const grossSales = subtotal !== null ? subtotal + gstCollected : finalTotal + discounts;
  const storedCommission = firstAmount(
    order?.onlineCommissionAmount,
    order?.platformCommissionAmount,
    order?.commissionAmount
  );
  const configuredRate = Math.min(100, Math.max(0, Number(onlineCommissionPercent) || 0));
  const commissionRate = firstAmount(order?.onlineCommissionPercent, order?.platformCommissionPercent);
  const onlineCommission = storedCommission ?? (
    isOnlinePlatformOrder(order)
      ? Math.max(0, grossSales - discounts - gstCollected) * (commissionRate ?? configuredRate) / 100
      : 0
  );
  return {
    grossSales,
    discounts,
    gstCollected,
    onlineCommission,
    netSales: Math.max(0, grossSales - discounts - gstCollected - onlineCommission),
  };
}

const orderFoodCost = (order, fallbackPercent, onlineCommissionPercent = 0) => {
  const savedCost = Number(order.calculatedFoodCost);
  if (order.calculatedFoodCost !== null && order.calculatedFoodCost !== undefined
    && Number.isFinite(savedCost) && savedCost >= 0) return savedCost;
  return getOrderSalesBreakdown(order, onlineCommissionPercent).netSales * fallbackPercent / 100;
};

const orderFoodCostAt = (order) => toMillis(order.calculatedFoodCostAt || order.createdAt);

const materialStock = (item) => {
  const quantity = Number(item.currentStock ?? item.expectedQty ?? 0);
  const unitCost = Number(item.unitCost);
  return Number.isFinite(quantity) && quantity > 0 && Number.isFinite(unitCost) && unitCost >= 0
    ? quantity * unitCost
    : 0;
};

const isUnpricedStockItem = (item) => {
  const quantity = Number(item.currentStock ?? item.expectedQty ?? 0);
  const unitCost = Number(item.unitCost);
  return Number.isFinite(quantity) && quantity > 0
    && (!Number.isFinite(unitCost) || unitCost <= 0);
};

const cycleExpensesFromSettings = (settings, cycle, throughKey) => {
  const entries = settings.cycleOperatingExpenses?.[cycle.startKey];
  if (!Array.isArray(entries)) return [];
  return entries.filter((entry) => entryInCycle(entry, cycle, ["date"], throughKey));
};

const totalExpenseAmount = (entries) => entries.reduce(
  (sum, entry) => sum + Math.max(0, Number(entry.amount) || 0),
  0
);

const isLocalMarketExpense = (entry) => entry.category === "Local Sabzi / Bazar (Cash)";

export function calculateProfitLossData(
  settings,
  staff,
  orders,
  now,
  vendorRequirements = [],
  inventoryItems = [],
  stockSnapshots = null,
  cycleOffset = 0,
  advances = [],
  legacyAdvances = [],
  vendorPayments = [],
  vendorPaymentRequests = [],
  expenses = [],
  vendors = [],
  operatingExpenses = [],
  samanItems = [],
) {
  const cycle = getAccountingCycle(now, cycleOffset);
  const throughKey = cycle.offset === 0 ? dateKeyFromTimestamp(now) : cycle.endKey;
  const stockSnapshot = stockSnapshots?.[cycle.startKey] || null;
  const cycleClosingSnapshot = stockSnapshots?.[cycle.nextStartKey] || null;
  const activeStaff = staff.filter((member) => member.active !== false);
  const activeStaffSalary = activeStaff.reduce((total, member) => total + staffSalary(member), 0);
  const monthlyStaffSalary = settings.manualStaffSalaryEnabled
    ? Math.max(0, Number(settings.manualStaffSalary) || 0)
    : activeStaffSalary;
  const totalFixedCost =
    Math.max(0, Number(settings.restaurantRent) || 0) +
    Math.max(0, Number(settings.roomRent) || 0) +
    monthlyStaffSalary +
    Math.max(0, Number(settings.miscellaneousCost) || 0);
  const foodCostPercent = Math.min(100, Math.max(0, Number(settings.foodCostPercent) || 0));
  const onlineCommissionPercent = Math.min(100, Math.max(0, Number(settings.onlineCommissionPercent) || 0));
  const grossMarginRatio = 1 - foodCostPercent / 100;
  const monthlyBreakEvenSales = grossMarginRatio > 0 ? totalFixedCost / grossMarginRatio : null;
  const dailyBreakEvenTarget = monthlyBreakEvenSales === null ? null : Math.round(monthlyBreakEvenSales / 30);
  const manualTargetValue = Number(settings.manualDailyTarget);
  const manualDailyTarget = Number.isFinite(manualTargetValue) && manualTargetValue > 0
    ? Math.round(manualTargetValue)
    : null;

  const today = istDateParts(now);
  const startOfToday = Date.UTC(today.year, today.month - 1, today.day) - IST_OFFSET_MS;
  const cycleOrders = orders.filter((order) => {
    const createdAt = toMillis(order.createdAt);
    return createdAt >= cycle.startAt
      && createdAt < cycle.endAtExclusive
      && (cycle.offset !== 0 || createdAt <= now)
      && activeOrderForCost(order);
  });
  const sumSales = (list, key) => list.reduce(
    (sum, order) => sum + getOrderSalesBreakdown(order, onlineCommissionPercent)[key],
    0
  );
  const todayOrders = orders.filter((order) => {
    const createdAt = toMillis(order.createdAt);
    return createdAt >= startOfToday && createdAt <= now && activeOrderForCost(order);
  });
  const orderSales = {
    grossSales: sumSales(cycleOrders, "grossSales"),
    discounts: sumSales(cycleOrders, "discounts"),
    gstCollected: sumSales(cycleOrders, "gstCollected"),
    onlineCommission: sumSales(cycleOrders, "onlineCommission"),
    netSales: sumSales(cycleOrders, "netSales"),
    grossSalesToday: sumSales(todayOrders, "grossSales"),
    netSalesToday: sumSales(todayOrders, "netSales"),
  };
  const sales = {
    today: orderSales.grossSalesToday,
    netToday: orderSales.netSalesToday,
    cycleToDate: orderSales.netSales,
    grossCycleToDate: orderSales.grossSales,
  };
  sales.monthToDate = sales.cycleToDate;
  const defaultFoodCostPercent = Math.min(100, Math.max(0, Number(settings.defaultFoodCostPercent ?? settings.foodCostPercent) || 0));
  const theoreticalRecipeCostCycleToDate = cycleOrders.reduce(
    (sum, order) => sum + orderFoodCost(order, defaultFoodCostPercent, onlineCommissionPercent),
    0
  );
  const receivedRequirements = vendorRequirements.filter((entry) => {
    return receivedRequirement(entry) && entryInCycle(entry, cycle, ["receivedDate", "receivedAt", "createdAt"], throughKey);
  });
  const vendorSpendCycleToDate = receivedRequirements.reduce((sum, entry) => sum + requirementAmount(entry), 0);
  const baselineAt = toMillis(stockSnapshot?.capturedAt);
  const baselineReady = baselineAt > 0 && (cycleOffset === 0 || toMillis(cycleClosingSnapshot?.capturedAt) > 0);
  const vendorSpendSinceBaseline = baselineReady
    ? receivedRequirements.filter((entry) => toMillis(entry.receivedAt || entry.createdAt) >= baselineAt)
      .reduce((sum, entry) => sum + requirementAmount(entry), 0)
    : 0;
  const recipeCostSinceBaseline = baselineReady
    ? cycleOrders.filter((order) => orderFoodCostAt(order) >= baselineAt)
      .reduce((sum, order) => sum + orderFoodCost(order, defaultFoodCostPercent, onlineCommissionPercent), 0)
    : 0;
  const inventoryValueItems = samanItems.length > 0 ? samanItems : inventoryItems;
  const currentInventoryValue = inventoryValueItems.reduce((sum, item) => sum + materialStock(item), 0);
  const unpricedSamanCount = samanItems.filter(isUnpricedStockItem).length;
  const periodEndingInventoryValue = cycleOffset < 0
    ? Number(cycleClosingSnapshot?.openingValue)
    : currentInventoryValue;
  const inventoryValueChange = baselineReady && Number.isFinite(periodEndingInventoryValue)
    ? periodEndingInventoryValue - (Number(stockSnapshot.openingValue) || 0)
    : 0;
  const selectedOperatingExpenses = (operatingExpenses.length
    ? operatingExpenses
    : cycleExpensesFromSettings(settings, cycle, throughKey))
    .filter((entry) => entryInCycle(entry, cycle, ["date"], throughKey));
  const localMarketSpend = totalExpenseAmount(selectedOperatingExpenses.filter(isLocalMarketExpense));
  const localMarketSpendSinceBaseline = baselineReady
    ? totalExpenseAmount(selectedOperatingExpenses.filter((entry) => isLocalMarketExpense(entry)
      && toMillis(entry.createdAt) >= baselineAt))
    : 0;
  const rawMaterialSpendCycleToDate = vendorSpendCycleToDate + localMarketSpend;
  const rawMaterialSpendSinceBaseline = vendorSpendSinceBaseline + localMarketSpendSinceBaseline;
  const varianceSinceBaseline = rawMaterialSpendSinceBaseline - (recipeCostSinceBaseline + inventoryValueChange);
  const variancePercent = rawMaterialSpendSinceBaseline > 0
    ? varianceSinceBaseline / rawMaterialSpendSinceBaseline * 100
    : null;
  const elapsedDays = cycle.daysElapsed;
  const remainingDays = cycle.remainingDays;
  const averageDailySales = sales.cycleToDate / Math.max(1, elapsedDays);
  const projectedCycleSales = averageDailySales * cycle.totalCycleDays;
  const cycleFixedCost = totalFixedCost * cycle.totalCycleDays / 30;
  const foodCostMode = settings.foodCostMode === "vendor" ? "vendor" : "recipe";
  const nonFoodOperatingExpenses = selectedOperatingExpenses.filter((entry) => !isLocalMarketExpense(entry));
  const operatingExpensesCycleToDate = totalExpenseAmount(selectedOperatingExpenses);
  const nonFoodOperatingExpensesCycleToDate = totalExpenseAmount(nonFoodOperatingExpenses);
  const projectedOperatingExpenses = nonFoodOperatingExpensesCycleToDate
    / Math.max(1, elapsedDays) * cycle.totalCycleDays;
  const vendorSpendCyclePayments = getConfirmedVendorPayments(vendorPayments, vendorPaymentRequests)
    .filter((payment) => entryInCycle(payment, cycle, ["date"], throughKey))
    .reduce((sum, payment) => sum + Math.max(0, Number(payment.amount) || 0), 0);
  const staffAdvancesPaid = [...advances, ...legacyAdvances]
    .filter((advance) => String(advance.status || "").toLowerCase() === "approved"
      && entryInCycle(advance, cycle, ["date"], throughKey))
    .reduce((sum, advance) => sum + Math.max(0, Number(advance.amount) || 0), 0);
  const fixedExpensesEstimated = (
    Math.max(0, Number(settings.restaurantRent) || 0)
    + Math.max(0, Number(settings.roomRent) || 0)
    + Math.max(0, Number(settings.miscellaneousCost) || 0)
  ) * cycle.totalCycleDays / 30;
  const isVendorPaymentExpense = (entry) => String(entry.category || "").trim().toLowerCase() === "vendor payment"
    || String(entry.sourceId || "").startsWith("vendor-payment-");
  const isFixedCostExpense = (entry) => /rent|misc/.test(String(entry.category || "").toLowerCase());
  const otherCashExpenses = expenses
    .filter((entry) => entryInCycle(entry, cycle, ["date"], throughKey)
      && String(entry.mode || "cash").toLowerCase() !== "credit"
      && !isVendorPaymentExpense(entry)
      && !isFixedCostExpense(entry))
    .reduce((sum, entry) => sum + Math.max(0, Number(entry.amount) || 0), 0);
  const remainingStaffSalaryPayable = Math.max(0, monthlyStaffSalary - staffAdvancesPaid);
  const actualCashBalance = sales.cycleToDate
    - vendorSpendCyclePayments
    - staffAdvancesPaid
    - fixedExpensesEstimated
    - otherCashExpenses
    - operatingExpensesCycleToDate;
  const vendorFoodSpendCycleToDate = rawMaterialSpendCycleToDate;
  const actualFoodCostCycleToDate = foodCostMode === "vendor"
    ? vendorFoodSpendCycleToDate
    : theoreticalRecipeCostCycleToDate;
  const projectedFoodCost = foodCostMode === "vendor"
    ? vendorFoodSpendCycleToDate / Math.max(1, elapsedDays) * cycle.totalCycleDays
    : sales.cycleToDate > 0
      ? theoreticalRecipeCostCycleToDate / sales.cycleToDate * projectedCycleSales
      : projectedCycleSales * defaultFoodCostPercent / 100;
  const projectedNet = projectedCycleSales - projectedFoodCost - cycleFixedCost - projectedOperatingExpenses;
  const cycleBreakEvenSales = grossMarginRatio <= 0
    ? null
    : (cycleFixedCost + projectedOperatingExpenses) / grossMarginRatio;
  const remainingDailyTarget = cycleBreakEvenSales === null || remainingDays === 0
    ? null
    : Math.max(0, Math.round((cycleBreakEvenSales - sales.cycleToDate) / remainingDays));
  const platformVendorIds = new Set([
    ...vendors.map((vendor) => vendor.id),
    ...expenses.map((entry) => entry.vendorId),
    ...vendorRequirements.map((entry) => entry.vendorId),
    ...vendorPayments.map((entry) => entry.vendorId),
  ].filter(Boolean));
  const pendingVendorUdhaari = [...platformVendorIds].reduce((total, vendorId) => {
    const vendor = vendors.find((entry) => entry.id === vendorId) || {};
    const vendorDue = calculateVendorDue({
      openingDue: vendor.openingDue,
      expenses: expenses.filter((entry) => entry.vendorId === vendorId),
      requirements: vendorRequirements.filter((entry) => entry.vendorId === vendorId),
      payments: vendorPayments.filter((entry) => entry.vendorId === vendorId),
      paymentRequests: vendorPaymentRequests,
    });
    return total + Math.max(0, vendorDue);
  }, 0);
  const simulatorFoodCostRate = sales.cycleToDate > 0
    && actualFoodCostCycleToDate > 0
    ? actualFoodCostCycleToDate / sales.cycleToDate
    : defaultFoodCostPercent / 100;
  const simulatorFixedAndOperatingCost = cycleFixedCost + projectedOperatingExpenses;

  return {
    activeStaffCount: activeStaff.length,
    activeStaffSalary,
    monthlyStaffSalary,
    totalFixedCost,
    cycleFixedCost,
    foodCostPercent,
    grossMarginRatio,
    monthlyBreakEvenSales,
    dailyBreakEvenTarget,
    manualDailyTarget,
    sales,
    orderSales,
    cycle,
    cycleBreakEvenSales,
    defaultFoodCostPercent,
    onlineCommissionPercent,
    foodCostMode,
    theoreticalRecipeCostCycleToDate,
    vendorSpendCycleToDate,
    rawMaterialSpendCycleToDate,
    localMarketSpend,
    actualFoodCostCycleToDate,
    actualFoodCostMonthToDate: actualFoodCostCycleToDate,
    theoreticalRecipeCostMonthToDate: theoreticalRecipeCostCycleToDate,
    vendorSpendMonthToDate: vendorSpendCycleToDate,
    projectedFoodCost,
    currentInventoryValue,
    unpricedSamanCount,
    periodEndingInventoryValue: Number.isFinite(periodEndingInventoryValue) ? periodEndingInventoryValue : null,
    inventoryValueChange,
    baselineAt,
    baselineReady,
    vendorSpendSinceBaseline,
    localMarketSpendSinceBaseline,
    rawMaterialSpendSinceBaseline,
    recipeCostSinceBaseline,
    varianceSinceBaseline,
    variancePercent,
    vendorSpendCyclePayments,
    staffAdvancesPaid,
    remainingStaffSalaryPayable,
    fixedExpensesEstimated,
    otherCashExpenses,
    actualCashBalance,
    operatingExpenses: selectedOperatingExpenses,
    operatingExpensesCycleToDate,
    nonFoodOperatingExpensesCycleToDate,
    projectedOperatingExpenses,
    pendingVendorUdhaari,
    simulatorFoodCostRate,
    simulatorFixedAndOperatingCost,
    elapsedDays,
    remainingDays,
    averageDailySales,
    projectedCycleSales,
    projectedMonthEndSales: projectedCycleSales,
    projectedNet,
    remainingDailyTarget,
  };
}

export function useProfitLossData({ includeCashFlow = true } = {}) {
  const [settings, setSettings] = useState(readLocalSettings);
  const [staff, setStaff] = useState([]);
  const [staffLoading, setStaffLoading] = useState(true);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [vendorRequirements, setVendorRequirements] = useState([]);
  const [advances, setAdvances] = useState([]);
  const [legacyAdvances, setLegacyAdvances] = useState([]);
  const [vendorPayments, setVendorPayments] = useState([]);
  const [vendorPaymentRequests, setVendorPaymentRequests] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [cashFlowLoading, setCashFlowLoading] = useState(includeCashFlow);
  const [inventoryItems, setInventoryItems] = useState([]);
  const [samanItems, setSamanItems] = useState([]);
  const [inventoryLoaded, setInventoryLoaded] = useState(false);
  const [stockValueSnapshots, setStockValueSnapshots] = useState({});
  const baselineCaptureRef = useRef("");

  useEffect(() => {
    const pendingCashFlowSources = new Set(includeCashFlow
      ? ["advances", "legacyAdvances", "vendorPayments", "vendorPaymentRequests", "expenses", "vendors"]
      : []);
    const markCashFlowSourceLoaded = (source) => {
      pendingCashFlowSources.delete(source);
      if (pendingCashFlowSources.size === 0) setCashFlowLoading(false);
    };
    setCashFlowLoading(pendingCashFlowSources.size > 0);
    const unsubscribeStaff = onSnapshot(
      collection(db, "staff"),
      (snapshot) => {
        setStaff(snapshot.docs.map((staffDoc) => ({ id: staffDoc.id, ...staffDoc.data() })));
        setStaffLoading(false);
      },
      (listenerError) => {
        console.error("Profit & Loss staff listener:", listenerError);
        setError(`Staff salary data could not be loaded: ${listenerError.message}`);
        setStaffLoading(false);
      }
    );
    const unsubscribeSettings = onSnapshot(
      PROFIT_LOSS_SETTINGS_REF,
      (snapshot) => {
        if (snapshot.exists()) {
          const nextSettings = { ...DEFAULT_PROFIT_LOSS_SETTINGS, ...snapshot.data() };
          setSettings(nextSettings);
          try {
            window.localStorage.setItem(PROFIT_LOSS_SETTINGS_KEY, JSON.stringify(nextSettings));
          } catch (storageError) {
            console.warn("Profit & Loss settings local cache could not be updated:", storageError);
          }
        }
        setSettingsLoading(false);
      },
      (listenerError) => {
        console.error("Profit & Loss settings listener:", listenerError);
        setError(`Cloud settings could not be loaded; using saved device settings: ${listenerError.message}`);
        setSettingsLoading(false);
      }
    );
    const unsubscribeRequirements = onSnapshot(
      collection(db, "vendorRequirements"),
      (snapshot) => setVendorRequirements(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))),
      (listenerError) => {
        console.error("Profit & Loss vendor purchase listener:", listenerError);
        setError(`Vendor purchase data could not be loaded: ${listenerError.message}`);
      }
    );
    const unsubscribeAdvances = includeCashFlow ? onSnapshot(
      collection(db, "advances"),
      (snapshot) => {
        setAdvances(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        markCashFlowSourceLoaded("advances");
      },
      (listenerError) => {
        console.error("Profit & Loss staff advances listener:", listenerError);
        setError(`Staff advance data could not be loaded: ${listenerError.message}`);
        markCashFlowSourceLoaded("advances");
      }
    ) : () => {};
    const unsubscribeLegacyAdvances = includeCashFlow ? onSnapshot(
      collection(db, "staffAdvances"),
      (snapshot) => {
        setLegacyAdvances(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        markCashFlowSourceLoaded("legacyAdvances");
      },
      (listenerError) => {
        console.error("Profit & Loss legacy staff advances listener:", listenerError);
        setError(`Legacy staff advance data could not be loaded: ${listenerError.message}`);
        markCashFlowSourceLoaded("legacyAdvances");
      }
    ) : () => {};
    const unsubscribeVendorPayments = includeCashFlow ? onSnapshot(
      collection(db, "vendorPayments"),
      (snapshot) => {
        setVendorPayments(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        markCashFlowSourceLoaded("vendorPayments");
      },
      (listenerError) => {
        console.error("Profit & Loss vendor payments listener:", listenerError);
        setError(`Vendor payment data could not be loaded: ${listenerError.message}`);
        markCashFlowSourceLoaded("vendorPayments");
      }
    ) : () => {};
    const unsubscribeVendorPaymentRequests = includeCashFlow ? onSnapshot(
      collection(db, "vendorPaymentRequests"),
      (snapshot) => {
        setVendorPaymentRequests(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        markCashFlowSourceLoaded("vendorPaymentRequests");
      },
      (listenerError) => {
        console.error("Profit & Loss vendor payment requests listener:", listenerError);
        setError(`Vendor payment confirmation data could not be loaded: ${listenerError.message}`);
        markCashFlowSourceLoaded("vendorPaymentRequests");
      }
    ) : () => {};
    const unsubscribeExpenses = includeCashFlow ? onSnapshot(
      collection(db, "expenses"),
      (snapshot) => {
        setExpenses(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        markCashFlowSourceLoaded("expenses");
      },
      (listenerError) => {
        console.error("Profit & Loss expenses listener:", listenerError);
        setError(`Cash expense data could not be loaded: ${listenerError.message}`);
        markCashFlowSourceLoaded("expenses");
      }
    ) : () => {};
    const unsubscribeVendors = includeCashFlow ? onSnapshot(
      collection(db, "vendors"),
      (snapshot) => {
        setVendors(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        markCashFlowSourceLoaded("vendors");
      },
      (listenerError) => {
        console.error("Profit & Loss vendors listener:", listenerError);
        setError(`Vendor balance data could not be loaded: ${listenerError.message}`);
        markCashFlowSourceLoaded("vendors");
      }
    ) : () => {};
    const unsubscribeInventory = onSnapshot(
      collection(db, "inventory"),
      (snapshot) => {
        const allItems = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
        const settingsDoc = allItems.find((item) => item.id === "_settings");
        const samanDoc = allItems.find((item) => item.id === "items");
        const stateDoc = allItems.find((item) => item.id === "state");
        const stock = stateDoc?.stock || {};
        setInventoryItems(allItems.filter((item) => item.id !== "_settings" && item.id !== "items" && item.id !== "state" && !item.id.startsWith("day_")));
        setSamanItems((Array.isArray(samanDoc?.list) ? samanDoc.list : []).map((item) => ({
          ...item,
          currentStock: stock[item.id] ?? item.currentStock ?? 0,
        })));
        setStockValueSnapshots(settingsDoc?.stockValueSnapshots || {});
        setInventoryLoaded(true);
      },
      (listenerError) => {
        console.error("Profit & Loss inventory listener:", listenerError);
        setError(`Inventory value data could not be loaded: ${listenerError.message}`);
        setInventoryLoaded(true);
      }
    );
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => {
      unsubscribeStaff();
      unsubscribeSettings();
      unsubscribeRequirements();
      unsubscribeAdvances();
      unsubscribeLegacyAdvances();
      unsubscribeVendorPayments();
      unsubscribeVendorPaymentRequests();
      unsubscribeExpenses();
      unsubscribeVendors();
      unsubscribeInventory();
      window.clearInterval(timer);
    };
  }, [includeCashFlow]);

  const currentCycle = getAccountingCycle(now);
  const currentCycleSnapshot = stockValueSnapshots[currentCycle.startKey] || null;

  useEffect(() => {
    if (!inventoryLoaded || currentCycleSnapshot || error) return;
    const valueItems = samanItems.length > 0 ? samanItems : inventoryItems;
    const currentValue = valueItems.reduce((sum, item) => sum + materialStock(item), 0);
    const cycleKey = currentCycle.startKey;
    if (baselineCaptureRef.current === cycleKey) return;
    baselineCaptureRef.current = cycleKey;
    void runTransaction(db, async (transaction) => {
      const settingsRef = doc(db, "inventory", "_settings");
      const snapshot = await transaction.get(settingsRef);
      const snapshots = snapshot.data()?.stockValueSnapshots || {};
      if (snapshots[cycleKey]) return snapshots[cycleKey];
      const nextSnapshot = { openingValue: currentValue, capturedAt: Date.now() };
      transaction.set(settingsRef, {
        stockValueSnapshots: { ...snapshots, [cycleKey]: nextSnapshot },
        stockValueSnapshotsUpdatedAt: Date.now(),
      }, { merge: true });
      return nextSnapshot;
    }).catch((snapshotError) => {
      baselineCaptureRef.current = "";
      console.error("Profit & Loss inventory baseline capture failed:", snapshotError);
      setError(`Inventory baseline could not be captured: ${snapshotError.message}`);
    });
  }, [inventoryItems, samanItems, inventoryLoaded, currentCycleSnapshot, error, currentCycle.startKey]);

  return {
    settings, setSettings, staff, staffLoading, settingsLoading, error, setError, now,
    vendorRequirements, advances, legacyAdvances, vendorPayments, vendorPaymentRequests,
    vendors, expenses, cashFlowLoading, inventoryItems, samanItems, stockValueSnapshots,
  };
}

export async function saveProfitLossSettings(settings) {
  window.localStorage.setItem(PROFIT_LOSS_SETTINGS_KEY, JSON.stringify(settings));
  try {
    await setDoc(PROFIT_LOSS_SETTINGS_REF, { ...settings, updatedAt: Date.now() }, { merge: true });
    return null;
  } catch (error) {
    return error;
  }
}

const saveLocalSettingsPatch = (patch) => {
  const next = { ...readLocalSettings(), ...patch };
  window.localStorage.setItem(PROFIT_LOSS_SETTINGS_KEY, JSON.stringify(next));
  return next;
};

export async function saveProfitLossSettingField(field, value) {
  const next = saveLocalSettingsPatch({ [field]: value });
  try {
    await setDoc(PROFIT_LOSS_SETTINGS_REF, { [field]: value, updatedAt: Date.now() }, { merge: true });
    return { settings: next, error: null };
  } catch (error) {
    return { settings: next, error };
  }
}

export async function saveCycleOperatingExpense(cycleKey, expense) {
  const localMap = readLocalSettings().cycleOperatingExpenses || {};
  const localExpenses = Array.isArray(localMap[cycleKey]) ? localMap[cycleKey] : [];
  const localSettings = saveLocalSettingsPatch({
    cycleOperatingExpenses: { ...localMap, [cycleKey]: [...localExpenses, expense] },
  });
  try {
    const result = await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(PROFIT_LOSS_SETTINGS_REF);
      const expensesByCycle = snapshot.data()?.cycleOperatingExpenses || {};
      const cycleExpenses = Array.isArray(expensesByCycle[cycleKey]) ? expensesByCycle[cycleKey] : [];
      const nextCycleExpenses = [...cycleExpenses, expense];
      const nextExpensesByCycle = { ...expensesByCycle, [cycleKey]: nextCycleExpenses };
      transaction.set(PROFIT_LOSS_SETTINGS_REF, {
        cycleOperatingExpenses: nextExpensesByCycle,
        updatedAt: Date.now(),
      }, { merge: true });
      return nextExpensesByCycle;
    });
    const settings = saveLocalSettingsPatch({ cycleOperatingExpenses: result });
    return { settings, expenses: result[cycleKey] || [], error: null };
  } catch (error) {
    return { settings: localSettings, expenses: localSettings.cycleOperatingExpenses[cycleKey], error };
  }
}

export async function deleteCycleOperatingExpense(cycleKey, expenseId) {
  const localMap = readLocalSettings().cycleOperatingExpenses || {};
  const localExpenses = Array.isArray(localMap[cycleKey]) ? localMap[cycleKey] : [];
  const localSettings = saveLocalSettingsPatch({
    cycleOperatingExpenses: { ...localMap, [cycleKey]: localExpenses.filter((entry) => entry.id !== expenseId) },
  });
  try {
    const result = await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(PROFIT_LOSS_SETTINGS_REF);
      const expensesByCycle = snapshot.data()?.cycleOperatingExpenses || {};
      const cycleExpenses = Array.isArray(expensesByCycle[cycleKey]) ? expensesByCycle[cycleKey] : [];
      const nextCycleExpenses = cycleExpenses.filter((entry) => entry.id !== expenseId);
      const nextExpensesByCycle = { ...expensesByCycle, [cycleKey]: nextCycleExpenses };
      transaction.set(PROFIT_LOSS_SETTINGS_REF, {
        cycleOperatingExpenses: nextExpensesByCycle,
        updatedAt: Date.now(),
      }, { merge: true });
      return nextExpensesByCycle;
    });
    const settings = saveLocalSettingsPatch({ cycleOperatingExpenses: result });
    return { settings, expenses: result[cycleKey] || [], error: null };
  } catch (error) {
    return { settings: localSettings, expenses: localSettings.cycleOperatingExpenses[cycleKey], error };
  }
}
