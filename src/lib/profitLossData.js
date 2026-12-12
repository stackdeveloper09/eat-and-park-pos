import { useEffect, useRef, useState } from "react";
import { collection, doc, onSnapshot, runTransaction, setDoc } from "firebase/firestore";
import { db } from "../firebase";
import { getConfirmedVendorPayments } from "./vendorLedger";

export const PROFIT_LOSS_SETTINGS_KEY = "staff_profit_loss_settings";
export const PROFIT_LOSS_SETTINGS_REF = doc(db, "settings", "profitLoss");
export const DEFAULT_PROFIT_LOSS_SETTINGS = {
  restaurantRent: 28000,
  roomRent: 5000,
  miscellaneousCost: 0,
  foodCostPercent: 35,
  defaultFoodCostPercent: 35,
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

const orderFoodCost = (order, fallbackPercent) => {
  const savedCost = Number(order.calculatedFoodCost);
  if (order.calculatedFoodCost !== null && order.calculatedFoodCost !== undefined
    && Number.isFinite(savedCost) && savedCost >= 0) return savedCost;
  return Math.max(0, Number(order.finalTotal ?? order.grandTotal ?? order.total) || 0) * fallbackPercent / 100;
};

const orderFoodCostAt = (order) => toMillis(order.calculatedFoodCostAt || order.createdAt);

const materialStock = (item) => {
  const quantity = Number(item.currentStock ?? item.expectedQty ?? 0);
  const unitCost = Number(item.unitCost);
  return Number.isFinite(quantity) && quantity > 0 && Number.isFinite(unitCost) && unitCost >= 0
    ? quantity * unitCost
    : 0;
};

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
  const sumSales = (list) => list.reduce(
    (sum, order) => sum + Math.max(0, Number(order.finalTotal ?? order.grandTotal ?? order.total) || 0),
    0
  );
  const sales = {
    today: sumSales(orders.filter((order) => {
      const createdAt = toMillis(order.createdAt);
      return createdAt >= startOfToday && createdAt <= now && activeOrderForCost(order);
    })),
    cycleToDate: sumSales(cycleOrders),
  };
  sales.monthToDate = sales.cycleToDate;
  const defaultFoodCostPercent = Math.min(100, Math.max(0, Number(settings.defaultFoodCostPercent ?? settings.foodCostPercent) || 0));
  const theoreticalRecipeCostCycleToDate = cycleOrders.reduce(
    (sum, order) => sum + orderFoodCost(order, defaultFoodCostPercent),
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
      .reduce((sum, order) => sum + orderFoodCost(order, defaultFoodCostPercent), 0)
    : 0;
  const currentInventoryValue = inventoryItems.reduce((sum, item) => sum + materialStock(item), 0);
  const periodEndingInventoryValue = cycleOffset < 0
    ? Number(cycleClosingSnapshot?.openingValue)
    : currentInventoryValue;
  const inventoryValueChange = baselineReady && Number.isFinite(periodEndingInventoryValue)
    ? periodEndingInventoryValue - (Number(stockSnapshot.openingValue) || 0)
    : 0;
  const varianceSinceBaseline = vendorSpendSinceBaseline - (recipeCostSinceBaseline + inventoryValueChange);
  const variancePercent = vendorSpendSinceBaseline > 0
    ? varianceSinceBaseline / vendorSpendSinceBaseline * 100
    : null;
  const elapsedDays = cycle.daysElapsed;
  const remainingDays = cycle.remainingDays;
  const averageDailySales = sales.cycleToDate / Math.max(1, elapsedDays);
  const projectedCycleSales = averageDailySales * cycle.totalCycleDays;
  const foodCostMode = settings.foodCostMode === "vendor" ? "vendor" : "recipe";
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
    - otherCashExpenses;
  const vendorFoodSpendCycleToDate = vendorSpendCycleToDate;
  const actualFoodCostCycleToDate = foodCostMode === "vendor"
    ? vendorFoodSpendCycleToDate
    : theoreticalRecipeCostCycleToDate;
  const projectedFoodCost = foodCostMode === "vendor"
    ? vendorFoodSpendCycleToDate / Math.max(1, elapsedDays) * cycle.totalCycleDays
    : sales.cycleToDate > 0
      ? theoreticalRecipeCostCycleToDate / sales.cycleToDate * projectedCycleSales
      : projectedCycleSales * defaultFoodCostPercent / 100;
  const projectedNet = projectedCycleSales - projectedFoodCost - totalFixedCost;
  const cycleBreakEvenSales = monthlyBreakEvenSales;
  const remainingDailyTarget = cycleBreakEvenSales === null || remainingDays === 0
    ? null
    : Math.max(0, Math.round((cycleBreakEvenSales - sales.cycleToDate) / remainingDays));

  return {
    activeStaffCount: activeStaff.length,
    activeStaffSalary,
    monthlyStaffSalary,
    totalFixedCost,
    foodCostPercent,
    grossMarginRatio,
    monthlyBreakEvenSales,
    dailyBreakEvenTarget,
    manualDailyTarget,
    sales,
    cycle,
    cycleBreakEvenSales,
    defaultFoodCostPercent,
    foodCostMode,
    theoreticalRecipeCostCycleToDate,
    vendorSpendCycleToDate,
    actualFoodCostCycleToDate,
    actualFoodCostMonthToDate: actualFoodCostCycleToDate,
    theoreticalRecipeCostMonthToDate: theoreticalRecipeCostCycleToDate,
    vendorSpendMonthToDate: vendorSpendCycleToDate,
    projectedFoodCost,
    currentInventoryValue,
    periodEndingInventoryValue: Number.isFinite(periodEndingInventoryValue) ? periodEndingInventoryValue : null,
    inventoryValueChange,
    baselineAt,
    baselineReady,
    vendorSpendSinceBaseline,
    recipeCostSinceBaseline,
    varianceSinceBaseline,
    variancePercent,
    vendorSpendCyclePayments,
    staffAdvancesPaid,
    remainingStaffSalaryPayable,
    fixedExpensesEstimated,
    otherCashExpenses,
    actualCashBalance,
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
  const [expenses, setExpenses] = useState([]);
  const [cashFlowLoading, setCashFlowLoading] = useState(includeCashFlow);
  const [inventoryItems, setInventoryItems] = useState([]);
  const [inventoryLoaded, setInventoryLoaded] = useState(false);
  const [stockValueSnapshots, setStockValueSnapshots] = useState({});
  const baselineCaptureRef = useRef("");

  useEffect(() => {
    const pendingCashFlowSources = new Set(includeCashFlow
      ? ["advances", "legacyAdvances", "vendorPayments", "vendorPaymentRequests", "expenses"]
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
    const unsubscribeInventory = onSnapshot(
      collection(db, "inventory"),
      (snapshot) => {
        const allItems = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
        const settingsDoc = allItems.find((item) => item.id === "_settings");
        setInventoryItems(allItems.filter((item) => item.id !== "_settings" && item.id !== "items" && item.id !== "state" && !item.id.startsWith("day_")));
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
      unsubscribeInventory();
      window.clearInterval(timer);
    };
  }, [includeCashFlow]);

  const currentCycle = getAccountingCycle(now);
  const currentCycleSnapshot = stockValueSnapshots[currentCycle.startKey] || null;

  useEffect(() => {
    if (!inventoryLoaded || currentCycleSnapshot || error) return;
    const currentValue = inventoryItems.reduce((sum, item) => sum + materialStock(item), 0);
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
  }, [inventoryItems, inventoryLoaded, currentCycleSnapshot, error, currentCycle.startKey]);

  return {
    settings, setSettings, staff, staffLoading, settingsLoading, error, setError, now,
    vendorRequirements, advances, legacyAdvances, vendorPayments, vendorPaymentRequests,
    expenses, cashFlowLoading, inventoryItems, stockValueSnapshots,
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
