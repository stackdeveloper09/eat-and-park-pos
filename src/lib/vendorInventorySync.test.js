import { beforeEach, describe, expect, test, vi } from "vitest";

const firestore = vi.hoisted(() => ({ documents: new Map(), getDocsCalls: 0 }));

vi.mock("firebase/firestore", () => ({
  collection: vi.fn((_db, name) => ({ path: name })),
  doc: vi.fn((_db, collectionName, id) => ({ path: `${collectionName}/${id}`, id })),
  getDocs: vi.fn(async () => {
    firestore.getDocsCalls += 1;
    throw new Error("Should not scan full inventory collection");
  }),
  runTransaction: vi.fn(async (_db, callback) => {
    const writes = [];
    const result = await callback({
      get: async (reference) => ({
        exists: () => firestore.documents.has(reference.path),
        data: () => firestore.documents.get(reference.path),
      }),
      set: (reference, value, options = {}) => writes.push({
        path: reference.path, value, merge: options.merge === true, type: "set",
      }),
      update: (reference, value) => writes.push({
        path: reference.path, value, merge: true, type: "update",
      }),
    });
    writes.forEach(({ path, value, merge, type }) => {
      if (type === "update" && !firestore.documents.has(path)) throw new Error(`Missing document: ${path}`);
      firestore.documents.set(path, merge
        ? { ...(firestore.documents.get(path) || {}), ...value }
        : value);
    });
    return result;
  }),
}));

import {
  saveVendorReceiptAndSyncInventory,
  updateSyncedVendorRequirementAndInventory,
} from "./vendorInventorySync";

const receipt = {
  db: {},
  requirementId: "req-1",
  receivedItems: [{ name: "Flour", quantity: 2, unit: "kg", total: 120 }],
  receivedAmount: 120,
  receivedNote: "",
  receivedAt: 1760000000000,
  receivedBy: "staff-1",
  receivedDate: "2025-10-09",
  status: "Received",
};

describe("vendor receipt inventory sync", () => {
  beforeEach(() => {
    firestore.documents.clear();
    firestore.getDocsCalls = 0;
    firestore.documents.set("vendorRequirements/req-1", {
      status: "Approved",
      category: "Grocery & Dry Goods",
    });
    firestore.documents.set("inventory/flour", {
      name: "Flour",
      unit: "kg",
      expectedQty: 2,
      currentStock: 2,
      unitCost: 40,
    });
    firestore.documents.set("inventory/items", {
      list: [{ id: "flour", name: "Flour", unit: "kg", currentStock: 2, unitCost: 40 }],
    });
    firestore.documents.set("inventory/state", { stock: { flour: 2 } });
    firestore.documents.set("inventory/day_2025-10-09", { entries: { flour: { open: 2, inn: 0 } } });
  });

  test("adds received stock to recipe inventory and Saman with weighted unit cost", async () => {
    await expect(saveVendorReceiptAndSyncInventory(receipt)).resolves.toBe("synced");

    expect(firestore.documents.get("inventory/flour")).toMatchObject({
      itemId: "flour",
      expectedQty: 4,
      currentStock: 4,
      unitCost: 50,
      lastUpdated: receipt.receivedAt,
    });
    expect(firestore.documents.get("inventory/items").list[0]).toMatchObject({
      currentStock: 4,
      unitCost: 50,
    });
    expect(firestore.documents.get("inventory/state").stock.flour).toBe(4);
    expect(firestore.documents.get("inventory/day_2025-10-09").entries.flour).toEqual({ open: 2, inn: 2 });
    expect(firestore.documents.get("vendorRequirements/req-1").syncedToInventory).toBe(true);
  });

  test("does not add stock again when the receipt is retried", async () => {
    await saveVendorReceiptAndSyncInventory(receipt);

    await expect(saveVendorReceiptAndSyncInventory(receipt)).resolves.toBe("already-synced");

    expect(firestore.documents.get("inventory/flour").currentStock).toBe(4);
    expect(firestore.documents.get("inventory/state").stock.flour).toBe(4);
    expect(firestore.getDocsCalls).toBe(0);
  });

  test("resolves new items without scanning the full inventory collection", async () => {
    await expect(saveVendorReceiptAndSyncInventory({
      ...receipt,
      requirementId: "req-1",
      receivedItems: [{ name: "Sugar", quantity: 3, unit: "kg", total: 150 }],
      receivedAmount: 150,
    })).resolves.toBe("synced");

    expect(firestore.getDocsCalls).toBe(0);
    expect(firestore.documents.get("inventory/sugar")).toMatchObject({
      name: "Sugar",
      unit: "kg",
      currentStock: 3,
      unitCost: 50,
    });
    expect(firestore.documents.get("inventory/state").stock.sugar).toBe(3);
  });

  test("resolves pc vs kg mismatch cleanly with use-inventory-unit or update-inventory-unit", async () => {
    await expect(saveVendorReceiptAndSyncInventory({
      ...receipt,
      receivedItems: [{ name: "Flour", quantity: 3, unit: "pc", unitAction: "use-inventory-unit", total: 180 }],
      receivedAmount: 180,
    })).resolves.toBe("synced");

    expect(firestore.documents.get("inventory/flour")).toMatchObject({
      unit: "kg",
      currentStock: 5,
    });
    expect(firestore.documents.get("vendorRequirements/req-1").receivedItems[0].unit).toBe("kg");

    firestore.documents.set("vendorRequirements/req-2", { status: "pending_approval", category: "Grocery" });
    await expect(saveVendorReceiptAndSyncInventory({
      ...receipt,
      requirementId: "req-2",
      receivedItems: [{ name: "Flour", quantity: 2, unit: "pkt", unitAction: "update-inventory-unit", total: 120 }],
      receivedAmount: 120,
    })).resolves.toBe("synced");

    expect(firestore.documents.get("inventory/flour")).toMatchObject({
      unit: "pkt",
      currentStock: 7,
    });
    expect(firestore.documents.get("inventory/items").list[0].unit).toBe("pkt");
  });

  test("edits an already-synced requirement and applies only the inventory delta", async () => {
    await saveVendorReceiptAndSyncInventory(receipt); // Flour +2 kg (total 4)
    expect(firestore.documents.get("inventory/flour").currentStock).toBe(4);

    await expect(updateSyncedVendorRequirementAndInventory({
      db: {},
      requirementId: "req-1",
      items: [{ name: "Flour", quantity: 5, unit: "kg", total: 300 }],
      receivedAmount: 300,
      note: "Corrected quantity",
      updatedAt: 1760000005000,
      updatedBy: "admin-1",
      receivedDate: "2025-10-09",
    })).resolves.toBe("updated");

    expect(firestore.documents.get("inventory/flour").currentStock).toBe(7); // 2 open + 5 corrected
    expect(firestore.documents.get("inventory/state").stock.flour).toBe(7);
    expect(firestore.documents.get("inventory/day_2025-10-09").entries.flour.inn).toBe(5);
    expect(firestore.documents.get("vendorRequirements/req-1")).toMatchObject({
      amount: 300,
      receivedAmount: 300,
      note: "Corrected quantity",
    });
  });

  test("promotes a Partial synced entry to Received when edited with settled bill amount", async () => {
    await saveVendorReceiptAndSyncInventory({ ...receipt, status: "Partial" });
    expect(firestore.documents.get("vendorRequirements/req-1").status).toBe("Partial");

    await expect(updateSyncedVendorRequirementAndInventory({
      db: {},
      requirementId: "req-1",
      items: [{ name: "Flour", quantity: 2, unit: "kg", total: 120 }],
      receivedAmount: 120,
      note: "Settled",
      updatedAt: 1760000010000,
      updatedBy: "admin-1",
      receivedDate: "2025-10-09",
    })).resolves.toBe("updated");

    expect(firestore.documents.get("vendorRequirements/req-1")).toMatchObject({
      status: "Received",
      amount: 120,
      receivedAmount: 120,
    });
  });
});
