const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const parseUtcDay = (dateKey) => {
  if (!DATE_KEY_RE.test(String(dateKey || ""))) return null;
  const [y, m, d] = String(dateKey).split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};

const formatUtcDay = (utcMs) => {
  const dt = new Date(utcMs);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
};

export function formatPaymentDisplayStatus(status) {
  const raw = String(status || "").trim();
  if (!raw) return "Pending";
  if (raw.toLowerCase() === "confirmed") return "Paid";
  return raw;
}

export function isUtrExempt(mode, internalClearing = false) {
  if (internalClearing === true) return true;
  const normalized = String(mode || "").trim().toLowerCase();
  return normalized === "cash" || normalized === "adjustment" || normalized === "internal";
}

export function generatePaymentInvoiceNumber(paymentId = "", dateKey = "") {
  const cleanDate = DATE_KEY_RE.test(String(dateKey || ""))
    ? String(dateKey).replace(/-/g, "")
    : formatUtcDay(Date.now()).replace(/-/g, "");
  const suffix = String(paymentId || "")
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(-6)
    .toUpperCase() || Math.random().toString(36).slice(2, 8).toUpperCase();
  return `INV-${cleanDate}-${suffix}`;
}

export function computeEffectiveDueDate(vendor, requirements = []) {
  if (DATE_KEY_RE.test(String(vendor?.nextDueDate || ""))) {
    return String(vendor.nextDueDate);
  }
  const termDays = Number(vendor?.creditTermDays) || 0;
  if (termDays <= 0 || !Array.isArray(requirements) || !requirements.length) {
    return null;
  }
  const relevantDates = requirements
    .filter((entry) => entry.vendorId === vendor?.id
      && ["Received", "Partial", "Approved"].includes(entry.status))
    .map((entry) => String(entry.receivedDate || entry.date || "").slice(0, 10))
    .filter((d) => DATE_KEY_RE.test(d))
    .sort();
  if (!relevantDates.length) return null;
  const baseMs = parseUtcDay(relevantDates[0]);
  if (baseMs === null) return null;
  return formatUtcDay(baseMs + termDays * DAY_MS);
}

export function getVendorDueStatus(vendor, { today, dueAmount = 0, requirements = [] } = {}) {
  const due = Number(dueAmount) || 0;
  if (due <= 0) {
    return { status: "settled", label: "Settled", daysDiff: null, dueDate: null, alertLevel: "none" };
  }
  const dueDate = computeEffectiveDueDate(vendor, requirements);
  const todayMs = parseUtcDay(today || formatUtcDay(Date.now()));
  const dueMs = dueDate ? parseUtcDay(dueDate) : null;
  if (dueMs === null || todayMs === null) {
    return { status: "due", label: "Due", daysDiff: null, dueDate: null, alertLevel: "none" };
  }
  const daysDiff = Math.round((dueMs - todayMs) / DAY_MS);
  if (daysDiff < 0) {
    const overdue = Math.abs(daysDiff);
    return {
      status: "overdue",
      label: `Overdue by ${overdue} day${overdue === 1 ? "" : "s"}`,
      daysDiff,
      dueDate,
      alertLevel: "critical",
    };
  }
  if (daysDiff === 0) {
    return { status: "due", label: "Due today", daysDiff: 0, dueDate, alertLevel: "warning" };
  }
  if (daysDiff <= 3) {
    return {
      status: "due",
      label: `Due in ${daysDiff} day${daysDiff === 1 ? "" : "s"}`,
      daysDiff,
      dueDate,
      alertLevel: "warning",
    };
  }
  return {
    status: "due",
    label: `Due in ${daysDiff} days`,
    daysDiff,
    dueDate,
    alertLevel: "ok",
  };
}

export function getVendorCreditStatus(dueAmount, creditLimit, pendingOrderAmount = 0) {
  const limit = Number(creditLimit) || 0;
  const currentDue = Math.max(0, Number(dueAmount) || 0);
  const added = Math.max(0, Number(pendingOrderAmount) || 0);
  const projectedDue = currentDue + added;
  if (limit <= 0) {
    return {
      hasLimit: false,
      limit: 0,
      currentDue,
      projectedDue,
      percent: 0,
      projectedPercent: 0,
      effectivePercent: 0,
      remaining: null,
      level: "none",
      label: "",
    };
  }
  const percent = (currentDue / limit) * 100;
  const projectedPercent = (projectedDue / limit) * 100;
  const effectivePercent = added > 0 ? projectedPercent : percent;
  const rounded = Math.round(effectivePercent);
  let level = "ok";
  let label = `${rounded}% of credit limit`;
  if (effectivePercent > 100) {
    level = "exceeded";
    label = added > 0
      ? `Credit Limit Exceeded (Projected ${rounded}%)`
      : "Credit Limit Exceeded";
  } else if (effectivePercent >= 85) {
    level = "danger";
    label = `Credit Limit ${rounded}% Reached`;
  } else if (effectivePercent >= 75) {
    level = "warning";
    label = `Credit Limit ${rounded}% Used`;
  }
  return {
    hasLimit: true,
    limit,
    currentDue,
    projectedDue,
    percent,
    projectedPercent,
    effectivePercent,
    remaining: limit - projectedDue,
    level,
    label,
  };
}

export function matchesVendorLedgerFilter(vendor, { statusFilter = "all", search = "", dueStatus = null } = {}) {
  const normalizedFilter = String(statusFilter || "all").trim().toLowerCase();
  const isActive = vendor?.active !== false;
  const dueState = dueStatus?.status || ((Number(vendor?.due) || 0) > 0 ? "due" : "settled");

  if (normalizedFilter && normalizedFilter !== "all") {
    if (normalizedFilter === "active" && !isActive) return false;
    if (normalizedFilter === "settled" && dueState !== "settled") return false;
    if (normalizedFilter === "overdue" && dueState !== "overdue") return false;
    if (normalizedFilter === "due" && dueState !== "due" && dueState !== "overdue") return false;
  }

  const query = String(search || "").trim().toLowerCase();
  if (!query) return true;
  const haystacks = [
    vendor?.name,
    vendor?.phone,
    vendor?.category,
    isActive ? "active" : "inactive",
    dueState,
    dueStatus?.label,
  ];
  return haystacks.some((value) => String(value || "").toLowerCase().includes(query));
}

export function buildVendorAlertDigest(vendorRows = [], { today, requirements = [] } = {}) {
  const alerts = [];
  for (const vendor of vendorRows) {
    const dueStatus = getVendorDueStatus(vendor, { today, dueAmount: vendor.due, requirements });
    const creditStatus = getVendorCreditStatus(vendor.due, vendor.creditLimit);
    if (dueStatus.alertLevel === "critical" || dueStatus.alertLevel === "warning") {
      alerts.push({
        key: `due:${vendor.id}:${dueStatus.status}:${dueStatus.dueDate || today}`,
        vendorId: vendor.id,
        vendorName: vendor.name || "Vendor",
        kind: "due",
        level: dueStatus.alertLevel,
        title: `${vendor.name || "Vendor"} · ${dueStatus.label}`,
        body: `Outstanding balance ₹${Number(vendor.due || 0).toFixed(2)} (${dueStatus.label}).`,
      });
    }
    if (creditStatus.level === "exceeded" || creditStatus.level === "danger") {
      alerts.push({
        key: `credit:${vendor.id}:${creditStatus.level}:${today}`,
        vendorId: vendor.id,
        vendorName: vendor.name || "Vendor",
        kind: "credit",
        level: creditStatus.level === "exceeded" ? "critical" : "warning",
        title: `${vendor.name || "Vendor"} · ${creditStatus.label}`,
        body: `Current due ₹${Number(vendor.due || 0).toFixed(2)} vs credit limit ₹${Number(vendor.creditLimit || 0).toFixed(2)}.`,
      });
    }
  }
  return alerts;
}
