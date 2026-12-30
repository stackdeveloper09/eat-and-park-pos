import { doc, runTransaction } from "firebase/firestore";
import { convertQuantityToRateUnit } from "./vendorRates";

const nameKey = (name) => String(name || "").trim().toLowerCase();
const materialId = (name) => encodeURIComponent(nameKey(name)).slice(0, 180);
const numeric = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export async function saveVendorReceiptAndSyncInventory({
  db,
  requirementId,
  receivedItems,
  receivedAmount,
  receivedNote,
  receivedAt,
  receivedBy,
  receivedDate,
  status,
  extraUpdate = {},
}) {
  const normalizedItems = receivedItems.map((item) => ({
    ...item,
    name: String(item.name || "").trim(),
    key: nameKey(item.name),
    quantity: numeric(item.quantity),
    unit: String(item.unit || "").trim(),
    total: Math.max(0, numeric(item.total)),
  }));
  const lineTotal = normalizedItems.reduce((sum, item) => sum + item.total, 0);
  const hasBillAmount = Number.isFinite(Number(receivedAmount));
  const allocationTotal = hasBillAmount ? Math.max(0, Number(receivedAmount)) : lineTotal;
  const hasLineValues = lineTotal > 0;
  const allocationWeights = normalizedItems.map((item) => hasLineValues ? item.total : item.quantity);
  const totalWeight = allocationWeights.reduce((sum, value) => sum + value, 0);

  const groupedItems = new Map();
  normalizedItems.forEach((item, index) => {
    if (!item.key || item.quantity <= 0 || !item.unit) return;
    const previous = groupedItems.get(item.key);
    if (previous && previous.unit.trim().toLowerCase() !== item.unit.toLowerCase()) {
      throw new Error(`Received ${item.name} in multiple units; use one unit per item before syncing stock.`);
    }
    const allocatedCost = totalWeight > 0
      ? allocationTotal * allocationWeights[index] / totalWeight
      : item.total;
    groupedItems.set(item.key, {
      name: item.name,
      unit: item.unit,
      quantity: (previous?.quantity || 0) + item.quantity,
      cost: (previous?.cost || 0) + allocatedCost,
    });
  });
  if (!groupedItems.size) throw new Error("No valid received item quantities were available to sync.");

  for (const [key, item] of groupedItems) {
    const generatedId = materialId(key);
    if (generatedId === "_settings" || generatedId === "items" || generatedId === "state" || generatedId.startsWith("day_")) {
      throw new Error(`"${item.name}" conflicts with a reserved inventory record name.`);
    }
  }

  const requirementRef = doc(db, "vendorRequirements", requirementId);
  const itemsRef = doc(db, "inventory", "items");
  const stateRef = doc(db, "inventory", "state");
  const dayRef = doc(db, "inventory", `day_${receivedDate}`);
  return runTransaction(db, async (transaction) => {
    // Avoid scanning the entire inventory collection (including all historical day_* docs);
    // resolve existing IDs directly from inventory/items, falling back to materialId(key).
    const [requirementSnapshot, itemsSnapshot, stateSnapshot, daySnapshot] = await Promise.all([
      transaction.get(requirementRef),
      transaction.get(itemsRef),
      transaction.get(stateRef),
      transaction.get(dayRef),
    ]);
    if (!requirementSnapshot.exists()) throw new Error("Vendor stock entry no longer exists.");
    if (requirementSnapshot.data().syncedToInventory === true) return "already-synced";

    const list = itemsSnapshot.exists() && Array.isArray(itemsSnapshot.data().list)
      ? [...itemsSnapshot.data().list]
      : [];
    const itemRefs = [...groupedItems.entries()].map(([key, item]) => {
      const samanMatch = list.find((entry) => nameKey(entry.name) === key && entry.id);
      const resolvedId = samanMatch?.id || materialId(key);
      if (resolvedId === "_settings" || resolvedId === "items" || resolvedId === "state" || resolvedId.startsWith("day_")) {
        throw new Error(`"${item.name}" conflicts with a reserved inventory record name.`);
      }
      item.inventoryId = resolvedId;
      item.inventoryRef = doc(db, "inventory", resolvedId);
      return item.inventoryRef;
    });
    const itemSnapshots = await Promise.all(itemRefs.map((reference) => transaction.get(reference)));
    const stock = stateSnapshot.exists() ? { ...(stateSnapshot.data().stock || {}) } : {};
    const entries = daySnapshot.exists() ? { ...(daySnapshot.data().entries || {}) } : {};
    const syncedItems = [];

    [...groupedItems.entries()].forEach(([key, item], index) => {
      const inventorySnapshotForItem = itemSnapshots[index];
      const inventoryData = inventorySnapshotForItem.exists() ? inventorySnapshotForItem.data() : {};
      if (inventoryData.name && nameKey(inventoryData.name) !== key) {
        throw new Error(`An inventory ID conflict was found for ${item.name}. Rename the existing item before receiving stock.`);
      }

      const inventoryUnit = String(inventoryData.unit || item.unit).trim();
      const inventoryQuantity = convertQuantityToRateUnit(item.quantity, item.unit, inventoryUnit);
      if (inventoryQuantity == null) {
        throw new Error(`Unit mismatch for ${item.name}: received ${item.unit}, inventory uses ${inventoryUnit}.`);
      }
      const purchaseUnitCost = item.cost / item.quantity;
      const costPerInventoryUnit = inventoryQuantity > 0 ? item.cost / inventoryQuantity : 0;
      const priorQuantity = numeric(inventoryData.currentStock ?? inventoryData.expectedQty);
      const priorCostQuantity = Math.max(0, priorQuantity);
      const priorUnitCost = Math.max(0, numeric(inventoryData.unitCost));
      const nextQuantity = priorQuantity + inventoryQuantity;
      const costQuantity = priorCostQuantity + inventoryQuantity;
      const unitCost = costQuantity > 0
        ? (priorCostQuantity * priorUnitCost + item.cost) / costQuantity
        : purchaseUnitCost;

      transaction.set(item.inventoryRef, {
        ...inventoryData,
        itemId: String(inventoryData.itemId || item.inventoryId),
        name: String(inventoryData.name || item.name).trim(),
        unit: inventoryUnit,
        expectedQty: numeric(inventoryData.expectedQty, priorQuantity) + inventoryQuantity,
        currentStock: nextQuantity,
        unitCost: Number.isFinite(unitCost) ? unitCost : Math.max(0, costPerInventoryUnit),
        updatedAt: receivedAt,
        lastUpdated: receivedAt,
        updatedBy: receivedBy,
        lastVendorReceiptAt: receivedAt,
      }, { merge: true });

      const matchingSamanIndex = list.findIndex((entry) => nameKey(entry.name) === key);
      const samanEntry = matchingSamanIndex >= 0 ? list[matchingSamanIndex] : null;
      const samanId = samanEntry?.id || item.inventoryId;
      const samanUnit = String(samanEntry?.unit || item.unit).trim();
      const samanQuantity = convertQuantityToRateUnit(item.quantity, item.unit, samanUnit);
      if (samanQuantity == null) {
        throw new Error(`Unit mismatch for ${item.name}: received ${item.unit}, Saman uses ${samanUnit}.`);
      }
      const previousSamanStock = numeric(stock[samanId] ?? samanEntry?.currentStock);
      const nextSamanStock = previousSamanStock + samanQuantity;
      const previousSamanCostQuantity = Math.max(0, previousSamanStock);
      const previousSamanUnitCost = Math.max(0, numeric(samanEntry?.unitCost));
      const samanCostQuantity = previousSamanCostQuantity + samanQuantity;
      const samanUnitCost = samanCostQuantity > 0
        ? (previousSamanCostQuantity * previousSamanUnitCost + item.cost) / samanCostQuantity
        : costPerInventoryUnit;
      const nextSamanEntry = {
        ...(samanEntry || {}),
        id: samanId,
        name: String(samanEntry?.name || item.name).trim(),
        cat: samanEntry?.cat || requirementSnapshot.data().category || "Vendor purchase",
        unit: samanUnit,
        ord: Math.max(0, numeric(samanEntry?.ord)),
        min: Math.max(0, numeric(samanEntry?.min)),
        currentStock: nextSamanStock,
        unitCost: Number.isFinite(samanUnitCost) ? samanUnitCost : Math.max(0, costPerInventoryUnit),
      };
      if (matchingSamanIndex >= 0) list[matchingSamanIndex] = nextSamanEntry;
      else list.push(nextSamanEntry);
      stock[samanId] = nextSamanStock;
      const currentDayEntry = entries[samanId] || {};
      const hadOpeningStock = currentDayEntry.open !== null
        && currentDayEntry.open !== undefined
        && currentDayEntry.open !== "";
      const nextDayEntry = {
        ...currentDayEntry,
        open: !hadOpeningStock
          ? previousSamanStock
          : currentDayEntry.open,
        inn: (hadOpeningStock ? numeric(currentDayEntry.inn) : 0) + samanQuantity,
      };
      if (currentDayEntry.close !== null && currentDayEntry.close !== undefined && currentDayEntry.close !== "") {
        nextDayEntry.close = numeric(currentDayEntry.close) + samanQuantity;
      }
      entries[samanId] = nextDayEntry;
      syncedItems.push({
        name: item.name,
        quantity: item.quantity,
        unit: item.unit,
        unitCost: purchaseUnitCost,
        totalCost: item.cost,
      });
    });

    const currentRequirement = requirementSnapshot.data();
    transaction.set(itemsRef, { list, updatedAt: receivedAt }, { merge: true });
    transaction.set(stateRef, {
      stock,
      lastDate: stateSnapshot.exists() && String(stateSnapshot.data().lastDate || "") > receivedDate
        ? stateSnapshot.data().lastDate
        : receivedDate,
      updatedAt: receivedAt,
      updatedBy: receivedBy || "Staff",
    }, { merge: true });
    transaction.set(dayRef, {
      date: receivedDate,
      entries,
      updatedAt: receivedAt,
      by: receivedBy || "Staff",
    }, { merge: true });
    transaction.update(requirementRef, {
      ...extraUpdate,
      status,
      receivedItems,
      receivedAmount: Number(receivedAmount),
      receivedNote,
      receivedAt,
      receivedBy,
      receivedDate,
      syncedToInventory: true,
      inventorySyncedItems: syncedItems,
      inventorySyncAt: receivedAt,
    });
    return "synced";
  });
}
