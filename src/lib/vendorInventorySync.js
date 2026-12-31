import { doc, runTransaction } from "firebase/firestore";
import { convertQuantityToRateUnit } from "./vendorRates";

const nameKey = (name) => String(name || "").trim().toLowerCase();
const materialId = (name) => encodeURIComponent(nameKey(name)).slice(0, 180);
const numeric = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const isReservedInventoryId = (id) =>
  id === "_settings" || id === "items" || id === "state" || String(id).startsWith("day_");

function resolveQuantityAndUnit(quantity, sourceUnit, targetUnit, unitAction = "auto", itemName = "item", targetLabel = "inventory") {
  const cleanSource = String(sourceUnit || "").trim();
  const cleanTarget = String(targetUnit || cleanSource).trim();
  if (unitAction === "update-inventory-unit") {
    return { qty: quantity, nextUnit: cleanSource };
  }
  const converted = convertQuantityToRateUnit(quantity, cleanSource, cleanTarget);
  if (converted != null) {
    return { qty: converted, nextUnit: cleanTarget };
  }
  if (unitAction === "use-inventory-unit") {
    return { qty: quantity, nextUnit: cleanTarget };
  }
  throw new Error(
    `Unit mismatch for ${itemName}: received "${cleanSource}", ${targetLabel} uses "${cleanTarget}". Fix the unit in Review & Receive or choose "Update inventory unit".`,
  );
}

function normalizeAndGroupItems(receivedItems, receivedAmount) {
  const normalizedItems = (Array.isArray(receivedItems) ? receivedItems : []).map((item) => ({
    ...item,
    name: String(item.name || "").trim(),
    key: nameKey(item.name),
    quantity: numeric(item.quantity),
    unit: String(item.unit || "").trim(),
    unitAction: item.unitAction || "auto",
    total: Math.max(0, numeric(item.total)),
  }));
  const lineTotal = normalizedItems.reduce((sum, item) => sum + item.total, 0);
  const hasBillAmount = receivedAmount !== "" && receivedAmount != null && Number.isFinite(Number(receivedAmount));
  const allocationTotal = hasBillAmount ? Math.max(0, Number(receivedAmount)) : lineTotal;
  const hasLineValues = lineTotal > 0;
  const allocationWeights = normalizedItems.map((item) => hasLineValues ? item.total : item.quantity);
  const totalWeight = allocationWeights.reduce((sum, value) => sum + value, 0);

  const groupedItems = new Map();
  normalizedItems.forEach((item, index) => {
    if (!item.key || item.quantity <= 0 || !item.unit) return;
    const previous = groupedItems.get(item.key);
    let addQty = item.quantity;
    let groupUnit = item.unit;
    if (previous) {
      const converted = convertQuantityToRateUnit(item.quantity, item.unit, previous.unit);
      if (converted == null) {
        throw new Error(`Received ${item.name} in multiple incompatible units (${previous.unit} & ${item.unit}); use one unit per item.`);
      }
      addQty = converted;
      groupUnit = previous.unit;
    }
    const allocatedCost = totalWeight > 0
      ? allocationTotal * allocationWeights[index] / totalWeight
      : item.total;
    const unitAction = previous?.unitAction === "update-inventory-unit" || item.unitAction === "update-inventory-unit"
      ? "update-inventory-unit"
      : previous?.unitAction === "use-inventory-unit" || item.unitAction === "use-inventory-unit"
        ? "use-inventory-unit"
        : "auto";
    groupedItems.set(item.key, {
      name: item.name,
      unit: groupUnit,
      unitAction,
      quantity: (previous?.quantity || 0) + addQty,
      cost: (previous?.cost || 0) + allocatedCost,
    });
  });
  return groupedItems;
}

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
  const groupedItems = normalizeAndGroupItems(receivedItems, receivedAmount);
  if (!groupedItems.size) throw new Error("No valid received item quantities were available to sync.");

  for (const [key, item] of groupedItems) {
    if (isReservedInventoryId(materialId(key))) {
      throw new Error(`"${item.name}" conflicts with a reserved inventory record name.`);
    }
  }

  const requirementRef = doc(db, "vendorRequirements", requirementId);
  const itemsRef = doc(db, "inventory", "items");
  const stateRef = doc(db, "inventory", "state");
  const dayRef = doc(db, "inventory", `day_${receivedDate}`);
  return runTransaction(db, async (transaction) => {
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
      if (isReservedInventoryId(resolvedId)) {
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

      const rawInventoryUnit = String(inventoryData.unit || item.unit).trim();
      const { qty: inventoryQuantity, nextUnit: inventoryUnit } = resolveQuantityAndUnit(
        item.quantity,
        item.unit,
        rawInventoryUnit,
        item.unitAction,
        item.name,
        "inventory",
      );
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
      const rawSamanUnit = String(samanEntry?.unit || inventoryUnit).trim();
      const { qty: samanQuantity, nextUnit: samanUnit } = resolveQuantityAndUnit(
        item.quantity,
        item.unit,
        rawSamanUnit,
        item.unitAction,
        item.name,
        "Saman",
      );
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
        open: !hadOpeningStock ? previousSamanStock : currentDayEntry.open,
        inn: (hadOpeningStock ? numeric(currentDayEntry.inn) : 0) + samanQuantity,
      };
      if (currentDayEntry.close !== null && currentDayEntry.close !== undefined && currentDayEntry.close !== "") {
        nextDayEntry.close = numeric(currentDayEntry.close) + samanQuantity;
      }
      entries[samanId] = nextDayEntry;
      syncedItems.push({
        name: item.name,
        quantity: item.quantity,
        unit: item.unitAction === "use-inventory-unit" ? inventoryUnit : item.unit,
        inventoryId: samanId,
        inventoryQty: samanQuantity,
        inventoryUnit: samanUnit,
        unitCost: purchaseUnitCost,
        totalCost: item.cost,
      });
    });

    const cleanStoredItems = receivedItems.map(({ unitAction, ...rest }) => {
      if (unitAction === "use-inventory-unit") {
        const synced = syncedItems.find((s) => nameKey(s.name) === nameKey(rest.name));
        return {
          ...rest,
          unit: synced?.inventoryUnit || rest.unit,
          rateUnit: synced?.inventoryUnit || rest.rateUnit || rest.unit,
        };
      }
      return rest;
    });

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
      receivedItems: cleanStoredItems,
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

/**
 * Safely edits an already-synced vendor stock requirement by atomically reversing
 * the previous inventory delta and applying the updated items delta.
 */
export async function updateSyncedVendorRequirementAndInventory({
  db,
  requirementId,
  items,
  receivedAmount,
  note,
  updatedAt,
  updatedBy,
  receivedDate,
  free = false,
}) {
  const newGrouped = normalizeAndGroupItems(items, receivedAmount);
  if (!newGrouped.size) throw new Error("Enter at least one valid item and quantity before saving.");

  const requirementRef = doc(db, "vendorRequirements", requirementId);
  const itemsRef = doc(db, "inventory", "items");
  const stateRef = doc(db, "inventory", "state");

  return runTransaction(db, async (transaction) => {
    const [reqSnapshot, itemsSnapshot, stateSnapshot] = await Promise.all([
      transaction.get(requirementRef),
      transaction.get(itemsRef),
      transaction.get(stateRef),
    ]);
    if (!reqSnapshot.exists()) throw new Error("Vendor stock entry no longer exists.");
    const existing = reqSnapshot.data();
    const targetDayDate = existing.receivedDate || existing.date || receivedDate;
    const dayRef = doc(db, "inventory", `day_${targetDayDate}`);
    const daySnapshot = await transaction.get(dayRef);

    const list = itemsSnapshot.exists() && Array.isArray(itemsSnapshot.data().list)
      ? [...itemsSnapshot.data().list]
      : [];
    const stock = stateSnapshot.exists() ? { ...(stateSnapshot.data().stock || {}) } : {};
    const entries = daySnapshot.exists() ? { ...(daySnapshot.data().entries || {}) } : {};

    const previousSynced = Array.isArray(existing.inventorySyncedItems)
      ? existing.inventorySyncedItems
      : Array.isArray(existing.receivedItems)
        ? existing.receivedItems
        : [];

    const allKeys = new Set([
      ...previousSynced.map((entry) => nameKey(entry.name)),
      ...newGrouped.keys(),
    ].filter(Boolean));

    const idByKey = new Map();
    const refByKey = new Map();
    for (const key of allKeys) {
      const prevMatch = previousSynced.find((entry) => nameKey(entry.name) === key && entry.inventoryId);
      const samanMatch = list.find((entry) => nameKey(entry.name) === key && entry.id);
      const resolvedId = prevMatch?.inventoryId || samanMatch?.id || materialId(key);
      if (isReservedInventoryId(resolvedId)) {
        throw new Error(`"${key}" conflicts with a reserved inventory record name.`);
      }
      idByKey.set(key, resolvedId);
      refByKey.set(key, doc(db, "inventory", resolvedId));
    }

    const keysArray = [...allKeys];
    const itemSnapshots = await Promise.all(keysArray.map((key) => transaction.get(refByKey.get(key))));
    const snapshotByKey = new Map(keysArray.map((key, idx) => [key, itemSnapshots[idx]]));

    // 1. Reverse previous synced quantities
    const prevDeltaByKey = new Map();
    for (const prev of previousSynced) {
      const key = nameKey(prev.name);
      if (!key) continue;
      const qty = numeric(prev.inventoryQty ?? prev.quantity);
      const unit = String(prev.inventoryUnit || prev.unit || "").trim();
      prevDeltaByKey.set(key, {
        name: prev.name,
        qty: (prevDeltaByKey.get(key)?.qty || 0) + qty,
        unit,
      });
    }

    const nextSyncedItems = [];

    for (const key of keysArray) {
      const invRef = refByKey.get(key);
      const invId = idByKey.get(key);
      const invSnap = snapshotByKey.get(key);
      const invData = invSnap.exists() ? invSnap.data() : {};
      const samanIdx = list.findIndex((entry) => entry.id === invId || nameKey(entry.name) === key);
      const samanEntry = samanIdx >= 0 ? list[samanIdx] : null;
      const prevInfo = prevDeltaByKey.get(key);
      const nextItem = newGrouped.get(key);

      let oldQtyInInvUnit = 0;
      const baseUnit = nextItem?.unitAction === "update-inventory-unit"
        ? nextItem.unit
        : String(invData.unit || samanEntry?.unit || nextItem?.unit || prevInfo?.unit || "").trim();

      if (prevInfo && prevInfo.qty > 0) {
        const convertedPrev = prevInfo.unit && baseUnit
          ? convertQuantityToRateUnit(prevInfo.qty, prevInfo.unit, baseUnit)
          : null;
        oldQtyInInvUnit = convertedPrev != null ? convertedPrev : prevInfo.qty;
      }

      let newQtyInInvUnit = 0;
      let resolvedUnit = baseUnit;
      if (nextItem) {
        const resolved = resolveQuantityAndUnit(
          nextItem.quantity,
          nextItem.unit,
          String(invData.unit || samanEntry?.unit || nextItem.unit).trim(),
          nextItem.unitAction,
          nextItem.name,
          "inventory",
        );
        newQtyInInvUnit = resolved.qty;
        resolvedUnit = resolved.nextUnit;
      }

      const deltaQty = newQtyInInvUnit - oldQtyInInvUnit;
      const currentInvQty = numeric(invData.currentStock ?? invData.expectedQty);
      const updatedInvQty = currentInvQty + deltaQty;
      const unitCost = nextItem && newQtyInInvUnit > 0
        ? nextItem.cost / newQtyInInvUnit
        : numeric(invData.unitCost);

      if (invSnap.exists() || nextItem) {
        transaction.set(invRef, {
          ...invData,
          itemId: String(invData.itemId || invId),
          name: String(invData.name || nextItem?.name || prevInfo?.name || key).trim(),
          unit: resolvedUnit || invData.unit || "",
          expectedQty: numeric(invData.expectedQty, currentInvQty) + deltaQty,
          currentStock: updatedInvQty,
          ...(nextItem && Number.isFinite(unitCost) && unitCost >= 0 ? { unitCost } : {}),
          updatedAt,
          lastUpdated: updatedAt,
          updatedBy,
        }, { merge: true });
      }

      const prevSamanStock = numeric(stock[invId] ?? samanEntry?.currentStock);
      const nextSamanStock = prevSamanStock + deltaQty;
      if (samanEntry || nextItem) {
        const nextSamanEntry = {
          ...(samanEntry || {}),
          id: invId,
          name: String(samanEntry?.name || nextItem?.name || prevInfo?.name || key).trim(),
          cat: samanEntry?.cat || existing.category || "Vendor purchase",
          unit: resolvedUnit || samanEntry?.unit || "",
          ord: Math.max(0, numeric(samanEntry?.ord)),
          min: Math.max(0, numeric(samanEntry?.min)),
          currentStock: nextSamanStock,
          ...(nextItem && Number.isFinite(unitCost) && unitCost >= 0 ? { unitCost } : {}),
        };
        if (samanIdx >= 0) list[samanIdx] = nextSamanEntry;
        else list.push(nextSamanEntry);
        stock[invId] = nextSamanStock;

        const currentDayEntry = entries[invId] || {};
        if (currentDayEntry.inn !== undefined || deltaQty !== 0) {
          const nextDayEntry = {
            ...currentDayEntry,
            open: currentDayEntry.open ?? prevSamanStock,
            inn: Math.max(0, numeric(currentDayEntry.inn) + deltaQty),
          };
          if (currentDayEntry.close !== null && currentDayEntry.close !== undefined && currentDayEntry.close !== "") {
            nextDayEntry.close = numeric(currentDayEntry.close) + deltaQty;
          }
          entries[invId] = nextDayEntry;
        }
      }

      if (nextItem) {
        nextSyncedItems.push({
          name: nextItem.name,
          quantity: nextItem.quantity,
          unit: nextItem.unitAction === "use-inventory-unit" ? resolvedUnit : nextItem.unit,
          inventoryId: invId,
          inventoryQty: newQtyInInvUnit,
          inventoryUnit: resolvedUnit,
          unitCost: nextItem.quantity > 0 ? nextItem.cost / nextItem.quantity : 0,
          totalCost: nextItem.cost,
        });
      }
    }

    const cleanItems = items.map(({ unitAction, ...rest }) => {
      if (unitAction === "use-inventory-unit") {
        const synced = nextSyncedItems.find((s) => nameKey(s.name) === nameKey(rest.name));
        return {
          ...rest,
          unit: synced?.inventoryUnit || rest.unit,
          rateUnit: synced?.inventoryUnit || rest.rateUnit || rest.unit,
        };
      }
      return rest;
    });

    const finalAmount = Number(receivedAmount);
    const shouldPromoteToReceived = String(existing.status || "").trim().toLowerCase() === "partial"
      && Number.isFinite(finalAmount);
    transaction.set(itemsRef, { list, updatedAt }, { merge: true });
    transaction.set(stateRef, {
      stock,
      updatedAt,
      updatedBy: updatedBy || "Staff",
    }, { merge: true });
    transaction.set(dayRef, {
      date: targetDayDate,
      entries,
      updatedAt,
      by: updatedBy || "Staff",
    }, { merge: true });
    transaction.update(requirementRef, {
      items: cleanItems,
      receivedItems: cleanItems,
      amount: finalAmount,
      receivedAmount: finalAmount,
      ...(shouldPromoteToReceived ? { status: "Received" } : {}),
      free: free === true || finalAmount === 0,
      ...(note !== undefined ? { note: String(note || "").trim(), receivedNote: String(note || "").trim() } : {}),
      inventorySyncedItems: nextSyncedItems,
      inventorySyncAt: updatedAt,
      editedAt: updatedAt,
      editedBy: updatedBy,
    });
    return "updated";
  });
}
