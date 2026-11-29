const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateCustomerOrderPricing } = require("../orderPricing");

const menu = [
  { id: "dish1", name: "Dish One", category: "Mains", price: 100 },
  { id: "dish2", name: "Dish Two", category: "Sides", price: 50 },
];

test("uses menu prices instead of client-submitted prices", () => {
  const result = calculateCustomerOrderPricing(
    [{ itemId: "dish1", qty: 2, price: 0, finalTotal: 0 }],
    menu,
    { flashSale: [], comboOffers: [] },
  );
  assert.equal(result.subtotal, 200);
  assert.equal(result.items[0].price, 100);
});

test("applies active flash pricing and limits stock to available units", () => {
  const result = calculateCustomerOrderPricing(
    [{ itemId: "dish1", qty: 2 }],
    menu,
    {
      flashSale: [{ id: "dish1", active: true, discountPrice: 80, stock: 1 }],
      comboOffers: [],
    },
  );
  assert.equal(result.subtotal, 180);
  assert.deepEqual([...result.flashStockUsed], [["dish1", 1]]);
  assert.deepEqual(result.items.map((item) => item.price), [80, 100]);
});

test("prices configured combos from current menu prices", () => {
  const result = calculateCustomerOrderPricing(
    [{ itemId: "dish1", qty: 1 }, { itemId: "dish2", qty: 1 }],
    menu,
    {
      flashSale: [],
      comboOffers: [{
        id: "combo",
        active: true,
        items: [{ id: "dish1", quantity: 1 }, { id: "dish2", quantity: 1 }],
        finalPrice: 120,
      }],
    },
  );
  assert.equal(result.subtotal, 120);
});

test("rejects unknown, unavailable, and excessive order items", () => {
  assert.throws(() => calculateCustomerOrderPricing([{ itemId: "missing", qty: 1 }], menu), /unavailable/i);
  assert.throws(() => calculateCustomerOrderPricing([{ itemId: "dish1", qty: 41 }], menu), /quantity/i);
  assert.throws(() => calculateCustomerOrderPricing([{ itemId: "dish1", qty: 1 }], [{ ...menu[0], available: false }]), /unavailable/i);
});
