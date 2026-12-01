import { describe, expect, test } from "vitest";
import { buildVendorLedger, calculateVendorDue } from "./vendorLedger";

describe("vendor ledger", () => {
  const data = {
    openingDue: 500,
    expenses: [{ id: "legacy", mode: "credit", amount: 100, date: "2026-01-01" }],
    requirements: [
      { id: "approved", status: "Approved", amount: 300, date: "2026-01-02" },
      { id: "pending", status: "Pending", amount: 900, date: "2026-01-03" },
    ],
    payments: [{ id: "payment", amount: 250, date: "2026-01-04" }],
  };

  test("preserves opening and legacy credit while counting only approved requirements", () => {
    expect(calculateVendorDue(data)).toBe(650);
  });

  test("returns date-wise running balances starting from the carried-forward opening due", () => {
    expect(buildVendorLedger(data).map(({ balance }) => balance)).toEqual([600, 900, 650]);
  });
});
