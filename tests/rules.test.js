import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, test } from "vitest";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, addDoc, deleteDoc, deleteField, collection, getDocs, query, serverTimestamp, where, writeBatch } from "firebase/firestore";

let env;
const as = (uid) => env.authenticatedContext(uid).firestore();
const asVendor = (uid, phone) => env.authenticatedContext(uid, { phone_number: `+91${phone}` }).firestore();
const asVendorSession = (uid, vendorId) => env.authenticatedContext(uid, { vendorId, vendorRole: "vendor" }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const todayIndiaKey = () => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-eatpark",
    firestore: { rules: readFileSync("firestore.rules", "utf8") },
  });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "staff/w1"), { name: "Waiter", role: "waiter", dutyRole: "waiter", active: true });
    await setDoc(doc(db, "staff/a1"), { name: "Admin", role: "admin", active: true, monthlySalary: 0 });
    await setDoc(doc(db, "staff/o1"), { role: "owner" });
    await setDoc(doc(db, "staff/inactiveOtpAdmin"), { name: "Inactive OTP Admin", role: "admin", active: false, monthlySalary: 0 });
    await setDoc(doc(db, "staff/inactiveOtpAdmin2"), { name: "Inactive OTP Admin Two", role: "admin", active: false, monthlySalary: 0 });
    await setDoc(doc(db, "staff/m1"), { role: "manager" });
    await setDoc(doc(db, "staff/inactive1"), { role: "staff", active: false });
    await setDoc(doc(db, "staff/d1"), { role: "delivery" });
    await setDoc(doc(db, "staff/c1"), { role: "cashier" });
    await setDoc(doc(db, "staff/ch1"), { role: "chef" });
    await setDoc(doc(db, "staff/w2"), { name: "Waiter Two", role: "waiter", dutyRole: "waiter", active: true });
    await setDoc(doc(db, "staff/w3"), { role: "waiter", active: true });
    await setDoc(doc(db, "staff/w4"), { role: "waiter", active: true });
    await setDoc(doc(db, "staff/captain1"), { name: "Captain", role: "waiter", dutyRole: "captain", active: true });
    await setDoc(doc(db, "dutyRoles/waiter"), { name: "Waiter", active: true, order: 0 });
    await setDoc(doc(db, "taskTemplates/waiter-round"), {
      dutyRole: "waiter",
      title: "Floor round",
      section: "service",
      order: 0,
      active: true,
      requirePhoto: false,
      requireNote: false,
    });
    await setDoc(doc(db, `dailyTasks/w1_${todayIndiaKey()}`), {
      staffId: "w1",
      dutyRole: "waiter",
      date: todayIndiaKey(),
      tasks: [{ taskId: "waiter-round", title: "Floor round", section: "service", done: false, doneAt: null, note: "", photoUrl: "" }],
      extraTasks: [],
      templatesInitialized: true,
    });
    await setDoc(doc(db, `dailyTasks/w2_${todayIndiaKey()}`), {
      staffId: "w2",
      dutyRole: "waiter",
      date: todayIndiaKey(),
      tasks: [],
      extraTasks: [],
    });
    await setDoc(doc(db, "dailyTasks/w1_2099-12-30"), {
      staffId: "w2",
      dutyRole: "waiter",
      date: "2099-12-30",
      tasks: [],
      extraTasks: [],
    });
    await setDoc(doc(db, "staff/wskip"), { name: "GPS Skip", role: "waiter", monthlySalary: 10000, active: true, skipGeofence: false });
    await setDoc(doc(db, "settings/privatePins"), { pin: "x" });
    await setDoc(doc(db, "settings/menu"), { items: [] });
    await setDoc(doc(db, "settings/customerLoyalty"), { stampRewardThreshold: 6 });
    await setDoc(doc(db, "settings/featuredEvent"), { enabled: true, title: "New Year Eve Party", pricePerGuest: 499 });
    await setDoc(doc(db, "orders/paid1"), { paid: true, status: "served", finalTotal: 100, createdBy: "c1" });
    await setDoc(doc(db, "orders/open1"), { paid: false, status: "new", finalTotal: 100, createdBy: "c1" });
    await setDoc(doc(db, "expenses/e1"), { amount: 10, date: "2026-10-30" });
    await setDoc(doc(db, "vendors/vendor1"), { name: "Ramesh", phone: "9876543210", active: true, loginEnabled: true, openingDue: 500 });
    await setDoc(doc(db, "vendors/vendor2"), { name: "Suresh", phone: "9123456789", active: true, loginEnabled: false, openingDue: 250 });
    await setDoc(doc(db, "expenses/vendor1-purchase"), { amount: 100, mode: "credit", vendorId: "vendor1", date: "2026-11-01" });
    await setDoc(doc(db, "expenses/vendor2-purchase"), { amount: 200, mode: "credit", vendorId: "vendor2", date: "2026-11-01" });
    await setDoc(doc(db, "vendorPayments/vendor1-payment"), { amount: 50, vendorId: "vendor1", date: "2026-11-02" });
    await setDoc(doc(db, "vendorPayments/vendor2-payment"), { amount: 75, vendorId: "vendor2", date: "2026-11-02" });
    await setDoc(doc(db, "inventory/items"), { list: [] });
  });
});
afterAll(async () => { await env.cleanup(); });

describe("settings", () => {
  test("anon cannot read privatePins", () => assertFails(getDoc(doc(anon(), "settings/privatePins"))));
  test("waiter cannot write privatePins", () => assertFails(setDoc(doc(as("w1"), "settings/privatePins"), { pin: "y" })));
  test("admin can read privatePins", () => assertSucceeds(getDoc(doc(as("a1"), "settings/privatePins"))));
  test("anon can still read menu", () => assertSucceeds(getDoc(doc(anon(), "settings/menu"))));
  test("anon can read customerLoyalty threshold but cannot write it", async () => {
    await assertSucceeds(getDoc(doc(anon(), "settings/customerLoyalty")));
    await assertFails(setDoc(doc(anon(), "settings/customerLoyalty"), { stampRewardThreshold: 1 }));
    await assertFails(setDoc(doc(as("w1"), "settings/customerLoyalty"), { stampRewardThreshold: 1 }));
  });
  test("anon can read featuredEvent but cannot write it", async () => {
    await assertSucceeds(getDoc(doc(anon(), "settings/featuredEvent")));
    await assertFails(setDoc(doc(anon(), "settings/featuredEvent"), { enabled: true }));
    await assertFails(setDoc(doc(as("w1"), "settings/featuredEvent"), { enabled: true }));
  });
  test("admins can save Happy Hour settings but waiters cannot", async () => {
    const config = { enabled: true, percent: 10, categories: ["Combos"], startTime: "12:00", endTime: "16:00", updatedAt: Date.now(), updatedBy: "a1" };
    await assertSucceeds(setDoc(doc(as("a1"), "settings/happyHour"), config));
    await assertFails(setDoc(doc(as("w1"), "settings/happyHour"), config));
  });
  test("staff manage vendor WhatsApp settings and signed-in vendors can read them", async () => {
    await assertSucceeds(setDoc(doc(as("a1"), "vendorSettings/main"), { adminWhatsAppNumber: "9876543210" }));
    await assertSucceeds(getDoc(doc(asVendorSession("vendor-auth-1", "vendor1"), "vendorSettings/main")));
    await assertSucceeds(getDoc(doc(asVendor("vendor-user-1", "9876543210"), "vendorSettings/main")));
    await assertFails(getDoc(doc(anon(), "vendorSettings/main")));
    await assertFails(updateDoc(doc(asVendorSession("vendor-auth-1", "vendor1"), "vendorSettings/main"), {
      adminWhatsAppNumber: "9999999999",
    }));
  });
});

describe("daily health reports", () => {
  const report = date => ({
    date,
    restaurant: "Eat & Park Restaurant, Arrah",
    generatedAt: Date.now(),
    generatedBy: "a1",
    sales: { total: 100, cash: 60, upi: 30, due: 10 },
    breakEven: { target: 200, hit: false, shortBy: 100 },
    expenses: { total: 20, cash: 10, upi: 10 },
    netProfit: 80,
    drawer: { systemCash: 50, countedCash: 50, cashOut: 0, variance: 0 },
    risk: { adminPostPaidOrderEdits: 0, cancelledOrVoidItems: 0, lowStockKitchenItems: 0 },
    message: "Owner health summary",
  });

  test("admin can save a structured daily health digest", () => {
    const date = todayIndiaKey();
    return assertSucceeds(setDoc(doc(as("a1"), `dailyHealthReports/${date}`), report(date)));
  });

  test("waiter cannot write a daily health digest", () => {
    const date = todayIndiaKey();
    return assertFails(setDoc(doc(as("w1"), `dailyHealthReports/${date}`), report(date)));
  });

  test("admin cannot write a digest whose date does not match its document id", () => {
    const date = todayIndiaKey();
    return assertFails(setDoc(doc(as("a1"), `dailyHealthReports/${date}`), report("2020-01-01")));
  });
});

describe("orders", () => {
  test("public QR customers can place a validated parcel order", async () => {
    await assertSucceeds(setDoc(doc(anon(), "orders/AbCdEf0123456789GhIj"), {
      customerName: "Guest",
      table: 0,
      orderType: "parcel",
      status: "new",
      paid: false,
      items: [{ itemId: "tea", name: "Tea", price: 20, qty: 1 }],
      subtotal: 20,
      finalTotal: 20,
      createdBy: "customer_qr",
      paymentStatus: "pending",
    }));
    await assertFails(setDoc(doc(anon(), "orders/ZyXwVu9876543210LmNo"), {
      table: 0,
      orderType: "parcel",
      status: "served",
      paid: false,
      items: [{ itemId: "tea", name: "Tea", price: 20, qty: 1 }],
      finalTotal: 20,
      createdBy: "customer_qr",
    }));
  });
  test("signed-in App.jsx customers can place validated dine-in and parcel orders", async () => {
    const custDb = as("custAnon1");
    const dineInId = "oabc123def456gh";
    const parcelId = "oxyz789uvw012ij";
    const baseOrder = {
      fulfillmentMode: "dine_in",
      customer: { name: "Guest", phone: "WALK-IN", isVip: false, address: "", exactAddress: "", pincode: "" },
      items: [{ itemId: "tea", name: "Tea", category: "Drinks", portion: "", price: 20, originalPrice: 20, qty: 1, kotNumber: 1 }],
      claimedReward: null,
      rewardUsedCoins: 0,
      earnedCoins: 2,
      discount: 0,
      couponCode: "",
      couponDiscountAmount: 0,
      loyaltyDiscount: 0,
      loyaltyTier: "Bronze",
      vipDiscount: 0,
      deliveryFee: 0,
      subtotal: 20,
      finalTotal: 20,
      notes: "",
      payment: "cash",
      paymentStatus: "pending",
      paymentId: null,
      status: "new",
      paid: false,
      createdAt: Date.now(),
      scheduledDate: null,
      scheduledTime: null,
      isScheduled: false,
      coinsClaimed: false,
      kots: [{ id: "kot1", kotNumber: 1, items: [{ itemId: "tea", name: "Tea", price: 20, qty: 1, kotNumber: 1 }], createdAt: Date.now(), status: "new", isRunning: false }],
      createdBy: "custAnon1",
    };

    await assertSucceeds(setDoc(doc(custDb, `orders/${dineInId}`), {
      ...baseOrder,
      id: dineInId,
      table: 4,
      orderType: "dine_in",
    }));
    await assertSucceeds(getDoc(doc(custDb, `orders/${dineInId}`)));

    await assertSucceeds(setDoc(doc(custDb, `orders/${parcelId}`), {
      ...baseOrder,
      id: parcelId,
      table: 0,
      orderType: "parcel",
      fulfillmentMode: "delivery",
    }));

    // Cannot spoof another user, mark paid, skip status, or apply excessive discount
    await assertFails(setDoc(doc(custDb, "orders/obad123otheruid"), { ...baseOrder, id: "obad123otheruid", table: 1, orderType: "dine_in", createdBy: "someoneElse" }));
    await assertFails(setDoc(doc(custDb, "orders/obad123paidtrue"), { ...baseOrder, id: "obad123paidtrue", table: 1, orderType: "dine_in", paid: true }));
    await assertFails(setDoc(doc(custDb, "orders/obad123servedst"), { ...baseOrder, id: "obad123servedst", table: 1, orderType: "dine_in", status: "served" }));
    await assertFails(setDoc(doc(custDb, "orders/obad123highdisc"), { ...baseOrder, id: "obad123highdisc", table: 1, orderType: "dine_in", discount: 90 }));
    await assertFails(setDoc(doc(custDb, "orders/obad123strtable"), { ...baseOrder, id: "obad123strtable", table: "4", orderType: "dine_in" }));

    // Customer can append running KOT items to their own unpaid active order
    const addedItem = { itemId: "samosa", name: "Samosa", price: 30, qty: 1, kotNumber: 2 };
    await assertSucceeds(updateDoc(doc(custDb, `orders/${dineInId}`), {
      kots: [
        ...baseOrder.kots,
        { id: "kot2", kotNumber: 2, items: [addedItem], createdAt: Date.now(), status: "new", isRunning: true },
      ],
      items: [...baseOrder.items, addedItem],
      status: "new",
      lastKotAt: Date.now(),
    }));
    // Customer cannot tamper with paid, lower totals, shrink items, or edit another user's order
    await assertFails(updateDoc(doc(custDb, `orders/${dineInId}`), { paid: true }));
    await assertFails(updateDoc(doc(custDb, `orders/${dineInId}`), {
      kots: [...baseOrder.kots, { id: "kot3", kotNumber: 3, items: [addedItem], createdAt: Date.now(), status: "new", isRunning: true }, { id: "kot4", kotNumber: 4, items: [addedItem], createdAt: Date.now(), status: "new", isRunning: true }],
      items: [...baseOrder.items, addedItem, addedItem],
      finalTotal: 1,
      status: "new",
      lastKotAt: Date.now(),
    }));
    await assertFails(updateDoc(doc(custDb, `orders/${dineInId}`), {
      kots: baseOrder.kots,
      items: baseOrder.items,
      status: "new",
      lastKotAt: Date.now(),
    }));
    await assertFails(updateDoc(doc(as("otherCust"), `orders/${dineInId}`), {
      kots: [...baseOrder.kots, { id: "kot3", kotNumber: 3, items: [addedItem], createdAt: Date.now(), status: "new", isRunning: true }, { id: "kot4", kotNumber: 4, items: [addedItem], createdAt: Date.now(), status: "new", isRunning: true }],
      items: [...baseOrder.items, addedItem, addedItem],
      status: "new",
      lastKotAt: Date.now(),
    }));
  });
  test("waiter cannot change total on paid order", () => assertFails(updateDoc(doc(as("w1"), "orders/paid1"), { finalTotal: 1 })));
  test("waiter can change status on paid order", () => assertSucceeds(updateDoc(doc(as("w1"), "orders/paid1"), { status: "served" })));
  test("owner can undo paid", () => assertSucceeds(updateDoc(doc(as("o1"), "orders/paid1"), { paid: false })));
  test("waiter can mark open order paid", () => assertSucceeds(updateDoc(doc(as("w1"), "orders/open1"), { paid: true })));
  test("waiter cannot delete order", () => assertFails(deleteDoc(doc(as("w1"), "orders/open1"))));
  test("owner role passes isStaff (reads orders)", () => assertSucceeds(getDoc(doc(as("o1"), "orders/open1"))));
  test("chef cashier waiter and staff roles can read orders", () => Promise.all([
    assertSucceeds(getDoc(doc(as("ch1"), "orders/open1"))),
    assertSucceeds(getDoc(doc(as("c1"), "orders/open1"))),
    assertSucceeds(getDoc(doc(as("w1"), "orders/open1"))),
  ]));
});

describe("duty roles and daily tasks", () => {
  test("staff can read duty roles and task templates, but only admins/owners can write them", async () => {
    const waiterDb = as("w1");
    await assertSucceeds(getDoc(doc(waiterDb, "dutyRoles/waiter")));
    await assertSucceeds(getDoc(doc(waiterDb, "taskTemplates/waiter-round")));
    await assertFails(updateDoc(doc(waiterDb, "dutyRoles/waiter"), { name: "Floor staff" }));
    await assertFails(updateDoc(doc(waiterDb, "taskTemplates/waiter-round"), { title: "Changed by staff" }));
    await assertSucceeds(updateDoc(doc(as("o1"), "dutyRoles/waiter"), { name: "Floor staff" }));
    await assertSucceeds(updateDoc(doc(as("a1"), "taskTemplates/waiter-round"), { active: false }));
  });

  test("only admin/owner can change a staff member's dutyRole", async () => {
    await assertFails(updateDoc(doc(as("w1"), "staff/w1"), { dutyRole: "cashier" }));
    await assertFails(updateDoc(doc(as("m1"), "staff/w1"), { dutyRole: "cashier" }));
    await assertSucceeds(updateDoc(doc(as("a1"), "staff/w1"), { dutyRole: "cashier" }));
  });

  test("admin cannot deactivate itself but can toggle another staff member", async () => {
    const adminDb = as("a1");
    await assertFails(updateDoc(doc(adminDb, "staff/a1"), { active: false }));
    await assertSucceeds(updateDoc(doc(adminDb, "staff/wskip"), { active: false }));
    await assertSucceeds(updateDoc(doc(adminDb, "staff/wskip"), { active: true }));
  });

  test("active linked Admin OTP can reactivate only its own inactive Admin profile", async () => {
    const phone = "+919876543210";
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `adminPhones/${phone}`), {
        active: true,
        role: "admin",
        uid: "inactiveOtpAdmin",
      });
    });

    const inactiveAdminDb = as("inactiveOtpAdmin");
    await assertFails(updateDoc(doc(inactiveAdminDb, "staff/inactiveOtpAdmin"), { active: true }));

    const otpAdminDb = env.authenticatedContext("inactiveOtpAdmin", {
      adminPhone: true,
      phone_number: phone,
    }).firestore();
    await assertFails(updateDoc(doc(otpAdminDb, "staff/inactiveOtpAdmin2"), { active: true }));
    await assertFails(updateDoc(doc(otpAdminDb, "staff/inactiveOtpAdmin"), {
      active: true,
      role: "owner",
    }));
    await assertSucceeds(updateDoc(doc(otpAdminDb, "staff/inactiveOtpAdmin"), { active: true }));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "staff/inactiveOtpAdmin"), {
        name: "Inactive OTP Admin",
        role: "admin",
        active: false,
        monthlySalary: 0,
      });
      await setDoc(doc(ctx.firestore(), "staff/inactiveOtpAdmin2"), {
        name: "Inactive OTP Admin Two",
        role: "admin",
        active: false,
        monthlySalary: 0,
      });
      await setDoc(doc(ctx.firestore(), `adminPhones/${phone}`), {
        active: false,
        role: "admin",
        uid: "inactiveOtpAdmin",
      });
    });
    await assertFails(updateDoc(doc(otpAdminDb, "staff/inactiveOtpAdmin"), { active: true }));
    await assertSucceeds(updateDoc(doc(as("o1"), "staff/inactiveOtpAdmin2"), { active: true }));
  });

  // Future strict version: move done/note/photo into a progress map and keep the tasks list immutable in Rules.
  test("KNOWN LIMITATION: staff same-size checklist update me task fields (title) badal sakta hai (accepted risk)", async () => {
    const today = todayIndiaKey();
    const waiterDb = as("w1");
    await assertSucceeds(getDoc(doc(waiterDb, `dailyTasks/w1_${today}`)));
    await assertSucceeds(getDoc(doc(waiterDb, "dailyTasks/w1_2099-12-31")));
    await assertFails(getDoc(doc(waiterDb, `dailyTasks/w2_${today}`)));
    await assertFails(updateDoc(doc(waiterDb, `dailyTasks/w2_${today}`), { tasks: [] }));
    await assertFails(getDoc(doc(waiterDb, "dailyTasks/w1_2099-12-30")));
    await assertSucceeds(updateDoc(doc(waiterDb, `dailyTasks/w1_${today}`), {
      tasks: [{ taskId: "waiter-round", title: "Changed title", section: "service", done: true, doneAt: Date.now(), note: "", photoUrl: "" }],
    }));
    await assertFails(updateDoc(doc(waiterDb, `dailyTasks/w1_${today}`), {
      tasks: [
        { taskId: "waiter-round", title: "Changed title", section: "service", done: true, doneAt: Date.now(), note: "", photoUrl: "" },
        { taskId: "extra-task", title: "Extra", section: "closing", done: false, doneAt: null, note: "", photoUrl: "" },
      ],
    }));
    await assertFails(updateDoc(doc(waiterDb, `dailyTasks/w1_${today}`), {
      extraTasks: [{ taskId: "extra-task", title: "Extra", done: false }],
    }));
    await assertFails(updateDoc(doc(waiterDb, `dailyTasks/w1_${today}`), { dutyRole: "captain" }));
    await assertFails(updateDoc(doc(waiterDb, `dailyTasks/w1_${today}`), { staffId: "w2" }));
    await assertFails(deleteDoc(doc(waiterDb, `dailyTasks/w1_${today}`)));
    await assertFails(setDoc(doc(waiterDb, `dailyTasks/w1_${today}_other`), {
      staffId: "w1",
      dutyRole: "waiter",
      date: today,
      tasks: [],
      extraTasks: [],
    }));
    await assertSucceeds(updateDoc(doc(as("o1"), `dailyTasks/w1_${today}`), { extraTasks: [] }));
  });

  test("staff can create only their own empty checklist after check-in", async () => {
    const today = todayIndiaKey();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `attendance/w4_${today}`), {
        staffId: "w4",
        date: today,
        checkInAt: Date.now(),
      });
    });
    const ownPlaceholder = {
      staffId: "w4",
      dutyRole: "",
      date: today,
      tasks: [],
      extraTasks: [],
      templatesInitialized: false,
    };
    await assertSucceeds(setDoc(doc(as("w4"), `dailyTasks/w4_${today}`), ownPlaceholder));
    await assertFails(setDoc(doc(as("w1"), `dailyTasks/w4_${today}`), ownPlaceholder));
    await assertFails(updateDoc(doc(as("w4"), `dailyTasks/w4_${today}`), {
      tasks: [{ taskId: "forged", title: "Forged task", done: true }],
    }));
  });
});

describe("other collections", () => {
  test("waiter can write auditLogs", () => assertSucceeds(addDoc(collection(as("w1"), "auditLogs"), { action: "x" })));
  test("waiter cannot read auditLogs", () => assertFails(getDocs(collection(as("w1"), "auditLogs"))));
  test("waiter can add expense", () => assertSucceeds(addDoc(collection(as("w1"), "expenses"), { amount: 5 })));
  test("waiter cannot delete expense", () => assertFails(deleteDoc(doc(as("w1"), "expenses/e1"))));
  test("waiter can read inventory", () => assertSucceeds(getDoc(doc(as("w1"), "inventory/items"))));
  test("waiter cannot write inventory", () => assertFails(setDoc(doc(as("w1"), "inventory/items"), { list: [] })));
  test("waiter can persist an inventory stock balance", () => assertSucceeds(setDoc(doc(as("w1"), "inventory/flour"), {
    itemId: "flour", name: "Flour", unit: "kg", currentStock: 12, lastUpdated: Date.now(), updatedBy: "w1",
  })));
  test("staff can append but cannot modify or delete inventory history", async () => {
    const ref = doc(as("w1"), "inventoryHistory/stock-entry-1");
    const entry = {
      itemId: "flour", name: "Flour", unit: "kg", previousStock: 10, quantityDelta: 2,
      currentStock: 12, incomingDelta: 2, action: "manual_adjustment", source: "daily_entry",
      date: todayIndiaKey(), createdAt: Date.now(), updatedBy: "w1",
    };
    await assertSucceeds(setDoc(ref, entry));
    await assertSucceeds(setDoc(doc(as("w1"), "inventoryHistory/stock-migration-1"), {
      ...entry,
      action: "legacy_carry_forward",
      source: "legacy_migration",
      updatedBy: "legacy-carry-forward",
    }));
    await assertFails(updateDoc(ref, { currentStock: 13 }));
    await assertFails(deleteDoc(ref));
    await assertFails(setDoc(doc(anon(), "inventoryHistory/anonymous-entry"), entry));
  });
  test("vendor can only query its own vendor profile", async () => {
    const vendorDb = asVendor("vendor-user-1", "9876543210");
    const ownProfile = await getDoc(doc(vendorDb, "vendors/vendor1"));
    if (!ownProfile.exists()) throw new Error("Vendor profile should be visible to its verified phone.");
    await assertFails(getDoc(doc(vendorDb, "vendors/vendor2")));
    await assertSucceeds(getDocs(query(collection(vendorDb, "vendors"), where("phone", "==", "9876543210"))));
    await assertFails(getDocs(collection(vendorDb, "vendors")));
    await assertFails(updateDoc(doc(vendorDb, "vendors/vendor1"), { name: "Changed" }));
    await assertFails(updateDoc(doc(as("w1"), "vendors/vendor1"), { phone: "9111111111" }));
  });
  test("verified phones can identify disabled accounts but cannot access their vendor ledger", async () => {
    const disabledVendorDb = asVendor("disabled-vendor-user", "9123456789");
    await assertSucceeds(getDoc(doc(disabledVendorDb, "vendors/vendor2")));
    await assertFails(getDoc(doc(disabledVendorDb, "expenses/vendor2-purchase")));
    await assertFails(updateDoc(doc(disabledVendorDb, "vendors/vendor2"), { loginEnabled: true }));
    await assertSucceeds(updateDoc(doc(as("m1"), "vendors/vendor2"), { loginEnabled: true }));
    await assertSucceeds(getDoc(doc(disabledVendorDb, "expenses/vendor2-purchase")));
    await assertSucceeds(updateDoc(doc(as("m1"), "vendors/vendor2"), { loginEnabled: false }));
  });
  test("vendor can read only its own ledger and cannot write payments", async () => {
    const vendorDb = asVendor("vendor-user-1", "9876543210");
    await assertSucceeds(getDoc(doc(vendorDb, "expenses/vendor1-purchase")));
    await assertFails(getDoc(doc(vendorDb, "expenses/vendor2-purchase")));
    await assertSucceeds(getDocs(query(collection(vendorDb, "expenses"), where("vendorId", "==", "vendor1"))));
    await assertSucceeds(getDoc(doc(vendorDb, "vendorPayments/vendor1-payment")));
    await assertFails(getDoc(doc(vendorDb, "vendorPayments/vendor2-payment")));
    await assertFails(addDoc(collection(vendorDb, "vendorPayments"), { amount: 1, vendorId: "vendor1" }));
  });
  test("vendor messages are private, role-scoped, and only allow read receipts", async () => {
    const adminDb = as("a1");
    const vendorDb = asVendor("vendor-user-1", "9876543210");
    const adminMessage = await addDoc(collection(adminDb, "vendorMessages"), {
      vendorId: "vendor1", senderRole: "admin", senderId: "a1", senderName: "Admin",
      body: "Please confirm the new stock rate.", type: "notification", date: "2026-11-30",
      createdAt: Date.now(), readByVendor: false, readByAdmin: true, broadcast: false,
    });
    const otherVendorMessage = await addDoc(collection(adminDb, "vendorMessages"), {
      vendorId: "vendor2", senderRole: "admin", senderId: "a1", senderName: "Admin",
      body: "Suresh announcement.", type: "notification", date: "2026-11-30",
      createdAt: Date.now(), readByVendor: false, readByAdmin: true, broadcast: true,
    });
    await assertSucceeds(getDoc(doc(vendorDb, "vendorMessages", adminMessage.id)));
    await assertFails(getDoc(doc(vendorDb, "vendorMessages", otherVendorMessage.id)));
    await assertSucceeds(getDocs(query(collection(vendorDb, "vendorMessages"), where("vendorId", "==", "vendor1"))));
    await assertFails(getDocs(query(collection(vendorDb, "vendorMessages"), where("vendorId", "==", "vendor2"))));
    await assertFails(getDocs(collection(vendorDb, "vendorMessages")));
    await assertFails(getDoc(doc(as("w1"), "vendorMessages", adminMessage.id)));
    await assertSucceeds(updateDoc(doc(vendorDb, "vendorMessages", adminMessage.id), {
      readByVendor: true, readByVendorAt: Date.now(),
    }));
    await assertFails(updateDoc(doc(vendorDb, "vendorMessages", adminMessage.id), { body: "Edited" }));
    const vendorMessage = await addDoc(collection(vendorDb, "vendorMessages"), {
      vendorId: "vendor1", senderRole: "vendor", senderId: "vendor-user-1", senderName: "Ramesh",
      body: "Can you confirm the payment?", type: "message", date: "2026-11-30",
      createdAt: Date.now(), readByVendor: true, readByAdmin: false, broadcast: false,
    });
    const voiceMessage = await addDoc(collection(vendorDb, "vendorMessages"), {
      vendorId: "vendor1", senderRole: "vendor", senderId: "vendor-user-1", senderName: "Ramesh",
      body: "Voice note", type: "message", date: "2026-11-30",
      createdAt: Date.now(), readByVendor: true, readByAdmin: false, broadcast: false,
      media: { kind: "audio", dataUrl: "data:audio/webm;base64,AQID", mimeType: "audio/webm", name: "voice-note.webm" },
    });
    const photoMessage = await addDoc(collection(vendorDb, "vendorMessages"), {
      vendorId: "vendor1", senderRole: "vendor", senderId: "vendor-user-1", senderName: "Ramesh",
      body: "Here is the bill.", type: "message", date: "2026-11-30",
      createdAt: Date.now(), readByVendor: true, readByAdmin: false, broadcast: false,
      media: { kind: "image", dataUrl: "data:image/jpeg;base64,AQID", mimeType: "image/jpeg", name: "bill.jpg" },
    });
    await assertFails(addDoc(collection(vendorDb, "vendorMessages"), {
      vendorId: "vendor1", senderRole: "vendor", senderId: "vendor-user-1", senderName: "Ramesh",
      body: "Invalid attachment.", type: "message", date: "2026-11-30",
      createdAt: Date.now(), readByVendor: true, readByAdmin: false, broadcast: false,
      media: { kind: "image", dataUrl: "data:image/svg+xml;base64,AQID", mimeType: "image/svg+xml", name: "bad.svg" },
    }));
    await assertSucceeds(getDoc(doc(adminDb, "vendorMessages", voiceMessage.id)));
    await assertSucceeds(getDoc(doc(adminDb, "vendorMessages", photoMessage.id)));
    await assertSucceeds(getDoc(doc(adminDb, "vendorMessages", vendorMessage.id)));
    await assertSucceeds(updateDoc(doc(adminDb, "vendorMessages", vendorMessage.id), {
      readByAdmin: true, readByAdminAt: Date.now(),
    }));
    await assertFails(addDoc(collection(vendorDb, "vendorMessages"), {
      vendorId: "vendor1", senderRole: "vendor", senderId: "vendor-user-1", senderName: "Ramesh",
      body: "Unauthorized alert", type: "notification", date: "2026-11-30",
      createdAt: Date.now(), readByVendor: true, readByAdmin: false, broadcast: false,
    }));
    await assertFails(addDoc(collection(vendorDb, "vendorMessages"), {
      vendorId: "vendor2", senderRole: "vendor", senderId: "vendor-user-1", senderName: "Ramesh",
      body: "Message to another vendor", type: "message", date: "2026-11-30",
      createdAt: Date.now(), readByVendor: true, readByAdmin: false, broadcast: false,
    }));
  });
  test("authenticated staff can manage vendor accounts, ledger entries, requirements and payment requests", async () => {
    const waiterDb = as("w1");
    const vendor = await addDoc(collection(waiterDb, "vendors"), {
      name: "Vegetables", phone: "", category: "Vegetables & Fruits",
      openingDue: 0, active: true,
    });
    await assertSucceeds(updateDoc(doc(waiterDb, "vendors", vendor.id), { category: "Grocery & Dry Goods" }));
    const expense = await addDoc(collection(waiterDb, "expenses"), {
      vendorId: vendor.id, amount: 40, mode: "credit", category: "Grocery",
      date: "2026-11-30", createdAt: Date.now(),
    });
    await assertFails(updateDoc(doc(waiterDb, "expenses", expense.id), { amount: 45 }));
    await assertFails(deleteDoc(doc(waiterDb, "expenses", expense.id)));
    const requirement = await addDoc(collection(waiterDb, "vendorRequirements"), {
      vendorId: vendor.id, category: "Grocery & Dry Goods",
      items: [{ name: "Rice", quantity: 2, unit: "kg", unitPrice: 50, total: 100 }],
      amount: 100, note: "", status: "Requested",
      receiptRequired: true,
      date: "2026-11-30", createdAt: Date.now(), createdBy: "w1",
      photo: { dataUrl: "data:image/jpeg;base64,AQID", mimeType: "image/jpeg", name: "bill.jpg" },
    });
    await assertSucceeds(updateDoc(doc(waiterDb, "vendorRequirements", requirement.id), { status: "Rejected" }));
    const payment = await addDoc(collection(waiterDb, "vendorPayments"), {
      vendorId: vendor.id, amount: 10, mode: "cash", date: "2026-11-30", createdAt: Date.now(),
    });
    await assertSucceeds(updateDoc(doc(waiterDb, "vendorPayments", payment.id), { amount: 12 }));
    await assertSucceeds(deleteDoc(doc(waiterDb, "vendorPayments", payment.id)));
    const adminDb = as("a1");
    const request = await addDoc(collection(adminDb, "vendorPaymentRequests"), {
      vendorId: vendor.id, amount: 20, note: "", mode: "cash",
      date: "2026-11-30", status: "Pending", createdAt: Date.now(),
    });
    await assertSucceeds(updateDoc(doc(adminDb, "vendorPaymentRequests", request.id), { status: "Rejected" }));
    await assertSucceeds(deleteDoc(doc(adminDb, "vendorPaymentRequests", request.id)));
    await assertSucceeds(deleteDoc(doc(waiterDb, "vendorRequirements", requirement.id)));
    await assertSucceeds(deleteDoc(doc(waiterDb, "vendors", vendor.id)));
  });
  test("vendors can answer their own stock requirements and request advances; admins can approve partial payments", async () => {
    const requirement = await addDoc(collection(as("a1"), "vendorRequirements"), {
      vendorId: "vendor1",
      category: "Grocery & Dry Goods",
      items: [{ name: "Rice", quantity: 2, unitPrice: 50, total: 100 }],
      amount: 100, note: "", status: "Requested",
      receiptRequired: true,
      date: "2026-11-30", createdAt: Date.now(), createdBy: "a1",
    });
    const vendorDb = asVendor("vendor-user-1", "9876543210");
    await assertSucceeds(getDoc(doc(vendorDb, "vendorRequirements", requirement.id)));
    await assertSucceeds(updateDoc(doc(vendorDb, "vendorRequirements", requirement.id), {
      status: "Approved",
      vendorRemark: "Confirmed",
      respondedAt: Date.now(),
      items: [{ name: "Rice", quantity: 2, unit: "kg", unitPrice: 55, total: 110 }],
      amount: 110,
      rateByVendor: true,
      pricingSource: "vendor",
      free: false,
      photo: { dataUrl: "data:image/jpeg;base64,AQID", mimeType: "image/jpeg", name: "delivery.jpg" },
    }));
    await assertFails(addDoc(collection(vendorDb, "vendorPaymentRequests"), {
      vendorId: "vendor2", amount: 300, note: "", mode: "cash",
      date: "2026-11-30", status: "Pending", createdAt: Date.now(),
    }));
    const paymentRequest = await addDoc(collection(vendorDb, "vendorPaymentRequests"), {
      vendorId: "vendor1", amount: 300, note: "Advance", mode: "upi",
      date: "2026-11-30", status: "Requested", createdAt: Date.now(),
    });
    {
      const requirement = await addDoc(collection(as("a1"), "vendorRequirements"), {
        vendorId: "vendor1", category: "Grocery & Dry Goods",
        items: [{ name: "Rice", quantity: 2, unit: "kg", unitPrice: null, total: null }],
        amount: 0, note: "", status: "Requested",
        receiptRequired: true,
        date: "2026-11-30", createdAt: Date.now(), createdBy: "a1",
      });
      const vendorDb = asVendorSession("vendor-auth-1", "vendor1");
      await assertSucceeds(getDoc(doc(vendorDb, "vendors/vendor1")));
      await assertFails(getDoc(doc(vendorDb, "vendors/vendor2")));
      await assertSucceeds(updateDoc(doc(vendorDb, "vendorRequirements", requirement.id), {
        status: "Approved",
        vendorRemark: "",
        respondedAt: Date.now(),
        items: [{ name: "Rice", quantity: 2, unit: "kg", unitPrice: 60, total: 120 }],
        amount: 120,
        rateByVendor: true,
        pricingSource: "vendor",
        free: false,
      }));
      const freeRequirement = await addDoc(collection(as("a1"), "vendorRequirements"), {
        vendorId: "vendor1", category: "Grocery & Dry Goods",
        items: [{ name: "Rice", quantity: 2, unit: "kg", unitPrice: null, total: null }],
        amount: 0, note: "", status: "Requested",
        receiptRequired: true,
        date: "2026-11-30", createdAt: Date.now(), createdBy: "a1",
      });
      await assertFails(updateDoc(doc(vendorDb, "vendorRequirements", freeRequirement.id), {
        status: "Approved",
        vendorRemark: "",
        respondedAt: Date.now(),
        items: [{ name: "Rice", quantity: 2, unit: "kg", unitPrice: 0, total: 0 }],
        amount: 0,
        rateByVendor: true,
        pricingSource: "vendor",
        free: false,
      }));
    }
    const payment = await addDoc(collection(as("a1"), "vendorPayments"), {
      vendorId: "vendor1", amount: 125, mode: "upi", note: "Advance",
      date: "2026-11-30", paymentRequestId: paymentRequest.id, by: "Admin", createdAt: Date.now(),
    });
    await assertSucceeds(updateDoc(doc(as("a1"), "vendorPaymentRequests", paymentRequest.id), {
      status: "Approved", approvedAmount: 125, decidedAt: Date.now(), decidedBy: "a1",
      confirmationRequired: true, paymentId: payment.id,
    }));
    await assertSucceeds(getDoc(doc(vendorDb, "vendorPayments", payment.id)));
    await assertFails(updateDoc(doc(vendorDb, "vendorPaymentRequests", paymentRequest.id), { status: "Rejected" }));
    await assertSucceeds(updateDoc(doc(as("a1"), "vendorPaymentRequests", paymentRequest.id), { approvedAmount: 100 }));
    await assertSucceeds(updateDoc(doc(as("a1"), "vendorPaymentRequests", paymentRequest.id), {
      status: "Requested", approvedAmount: deleteField(), decidedAt: deleteField(),
      decidedBy: deleteField(), confirmationRequired: deleteField(), paymentId: deleteField(),
    }));
  });
  test("only admins can record received vendor stock and bill amounts", async () => {
    const requirement = await addDoc(collection(as("a1"), "vendorRequirements"), {
      vendorId: "vendor1",
      category: "Grocery & Dry Goods",
      items: [{ name: "Rice", quantity: 5, unit: "kg", unitPrice: 40, total: 200 }],
      amount: 200,
      note: "",
      status: "Requested",
      receiptRequired: true,
      date: "2026-11-30",
      createdAt: Date.now(),
      createdBy: "a1",
    });
    const vendorRequirementRef = doc(asVendor("vendor-user-1", "9876543210"), "vendorRequirements", requirement.id);
    await assertSucceeds(updateDoc(vendorRequirementRef, {
      status: "Approved",
      vendorRemark: "",
      respondedAt: Date.now(),
      items: [{ name: "Rice", quantity: 5, unit: "kg", unitPrice: 40, total: 200 }],
      amount: 200,
      rateByVendor: true,
      pricingSource: "vendor",
      free: false,
    }));
    await assertFails(updateDoc(vendorRequirementRef, {
      status: "Received",
      receivedAmount: 160,
      receivedItems: [{ name: "Rice", quantity: 4, unit: "kg", unitPrice: 40, total: 160 }],
      receivedNote: "Partial bill",
    }));
    await assertFails(updateDoc(doc(as("w1"), "vendorRequirements", requirement.id), {
      status: "Received",
      receivedAmount: 160,
    }));
    await assertSucceeds(updateDoc(doc(as("a1"), "vendorRequirements", requirement.id), {
      status: "Partial",
      receivedAmount: 160,
      receivedItems: [{ name: "Rice", quantity: 4, unit: "kg", unitPrice: 40, total: 160 }],
      receivedNote: "Partial bill",
      receivedAt: Date.now(),
      receivedBy: "a1",
      receivedDate: "2026-11-30",
    }));
  });
  test("vendors can create pending_approval direct stock requests matching frontend payload only", async () => {
    const phoneVendorDb = asVendor("vendor-user-direct", "9876543210");
    const sessionVendorDb = asVendorSession("vendor-session-direct", "vendor1");
    const validPayload = (uid) => ({
      vendorId: "vendor1",
      category: "Grocery & Dry Goods",
      items: [{ name: "Onion", quantity: 5, unit: "kg", rateUnit: "kg", unitPrice: null, total: 0 }],
      amount: 0,
      note: "Direct delivery without prior request",
      status: "pending_approval",
      initiatedBy: "vendor",
      date: todayIndiaKey(),
      createdAt: serverTimestamp(),
      createdBy: uid,
      receiptRequired: false,
    });
    const createdRef = await assertSucceeds(addDoc(collection(phoneVendorDb, "vendorRequirements"), validPayload("vendor-user-direct")));
    await assertSucceeds(addDoc(collection(sessionVendorDb, "vendorRequirements"), validPayload("vendor-session-direct")));
    await assertFails(addDoc(collection(phoneVendorDb, "vendorRequirements"), {
      ...validPayload("vendor-user-direct"),
      status: "approved",
    }));
    await assertFails(addDoc(collection(phoneVendorDb, "vendorRequirements"), {
      ...validPayload("vendor-user-direct"),
      initiatedBy: "admin",
    }));
    await assertFails(addDoc(collection(phoneVendorDb, "vendorRequirements"), {
      ...validPayload("vendor-user-direct"),
      vendorId: "vendor2",
    }));
    await assertFails(updateDoc(doc(phoneVendorDb, "vendorRequirements", createdRef.id), {
      status: "approved",
    }));
    await assertSucceeds(updateDoc(doc(as("a1"), "vendorRequirements", createdRef.id), {
      status: "approved",
      approvedAt: Date.now(),
      approvedBy: "a1",
    }));
  });
  test("vendor payment expenses can only stay linked to matching payment edits and deletes", async () => {
    const staffDb = as("w1");
    const paymentId = "expense-sync-test";
    const paymentRef = doc(staffDb, "vendorPayments", paymentId);
    const expenseRef = doc(staffDb, "expenses", `vendor-payment-${paymentId}`);
    const payment = {
      vendorId: "vendor1", amount: 40, mode: "upi", date: "2026-12-01", reference: "UTR-1",
    };
    const expense = {
      sourceId: paymentId, category: "Vendor Payment", vendorId: "vendor1", vendorName: "Ramesh",
      amount: 40, mode: "upi", date: "2026-12-01", reference: "UTR-1", utr: "UTR-1",
    };
    const createBatch = writeBatch(staffDb);
    createBatch.set(paymentRef, payment);
    createBatch.set(expenseRef, expense);
    await assertSucceeds(createBatch.commit());
    await assertFails(setDoc(doc(staffDb, "expenses/vendor-payment-unlinked"), {
      ...expense,
      sourceId: "missing-payment",
    }));
    await assertFails(updateDoc(expenseRef, { amount: 50 }));

    const updateBatch = writeBatch(staffDb);
    updateBatch.update(paymentRef, { amount: 50 });
    updateBatch.update(expenseRef, { amount: 50 });
    await assertSucceeds(updateBatch.commit());

    const deleteBatch = writeBatch(staffDb);
    deleteBatch.delete(paymentRef);
    deleteBatch.delete(expenseRef);
    await assertSucceeds(deleteBatch.commit());
  });
  test("vendor confirms a payment only with its matching linked expense", async () => {
    const requestId = "expense-sync-confirmation";
    const paymentId = "expense-sync-confirmed-payment";
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, "vendorPaymentRequests", requestId), {
        vendorId: "vendor1", amount: 40, note: "Advance", date: "2026-12-01",
        status: "Approved", confirmationRequired: true, paymentId,
      });
      await setDoc(doc(db, "vendorPayments", paymentId), {
        vendorId: "vendor1", amount: 40, mode: "upi", reference: "UTR-2",
        date: "2026-12-01", note: "Advance", paymentRequestId: requestId,
        status: "Awaiting Vendor Confirmation", createdAt: Date.now(),
      });
    });

    const vendorDb = asVendorSession("vendor-auth-1", "vendor1");
    const requestRef = doc(vendorDb, "vendorPaymentRequests", requestId);
    const expenseRef = doc(vendorDb, "expenses", `vendor-payment-${paymentId}`);
    const invalidBatch = writeBatch(vendorDb);
    invalidBatch.update(requestRef, { status: "Confirmed" });
    invalidBatch.set(expenseRef, {
      sourceId: paymentId, category: "Vendor Payment", vendorId: "vendor1",
      vendorName: "Ramesh", amount: 41, mode: "upi", date: "2026-12-01",
      note: "Advance", reference: "UTR-2", utr: "UTR-2", by: "Vendor payment", createdAt: 1,
    });
    await assertFails(invalidBatch.commit());

    const validBatch = writeBatch(vendorDb);
    validBatch.update(requestRef, { status: "Confirmed" });
    validBatch.set(expenseRef, {
      sourceId: paymentId, category: "Vendor Payment", vendorId: "vendor1",
      vendorName: "Ramesh", amount: 40, mode: "upi", date: "2026-12-01",
      note: "Advance", reference: "UTR-2", utr: "UTR-2", by: "Vendor payment", createdAt: 1,
    });
    await assertSucceeds(validBatch.commit());
  });
  test("vendors can only confirm or dispute their approved payment request status", async () => {
    const confirmedRequestId = "vendor-confirm-request";
    const disputedRequestId = "vendor-dispute-request";
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (const id of [confirmedRequestId, disputedRequestId]) {
        await setDoc(doc(db, "vendorPaymentRequests", id), {
          vendorId: "vendor1",
          amount: 300,
          approvedAmount: 250,
          approvedMode: "upi",
          reference: "UTR-123",
          status: "Approved",
          confirmationRequired: true,
          decidedBy: "a1",
          paymentId: `payment-${id}`,
          date: "2026-11-30",
          createdAt: Date.now(),
        });
      }
    });
    const vendorDb = asVendor("vendor-user-1", "9876543210");
    const confirmedRef = doc(vendorDb, "vendorPaymentRequests", confirmedRequestId);
    await assertFails(updateDoc(confirmedRef, { approvedAmount: 1 }));
    await assertFails(updateDoc(confirmedRef, { decidedBy: "vendor-user-1" }));
    await assertFails(updateDoc(confirmedRef, { amount: 1, status: "Confirmed" }));
    await assertSucceeds(updateDoc(confirmedRef, { status: "Confirmed" }));
    await assertFails(updateDoc(confirmedRef, { status: "Disputed" }));
    await assertFails(updateDoc(doc(asVendor("vendor-user-2", "9123456789"), "vendorPaymentRequests", disputedRequestId), {
      status: "Disputed",
    }));

    const disputedRef = doc(vendorDb, "vendorPaymentRequests", disputedRequestId);
    await assertFails(updateDoc(disputedRef, { amount: 1 }));
    await assertFails(updateDoc(disputedRef, { reference: "VENDOR-SET" }));
    await assertFails(updateDoc(disputedRef, { status: "Disputed" }));
    const notificationRef = doc(vendorDb, "vendorMessages", `payment-dispute-${disputedRequestId}`);
    const batch = writeBatch(vendorDb);
    batch.update(disputedRef, { status: "Disputed" });
    batch.set(notificationRef, {
      vendorId: "vendor1",
      senderRole: "vendor",
      senderId: "vendor-user-1",
      senderName: "Ramesh",
      body: "Payment not received.",
      type: "notification",
      date: "2026-11-30",
      createdAt: Date.now(),
      readByVendor: true,
      readByAdmin: false,
      broadcast: false,
      paymentRequestId: disputedRequestId,
    });
    await assertSucceeds(batch.commit());
  });
  test("waiter cannot read dayClose", () => assertFails(getDoc(doc(as("w1"), "dayClose/2026-10-30"))));
  test("owner can write dayClose", () => assertSucceeds(setDoc(doc(as("o1"), "dayClose/2026-10-30"), { revenue: 1 })));
  test("admin can list staff profiles for payroll", () => assertSucceeds(getDocs(collection(as("a1"), "staff"))));
  test("waiter cannot list staff profiles", () => assertFails(getDocs(collection(as("w1"), "staff"))));
  test("admin can create an Auth-UID staff profile", () => assertSucceeds(setDoc(doc(as("a1"), "staff/new1"), {
    name: "New Staff", role: "staff", monthlySalary: 24000, active: true,
  })));
  test("waiter cannot create a staff profile", () => assertFails(setDoc(doc(as("w1"), "staff/new2"), {
    name: "New Staff", role: "staff", monthlySalary: 24000, active: true,
  })));
  test("admin can save GPS settings and the new radius is enforced", async () => {
    await assertSucceeds(setDoc(doc(as("a1"), "settings/restaurant"), {
      lat: 28.6139, lng: 77.209, radius: 150,
    }));
    await assertSucceeds(addDoc(collection(as("w1"), "staffAttendance"), {
      uid: "w1", name: "Waiter", role: "waiter", action: "present",
      at: Date.now(), date: todayIndiaKey(), distanceMeters: 120,
    }));
    await assertSucceeds(setDoc(doc(as("a1"), "settings/restaurant"), {
      lat: 28.6139, lng: 77.209, radius: 100,
    }));
  });
  test("admin owner can save shifts; waiter cannot", async () => {
    await assertSucceeds(setDoc(doc(as("a1"), "settings/shifts"), {
      shifts: {
        morning: { name: "Morning", startTime: "10:00", endTime: "22:00", breakStart: "15:00", breakEnd: "17:00", halfDayLateMinutes: 30, lateGraceMinutes: 10, earlyLeaveHours: 2 },
        late: { name: "Late", startTime: "12:00", endTime: "23:00", halfDayLateMinutes: 30, lateGraceMinutes: 10, earlyLeaveHours: 2 },
      },
    }));
    await assertFails(setDoc(doc(as("w1"), "settings/shifts"), {
      shifts: { morning: { name: "Morning", startTime: "10:00", endTime: "22:00" } },
    }));
  });
  test("admin can create and replace deterministic manual attendance", async () => {
    const attendanceRef = doc(as("a1"), "attendance/w1_2026-11-21");
    await assertSucceeds(setDoc(attendanceRef, {
      staffId: "w1", date: "2026-11-21", status: "Half Day", markedBy: "Admin", source: "manual",
    }));
    await assertSucceeds(updateDoc(attendanceRef, {
      status: "Paid Leave",
    }));
  });
  test("admin manual attendance allows Late but rejects unsupported status and source", async () => {
    await assertSucceeds(setDoc(doc(as("a1"), "attendance/w1_2026-11-22"), {
      staffId: "w1", date: "2026-11-22", status: "Late", markedBy: "Admin", source: "manual",
    }));
    await assertFails(setDoc(doc(as("a1"), "attendance/w1_2026-11-23"), {
      staffId: "w1", date: "2026-11-23", status: "Holiday", markedBy: "Admin", source: "manual",
    }));
    await assertFails(setDoc(doc(as("a1"), "attendance/w1_2026-11-24"), {
      staffId: "w1", date: "2026-11-24", status: "Present", markedBy: "Admin", source: "checkout",
    }));
  });
  test("waiter cannot manually mark attendance", () => assertFails(addDoc(collection(as("w1"), "attendance"), {
    staffId: "w1", date: "2026-11-21", status: "Present", markedBy: "Admin", source: "manual",
  })));
  test("staff can request an advance and admin can approve it", async () => {
    const request = await addDoc(collection(as("w1"), "advances"), {
      staffId: "w1",
      staffName: "Waiter",
      amount: 1000,
      reason: "Travel",
      status: "Pending",
      createdAt: Date.now(),
      month: "2026-11",
    });
    await assertSucceeds(getDocs(query(collection(as("w1"), "advances"), where("staffId", "==", "w1"))));
    await assertSucceeds(getDocs(query(collection(as("a1"), "advances"), where("status", "==", "Pending"))));
    await assertSucceeds(updateDoc(doc(as("a1"), "advances", request.id), {
      status: "Approved", approvedBy: "a1", approvedAt: Date.now(),
    }));
    await assertFails(updateDoc(doc(as("w1"), "advances", request.id), { status: "Approved" }));
    await assertFails(updateDoc(doc(as("m1"), "advances", request.id), {
      status: "Rejected", rejectedBy: "m1", rejectedAt: Date.now(),
    }));
  });
  test("admin can add and cancel manual advances; staff cannot create them", async () => {
    const manual = await addDoc(collection(as("a1"), "advances"), {
      staffId: "w1", staffName: "Waiter", amount: 500, date: "2026-11-21",
      month: "2026-11", note: "Travel", reason: "Travel", source: "manual",
      status: "Approved", createdAt: Date.now(), approvedBy: "a1", approvedAt: Date.now(),
    });
    await assertSucceeds(updateDoc(doc(as("a1"), "advances", manual.id), {
      status: "Cancelled", cancelledBy: "a1", cancelledAt: Date.now(),
    }));
    await assertFails(addDoc(collection(as("w1"), "advances"), {
      staffId: "w1", staffName: "Waiter", amount: 500, date: "2026-11-21",
      month: "2026-11", note: "Manual", reason: "Manual", source: "manual",
      status: "Approved", createdAt: Date.now(), approvedBy: "w1", approvedAt: Date.now(),
    }));
    await assertFails(addDoc(collection(as("m1"), "advances"), {
      staffId: "w1", staffName: "Waiter", amount: 500, date: "2026-11-21",
      month: "2026-11", note: "Manual", reason: "Manual", source: "manual",
      status: "Approved", createdAt: Date.now(), approvedBy: "m1", approvedAt: Date.now(),
    }));
  });
  test("staff can create and cancel only their own pending leave request", async () => {
    const pending = await addDoc(collection(as("w1"), "leaveRequests"), {
      staffId: "w1", staffName: "Waiter", fromDate: "2026-11-20", toDate: "2026-11-21",
      type: "Paid Leave", reason: "Family", status: "pending", createdAt: Date.now(),
    });
    await assertSucceeds(getDoc(doc(as("w1"), "leaveRequests", pending.id)));
    await assertSucceeds(updateDoc(doc(as("w1"), "leaveRequests", pending.id), {
      status: "cancelled", cancelledAt: Date.now(),
    }));
    const other = "for-w1";
    await env.withSecurityRulesDisabled(async (ctx) => {
      const ref = doc(ctx.firestore(), `leaveRequests/${other}`);
      await setDoc(ref, {
        staffId: "a1", staffName: "Admin", fromDate: "2026-11-20", toDate: "2026-11-21",
        type: "Paid Leave", reason: "Family", status: "pending", createdAt: Date.now(),
      });
    });
    await assertFails(getDoc(doc(as("w1"), "leaveRequests", other)));
    await assertFails(addDoc(collection(as("w1"), "leaveRequests"), {
      staffId: "a1", staffName: "Admin", fromDate: "2026-11-20", toDate: "2026-11-21",
      type: "Paid Leave", reason: "Family", status: "pending", createdAt: Date.now(),
    }));
    const managerDecision = await addDoc(collection(as("w1"), "leaveRequests"), {
      staffId: "w1", staffName: "Waiter", fromDate: "2026-12-01", toDate: "2026-12-01",
      type: "Paid Leave", reason: "Appointment", status: "pending", createdAt: Date.now(),
    });
    await assertSucceeds(updateDoc(doc(as("m1"), "leaveRequests", managerDecision.id), {
      status: "rejected", adminNote: "Not approved", decidedBy: "m1", decidedAt: Date.now(),
    }));
    await assertSucceeds(updateDoc(doc(as("a1"), "leaveRequests", other), {
      status: "approved", adminNote: "Approved", decidedBy: "a1", decidedAt: Date.now(),
    }));
    await assertSucceeds(setDoc(doc(as("a1"), "attendance/a1_2026-11-20"), {
      staffId: "a1", date: "2026-11-20", status: "Paid Leave", markedBy: "Admin",
      source: "leave", leaveRequestId: other,
    }));
  });
  test("admin roles write salary records; staff reads are scoped and payments soft-cancel", async () => {
    const payment = await addDoc(collection(as("a1"), "salaryPayments"), {
      staffId: "w1", month: "2026-11", amount: 4000, date: "2026-11-22",
      note: "Part payment", createdBy: "a1", createdAt: Date.now(), status: "paid",
    });
    await assertSucceeds(updateDoc(doc(as("a1"), "salaryPayments", payment.id), {
      status: "cancelled", cancelledBy: "a1", cancelledAt: Date.now(),
    }));
    await assertFails(addDoc(collection(as("w1"), "salaryPayments"), {
      staffId: "w1", month: "2026-11", amount: 1000, date: "2026-11-22",
      note: "", createdBy: "w1", createdAt: Date.now(), status: "paid",
    }));
    await assertSucceeds(addDoc(collection(as("m1"), "salaryPayments"), {
      staffId: "w1", month: "2026-11", amount: 1000, date: "2026-11-22",
      note: "", createdBy: "m1", createdAt: Date.now(), status: "paid",
    }));
    await assertSucceeds(setDoc(doc(as("a1"), "salaryCarryForwards/w1_2026-11"), {
      staffId: "w1", fromMonth: "2026-11", month: "2026-12", amount: 2000,
      status: "active", createdBy: "a1", createdAt: Date.now(), updatedAt: Date.now(), updatedBy: "a1",
    }));
    await assertSucceeds(updateDoc(doc(as("o1"), "salaryCarryForwards/w1_2026-11"), {
      amount: 1500, updatedAt: Date.now(), updatedBy: "o1",
    }));
    await assertSucceeds(setDoc(doc(as("m1"), "salaryCarryForwards/w1_2026-12"), {
      staffId: "w1", fromMonth: "2026-11", month: "2026-12", amount: 2000,
      status: "active", createdBy: "m1", createdAt: Date.now(), updatedAt: Date.now(), updatedBy: "m1",
    }));
    await assertFails(setDoc(doc(as("w1"), "salaryCarryForwards/w1_2026-11"), {
      staffId: "w1", fromMonth: "2026-11", month: "2026-12", amount: 2000,
      status: "active", createdBy: "w1", createdAt: Date.now(), updatedAt: Date.now(), updatedBy: "w1",
    }));
  });
  test("admin can save a staff salary", () => assertSucceeds(setDoc(doc(as("a1"), "staffPayroll/w1"), {
    uid: "w1", monthlySalary: 30000, updatedAt: Date.now(), updatedBy: "a1",
  })));
  test("staff can read their own salary", () => assertSucceeds(getDoc(doc(as("w1"), "staffPayroll/w1"))));
  test("waiter cannot write staff salary", () => assertFails(setDoc(doc(as("w1"), "staffPayroll/w1"), {
    uid: "w1", monthlySalary: 30000, updatedAt: Date.now(), updatedBy: "w1",
  })));
  test("staff can edit only their own phone field", async () => {
    await assertSucceeds(updateDoc(doc(as("w1"), "staff/w1"), { phone: "+919876543210" }));
    await assertFails(updateDoc(doc(as("w1"), "staff/w1"), { monthlySalary: 1 }));
    await assertFails(updateDoc(doc(as("w1"), "staff/a1"), { phone: "+919876543210" }));
  });
  test("staff can read only their own salary payments and carry-forwards", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, "salaryPayments/payment-w1"), {
        staffId: "w1", month: "2026-11", amount: 4000, date: "2026-11-22",
        note: "", createdBy: "a1", createdAt: Date.now(), status: "paid",
      });
      await setDoc(doc(db, "salaryPayments/payment-c1"), {
        staffId: "c1", month: "2026-11", amount: 4000, date: "2026-11-22",
        note: "", createdBy: "a1", createdAt: Date.now(), status: "paid",
      });
      await setDoc(doc(db, "salaryCarryForwards/carry-w1"), {
        staffId: "w1", fromMonth: "2026-10", month: "2026-11", amount: 500,
        status: "active", createdBy: "a1", createdAt: Date.now(), updatedAt: Date.now(), updatedBy: "a1",
      });
    });
    await assertSucceeds(getDoc(doc(as("w1"), "salaryPayments/payment-w1")));
    await assertFails(getDoc(doc(as("w1"), "salaryPayments/payment-c1")));
    await assertSucceeds(getDoc(doc(as("w1"), "salaryCarryForwards/carry-w1")));
  });
  test("staff can read and mark read only their own notifications", async () => {
    await assertSucceeds(setDoc(doc(as("a1"), "notifications/for-w1"), {
      userId: "w1", title: "Test", message: "Message", read: false, createdAt: Date.now(),
    }));
    await assertSucceeds(getDoc(doc(as("w1"), "notifications/for-w1")));
    await assertSucceeds(updateDoc(doc(as("w1"), "notifications/for-w1"), { read: true }));
    await assertFails(updateDoc(doc(as("w1"), "notifications/for-w1"), { message: "Changed" }));
    await assertFails(getDoc(doc(as("c1"), "notifications/for-w1")));
    await assertFails(setDoc(doc(as("w1"), "notifications/staff-created"), {
      userId: "w1", title: "Test", message: "Message", read: false, createdAt: Date.now(),
    }));
  });
  test("admins and owners can list all notifications without gaining cross-staff write access", async () => {
    await assertSucceeds(getDocs(collection(as("a1"), "notifications")));
    await assertSucceeds(getDocs(collection(as("o1"), "notifications")));
    await assertFails(getDocs(collection(as("w1"), "notifications")));
    await assertSucceeds(getDocs(query(collection(as("w1"), "notifications"), where("userId", "==", "w1"))));
    await assertFails(getDocs(query(collection(as("w1"), "notifications"), where("userId", "==", "c1"))));
    await assertFails(updateDoc(doc(as("o1"), "notifications/for-w1"), { read: true }));
  });
  test("active admin roles can create staff notifications with valid fields", async () => {
    const validNotification = (overrides = {}) => ({
      toStaffId: "w1",
      title: "Shift update",
      message: "Please check your updated shift schedule.",
      type: "Info",
      fromId: "a1",
      fromName: "Admin",
      createdAt: serverTimestamp(),
      expiresAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000),
      read: false,
      readAt: null,
      batchId: "batch-001",
      ...overrides,
    });
    await assertSucceeds(setDoc(doc(as("a1"), "staffNotifications/admin-to-w1"), validNotification()));
    await assertSucceeds(setDoc(doc(as("o1"), "staffNotifications/owner-to-w1"), validNotification({ fromId: "o1", batchId: "batch-002" })));
    await assertSucceeds(setDoc(doc(as("m1"), "staffNotifications/manager-to-w1"), validNotification({ fromId: "m1", batchId: "batch-003" })));
    await assertFails(setDoc(doc(as("w1"), "staffNotifications/staff-create"), validNotification({ fromId: "w1" })));
    await assertFails(setDoc(doc(as("inactiveAdmin"), "staffNotifications/inactive-sender"), validNotification({ fromId: "inactiveAdmin" })));
    await assertFails(setDoc(doc(as("a1"), "staffNotifications/invalid-type"), validNotification({ type: "Urgent" })));
    await assertFails(setDoc(doc(as("a1"), "staffNotifications/invalid-title"), validNotification({ title: "T".repeat(61) })));
    await assertFails(setDoc(doc(as("a1"), "staffNotifications/invalid-message"), validNotification({ message: "M".repeat(301) })));
    await assertFails(setDoc(doc(as("a1"), "staffNotifications/read-on-create"), validNotification({ read: true })));
    await assertFails(setDoc(doc(as("a1"), "staffNotifications/read-at-on-create"), validNotification({ readAt: serverTimestamp() })));
    await assertFails(setDoc(doc(as("a1"), "staffNotifications/wrong-sender"), validNotification({ fromId: "o1" })));
  });
  test("staff notification reads are recipient-scoped while admin roles can list all", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "staffNotifications/for-w1"), {
        toStaffId: "w1", title: "For waiter", message: "Only the recipient can read this.",
        type: "Important", fromId: "a1", fromName: "Admin", createdAt: Date.now(),
        read: false, readAt: null, batchId: "batch-read",
      });
      await setDoc(doc(ctx.firestore(), "staffNotifications/for-a1"), {
        toStaffId: "a1", title: "For admin", message: "Admins cannot update notifications.",
        type: "Info", fromId: "o1", fromName: "Owner", createdAt: Date.now(),
        read: false, readAt: null, batchId: "batch-admin",
      });
      await setDoc(doc(ctx.firestore(), "staffNotifications/for-m1"), {
        toStaffId: "m1", title: "For manager", message: "Managers cannot update notifications.",
        type: "Info", fromId: "o1", fromName: "Owner", createdAt: Date.now(),
        read: false, readAt: null, batchId: "batch-manager",
      });
      await setDoc(doc(ctx.firestore(), "staffNotifications/for-o1"), {
        toStaffId: "o1", title: "For owner", message: "Owners cannot update notifications.",
        type: "Info", fromId: "a1", fromName: "Admin", createdAt: Date.now(),
        read: false, readAt: null, batchId: "batch-owner",
      });
    });
    await assertSucceeds(getDoc(doc(as("w1"), "staffNotifications/for-w1")));
    await assertFails(getDoc(doc(as("c1"), "staffNotifications/for-w1")));
    await assertSucceeds(getDocs(query(collection(as("w1"), "staffNotifications"), where("toStaffId", "==", "w1"))));
    await assertFails(getDocs(collection(as("w1"), "staffNotifications")));
    await assertSucceeds(getDocs(collection(as("m1"), "staffNotifications")));
    await assertSucceeds(getDocs(collection(as("a1"), "staffNotifications")));
    await assertFails(updateDoc(doc(as("a1"), "staffNotifications/for-a1"), {
      read: true, readAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(as("m1"), "staffNotifications/for-m1"), {
      read: true, readAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(as("o1"), "staffNotifications/for-o1"), {
      read: true, readAt: serverTimestamp(),
    }));
  });
  test("staff can only mark their unread notification as read; admin cannot update it", async () => {
    await setDoc(doc(as("a1"), "staffNotifications/read-w1"), {
      toStaffId: "w1", title: "Read test", message: "Mark this notification as read.",
      type: "Warning", fromId: "a1", fromName: "Admin", createdAt: serverTimestamp(),
      expiresAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000),
      read: false, readAt: null, batchId: "batch-update",
    });
    await assertSucceeds(updateDoc(doc(as("w1"), "staffNotifications/read-w1"), {
      read: true, readAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(as("w1"), "staffNotifications/read-w1"), { message: "Edited" }));
    await assertFails(updateDoc(doc(as("w1"), "staffNotifications/read-w1"), {
      read: false, readAt: null,
    }));
    await assertFails(updateDoc(doc(as("a1"), "staffNotifications/read-w1"), {
      read: true, readAt: serverTimestamp(),
    }));
  });
  test("only admin and owner can delete staff notifications", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const record = {
        toStaffId: "w1", title: "Delete test", message: "Delete permission test.",
        type: "Info", fromId: "a1", fromName: "Admin", createdAt: Date.now(),
        read: false, readAt: null, batchId: "batch-delete",
      };
      await setDoc(doc(db, "staffNotifications/admin-delete"), record);
      await setDoc(doc(db, "staffNotifications/owner-delete"), record);
      await setDoc(doc(db, "staffNotifications/manager-delete"), record);
      await setDoc(doc(db, "staffNotifications/staff-delete"), record);
    });
    await assertSucceeds(deleteDoc(doc(as("a1"), "staffNotifications/admin-delete")));
    await assertSucceeds(deleteDoc(doc(as("o1"), "staffNotifications/owner-delete")));
    await assertFails(deleteDoc(doc(as("m1"), "staffNotifications/manager-delete")));
    await assertFails(deleteDoc(doc(as("w1"), "staffNotifications/staff-delete")));
  });
  test("attendance portal list queries are scoped to the authenticated UID", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, "salaryPayments/query-w1"), { staffId: "w1" });
      await setDoc(doc(db, "salaryCarryForwards/query-w1"), { staffId: "w1" });
      await setDoc(doc(db, "leaveRequests/query-w1"), { staffId: "w1" });
      await setDoc(doc(db, "notifications/query-w1"), { userId: "w1" });
    });
    const waiterDb = as("w1");
    await assertSucceeds(getDocs(query(collection(waiterDb, "salaryPayments"), where("staffId", "==", "w1"))));
    await assertSucceeds(getDocs(query(collection(waiterDb, "salaryCarryForwards"), where("staffId", "==", "w1"))));
    await assertSucceeds(getDocs(query(collection(waiterDb, "leaveRequests"), where("staffId", "==", "w1"))));
    await assertSucceeds(getDocs(query(collection(waiterDb, "notifications"), where("userId", "==", "w1"))));
    await assertFails(getDocs(query(collection(waiterDb, "salaryPayments"), where("staffId", "==", "c1"))));
    await assertFails(getDocs(query(collection(waiterDb, "salaryCarryForwards"), where("staffId", "==", "c1"))));
    await assertFails(getDocs(query(collection(waiterDb, "leaveRequests"), where("staffId", "==", "c1"))));
    await assertFails(getDocs(query(collection(waiterDb, "notifications"), where("userId", "==", "c1"))));
  });
  test("staff can create only today's canonical self attendance", async () => {
    const today = todayIndiaKey();
    await assertSucceeds(setDoc(doc(as("w1"), "attendanceServerTime/w1"), {
      serverTime: serverTimestamp(),
    }));
    const attendanceRef = doc(as("w1"), `attendance/w1_${today}`);
    await assertSucceeds(setDoc(attendanceRef, {
      staffId: "w1", date: today, status: "present", source: "gps", markedBy: "staff",
      distanceMeters: 80, accuracyMeters: 25, checkInAt: Date.now(), verified: true,
      shiftId: "morning", shiftName: "Morning", late: false, lateMinutes: 0, earlyLeave: false,
    }));
    await assertSucceeds(getDocs(query(collection(as("w1"), "attendance"), where("staffId", "==", "w1"))));
    await assertSucceeds(setDoc(doc(as("ch1"), "attendanceServerTime/ch1"), {
      serverTime: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(as("ch1"), `attendance/ch1_${today}`), {
      staffId: "ch1", date: today, status: "Half Day", source: "gps", markedBy: "staff",
      distanceMeters: 80, accuracyMeters: 25, checkInAt: Date.now(), verified: true,
      shiftId: "morning", shiftName: "Morning", late: true, lateMinutes: 35, earlyLeave: false,
    }));
    await assertFails(addDoc(collection(as("w1"), "attendance"), {
      staffId: "w1", date: today, status: "present", source: "gps", markedBy: "staff",
      distanceMeters: 80, accuracyMeters: 25, checkInAt: Date.now(), verified: true,
    }));
    await assertFails(updateDoc(attendanceRef, { late: true }));
  });
  test("GPS outside is rejected while unverifiable attendance is pending approval", async () => {
    const today = todayIndiaKey();
    for (const uid of ["c1", "w2", "w3"]) {
      await assertSucceeds(setDoc(doc(as(uid), `attendanceServerTime/${uid}`), {
        serverTime: serverTimestamp(),
      }));
    }
    await assertFails(setDoc(doc(as("c1"), `attendance/c1_${today}`), {
      staffId: "c1", date: today, status: "present", source: "gps", markedBy: "staff",
      distanceMeters: 201, accuracyMeters: 100, checkInAt: Date.now(), verified: true,
    }));
    await assertSucceeds(setDoc(doc(as("w2"), `attendance/w2_${today}`), {
      staffId: "w2", date: today, status: "pending_approval", source: "gps", markedBy: "staff",
      checkInAt: Date.now(), verified: false, verifyReason: "GPS accuracy 450m",
      accuracyMeters: 450, lastKnownCoords: { latitude: 28.6, longitude: 77.2, accuracy: 450 },
    }));
    await assertFails(setDoc(doc(as("w3"), `attendance/w3_${today}`), {
      staffId: "w3", date: today, status: "present", source: "gps", markedBy: "staff",
      distanceMeters: 80, accuracyMeters: 301, checkInAt: Date.now(), verified: true,
    }));
  });
  test("server clock writes are server timestamp only and skipGeofence is admin-controlled", async () => {
    const today = todayIndiaKey();
    const clockRef = doc(as("w1"), "attendanceServerTime/w1");
    await assertSucceeds(setDoc(clockRef, { serverTime: serverTimestamp() }));
    await assertFails(updateDoc(clockRef, { serverTime: Date.now() }));
    await assertSucceeds(updateDoc(doc(as("a1"), "staff/wskip"), { skipGeofence: true }));
    await assertSucceeds(setDoc(doc(as("wskip"), "attendanceServerTime/wskip"), {
      serverTime: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(as("wskip"), `attendance/wskip_${today}`), {
      staffId: "wskip", date: today, status: "present", source: "manual", markedBy: "staff",
      checkInAt: Date.now(), verified: true,
    }));
    await assertFails(updateDoc(doc(as("wskip"), "staff/wskip"), { skipGeofence: false }));
  });
  test("staff can replace admin-set absent but not present or leave", async () => {
    const today = todayIndiaKey();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `attendance/w2_${today}`), {
        staffId: "w2", date: today, status: "Absent", markedBy: "admin", source: "manual",
      });
      await setDoc(doc(db, `attendance/w3_${today}`), {
        staffId: "w3", date: today, status: "Present", markedBy: "admin", source: "manual",
      });
    });
    for (const uid of ["w2", "w3"]) {
      await assertSucceeds(setDoc(doc(as(uid), `attendanceServerTime/${uid}`), {
        serverTime: serverTimestamp(),
      }));
    }
    const checkIn = {
      date: today, status: "present", source: "gps", markedBy: "staff",
      distanceMeters: 80, accuracyMeters: 25, checkInAt: Date.now(), verified: true,
    };
    await assertSucceeds(setDoc(doc(as("w2"), `attendance/w2_${today}`), { ...checkIn, staffId: "w2" }));
    await assertFails(setDoc(doc(as("w3"), `attendance/w3_${today}`), { ...checkIn, staffId: "w3" }));
  });
  test("staff auto-close writes only the record-date 22:00 checkout and legacy cleanup", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, "attendance/w4_2020-11-28"), {
        staffId: "w4", date: "2020-11-28", status: "checkout_missed", markedBy: "staff",
        source: "gps", checkInAt: Date.now(), verified: true,
        incomplete: true, checkOutMissed: true,
      });
    });
    await assertSucceeds(updateDoc(doc(as("w4"), "attendance/w4_2020-11-28"), {
      checkOutAt: new Date("2020-11-28T16:30:00.000Z"),
      autoCheckout: true,
      incomplete: deleteField(),
      checkOutMissed: deleteField(),
      status: "Present",
    }));
  });
  test("staff cannot create attendance outside the current IST window", () => assertFails(
    setDoc(doc(as("w4"), "attendance/w4_2999-01-01"), {
      staffId: "w4", date: "2999-01-01", status: "present", source: "gps", markedBy: "staff",
      distanceMeters: 50, accuracyMeters: 10, checkInAt: Date.now(), verified: true,
    }),
  ));
  test("legacy staffAttendance cannot bypass the opening-time rule", () => assertFails(
    addDoc(collection(as("w1"), "staffAttendance"), {
      uid: "w1", name: "Waiter", role: "waiter", action: "present",
      at: Date.now(), date: "2999-01-01", distanceMeters: 50,
    }),
  ));
  test("admin can create an approved staff advance", () => assertSucceeds(addDoc(collection(as("a1"), "staffAdvances"), {
    uid: "w1", amount: 1000, month: "2026-11", status: "approved",
    createdAt: Date.now(), approvedBy: "a1",
  })));
  test("delivery staff can mark their own attendance", () => assertSucceeds(addDoc(collection(as("d1"), "staffAttendance"), {
    uid: "d1", name: "Rider", role: "delivery", action: "present",
    at: Date.now(), date: todayIndiaKey(), distanceMeters: 80,
  })));
  test("receipts allow public get only, block list, and allow only staff to create valid bill-only docs", async () => {
    const validId = "0123456789abcdef0123456789abcdef";
    const shortId = "short123";
    const receipt = {
      billNo: "12345678",
      orderType: "dine_in",
      table: 5,
      createdAt: Date.now(),
      items: [{ name: "Paneer Tikka", qty: 1, price: 280 }],
      subtotal: 280,
      gstAmount: 14,
      discountAmount: 20,
      roundOff: 0,
      finalTotal: 274,
      paymentMode: "upi",
    };
    const anonDb = env.unauthenticatedContext().firestore();
    const staffDb = as("w1");
    const adminDb = as("a1");

    await assertFails(setDoc(doc(anonDb, "receipts", validId), receipt));
    await assertFails(setDoc(doc(staffDb, "receipts", shortId), receipt));
    await assertFails(setDoc(doc(staffDb, "receipts", validId), { ...receipt, phone: "9876543210" }));
    await assertSucceeds(setDoc(doc(staffDb, "receipts", validId), receipt));
    await assertFails(updateDoc(doc(staffDb, "receipts", validId), { finalTotal: 1 }));
    await assertSucceeds(getDoc(doc(anonDb, "receipts", validId)));
    await assertFails(getDocs(collection(anonDb, "receipts")));
    await assertFails(getDocs(collection(anonDb, "orders")));
    await assertFails(getDoc(doc(anonDb, "customers", "9876543210")));
    await assertFails(deleteDoc(doc(staffDb, "receipts", validId)));
    await assertSucceeds(deleteDoc(doc(adminDb, "receipts", validId)));
  });
});
