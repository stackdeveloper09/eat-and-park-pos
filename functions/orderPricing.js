const MAX_ORDER_LINES = 40;
const MAX_ITEM_QUANTITY = 40;
const MAX_ORDER_QUANTITY = 100;
const DEFAULT_PROMOTIONS = {
  flashSale: [
    { id: "mf207", name: "Fish Curry (4 pc)", price: 220, discountPrice: 179, stock: 10, active: true },
  ],
  comboOffers: [
    {
      id: "combo1",
      name: "Family Combo",
      items: [
        { id: "pb1107", quantity: 1 },
        { id: "br502", quantity: 1 },
        { id: "pm602", quantity: 1 },
      ],
      totalPrice: 800,
      discount: 20,
      finalPrice: 640,
      active: true,
    },
    {
      id: "combo2",
      name: "Weekend Special",
      items: [
        { id: "cc306", quantity: 1 },
        { id: "dr711", quantity: 2 },
        { id: "sd1421", quantity: 2 },
      ],
      totalPrice: 590,
      discount: 25,
      finalPrice: 443,
      active: true,
    },
  ],
};

function getMenuPrice(item) {
  const price = Number(item && item.price);
  if (!Number.isFinite(price) || price < 0 || price > 100000) {
    throw new Error("Menu price is invalid.");
  }
  return Math.round(price * 100) / 100;
}

function calculateCustomerOrderPricing(requestedItems, menuItems, promotions = {}) {
  if (!Array.isArray(requestedItems) || requestedItems.length < 1 || requestedItems.length > MAX_ORDER_LINES) {
    throw new Error("Order items are invalid.");
  }
  if (!Array.isArray(menuItems) || menuItems.length === 0) {
    throw new Error("Menu is unavailable.");
  }

  const menu = new Map(menuItems.map((item) => [String(item.id), item]));
  const quantities = new Map();
  let totalQuantity = 0;
  for (const requested of requestedItems) {
    const itemId = typeof requested?.itemId === "string" ? requested.itemId : "";
    const quantity = requested?.qty;
    if (!itemId || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ITEM_QUANTITY) {
      throw new Error("Order item quantity is invalid.");
    }
    const menuItem = menu.get(itemId);
    if (!menuItem || menuItem.available === false) {
      throw new Error("An item is unavailable. Please refresh your menu.");
    }
    quantities.set(itemId, (quantities.get(itemId) || 0) + quantity);
    totalQuantity += quantity;
  }
  if (totalQuantity > MAX_ORDER_QUANTITY) {
    throw new Error("Order quantity is too large.");
  }

  const remaining = new Map(quantities);
  const pricedItems = [];
  const flashStockUsed = new Map();
  const addPricedItem = (itemId, quantity, price) => {
    if (quantity < 1) return;
    const menuItem = menu.get(itemId);
    pricedItems.push({
      itemId,
      name: String(menuItem.name || "Menu item").slice(0, 120),
      category: String(menuItem.category || "Anya").slice(0, 80),
      portion: String(menuItem.portion || "").slice(0, 80),
      price,
      originalPrice: getMenuPrice(menuItem),
      qty: quantity,
      kotNumber: 1,
    });
  };

  const combos = Array.isArray(promotions.comboOffers)
    ? promotions.comboOffers.slice(0, 100)
    : DEFAULT_PROMOTIONS.comboOffers;
  for (const combo of combos) {
    if (!combo?.active || !Array.isArray(combo.items) || combo.items.length === 0) continue;
    const required = new Map();
    let baseTotal = 0;
    let valid = true;
    for (const entry of combo.items) {
      const itemId = typeof entry?.id === "string" ? entry.id : "";
      const quantity = Number(entry?.quantity) || 1;
      const menuItem = menu.get(itemId);
      if (!itemId || !Number.isInteger(quantity) || quantity < 1 || !menuItem || menuItem.available === false) {
        valid = false;
        break;
      }
      required.set(itemId, (required.get(itemId) || 0) + quantity);
      baseTotal += getMenuPrice(menuItem) * quantity;
    }
    const finalPrice = Number(combo.finalPrice);
    if (!valid || !(baseTotal > 0) || !Number.isFinite(finalPrice) || finalPrice < 0 || finalPrice > baseTotal) continue;

    const comboCount = Math.min(
      MAX_ORDER_QUANTITY,
      ...[...required].map(([itemId, quantity]) => Math.floor((remaining.get(itemId) || 0) / quantity)),
    );
    if (comboCount < 1) continue;

    const ratio = finalPrice / baseTotal;
    for (const [itemId, quantity] of required) {
      const comboQuantity = quantity * comboCount;
      const unitPrice = Math.round(getMenuPrice(menu.get(itemId)) * ratio);
      addPricedItem(itemId, comboQuantity, unitPrice);
      remaining.set(itemId, remaining.get(itemId) - comboQuantity);
    }
  }

  const flashSales = Array.isArray(promotions.flashSale)
    ? promotions.flashSale
    : DEFAULT_PROMOTIONS.flashSale;
  for (const [itemId, quantity] of remaining) {
    const menuItem = menu.get(itemId);
    const basePrice = getMenuPrice(menuItem);
    const sale = flashSales.find((entry) => entry?.active && entry.id === itemId);
    const salePrice = Number(sale?.discountPrice);
    if (!sale || !Number.isFinite(salePrice) || salePrice < 0 || salePrice > basePrice) {
      addPricedItem(itemId, quantity, basePrice);
      continue;
    }

    const hasLimitedStock = sale.stock !== null && sale.stock !== undefined;
    const stock = hasLimitedStock ? Number(sale.stock) : quantity;
    const saleQuantity = Math.min(quantity, Number.isFinite(stock) ? Math.max(0, Math.floor(stock)) : 0);
    addPricedItem(itemId, saleQuantity, Math.round(salePrice * 100) / 100);
    addPricedItem(itemId, quantity - saleQuantity, basePrice);
    if (hasLimitedStock && saleQuantity > 0) flashStockUsed.set(itemId, saleQuantity);
  }

  const subtotal = Math.round(pricedItems.reduce((sum, item) => sum + item.price * item.qty, 0) * 100) / 100;
  return { items: pricedItems, subtotal, flashStockUsed };
}

module.exports = { calculateCustomerOrderPricing };
