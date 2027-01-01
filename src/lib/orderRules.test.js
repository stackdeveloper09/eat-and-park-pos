import { describe, test, expect } from "vitest";
import {
  isActiveOrder, isOpenDineIn, isOpenParcel, isDue, paidOrders, paidRevenue, buildPaidPatch, isDeliveryOrder, nextKitchenStatus, OPEN_WINDOW_MS,
  getOrderMetrics, isPendingOnlineApproval, canCustomerCancelOrder, getOrderSourceMeta, getTableActiveOrders,
} from "./orderRules.js";

const now = () => Date.now();
const mk = (o) => ({ orderType: "dine_in", status: "new", paid: false, createdAt: now(), finalTotal: 100, ...o });

describe("order rules", () => {
  test("unpaid order active hai", () => {
    expect(isActiveOrder(mk({}))).toBe(true);
  });
  test("served par bhi unpaid hai to active hai", () => {
    expect(isActiveOrder(mk({ status: "served" }))).toBe(true);
  });
  test("paid order active nahi, chahe status ready ho", () => {
    expect(isActiveOrder(mk({ paid: true, status: "ready" }))).toBe(false);
  });
  test("due order active nahi", () => {
    expect(isActiveOrder(mk({ paymentStatus: "due" }))).toBe(false);
  });
  test("partial order due hai aur active nahi", () => {
    const order = mk({ paymentStatus: "partial" });
    expect(isActiveOrder(order)).toBe(false);
    expect(isDue(order)).toBe(true);
  });
  test("cancelled order active nahi", () => {
    expect(isActiveOrder(mk({ status: "cancelled" }))).toBe(false);
  });

  test("chalu dine-in table occupied hai", () => {
    expect(isOpenDineIn(mk({}))).toBe(true);
  });
  test("paid dine-in table occupied nahi", () => {
    expect(isOpenDineIn(mk({ paid: true }))).toBe(false);
  });
  test("18 ghante se purana order table occupied nahi", () => {
    expect(isOpenDineIn(mk({ createdAt: now() - OPEN_WINDOW_MS - 1000 }))).toBe(false);
  });
  test("parcel dine-in nahi ginta, aur dine-in parcel nahi", () => {
    expect(isOpenDineIn(mk({ orderType: "parcel" }))).toBe(false);
    expect(isOpenParcel(mk({ orderType: "dine_in" }))).toBe(false);
    expect(isOpenParcel(mk({ orderType: "parcel" }))).toBe(true);
  });
  test("delivery parcel fulfillment mode se identify hota hai", () => {
    expect(isDeliveryOrder(mk({ orderType: "parcel", fulfillmentMode: "delivery" }))).toBe(true);
  });
  test("legacy delivery parcel address se identify hota hai", () => {
    expect(isDeliveryOrder(mk({ orderType: "parcel", customer: { address: "Ara, Bihar" } }))).toBe(true);
  });
  test("takeaway parcel delivery nahi hota", () => {
    expect(isDeliveryOrder(mk({
      orderType: "parcel",
      fulfillmentMode: "takeaway",
      customer: { address: "TAKEAWAY (At Table)" },
    }))).toBe(false);
  });
  test("ready customer delivery order waits for the rider panel", () => {
    expect(nextKitchenStatus(mk({
      orderType: "parcel",
      fulfillmentMode: "delivery",
      status: "ready",
    }))).toBe(null);
  });
  test("ready takeaway parcel can be served by staff", () => {
    expect(nextKitchenStatus(mk({
      orderType: "parcel",
      fulfillmentMode: "takeaway",
      status: "ready",
    }))).toBe("served");
  });
  test("ready dine-in order can be served by staff", () => {
    expect(nextKitchenStatus(mk({ status: "ready" }))).toBe("served");
  });
  test("kitchen progression remains new to preparing to ready", () => {
    expect(nextKitchenStatus(mk({ status: "new" }))).toBe("preparing");
    expect(nextKitchenStatus(mk({ status: "preparing" }))).toBe("ready");
  });
  test(".filter(isOpenDineIn) index ki wajah se galat nahi hota", () => {
    const list = [mk({}), mk({}), mk({ paid: true })];
    expect(list.filter(isOpenDineIn)).toHaveLength(2);
  });

  test("isDue sirf unpaid due ko pakadta hai", () => {
    expect(isDue(mk({ paymentStatus: "due" }))).toBe(true);
    expect(isDue(mk({ paymentStatus: "due", paid: true }))).toBe(false);
  });

  test("revenue me sirf paid aur non-cancelled", () => {
    const list = [
      mk({ paid: true, finalTotal: 500 }),
      mk({ paid: true, finalTotal: 300, status: "cancelled" }),
      mk({ paid: false, finalTotal: 900 }),
      mk({ paid: true, finalTotal: "200" }),
    ];
    expect(paidOrders(list)).toHaveLength(2);
    expect(paidRevenue(list)).toBe(700);
  });
  test("finalTotal na ho to 0 maana jaye", () => {
    expect(paidRevenue([mk({ paid: true, finalTotal: undefined })])).toBe(0);
  });
  test("shared metrics revenue, active orders aur duration ko consistent rakhta hai", () => {
    const now = 60 * 60 * 1000;
    const list = [
      mk({ id: "active", createdAt: now - 24 * 60 * 1000 }),
      mk({ id: "paid", paid: true, createdAt: now - 60 * 60 * 1000, finalTotal: 250 }),
      mk({ id: "cancelled", paid: true, status: "cancelled", finalTotal: 500 }),
      mk({ id: "due", paymentStatus: "due" }),
    ];

    const metrics = getOrderMetrics(list, now);

    expect(metrics.revenue).toBe(250);
    expect(metrics.paidCount).toBe(1);
    expect(metrics.activeOrders.map((order) => order.id)).toEqual(["active"]);
    expect(metrics.activeCount).toBe(1);
    expect(metrics.durationMinutes(list[0])).toBe(24);
  });
  test("shared duration metric clamps future and missing timestamps", () => {
    const metrics = getOrderMetrics([], 1000);

    expect(metrics.durationMinutes({ createdAt: 2000 })).toBe(0);
    expect(metrics.durationMinutes({})).toBe(0);
  });
  test("buildPaidPatch: sahi fields likhta hai", () => {
    const p = buildPaidPatch(mk({}), "upi", "Ramesh");
    expect(p.paid).toBe(true);
    expect(p.paymentStatus).toBe("paid");
    expect(p.payment).toBe("upi");
    expect(p.paidBy).toBe("Ramesh");
    expect(typeof p.paidAt).toBe("number");
  });
  test("buildPaidPatch: naam na ho to Staff", () => {
    expect(buildPaidPatch(mk({}), "cash").paidBy).toBe("Staff");
  });
  test("buildPaidPatch: parcel paid hote hi served", () => {
    expect(buildPaidPatch(mk({ orderType: "parcel", status: "new" }), "cash").status).toBe("served");
  });
  test("buildPaidPatch: table takeaway is not treated as delivery", () => {
    expect(buildPaidPatch(mk({
      orderType: "parcel",
      fulfillmentMode: "takeaway",
      customer: { address: "TAKEAWAY (At Table)" },
      status: "new",
    }), "cash").status).toBe("served");
  });
  test("buildPaidPatch: delivery status remains with rider", () => {
    expect(buildPaidPatch(mk({
      orderType: "parcel",
      fulfillmentMode: "delivery",
      status: "new",
    }), "cash")).not.toHaveProperty("status");
  });
  test("buildPaidPatch: paid dine-in har kitchen stage se served ho jata hai", () => {
    ["new", "preparing", "ready"].forEach(status => {
      expect(buildPaidPatch(mk({ status }), "cash").status).toBe("served");
    });
  });
  test("buildPaidPatch: cancelled order ka status nahi badalta", () => {
    expect(buildPaidPatch(mk({ status: "cancelled" }), "cash")).not.toHaveProperty("status");
  });
  test("online order approval barrier blocks cancel after admin accepts", () => {
    const pending = mk({ source: "customer_app", approvalStatus: "pending" });
    const approved = mk({ source: "customer_app", approvalStatus: "approved" });
    const legacy = mk({});
    expect(isPendingOnlineApproval(pending)).toBe(true);
    expect(canCustomerCancelOrder(pending)).toBe(true);
    expect(isPendingOnlineApproval(approved)).toBe(false);
    expect(canCustomerCancelOrder(approved)).toBe(false);
    expect(isPendingOnlineApproval(legacy)).toBe(false);
    expect(canCustomerCancelOrder(legacy)).toBe(false);
    expect(isPendingOnlineApproval({ ...pending, status: "cancelled" })).toBe(false);
  });
  test("getOrderSourceMeta identifies table QR vs online link vs legacy customer orders", () => {
    expect(getOrderSourceMeta({ source: "table_qr" })).toMatchObject({ key: "table_qr", label: "Table QR" });
    expect(getOrderSourceMeta({ source: "online_app" })).toMatchObject({ key: "online_app", label: "Online Link" });
    expect(getOrderSourceMeta({ source: "customer_app" })).toMatchObject({ key: "customer_app", label: "Customer App" });
    expect(getOrderSourceMeta({})).toBeNull();
  });
  test("getTableActiveOrders detects already-approved active dine-in orders on a table", () => {
    const orders = [
      mk({ id: "a1", table: 7, approvalStatus: "approved" }),
      mk({ id: "p1", table: 7, approvalStatus: "pending" }),
      mk({ id: "paid1", table: 7, paid: true }),
      mk({ id: "c1", table: 7, status: "cancelled" }),
      mk({ id: "t3", table: 3 }),
      mk({ id: "par1", table: 7, orderType: "parcel" }),
    ];
    expect(getTableActiveOrders(orders, 7).map((o) => o.id)).toEqual(["a1"]);
    expect(getTableActiveOrders(orders, 7, "a1")).toEqual([]);
    expect(getTableActiveOrders(orders, 3).map((o) => o.id)).toEqual(["t3"]);
    expect(getTableActiveOrders(orders, 9)).toEqual([]);
  });
});
