const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MAX_ITEM_QUANTITY,
  MAX_ORDER_LINES,
  MAX_ORDER_QUANTITY,
  priceCustomerOrder,
} = require("../orderPricing");

const menu = [
  { id: "a", name: "Item A", price: 1, category: "Food", available: true },
  { id: "b", name: "Item B", price: 1, category: "Food", available: true },
  { id: "reward", name: "Free Fries", price: 30, category: "Sides", available: true },
];

test("combo per-unit rounding remainder makes combo totals exact", () => {
  const priced = priceCustomerOrder({
    items: [{ itemId: "a", qty: 3 }, { itemId: "b", qty: 3 }],
    comboSelections: [{ id: "combo", count: 3 }],
    menu,
    combos: [{
      id: "combo",
      active: true,
      finalPrice: 10.01,
      items: [{ id: "a", quantity: 1 }, { id: "b", quantity: 1 }],
    }],
  });
  assert.equal(priced.items.reduce((sum, item) => sum + item.price * item.qty, 0), 10.01 * 3);
  assert.equal(priced.items.filter((item) => item.itemId === "b").at(-1).price, 5);
});

test("delivery fee is charged only for delivery orders", () => {
  const base = { items: [{ itemId: "a", qty: 1 }], menu };
  assert.equal(priceCustomerOrder({ ...base, fulfillmentMode: "delivery" }).deliveryFee, 40);
  assert.equal(priceCustomerOrder({ ...base, fulfillmentMode: "takeaway" }).deliveryFee, 0);
});

test("coupon, loyalty, VIP, and reward discounts each apply once", () => {
  const priced = priceCustomerOrder({
    items: [{ itemId: "a", qty: 1 }],
    menu,
    fulfillmentMode: "delivery",
    coupon: { discount: 10 },
    loyaltyDiscountRate: 0.05,
    vip: true,
    reward: { item: "Free Fries" },
  });
  assert.deepEqual({
    subtotal: priced.subtotal,
    coupon: priced.couponDiscountAmount,
    loyalty: priced.loyaltyDiscount,
    vip: priced.vipDiscount,
    reward: priced.rewardDiscount,
    delivery: priced.deliveryFee,
    total: priced.finalTotal,
  }, {
    subtotal: 31,
    coupon: 3.1,
    loyalty: 0,
    vip: 6.2,
    reward: 30,
    delivery: 40,
    total: 31.7,
  });
});

test("rejects unknown and unavailable items and invalid quantities", () => {
  assert.throws(() => priceCustomerOrder({ items: [{ itemId: "missing", qty: 1 }], menu }));
  assert.throws(() => priceCustomerOrder({
    items: [{ itemId: "a", qty: 1 }],
    menu,
    unavailableIds: ["a"],
  }));
  assert.throws(() => priceCustomerOrder({ items: [{ itemId: "a", qty: 1.5 }], menu }));
  assert.throws(() => priceCustomerOrder({ items: [{ itemId: "a", qty: MAX_ITEM_QUANTITY + 1 }], menu }));
  assert.throws(() => priceCustomerOrder({
    items: Array.from({ length: MAX_ORDER_LINES + 1 }, () => ({ itemId: "a", qty: 1 })),
    menu,
  }));
  assert.throws(() => priceCustomerOrder({
    items: [{ itemId: "a", qty: MAX_ITEM_QUANTITY }, { itemId: "b", qty: MAX_ITEM_QUANTITY }, { itemId: "reward", qty: MAX_ITEM_QUANTITY }],
    menu,
  }));
  assert.equal(MAX_ORDER_QUANTITY, 100);
});

test("rejects excessive combo selections before expanding combo lines", () => {
  const base = {
    items: [{ itemId: "a", qty: 40 }, { itemId: "b", qty: 40 }],
    menu,
    combos: [{
      id: "combo",
      active: true,
      finalPrice: 1,
      items: [{ id: "a", quantity: 1 }, { id: "b", quantity: 1 }],
    }],
  };
  assert.throws(() => priceCustomerOrder({
    ...base,
    comboSelections: Array.from({ length: MAX_ORDER_LINES + 1 }, () => ({ id: "combo", count: 1 })),
  }), /combo selections/);
  assert.throws(() => priceCustomerOrder({
    ...base,
    comboSelections: [{ id: "combo", count: 40 }, { id: "combo", count: 40 }, { id: "combo", count: 40 }],
  }), /quantity cannot exceed/);
});

test("rejects flash-sale orders when available stock is insufficient", () => {
  assert.throws(() => priceCustomerOrder({
    items: [{ itemId: "a", qty: 2 }],
    menu,
    flashSales: [{ id: "a", active: true, discountPrice: 0.5, stock: 1 }],
  }), /stock is insufficient/);
});
