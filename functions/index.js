const functions = require("firebase-functions");
const admin = require("firebase-admin");
const crypto = require("node:crypto");
const nodemailer = require("nodemailer");
const { defineSecret } = require("firebase-functions/params");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onCall, HttpsError: VendorHttpsError } = require("firebase-functions/v2/https");

admin.initializeApp();

const smtpHost = defineSecret("SMTP_HOST");
const smtpPort = defineSecret("SMTP_PORT");
const smtpUser = defineSecret("SMTP_USER");
const smtpPassword = defineSecret("SMTP_PASSWORD");
const smtpFrom = defineSecret("SMTP_FROM");
const welcomeEmailSecrets = [smtpHost, smtpPort, smtpUser, smtpPassword, smtpFrom];
const vendorLoginSecret = defineSecret("VENDOR_LOGIN_SECRET");

function normalizeIndianPhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  const phone = digits.length === 12 && digits.startsWith("91")
    ? digits.slice(2)
    : digits.length === 11 && digits.startsWith("0")
      ? digits.slice(1)
      : digits;
  return /^[6-9]\d{9}$/.test(phone) ? phone : "";
}

function vendorCodeHash(vendorId, code) {
  return crypto.createHmac("sha256", vendorLoginSecret.value())
    .update(`${vendorId}:${code}`)
    .digest("hex");
}

function encryptVendorCode(code) {
  const key = crypto.createHash("sha256").update(vendorLoginSecret.value()).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
  return {
    loginCodeCiphertext: ciphertext.toString("base64"),
    loginCodeIv: iv.toString("base64"),
    loginCodeTag: cipher.getAuthTag().toString("base64"),
  };
}

function decryptVendorCode(vendor) {
  const key = crypto.createHash("sha256").update(vendorLoginSecret.value()).digest();
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(vendor.loginCodeIv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(vendor.loginCodeTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(vendor.loginCodeCiphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

async function requireVendorLoginManager(uid) {
  const requester = await admin.firestore().collection("staff").doc(uid).get();
  const role = requester.exists ? String(requester.data().role || "").toLowerCase() : "";
  if (!requester.exists || requester.data().active === false || !["admin", "owner", "manager"].includes(role)) {
    throw new VendorHttpsError("permission-denied", "Only an active admin, owner, or manager can manage vendor login codes.");
  }
}

async function saveVendorLoginCode(vendorId, code, mode) {
  const vendorRef = admin.firestore().collection("vendors").doc(vendorId);
  const vendorSnapshot = await vendorRef.get();
  const vendor = vendorSnapshot.exists ? vendorSnapshot.data() : null;
  const phone = normalizeIndianPhone(vendor?.phone);
  if (!vendor || !phone) {
    throw new VendorHttpsError("failed-precondition", "Add a valid vendor phone number first.");
  }
  await vendorRef.update({
    phone,
    active: true,
    loginEnabled: true,
    loginCodeHash: vendorCodeHash(vendorId, code),
    ...encryptVendorCode(code),
    loginCodeMode: mode,
    loginCodeUpdatedAt: Date.now(),
    loginCodeUsedAt: admin.firestore.FieldValue.delete(),
  });
}

function invalidVendorLogin() {
  return new VendorHttpsError("unauthenticated", "Phone number or access code is invalid or unavailable.");
}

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
      throw new VendorHttpsError("unauthenticated", "Login required.");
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

exports.setVendorLoginCode = onCall({ secrets: [vendorLoginSecret] }, async (request) => {
  if (!request.auth) {
    throw new VendorHttpsError("unauthenticated", "Login required.");
  }
  await requireVendorLoginManager(request.auth.uid);
  const { vendorId, code, mode } = request.data || {};
  if (
    typeof vendorId !== "string" ||
    !/^\d{4,6}$/.test(String(code || "")) ||
    !["one-time", "reusable"].includes(mode)
  ) {
    throw new VendorHttpsError("invalid-argument", "Vendor login details are invalid.");
  }
  await saveVendorLoginCode(vendorId, String(code), mode);
  return { ok: true };
});

exports.generateVendorLoginCode = onCall({ secrets: [vendorLoginSecret] }, async (request) => {
  if (!request.auth) {
    throw new VendorHttpsError("unauthenticated", "Login required.");
  }
  await requireVendorLoginManager(request.auth.uid);
  const { vendorId, mode = "one-time" } = request.data || {};
  if (typeof vendorId !== "string" || !["one-time", "reusable"].includes(mode)) {
    throw new VendorHttpsError("invalid-argument", "Vendor login details are invalid.");
  }
  const code = String(crypto.randomInt(100000, 1000000));
  await saveVendorLoginCode(vendorId, code, mode);
  return { code };
});

exports.getVendorLoginCode = onCall({ secrets: [vendorLoginSecret] }, async (request) => {
  if (!request.auth) {
    throw new VendorHttpsError("unauthenticated", "Login required.");
  }
  await requireVendorLoginManager(request.auth.uid);
  const vendorId = request.data?.vendorId;
  if (typeof vendorId !== "string") {
    throw new VendorHttpsError("invalid-argument", "Vendor account is invalid.");
  }
  const snapshot = await admin.firestore().collection("vendors").doc(vendorId).get();
  if (!snapshot.exists || snapshot.data().loginEnabled !== true || !snapshot.data().loginCodeCiphertext
    || (snapshot.data().loginCodeMode === "one-time" && snapshot.data().loginCodeUsedAt)) {
    throw new VendorHttpsError("failed-precondition", "This vendor has no active login code.");
  }
  try {
    return { code: decryptVendorCode(snapshot.data()) };
  } catch (error) {
    console.error("Vendor login code decryption failed:", error?.code || "invalid-ciphertext");
    throw new VendorHttpsError("internal", "The vendor login code could not be retrieved.");
  }
});

exports.loginVendor = onCall({ secrets: [vendorLoginSecret] }, async (request) => {
  const phone = normalizeIndianPhone(request.data?.phone);
  const code = String(request.data?.code || "");
  if (!phone || !/^\d{4,6}$/.test(code)) throw invalidVendorLogin();

  const firestore = admin.firestore();
  const attemptKey = crypto.createHmac("sha256", vendorLoginSecret.value())
    .update(`attempt:${phone}`)
    .digest("hex");
  const attemptRef = firestore.collection("vendorLoginAttempts").doc(attemptKey);
  const now = Date.now();
  const attemptSnapshot = await attemptRef.get();
  if (Number(attemptSnapshot.data()?.blockedUntil || 0) > now) {
    throw new VendorHttpsError("resource-exhausted", "Too many login attempts. Try again in 15 minutes.");
  }

  const matches = await firestore.collection("vendors").where("phone", "==", phone).limit(2).get();
  const vendorDoc = matches.size === 1 ? matches.docs[0] : null;
  const vendor = vendorDoc?.data();
  const candidateHash = vendorDoc ? vendorCodeHash(vendorDoc.id, code) : "";
  const storedHash = String(vendor?.loginCodeHash || "");
  const matchesCode = /^[a-f0-9]{64}$/i.test(storedHash)
    && crypto.timingSafeEqual(Buffer.from(candidateHash, "hex"), Buffer.from(storedHash, "hex"));

  if (
    !vendorDoc ||
    vendor.active === false ||
    vendor.loginEnabled !== true ||
    (vendor.loginCodeMode === "one-time" && vendor.loginCodeUsedAt) ||
    !matchesCode
  ) {
    await firestore.runTransaction(async (transaction) => {
      const current = await transaction.get(attemptRef);
      const currentData = current.data() || {};
      const windowStart = Number(currentData.windowStart || 0);
      const count = windowStart > now - 15 * 60 * 1000 ? Number(currentData.count || 0) + 1 : 1;
      transaction.set(attemptRef, {
        windowStart: count === 1 ? now : windowStart,
        count,
        blockedUntil: count >= 5 ? now + 15 * 60 * 1000 : 0,
      });
    });
    throw invalidVendorLogin();
  }

  await firestore.runTransaction(async (transaction) => {
    const freshSnapshot = await transaction.get(vendorDoc.ref);
    const freshVendor = freshSnapshot.exists ? freshSnapshot.data() : null;
    if (
      !freshVendor ||
      freshVendor.active === false ||
      freshVendor.loginEnabled !== true ||
      freshVendor.loginCodeHash !== storedHash ||
      (freshVendor.loginCodeMode === "one-time" && freshVendor.loginCodeUsedAt)
    ) {
      throw invalidVendorLogin();
    }
    if (freshVendor.loginCodeMode === "one-time") {
      transaction.update(vendorDoc.ref, {
        loginCodeUsedAt: now,
        loginCodeHash: admin.firestore.FieldValue.delete(),
        loginCodeCiphertext: admin.firestore.FieldValue.delete(),
        loginCodeIv: admin.firestore.FieldValue.delete(),
        loginCodeTag: admin.firestore.FieldValue.delete(),
      });
    }
    transaction.delete(attemptRef);
  });

  const customToken = await admin.auth().createCustomToken(`vendor_${vendorDoc.id}`, {
    vendorId: vendorDoc.id,
    vendorRole: "vendor",
  });
  return { customToken };
});

exports.health = functions.https.onRequest((req, res) => {
  res.json({ status: "ok", timestamp: Date.now() });
});
