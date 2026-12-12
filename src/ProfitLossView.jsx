import React, { useMemo, useState } from "react";
import { calculateProfitLossData, getAccountingCycle, saveProfitLossSettings, useProfitLossData } from "./lib/profitLossData";

const formatRupees = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;

function ProfitLossView({ C, isMobile, orders = [] }) {
  const [saveMessage, setSaveMessage] = useState("");
  const [cycleOffset, setCycleOffset] = useState(0);
  const {
    settings, setSettings, staff, staffLoading, settingsLoading, error, setError, now,
    vendorRequirements, advances, legacyAdvances, vendorPayments, vendorPaymentRequests,
    expenses, cashFlowLoading, inventoryItems, stockValueSnapshots,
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
      expenses
    ),
    [
      settings, staff, orders, now, vendorRequirements, inventoryItems, stockValueSnapshots,
      cycleOffset, advances, legacyAdvances, vendorPayments, vendorPaymentRequests, expenses,
    ]
  );
  const {
    activeStaffCount, monthlyStaffSalary, totalFixedCost, grossMarginRatio,
    monthlyBreakEvenSales, dailyBreakEvenTarget, manualDailyTarget, sales, remainingDays,
    averageDailySales, projectedCycleSales, projectedNet, remainingDailyTarget,
    foodCostMode, defaultFoodCostPercent, actualFoodCostCycleToDate, projectedFoodCost,
    theoreticalRecipeCostCycleToDate, vendorSpendCycleToDate, currentInventoryValue,
    periodEndingInventoryValue,
    inventoryValueChange, baselineAt, baselineReady, vendorSpendSinceBaseline,
    recipeCostSinceBaseline, varianceSinceBaseline, variancePercent, cycle,
    staffAdvancesPaid, remainingStaffSalaryPayable, vendorSpendCyclePayments,
    fixedExpensesEstimated, otherCashExpenses, actualCashBalance,
  } = calculations;
  const dailyDifference = dailyBreakEvenTarget === null ? null : Math.round(sales.today - dailyBreakEvenTarget);
  const cycleOptions = useMemo(
    () => Array.from({ length: 13 }, (_, index) => getAccountingCycle(now, -index)),
    [now]
  );

  const updateSetting = (key, value) => {
    setSettings((current) => ({ ...current, [key]: value }));
    setSaveMessage("");
  };

  const saveSettings = async (event) => {
    event.preventDefault();
    const numericFields = [
      "restaurantRent", "roomRent", "miscellaneousCost", "manualStaffSalary",
      "foodCostPercent", "defaultFoodCostPercent", "manualDailyTarget",
    ];
    const nextSettings = { ...settings };
    for (const field of numericFields) {
      const value = Number(settings[field]);
      if (!Number.isFinite(value) || value < 0
        || (["foodCostPercent", "defaultFoodCostPercent"].includes(field) && value > 100)) {
        setSaveMessage(["foodCostPercent", "defaultFoodCostPercent"].includes(field)
          ? "Food cost percentages must be between 0 and 100."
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
          max={["foodCostPercent", "defaultFoodCostPercent"].includes(field) ? "100" : undefined}
          step={["foodCostPercent", "defaultFoodCostPercent"].includes(field) ? "0.1" : "1"}
          value={settings[field]}
          onChange={(event) => updateSetting(field, event.target.value)}
          style={{ ...inputStyle, paddingRight: suffix ? 34 : 12 }}
        />
        {suffix && <span style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", color: C.gray, fontWeight: 700 }}>{suffix}</span>}
      </div>
    </label>
  );

  return (
    <div style={{ maxWidth: 1180, margin: "0 auto", color: C.ink }}>
      <header style={{ ...surface, padding: isMobile ? 16 : 22, marginBottom: 14, background: isDark ? "radial-gradient(ellipse at top right, rgba(217,107,39,.14), transparent 55%), linear-gradient(135deg,#14161C,#0D0E12)" : C.card }}>
        <div style={{ color: isDark ? "#E5C158" : C.gold, textTransform: "uppercase", letterSpacing: 1.4, fontSize: 11, fontWeight: 900 }}>Finance · Planning</div>
        <h1 style={{ margin: "5px 0 4px", fontFamily: "Georgia, serif", fontSize: isMobile ? 22 : 28 }}>Profit &amp; Loss / Break-Even</h1>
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
          <div style={{ color: C.gray, fontSize: 11, marginTop: 5 }}>Live non-cancelled POS orders</div>
        </div>
        <div style={kpiStyle}>
          <div style={labelStyle}>Cycle-to-Date Sales</div>
          <div style={{ ...moneyStyle, fontSize: isMobile ? 19 : 23 }}>{formatRupees(sales.cycleToDate)}</div>
          <div style={{ color: C.gray, fontSize: 11, marginTop: 5 }}>{cycle.label}</div>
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
            {saveMessage && <span role="status" style={{ color: saveMessage.includes("failed") || saveMessage.startsWith("Could") || saveMessage.startsWith("Food") || saveMessage.startsWith("Enter") ? C.red : C.green, fontSize: 12, fontWeight: 700 }}>{saveMessage}</span>}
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
              Actual {formatRupees(sales.today)} · Target {dailyBreakEvenTarget === null ? "—" : formatRupees(dailyBreakEvenTarget)}
            </div>
          </section>

          <section aria-label="Accounting cycle projection" style={{ ...cardStyle, background: isDark ? "linear-gradient(145deg,#171920,#1B1E26)" : C.card }}>
            <div style={{ color: C.gray, fontSize: 11, fontWeight: 900, textTransform: "uppercase", letterSpacing: .7 }}>Rolling Cycle Projection · {cycle.label}</div>
            <div style={{ color: C.gray, fontSize: 12, marginTop: 8 }}>
              CTD sales {formatRupees(sales.cycleToDate)} · Average {formatRupees(averageDailySales)}/day · projected cycle sales {formatRupees(projectedCycleSales)}
            </div>
            <div style={{ color: C.gray, fontSize: 12, marginTop: 5 }}>
              {foodCostMode === "vendor" ? "Actual Vendor Spend" : "Auto Recipe Cost"} · CTD food cost {formatRupees(actualFoodCostCycleToDate)} · projected food cost {formatRupees(projectedFoodCost)} · recipe fallback {defaultFoodCostPercent}%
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
              <span style={{ color: C.gray }}>Fixed expenses (estimated)</span>
              <strong style={moneyStyle}>{formatRupees(fixedExpensesEstimated)}</strong>
              <span style={{ color: C.gray }}>Other cash expenses</span>
              <strong style={moneyStyle}>{formatRupees(otherCashExpenses)}</strong>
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
              <span style={{ color: C.gray }}>CTD theoretical recipe cost</span>
              <strong style={moneyStyle}>{formatRupees(theoreticalRecipeCostCycleToDate)}</strong>
              <span style={{ color: C.gray }}>Current inventory stock value</span>
              <strong style={moneyStyle}>{formatRupees(currentInventoryValue)}</strong>
              <span style={{ color: C.gray }}>Cycle ending / current stock value</span>
              <strong style={moneyStyle}>{periodEndingInventoryValue === null ? "—" : formatRupees(periodEndingInventoryValue)}</strong>
              <span style={{ color: C.gray }}>Tracked-period inventory value change</span>
              <strong style={moneyStyle}>{baselineReady ? `${inventoryValueChange < 0 ? "−" : "+"}${formatRupees(Math.abs(inventoryValueChange))}` : "—"}</strong>
            </div>
            {baselineReady ? (
              <>
                <div style={{ marginTop: 10, fontWeight: 900, color: varianceSinceBaseline > 0 ? C.red : C.green }}>
                  Tracked-period variance {formatRupees(Math.abs(varianceSinceBaseline))} {varianceSinceBaseline > 0 ? "unexplained spend" : "favorable"}{variancePercent === null ? "" : ` · ${Math.round(variancePercent)}%`}
                </div>
                <div style={{ marginTop: 4, color: C.gray, fontSize: 11 }}>
                  Compared: cycle vendor spend {formatRupees(vendorSpendSinceBaseline)} vs cycle recipe cost {formatRupees(recipeCostSinceBaseline)} + stock value change. Baseline {new Date(baselineAt).toLocaleDateString("en-IN")}.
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
        </div>
      </div>
    </div>
  );
}

export default ProfitLossView;
