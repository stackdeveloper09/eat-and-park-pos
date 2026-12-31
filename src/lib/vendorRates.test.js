import { describe, expect, test } from "vitest";
import { calculateVendorReceivedStockTotal } from "./vendorLedger";
import {
  buildVendorRateData,
  calculateRateTotal,
  canonicalUnit,
  collectReceivedRateCandidates,
  convertQuantityToRateUnit,
  defaultRateUnitFor,
  detectSuspectRateUnit,
  findOtherVendorRate,
  findVendorRate,
  getUnitMismatchInfo,
  mergeVendorRateData,
  rateDiffersByMoreThanThirtyPercent,
  smartRateUnitOnUnitChange,
  vendorItemKey,
  vendorPackSize,
  vendorRateDocId,
} from "./vendorRates";

describe("vendor rate memory", () => {
  test("normalizes whitespace but keeps pack sizes as separate item keys", () => {
    expect(vendorItemKey("  Kitchen   King (100gm) ")).toBe("kitchen king (100gm)");
    expect(vendorPackSize("Kitchen King (100gm)")).toBe("100gm");
    expect(vendorRateDocId("vendor-1", "Kitchen King (100gm)"))
      .not.toBe(vendorRateDocId("vendor-1", "Kitchen King (200gm)"));
  });

  test("saves a first positive rate and makes it available for same-vendor prefill", () => {
    const saved = buildVendorRateData({
      vendorId: "vendor-1",
      itemName: "Rice",
      rate: "82",
      rateUnit: "kg",
      updatedAt: 100,
      updatedBy: "staff-1",
    });

    expect(saved).toMatchObject({
      vendorId: "vendor-1",
      itemKey: "rice",
      itemName: "Rice",
      rate: 82,
      rateUnit: "kg",
      updatedAt: 100,
      updatedBy: "staff-1",
      history: [],
    });
    expect(findVendorRate([saved], "vendor-1", " rice ")).toBe(saved);
  });

  test("moves the previous rate into bounded history when the rate changes", () => {
    const existing = {
      rate: 80,
      rateUnit: "kg",
      updatedAt: 50,
      history: Array.from({ length: 10 }, (_, index) => ({
        rate: index + 1,
        rateUnit: "kg",
        at: index,
      })),
    };

    const updated = buildVendorRateData({
      existing,
      vendorId: "vendor-1",
      itemName: "Rice",
      rate: 90,
      rateUnit: "kg",
      updatedAt: 100,
    });

    expect(updated.rate).toBe(90);
    expect(updated.history).toHaveLength(10);
    expect(updated.history[updated.history.length - 1]).toEqual({ rate: 80, rateUnit: "kg", at: 50 });
  });

  test.each(["", 0, "0"])("does not save a blank or zero rate (%s)", (rate) => {
    expect(buildVendorRateData({
      vendorId: "vendor-1",
      itemName: "Rice",
      rate,
      rateUnit: "kg",
    })).toBeNull();
  });

  test("suggests another vendor's rate separately without using it as same-vendor prefill", () => {
    const otherRate = { vendorId: "vendor-2", itemKey: "rice", rate: 90, updatedAt: 200 };
    expect(findVendorRate([otherRate], "vendor-1", "Rice")).toBeNull();
    expect(findOtherVendorRate([otherRate], "vendor-1", "Rice")).toBe(otherRate);
  });

  test("converts compatible quantity units and flags only changes above thirty percent", () => {
    expect(convertQuantityToRateUnit(2, "kg", "g")).toBe(2000);
    expect(calculateRateTotal(2, "kg", 0.1, "g")).toBe(200);
    expect(convertQuantityToRateUnit(1, "kg", "100gm")).toBe(10);
    expect(calculateRateTotal(1, "kg", 82, "100 gm")).toBe(820);
    expect(calculateRateTotal(1, "kg", 10, "litre")).toBeNull();
    expect(rateDiffersByMoreThanThirtyPercent(131, 100)).toBe(true);
    expect(rateDiffersByMoreThanThirtyPercent(130, 100)).toBe(false);
    expect(rateDiffersByMoreThanThirtyPercent(70, 100)).toBe(false);
    expect(rateDiffersByMoreThanThirtyPercent(69, 100)).toBe(true);
    expect(rateDiffersByMoreThanThirtyPercent("", 100)).toBe(false);
  });

  test("merges spelling variants while keeping existing requirement totals untouched", () => {
    const requirement = {
      id: "received-1",
      vendorId: "vendor-1",
      status: "Received",
      receivedAmount: 3659,
      receivedItems: [{ name: "Badam", quantity: 1, unitPrice: 3659 }],
    };
    const source = {
      id: "vendor-1__bedam",
      vendorId: "vendor-1",
      itemKey: "bedam",
      itemName: "bedam",
      rate: 3659,
      rateUnit: "kg",
      updatedAt: 20,
      history: [],
    };
    const merged = mergeVendorRateData(source, null, "Badam", 30);
    collectReceivedRateCandidates([requirement]);

    expect(merged.itemKey).toBe("badam");
    expect(requirement.receivedAmount).toBe(3659);
    expect(calculateVendorReceivedStockTotal([requirement])).toBe(3659);
  });

  test("migrates only positive rates from received lines and is safe to repeat", () => {
    const requirements = [
      {
        id: "received",
        vendorId: "vendor-1",
        status: "Received",
        receivedAt: 200,
        receivedItems: [
          { name: "Rice", quantity: 2, unit: "kg", unitPrice: 40 },
          { name: "Biryani Masala", quantity: 1, unit: "pack", unitPrice: 0 },
        ],
      },
      {
        id: "older",
        vendorId: "vendor-1",
        status: "Partial",
        receivedAt: 100,
        receivedItems: [{ name: "Rice", quantity: 1, unit: "kg", unitPrice: 35 }],
      },
      {
        id: "pending",
        vendorId: "vendor-1",
        status: "Approved",
        receivedItems: [{ name: "Flour", quantity: 1, unit: "kg", unitPrice: 20 }],
      },
    ];

    const candidates = collectReceivedRateCandidates(requirements);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      itemKey: "rice",
      rate: 40,
      sourceRequirementId: "received",
    });
    expect(collectReceivedRateCandidates(requirements)).toEqual(candidates);
  });

  test("normalizes common restaurant & Indian units and detects inventory mismatches", () => {
    expect(canonicalUnit("pcs.")).toBe("pc");
    expect(canonicalUnit("nos")).toBe("pc");
    expect(canonicalUnit("packets")).toBe("pkt");
    expect(canonicalUnit("kilo")).toBe("kg");
    expect(canonicalUnit("ltrs")).toBe("L");
    expect(convertQuantityToRateUnit(3, "packet", "pkt")).toBe(3);
    expect(convertQuantityToRateUnit(2, "peti", "box")).toBe(2);

    const inventory = [{ id: "paneer", name: "Paneer", unit: "kg" }];
    expect(getUnitMismatchInfo({ name: "paneer", unit: "pc" }, inventory)).toMatchObject({
      matched: true,
      inventoryUnit: "kg",
      mismatch: true,
      compatible: false,
    });
    expect(getUnitMismatchInfo({ name: "Paneer", unit: "gms" }, inventory)).toMatchObject({
      matched: true,
      inventoryUnit: "kg",
      mismatch: false,
      compatible: true,
    });
    expect(getUnitMismatchInfo({ name: "New Item", unit: "pc" }, inventory)).toMatchObject({
      matched: false,
      mismatch: false,
    });
  });

  test("prevents 1000x gram/grm rate bugs and detects suspect totals like ₹8,10,000", () => {
    expect(canonicalUnit("grm")).toBe("g");
    expect(convertQuantityToRateUnit(500, "grm", "kg")).toBe(0.5);
    expect(calculateRateTotal(500, "grm", 820, "kg")).toBe(410);
    expect(defaultRateUnitFor("grm")).toBe("kg");
    expect(defaultRateUnitFor("gm")).toBe("kg");
    expect(defaultRateUnitFor("ml")).toBe("L");
    expect(defaultRateUnitFor("pc")).toBe("pc");

    // Changing unit from kg -> grm MUST keep rateUnit as kg when a rate is entered
    expect(smartRateUnitOnUnitChange("grm", "kg", "kg", true)).toBe("kg");
    expect(smartRateUnitOnUnitChange("gm", "gm", "gm", false)).toBe("kg");
    expect(smartRateUnitOnUnitChange("ml", "L", "L", true)).toBe("L");

    expect(detectSuspectRateUnit({ name: "kaju", quantity: 500, unit: "grm", unitPrice: 820, rateUnit: "grm" })).toEqual({
      suspect: true,
      currentRateUnit: "grm",
      suggestedRateUnit: "kg",
      currentTotal: 410000,
      suggestedTotal: 410,
    });
    expect(detectSuspectRateUnit({ name: "magaj", quantity: 500, unit: "gm", unitPrice: 800, rateUnit: "gm" })).toEqual({
      suspect: true,
      currentRateUnit: "gm",
      suggestedRateUnit: "kg",
      currentTotal: 400000,
      suggestedTotal: 400,
    });
    expect(detectSuspectRateUnit({ name: "kaju", quantity: 500, unit: "grm", unitPrice: 820, rateUnit: "kg" })).toEqual({
      suspect: false,
    });
  });
});
