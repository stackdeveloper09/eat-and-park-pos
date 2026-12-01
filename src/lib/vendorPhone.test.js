import { describe, expect, test } from "vitest";
import { normalizeIndianPhone } from "./vendorPhone";

describe("normalizeIndianPhone", () => {
  test.each([
    ["9876543210", "9876543210"],
    ["+91 98765 43210", "9876543210"],
    ["09876543210", "9876543210"],
    ["12345", ""],
    ["+1 9876543210", ""],
  ])("normalizes %s", (input, expected) => {
    expect(normalizeIndianPhone(input)).toBe(expected);
  });
});
