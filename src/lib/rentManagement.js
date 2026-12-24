export const RENT_PAYMENT_MODES = ["Cash", "UPI", "Bank"];
export const RENT_STATUSES = ["Pending", "Partial", "Paid"];

const MONTH_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

export function toNonNegativeNumber(value, fallback = 0) {
  if (value === null || value === undefined || value === "") return fallback;
  const cleaned = typeof value === "string" ? value.replace(/[₹,\s]/g, "") : value;
  if (cleaned === "") return fallback;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? round2(num) : fallback;
}

export function isValidMonthKey(value) {
  return MONTH_KEY_RE.test(String(value || "").trim());
}

export function isValidDateKey(value) {
  return DATE_KEY_RE.test(String(value || "").trim());
}

export function buildRentRecordId(propertyId, monthKey) {
  const safePropertyId = String(propertyId || "").trim().replace(/[^A-Za-z0-9_-]/g, "");
  const safeMonth = String(monthKey || "").trim();
  if (!safePropertyId || !isValidMonthKey(safeMonth)) return "";
  return `${safePropertyId}_${safeMonth}`;
}

export function shiftMonthKey(monthKey, offset) {
  if (!isValidMonthKey(monthKey)) return monthKey;
  const [year, month] = monthKey.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1 + Number(offset || 0), 1));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function formatMonthYearLabel(monthKey) {
  if (!isValidMonthKey(monthKey)) return String(monthKey || "—");
  const [year, month] = monthKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, 1));
  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function formatRentCurrency(value) {
  const amount = Number(value);
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: Number.isInteger(safe) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function sanitizeIndianPhone10(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) return digits;
  if (digits.length === 11 && digits.startsWith("0") && /^[6-9]\d{9}$/.test(digits.slice(1))) {
    return digits.slice(1);
  }
  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]\d{9}$/.test(digits.slice(2))) {
    return digits.slice(2);
  }
  return "";
}

export function calculateRentSummary({
  rentAmount = 0,
  extraCharges = 0,
  paidAmount = 0,
  statusOverride = "",
} = {}) {
  const rent = toNonNegativeNumber(rentAmount, 0);
  const extra = toNonNegativeNumber(extraCharges, 0);
  const paid = toNonNegativeNumber(paidAmount, 0);
  const totalDue = round2(rent + extra);
  const balanceDue = round2(Math.max(0, totalDue - paid));

  let status;
  if (RENT_STATUSES.includes(statusOverride)) {
    status = statusOverride;
  } else if (totalDue > 0 && paid >= totalDue) {
    status = "Paid";
  } else if (paid > 0) {
    status = "Partial";
  } else {
    status = "Pending";
  }

  return {
    rentAmount: rent,
    extraCharges: extra,
    totalDue,
    paidAmount: paid,
    balanceDue,
    status,
  };
}

export function normalizeRentProperty(raw) {
  if (!raw) return null;
  const dueDayNum = Math.round(Number(raw.dueDay));
  const dueDay = Number.isFinite(dueDayNum) && dueDayNum >= 1 && dueDayNum <= 31 ? dueDayNum : 5;
  return {
    id: String(raw.id || ""),
    outletName: String(raw.outletName || "").trim(),
    landlordName: String(raw.landlordName || "").trim(),
    phone: sanitizeIndianPhone10(raw.phone) || String(raw.phone || "").replace(/\D/g, "").slice(-10),
    monthlyRent: toNonNegativeNumber(raw.monthlyRent, 0),
    extraCharges: toNonNegativeNumber(raw.extraCharges, 0),
    dueDay,
    active: raw.active !== false,
    createdAt: raw.createdAt || null,
    updatedAt: raw.updatedAt || null,
    updatedBy: String(raw.updatedBy || ""),
  };
}

export function resolveRentRecordForMonth(property, existingRecord, monthKey) {
  const prop = property ? normalizeRentProperty(property) : null;
  const rec = existingRecord || null;
  const rentAmount = rec && rec.rentAmount !== undefined && rec.rentAmount !== null
    ? toNonNegativeNumber(rec.rentAmount, 0)
    : (prop?.monthlyRent || 0);
  const extraCharges = rec && rec.extraCharges !== undefined && rec.extraCharges !== null
    ? toNonNegativeNumber(rec.extraCharges, 0)
    : (prop?.extraCharges || 0);
  const paidAmount = rec ? toNonNegativeNumber(rec.paidAmount, 0) : 0;
  const statusOverride = rec && RENT_STATUSES.includes(rec.status) ? rec.status : "";
  const summary = calculateRentSummary({
    rentAmount,
    extraCharges,
    paidAmount,
    statusOverride,
  });

  const resolvedPropertyId = String(rec?.propertyId || prop?.id || "");
  const resolvedMonth = isValidMonthKey(rec?.month) ? rec.month : monthKey;

  return {
    id: rec?.id || buildRentRecordId(resolvedPropertyId, resolvedMonth),
    propertyId: resolvedPropertyId,
    outletName: String(rec?.outletName || prop?.outletName || "Outlet").trim(),
    landlordName: String(rec?.landlordName || prop?.landlordName || "").trim(),
    phone: sanitizeIndianPhone10(rec?.phone) || sanitizeIndianPhone10(prop?.phone) || "",
    dueDay: prop?.dueDay || 5,
    month: resolvedMonth,
    ...summary,
    paymentDate: isValidDateKey(rec?.paymentDate) ? rec.paymentDate : "",
    paymentMode: RENT_PAYMENT_MODES.includes(rec?.paymentMode) ? rec.paymentMode : "Cash",
    note: String(rec?.note || "").trim(),
    hasSavedRecord: Boolean(rec),
    createdAt: rec?.createdAt || null,
    updatedAt: rec?.updatedAt || null,
    updatedByName: String(rec?.updatedByName || "").trim(),
  };
}

export function buildRentWhatsAppMessage(entry) {
  const monthLabel = formatMonthYearLabel(entry?.month);
  const statusUpper = String(entry?.status || "Pending").toUpperCase();
  const isPaid = statusUpper === "PAID";
  const lines = [
    `*Eat & Park Restaurant*`,
    isPaid ? `Rent Payment Receipt - ${monthLabel}` : `Rent Summary / Bill - ${monthLabel}`,
    `------------------------`,
    `Outlet: ${entry?.outletName || "—"}`,
    `Landlord: ${entry?.landlordName || "—"}`,
    `Month: ${monthLabel}`,
    `Monthly Rent: ${formatRentCurrency(entry?.rentAmount || 0)}`,
    `Extra / Electricity: ${formatRentCurrency(entry?.extraCharges || 0)}`,
    `Total Payable: ${formatRentCurrency(entry?.totalDue || 0)}`,
    `Paid Amount: ${formatRentCurrency(entry?.paidAmount || 0)}`,
    `Balance Due: ${formatRentCurrency(entry?.balanceDue || 0)}`,
    `Payment Mode: ${entry?.paymentMode || "Cash"}`,
    `Payment Date: ${entry?.paymentDate || "Not Paid Yet"}`,
    `Status: *${statusUpper}*`,
  ];
  if (entry?.note) {
    lines.push(`Note: ${String(entry.note).trim()}`);
  }
  lines.push(`------------------------`);
  lines.push(`Thank you - Eat & Park Restaurant`);
  return lines.join("\n");
}

export function buildRentWhatsAppUrl(phone, entry) {
  const phone10 = sanitizeIndianPhone10(phone);
  if (!phone10) return "";
  const message = buildRentWhatsAppMessage(entry);
  return `https://wa.me/91${phone10}?text=${encodeURIComponent(message)}`;
}

export function formatRentTimestamp(value) {
  if (!value) return "";
  const ms = typeof value?.toMillis === "function" ? value.toMillis() : Number(value);
  if (!Number.isFinite(ms) || ms <= 0) return "";
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
