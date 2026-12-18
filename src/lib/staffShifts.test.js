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
    ["10:10", "Present", true, 10],
    ["10:29", "Present", true, 29],
    ["10:30", "Half Day", true, 30],
    ["11:15", "Half Day", true, 75],
  ])("Morning shift at %s yields %s", (checkIn, status, late, lateMinutes) => {
    expect(autoStatus(checkIn, DEFAULT_SHIFTS.morning)).toMatchObject({
      status,
      late,
      lateMinutes,
    });
    expect(autoStatus(checkIn, DEFAULT_SHIFTS.morning)).not.toHaveProperty("incomplete");
  });

  test("Late shift at 12:30 is Half Day without an incomplete flag", () => {
    expect(autoStatus("12:30", DEFAULT_SHIFTS.late)).toMatchObject({
      status: "Half Day",
      late: true,
      lateMinutes: 30,
    });
    expect(autoStatus("12:30", DEFAULT_SHIFTS.late)).not.toHaveProperty("incomplete");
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

  test("recalculates legacy staff late check-in as Half Day without overriding admin manual Present", () => {
    expect(resolveEffectiveStatus({ status: "present", markedBy: "staff", lateMinutes: 35 }, DEFAULT_SHIFTS.morning)).toBe("Half Day");
    expect(resolveEffectiveStatus({ status: "Present", markedBy: "admin", lateMinutes: 35 }, DEFAULT_SHIFTS.morning)).toBe("Present");
  });
});
