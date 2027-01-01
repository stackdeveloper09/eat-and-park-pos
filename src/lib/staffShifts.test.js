import { describe, expect, test } from "vitest";
import {
  attendanceTimestamp,
  autoStatus,
  calculateWorkedMinutes,
  DEFAULT_SHIFTS,
  indiaDateKey,
  resolveEffectiveStatus,
  resolveShiftId,
} from "./staffShifts";

describe("automatic shift attendance", () => {
  test.each([
    ["10:00", "Present", false, 0],
    ["10:15", "Present", false, 15],
    ["10:30", "Present", false, 30],
    ["10:31", "Present", true, 31],
    ["11:15", "Present", true, 75],
    ["14:59", "Present", true, 299],
    ["15:00", "Half Day", true, 300],
  ])("Morning shift at %s yields %s", (checkIn, status, late, lateMinutes) => {
    expect(autoStatus(checkIn, DEFAULT_SHIFTS.morning)).toMatchObject({
      status,
      late,
      lateMinutes,
    });
    expect(autoStatus(checkIn, DEFAULT_SHIFTS.morning)).not.toHaveProperty("incomplete");
  });

  test("Late shift after 5 hours (17:00) is Half Day without an incomplete flag", () => {
    expect(autoStatus("17:00", DEFAULT_SHIFTS.late)).toMatchObject({
      status: "Half Day",
      late: true,
      lateMinutes: 300,
    });
    expect(autoStatus("17:00", DEFAULT_SHIFTS.late)).not.toHaveProperty("incomplete");
  });

  test("checkout after midnight is attributed to the check-in date and rest time is unpaid", () => {
    const checkIn = attendanceTimestamp("2026-11-22", "10:00");
    const checkOut = attendanceTimestamp("2026-11-22", "00:30", checkIn);
    expect(indiaDateKey(checkOut)).toBe("2026-11-23");
    expect(autoStatus(checkIn, DEFAULT_SHIFTS.morning, checkOut)).toMatchObject({
      status: "Present",
      earlyLeave: false,
    });
    expect(autoStatus(checkIn, DEFAULT_SHIFTS.morning, checkOut)).not.toHaveProperty("incomplete");

    const morningOut = attendanceTimestamp("2026-11-22", "22:00");
    expect(calculateWorkedMinutes(checkIn, morningOut, DEFAULT_SHIFTS.morning)).toBe(600);
  });

  test("parses 12-hour and single-digit time strings and resolves legacy shift fields", () => {
    expect(autoStatus("10:35 AM", { startTime: "10:00 AM", halfDayLateMinutes: 30, lateGraceMinutes: 10 })).toMatchObject({
      status: "Half Day",
      late: true,
      lateMinutes: 35,
    });
    expect(autoStatus("9:30", { startTime: "9:00", halfDayLateMinutes: 30, lateGraceMinutes: 10 })).toMatchObject({
      status: "Half Day",
      late: true,
      lateMinutes: 30,
    });
    expect(resolveShiftId({ shift: "morning" }, DEFAULT_SHIFTS)).toBe("morning");
    expect(resolveShiftId({ shiftName: "Late" }, DEFAULT_SHIFTS)).toBe("late");
  });

  test("recalculates legacy staff 5h+ late check-in as Half Day without overriding admin manual Present", () => {
    expect(resolveEffectiveStatus({ status: "present", markedBy: "staff", lateMinutes: 305 }, DEFAULT_SHIFTS.morning)).toBe("Half Day");
    expect(resolveEffectiveStatus({ status: "present", markedBy: "staff", lateMinutes: 45 }, DEFAULT_SHIFTS.morning)).toBe("Present");
    expect(resolveEffectiveStatus({ status: "Present", markedBy: "admin", lateMinutes: 305 }, DEFAULT_SHIFTS.morning)).toBe("Present");
  });
});
