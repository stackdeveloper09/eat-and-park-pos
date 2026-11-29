const functions = require("firebase-functions");
const admin = require("firebase-admin");
const crypto = require("node:crypto");
const nodemailer = require("nodemailer");
const { defineSecret } = require("firebase-functions/params");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { calculateCustomerOrderPricing } = require("./orderPricing");

admin.initializeApp();

const DEFAULT_COUPONS = [
  { code: "EAT20", discount: 20, min: 0, active: false, firstOrderOnly: false, minCoins: 0 },
  { code: "EATS10", discount: 10, min: 0, active: true, firstOrderOnly: false, minCoins: 0 },
  { code: "WELCOME20", discount: 20, min: 0, active: true, firstOrderOnly: true, minCoins: 0 },
  { code: "COMEBACK15", discount: 15, min: 199, active: true, firstOrderOnly: false, minCoins: 0 },
  { code: "LOYALTY50", discount: 50, min: 0, active: true, firstOrderOnly: false, minCoins: 500 },
];

const smtpHost = defineSecret("SMTP_HOST");
const smtpPort = defineSecret("SMTP_PORT");
const smtpUser = defineSecret("SMTP_USER");
const smtpPassword = defineSecret("SMTP_PASSWORD");
const smtpFrom = defineSecret("SMTP_FROM");
const welcomeEmailSecrets = [smtpHost, smtpPort, smtpUser, smtpPassword, smtpFrom];

function toHttpsError(error, code = "internal") {
  if (error instanceof functions.https.HttpsError) return error;
  const message = error && typeof error.message === "string" && error.message.trim()
    ? error.message
    : "An unexpected error occurred.";
  return new functions.https.HttpsError(code, message);
}

async function requireAdminOrOwner(uid) {
  const requester = await admin.firestore().collection("staff").doc(uid).get();
  const role = requester.exists ? String(requester.data().role || "").toLowerCase() : "";
  if (!requester.exists || requester.data().active === false || !["admin", "owner"].includes(role)) {
    throw new functions.https.HttpsError("permission-denied", "Only an active admin or owner can manage staff accounts.");
  }
}

async function sendWelcomeEmail({ email, name, temporaryPassword, requiresPasswordChange }) {
  const port = Number(smtpPort.value());
  const transporter = nodemailer.createTransport({
    host: smtpHost.value(),
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: {
      user: smtpUser.value(),
      pass: smtpPassword.value(),
    },
  });
  const message = [
    `Namaste ${name},`,
    "",
    "Aapka Eat & Park staff account ready hai.",
    `Login ID: ${email}`,
    ...(temporaryPassword ? [`Temporary password: ${temporaryPassword}`] : []),
    "Login link: https://eatndpark.vercel.app/staff",
    temporaryPassword || requiresPasswordChange
      ? "Pehli baar login karne par apna naya password set karna hoga"
      : "Apne existing password se login karein. Password email mein include nahi kiya gaya hai.",
    "",
    "- Team Eat & Park",
  ].join("\n");
  await transporter.sendMail({
    from: smtpFrom.value(),
    to: email,
    subject: "Eat & Park me aapka swagat hai",
    text: message,
  });
}

function getTodayIST(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function attendanceCloseUpdates(record, checkOutAt) {
  return {
    checkOutAt,
    autoCheckout: true,
    incomplete: admin.firestore.FieldValue.delete(),
    checkOutMissed: admin.firestore.FieldValue.delete(),
    ...(String(record.status || "").toLowerCase() === "checkout_missed"
      ? { status: "Present" }
      : {}),
  };
}

exports.autoCloseStaffAttendance = onSchedule({
  schedule: "0 22 * * *",
  timeZone: "Asia/Kolkata",
  region: "asia-south1",
}, async () => {
  const today = getTodayIST();
  const attendanceSnapshot = await admin.firestore()
    .collection("attendance")
    .where("date", "==", today)
    .get();
  const openRecords = attendanceSnapshot.docs.filter((entry) => {
    const record = entry.data();
    return record.checkInAt && !record.checkOutAt;
  });
  const checkOutAt = admin.firestore.Timestamp.fromMillis(
    Date.UTC(...today.split("-").map(Number).map((part, index) => index === 1 ? part - 1 : part), 16, 30),
  );

  for (let offset = 0; offset < openRecords.length; offset += 400) {
    const batch = admin.firestore().batch();
    openRecords.slice(offset, offset + 400).forEach((entry) => {
      batch.update(entry.ref, attendanceCloseUpdates(entry.data(), checkOutAt));
    });
    await batch.commit();
  }

  console.info("Auto-closed staff attendance", { date: today, count: openRecords.length });
});

exports.setStaffRole = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Login required");
  }

  const requester = await admin.firestore().collection("staff").doc(context.auth.uid).get();
  const requesterRole = requester.exists ? String(requester.data().role || "").toLowerCase() : null;
  if (
    !requester.exists ||
    requester.data().active === false ||
    !["admin", "owner", "manager"].includes(requesterRole)
  ) {
    throw new functions.https.HttpsError("permission-denied", "Sirf active admin hi role assign kar sakta hai");
  }

  const { uid, role } = data || {};
  if (!uid || !["admin", "owner", "manager", "staff", "waiter", "delivery"].includes(role)) {
    throw new functions.https.HttpsError("invalid-argument", "uid ya role invalid hai");
  }

  await admin.auth().setCustomUserClaims(uid, { role });
  await admin.firestore().collection("staff").doc(uid).set(
    { role, updatedAt: Date.now() },
    { merge: true }
  );

  return { ok: true, uid, role };
});

exports.createCustomerOrder = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Login required.");
  }

  const requestOrder = data && data.order;
  const orderId = typeof requestOrder?.id === "string" ? requestOrder.id : "";
  if (!/^o[a-z0-9]{6,40}$/.test(orderId)) {
    throw new functions.https.HttpsError("invalid-argument", "Order ID is invalid.");
  }

  const db = admin.firestore();
  const uid = context.auth.uid;
  const orderRef = db.collection("orders").doc(orderId);
  const existing = await orderRef.get();
  if (existing.exists) {
    if (existing.data().createdBy !== uid || existing.data().status !== "new") {
      throw new functions.https.HttpsError("already-exists", "This order ID is already in use.");
    }
    return { order: { id: existing.id, ...existing.data() } };
  }

  const phone = String(requestOrder?.customer?.phone || "").replace(/\D/g, "").slice(-10);
  const tokenPhone = String(context.auth.token.phone_number || "").replace(/\D/g, "").slice(-10);
  const verifiedPhone = phone.length === 10 && tokenPhone === phone ? phone : "";
  const phoneRef = verifiedPhone ? db.collection("loyaltyUsers").doc(verifiedPhone) : null;
  const customerRef = verifiedPhone ? db.collection("customers").doc(verifiedPhone) : null;
  const couponCodeFromRequest = typeof requestOrder?.couponCode === "string" ? requestOrder.couponCode.trim() : "";
  const firstOrderSnapshot = couponCodeFromRequest
    ? await db.collection("orders").where("createdBy", "==", uid).limit(1).get()
    : null;

  const menuRef = db.collection("settings").doc("menu");
  const availabilityRef = db.collection("settings").doc("availability");
  const promotionsRef = db.collection("settings").doc("promotions");
  const couponsRef = db.collection("settings").doc("coupons");
  const loyaltyRulesRef = db.collection("settings").doc("loyaltyRules");
  const usageRef = db.collection("couponUsage").doc(orderId);
  const firstOrderClaimRef = db.collection("customerOrderClaims").doc(uid);

  try {
    const order = await db.runTransaction(async (transaction) => {
      const orderSnapshot = await transaction.get(orderRef);
      if (orderSnapshot.exists) {
        const saved = orderSnapshot.data();
        if (saved.createdBy !== uid || saved.status !== "new") {
          throw new functions.https.HttpsError("already-exists", "This order ID is already in use.");
        }
        return { id: orderSnapshot.id, ...saved };
      }

      const refs = [menuRef, availabilityRef, promotionsRef, couponsRef, loyaltyRulesRef];
      if (phoneRef) refs.push(phoneRef, customerRef);
      if (requestOrder?.couponCode) refs.push(usageRef);
      if (requestOrder?.couponCode) refs.push(firstOrderClaimRef);
      const snapshots = await Promise.all(refs.map((ref) => transaction.get(ref)));
      const snapshotByPath = new Map(snapshots.map((snapshot) => [snapshot.ref.path, snapshot]));
      const menuSnapshot = snapshotByPath.get(menuRef.path);
      const availabilitySnapshot = snapshotByPath.get(availabilityRef.path);
      const promotionsSnapshot = snapshotByPath.get(promotionsRef.path);
      const couponsSnapshot = snapshotByPath.get(couponsRef.path);
      const loyaltyRulesSnapshot = snapshotByPath.get(loyaltyRulesRef.path);
      const menuData = menuSnapshot.exists ? menuSnapshot.data() : {};
      if (!Array.isArray(menuData.items) || menuData.items.length === 0) {
        throw new functions.https.HttpsError("failed-precondition", "Menu is currently unavailable.");
      }
      const promotions = promotionsSnapshot.exists ? promotionsSnapshot.data() : {};
      const unavailableIds = new Set(
        availabilitySnapshot.exists && Array.isArray(availabilitySnapshot.data().ids)
          ? availabilitySnapshot.data().ids
          : [],
      );
      const availableMenu = menuData.items.map((item) => ({
        ...item,
        available: item.available !== false && !unavailableIds.has(item.id),
      }));
      let pricing;
      try {
        pricing = calculateCustomerOrderPricing(requestOrder.items, availableMenu, promotions);
      } catch (error) {
        throw new functions.https.HttpsError("failed-precondition", error.message);
      }
      const couponItems = couponsSnapshot.exists && Array.isArray(couponsSnapshot.data().items)
        ? couponsSnapshot.data().items
        : DEFAULT_COUPONS;
      const couponCode = typeof requestOrder.couponCode === "string"
        ? requestOrder.couponCode.trim().toUpperCase()
        : "";
      const coupon = couponCode ? couponItems.find((item) => String(item.code || "").toUpperCase() === couponCode) : null;
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
      let discount = 0;
      let couponDiscountAmount = 0;
      if (couponCode) {
        if (!coupon?.active) throw new functions.https.HttpsError("failed-precondition", "Coupon is no longer available.");
        if ((coupon.startDate && today < coupon.startDate) || (coupon.endDate && today > coupon.endDate)) {
          throw new functions.https.HttpsError("failed-precondition", "Coupon is not valid today.");
        }
        const usageLimit = Number(coupon.usageLimit) || 0;
        if (usageLimit > 0 && Number(coupon.usedCount) >= usageLimit) {
          throw new functions.https.HttpsError("failed-precondition", "Coupon usage limit has been reached.");
        }
        if (snapshotByPath.has(usageRef.path) && snapshotByPath.get(usageRef.path).exists) {
          throw new functions.https.HttpsError("already-exists", "Coupon was already applied to this order.");
        }
        discount = Number(coupon.discount);
        const minimum = Number(coupon.min) || 0;
        if (!Number.isFinite(discount) || discount < 0 || discount > 50 || pricing.subtotal < minimum) {
          throw new functions.https.HttpsError("failed-precondition", "Coupon requirements are not met.");
        }

        const loyaltySnapshot = phoneRef ? snapshotByPath.get(phoneRef.path) : null;
        const customerSnapshot = customerRef ? snapshotByPath.get(customerRef.path) : null;
        const loyaltyProfile = {
          ...(customerSnapshot?.exists ? customerSnapshot.data() : {}),
          ...(loyaltySnapshot?.exists ? loyaltySnapshot.data() : {}),
        };
        const coins = verifiedPhone ? Math.max(0, Number(loyaltyProfile.coins) || 0) : 0;
        if (Number(coupon.minCoins) > coins) {
          throw new functions.https.HttpsError("failed-precondition", "Coupon requires more loyalty coins.");
        }
        if (coupon.firstOrderOnly && (!verifiedPhone || firstOrderSnapshot?.size > 0 || snapshotByPath.get(firstOrderClaimRef.path).exists)) {
          throw new functions.https.HttpsError("failed-precondition", "This coupon is available to verified first-time customers only.");
        }
        couponDiscountAmount = Math.round(pricing.subtotal * discount / 100);
      }

      const loyaltySnapshot = phoneRef ? snapshotByPath.get(phoneRef.path) : null;
      const customerSnapshot = customerRef ? snapshotByPath.get(customerRef.path) : null;
      const loyaltyUser = loyaltySnapshot?.exists ? loyaltySnapshot.data() : {};
      const customer = customerSnapshot?.exists ? customerSnapshot.data() : {};
      const loyaltyProfile = { ...customer, ...loyaltyUser };
      const coins = verifiedPhone ? Math.max(0, Number(loyaltyProfile.coins) || 0) : 0;
      const loyaltyRules = loyaltyRulesSnapshot?.exists && loyaltyRulesSnapshot.data().rules
        ? loyaltyRulesSnapshot.data().rules
        : { rate: 10, rewards: [{ id: "r1", cost: 300, item: "Free French Fry" }] };
      const tier = coins >= 2000 ? { name: "Platinum", discount: 0.25 }
        : coins >= 1000 ? { name: "Gold", discount: 0.15 }
          : coins >= 500 ? { name: "Silver", discount: 0.10 }
            : { name: "Bronze", discount: 0.05 };
      const loyaltyDiscount = verifiedPhone && !discount
        ? Math.round(pricing.subtotal * tier.discount)
        : 0;
      const vipDiscount = verifiedPhone && loyaltyProfile.isVip === true
        ? Math.round(pricing.subtotal * 0.2)
        : 0;
      const rewardItem = typeof requestOrder.claimedReward === "string" ? requestOrder.claimedReward : "";
      const reward = Array.isArray(loyaltyRules.rewards)
        ? loyaltyRules.rewards.find((item) => item.item === rewardItem)
        : null;
      const rewardUsedCoins = verifiedPhone && reward && Number(reward.cost) <= coins
        ? Number(reward.cost)
        : 0;
      if (rewardItem && !rewardUsedCoins) {
        throw new functions.https.HttpsError("failed-precondition", "Loyalty reward is no longer available.");
      }
      const deliveryFee = 0;
      const finalTotal = Math.max(
        0,
        pricing.subtotal - couponDiscountAmount - loyaltyDiscount - vipDiscount,
      ) + deliveryFee;
      if (!Number.isFinite(finalTotal) || finalTotal > 100000) {
        throw new functions.https.HttpsError("invalid-argument", "Order total is invalid.");
      }

      const fulfillmentMode = ["dine_in", "takeaway", "delivery"].includes(requestOrder.fulfillmentMode)
        ? requestOrder.fulfillmentMode
        : (requestOrder.orderType === "dine_in" ? "dine_in" : "takeaway");
      const table = fulfillmentMode === "delivery" ? 0 : Number(requestOrder.table);
      if (!Number.isInteger(table) || table < 0 || table > 20) {
        throw new functions.https.HttpsError("invalid-argument", "Table number is invalid.");
      }
      const customerName = String(requestOrder.customer?.name || "Guest").trim().slice(0, 80) || "Guest";
      const customerPhone = phone || "WALK-IN";
      const createdAt = Date.now();
      const safeItems = pricing.items;
      const safeOrder = {
        id: orderId,
        table,
        orderType: fulfillmentMode === "dine_in" ? "dine_in" : "parcel",
        fulfillmentMode,
        customer: {
          name: customerName,
          phone: customerPhone,
          address: fulfillmentMode === "delivery" ? String(requestOrder.customer?.address || "").slice(0, 500) : "",
          exactAddress: fulfillmentMode === "delivery" ? String(requestOrder.customer?.exactAddress || "").slice(0, 500) : "",
          pincode: fulfillmentMode === "delivery" ? String(requestOrder.customer?.pincode || "").replace(/\D/g, "").slice(0, 6) : "",
        },
        items: safeItems,
        claimedReward: rewardUsedCoins ? rewardItem : null,
        rewardUsedCoins,
        earnedCoins: Math.floor(finalTotal / (Number(loyaltyRules.rate) || 10)),
        discount,
        couponCode: coupon ? couponCode : "",
        couponDiscountAmount,
        loyaltyDiscount,
        loyaltyTier: tier.name,
        vipDiscount,
        deliveryFee,
        subtotal: pricing.subtotal,
        finalTotal,
        notes: String(requestOrder.notes || "").slice(0, 1000),
        payment: String(requestOrder.payment || "cash").slice(0, 30),
        paymentStatus: "pending",
        paymentId: null,
        status: "new",
        paid: false,
        createdAt,
        scheduledDate: requestOrder.isScheduled ? String(requestOrder.scheduledDate || "").slice(0, 20) : null,
        scheduledTime: requestOrder.isScheduled ? String(requestOrder.scheduledTime || "").slice(0, 20) : null,
        isScheduled: requestOrder.isScheduled === true,
        coinsClaimed: false,
        createdBy: uid,
        pricingVersion: 1,
        kots: [{
          id: typeof requestOrder.kots?.[0]?.id === "string" ? requestOrder.kots[0].id.slice(0, 80) : `kot_${orderId}`,
          kotNumber: 1,
          items: safeItems,
          createdAt,
          status: "new",
          isRunning: false,
        }],
      };

      transaction.create(orderRef, safeOrder);
      if (coupon) {
        transaction.create(usageRef, {
          code: couponCode,
          orderId,
          phone: verifiedPhone,
          usedAt: createdAt,
        });
        const updatedCoupons = couponItems.map((item) => (
          String(item.code || "").toUpperCase() === couponCode
            ? { ...item, usedCount: (Number(item.usedCount) || 0) + 1 }
            : item
        ));
        transaction.set(couponsRef, { ...couponsSnapshot.data(), items: updatedCoupons });
        if (coupon.firstOrderOnly) transaction.create(firstOrderClaimRef, { orderId, createdAt });
      }
      if (pricing.flashStockUsed.size > 0) {
        const updatedFlashSales = (Array.isArray(promotions.flashSale) ? promotions.flashSale : []).map((sale) => {
          const used = pricing.flashStockUsed.get(sale.id);
          return used ? { ...sale, stock: Math.max(0, Number(sale.stock) - used), active: Number(sale.stock) - used > 0 && sale.active } : sale;
        });
        transaction.set(promotionsRef, { ...promotions, flashSale: updatedFlashSales });
      }
      return safeOrder;
    });

    return { order };
  } catch (error) {
    if (error instanceof functions.https.HttpsError) throw error;
    console.error("Customer order creation failed:", error);
    throw new functions.https.HttpsError("internal", "Order could not be confirmed. Please retry.");
  }
});

exports.createStaffAccount = functions.runWith({
  secrets: welcomeEmailSecrets,
}).https.onCall(async (data, context) => {
  let userRecord;
  try {
    if (!context.auth) {
      throw new functions.https.HttpsError("unauthenticated", "Login required");
    }

    await requireAdminOrOwner(context.auth.uid);

    const { email, name, phone, role, monthlySalary, active, shiftId } = data || {};
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const normalizedName = typeof name === "string" ? name.trim() : "";
    const normalizedPhone = typeof phone === "string" ? phone.trim() : "";
    const validRoles = ["admin", "owner", "manager", "chef", "cashier", "waiter", "delivery", "staff"];

    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) ||
      normalizedEmail.length > 254 ||
      normalizedName.length < 1 ||
      normalizedName.length > 80 ||
      !/^\+[1-9]\d{9,14}$/.test(normalizedPhone) ||
      !validRoles.includes(role) ||
      typeof monthlySalary !== "number" ||
      !Number.isFinite(monthlySalary) ||
      monthlySalary < 0 ||
      monthlySalary > 100000000 ||
      typeof active !== "boolean" ||
      typeof shiftId !== "string" ||
      shiftId.length > 80
    ) {
      throw new functions.https.HttpsError("invalid-argument", "Staff account details are invalid.");
    }

    const temporaryPassword = crypto.randomBytes(10).toString("base64url").slice(0, 10);
    userRecord = await admin.auth().createUser({
      email: normalizedEmail,
      password: temporaryPassword,
      displayName: normalizedName,
    });

    try {
      await admin.firestore().collection("staff").doc(userRecord.uid).create({
        email: normalizedEmail,
        name: normalizedName,
        phone: normalizedPhone,
        role,
        monthlySalary,
        active,
        shiftId,
        mustChangePassword: true,
      });
    } catch (error) {
      try {
        await admin.auth().deleteUser(userRecord.uid);
      } catch (cleanupError) {
        console.error("Failed to roll back Firebase Auth staff account:", cleanupError?.code || "cleanup-failed");
      }
      throw error;
    }

    let emailSent = true;
    try {
      await sendWelcomeEmail({
        email: normalizedEmail,
        name: normalizedName,
        temporaryPassword,
        requiresPasswordChange: true,
      });
    } catch (error) {
      emailSent = false;
      console.error("Welcome email send failed:", error?.code || "smtp-error");
    }

    return {
      uid: userRecord.uid,
      email: normalizedEmail,
      name: normalizedName,
      phone: normalizedPhone,
      temporaryPassword,
      emailSent,
    };
  } catch (error) {
    if (error?.code === "auth/email-already-exists") {
      throw toHttpsError(error, "already-exists");
    }
    if (error?.code === "auth/weak-password" || error?.code === "auth/invalid-password") {
      throw toHttpsError(error, "invalid-argument");
    }
    throw toHttpsError(error);
  }
});

exports.completeStaffPasswordChange = functions.https.onCall(async (data, context) => {
  try {
    if (!context.auth) {
      throw new functions.https.HttpsError("unauthenticated", "Login required.");
    }

    const newPassword = data && data.newPassword;
    if (typeof newPassword !== "string" || newPassword.length < 8 || newPassword.length > 128) {
      throw new functions.https.HttpsError("invalid-argument", "Password must be between 8 and 128 characters.");
    }

    const staffRef = admin.firestore().collection("staff").doc(context.auth.uid);
    const staffSnapshot = await staffRef.get();
    const profile = staffSnapshot.exists ? staffSnapshot.data() : null;
    if (!profile || profile.active === false) {
      throw new functions.https.HttpsError("permission-denied", "Active staff account required.");
    }
    if (profile.mustChangePassword !== true) {
      throw new functions.https.HttpsError("failed-precondition", "Password setup is not required for this account.");
    }

    await admin.auth().updateUser(context.auth.uid, { password: newPassword });
    await staffRef.update({ mustChangePassword: false, passwordChangedAt: Date.now() });
    return { ok: true };
  } catch (error) {
    if (error?.code === "auth/weak-password") {
      throw toHttpsError(error, "invalid-argument");
    }
    throw toHttpsError(error);
  }
});

exports.recordStaffAttendance = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Login required");
  }

  const { action } = data || {};
  if (!["login", "logout"].includes(action)) {
    throw new functions.https.HttpsError("invalid-argument", "Attendance action is invalid.");
  }

  try {
    const uid = context.auth.uid;
    const staffSnapshot = await admin.firestore().collection("staff").doc(uid).get();
    const profile = staffSnapshot.exists ? staffSnapshot.data() : null;
    const role = String(profile?.role || "").toLowerCase();
    const allowedRoles = ["admin", "owner", "manager", "chef", "cashier", "waiter", "delivery", "staff"];
    if (!profile || profile.active === false || !allowedRoles.includes(role)) {
      throw new functions.https.HttpsError("permission-denied", "Active staff account required.");
    }

    const now = Date.now();
    const dateParts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(now)).map(({ type, value }) => [type, value]));
    const date = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
    const attendanceRef = admin.firestore().collection("staffAttendance").doc(`${uid}_${date}`);

    await admin.firestore().runTransaction(async (transaction) => {
      const attendanceSnapshot = await transaction.get(attendanceRef);
      if (action === "login") {
        if (attendanceSnapshot.exists()) {
          transaction.update(attendanceRef, { lastSeen: now });
          return;
        }
        transaction.set(attendanceRef, {
          uid,
          name: String(profile.name || "Staff"),
          role,
          action: "login",
          at: now,
          date,
          firstLoginAt: now,
          lastSeen: now,
        });
        return;
      }

      if (attendanceSnapshot.exists()) {
        transaction.update(attendanceRef, { lastLogoutAt: now });
      } else {
        transaction.set(attendanceRef, {
          uid,
          name: String(profile.name || "Staff"),
          role,
          action: "logout",
          at: now,
          date,
          lastLogoutAt: now,
        });
      }
    });

    return { ok: true, date };
  } catch (error) {
    if (error instanceof functions.https.HttpsError) throw error;
    console.error("Staff attendance record failed:", error);
    throw new functions.https.HttpsError("internal", "Attendance record could not be saved.");
  }
});

exports.health = functions.https.onRequest((req, res) => {
  res.json({ status: "ok", timestamp: Date.now() });
});
