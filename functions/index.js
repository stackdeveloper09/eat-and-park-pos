const functions = require("firebase-functions");
const admin = require("firebase-admin");
const crypto = require("node:crypto");
const nodemailer = require("nodemailer");
const { defineSecret } = require("firebase-functions/params");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { priceCustomerOrder } = require("./orderPricing");

admin.initializeApp();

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

exports.createCustomerOrder = functions.region("us-central1").https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Login required.");
  }

  const requested = data && data.order;
  const orderId = typeof requested?.id === "string" ? requested.id : "";
  if (!/^o[a-z0-9]{6,40}$/.test(orderId)) {
    throw new functions.https.HttpsError("invalid-argument", "Order ID is invalid.");
  }

  const db = admin.firestore();
  const uid = context.auth.uid;
  const phone = String(requested?.customer?.phone || "").replace(/\D/g, "").slice(-10);
  const verifiedPhone = String(context.auth.token.phone_number || "").replace(/\D/g, "").slice(-10);
  const ownsVerifiedPhone = phone.length === 10 && phone === verifiedPhone;
  const requestedRewardCoins = Number(requested?.rewardUsedCoins) || 0;
  if (requestedRewardCoins > 0 && !ownsVerifiedPhone) {
    throw new functions.https.HttpsError("permission-denied", "Verify the reward account phone before redeeming coins.");
  }

  const orderRef = db.collection("orders").doc(orderId);
  const menuRef = db.collection("settings").doc("menu");
  const availabilityRef = db.collection("settings").doc("availability");
  const promotionsRef = db.collection("settings").doc("promotions");
  const couponsRef = db.collection("settings").doc("coupons");
  const loyaltyRulesRef = db.collection("settings").doc("loyaltyRules");
  const loyaltyRef = ownsVerifiedPhone ? db.collection("loyaltyUsers").doc(phone) : null;
  const customerRef = ownsVerifiedPhone ? db.collection("customers").doc(phone) : null;
  const customer = requested.customer && typeof requested.customer === "object" ? requested.customer : {};
  const couponCode = typeof requested.couponCode === "string" ? requested.couponCode.trim().toUpperCase() : "";
  const requestedCoupon = requested.discount > 0 && couponCode ? couponCode : "";
  const fulfillmentMode = ["dine_in", "takeaway", "delivery"].includes(requested.fulfillmentMode)
    ? requested.fulfillmentMode
    : "dine_in";
  const paymentMode = ["cash", "upi", "card", "razorpay"].includes(requested.payment) ? requested.payment : "cash";
  const now = Date.now();
  const today = getTodayIST(new Date(now));

  try {
    const result = await db.runTransaction(async (transaction) => {
      const refs = [orderRef, menuRef, availabilityRef, promotionsRef, couponsRef, loyaltyRulesRef];
      if (loyaltyRef) refs.push(loyaltyRef);
      if (customerRef) refs.push(customerRef);
      const snapshots = new Map();
      for (const ref of refs) snapshots.set(ref.path, await transaction.get(ref));
      const existingSnapshot = snapshots.get(orderRef.path);
      const menuSnapshot = snapshots.get(menuRef.path);
      const availabilitySnapshot = snapshots.get(availabilityRef.path);
      const promotionsSnapshot = snapshots.get(promotionsRef.path);
      const couponsSnapshot = snapshots.get(couponsRef.path);
      const loyaltyRulesSnapshot = snapshots.get(loyaltyRulesRef.path);
      const loyaltySnapshot = loyaltyRef ? snapshots.get(loyaltyRef.path) : null;
      const customerSnapshot = customerRef ? snapshots.get(customerRef.path) : null;

      if (existingSnapshot.exists) {
        const existingOrder = existingSnapshot.data();
        if (existingOrder.createdBy === uid) return existingOrder;
        throw new functions.https.HttpsError("already-exists", "Order ID already exists.");
      }

      const menuItems = menuSnapshot.exists() && Array.isArray(menuSnapshot.data().items)
        ? menuSnapshot.data().items
        : [];
      const availability = availabilitySnapshot.exists() && Array.isArray(availabilitySnapshot.data().ids)
        ? availabilitySnapshot.data().ids
        : [];
      const promotions = promotionsSnapshot.exists() ? promotionsSnapshot.data() : {};
      const couponItems = couponsSnapshot.exists() && Array.isArray(couponsSnapshot.data().items)
        ? couponsSnapshot.data().items
        : [];
      let coupon = null;
      let couponIndex = -1;
      if (requestedCoupon) {
        couponIndex = couponItems.findIndex((entry) => String(entry.code || "").toUpperCase() === requestedCoupon);
        coupon = couponItems[couponIndex];
        if (!coupon || coupon.active !== true) {
          throw new functions.https.HttpsError("failed-precondition", "Coupon is invalid or inactive.");
        }
        if ((coupon.startDate && today < coupon.startDate) || (coupon.endDate && today > coupon.endDate)) {
          throw new functions.https.HttpsError("failed-precondition", "Coupon is not valid today.");
        }
        if (Number(coupon.usageLimit) > 0 && Number(coupon.usedCount) >= Number(coupon.usageLimit)) {
          throw new functions.https.HttpsError("resource-exhausted", "Coupon usage limit has been reached.");
        }
      }

      let loyaltyUser = loyaltySnapshot && loyaltySnapshot.exists ? loyaltySnapshot.data() : null;
      const customerProfile = customerSnapshot && customerSnapshot.exists ? customerSnapshot.data() : null;
      const activeLoyaltyProfile = loyaltyUser || customerProfile;
      let reward = null;
      const loyaltyRules = loyaltyRulesSnapshot.exists() ? loyaltyRulesSnapshot.data().rules || {} : {};
      if (requested?.claimedReward) {
        const rewardRule = (Array.isArray(loyaltyRules.rewards) ? loyaltyRules.rewards : [])
          .find((entry) => entry.item === requested.claimedReward);
        if (!rewardRule || Number(rewardRule.cost) !== requestedRewardCoins || requestedRewardCoins <= 0) {
          throw new functions.https.HttpsError("invalid-argument", "The selected reward is invalid.");
        }
        if (!loyaltyUser || Number(loyaltyUser.coins) < requestedRewardCoins) {
          throw new functions.https.HttpsError("failed-precondition", "Not enough loyalty coins for this reward.");
        }
        reward = { item: rewardRule.item, cost: requestedRewardCoins };
      } else if (requestedRewardCoins > 0) {
        throw new functions.https.HttpsError("invalid-argument", "Reward coins require a selected reward.");
      }

      if (coupon?.firstOrderOnly) {
        const previousOrders = await transaction.get(
          db.collection("orders").where("createdBy", "==", uid).limit(1),
        );
        if (!previousOrders.empty) {
          throw new functions.https.HttpsError("failed-precondition", "This coupon is valid for a first order only.");
        }
      }
      if (coupon?.minCoins && Number(loyaltyUser?.coins || 0) < Number(coupon.minCoins)) {
        throw new functions.https.HttpsError("failed-precondition", "Not enough loyalty coins for this coupon.");
      }

      const loyaltyTiers = [
        { points: 0, discount: 0.05 },
        { points: 500, discount: 0.1 },
        { points: 1000, discount: 0.15 },
        { points: 2000, discount: 0.25 },
      ];
      const currentCoins = Number(loyaltyUser?.coins) || 0;
      const loyaltyTier = loyaltyTiers.filter((tier) => currentCoins >= tier.points).at(-1);
      const priced = priceCustomerOrder({
        items: requested.items,
        comboSelections: requested.comboSelections || [],
        menu: menuItems,
        combos: Array.isArray(promotions.comboOffers) ? promotions.comboOffers : [],
        flashSales: Array.isArray(promotions.flashSale) ? promotions.flashSale : [],
        unavailableIds: availability,
        fulfillmentMode,
        coupon,
        loyaltyDiscountRate: activeLoyaltyProfile && !coupon ? loyaltyTier.discount : 0,
        vip: activeLoyaltyProfile?.isVip === true,
        reward,
      });

      const table = fulfillmentMode === "dine_in" ? Number(requested.table) : 0;
      if (!Number.isInteger(table) || table < (fulfillmentMode === "dine_in" ? 1 : 0) || table > 20) {
        throw new functions.https.HttpsError("invalid-argument", "Table number is invalid.");
      }
      const customerName = String(customer.name || "Guest").trim().slice(0, 80) || "Guest";
      const customerPhone = String(customer.phone || "WALK-IN").trim().slice(0, 30) || "WALK-IN";
      const orderItems = priced.items.map((item, index) => ({ ...item, kotNumber: 1, lineId: `${orderId}_${index}` }));
      const order = {
        id: orderId,
        table,
        orderType: fulfillmentMode === "dine_in" ? "dine_in" : "parcel",
        fulfillmentMode,
        customer: {
          name: customerName,
          phone: customerPhone,
          address: String(customer.address || "").slice(0, 500),
          exactAddress: String(customer.exactAddress || "").slice(0, 500),
          pincode: String(customer.pincode || "").slice(0, 6),
        },
        items: orderItems,
        comboSelections: requested.comboSelections || [],
        claimedReward: reward ? reward.item : null,
        rewardUsedCoins: reward ? reward.cost : 0,
        rewardDiscount: priced.rewardDiscount,
        rewardCoinsDeducted: false,
        earnedCoins: Math.floor(priced.finalTotal / (Number(loyaltyRules.rate) || 10)),
        coinsClaimed: false,
        discount: coupon ? Number(coupon.discount) || 0 : 0,
        couponCode: coupon ? requestedCoupon : "",
        couponDiscountAmount: priced.couponDiscountAmount,
        loyaltyDiscount: priced.loyaltyDiscount,
        vipDiscount: priced.vipDiscount,
        deliveryFee: priced.deliveryFee,
        subtotal: priced.subtotal,
        finalTotal: priced.finalTotal,
        notes: String(requested.notes || "").slice(0, 500),
        payment: paymentMode,
        paymentStatus: "pending",
        paymentId: null,
        status: "new",
        paid: false,
        createdAt: now,
        createdBy: uid,
        scheduledDate: typeof requested.scheduledDate === "string" ? requested.scheduledDate.slice(0, 10) : null,
        scheduledTime: typeof requested.scheduledTime === "string" ? requested.scheduledTime.slice(0, 10) : null,
        isScheduled: requested.isScheduled === true,
        kots: [{
          id: crypto.randomUUID(),
          kotNumber: 1,
          items: orderItems,
          createdAt: now,
          status: "new",
          isRunning: false,
        }],
      };

      transaction.create(orderRef, order);
      if (coupon) {
        const updatedCoupons = [...couponItems];
        updatedCoupons[couponIndex] = { ...coupon, usedCount: (Number(coupon.usedCount) || 0) + 1 };
        transaction.update(couponsRef, { items: updatedCoupons });
      }
      if (Object.keys(priced.flashSaleUsage).length > 0) {
        const flashSale = promotions.flashSale.map((sale) => {
          const used = priced.flashSaleUsage[sale.id] || 0;
          if (used === 0 || sale.stock == null) return sale;
          const stock = Math.max(0, Number(sale.stock) - used);
          return { ...sale, stock, active: stock > 0 && sale.active };
        });
        transaction.update(promotionsRef, { flashSale });
      }
      return order;
    });

    return { order: result };
  } catch (error) {
    if (error instanceof functions.https.HttpsError) throw error;
    if (error instanceof RangeError || error instanceof TypeError) {
      throw new functions.https.HttpsError("invalid-argument", error.message);
    }
    console.error("createCustomerOrder failed:", error?.code || "unknown");
    throw toHttpsError(error);
  }
});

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
