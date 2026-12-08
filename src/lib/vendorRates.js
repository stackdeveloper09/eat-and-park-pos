const UNIT_ALIASES = new Map();
const addUnitAliases = (dimension, factor, aliases) => {
  aliases.forEach((alias) => UNIT_ALIASES.set(alias, { dimension, factor }));
};

addUnitAliases("mass", 1000, ["kg", "kgs", "kilogram", "kilograms", "kilo", "kilos"]);
addUnitAliases("mass", 1, ["g", "gm", "gms", "gram", "grams"]);
addUnitAliases("mass", 0.001, ["mg", "milligram", "milligrams"]);
addUnitAliases("volume", 1000, ["l", "lt", "ltr", "ltrs", "litre", "litres", "liter", "liters"]);
addUnitAliases("volume", 1, ["ml", "millilitre", "millilitres", "milliliter", "milliliters"]);
addUnitAliases("count", 1, ["unit", "units", "pc", "pcs", "piece", "pieces"]);
addUnitAliases("count", 12, ["dozen", "doz", "dz"]);

const normalizeUnit = (value) => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
const unitDefinition = (unit) => {
  const normalized = normalizeUnit(unit);
  const direct = UNIT_ALIASES.get(normalized);
  if (direct) return direct;
  const match = normalized.replace(/\s+/g, "").match(/^(\d+(?:\.\d+)?)([a-z]+)$/);
  if (!match) return null;
  const base = UNIT_ALIASES.get(match[2]);
  return base ? { dimension: base.dimension, factor: Number(match[1]) * base.factor } : null;
};
const toMillis = (value, fallback) => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value instanceof Date) return value.getTime();
  if (value && typeof value.toMillis === "function") return value.toMillis();
  return fallback;
};

export function vendorItemKey(itemName) {
  return String(itemName || "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function vendorRateDocId(vendorId, itemName) {
  return `${vendorId}__${vendorItemKey(itemName)}`;
}

export function vendorPackSize(itemName) {
  return String(itemName || "").trim().match(/\(([^()]*)\)\s*$/)?.[1]?.trim() || "";
}

export function findVendorRate(rates, vendorId, itemName) {
  const itemKey = vendorItemKey(itemName);
  return rates.find((entry) => entry.vendorId === vendorId && entry.itemKey === itemKey) || null;
}

export function findOtherVendorRate(rates, vendorId, itemName) {
  const itemKey = vendorItemKey(itemName);
  return rates
    .filter((entry) => entry.vendorId !== vendorId && entry.itemKey === itemKey)
    .sort((left, right) => toMillis(right.updatedAt, 0) - toMillis(left.updatedAt, 0))[0] || null;
}

export function convertQuantityToRateUnit(quantity, quantityUnit, rateUnit) {
  const amount = Number(quantity);
  if (!Number.isFinite(amount)) return null;
  const from = normalizeUnit(quantityUnit);
  const to = normalizeUnit(rateUnit);
  if (!from || !to) return null;
  if (from === to) return amount;
  const fromUnit = unitDefinition(from);
  const toUnit = unitDefinition(to);
  if (!fromUnit || !toUnit || fromUnit.dimension !== toUnit.dimension) return null;
  return amount * fromUnit.factor / toUnit.factor;
}

export function calculateRateTotal(quantity, quantityUnit, rate, rateUnit) {
  const amount = Number(rate);
  const convertedQuantity = convertQuantityToRateUnit(quantity, quantityUnit, rateUnit);
  if (!Number.isFinite(amount) || convertedQuantity == null) return null;
  return convertedQuantity * amount;
}

export function rateDiffersByMoreThanThirtyPercent(rate, previousRate) {
  if (String(rate ?? "").trim() === "") return false;
  const current = Number(rate);
  const previous = Number(previousRate);
  return Number.isFinite(current) && Number.isFinite(previous) && previous > 0
    && Math.abs(current - previous) / previous > 0.3;
}

export function buildVendorRateData({
  existing = null,
  vendorId,
  itemName,
  rate,
  rateUnit,
  updatedAt = Date.now(),
  updatedBy = "",
  sourceRequirementId = "",
  sourceItem = null,
}) {
  const numericRate = Number(rate);
  const normalizedName = String(itemName || "").trim().replace(/\s+/g, " ");
  const normalizedRateUnit = String(rateUnit || "").trim().replace(/\s+/g, " ");
  if (!vendorId || !normalizedName || !normalizedRateUnit || !Number.isFinite(numericRate) || numericRate <= 0) {
    return null;
  }

  const itemKey = vendorItemKey(normalizedName);
  const packSize = vendorPackSize(normalizedName);
  const history = Array.isArray(existing?.history) ? [...existing.history] : [];
  const previousRate = Number(existing?.rate);
  const previousRateUnit = String(existing?.rateUnit || "");
  if (Number.isFinite(previousRate) && previousRate > 0
    && (previousRate !== numericRate || previousRateUnit !== normalizedRateUnit)) {
    history.push({
      rate: previousRate,
      rateUnit: previousRateUnit,
      at: toMillis(existing.updatedAt, updatedAt),
    });
  }

  return {
    vendorId,
    itemKey,
    itemName: normalizedName,
    rate: numericRate,
    rateUnit: normalizedRateUnit,
    ...(packSize ? { packSize } : {}),
    updatedAt,
    updatedBy,
    history: history.slice(-10),
    ...((sourceRequirementId || existing?.sourceRequirementId)
      ? { sourceRequirementId: sourceRequirementId || existing.sourceRequirementId }
      : {}),
    ...((sourceItem || existing?.sourceItem)
      ? { sourceItem: sourceItem || existing.sourceItem }
      : {}),
  };
}

export function collectReceivedRateCandidates(requirements) {
  const candidates = new Map();
  [...requirements]
    .filter((entry) => ["Received", "Partial"].includes(entry.status))
    .sort((left, right) => toMillis(right.receivedAt || right.createdAt, 0)
      - toMillis(left.receivedAt || left.createdAt, 0))
    .forEach((entry) => {
      (Array.isArray(entry.receivedItems) ? entry.receivedItems : []).forEach((item) => {
        const quantity = Number(item.quantity);
        const rate = Number(item.unitPrice);
        const itemName = String(item.name || "").trim();
        const rateUnit = String(item.rateUnit || item.unit || "").trim();
        if (!entry.vendorId || !itemName || !rateUnit || !Number.isFinite(quantity) || quantity <= 0
          || !Number.isFinite(rate) || rate <= 0) return;
        const itemKey = vendorItemKey(itemName);
        const key = vendorRateDocId(entry.vendorId, itemName);
        if (!candidates.has(key)) {
          candidates.set(key, {
            vendorId: entry.vendorId,
            itemKey,
            itemName,
            rate,
            rateUnit,
            sourceRequirementId: entry.id || "",
            sourceItem: item,
            updatedAt: toMillis(entry.receivedAt || entry.createdAt, Date.now()),
          });
        }
      });
    });
  return [...candidates.values()];
}

export function mergeVendorRateData(source, target, targetItemName, now = Date.now()) {
  if (!source || (target && target.vendorId !== source.vendorId)) {
    throw new Error("Rates can only be merged for the same vendor.");
  }
  const itemName = String(targetItemName || "").trim().replace(/\s+/g, " ");
  if (!itemName) throw new Error("Enter the destination item name.");
  const itemKey = vendorItemKey(itemName);
  const sourceData = { ...source };
  delete sourceData.id;
  const destinationRecord = target || source;
  const destination = { ...destinationRecord };
  delete destination.id;
  const combinedHistory = [
    ...(Array.isArray(destination.history) ? destination.history : []),
    ...(Array.isArray(sourceData.history) ? sourceData.history : []),
  ];
  if (target && Number.isFinite(Number(sourceData.rate)) && Number(sourceData.rate) > 0) {
    combinedHistory.push({
      rate: Number(sourceData.rate),
      rateUnit: String(sourceData.rateUnit || ""),
      at: toMillis(sourceData.updatedAt, now),
    });
  }
  const history = combinedHistory
    .filter((entry) => Number.isFinite(Number(entry.rate)) && Number(entry.rate) > 0)
    .sort((left, right) => toMillis(left.at, 0) - toMillis(right.at, 0))
    .slice(-10);
  const packSize = vendorPackSize(itemName);
  return {
    ...destination,
    vendorId: sourceData.vendorId,
    itemKey,
    itemName,
    ...(packSize ? { packSize } : {}),
    updatedAt: target ? destination.updatedAt : sourceData.updatedAt || now,
    history,
  };
}
