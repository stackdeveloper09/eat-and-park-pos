import { useEffect, useRef, useState } from "react";
import { collection, doc, onSnapshot, runTransaction, setDoc } from "firebase/firestore";
import { db } from "../firebase";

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

const staffSalary = (member) => {
  const salary = Number(member?.monthlySalary ?? member?.salary ?? member?.monthlySalaryValue ?? 0);
  return Number.isFinite(salary) && salary > 0 ? salary : 0;
};

const activeOrderForCost = (order) => order.status !== "cancelled" && order.status !== "deleted"
  && order.status !== "voided" && order.deleted !== true && order.isDeleted !== true && !order.deletedAt;

const receivedRequirement = (entry) => ["received", "partial"].includes(String(entry.status || "").toLowerCase())
  || (String(entry.status || "").toLowerCase() === "approved" && entry.receiptRequired !== true);

const requirementReceivedAt = (entry) => toMillis(entry.receivedAt || entry.createdAt)
  || (entry.receivedDate ? new Date(`${entry.receivedDate}T00:00:00`).getTime() : 0);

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

export function calculateProfitLossData(settings, staff, orders, now, vendorRequirements = [], inventoryItems = [], stockSnapshot = null) {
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

  const date = new Date(now);
  const startOfToday = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const startOfMonth = new Date(date.getFullYear(), date.getMonth(), 1).getTime();
  const monthOrders = orders.filter((order) => {
    const createdAt = toMillis(order.createdAt);
    return createdAt >= startOfMonth && createdAt <= now && activeOrderForCost(order);
  });
  const sumSales = (list) => list.reduce(
    (sum, order) => sum + Math.max(0, Number(order.finalTotal ?? order.grandTotal ?? order.total) || 0),
    0
  );
  const sales = {
    today: sumSales(monthOrders.filter((order) => toMillis(order.createdAt) >= startOfToday)),
    monthToDate: sumSales(monthOrders),
  };
  const defaultFoodCostPercent = Math.min(100, Math.max(0, Number(settings.defaultFoodCostPercent ?? settings.foodCostPercent) || 0));
  const theoreticalRecipeCostMonthToDate = monthOrders.reduce(
    (sum, order) => sum + orderFoodCost(order, defaultFoodCostPercent),
    0
  );
  const receivedRequirements = vendorRequirements.filter((entry) => {
    const receivedAt = requirementReceivedAt(entry);
    return receivedRequirement(entry) && receivedAt >= startOfMonth && receivedAt <= now;
  });
  const vendorSpendMonthToDate = receivedRequirements.reduce((sum, entry) => sum + requirementAmount(entry), 0);
  const baselineAt = toMillis(stockSnapshot?.capturedAt);
  const baselineReady = baselineAt > 0;
  const vendorSpendSinceBaseline = baselineReady
    ? receivedRequirements.filter((entry) => requirementReceivedAt(entry) >= baselineAt)
      .reduce((sum, entry) => sum + requirementAmount(entry), 0)
    : 0;
  const recipeCostSinceBaseline = baselineReady
    ? monthOrders.filter((order) => orderFoodCostAt(order) >= baselineAt)
      .reduce((sum, order) => sum + orderFoodCost(order, defaultFoodCostPercent), 0)
    : 0;
  const currentInventoryValue = inventoryItems.reduce((sum, item) => sum + materialStock(item), 0);
  const inventoryValueChange = baselineReady
    ? currentInventoryValue - (Number(stockSnapshot.openingValue) || 0)
    : 0;
  const varianceSinceBaseline = vendorSpendSinceBaseline - (recipeCostSinceBaseline + inventoryValueChange);
  const variancePercent = vendorSpendSinceBaseline > 0
    ? varianceSinceBaseline / vendorSpendSinceBaseline * 100
    : null;
  const elapsedDays = date.getDate();
  const daysInMonth = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  const remainingDays = Math.max(0, daysInMonth - elapsedDays);
  const averageDailySales = sales.monthToDate / Math.max(1, elapsedDays);
  const projectedMonthEndSales = averageDailySales * 30;
  const foodCostMode = settings.foodCostMode === "vendor" ? "vendor" : "recipe";
  const actualFoodCostMonthToDate = foodCostMode === "vendor"
    ? vendorSpendMonthToDate
    : theoreticalRecipeCostMonthToDate;
  const projectedFoodCost = foodCostMode === "vendor"
    ? vendorSpendMonthToDate / Math.max(1, elapsedDays) * 30
    : sales.monthToDate > 0
      ? theoreticalRecipeCostMonthToDate / sales.monthToDate * projectedMonthEndSales
      : projectedMonthEndSales * defaultFoodCostPercent / 100;
  const projectedNet = projectedMonthEndSales - projectedFoodCost - totalFixedCost;
  const remainingDailyTarget = monthlyBreakEvenSales === null || remainingDays === 0
    ? null
    : Math.max(0, Math.round((monthlyBreakEvenSales - sales.monthToDate) / remainingDays));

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
    defaultFoodCostPercent,
    foodCostMode,
    theoreticalRecipeCostMonthToDate,
    vendorSpendMonthToDate,
    actualFoodCostMonthToDate,
    projectedFoodCost,
    currentInventoryValue,
    inventoryValueChange,
    baselineAt,
    baselineReady,
    vendorSpendSinceBaseline,
    recipeCostSinceBaseline,
    varianceSinceBaseline,
    variancePercent,
    elapsedDays,
    remainingDays,
    averageDailySales,
    projectedMonthEndSales,
    projectedNet,
    remainingDailyTarget,
  };
}

export function useProfitLossData() {
  const [settings, setSettings] = useState(readLocalSettings);
  const [staff, setStaff] = useState([]);
  const [staffLoading, setStaffLoading] = useState(true);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [vendorRequirements, setVendorRequirements] = useState([]);
  const [inventoryItems, setInventoryItems] = useState([]);
  const [inventoryLoaded, setInventoryLoaded] = useState(false);
  const [stockValueSnapshots, setStockValueSnapshots] = useState({});
  const baselineCaptureRef = useRef("");

  useEffect(() => {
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
      unsubscribeInventory();
      window.clearInterval(timer);
    };
  }, []);

  const currentDate = new Date(now);
  const currentMonthKey = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, "0")}`;
  const stockSnapshot = stockValueSnapshots[currentMonthKey] || null;

  useEffect(() => {
    if (!inventoryLoaded || stockSnapshot || error) return;
    const currentValue = inventoryItems.reduce((sum, item) => sum + materialStock(item), 0);
    const monthKey = currentMonthKey;
    if (baselineCaptureRef.current === monthKey) return;
    baselineCaptureRef.current = monthKey;
    void runTransaction(db, async (transaction) => {
      const settingsRef = doc(db, "inventory", "_settings");
      const snapshot = await transaction.get(settingsRef);
      const snapshots = snapshot.data()?.stockValueSnapshots || {};
      if (snapshots[monthKey]) return snapshots[monthKey];
      const nextSnapshot = { openingValue: currentValue, capturedAt: Date.now() };
      transaction.set(settingsRef, {
        stockValueSnapshots: { ...snapshots, [monthKey]: nextSnapshot },
        stockValueSnapshotsUpdatedAt: Date.now(),
      }, { merge: true });
      return nextSnapshot;
    }).catch((snapshotError) => {
      baselineCaptureRef.current = "";
      console.error("Profit & Loss inventory baseline capture failed:", snapshotError);
      setError(`Inventory baseline could not be captured: ${snapshotError.message}`);
    });
  }, [inventoryItems, inventoryLoaded, stockSnapshot, error, currentMonthKey]);

  return {
    settings, setSettings, staff, staffLoading, settingsLoading, error, setError, now,
    vendorRequirements, inventoryItems, stockSnapshot,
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
