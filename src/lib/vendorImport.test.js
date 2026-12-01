import { describe, expect, test } from "vitest";
import { partitionBillsByVendor } from "./vendorImport";

describe("partitionBillsByVendor", () => {
  test("keeps vendor-linked bills and rejects bills without a vendor", () => {
    const bills = [
      { vendorName: "Ramesh", amount: 500 },
      { vendorName: "Unknown", amount: 200 },
    ];

    expect(partitionBillsByVendor(bills, { ramesh: "vendor-1" })).toEqual({
      linked: [{ vendorName: "Ramesh", amount: 500, vendorId: "vendor-1" }],
      unlinked: [{ vendorName: "Unknown", amount: 200 }],
    });
  });
});
