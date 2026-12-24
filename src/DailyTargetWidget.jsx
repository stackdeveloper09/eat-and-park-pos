import React, { useMemo } from "react";
import { collectedAmount } from "./lib/billing";
import { calculateProfitLossData, useProfitLossData } from "./lib/profitLossData";

const formatRupees = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;

const toMillis = (value) => {
  if (typeof value === "number") return value;
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (typeof value?.seconds === "number") return value.seconds * 1000;
  return Number(value) || 0;
};

const isExcludedFromDailyTarget = (order) => (
  !order
  || order.status === "cancelled"
  || order.status === "deleted"
  || order.status === "voided"
  || order.deleted === true
  || order.isDeleted === true
  || Boolean(order.deletedAt)
  || order.status === "estimate"
  || order.orderType === "estimate"
  || order.isEstimate === true
  || order.paymentStatus === "estimate"
);

function DailyTargetWidget({ C, isMobile, orders = [], todayRevenue, onOpen }) {
  const {
    settings, staff, staffLoading, settingsLoading, now, error,
    vendorRequirements, inventoryItems, stockValueSnapshots,
  } = useProfitLossData({ includeCashFlow: false });
  const calculations = useMemo(
    () => calculateProfitLossData(settings, staff, orders, now, vendorRequirements, inventoryItems, stockValueSnapshots),
    [settings, staff, orders, now, vendorRequirements, inventoryItems, stockValueSnapshots]
  );
  const { dailyBreakEvenTarget, manualDailyTarget } = calculations;
  // Match Revenue today exactly: only collected/paid amounts (no unpaid/due balances, cancelled, deleted, or estimates).
  const paidOrdersTodayTotal = useMemo(() => {
    if (Number.isFinite(todayRevenue)) return Math.max(0, todayRevenue);
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const startMs = startOfToday.getTime();
    return orders
      .filter((order) => toMillis(order?.createdAt) >= startMs && !isExcludedFromDailyTarget(order))
      .reduce((sum, order) => sum + collectedAmount(order), 0);
  }, [orders, todayRevenue, now]);
  const target = manualDailyTarget ?? dailyBreakEvenTarget;
  const targetLabel = manualDailyTarget === null ? "BREAK-EVEN" : "STAFF TARGET";
  const targetAvailable = target !== null;
  const metTarget = targetAvailable && paidOrdersTodayTotal >= target;
  const progress = targetAvailable && target > 0
    ? Math.min(100, (paidOrdersTodayTotal / target) * 100)
    : targetAvailable && paidOrdersTodayTotal > 0 ? 100 : 0;
  const gap = targetAvailable ? Math.round(Math.abs(paidOrdersTodayTotal - target)) : 0;
  const isDark = C.bg === "#0B0F17" || C.bg === "#0b0f17";
  const syncing = staffLoading || settingsLoading;
  const statusColor = error ? C.amber : metTarget ? C.green : C.red;
  const statusText = error
    ? "Sync issue"
    : !targetAvailable
    ? "Target unavailable"
    : metTarget
      ? `Target Done! +${formatRupees(gap)}`
      : `${formatRupees(gap)} aur chahiye`;

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open Profit and Loss calculator. Today's sale ${formatRupees(paidOrdersTodayTotal)}; ${targetLabel.toLowerCase()} ${targetAvailable ? formatRupees(target) : "unavailable"}.`}
      title={error || "Open the full Profit & Loss / Break-Even Calculator"}
      style={{
        display: "grid",
        gridTemplateColumns: isMobile ? "minmax(0,1fr) auto" : "minmax(190px,auto) minmax(100px,1fr) auto",
        alignItems: "center",
        gap: isMobile ? "7px 12px" : 14,
        width: "100%",
        minWidth: 0,
        marginBottom: 10,
        padding: isMobile ? "9px 11px" : "9px 14px",
        border: `1px solid ${isDark ? "rgba(212,175,55,.3)" : C.line}`,
        borderRadius: 12,
        background: isDark
          ? "radial-gradient(ellipse at top right, rgba(217,107,39,.1), transparent 55%), linear-gradient(135deg,#171920,#1B1E26)"
          : C.card,
        color: C.ink,
        boxShadow: isDark ? "0 8px 24px rgba(0,0,0,.18)" : "0 4px 14px rgba(15,23,42,.06)",
        font: "inherit",
        textAlign: "left",
        cursor: "pointer",
      }}
    >
      <span style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0, whiteSpace: "nowrap", gridColumn: isMobile ? "1 / -1" : undefined }}>
        <span style={{ color: isDark ? "#E5C158" : C.gold, fontSize: 10, fontWeight: 900, letterSpacing: ".07em" }}>{targetLabel}</span>
        <span style={{ width: 1, height: 16, background: C.line, flexShrink: 0 }} />
        <span style={{ fontSize: isMobile ? 11 : 12, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>
          {syncing ? "Syncing…" : `${formatRupees(paidOrdersTodayTotal)} / ${targetAvailable ? formatRupees(target) : "—"}`}
        </span>
      </span>

      <span
        aria-label={`Daily target ${Math.round(progress)}% achieved`}
        style={{
          display: "block",
          gridColumn: isMobile ? "1" : undefined,
          height: 7,
          minWidth: 0,
          overflow: "hidden",
          borderRadius: 99,
          background: isDark ? "#29251F" : C.light,
          boxShadow: isDark ? "inset 0 1px 2px rgba(0,0,0,.35)" : "inset 0 1px 2px rgba(15,23,42,.1)",
        }}
      >
        <span style={{
          display: "block",
          width: `${progress}%`,
          height: "100%",
          borderRadius: "inherit",
          background: metTarget
            ? "linear-gradient(90deg,#16845b,#35B77E)"
            : "linear-gradient(90deg,#B44734,#D96B27)",
          transition: "width .35s ease",
        }} />
      </span>

      <span style={{
        justifySelf: "end",
        gridColumn: isMobile ? "2" : undefined,
        whiteSpace: "nowrap",
        color: targetAvailable ? statusColor : C.gray,
        background: error ? C.amberLight : targetAvailable ? (metTarget ? C.greenLight : C.redLight) : C.light,
        borderRadius: 99,
        padding: "5px 9px",
        fontSize: isMobile ? 10 : 11,
        fontWeight: 900,
        fontVariantNumeric: "tabular-nums",
      }}>
        {syncing ? "Syncing…" : statusText}
      </span>
    </button>
  );
}

export default DailyTargetWidget;
