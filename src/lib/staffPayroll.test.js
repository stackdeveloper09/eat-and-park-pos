import { describe, expect, test } from "vitest";
import {
  ATTENDANCE_RADIUS_METERS,
  attendanceDayValue,
  calculateSalaryBalance,
  calculateStaffSalary,
  dateRangeInclusive,
  daysInMonth,
  getAdvancePayrollMonth,
  getAttendanceLateFineAmount,
  getSalaryAdvanceBreakdown,
  getSalaryAdvanceDateRange,
  haversineDistanceMeters,
  isAttendanceLate,
  isDateCountedInPayroll,
  isLateFineApplicable,
  LATE_FINE_PER_DAY,
  normalizeAttendanceRadiusMeters,
  isValidDateKey,
  RESTAURANT_LOCATION,
  shiftMonthKey,
  suggestWeeklyOffRoster,
} from "./staffPayroll";

describe("staff geofence", () => {
  test("restaurant coordinates are within the allowed radius", () => {
    expect(haversineDistanceMeters(
      RESTAURANT_LOCATION.latitude,
      RESTAURANT_LOCATION.longitude,
      RESTAURANT_LOCATION.latitude,
      RESTAURANT_LOCATION.longitude,
    )).toBe(0);
    expect(ATTENDANCE_RADIUS_METERS).toBe(150);
  });

  test("normalizes legacy 100 meter radius to 150 and preserves custom radius", () => {
    expect(normalizeAttendanceRadiusMeters(100)).toBe(150);
    expect(normalizeAttendanceRadiusMeters(180)).toBe(180);
    expect(normalizeAttendanceRadiusMeters(null)).toBe(150);
  });

  test("calculates distance in meters and rejects invalid coordinates", () => {
    expect(haversineDistanceMeters(0, 0, 0.001, 0)).toBeCloseTo(111.2, 0);
    expect(() => haversineDistanceMeters(91, 0, 0, 0)).toThrow(RangeError);
  });
});

describe("staff salary", () => {
  test("deducts a December 12 advance from November payroll", () => {
    const advance = { amount: 1200, date: "2026-12-12", status: "approved" };

    expect(getAdvancePayrollMonth(advance)).toBe("2026-11");
    expect(getSalaryAdvanceBreakdown([advance], "2026-11")).toEqual({
      currentMonth: 0,
      nextMonthFirstTwelveDays: 1200,
    });
    expect(getSalaryAdvanceBreakdown([advance], "2026-12")).toEqual({
      currentMonth: 0,
      nextMonthFirstTwelveDays: 0,
    });
  });

  test("deducts a December 13 advance from December payroll", () => {
    const advance = { amount: 1300, date: "2026-12-13", status: "approved" };

    expect(getAdvancePayrollMonth(advance)).toBe("2026-12");
    expect(getSalaryAdvanceBreakdown([advance], "2026-11")).toEqual({
      currentMonth: 0,
      nextMonthFirstTwelveDays: 0,
    });
    expect(getSalaryAdvanceBreakdown([advance], "2026-12")).toEqual({
      currentMonth: 1300,
      nextMonthFirstTwelveDays: 0,
    });
  });

  test("deducts Dec 31 advance once even if duplicated across queries and supports legacy month fallback", () => {
    const dec31 = { id: "adv1", collectionName: "advances", amount: 1000, date: "2026-12-31", status: "Approved" };
    const legacy = { id: "adv2", collectionName: "staffAdvances", amount: 500, month: "2026-12", status: "approved" };
    expect(getSalaryAdvanceBreakdown([dec31, { ...dec31 }, legacy], "2026-12")).toEqual({
      currentMonth: 1500,
      nextMonthFirstTwelveDays: 0,
    });
  });

  test("uses IST date when falling back to createdAt around midnight on the 13th", () => {
    // 2026-12-12T19:00:00Z is 2026-12-13 00:30 AM IST -> belongs to 2026-12 payroll
    expect(getAdvancePayrollMonth({ createdAt: "2026-12-12T19:00:00.000Z" })).toBe("2026-12");
  });

  test("uses the 13th through the following 12th as the salary advance range", () => {
    expect(getSalaryAdvanceDateRange("2026-11")).toEqual({
      startDate: "2026-11-13",
      endDate: "2026-12-12",
    });
  });

  test.each([
    [6, 0], [7, 1], [13, 1], [14, 2],
    [20, 2], [21, 3], [27, 3], [28, 4],
  ])("%i present days earn %i paid leaves", (presentDays, earnedLeaves) => {
    expect(calculateStaffSalary({
      monthlySalary: 30000,
      presentDays,
      totalApprovedAdvance: 0,
    }).earnedLeaves).toBe(earnedLeaves);
  });

  test("caps monthly paid days at 30 and subtracts approved advances", () => {
    expect(calculateStaffSalary({
      monthlySalary: 30000,
      presentDays: 30,
      totalApprovedAdvance: 5000,
    })).toEqual({
      perDaySalary: 1000,
      earnedLeaves: 4,
      rawPaidDays: 34,
      cappedDays: 4,
      totalPaidDays: 30,
      grossSalary: 30000,
      lateFineDays: 0,
      lateFinePerDay: 50,
      lateFineAmount: 0,
      totalApprovedAdvance: 5000,
      finalPayable: 25000,
      carryForwardAdvance: 0,
    });
  });

  test("deducts ₹50 per applicable late day (>30m grace), supports custom fine override/waiver, and skips Half Day", () => {
    expect(LATE_FINE_PER_DAY).toBe(50);
    expect(isAttendanceLate({ status: "Present", lateMinutes: 30 })).toBe(false);
    expect(isLateFineApplicable({ status: "Present", lateMinutes: 30 })).toBe(false);
    expect(isLateFineApplicable({ status: "Present", lateMinutes: 31 })).toBe(true);
    expect(isLateFineApplicable({ status: "Late" })).toBe(true);
    expect(isLateFineApplicable({ status: "Half Day", late: true, lateMinutes: 310 })).toBe(false);
    expect(isLateFineApplicable({ status: "Absent", late: true, lateMinutes: 60 })).toBe(false);
    expect(getAttendanceLateFineAmount({ status: "Present", late: true, lateMinutes: 45 })).toBe(50);
    expect(getAttendanceLateFineAmount({ status: "Present", late: true, lateMinutes: 45, lateFineAmount: 0 })).toBe(0);
    expect(getAttendanceLateFineAmount({ status: "Present", late: true, lateMinutes: 45, lateFineAmount: 25 })).toBe(25);

    expect(calculateStaffSalary({
      monthlySalary: 30000,
      presentDays: 10,
      lateFineDays: 3,
      totalApprovedAdvance: 500,
    })).toMatchObject({
      earnedLeaves: 1,
      totalPaidDays: 11,
      grossSalary: 11000,
      lateFineDays: 3,
      lateFinePerDay: 50,
      lateFineAmount: 150,
      totalApprovedAdvance: 500,
      finalPayable: 10350,
      carryForwardAdvance: 0,
    });

    expect(calculateStaffSalary({
      monthlySalary: 30000,
      presentDays: 10,
      lateFineDays: 2,
      lateFineAmountOverride: 75,
      totalApprovedAdvance: 0,
    })).toMatchObject({
      lateFineAmount: 75,
      finalPayable: 10925,
    });
  });

  test("rounds calculated payable salary to the nearest whole rupee", () => {
    expect(calculateStaffSalary({
      monthlySalary: 10000,
      presentDays: 2,
      totalApprovedAdvance: 0,
    }).finalPayable).toBe(667);
  });

  test("uses actual month length, supports half days and paid leave, and carries excess advance", () => {
    expect(daysInMonth("2026-02")).toBe(28);
    expect(daysInMonth("2024-02")).toBe(29);
    expect(daysInMonth("2026-11")).toBe(30);
    expect(attendanceDayValue("Present")).toBe(1);
    expect(attendanceDayValue("Half Day")).toBe(0.5);
    expect(attendanceDayValue("Absent")).toBe(0);
    expect(attendanceDayValue("Paid Leave")).toBe(1);

    expect(calculateStaffSalary({
      monthlySalary: 31000,
      presentDays: 2.5,
      paidLeaveDays: 1,
      totalApprovedAdvance: 6000,
      daysInPayPeriod: 31,
    })).toEqual({
      perDaySalary: 31000 / 30,
      earnedLeaves: 0,
      rawPaidDays: 3.5,
      cappedDays: 0,
      totalPaidDays: 3.5,
      grossSalary: 3.5 * (31000 / 30),
      lateFineDays: 0,
      lateFinePerDay: 50,
      lateFineAmount: 0,
      totalApprovedAdvance: 6000,
      finalPayable: 0,
      carryForwardAdvance: 6000 - 3.5 * (31000 / 30),
    });
  });

  test("validates historic date keys and creates inclusive date ranges", () => {
    expect(isValidDateKey("2026-02-28")).toBe(true);
    expect(isValidDateKey("2026-02-29")).toBe(false);
    expect(dateRangeInclusive("2026-11-20", "2026-11-22")).toEqual([
      "2026-11-20", "2026-11-21", "2026-11-22",
    ]);
    expect(() => dateRangeInclusive("2026-11-23", "2026-11-22")).toThrow(RangeError);
  });

  test.each([
    [5000, 0, { paid: 0, balanceDue: 5000 }],
    [5000, 1500, { paid: 1500, balanceDue: 3500 }],
    [5000, 5000, { paid: 5000, balanceDue: 0 }],
    [5000, 5500, { paid: 5500, balanceDue: 0 }],
  ])("calculates a partial salary balance for payable %i and paid %i", (payable, paid, expected) => {
    expect(calculateSalaryBalance(payable, paid)).toEqual(expected);
  });

  test.each([
    [1000.33, 1000.33, { paid: 1000.33, balanceDue: 0 }],
    [1000, 999.67, { paid: 999.67, balanceDue: 0 }],
    [1000, 999.5, { paid: 999.5, balanceDue: 0.5 }],
    [1000.33, 999, { paid: 999, balanceDue: 1 }],
  ])("treats a sub-₹0.50 payroll difference as settled (%s payable, %s paid)", (payable, paid, expected) => {
    expect(calculateSalaryBalance(payable, paid)).toEqual(expected);
  });

  test("excludes the 31st day from 30-day payroll while keeping earned leaves unchanged", () => {
    expect(isDateCountedInPayroll("2026-12-01")).toBe(true);
    expect(isDateCountedInPayroll("2026-12-30")).toBe(true);
    expect(isDateCountedInPayroll("2026-12-31")).toBe(false);
    expect(isDateCountedInPayroll("2026-02-28")).toBe(true);
    expect(isDateCountedInPayroll("2026-02-29")).toBe(false);

    // 24 Present + 5 Half Days (2.5) within Dec 1–30; Dec 31 ignored even if Present
    const payrollDays = [
      ...Array.from({ length: 24 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, "0")}`, status: "Present" })),
      ...Array.from({ length: 5 }, (_, i) => ({ date: `2026-12-${String(i + 25).padStart(2, "0")}`, status: "Half Day" })),
      { date: "2026-12-30", status: "Absent" },
      { date: "2026-12-31", status: "Present" },
    ];
    const presentDays = payrollDays
      .filter((entry) => isDateCountedInPayroll(entry.date))
      .reduce((sum, entry) => sum + attendanceDayValue(entry.status), 0);
    expect(presentDays).toBe(26.5);
    expect(calculateStaffSalary({
      monthlySalary: 30000,
      presentDays,
      totalApprovedAdvance: 0,
    })).toMatchObject({
      perDaySalary: 1000,
      earnedLeaves: 3,
      totalPaidDays: 29.5,
      grossSalary: 29500,
      finalPayable: 29500,
    });
  });

  test("shiftMonthKey moves backward and forward cleanly across year boundaries", () => {
    expect(shiftMonthKey("2027-01", -1)).toBe("2026-12");
    expect(shiftMonthKey("2026-12", 1)).toBe("2027-01");
    expect(shiftMonthKey("2026-12", -1)).toBe("2026-11");
    expect(shiftMonthKey("2026-03", -3)).toBe("2025-12");
  });

  test("suggestWeeklyOffRoster spreads same-role staff across Mon-Thu and skips admin/delivery", () => {
    const members = [
      { id: "c1", name: "Chef A", role: "chef", dutyRole: "chef", active: true },
      { id: "c2", name: "Chef B", role: "chef", dutyRole: "chef", active: true },
      { id: "w1", name: "Waiter A", role: "waiter", dutyRole: "waiter", active: true },
      { id: "w2", name: "Waiter B", role: "waiter", dutyRole: "waiter", active: true },
      { id: "w3", name: "Waiter C", role: "waiter", dutyRole: "waiter", active: true },
      { id: "a1", name: "Owner", role: "owner", active: true },
      { id: "d1", name: "Delivery", role: "delivery", active: true },
    ];
    const suggested = suggestWeeklyOffRoster(members);
    expect(suggested.has("a1")).toBe(false);
    expect(suggested.has("d1")).toBe(false);
    expect(["mon", "tue", "wed", "thu"]).toContain(suggested.get("c1"));
    expect(["mon", "tue", "wed", "thu"]).toContain(suggested.get("c2"));
    expect(suggested.get("c1")).not.toBe(suggested.get("c2"));
    const waiterDays = new Set([suggested.get("w1"), suggested.get("w2"), suggested.get("w3")]);
    expect(waiterDays.size).toBe(3);
  });
});
