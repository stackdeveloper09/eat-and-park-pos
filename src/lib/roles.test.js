import { describe, expect, test } from "vitest";
import {
  ATTENDANCE_ALLOWED_ROLES,
  ATTENDANCE_BLOCKED_ROLES,
  isAttendanceRoleAllowed,
} from "./roles";

describe("attendance role restrictions", () => {
  test("blocks admin, owner, and delivery accounts from attendance app", () => {
    expect(ATTENDANCE_BLOCKED_ROLES).toEqual(["admin", "owner", "delivery"]);
    expect(isAttendanceRoleAllowed("admin")).toBe(false);
    expect(isAttendanceRoleAllowed("owner")).toBe(false);
    expect(isAttendanceRoleAllowed("delivery")).toBe(false);
    expect(isAttendanceRoleAllowed("DELIVERY")).toBe(false);
    expect(isAttendanceRoleAllowed("")).toBe(false);
  });

  test("allows regular staff roles in attendance app", () => {
    for (const role of ["manager", "chef", "cashier", "waiter", "staff"]) {
      expect(ATTENDANCE_ALLOWED_ROLES).toContain(role);
      expect(isAttendanceRoleAllowed(role)).toBe(true);
    }
  });
});
