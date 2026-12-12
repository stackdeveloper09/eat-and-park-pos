import React, { useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "./firebase";

const SETTINGS_KEY = "staff_profit_loss_settings";
const SETTINGS_REF = doc(db, "settings", "profitLoss");
const DEFAULT_SETTINGS = {
  restaurantRent: 28000,
  roomRent: 5000,
  miscellaneousCost: 0,
  foodCostPercent: 35,
  manualStaffSalaryEnabled: false,
  manualStaffSalary: 0,
};

const readLocalSettings = () => {
  try {
    const saved = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) || "{}");
    return { ...DEFAULT_SETTINGS, ...saved };
  } catch {
    return DEFAULT_SETTINGS;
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

const formatRupees = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;

function ProfitLossView({ C, isMobile, orders = [] }) {
  const [settings, setSettings] = useState(readLocalSettings);
  const [staff, setStaff] = useState([]);
  const [staffLoading, setStaffLoading] = useState(true);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [error, setError] = useState("");
  const [saveMessage, setSaveMessage] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const isDark = C.bg === "#0B0F17" || C.bg === "#0b0f17";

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
      SETTINGS_REF,
      (snapshot) => {
        if (snapshot.exists()) {
          const nextSettings = { ...DEFAULT_SETTINGS, ...snapshot.data() };
          setSettings(nextSettings);
          try {
            window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(nextSettings));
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

  const activeStaffSalary = useMemo(
    () => staff.filter((member) => member.active !== false).reduce((total, member) => total + staffSalary(member), 0),
    [staff]
  );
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

  const sales = useMemo(() => {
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
    return {
      today: sumSales(monthOrders.filter((order) => toMillis(order.createdAt) >= startOfToday)),
      monthToDate: sumSales(monthOrders),
    };
  }, [orders, now]);

  const date = new Date(now);
  const elapsedDays = date.getDate();
  const daysInMonth = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  const remainingDays = Math.max(0, daysInMonth - elapsedDays);
  const averageDailySales = sales.monthToDate / Math.max(1, elapsedDays);
  const projectedMonthEndSales = averageDailySales * 30;
  const projectedNet = projectedMonthEndSales * grossMarginRatio - totalFixedCost;
  const remainingDailyTarget = monthlyBreakEvenSales === null || remainingDays === 0
    ? null
    : Math.max(0, Math.round((monthlyBreakEvenSales - sales.monthToDate) / remainingDays));
  const dailyDifference = dailyBreakEvenTarget === null ? null : Math.round(sales.today - dailyBreakEvenTarget);

  const updateSetting = (key, value) => {
    setSettings((current) => ({ ...current, [key]: value }));
    setSaveMessage("");
  };

  const saveSettings = async (event) => {
    event.preventDefault();
    const numericFields = ["restaurantRent", "roomRent", "miscellaneousCost", "manualStaffSalary", "foodCostPercent"];
    const nextSettings = { ...settings };
    for (const field of numericFields) {
      const value = Number(settings[field]);
      if (!Number.isFinite(value) || value < 0 || (field === "foodCostPercent" && value > 100)) {
        setSaveMessage(field === "foodCostPercent"
          ? "Food Cost Percentage must be between 0 and 100."
          : "Enter valid non-negative monthly costs.");
        return;
      }
      nextSettings[field] = value;
    }

    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(nextSettings));
    } catch (storageError) {
      console.error("Profit & Loss settings local save failed:", storageError);
      setSaveMessage("Could not save settings on this device. Check browser storage permissions.");
      return;
    }

    setSettings(nextSettings);
    try {
      await setDoc(SETTINGS_REF, { ...nextSettings, updatedAt: Date.now() }, { merge: true });
      setError("");
      setSaveMessage("Settings saved and synced across devices.");
    } catch (saveError) {
      console.error("Profit & Loss settings cloud save failed:", saveError);
      setError(`Cloud sync failed: ${saveError.message}`);
      setSaveMessage("Saved on this device only; cloud sync failed.");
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
          max={field === "foodCostPercent" ? "100" : undefined}
          step={field === "foodCostPercent" ? "0.1" : "1"}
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
        <div style={{ color: C.gray, fontSize: 13 }}>Monthly cost planning, live sales pace, and break-even targets.</div>
      </header>

      {error && <div role="alert" style={{ ...surface, marginBottom: 12, padding: 12, borderColor: C.red, color: C.red, fontSize: 12 }}>{error}</div>}

      <section aria-label="Profit and loss summary" style={{ display: "grid", gridTemplateColumns: isMobile ? "repeat(2,minmax(0,1fr))" : "repeat(4,minmax(0,1fr))", gap: 10, marginBottom: 14 }}>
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
          <div style={labelStyle}>Daily Break-Even Target</div>
          <div style={{ ...moneyStyle, fontSize: isMobile ? 19 : 23 }}>{dailyBreakEvenTarget === null ? "—" : formatRupees(dailyBreakEvenTarget)}</div>
          <div style={{ color: C.gray, fontSize: 11, marginTop: 5 }}>Monthly target ÷ 30 days</div>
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
            {costInput("Food Cost Percentage", "foodCostPercent", "%")}
          </div>
          <div style={{ marginTop: 15, padding: 13, borderRadius: 12, background: C.bg, border: `1px solid ${C.line}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: 13 }}>Full Monthly Staff Salary</div>
                <div style={{ color: C.gray, fontSize: 11, marginTop: 3 }}>
                  {settings.manualStaffSalaryEnabled ? "Manual override enabled" : `Auto-sum · ${staff.filter((member) => member.active !== false).length} active staff · assumes 0 leaves`}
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

          <section aria-label="Month-end projection" style={{ ...cardStyle, background: isDark ? "linear-gradient(145deg,#171920,#1B1E26)" : C.card }}>
            <div style={{ color: C.gray, fontSize: 11, fontWeight: 900, textTransform: "uppercase", letterSpacing: .7 }}>Rolling Month-End Projection</div>
            <div style={{ color: C.gray, fontSize: 12, marginTop: 8 }}>
              MTD sales {formatRupees(sales.monthToDate)} · Average {formatRupees(averageDailySales)}/day · projected sales {formatRupees(projectedMonthEndSales)}
            </div>
            <div style={{ marginTop: 10, fontFamily: "Georgia,serif", fontSize: isMobile ? 18 : 20, fontWeight: 800, color: projectedNet >= 0 ? C.green : C.red }}>
              Is average ke hisaab se Month-End mein {formatRupees(Math.abs(projectedNet))} {projectedNet >= 0 ? "Profit" : "Loss"} bachega.
            </div>
            <div style={{ color: C.gray, fontSize: 12, marginTop: 9 }}>
              {remainingDays > 0
                ? `Break-even ke liye remaining ${remainingDays} days mein ${formatRupees(remainingDailyTarget || 0)} per day sales chahiye.`
                : "Month-end: no remaining days for a recovery target."}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

export default ProfitLossView;
