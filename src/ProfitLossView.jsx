import React, { useMemo, useState } from "react";
import {
  calculateProfitLossData,
  deleteCycleOperatingExpense,
  getAccountingCycle,
  getIndiaDateKey,
  OPERATING_EXPENSE_CATEGORIES,
  saveCycleOperatingExpense,
  saveProfitLossSettingField,
  saveProfitLossSettings,
  useProfitLossData,
} from "./lib/profitLossData";

const formatRupees = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;
const clampDailySale = (value) => Math.min(40000, Math.max(3000, Math.round((Number(value) || 3000) / 500) * 500));

function ProfitLossView({ C, isMobile, orders = [], onOpenSaman }) {
  const [saveMessage, setSaveMessage] = useState("");
  const [cycleOffset, setCycleOffset] = useState(0);
  const [expenseDate, setExpenseDate] = useState(() => getIndiaDateKey(Date.now()));
  const [expenseCategory, setExpenseCategory] = useState(OPERATING_EXPENSE_CATEGORIES[0]);
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseNote, setExpenseNote] = useState("");
  const [expenseMessage, setExpenseMessage] = useState("");
  const [expenseSaving, setExpenseSaving] = useState(false);
  const [simulatedDailySale, setSimulatedDailySale] = useState(null);
  const [simulatorMessage, setSimulatorMessage] = useState("");
  const {
    settings, setSettings, staff, staffLoading, settingsLoading, error, setError, now,
    vendorRequirements, advances, legacyAdvances, vendorPayments, vendorPaymentRequests,
    vendors, expenses, cashFlowLoading, inventoryItems, samanItems, stockValueSnapshots,
  } = useProfitLossData();
  const isDark = C.bg === "#0B0F17" || C.bg === "#0b0f17";

  const calculations = useMemo(
    () => calculateProfitLossData(
      settings,
      staff,
      orders,
      now,
      vendorRequirements,
      inventoryItems,
      stockValueSnapshots,
      cycleOffset,
      advances,
      legacyAdvances,
      vendorPayments,
      vendorPaymentRequests,
      expenses,
      vendors,
      settings.cycleOperatingExpenses?.[getAccountingCycle(now, cycleOffset).startKey] || [],
      samanItems
    ),
    [
      settings, staff, orders, now, vendorRequirements, inventoryItems, stockValueSnapshots,
      cycleOffset, advances, legacyAdvances, vendorPayments, vendorPaymentRequests, expenses,
      vendors, samanItems,
    ]
  );
  const {
    activeStaffCount, monthlyStaffSalary, totalFixedCost, grossMarginRatio,
    monthlyBreakEvenSales, dailyBreakEvenTarget, manualDailyTarget, sales, remainingDays,
    averageDailySales, projectedCycleSales, projectedNet, remainingDailyTarget,
    foodCostMode, defaultFoodCostPercent, actualFoodCostCycleToDate, projectedFoodCost,
    theoreticalRecipeCostCycleToDate, vendorSpendCycleToDate, currentInventoryValue,
    rawMaterialSpendCycleToDate, localMarketSpend, unpricedSamanCount,
    periodEndingInventoryValue,
    inventoryValueChange, baselineAt, baselineReady, rawMaterialSpendSinceBaseline,
    recipeCostSinceBaseline, varianceSinceBaseline, variancePercent, cycle,
    staffAdvancesPaid, remainingStaffSalaryPayable, vendorSpendCyclePayments,
    fixedExpensesEstimated, otherCashExpenses, actualCashBalance,
    operatingExpenses, operatingExpensesCycleToDate, nonFoodOperatingExpensesCycleToDate,
    projectedOperatingExpenses, pendingVendorUdhaari, simulatorFoodCostRate,
    simulatorFixedAndOperatingCost, orderSales,
  } = calculations;
  const dailyDifference = dailyBreakEvenTarget === null ? null : Math.round(sales.netToday - dailyBreakEvenTarget);
  const simulatorBase = clampDailySale(averageDailySales || 3000);
  const simulatorSale = simulatedDailySale ?? simulatorBase;
  const simulatedCycleSales = simulatorSale * cycle.totalCycleDays;
  const simulatedFoodCost = simulatedCycleSales * simulatorFoodCostRate;
  const simulatedNetProfit = simulatedCycleSales - simulatedFoodCost - simulatorFixedAndOperatingCost;
  const extraSimulatorProfit = simulatedNetProfit - projectedNet;
  const cycleOptions = useMemo(
    () => Array.from({ length: 13 }, (_, index) => getAccountingCycle(now, -index)),
    [now]
  );

  React.useEffect(() => {
    const todayKey = getIndiaDateKey(now);
    const preferred = cycle.offset === 0 ? todayKey : cycle.endKey;
    setExpenseDate(preferred < cycle.startKey ? cycle.startKey : preferred > cycle.endKey ? cycle.endKey : preferred);
  }, [cycle.startKey, cycle.endKey, cycle.offset]);

  const updateSetting = (key, value) => {
    setSettings((current) => ({ ...current, [key]: value }));
    setSaveMessage("");
  };

  const saveSettings = async (event) => {
    event.preventDefault();
    const numericFields = [
      "restaurantRent", "roomRent", "miscellaneousCost", "manualStaffSalary",
      "foodCostPercent", "defaultFoodCostPercent", "manualDailyTarget", "onlineCommissionPercent",
    ];
    const nextSettings = { ...settings };
    for (const field of numericFields) {
      const value = Number(settings[field]);
      if (!Number.isFinite(value) || value < 0
        || (["foodCostPercent", "defaultFoodCostPercent", "onlineCommissionPercent"].includes(field) && value > 100)) {
        setSaveMessage(["foodCostPercent", "defaultFoodCostPercent", "onlineCommissionPercent"].includes(field)
          ? "Percentages must be between 0 and 100."
          : "Enter valid non-negative monthly costs.");
        return;
      }
      nextSettings[field] = value;
    }

    let cloudError;
    try {
      cloudError = await saveProfitLossSettings(nextSettings);
    } catch (storageError) {
      console.error("Profit & Loss settings local save failed:", storageError);
      setSaveMessage("Could not save settings on this device. Check browser storage permissions.");
      return;
    }

    setSettings(nextSettings);
    if (cloudError) {
      console.error("Profit & Loss settings cloud save failed:", cloudError);
      setError(`Cloud sync failed: ${cloudError.message}`);
      setSaveMessage("Saved on this device only; cloud sync failed.");
    } else {
      setError("");
      setSaveMessage("Settings saved and synced across devices.");
    }
  };

  const surface = {
    background: C.card,
    border: `1px solid ${C.line}`,
    borderRadius: 16,
    color: C.ink,
    boxShadow: isDark ? "0 14px 36px rgba(0,0,0,.2)" : "0 8px 24px rgba(15,23,42,.06)",
  };
  const inputStyle = {
    width: "100%",
    minWidth: 0,
    boxSizing: "border-box",
    padding: "10px 12px",
    borderRadius: 9,
    border: `1px solid ${C.line}`,
    background: C.bg,
    color: C.ink,
    font: "inherit",
    fontSize: 14,
  };
  const cardStyle = { ...surface, padding: isMobile ? 14 : 18, minWidth: 0 };
  const kpiStyle = {
    ...surface,
    padding: isMobile ? 14 : 18,
    minWidth: 0,
    background: isDark ? "linear-gradient(145deg, #171920, #1B1E26)" : C.card,
    borderColor: isDark ? "rgba(212,175,55,.28)" : C.line,
  };
  const labelStyle = { color: C.gray, fontSize: 12, fontWeight: 700, display: "block", marginBottom: 5 };
  const moneyStyle = { color: isDark ? "#E5C158" : C.gold, fontWeight: 900, fontVariantNumeric: "tabular-nums" };

  const costInput = (label, field, suffix = "") => (
    <label key={field} style={{ minWidth: 0 }}>
      <span style={labelStyle}>{label}</span>
      <div style={{ position: "relative" }}>
        <input
          aria-label={label}
          type="number"
          min="0"
          max={["foodCostPercent", "defaultFoodCostPercent", "onlineCommissionPercent"].includes(field) ? "100" : undefined}
          step={["foodCostPercent", "defaultFoodCostPercent", "onlineCommissionPercent"].includes(field) ? "0.1" : "1"}
          value={settings[field]}
          onChange={(event) => updateSetting(field, event.target.value)}
          style={{ ...inputStyle, paddingRight: suffix ? 34 : 12 }}
        />
        {suffix && <span style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", color: C.gray, fontWeight: 700 }}>{suffix}</span>}
      </div>
    </label>
  );

  const addOperatingExpense = async (event) => {
    event.preventDefault();
    const amount = Number(expenseAmount);
    const latestAllowedDate = cycle.offset === 0 ? getIndiaDateKey(now) : cycle.endKey;
    if (!OPERATING_EXPENSE_CATEGORIES.includes(expenseCategory)
      || !Number.isFinite(amount) || amount <= 0
      || expenseDate < cycle.startKey || expenseDate > latestAllowedDate) {
      setExpenseMessage("Enter a valid amount and a date inside the selected cycle.");
      return;
    }

    setExpenseSaving(true);
    setExpenseMessage("");
    const expense = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      date: expenseDate,
      category: expenseCategory,
      amount,
      note: expenseNote.trim(),
      createdAt: Date.now(),
    };
    try {
      const result = await saveCycleOperatingExpense(cycle.startKey, expense);
      setSettings(result.settings);
      setExpenseAmount("");
      setExpenseNote("");
      setExpenseMessage(result.error
        ? "Saved on this device only; cloud sync failed."
        : "Expense saved and synced.");
      if (result.error) {
        console.error("Profit & Loss operating expense cloud save failed:", result.error);
        setError(`Operating expense cloud sync failed: ${result.error.message}`);
      }
    } catch (storageError) {
      console.error("Profit & Loss operating expense save failed:", storageError);
      setExpenseMessage("Could not save this expense.");
      setError(`Operating expense could not be saved: ${storageError.message}`);
    } finally {
      setExpenseSaving(false);
    }
  };

  const removeOperatingExpense = async (expenseId) => {
    setExpenseSaving(true);
    setExpenseMessage("");
    try {
      const result = await deleteCycleOperatingExpense(cycle.startKey, expenseId);
      setSettings(result.settings);
      setExpenseMessage(result.error
        ? "Removed on this device only; cloud sync failed."
        : "Expense removed.");
      if (result.error) {
        console.error("Profit & Loss operating expense delete sync failed:", result.error);
        setError(`Operating expense cloud sync failed: ${result.error.message}`);
      }
    } catch (storageError) {
      console.error("Profit & Loss operating expense delete failed:", storageError);
      setExpenseMessage("Could not remove this expense.");
      setError(`Operating expense could not be removed: ${storageError.message}`);
    } finally {
      setExpenseSaving(false);
    }
  };

  const setStaffTargetFromSimulator = async () => {
    const target = Math.round(simulatorSale);
    setSimulatorMessage("");
    try {
      const result = await saveProfitLossSettingField("manualDailyTarget", target);
      setSettings(result.settings);
      if (result.error) {
        console.error("Floor staff target cloud sync failed:", result.error);
        setSimulatorMessage("Target saved on this device only; cloud sync failed.");
        setError(`Floor staff target cloud sync failed: ${result.error.message}`);
      } else {
        setSimulatorMessage(`Floor Staff Target updated to ${formatRupees(target)}.`);
      }
    } catch (storageError) {
      console.error("Floor staff target save failed:", storageError);
      setSimulatorMessage("Could not save this target on the device.");
      setError(`Floor staff target could not be saved: ${storageError.message}`);
    }
  };

  return (
    <div style={{ maxWidth: 1180, margin: "0 auto", color: C.ink }}>
      <header style={{ ...surface, padding: isMobile ? 16 : 22, marginBottom: 14, background: isDark ? "radial-gradient(ellipse at top right, rgba(217,107,39,.14), transparent 55%), linear-gradient(135deg,#14161C,#0D0E12)" : C.card }}>
        <div style={{ color: isDark ? "#E5C158" : C.gold, textTransform: "uppercase", letterSpacing: 1.4, fontSize: 11, fontWeight: 900 }}>Finance · Planning</div>
        <h1 style={{ margin: "5px 0 4px", fontFamily: "Georgia, serif", fontSize: isMobile ? 22 : 28, color: isDark ? "#F5F1E8" : "#0f172a" }}>Profit &amp; Loss / Break-Even</h1>
        <div style={{ color: C.gray, fontSize: 13 }}>Custom 13th–12th accounting cycle, live sales pace, and break-even targets.</div>
        <div style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap", marginTop: 13 }}>
          <label htmlFor="profit-loss-cycle" style={{ color: C.gray, fontSize: 12, fontWeight: 800 }}>Accounting Cycle</label>
          <select
            id="profit-loss-cycle"
            aria-label="Accounting cycle"
            value={cycleOffset}
            onChange={(event) => setCycleOffset(Number(event.target.value))}
            style={{ ...inputStyle, width: "auto", minWidth: 180, maxWidth: "100%", padding: "8px 10px" }}
          >
            {cycleOptions.map((option) => (
              <option key={option.startKey} value={option.offset}>
                {option.offset === 0 ? "Current · " : option.offset === -1 ? "Previous · " : "Closed · "}
                {option.label}
              </option>
            ))}
          </select>
          <span style={{ color: C.gray, fontSize: 11 }}>
            {cycle.daysElapsed} / {cycle.totalCycleDays} days elapsed
          </span>
        </div>
      </header>

      {error && <div role="alert" style={{ ...surface, marginBottom: 12, padding: 12, borderColor: C.red, color: C.red, fontSize: 12 }}>{error}</div>}

      <section aria-label="Profit and loss summary" style={{ display: "grid", gridTemplateColumns: isMobile ? "repeat(2,minmax(0,1fr))" : "repeat(6,minmax(0,1fr))", gap: 10, marginBottom: 14 }}>
        <div style={kpiStyle}>
          <div style={labelStyle}>Total Monthly Fixed Cost</div>
          <div style={{ ...moneyStyle, fontSize: isMobile ? 19 : 23 }}>{formatRupees(totalFixedCost)}</div>
          <div style={{ color: C.gray, fontSize: 11, marginTop: 5 }}>Includes staff salary</div>
        </div>
        <div style={kpiStyle}>
          <div style={labelStyle}>Monthly Break-Even Sales</div>
          <div style={{ ...moneyStyle, fontSize: isMobile ? 19 : 23 }}>{monthlyBreakEvenSales === null ? "Not possible" : formatRupees(monthlyBreakEvenSales)}</div>
          <div style={{ color: C.gray, fontSize: 11, marginTop: 5 }}>Gross margin {Math.round(grossMarginRatio * 100)}%</div>
        </div>
        <div style={kpiStyle}>
          <div style={labelStyle}>Today's Sales</div>
          <div style={{ ...moneyStyle, fontSize: isMobile ? 19 : 23 }}>{formatRupees(sales.today)}</div>
          <div style={{ color: C.gray, fontSize: 11, marginTop: 5 }}>Gross · Net {formatRupees(sales.netToday)}</div>
        </div>
        <div style={kpiStyle}>
          <div style={labelStyle}>Cycle-to-Date Sales</div>
          <div style={{ ...moneyStyle, fontSize: isMobile ? 19 : 23 }}>{formatRupees(sales.cycleToDate)}</div>
          <div style={{ color: C.gray, fontSize: 11, marginTop: 5 }}>
            Gross {formatRupees(sales.grossCycleToDate)} · Net after discounts, GST &amp; commission
          </div>
        </div>
        <div style={kpiStyle}>
          <div style={labelStyle}>Daily Break-Even Target</div>
          <div style={{ ...moneyStyle, fontSize: isMobile ? 19 : 23 }}>{dailyBreakEvenTarget === null ? "—" : formatRupees(dailyBreakEvenTarget)}</div>
          <div style={{ color: C.gray, fontSize: 11, marginTop: 5 }}>Monthly target ÷ 30 days</div>
        </div>
        <div style={kpiStyle}>
          <div style={labelStyle}>Staff Daily Target</div>
          <div style={{ ...moneyStyle, fontSize: isMobile ? 19 : 23 }}>{manualDailyTarget === null ? "Not set" : formatRupees(manualDailyTarget)}</div>
          <div style={{ color: C.gray, fontSize: 11, marginTop: 5 }}>Optional owner-set goal</div>
        </div>
      </section>

      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "minmax(0,1.05fr) minmax(0,.95fr)", gap: 12 }}>
        <form onSubmit={saveSettings} style={cardStyle}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 14 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 17 }}>Monthly Cost Settings</h2>
              <div style={{ color: C.gray, fontSize: 12, marginTop: 3 }}>Edit costs and save to sync across devices.</div>
            </div>
            {(settingsLoading || staffLoading) && <span style={{ color: C.gray, fontSize: 11 }}>Syncing…</span>}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 11 }}>
            {costInput("Restaurant Rent", "restaurantRent")}
            {costInput("Room Rent", "roomRent")}
            {costInput("Miscellaneous Cost", "miscellaneousCost")}
            {costInput("Break-Even Food Cost %", "foodCostPercent", "%")}
            {costInput("Recipe Fallback Food Cost %", "defaultFoodCostPercent", "%")}
            {costInput("Online Platform Commission", "onlineCommissionPercent", "%")}
            {costInput("Manual Staff Daily Target (0 = off)", "manualDailyTarget")}
          </div>
          <label style={{ display: "block", marginTop: 12 }}>
            <span style={labelStyle}>Food Cost Mode</span>
            <select
              aria-label="Food Cost Mode"
              value={settings.foodCostMode === "vendor" ? "vendor" : "recipe"}
              onChange={(event) => updateSetting("foodCostMode", event.target.value)}
              style={inputStyle}
            >
              <option value="recipe">Mode A — Auto Recipe Cost (Recommended)</option>
              <option value="vendor">Mode B — Actual Vendor Spend</option>
            </select>
          </label>
          <div style={{ marginTop: 15, padding: 13, borderRadius: 12, background: C.bg, border: `1px solid ${C.line}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: 13 }}>Full Monthly Staff Salary</div>
                <div style={{ color: C.gray, fontSize: 11, marginTop: 3 }}>
                  {settings.manualStaffSalaryEnabled ? "Manual override enabled" : `Auto-sum · ${activeStaffCount} active staff · assumes 0 leaves`}
                </div>
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={settings.manualStaffSalaryEnabled === true}
                  onChange={(event) => updateSetting("manualStaffSalaryEnabled", event.target.checked)}
                />
                Manual override
              </label>
            </div>
            <div style={{ ...moneyStyle, fontSize: 20, marginTop: 8 }}>
              {staffLoading && !settings.manualStaffSalaryEnabled ? "Loading…" : formatRupees(monthlyStaffSalary)}
            </div>
            {settings.manualStaffSalaryEnabled && (
              <label style={{ display: "block", marginTop: 10 }}>
                <span style={labelStyle}>Manual monthly staff salary</span>
                <input
                  aria-label="Manual monthly staff salary"
                  type="number"
                  min="0"
                  step="1"
                  value={settings.manualStaffSalary}
                  onChange={(event) => updateSetting("manualStaffSalary", event.target.value)}
                  style={inputStyle}
                />
              </label>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 14 }}>
            <button type="submit" style={{ minHeight: 40, padding: "9px 16px", border: 0, borderRadius: 9, background: "#D96B27", color: "#fff", fontWeight: 900, cursor: "pointer" }}>Save Cost Settings</button>
            {saveMessage && <span role="status" style={{ color: saveMessage.includes("failed") || saveMessage.startsWith("Could") || saveMessage.startsWith("Percent") || saveMessage.startsWith("Enter") ? C.red : C.green, fontSize: 12, fontWeight: 700 }}>{saveMessage}</span>}
          </div>
        </form>

        <div style={{ display: "grid", alignContent: "start", gap: 12 }}>
          <section aria-label="Today's break-even alert" style={{ ...cardStyle, borderColor: dailyDifference === null ? C.line : dailyDifference < 0 ? C.red : C.green }}>
            <div style={{ color: C.gray, fontSize: 11, fontWeight: 900, textTransform: "uppercase", letterSpacing: .7 }}>Live Daily Alert</div>
            {dailyDifference === null ? (
              <div style={{ marginTop: 8, fontWeight: 800 }}>Break-even target unavailable while gross margin is 0%.</div>
            ) : (
              <div style={{ marginTop: 8, fontWeight: 900, fontSize: 15, color: dailyDifference < 0 ? C.red : C.green }}>
                {dailyDifference < 0
                  ? `Target se ${formatRupees(Math.abs(dailyDifference))} kam sale hui aaj`
                  : `Target se ${formatRupees(dailyDifference)} zyada sale hui aaj`}
              </div>
            )}
            <div style={{ color: C.gray, fontSize: 12, marginTop: 7 }}>
              Actual net sales {formatRupees(sales.netToday)} · Target {dailyBreakEvenTarget === null ? "—" : formatRupees(dailyBreakEvenTarget)}
            </div>
          </section>

          <section aria-label="Accounting cycle projection" style={{ ...cardStyle, background: isDark ? "linear-gradient(145deg,#171920,#1B1E26)" : C.card }}>
            <div style={{ color: C.gray, fontSize: 11, fontWeight: 900, textTransform: "uppercase", letterSpacing: .7 }}>Rolling Cycle Projection · {cycle.label}</div>
            <div style={{ color: C.gray, fontSize: 12, marginTop: 8 }}>
              Gross sales {formatRupees(orderSales.grossSales)} · Discounts {formatRupees(orderSales.discounts)} · GST {formatRupees(orderSales.gstCollected)} · Platform commission {formatRupees(orderSales.onlineCommission)}
            </div>
            <div style={{ color: C.gray, fontSize: 12, marginTop: 5 }}>
              Net sales {formatRupees(sales.cycleToDate)} · Average {formatRupees(averageDailySales)}/day · projected net sales {formatRupees(projectedCycleSales)}
            </div>
            <div style={{ color: C.gray, fontSize: 12, marginTop: 5 }}>
              {foodCostMode === "vendor" ? "Vendor + Local Raw Material Spend" : "Auto Recipe Cost"} · CTD food cost {formatRupees(actualFoodCostCycleToDate)} · projected food cost {formatRupees(projectedFoodCost)} · projected operating costs {formatRupees(projectedOperatingExpenses)} · recipe fallback {defaultFoodCostPercent}%
            </div>
            <div style={{ marginTop: 10, fontFamily: "Georgia,serif", fontSize: isMobile ? 18 : 20, fontWeight: 800, color: projectedNet >= 0 ? C.green : C.red }}>
              Is average ke hisaab se cycle-end par {formatRupees(Math.abs(projectedNet))} {projectedNet >= 0 ? "Profit" : "Loss"} bachega.
            </div>
            <div style={{ color: C.gray, fontSize: 12, marginTop: 9 }}>
              {remainingDays > 0
                ? `Break-even ke liye remaining ${remainingDays} days mein ${formatRupees(remainingDailyTarget || 0)} per day sales chahiye.`
                : "Cycle closed: no remaining days for a recovery target."}
            </div>
          </section>

          <section aria-label="Daily sales growth simulator" style={{ ...cardStyle, borderColor: isDark ? "rgba(212,175,55,.28)" : C.line }}>
            <div style={{ color: isDark ? "#E5C158" : C.gold, fontSize: 11, fontWeight: 900, textTransform: "uppercase", letterSpacing: .7 }}>Daily Sales Growth Simulator</div>
            <div style={{ color: C.gray, fontSize: 12, marginTop: 5 }}>Agar daily sale badhegi toh cycle-end profit ka estimate dekhein.</div>
            <label style={{ display: "block", marginTop: 12 }}>
              <span style={{ display: "flex", justifyContent: "space-between", gap: 8, color: C.gray, fontSize: 12, fontWeight: 800 }}>
                <span>Daily Sale Target / What-If</span>
                <strong style={moneyStyle}>{formatRupees(simulatorSale)}/day</strong>
              </span>
              <input
                aria-label="Daily Sale Target / What-If"
                type="range"
                min="3000"
                max="40000"
                step="500"
                value={simulatorSale}
                onChange={(event) => {
                  setSimulatedDailySale(Number(event.target.value));
                  setSimulatorMessage("");
                }}
                style={{ width: "100%", marginTop: 10, accentColor: "#D96B27", touchAction: "pan-y" }}
              />
            </label>
            <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginTop: 3 }}>
              {[2000, 5000, 10000].map((increase) => (
                <button
                  type="button"
                  key={increase}
                  onClick={() => {
                    setSimulatedDailySale((current) => clampDailySale((current ?? simulatorBase) + increase));
                    setSimulatorMessage("");
                  }}
                  style={{ minHeight: 34, padding: "6px 9px", borderRadius: 8, border: `1px solid ${C.line}`, background: C.bg, color: C.ink, fontSize: 11, fontWeight: 800, cursor: "pointer" }}
                >
                  +₹{(increase / 1000).toLocaleString("en-IN")}k/day
                </button>
              ))}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 7, marginTop: 12, fontSize: 12 }}>
              <span style={{ color: C.gray }}>Simulated cycle sales</span>
              <strong style={moneyStyle}>{formatRupees(simulatedCycleSales)}</strong>
              <span style={{ color: C.gray }}>Estimated food cost ({Math.round(simulatorFoodCostRate * 100)}%)</span>
              <strong style={moneyStyle}>{formatRupees(simulatedFoodCost)}</strong>
              <span style={{ color: C.gray }}>Total fixed + operating cost</span>
              <strong style={moneyStyle}>{formatRupees(simulatorFixedAndOperatingCost)}</strong>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap", marginTop: 11, paddingTop: 10, borderTop: `1px solid ${C.line}` }}>
              <span style={{ color: C.gray, fontSize: 12 }}>Simulated Net Profit</span>
              <strong style={{ ...moneyStyle, color: simulatedNetProfit >= 0 ? C.green : C.red, fontSize: 18 }}>{formatRupees(simulatedNetProfit)}</strong>
            </div>
            <div style={{ color: extraSimulatorProfit >= 0 ? C.green : C.red, fontSize: 12, fontWeight: 800, marginTop: 5 }}>
              {formatRupees(Math.abs(extraSimulatorProfit))} {extraSimulatorProfit >= 0 ? "zyada" : "kam"} profit vs current average
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap", marginTop: 12 }}>
              <button type="button" onClick={setStaffTargetFromSimulator} style={{ minHeight: 38, padding: "8px 12px", border: 0, borderRadius: 9, background: "#D96B27", color: "#fff", fontWeight: 900, cursor: "pointer" }}>Set as Floor Staff Target</button>
              {simulatorMessage && <span role="status" style={{ color: simulatorMessage.includes("failed") ? C.red : C.green, fontSize: 11, fontWeight: 700 }}>{simulatorMessage}</span>}
            </div>
          </section>

          <section aria-label="Actual cash flow and advances" style={{ ...cardStyle, borderColor: isDark ? "rgba(212,175,55,.28)" : C.line }}>
            <div style={{ color: isDark ? "#E5C158" : C.gold, fontSize: 11, fontWeight: 900, textTransform: "uppercase", letterSpacing: .7 }}>Actual Cash Flow &amp; Advances</div>
            {cashFlowLoading && <div style={{ color: C.gray, fontSize: 11, marginTop: 6 }}>Syncing advance, vendor payment, and expense records…</div>}
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 7, marginTop: 10, fontSize: 12 }}>
              <span style={{ color: C.gray }}>Total cycle sales (inflow)</span>
              <strong style={moneyStyle}>{formatRupees(sales.cycleToDate)}</strong>
              <span style={{ color: C.gray }}>Staff advances paid in this cycle</span>
              <strong style={moneyStyle}>{formatRupees(staffAdvancesPaid)}</strong>
              <span style={{ color: C.gray }}>Remaining staff salary payable</span>
              <strong style={moneyStyle}>{formatRupees(remainingStaffSalaryPayable)}</strong>
              <span style={{ color: C.gray }}>Vendor payments / advances paid</span>
              <strong style={moneyStyle}>{formatRupees(vendorSpendCyclePayments)}</strong>
              <span style={{ color: C.gray }}>Pending vendor udhaari (credit)</span>
              <strong style={moneyStyle}>{formatRupees(pendingVendorUdhaari)}</strong>
              <span style={{ color: C.gray }}>Rent / room / misc (estimated)</span>
              <strong style={moneyStyle}>{formatRupees(fixedExpensesEstimated)}</strong>
              <span style={{ color: C.gray }}>Daily cash operating expenses</span>
              <strong style={moneyStyle}>{formatRupees(operatingExpensesCycleToDate + otherCashExpenses)}</strong>
            </div>
            <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 10, background: C.bg, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <span style={{ color: C.gray, fontSize: 12, fontWeight: 800 }}>Actual Cash Balance (Haath mein Cash)</span>
              <strong style={{ ...moneyStyle, color: actualCashBalance >= 0 ? C.green : C.red, fontSize: 17 }}>{formatRupees(actualCashBalance)}</strong>
            </div>
            <div style={{ color: C.gray, fontSize: 11, lineHeight: 1.5, marginTop: 9 }}>
              Advances aapke Cash in Hand se kam hote hain, par P&amp;L Profit mein double minus nahi hote (kyunki full salary pehle se fixed cost mein shamil hai).
            </div>
          </section>

          <section aria-label="Kitchen variance and wastage alert" style={{ ...cardStyle, borderColor: baselineReady ? (varianceSinceBaseline > 0 ? C.red : C.green) : C.amber }}>
            <div style={{ color: C.gray, fontSize: 11, fontWeight: 900, textTransform: "uppercase", letterSpacing: .7 }}>Kitchen Variance / Wastage</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 5, marginTop: 9, fontSize: 12 }}>
              <span style={{ color: C.gray }}>CTD vendor raw-material purchases</span>
              <strong style={moneyStyle}>{formatRupees(vendorSpendCycleToDate)}</strong>
              <span style={{ color: C.gray }}>Local sabzi / bazar cash spend</span>
              <strong style={moneyStyle}>{formatRupees(localMarketSpend)}</strong>
              <span style={{ color: C.gray }}>Total raw-material spend</span>
              <strong style={moneyStyle}>{formatRupees(rawMaterialSpendCycleToDate)}</strong>
              <span style={{ color: C.gray }}>CTD theoretical recipe cost</span>
              <strong style={moneyStyle}>{formatRupees(theoreticalRecipeCostCycleToDate)}</strong>
              <span style={{ color: C.gray }}>Current inventory stock value</span>
              <strong style={moneyStyle}>{formatRupees(currentInventoryValue)}</strong>
              <span style={{ color: C.gray }}>Cycle ending / current stock value</span>
              <strong style={moneyStyle}>{periodEndingInventoryValue === null ? "—" : formatRupees(periodEndingInventoryValue)}</strong>
              <span style={{ color: C.gray }}>Tracked-period inventory value change</span>
              <strong style={moneyStyle}>{baselineReady ? `${inventoryValueChange < 0 ? "−" : "+"}${formatRupees(Math.abs(inventoryValueChange))}` : "—"}</strong>
            </div>
            {unpricedSamanCount > 0 && (
              <div role="alert" style={{ marginTop: 10, padding: 10, borderRadius: 9, background: isDark ? "rgba(217,107,39,.12)" : "#FFF7ED", border: `1px solid ${C.amber}`, color: C.amber, fontSize: 12 }}>
                {unpricedSamanCount} stocked Saman item{unpricedSamanCount === 1 ? " has" : "s have"} a zero or missing unit rate; stock value and kitchen variance may be understated.
                {onOpenSaman && <button type="button" onClick={onOpenSaman} style={{ marginLeft: 8, minHeight: 32, padding: "5px 9px", borderRadius: 7, border: `1px solid ${C.amber}`, background: "transparent", color: C.amber, font: "inherit", fontWeight: 800, cursor: "pointer" }}>Saman rates update karo</button>}
              </div>
            )}
            {baselineReady ? (
              <>
                <div style={{ marginTop: 10, fontWeight: 900, color: varianceSinceBaseline > 0 ? C.red : C.green }}>
                  Tracked-period variance {formatRupees(Math.abs(varianceSinceBaseline))} {varianceSinceBaseline > 0 ? "unexplained spend" : "favorable"}{variancePercent === null ? "" : ` · ${Math.round(variancePercent)}%`}
                </div>
                <div style={{ marginTop: 4, color: C.gray, fontSize: 11 }}>
                  Compared: vendor + local purchases {formatRupees(rawMaterialSpendSinceBaseline)} vs recipe cost {formatRupees(recipeCostSinceBaseline)} + stock value change. Baseline {new Date(baselineAt).toLocaleDateString("en-IN")}.
                </div>
              </>
            ) : (
              <div style={{ marginTop: 9, color: C.amber, fontSize: 11 }}>
                {cycle.offset === 0
                  ? "Capturing the opening inventory value; variance will appear after the baseline is saved."
                  : "Opening or closing stock snapshots are unavailable for this closed cycle; variance is not shown."}
              </div>
            )}
          </section>

          <section aria-label="Daily cash and operating expenses" style={cardStyle}>
            <div style={{ color: isDark ? "#E5C158" : C.gold, fontSize: 11, fontWeight: 900, textTransform: "uppercase", letterSpacing: .7 }}>Daily Cash / Operating Expenses</div>
            <div style={{ color: C.gray, fontSize: 11, lineHeight: 1.5, marginTop: 5 }}>
              Saved against {cycle.label}. Local Sabzi / Bazar is included in raw-material spend; remaining categories are operating costs.
            </div>
            <form onSubmit={addOperatingExpense} style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 9, marginTop: 12 }}>
              <label>
                <span style={labelStyle}>Date</span>
                <input
                  aria-label="Operating expense date"
                  type="date"
                  min={cycle.startKey}
                  max={cycle.offset === 0 ? getIndiaDateKey(now) : cycle.endKey}
                  value={expenseDate}
                  onChange={(event) => setExpenseDate(event.target.value)}
                  style={inputStyle}
                  required
                />
              </label>
              <label>
                <span style={labelStyle}>Category</span>
                <select aria-label="Operating expense category" value={expenseCategory} onChange={(event) => setExpenseCategory(event.target.value)} style={inputStyle}>
                  {OPERATING_EXPENSE_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
                </select>
              </label>
              <label>
                <span style={labelStyle}>Amount (₹)</span>
                <input aria-label="Operating expense amount" type="number" min="1" step="1" value={expenseAmount} onChange={(event) => setExpenseAmount(event.target.value)} style={inputStyle} required />
              </label>
              <label>
                <span style={labelStyle}>Note (optional)</span>
                <input aria-label="Operating expense note" value={expenseNote} onChange={(event) => setExpenseNote(event.target.value)} style={inputStyle} maxLength={100} />
              </label>
              <button type="submit" disabled={expenseSaving} style={{ gridColumn: "1 / -1", minHeight: 38, padding: "8px 12px", border: 0, borderRadius: 9, background: "#D96B27", color: "#fff", fontWeight: 900, cursor: expenseSaving ? "wait" : "pointer", opacity: expenseSaving ? .7 : 1 }}>
                {expenseSaving ? "Saving…" : "Add Expense"}
              </button>
            </form>
            {expenseMessage && <div role="status" style={{ color: expenseMessage.includes("failed") || expenseMessage.startsWith("Could") || expenseMessage.startsWith("Enter") ? C.red : C.green, fontSize: 11, fontWeight: 700, marginTop: 8 }}>{expenseMessage}</div>}
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 12, padding: "8px 0", borderTop: `1px solid ${C.line}`, fontSize: 12 }}>
              <span style={{ color: C.gray }}>Tracked expense total · food purchases {formatRupees(localMarketSpend)} · other operating {formatRupees(nonFoodOperatingExpensesCycleToDate)}</span>
              <strong style={moneyStyle}>{formatRupees(operatingExpensesCycleToDate)}</strong>
            </div>
            <div style={{ display: "grid", gap: 5, marginTop: 5, maxHeight: 190, overflowY: "auto" }}>
              {[...operatingExpenses].sort((a, b) => String(b.date).localeCompare(String(a.date))).map((entry) => (
                <div key={entry.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "7px 0", borderBottom: `1px solid ${C.line}`, fontSize: 11 }}>
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ color: C.ink }}>{entry.category}</strong>
                    <span style={{ color: C.gray }}> · {entry.date}{entry.note ? ` · ${entry.note}` : ""}</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 7, flexShrink: 0 }}>
                    <strong style={moneyStyle}>{formatRupees(entry.amount)}</strong>
                    <button type="button" disabled={expenseSaving} aria-label={`Remove ${entry.category} expense`} onClick={() => removeOperatingExpense(entry.id)} style={{ border: `1px solid ${C.line}`, borderRadius: 6, background: C.bg, color: C.red, padding: "4px 7px", cursor: "pointer" }}>×</button>
                  </div>
                </div>
              ))}
              {operatingExpenses.length === 0 && <div style={{ color: C.gray, fontSize: 11, padding: "6px 0" }}>No operating expenses recorded for this cycle.</div>}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

export default ProfitLossView;
