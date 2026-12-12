import { useEffect, useState } from "react";
import { collection, doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "../firebase";

export const PROFIT_LOSS_SETTINGS_KEY = "staff_profit_loss_settings";
export const PROFIT_LOSS_SETTINGS_REF = doc(db, "settings", "profitLoss");
export const DEFAULT_PROFIT_LOSS_SETTINGS = {
  restaurantRent: 28000,
  roomRent: 5000,
  miscellaneousCost: 0,
  foodCostPercent: 35,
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

export function calculateProfitLossData(settings, staff, orders, now) {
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

  const date = new Date(now);
  const startOfToday = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const startOfMonth = new Date(date.getFullYear(), date.getMonth(), 1).getTime();
  const monthOrders = orders.filter((order) => {
    const createdAt = toMillis(order.createdAt);
    return createdAt >= startOfMonth && createdAt <= now &&
      order.status !== "cancelled" && order.status !== "deleted" && order.status !== "voided" &&
      order.deleted !== true && order.isDeleted !== true && !order.deletedAt;
  });
  const sumSales = (list) => list.reduce(
    (sum, order) => sum + Math.max(0, Number(order.finalTotal ?? order.grandTotal ?? order.total) || 0),
    0
  );
  const sales = {
    today: sumSales(monthOrders.filter((order) => toMillis(order.createdAt) >= startOfToday)),
    monthToDate: sumSales(monthOrders),
  };
  const elapsedDays = date.getDate();
  const daysInMonth = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  const remainingDays = Math.max(0, daysInMonth - elapsedDays);
  const averageDailySales = sales.monthToDate / Math.max(1, elapsedDays);
  const projectedMonthEndSales = averageDailySales * 30;
  const projectedNet = projectedMonthEndSales * grossMarginRatio - totalFixedCost;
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
    sales,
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
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => {
      unsubscribeStaff();
      unsubscribeSettings();
      window.clearInterval(timer);
    };
  }, []);

  return { settings, setSettings, staff, staffLoading, settingsLoading, error, setError, now };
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
