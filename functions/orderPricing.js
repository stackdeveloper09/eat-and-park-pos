const MAX_ORDER_LINES = 40;
const MAX_ITEM_QUANTITY = 40;
const MAX_ORDER_QUANTITY = 100;
const DELIVERY_FEE = 40;

function cents(value, label) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new RangeError(`${label} must be a non-negative number.`);
  }
  return Math.round(amount * 100);
}

function integerQuantity(value, label) {
  if (!Number.isInteger(value) || value < 1 || value > MAX_ITEM_QUANTITY) {
    throw new RangeError(`${label} quantity must be an integer from 1 to ${MAX_ITEM_QUANTITY}.`);
  }
  return value;
}

function appendLine(lines, item, unitPriceCents, extra = {}) {
  const previous = lines[lines.length - 1];
  if (
    previous &&
    previous.itemId === item.id &&
    previous.price === unitPriceCents / 100 &&
    previous.isReward === Boolean(extra.isReward)
  ) {
    previous.qty += 1;
    return;
  }
  lines.push({
    itemId: item.id,
    name: item.name,
    category: item.category || "Anya",
    portion: item.portion || "",
    price: unitPriceCents / 100,
    qty: 1,
    ...extra,
  });
}

function priceCustomerOrder({
  items,
  comboSelections = [],
  menu,
  combos = [],
  flashSales = [],
  unavailableIds = [],
  fulfillmentMode = "dine_in",
  coupon = null,
  loyaltyDiscountRate = 0,
  vip = false,
  reward = null,
}) {
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ORDER_LINES) {
    throw new RangeError(`Order must contain between 1 and ${MAX_ORDER_LINES} lines.`);
  }
  if (!Array.isArray(menu)) throw new TypeError("Menu data is required.");

  const unavailable = new Set(unavailableIds);
  const menuById = new Map(menu.map((item) => [item.id, item]));
  const requestedCounts = new Map();
  let totalQuantity = 0;
  items.forEach((line, index) => {
    const itemId = typeof line?.itemId === "string" ? line.itemId : "";
    const item = menuById.get(itemId);
    if (!item || item.available === false || unavailable.has(itemId)) {
      throw new RangeError(`Order line ${index + 1} is unavailable.`);
    }
    const quantity = integerQuantity(line.qty, `Order line ${index + 1}`);
    const count = (requestedCounts.get(itemId) || 0) + quantity;
    if (count > MAX_ITEM_QUANTITY) throw new RangeError(`Item ${itemId} exceeds its quantity limit.`);
    requestedCounts.set(itemId, count);
    totalQuantity += quantity;
  });
  if (totalQuantity > MAX_ORDER_QUANTITY) {
    throw new RangeError(`Order quantity cannot exceed ${MAX_ORDER_QUANTITY}.`);
  }

  const comboById = new Map(combos.map((combo) => [combo.id, combo]));
  const comboCounts = new Map();
  if (!Array.isArray(comboSelections) || comboSelections.length > MAX_ORDER_LINES) {
    throw new RangeError(`Order must contain no more than ${MAX_ORDER_LINES} combo selections.`);
  }
  let totalComboCount = 0;
  comboSelections.forEach((selection, index) => {
    const comboId = typeof selection?.id === "string" ? selection.id : "";
    const combo = comboById.get(comboId);
    const count = integerQuantity(selection.count, `Combo ${index + 1}`);
    totalComboCount += count;
    if (totalComboCount > MAX_ORDER_QUANTITY) {
      throw new RangeError(`Order quantity cannot exceed ${MAX_ORDER_QUANTITY}.`);
    }
    if (!combo || combo.active !== true || !Array.isArray(combo.items) || combo.items.length === 0) {
      throw new RangeError(`Combo ${comboId || index + 1} is unavailable.`);
    }
    comboCounts.set(comboId, (comboCounts.get(comboId) || 0) + count);
  });

  const lines = [];
  const comboRequired = new Map();
  for (const [comboId, count] of comboCounts) {
    const combo = comboById.get(comboId);
    for (const entry of combo.items) {
      const quantity = integerQuantity(entry.quantity, `Combo item ${entry.id}`);
      const required = (comboRequired.get(entry.id) || 0) + quantity * count;
      if (required > (requestedCounts.get(entry.id) || 0)) {
        throw new RangeError(`Order is missing items required by combo ${entry.id}.`);
      }
      comboRequired.set(entry.id, required);
    }
  }
  for (const [comboId, count] of comboCounts) {
    const combo = comboById.get(comboId);
    const comboItems = combo.items.map((entry) => {
      const item = menuById.get(entry.id);
      if (!item || item.available === false || unavailable.has(entry.id)) {
        throw new RangeError(`Combo ${comboId} contains an unavailable item.`);
      }
      return { item, quantity: integerQuantity(entry.quantity, `Combo item ${entry.id}`) };
    });
    const menuPriceCents = comboItems.reduce(
      (sum, entry) => sum + cents(entry.item.price, `Menu price for ${entry.item.id}`) * entry.quantity,
      0,
    );
    if (menuPriceCents <= 0) throw new RangeError(`Combo ${comboId} has no valid menu price.`);
    const comboPriceCents = cents(combo.finalPrice, `Combo price for ${comboId}`);

    for (let comboNumber = 0; comboNumber < count; comboNumber += 1) {
      const units = [];
      comboItems.forEach(({ item, quantity }) => {
        for (let unit = 0; unit < quantity; unit += 1) {
          units.push({
            item,
            priceCents: Math.round(comboPriceCents * cents(item.price, `Menu price for ${item.id}`) / menuPriceCents),
          });
        }
      });

      let allocated = 0;
      units.forEach((unit, index) => {
        const priceCents = index === units.length - 1
          ? comboPriceCents - allocated
          : unit.priceCents;
        allocated += priceCents;
        appendLine(lines, unit.item, priceCents, { comboId });
      });
    }
  }

  const flashById = new Map(flashSales.filter((sale) => sale.active === true).map((sale) => [sale.id, sale]));
  const flashSaleUsage = {};
  for (const [itemId, requested] of requestedCounts) {
    const sale = flashById.get(itemId);
    if (sale && sale.stock != null) {
      if (!Number.isFinite(Number(sale.stock)) || Number(sale.stock) < requested) {
        throw new RangeError(`Flash sale stock is insufficient for ${itemId}.`);
      }
      flashSaleUsage[itemId] = requested;
    }
    const quantity = requested - (comboRequired.get(itemId) || 0);
    if (quantity <= 0) continue;
    const item = menuById.get(itemId);
    const priceCents = sale
      ? cents(sale.discountPrice, `Flash price for ${itemId}`)
      : cents(item.price, `Menu price for ${itemId}`);
    for (let unit = 0; unit < quantity; unit += 1) appendLine(lines, item, priceCents);
  }

  let rewardDiscountCents = 0;
  if (reward) {
    const rewardItem = menu.find((item) => item.name === reward.item && item.available !== false && !unavailable.has(item.id));
    if (!rewardItem) throw new RangeError("The selected reward is unavailable.");
    rewardDiscountCents = cents(rewardItem.price, "Reward price");
    totalQuantity += 1;
    if (totalQuantity > MAX_ORDER_QUANTITY) {
      throw new RangeError(`Order quantity cannot exceed ${MAX_ORDER_QUANTITY}.`);
    }
    appendLine(lines, rewardItem, rewardDiscountCents, { isReward: true });
  }

  const subtotalCents = lines.reduce((sum, line) => sum + cents(line.price, "Line price") * line.qty, 0);
  const couponDiscountCents = coupon
    ? Math.min(subtotalCents, Math.round(subtotalCents * Math.max(0, Number(coupon.discount) || 0) / 100))
    : 0;
  const loyaltyDiscountCents = couponDiscountCents === 0
    ? Math.min(subtotalCents, Math.round(subtotalCents * Math.max(0, Number(loyaltyDiscountRate) || 0)))
    : 0;
  const vipDiscountCents = vip ? Math.min(subtotalCents, Math.round(subtotalCents * 0.2)) : 0;
  const deliveryFeeCents = fulfillmentMode === "delivery" ? DELIVERY_FEE * 100 : 0;
  const rewardDiscount = Math.min(rewardDiscountCents, subtotalCents);

  // Keep each customer discount represented once in the charged total.
  const finalTotalCents = Math.max(
    0,
    subtotalCents + deliveryFeeCents - couponDiscountCents - loyaltyDiscountCents - vipDiscountCents - rewardDiscount,
  );
  return {
    items: lines,
    subtotal: subtotalCents / 100,
    couponDiscountAmount: couponDiscountCents / 100,
    loyaltyDiscount: loyaltyDiscountCents / 100,
    vipDiscount: vipDiscountCents / 100,
    rewardDiscount: rewardDiscount / 100,
    deliveryFee: deliveryFeeCents / 100,
    finalTotal: finalTotalCents / 100,
    flashSaleUsage,
  };
}

module.exports = {
  DELIVERY_FEE,
  MAX_ORDER_LINES,
  MAX_ITEM_QUANTITY,
  MAX_ORDER_QUANTITY,
  priceCustomerOrder,
};
