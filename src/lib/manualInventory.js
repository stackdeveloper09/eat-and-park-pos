const RESERVED_INVENTORY_IDS = new Set(["_settings", "items", "state"]);

export function normalizeInventoryName(value) {
  return String(value || "").trim().toLowerCase();
}

export function inventoryStockDocumentId(name) {
  const id = encodeURIComponent(normalizeInventoryName(name)).slice(0, 180);
  return id && !RESERVED_INVENTORY_IDS.has(id) && !id.startsWith("day_") ? id : "";
}

export function inventoryValue(value) {
  if (value === "" || value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function stockFromDailyEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const closing = inventoryValue(entry.close);
  if (closing !== null) return closing;
  const opening = inventoryValue(entry.open);
  const received = inventoryValue(entry.inn);
  if (opening === null && received === null) return null;
  return (opening ?? 0) + (received ?? 0);
}

export function stockForInventoryRow(row, fallback = null) {
  const closing = inventoryValue(row?.close);
  if (closing !== null) return closing;
  const opening = inventoryValue(row?.open);
  const received = inventoryValue(row?.inn);
  const prior = inventoryValue(fallback);
  if (opening !== null || received !== null) return (opening ?? prior ?? 0) + (received ?? 0);
  return prior;
}

export function inventoryRowChanged(row, original) {
  return ["open", "inn", "close"].some(field => inventoryValue(row?.[field]) !== inventoryValue(original?.[field]));
}

export function shouldMigrateInventoryBalance(existingStock, existingUpdatedAt, nextStock, nextUpdatedAt) {
  if (inventoryValue(nextStock) === null) return false;
  return inventoryValue(existingStock) === null
    || (Number(nextUpdatedAt) || 0) > (Number(existingUpdatedAt) || 0);
}

export function manualStockChange(item, row, previousStock) {
  const currentStock = stockForInventoryRow(row, previousStock);
  if (currentStock === null) return null;
  const previous = inventoryValue(previousStock) ?? 0;
  return {
    itemId: String(item?.id || ""),
    name: String(item?.name || ""),
    unit: String(item?.unit || ""),
    previousStock: previous,
    quantityDelta: currentStock - previous,
    currentStock,
  };
}
