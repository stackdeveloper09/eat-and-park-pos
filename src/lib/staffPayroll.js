export const RESTAURANT_LOCATION = Object.freeze({
  latitude: 28.6139,
  longitude: 77.209,
});

export const ATTENDANCE_RADIUS_METERS = 150;
const EARTH_RADIUS_METERS = 6_371_000;

export function normalizeAttendanceRadiusMeters(value) {
  const radius = Number(value);
  if (!Number.isFinite(radius) || radius <= 0 || radius > 10000) {
    return ATTENDANCE_RADIUS_METERS;
  }
  return radius === 100 ? ATTENDANCE_RADIUS_METERS : radius;
}

export function haversineDistanceMeters(latitude1, longitude1, latitude2, longitude2) {
  const coordinates = [latitude1, longitude1, latitude2, longitude2];
  if (!coordinates.every(Number.isFinite)
    || latitude1 < -90 || latitude1 > 90
    || latitude2 < -90 || latitude2 > 90
    || longitude1 < -180 || longitude1 > 180
    || longitude2 < -180 || longitude2 > 180) {
    throw new RangeError("Coordinates must be valid latitude and longitude values.");
  }

  const radians = (degrees) => degrees * Math.PI / 180;
  const latitudeDelta = radians(latitude2 - latitude1);
  const longitudeDelta = radians(longitude2 - longitude1);
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(latitude1)) * Math.cos(radians(latitude2))
    * Math.sin(longitudeDelta / 2) ** 2;

  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function daysInMonth(monthKey) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey || "")) {
    throw new RangeError("Month must be in YYYY-MM format.");
  }
  const [year, month] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function shiftMonthKey(monthKey, delta) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey || "")) {
    throw new RangeError("Month must be in YYYY-MM format.");
  }
  const [year, month] = monthKey.split("-").map(Number);
  const offset = Number.isInteger(delta) ? delta : 0;
  const target = new Date(Date.UTC(year, month - 1 + offset, 1));
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}`;
}

export const PAYROLL_CYCLE_MAX_DAY = 30;

export function isDateCountedInPayroll(dateKey) {
  if (!isValidDateKey(dateKey)) return false;
  const day = Number(String(dateKey).slice(8, 10));
  return day >= 1 && day <= PAYROLL_CYCLE_MAX_DAY;
}

export function isValidDateKey(dateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey || "")) return false;
  const date = new Date(`${dateKey}T00:00:00Z`);
  return !Number.isNaN(date.getTime())
    && `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}` === dateKey;
}

export function getAdvancePayrollMonth(advance) {
  const dateKey = advance?.date;
  if (isValidDateKey(dateKey)) {
    const [year, month, day] = dateKey.split("-").map(Number);
    const payrollMonth = new Date(Date.UTC(year, month - 1 - (day <= 12 ? 1 : 0), 1));
    return `${payrollMonth.getUTCFullYear()}-${String(payrollMonth.getUTCMonth() + 1).padStart(2, "0")}`;
  }

  const savedPayrollMonth = advance?.payrollMonth || advance?.month;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(savedPayrollMonth || "")) return savedPayrollMonth;

  const createdAt = advance?.createdAt;
  const createdDate = createdAt && typeof createdAt.toDate === "function"
    ? createdAt.toDate()
    : createdAt
      ? new Date(createdAt)
      : null;
  if (!createdDate || Number.isNaN(createdDate.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(createdDate);
  const partMap = Object.fromEntries(parts.map(({ type, value }) => [type, Number(value)]));
  const payrollMonth = new Date(Date.UTC(
    partMap.year,
    partMap.month - 1 - (partMap.day <= 12 ? 1 : 0),
    1,
  ));
  return `${payrollMonth.getUTCFullYear()}-${String(payrollMonth.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function getSalaryAdvanceDateRange(salaryMonth) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(salaryMonth || "")) {
    throw new RangeError("Month must be in YYYY-MM format.");
  }

  const [year, month] = salaryMonth.split("-").map(Number);
  const nextMonthDate = new Date(Date.UTC(year, month, 1));
  const nextMonth = `${nextMonthDate.getUTCFullYear()}-${String(nextMonthDate.getUTCMonth() + 1).padStart(2, "0")}`;
  return {
    startDate: `${salaryMonth}-13`,
    endDate: `${nextMonth}-12`,
  };
}

export function getSalaryAdvanceBreakdown(advances, salaryMonth) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(salaryMonth || "")) {
    return { currentMonth: 0, nextMonthFirstTwelveDays: 0 };
  }

  const { startDate, endDate } = getSalaryAdvanceDateRange(salaryMonth);
  const nextMonth = endDate.slice(0, 7);
  const seen = new Set();
  return advances.reduce((totals, advance) => {
    if (!advance || typeof advance !== "object") return totals;
    if (advance.id) {
      const dedupeKey = `${advance.collectionName || "adv"}_${advance.id}`;
      if (seen.has(dedupeKey)) return totals;
      seen.add(dedupeKey);
    }
    if (String(advance.status || "").toLowerCase() !== "approved") return totals;
    const amount = Number(advance.amount || 0);
    if (!Number.isFinite(amount) || amount < 0) return totals;

    if (getAdvancePayrollMonth(advance) !== salaryMonth) return totals;
    if (isValidDateKey(advance.date)) {
      if (advance.date < startDate || advance.date > endDate) return totals;
      if (advance.date.startsWith(nextMonth)) totals.nextMonthFirstTwelveDays += amount;
      else totals.currentMonth += amount;
      return totals;
    }
    totals.currentMonth += amount;
    return totals;
  }, { currentMonth: 0, nextMonthFirstTwelveDays: 0 });
}

export function dateRangeInclusive(fromDate, toDate) {
  if (!isValidDateKey(fromDate) || !isValidDateKey(toDate) || fromDate > toDate) {
    throw new RangeError("A valid date range is required.");
  }
  const current = new Date(`${fromDate}T00:00:00Z`);
  const end = new Date(`${toDate}T00:00:00Z`);
  const dates = [];
  while (current <= end) {
    dates.push(`${current.getUTCFullYear()}-${String(current.getUTCMonth() + 1).padStart(2, "0")}-${String(current.getUTCDate()).padStart(2, "0")}`);
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return dates;
}

export const LATE_FINE_PER_DAY = 50;
export const PAYROLL_PAID_DAYS_CAP = 30;
export const WEEKDAY_OPTIONS = Object.freeze([
  Object.freeze({ value: "", label: "No fixed off" }),
  Object.freeze({ value: "mon", label: "Monday" }),
  Object.freeze({ value: "tue", label: "Tuesday" }),
  Object.freeze({ value: "wed", label: "Wednesday" }),
  Object.freeze({ value: "thu", label: "Thursday" }),
  Object.freeze({ value: "fri", label: "Friday (Peak)" }),
  Object.freeze({ value: "sat", label: "Saturday (Peak)" }),
  Object.freeze({ value: "sun", label: "Sunday (Peak)" }),
]);
export const PEAK_WEEKDAYS = Object.freeze(["fri", "sat", "sun"]);
export const SUGGESTED_OFF_WEEKDAYS = Object.freeze(["mon", "tue", "wed", "thu"]);

export function getIndiaWeekdayKey(dateKey) {
  if (!isValidDateKey(dateKey)) return "";
  const [year, month, day] = dateKey.split("-").map(Number);
  const idx = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][idx] || "";
}

export function suggestWeeklyOffRoster(members = [], options = {}) {
  const days = Array.isArray(options.days) && options.days.length ? options.days : SUGGESTED_OFF_WEEKDAYS;
  const blockedRoles = new Set(["admin", "owner", "delivery"]);
  const eligible = (members || []).filter((member) => {
    if (!member || member.active === false) return false;
    const role = String(member.role || "").trim().toLowerCase();
    const name = String(member.name || member.fullName || member.displayName || member.staffName || "").trim();
    return Boolean(name) && !blockedRoles.has(role);
  });

  // Group by dutyRole/role so two people with the same role aren't off on the same day.
  const byRole = new Map();
  eligible.forEach((member) => {
    const roleKey = String(member.dutyRole || member.role || "staff").trim().toLowerCase();
    const list = byRole.get(roleKey) || [];
    list.push(member);
    byRole.set(roleKey, list);
  });

  const dayCounts = new Map(days.map((day) => [day, 0]));
  const suggestions = new Map();
  const sortedGroups = [...byRole.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

  sortedGroups.forEach(([, groupMembers]) => {
    const usedDaysInGroup = new Set();
    groupMembers
      .slice()
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")))
      .forEach((member) => {
        const candidates = days
          .slice()
          .sort((d1, d2) => {
            const groupConflict1 = usedDaysInGroup.has(d1) ? 1 : 0;
            const groupConflict2 = usedDaysInGroup.has(d2) ? 1 : 0;
            if (groupConflict1 !== groupConflict2) return groupConflict1 - groupConflict2;
            return (dayCounts.get(d1) || 0) - (dayCounts.get(d2) || 0);
          });
        const chosen = candidates[0] || "mon";
        usedDaysInGroup.add(chosen);
        dayCounts.set(chosen, (dayCounts.get(chosen) || 0) + 1);
        suggestions.set(member.id, chosen);
      });
  });

  return suggestions;
}

export function attendanceDayValue(status) {
  switch (String(status || "").trim().toLowerCase()) {
    case "present": return 1;
    case "late": return 1;
    case "half day":
    case "half-day":
    case "half_day":
    case "halfday": return 0.5;
    case "paid leave":
    case "paid_leave":
    case "paid-leave":
    case "leave": return 1;
    default: return 0;
  }
}

export function normalizeAttendanceStatus(record) {
  const status = String(record?.status || "").trim().toLowerCase();
  if (status === "pending_approval" || status === "pending approval") return "Pending approval";
  if (status === "late") return "Late";
  if (status === "half day" || status === "half-day" || status === "half_day" || status === "halfday") return "Half Day";
  if (status === "paid leave" || status === "paid_leave" || status === "paid-leave" || status === "leave") return "Paid Leave";
  if (status === "unpaid leave" || status === "unpaid_leave" || status === "unpaid-leave") return "Unpaid Leave";
  if (status === "absent") return "Absent";
  if (status === "present") return "Present";
  if (record?.action === "present") return "Present";
  return "";
}

export function isAttendanceLate(record, shift = null) {
  const status = normalizeAttendanceStatus(record);
  if (status === "Late") return true;
  if (status === "Absent" || status === "Paid Leave" || status === "Unpaid Leave" || status === "Pending approval") {
    return false;
  }
  if (typeof record?.late === "boolean") return record.late;
  const lateMinutes = Number(record?.lateMinutes || 0);
  const rawGrace = record?.lateGraceMinutes ?? shift?.lateGraceMinutes;
  const graceMinutes = rawGrace !== "" && rawGrace != null && Number.isFinite(Number(rawGrace))
    ? Number(rawGrace)
    : 30;
  return Number.isFinite(lateMinutes) && lateMinutes > graceMinutes;
}

export function isLateFineApplicable(record, shift = null) {
  const status = normalizeAttendanceStatus(record);
  if (status !== "Present" && status !== "Late") return false;
  return isAttendanceLate(record, shift);
}

export function getAttendanceLateFineAmount(record, shift = null, defaultFinePerDay = LATE_FINE_PER_DAY) {
  if (record?.lateFineAmount !== undefined && record?.lateFineAmount !== null && record?.lateFineAmount !== "") {
    const custom = Number(record.lateFineAmount);
    if (Number.isFinite(custom) && custom >= 0) return custom;
  }
  return isLateFineApplicable(record, shift) ? defaultFinePerDay : 0;
}

export function calculateSalaryBalance(payable, paid) {
  if (!Number.isFinite(payable) || payable < 0 || !Number.isFinite(paid) || paid < 0) {
    throw new RangeError("Payable and paid salary amounts must be valid non-negative values.");
  }
  const roundedPayable = Math.round(payable);
  const difference = Math.round((roundedPayable - paid) * 100) / 100;
  return {
    paid,
    balanceDue: difference <= 0.01 || difference < 0.5 ? 0 : difference,
  };
}

export function calculateStaffSalary({
  monthlySalary,
  presentDays,
  totalApprovedAdvance,
  paidLeaveDays = 0,
  lateFineDays = 0,
  lateFinePerDay = LATE_FINE_PER_DAY,
  lateFineAmountOverride = null,
}) {
  if (!Number.isFinite(monthlySalary) || monthlySalary < 0
    || !Number.isFinite(presentDays) || presentDays < 0
    || !Number.isFinite(paidLeaveDays) || paidLeaveDays < 0
    || !Number.isFinite(totalApprovedAdvance) || totalApprovedAdvance < 0
    || !Number.isFinite(lateFineDays) || lateFineDays < 0
    || !Number.isFinite(lateFinePerDay) || lateFinePerDay < 0) {
    throw new RangeError("Salary, present days, approved advance, and late fine values must be valid non-negative values.");
  }

  const earnedLeaves = presentDays >= 28 ? 4
    : presentDays >= 21 ? 3
      : presentDays >= 14 ? 2
        : presentDays >= 7 ? 1
          : 0;
  const perDaySalary = monthlySalary / 30;
  const rawPaidDays = presentDays + paidLeaveDays + earnedLeaves;
  const totalPaidDays = Math.min(PAYROLL_PAID_DAYS_CAP, rawPaidDays);
  const cappedDays = Math.max(0, rawPaidDays - totalPaidDays);
  const grossSalary = totalPaidDays * (monthlySalary / 30);
  const lateFineAmount = lateFineAmountOverride != null && Number.isFinite(Number(lateFineAmountOverride)) && Number(lateFineAmountOverride) >= 0
    ? Math.round(Number(lateFineAmountOverride))
    : Math.round(lateFineDays * lateFinePerDay);
  const totalDeductions = totalApprovedAdvance + lateFineAmount;
  const netAfterLateFine = Math.max(0, grossSalary - lateFineAmount);
  const finalPayable = Math.round(Math.max(0, grossSalary - totalDeductions));

  return {
    perDaySalary,
    earnedLeaves,
    rawPaidDays,
    cappedDays,
    totalPaidDays,
    grossSalary,
    lateFineDays,
    lateFinePerDay,
    lateFineAmount,
    totalApprovedAdvance,
    finalPayable,
    carryForwardAdvance: Math.max(0, totalApprovedAdvance - netAfterLateFine),
  };
}
