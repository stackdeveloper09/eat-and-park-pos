import { describe, expect, test } from "vitest";
import { formatVendorName } from "./vendorDisplay";

describe("vendor display names", () => {
  test.each([
    ["arpit kirana store", "Arpit Kirana Store"],
    ["dhanu ji sabji", "Dhanu Ji Sabji"],
    ["generator wala", "Generator Wala"],
    ["  m/s  fresh-mart  ", "M/S  Fresh-Mart"],
  ])("formats %s as %s", (name, expected) => {
    expect(formatVendorName(name)).toBe(expected);
  });
});
