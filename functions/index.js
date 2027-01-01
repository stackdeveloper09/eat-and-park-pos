const functions = require("firebase-functions");
const admin = require("firebase-admin");
const crypto = require("node:crypto");
const nodemailer = require("nodemailer");
const {
  buildDailyTaskItems,
  mergeDailyTaskItems,
  dailyTaskDocumentId,
} = require("./dailyTaskChecklist");
const { defineSecret } = require("firebase-functions/params");
const { onSchedule } = require("firebase-functions/v2/scheduler");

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

async function requirePhoneAdmin(authContext) {
  if (!authContext) {
    throw new functions.https.HttpsError("unauthenticated", "Login required.");
  }
  const uid = authContext && authContext.uid;
  const token = authContext && authContext.token;
  const phone = token && token.phone_number;
  if (
    !uid ||
    !phone ||
    !token.firebase ||
    token.firebase.sign_in_provider !== "phone"
  ) {
    throw new functions.https.HttpsError("permission-denied", "Verified admin phone login required.");
  }
  const firestore = admin.firestore();
  const [requester, number] = await Promise.all([
    firestore.collection("staff").doc(uid).get(),
    firestore.collection("adminPhones").doc(phone).get(),
  ]);
  const role = requester.exists ? String(requester.data().role || "").toLowerCase() : "";
  if (
    !requester.exists ||
    requester.data().active === false ||
    !["admin", "owner"].includes(role) ||
    !number.exists ||
    number.data().active !== true ||
    number.data().uid !== uid ||
    String(number.data().role || "").toLowerCase() !== role
  ) {
    throw new functions.https.HttpsError("permission-denied", "Only an active admin or owner can manage staff accounts.");
  }
  return { uid, phone, role };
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

function validDateKey(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

async function getActiveStaffProfile(uid) {
  const snapshot = await admin.firestore().collection("staff").doc(uid).get();
  if (!snapshot.exists || snapshot.data().active === false) {
    throw new functions.https.HttpsError("permission-denied", "Active staff profile required.");
  }
  return snapshot.data();
}

function isValidChecklistPhotoUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && url.hostname === "res.cloudinary.com"
      && url.pathname.startsWith("/nnddxvcn/image/upload/");
  } catch {
    return false;
  }
}

exports.ensureDailyTaskChecklist = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Login required.");
  }
  const uid = context.auth.uid;
  const staff = await getActiveStaffProfile(uid);
  const date = data && data.date;
  if (!validDateKey(date) || date !== getTodayIST()) {
    throw new functions.https.HttpsError("invalid-argument", "Checklist date must be today in India time.");
  }
  const attendanceSnapshot = await admin.firestore().collection("attendance").doc(`${uid}_${date}`).get();
  if (!attendanceSnapshot.exists || !attendanceSnapshot.data().checkInAt) {
    throw new functions.https.HttpsError("failed-precondition", "Check-in is required before creating today's checklist.");
  }

  const templatesSnapshot = await admin.firestore().collection("taskTemplates").get();
  const tasks = buildDailyTaskItems(
    templatesSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })),
    staff.dutyRole,
  );
  const taskRef = admin.firestore().collection("dailyTasks").doc(dailyTaskDocumentId(uid, date));
  const created = await admin.firestore().runTransaction(async (transaction) => {
    const current = await transaction.get(taskRef);
    if (current.exists) {
      const existing = current.data();
      if (existing.staffId !== uid || existing.date !== date) {
        throw new functions.https.HttpsError("failed-precondition", "Existing daily checklist is invalid.");
      }
      if (
        existing.templatesInitialized === true &&
        (existing.dutyRole || "") === (staff.dutyRole || "")
      ) {
        return false;
      }
      const mergedTasks = mergeDailyTaskItems(existing.tasks, tasks);
      transaction.update(taskRef, {
        tasks: mergedTasks,
        dutyRole: staff.dutyRole || "",
        templatesInitialized: true,
      });
      return mergedTasks.length > (Array.isArray(existing.tasks) ? existing.tasks.length : 0);
    }
    transaction.create(taskRef, {
      staffId: uid,
      dutyRole: staff.dutyRole || "",
      date,
      tasks,
      extraTasks: [],
      templatesInitialized: true,
    });
    return true;
  });
  return { created, taskCount: tasks.length, date };
});

exports.updateDailyTaskProgress = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Login required.");
  }
  const uid = context.auth.uid;
  await getActiveStaffProfile(uid);
  const date = data && data.date;
  const taskId = data && data.taskId;
  const isExtra = data && data.isExtra;
  const updates = data && data.updates;
  if (
    !validDateKey(date) ||
    date !== getTodayIST() ||
    typeof taskId !== "string" ||
    !taskId ||
    taskId.length > 200 ||
    typeof isExtra !== "boolean" ||
    !updates ||
    typeof updates !== "object" ||
    Array.isArray(updates)
  ) {
    throw new functions.https.HttpsError("invalid-argument", "Checklist task update is invalid.");
  }
  const updateKeys = Object.keys(updates);
  if (!updateKeys.length || updateKeys.some((key) => !["done", "note", "photoUrl"].includes(key))) {
    throw new functions.https.HttpsError("invalid-argument", "Only task progress fields can be changed.");
  }
  if ("done" in updates && typeof updates.done !== "boolean") {
    throw new functions.https.HttpsError("invalid-argument", "Task done value must be boolean.");
  }
  if ("note" in updates && (typeof updates.note !== "string" || updates.note.length > 500)) {
    throw new functions.https.HttpsError("invalid-argument", "Task note is invalid.");
  }
  if ("photoUrl" in updates && updates.photoUrl !== "" && !isValidChecklistPhotoUrl(updates.photoUrl)) {
    throw new functions.https.HttpsError("invalid-argument", "Task photo URL is invalid.");
  }

  const taskRef = admin.firestore().collection("dailyTasks").doc(`${uid}_${date}`);
  const field = isExtra ? "extraTasks" : "tasks";
  const doneAt = await admin.firestore().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(taskRef);
    if (!snapshot.exists || snapshot.data().staffId !== uid || snapshot.data().date !== date) {
      throw new functions.https.HttpsError("permission-denied", "Only your own checklist can be updated.");
    }
    const dataList = snapshot.data()[field];
    if (!Array.isArray(dataList)) {
      throw new functions.https.HttpsError("failed-precondition", "Checklist task list is invalid.");
    }
    const itemIndex = dataList.findIndex((item) => (isExtra ? item.id : item.taskId) === taskId);
    if (itemIndex < 0) {
      throw new functions.https.HttpsError("not-found", "Checklist task was not found.");
    }
    const currentItem = dataList[itemIndex];
    const nextItem = { ...currentItem };
    if ("done" in updates) {
      nextItem.done = updates.done;
      nextItem.doneAt = updates.done ? Date.now() : null;
    }
    if ("note" in updates) nextItem.note = updates.note;
    if ("photoUrl" in updates) nextItem.photoUrl = updates.photoUrl;
    if (nextItem.done === true && currentItem.requireNote === true && !String(nextItem.note || "").trim()) {
      throw new functions.https.HttpsError("failed-precondition", "A note is required before completing this task.");
    }
    if (nextItem.done === true && currentItem.requirePhoto === true && !nextItem.photoUrl) {
      throw new functions.https.HttpsError("failed-precondition", "A photo is required before completing this task.");
    }
    const nextList = dataList.slice();
    nextList[itemIndex] = nextItem;
    transaction.update(taskRef, { [field]: nextList });
    return nextItem.doneAt || null;
  });
  return { ok: true, doneAt };
});

exports.assignDailyExtraTask = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Login required.");
  }
  const uid = context.auth.uid;
  const requester = await getActiveStaffProfile(uid);
  const requesterRole = String(requester.role || "").toLowerCase();
  const canManage = ["admin", "owner"].includes(requesterRole);
  const canCaptainAssign = requester.dutyRole === "captain";
  if (!canManage && !canCaptainAssign) {
    throw new functions.https.HttpsError("permission-denied", "Admin, owner, or captain access required.");
  }

  const targetType = data && data.targetType;
  const targetId = data && data.targetId;
  const title = typeof (data && data.title) === "string" ? data.title.trim() : "";
  const date = data && data.date;
  const deadline = typeof (data && data.deadline) === "string" ? data.deadline : "";
  if (
    !["staff", "dutyRole"].includes(targetType) ||
    typeof targetId !== "string" ||
    !targetId ||
    targetId.length > 128 ||
    !title ||
    title.length > 120 ||
    !validDateKey(date) ||
    date < getTodayIST() ||
    (deadline && (!Number.isFinite(Date.parse(deadline)) || deadline.length > 40))
  ) {
    throw new functions.https.HttpsError("invalid-argument", "Extra task details are invalid or the task date is in the past.");
  }

  const staffSnapshot = await admin.firestore().collection("staff").get();
  const targets = staffSnapshot.docs
    .map((entry) => ({ id: entry.id, ...entry.data() }))
    .filter((member) => member.active !== false && (
      targetType === "staff" ? member.id === targetId : member.dutyRole === targetId
    ));
  if (!targets.length) {
    throw new functions.https.HttpsError("failed-precondition", "No active staff match the selected target.");
  }
  if (targets.length > 450) {
    throw new functions.https.HttpsError("resource-exhausted", "Assign to 450 or fewer staff at a time.");
  }

  const taskRefs = targets.map((member) => admin.firestore().collection("dailyTasks").doc(`${member.id}_${date}`));
  const taskId = crypto.randomBytes(12).toString("hex");
  await admin.firestore().runTransaction(async (transaction) => {
    const snapshots = await Promise.all(taskRefs.map((taskRef) => transaction.get(taskRef)));
    snapshots.forEach((current, index) => {
      const member = targets[index];
      const taskRef = taskRefs[index];
      const extraTask = {
        id: taskId,
        title,
        deadline,
        done: false,
        doneAt: null,
        note: "",
        photoUrl: "",
      };
      if (current.exists) {
        const existing = current.data();
        if (
          existing.staffId !== member.id ||
          existing.date !== date ||
          !Array.isArray(existing.extraTasks)
        ) {
          throw new functions.https.HttpsError("failed-precondition", "Existing daily checklist is invalid.");
        }
        transaction.update(taskRef, { extraTasks: [...existing.extraTasks, extraTask] });
      } else {
        transaction.create(taskRef, {
          staffId: member.id,
          dutyRole: member.dutyRole || "",
          date,
          tasks: [],
          extraTasks: [extraTask],
          templatesInitialized: false,
        });
      }
    });
  });
  return { assignedCount: targets.length };
});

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

exports.autoMarkAbsentStaff = onSchedule({
  schedule: "15 22 * * *",
  timeZone: "Asia/Kolkata",
  region: "asia-south1",
}, async () => {
  const firestore = admin.firestore();
  const today = getTodayIST();
  const [y, m, d] = today.split("-").map(Number);
  const todayWeekday = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const blockedRoles = new Set(["admin", "owner", "delivery"]);

  const [staffSnapshot, attendanceSnapshot, legacySnapshot, leaveSnapshot] = await Promise.all([
    firestore.collection("staff").get(),
    firestore.collection("attendance").where("date", "==", today).get(),
    firestore.collection("staffAttendance").where("date", "==", today).get(),
    firestore.collection("leaveRequests").where("status", "==", "approved").get(),
  ]);

  const markedStaffIds = new Set();
  attendanceSnapshot.docs.forEach((entry) => {
    const data = entry.data() || {};
    const sid = String(data.staffId || data.uid || "").trim();
    if (sid) markedStaffIds.add(sid);
    const idPrefix = String(entry.id || "").split("_")[0];
    if (idPrefix) markedStaffIds.add(idPrefix);
  });
  legacySnapshot.docs.forEach((entry) => {
    const data = entry.data() || {};
    const sid = String(data.uid || data.staffId || "").trim();
    if (sid) markedStaffIds.add(sid);
  });
  leaveSnapshot.docs.forEach((entry) => {
    const data = entry.data() || {};
    const fromDate = String(data.fromDate || "");
    const toDate = String(data.toDate || "");
    const sid = String(data.staffId || data.uid || "").trim();
    if (sid && fromDate && toDate && fromDate <= today && today <= toDate) {
      markedStaffIds.add(sid);
    }
  });

  const missingMembers = staffSnapshot.docs
    .map((entry) => ({ id: entry.id, ...entry.data() }))
    .filter((member) => {
      const role = String(member.role || "").trim().toLowerCase();
      const name = String(member.name || member.fullName || member.displayName || member.staffName || "").trim();
      const offDay = String(member.weeklyOffDay || "").trim().toLowerCase();
      return member.active !== false
        && Boolean(name)
        && !blockedRoles.has(role)
        && offDay !== todayWeekday
        && !markedStaffIds.has(member.id);
    });

  let createdCount = 0;
  for (let offset = 0; offset < missingMembers.length; offset += 400) {
    const batch = firestore.batch();
    missingMembers.slice(offset, offset + 400).forEach((member) => {
      const ref = firestore.collection("attendance").doc(`${member.id}_${today}`);
      batch.set(ref, {
        staffId: member.id,
        date: today,
        status: "Absent",
        markedBy: "system",
        source: "auto",
        autoAbsent: true,
        createdAt: Date.now(),
      }, { merge: false });
      createdCount += 1;
    });
    await batch.commit();
  }

  console.info("Auto-marked absent staff", { date: today, count: createdCount });
});

exports.setStaffRole = functions.https.onCall(async (data, context) => {
  await requirePhoneAdmin(context.auth);

  const { uid, role } = data || {};
  if (!uid || !["manager", "staff", "waiter", "delivery"].includes(role)) {
    throw new functions.https.HttpsError("invalid-argument", "uid ya role invalid hai");
  }

  const targetUser = await admin.auth().getUser(uid);
  const staffRef = admin.firestore().collection("staff").doc(uid);
  const staffSnap = await staffRef.get();
  if (!staffSnap.exists) {
    throw new functions.https.HttpsError("not-found", "Staff profile pehle banao (naam aur salary ke saath).");
  }
  await admin.auth().setCustomUserClaims(uid, { ...(targetUser.customClaims || {}), role });
  await staffRef.update({ role, updatedAt: Date.now() });

  return { ok: true, uid, role };
});

exports.completeAdminPhoneLogin = functions.https.onCall(async (_data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Login required.");
  }
  const phone = context.auth.token.phone_number;
  const uid = context.auth.uid;
  if (
    !phone ||
    !context.auth.token.firebase ||
    context.auth.token.firebase.sign_in_provider !== "phone"
  ) {
    throw new functions.https.HttpsError("permission-denied", "Verified phone login required.");
  }
  const firestore = admin.firestore();
  const numberRef = firestore.collection("adminPhones").doc(phone);
  const staffRef = firestore.collection("staff").doc(uid);
  let role = "";
  await firestore.runTransaction(async (transaction) => {
    const number = await transaction.get(numberRef);
    if (!number.exists || number.data().active !== true) {
      throw new functions.https.HttpsError("permission-denied", "Not authorized");
    }
    role = String(number.data().role || "admin").toLowerCase();
    if (!["admin", "owner"].includes(role)) {
      throw new functions.https.HttpsError("permission-denied", "Not authorized");
    }
    if (number.data().uid && number.data().uid !== uid) {
      throw new functions.https.HttpsError("permission-denied", "This admin number is already linked to another account.");
    }
    const profile = await transaction.get(staffRef);
    const profileData = profile.exists ? profile.data() : {};
    transaction.set(numberRef, { uid, role, lastLoginAt: Date.now() }, { merge: true });
    transaction.set(staffRef, {
      email: context.auth.token.email || profileData.email || "",
      name: context.auth.token.name || profileData.name || "Admin",
      phone,
      role,
      active: true,
      updatedAt: Date.now(),
    }, { merge: true });
  });

  const authUser = await admin.auth().getUser(uid);
  await admin.auth().setCustomUserClaims(uid, {
    ...(authUser.customClaims || {}),
    role,
    adminPhone: true,
  });
  const appSettingsRef = firestore.collection("settings").doc("appSettings");
  const appSettings = await appSettingsRef.get();
  if (appSettings.exists) {
    await appSettingsRef.update({
      adminPin: admin.firestore.FieldValue.delete(),
      staffPin: admin.firestore.FieldValue.delete(),
      waiterPin: admin.firestore.FieldValue.delete(),
    });
  }
  return { ok: true, role };
});

exports.listAdminNumbers = functions.https.onCall(async (_data, context) => {
  const requester = await requirePhoneAdmin(context.auth);
  if (requester.role !== "owner") {
    throw new functions.https.HttpsError("permission-denied", "Only an owner can manage admin numbers.");
  }
  const snapshot = await admin.firestore().collection("adminPhones").get();
  return {
    numbers: snapshot.docs.map((entry) => {
      const data = entry.data();
      return {
        phone: entry.id,
        role: String(data.role || "admin"),
        active: data.active === true,
      };
    }),
  };
});

exports.manageAdminNumber = functions.https.onCall(async (data, context) => {
  const requester = await requirePhoneAdmin(context.auth);
  if (requester.role !== "owner") {
    throw new functions.https.HttpsError("permission-denied", "Only an owner can manage admin numbers.");
  }
  const action = data && data.action;
  const phone = typeof (data && data.phone) === "string" ? data.phone.trim() : "";
  if (
    !/^\+[1-9]\d{9,14}$/.test(phone) ||
    !["add", "setActive", "remove"].includes(action) ||
    (action === "setActive" && typeof data.active !== "boolean")
  ) {
    throw new functions.https.HttpsError("invalid-argument", "Admin number details are invalid.");
  }
  const firestore = admin.firestore();
  const numberRef = firestore.collection("adminPhones").doc(phone);
  await firestore.runTransaction(async (transaction) => {
    const number = await transaction.get(numberRef);
    if (action === "add") {
      if (number.exists) {
        throw new functions.https.HttpsError("already-exists", "This phone number is already registered.");
      }
      transaction.create(numberRef, {
        active: true,
        role: "admin",
        createdAt: Date.now(),
        createdBy: requester.uid,
      });
      return;
    }
    if (!number.exists) {
      throw new functions.https.HttpsError("not-found", "Admin phone number was not found.");
    }
    const numberData = number.data();
    const shouldDeactivate = action === "remove" || data.active === false;
    let linkedStaffRef = null;
    let linkedStaffSnap = null;
    if (numberData.uid) {
      linkedStaffRef = firestore.collection("staff").doc(numberData.uid);
      linkedStaffSnap = await transaction.get(linkedStaffRef);
    }
    if (numberData.active === true && shouldDeactivate) {
      const allNumbers = await transaction.get(firestore.collection("adminPhones"));
      const activeNumbers = allNumbers.docs.filter((entry) => entry.data().active === true);
      if (activeNumbers.length <= 1) {
        throw new functions.https.HttpsError("failed-precondition", "The last active admin number cannot be disabled or removed.");
      }
      if (String(numberData.role || "").toLowerCase() === "owner") {
        const activeOwners = activeNumbers.filter((entry) => String(entry.data().role || "").toLowerCase() === "owner");
        if (activeOwners.length <= 1) {
          throw new functions.https.HttpsError("failed-precondition", "The last active owner number cannot be disabled or removed.");
        }
      }
    }
    if (action === "remove") transaction.delete(numberRef);
    else transaction.update(numberRef, { active: data.active === true });
    if (linkedStaffRef && linkedStaffSnap?.exists) {
      if (shouldDeactivate) {
        transaction.update(linkedStaffRef, { active: false, updatedAt: Date.now() });
      } else if (data.active === true) {
        transaction.update(linkedStaffRef, { active: true, updatedAt: Date.now() });
      }
    }
  });
  return { ok: true };
});

exports.createStaffAccount = functions.runWith({
  secrets: welcomeEmailSecrets,
}).https.onCall(async (data, context) => {
  let userRecord;
  try {
    if (!context.auth) {
      throw new functions.https.HttpsError("unauthenticated", "Login required");
    }

    await requirePhoneAdmin(context.auth);

    const { email, name, phone, role, monthlySalary, active, shiftId } = data || {};
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const normalizedName = typeof name === "string" ? name.trim() : "";
    const normalizedPhone = typeof phone === "string" ? phone.trim() : "";
    const validRoles = ["manager", "chef", "cashier", "waiter", "delivery", "staff"];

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

exports.setStaffAccountPassword = functions.https.onCall(async (data, context) => {
  const requester = await requirePhoneAdmin(context.auth);
  const uid = data && data.uid;
  const newPassword = data && data.newPassword;
  if (
    typeof uid !== "string" ||
    !uid ||
    typeof newPassword !== "string" ||
    newPassword.length < 6 ||
    newPassword.length > 128
  ) {
    throw new functions.https.HttpsError("invalid-argument", "Account or password is invalid.");
  }
  const staffRef = admin.firestore().collection("staff").doc(uid);
  const staffSnapshot = await staffRef.get();
  const profile = staffSnapshot.exists ? staffSnapshot.data() : null;
  if (!profile || !["staff", "waiter"].includes(String(profile.role || "").toLowerCase())) {
    throw new functions.https.HttpsError("not-found", "Staff or waiter account was not found.");
  }
  if (uid === requester.uid) {
    throw new functions.https.HttpsError("failed-precondition", "Use the account password flow to change your own password.");
  }
  try {
    await admin.auth().updateUser(uid, { password: newPassword });
  } catch (error) {
    if (error?.code === "auth/weak-password") {
      throw toHttpsError(error, "invalid-argument");
    }
    throw toHttpsError(error);
  }
  await staffRef.update({ mustChangePassword: false, passwordChangedAt: Date.now() });
  return { ok: true };
});

exports.setStaffAccountActive = functions.https.onCall(async (data, context) => {
  const requester = await requirePhoneAdmin(context.auth);
  const uid = data && data.uid;
  const active = data && data.active;
  if (typeof uid !== "string" || !uid || typeof active !== "boolean" || uid === requester.uid) {
    throw new functions.https.HttpsError("invalid-argument", "Account status details are invalid.");
  }
  const staffRef = admin.firestore().collection("staff").doc(uid);
  const staffSnapshot = await staffRef.get();
  const profile = staffSnapshot.exists ? staffSnapshot.data() : null;
  if (!profile || !["staff", "waiter"].includes(String(profile.role || "").toLowerCase())) {
    throw new functions.https.HttpsError("not-found", "Staff or waiter account was not found.");
  }
  let authUserExists = true;
  try {
    await admin.auth().getUser(uid);
  } catch (error) {
    if (error?.code === "auth/user-not-found") authUserExists = false;
    else throw toHttpsError(error);
  }
  if (authUserExists && !active) {
    await admin.auth().updateUser(uid, { disabled: true });
    await staffRef.update({ active: false, updatedAt: Date.now() });
  } else {
    await staffRef.update({ active, updatedAt: Date.now() });
    if (authUserExists) await admin.auth().updateUser(uid, { disabled: !active });
  }
  return { ok: true, active };
});

exports.deleteStaffAccount = functions.https.onCall(async (data, context) => {
  const requester = await requirePhoneAdmin(context.auth);
  const uid = data && data.uid;
  if (typeof uid !== "string" || !uid || uid === requester.uid) {
    throw new functions.https.HttpsError("invalid-argument", "Staff account UID is invalid.");
  }
  const staffRef = admin.firestore().collection("staff").doc(uid);
  const staffSnapshot = await staffRef.get();
  const profile = staffSnapshot.exists ? staffSnapshot.data() : null;
  if (!profile || !["staff", "waiter"].includes(String(profile.role || "").toLowerCase())) {
    throw new functions.https.HttpsError("not-found", "Staff or waiter account was not found.");
  }
  try {
    await admin.auth().deleteUser(uid);
  } catch (error) {
    if (error?.code === "auth/user-not-found") {
      console.warn("Deleting staff profile with missing Firebase Auth user", { uid });
    } else {
      throw toHttpsError(error);
    }
  }
  await staffRef.delete();
  return { ok: true };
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
