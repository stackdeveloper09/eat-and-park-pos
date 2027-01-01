import React, { useEffect, useMemo, useRef, useState } from "react";
import { auth, db, functions } from "./firebase";
import { httpsCallable } from "firebase/functions";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import {
  ATTENDANCE_RADIUS_METERS,
  attendanceDayValue,
  calculateSalaryBalance,
  calculateStaffSalary,
  dateRangeInclusive,
  daysInMonth,
  getAdvancePayrollMonth,
  getAttendanceLateFineAmount,
  isAttendanceLate,
  isDateCountedInPayroll,
  isLateFineApplicable,
  isValidDateKey,
  LATE_FINE_PER_DAY,
  normalizeAttendanceRadiusMeters,
  PAYROLL_PAID_DAYS_CAP,
  PEAK_WEEKDAYS,
  RESTAURANT_LOCATION,
  shiftMonthKey,
  suggestWeeklyOffRoster,
  WEEKDAY_OPTIONS,
} from "./lib/staffPayroll";
import {
  attendanceTimestamp,
  autoStatus,
  calculateWorkedMinutes,
  DEFAULT_SHIFTS,
  formatIndiaTime,
  indiaTimeInput,
  getTodayIST,
  indiaMonthKey,
  resolveEffectiveStatus,
  resolveShiftId,
} from "./lib/staffShifts";
import { fetchFirebaseServerTime, getIndiaMinutes } from "./lib/attendanceServerTime";
import { ROLES } from "./lib/roles";
import StaffBillingUpgrades from "./features/StaffBillingUpgrades";
import SalarySlipTools from "./features/SalarySlipTools";
import RentManagement from "./features/RentManagement";
import "./AdminShell.css";

const ATTENDANCE_STATUSES = ["Present", "Half Day", "Late", "Absent", "Paid Leave"];
const NOTIFICATION_RECIPIENT_ROLES = ["chef", "cashier", "waiter", "delivery", "staff"];
const DEFAULT_DUTY_ROLES = [
  { id: "captain", name: "Captain" },
  { id: "waiter", name: "Waiter" },
  { id: "cashier", name: "Cashier" },
  { id: "kitchen", name: "Kitchen" },
  { id: "parcel", name: "Parcel" },
  { id: "helper", name: "Helper" },
];
const DEFAULT_DUTY_TASKS = [
  { dutyRole: "waiter", title: "Table setup", section: "opening" },
  { dutyRole: "waiter", title: "Repeat order back to guest", section: "service" },
  { dutyRole: "waiter", title: "30-minute floor round", section: "service" },
  { dutyRole: "waiter", title: "Clear and reset tables", section: "closing" },
  { dutyRole: "cashier", title: "Count opening cash float", section: "opening" },
  { dutyRole: "cashier", title: "Check bill against order", section: "service" },
  { dutyRole: "cashier", title: "Enter advances and dues", section: "service" },
  { dutyRole: "cashier", title: "Match closing cash", section: "closing" },
  { dutyRole: "captain", title: "Team briefing", section: "opening" },
  { dutyRole: "captain", title: "30-minute floor rounds", section: "service" },
  { dutyRole: "captain", title: "Follow up on KOTs", section: "service" },
  { dutyRole: "captain", title: "Complete daily report", section: "closing" },
];
const TABS = [
  { id: "staff", label: "Staff Management" },
  { id: "dutyTasks", label: "Duty Tasks" },
  { id: "shifts", label: "Shift Settings" },
  { id: "gps", label: "GPS Settings" },
  { id: "advances", label: "Advance Requests" },
  { id: "leaves", label: "Leave Requests" },
  { id: "notifications", label: "Notifications" },
  { id: "payroll", label: "Payroll & Attendance" },
  { id: "rent", label: "Rent Management" },
];

const currentMonthKey = () => indiaMonthKey();

const nextMonthKey = (monthKey) => {
  const [year, month] = monthKey.split("-").map(Number);
  const next = new Date(Date.UTC(year, month, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
};


const formatCurrency = (value) => new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
}).format(value);

const getErrorMessage = (error) => (
  error instanceof Error ? error.message : "Something went wrong. Please try again."
);

function getStaffId(record) {
  const direct = String(record?.staffId || record?.uid || record?.userId || "").trim();
  if (direct) return direct;
  const match = /^(.+)_(\d{4}-\d{2}-\d{2})$/.exec(String(record?.id || ""));
  return match ? match[1] : "";
}

function displayStaffName(member) {
  return String(member?.name || member?.fullName || member?.displayName || member?.staffName || "").trim();
}

function displayStaffFallback(member) {
  const name = displayStaffName(member);
  if (name) return name;
  const fallback = String(member?.email || member?.phone || member?.id || "Unknown").trim();
  return `⚠ Unnamed (${fallback})`;
}

function staffInitials(member) {
  const name = displayStaffName(member) || member?.email || "ST";
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

function dutyRoleIdFromName(name) {
  return String(name || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function defaultTaskId(task) {
  return `default-${task.dutyRole}-${dutyRoleIdFromName(task.title)}`;
}

function staffPhone(member) {
  return String(member?.phone || member?.whatsapp || member?.whatsappNumber || member?.phoneNumber || member?.mobile || "").trim();
}

function staffMonthlySalary(member) {
  const raw = member?.monthlySalary ?? member?.salary ?? member?.monthlySalaryValue;
  if (raw === null || raw === undefined || raw === "") return "";
  const cleaned = typeof raw === "string" ? raw.replace(/[₹,\s]/g, "") : raw;
  if (cleaned === "") return "";
  const numeric = Number(cleaned);
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : "";
}

function resolveMemberMonthlySalary(member, legacyPayrollByStaff) {
  const payrollEntry = legacyPayrollByStaff?.[member.id]
    || (member?.uid ? legacyPayrollByStaff?.[member.uid] : null)
    || (member?.staffId ? legacyPayrollByStaff?.[member.staffId] : null);
  const payrollSalary = staffMonthlySalary(payrollEntry);
  const profileSalary = staffMonthlySalary(member);
  if (payrollSalary !== "" && payrollSalary > 0) return payrollSalary;
  if (profileSalary !== "" && profileSalary > 0) return profileSalary;
  if (payrollSalary !== "") return payrollSalary;
  if (profileSalary !== "") return profileSalary;
  return 0;
}

function staffShiftId(member, shifts = DEFAULT_SHIFTS) {
  return resolveShiftId(member, shifts);
}

function normalizeStaffMember(member, shifts = DEFAULT_SHIFTS) {
  if (!member) return member;
  return {
    ...member,
    name: String(member.name || member.fullName || member.displayName || member.staffName || "").trim(),
    phone: staffPhone(member),
    monthlySalary: staffMonthlySalary(member),
    shiftId: staffShiftId(member, shifts),
  };
}

function derivedCheckOutAt(record, todayIST, serverMinutes) {
  if (!record?.checkInAt) return null;
  if (record.checkOutAt) return record.checkOutAt;
  const eligible = record.date < todayIST
    || (record.date === todayIST && Number.isFinite(serverMinutes) && serverMinutes >= 22 * 60);
  if (!eligible) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(record.date || "")) return null;
  const [year, month, day] = record.date.split("-").map(Number);
  return Timestamp.fromMillis(Date.UTC(year, month - 1, day, 16, 30));
}

function canReceiveStaffNotification(member) {
  return member.active === true
    && NOTIFICATION_RECIPIENT_ROLES.includes(String(member.role || "").toLowerCase());
}

function normalizedAttendanceStatus(record, shift = null) {
  return resolveEffectiveStatus(record, shift);
}

function attendanceSource(record) {
  if (record.source === "leave") return "leave";
  return record.source === "gps" || record.distanceMeters != null || record.action === "present"
    ? "gps"
    : "manual";
}

function normalizeStaffPhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return `+${digits}`;
  return "";
}

function staffWelcomeWhatsAppUrl(member, name, phone) {
  const normalizedPhone = normalizeStaffPhone(phone);
  if (!normalizedPhone) return "";
  const message = [
    `Namaste ${name || member.name || "Staff"}, Eat & Park mein aapka swagat hai.`,
    ...(member.email ? [`Login ID: ${member.email}`] : []),
    "Login link: https://eatndpark.vercel.app/staff",
    member.mustChangePassword === true
      ? "Pehli baar login karne par apna naya password set karna hoga."
      : "Apne existing password se login karein.",
    "- Team Eat & Park",
  ].join("\n");
  return `https://wa.me/${normalizedPhone.replace(/\D/g, "")}?text=${encodeURIComponent(message)}`;
}

export default function Staff({ C, isMobile }) {
  const [activeTab, setActiveTab] = useState("staff");
  const [monthDraft, setMonth] = useState("");
  const month = monthDraft || currentMonthKey();
  const [attendanceToday, setAttendanceToday] = useState("");
  const attendanceDateRef = useRef("");
  const todayIST = attendanceToday || getTodayIST();
  const [attendanceServerMinutes, setAttendanceServerMinutes] = useState(null);
  const [members, setMembers] = useState([]);
  const [dutyRoles, setDutyRoles] = useState([]);
  const [taskTemplates, setTaskTemplates] = useState([]);
  const [dailyTaskRecords, setDailyTaskRecords] = useState([]);
  const [dutyTaskError, setDutyTaskError] = useState("");
  const [dutyRoleDraft, setDutyRoleDraft] = useState("");
  const [dutyRoleNameDrafts, setDutyRoleNameDrafts] = useState({});
  const [templateDraft, setTemplateDraft] = useState({
    dutyRole: "",
    title: "",
    section: "opening",
    requirePhoto: false,
    requireNote: false,
  });
  const [editingTemplateId, setEditingTemplateId] = useState("");
  const [extraTaskDraft, setExtraTaskDraft] = useState({
    targetType: "staff",
    targetId: "",
    title: "",
    date: getTodayIST(),
    deadline: "",
  });
  const [assigningExtraTask, setAssigningExtraTask] = useState(false);
  const [progressDate, setProgressDate] = useState(getTodayIST());
  const dutyRoleSeedAttempted = useRef(false);
  const [shifts, setShifts] = useState(DEFAULT_SHIFTS);
  const [shiftDrafts, setShiftDrafts] = useState(DEFAULT_SHIFTS);
  const [shiftSaveStates, setShiftSaveStates] = useState({});
  const [shiftSettingsLoading, setShiftSettingsLoading] = useState(true);
  const [staffDrafts, setStaffDrafts] = useState({});
  const [staffSaveStates, setStaffSaveStates] = useState({});
  const [addStaffOpen, setAddStaffOpen] = useState(false);
  const [staffSearch, setStaffSearch] = useState("");
  const [staffViewMode, setStaffViewMode] = useState("cards");
  const [payrollSearch, setPayrollSearch] = useState("");
  const [createdStaffCredentials, setCreatedStaffCredentials] = useState(null);
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [paymentMemberId, setPaymentMemberId] = useState("");
  const [paymentForm, setPaymentForm] = useState({
    amount: "",
    date: "",
    note: "",
    carryForward: false,
  });
  const [advanceForm, setAdvanceForm] = useState({
    staffId: "",
    amount: "",
    date: "",
    note: "",
  });
  const [advanceFilterStaff, setAdvanceFilterStaff] = useState("all");
  const [advanceFilterMonth, setAdvanceFilterMonth] = useState(currentMonthKey);
  const [advanceFilterStatus, setAdvanceFilterStatus] = useState("all");
  const advanceHistoryRef = useRef(null);
  const [advanceNoteDrafts, setAdvanceNoteDrafts] = useState({});
  const [advanceAmountDrafts, setAdvanceAmountDrafts] = useState({});
  const [editingAdvance, setEditingAdvance] = useState(null);
  const [inlineSalaryEdit, setInlineSalaryEdit] = useState(null);
  const [editingModalProfile, setEditingModalProfile] = useState(false);
  const [lateFineDraft, setLateFineDraft] = useState("");
  const [offPlannerOpen, setOffPlannerOpen] = useState(false);
  const [suggestedRosterDraft, setSuggestedRosterDraft] = useState(null);
  const pendingAttendanceRef = useRef(null);
  const modalCalendarRef = useRef(null);
  const modalPaymentsRef = useRef(null);
  const modalAdvancesRef = useRef(null);
  const [leaveNoteDrafts, setLeaveNoteDrafts] = useState({});
  const [legacyPayroll, setLegacyPayroll] = useState({});
  const [advanceRequests, setAdvanceRequests] = useState([]);
  const [legacyAdvances, setLegacyAdvances] = useState([]);
  const [salaryPayments, setSalaryPayments] = useState([]);
  const [salaryCarryForwards, setSalaryCarryForwards] = useState([]);
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [staffNotifications, setStaffNotifications] = useState([]);
  const [notificationHistoryLoading, setNotificationHistoryLoading] = useState(true);
  const [notificationMode, setNotificationMode] = useState("single");
  const [notificationSearch, setNotificationSearch] = useState("");
  const [notificationStaffId, setNotificationStaffId] = useState("");
  const [notificationStaffIds, setNotificationStaffIds] = useState([]);
  const [notificationTitle, setNotificationTitle] = useState("");
  const [notificationMessage, setNotificationMessage] = useState("");
  const [notificationType, setNotificationType] = useState("Info");
  const [notificationError, setNotificationError] = useState("");
  const [notificationSuccess, setNotificationSuccess] = useState("");
  const [sendingNotification, setSendingNotification] = useState(false);
  const notificationSendLock = useRef(false);
  const [manualAttendance, setManualAttendance] = useState([]);
  const [pendingApprovalAttendance, setPendingApprovalAttendance] = useState([]);
  const [pendingAttendanceLoading, setPendingAttendanceLoading] = useState(true);
  const [pendingAttendanceError, setPendingAttendanceError] = useState("");
  const [gpsAttendance, setGpsAttendance] = useState([]);
  const [gpsAttendanceLoading, setGpsAttendanceLoading] = useState(true);
  const [manualAttendanceLoading, setManualAttendanceLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [staffLoadError, setStaffLoadError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [newStaff, setNewStaff] = useState({
    accountMode: "create",
    uid: "",
    email: "",
    phone: "",
    name: "",
    role: "staff",
    dutyRole: "",
    monthlySalary: "",
    active: true,
    shiftId: "morning",
  });
  const [gpsForm, setGpsForm] = useState({
    lat: String(RESTAURANT_LOCATION.latitude),
    lng: String(RESTAURANT_LOCATION.longitude),
    radius: String(ATTENDANCE_RADIUS_METERS),
  });
  const [gpsLoading, setGpsLoading] = useState(true);
  const [gpsSaved, setGpsSaved] = useState(null);
  const [gpsAccuracy, setGpsAccuracy] = useState(null);
  const [gpsLocating, setGpsLocating] = useState(false);
  const [gpsError, setGpsError] = useState("");
  const [attendanceForm, setAttendanceForm] = useState({
    staffId: "",
    date: "",
    status: "Present",
    checkInTime: "",
  });

  const currentAdminRole = members.find((member) => member.id === auth.currentUser?.uid)?.role;
  const currentAdminMember = members.find((member) => member.id === auth.currentUser?.uid);
  const canManageDutyTasks = ["admin", "owner"].includes(String(currentAdminRole || "").toLowerCase());
  const canAssignDutyTasks = canManageDutyTasks || currentAdminMember?.dutyRole === "captain";
  const dutyRoleLabels = useMemo(
    () => Object.fromEntries(dutyRoles.map((role) => [role.id, role.name])),
    [dutyRoles],
  );
  const canSendStaffNotifications = currentAdminMember?.active !== false
    && ["admin", "owner", "manager"].includes(String(currentAdminRole || "").toLowerCase());
  const notificationRecipients = useMemo(() => {
    if (notificationMode === "all") return members.filter(canReceiveStaffNotification);
    if (notificationMode === "multiple") {
      const selectedIds = new Set(notificationStaffIds);
      return members.filter((member) => canReceiveStaffNotification(member) && selectedIds.has(member.id));
    }
    return members.filter((member) => canReceiveStaffNotification(member) && member.id === notificationStaffId);
  }, [members, notificationMode, notificationStaffId, notificationStaffIds]);
  const filteredNotificationMembers = useMemo(() => {
    const search = notificationSearch.trim().toLowerCase();
    return members.filter((member) => canReceiveStaffNotification(member) && (
      !search
      || String(member.name || "").toLowerCase().includes(search)
      || String(member.role || "").toLowerCase().includes(search)
      || member.id.toLowerCase().includes(search)
    ));
  }, [members, notificationSearch]);
  const notificationHistory = useMemo(() => {
    const groups = new Map();
    staffNotifications.forEach((notification) => {
      const group = groups.get(notification.batchId) || {
        batchId: notification.batchId,
        title: notification.title,
        message: notification.message,
        type: notification.type,
        fromName: notification.fromName,
        createdAt: notification.createdAt,
        recipients: [],
        readCount: 0,
      };
      const recipient = members.find((member) => member.id === notification.toStaffId);
      group.recipients.push(recipient ? displayStaffName(recipient) : notification.toStaffId);
      if (notification.read === true) group.readCount += 1;
      groups.set(notification.batchId, group);
    });
    return [...groups.values()].sort((a, b) => {
      const time = (value) => typeof value?.toMillis === "function" ? value.toMillis() : Number(value || 0);
      return time(b.createdAt) - time(a.createdAt);
    });
  }, [members, staffNotifications]);
  const canEditShifts = ["admin", "owner"].includes(String(currentAdminRole || "").toLowerCase());
  const whatsappPhone = createdStaffCredentials?.phone
    ? String(createdStaffCredentials.phone).replace(/\D/g, "")
    : "";
  const whatsappMessage = createdStaffCredentials
    ? [
      `Namaste ${createdStaffCredentials.name}, aapka Eat & Park account ban gaya hai.`,
      `Login ID: ${createdStaffCredentials.email}`,
      `Temporary password: ${createdStaffCredentials.temporaryPassword}`,
      "Login link: https://eatndpark.vercel.app/staff",
      "Pehli baar login karne par apna naya password set karna hoga",
    ].join("\n")
    : "";
  const whatsappHref = whatsappPhone
    ? `https://wa.me/${whatsappPhone}?text=${encodeURIComponent(whatsappMessage)}`
    : "";

  useEffect(() => {
    const unsubscribe = onSnapshot(collection(db, "staff"), (snapshot) => {
      const staffList = snapshot.docs
        .map((staffDoc) => normalizeStaffMember({ id: staffDoc.id, ...staffDoc.data() }, shifts))
        .sort((a, b) => {
          const nameA = displayStaffName(a);
          const nameB = displayStaffName(b);
          if (Boolean(nameA) !== Boolean(nameB)) return nameA ? -1 : 1;
          return nameA.localeCompare(nameB) || String(a.id || "").localeCompare(String(b.id || ""));
        });
      setMembers(staffList);
      setAttendanceForm((form) => {
        if (form.staffId) return form;
        const firstActiveMember = staffList.find((member) => member.active !== false && displayStaffName(member));
        return firstActiveMember ? { ...form, staffId: firstActiveMember.id } : form;
      });
      setAdvanceForm((form) => {
        if (form.staffId) return form;
        const firstActiveMember = staffList.find((member) => member.active !== false && displayStaffName(member));
        return firstActiveMember ? { ...form, staffId: firstActiveMember.id } : form;
      });
      setStaffLoadError("");
    }, (error) => {
      console.error("Staff list load failed:", error);
      setStaffLoadError(`Staff list load nahi hui: ${getErrorMessage(error)}. Baaki dashboard data chalta rahega.`);
    });
    return unsubscribe;
  }, [shifts]);

  useEffect(() => {
    const unsubscribe = onSnapshot(collection(db, "dutyRoles"), (snapshot) => {
      const roles = snapshot.docs
        .map((entry) => ({ id: entry.id, ...entry.data() }))
        .sort((a, b) => Number(a.order || 0) - Number(b.order || 0) || String(a.name || "").localeCompare(String(b.name || "")));
      setDutyRoles(roles);
      setDutyTaskError("");
      if (!roles.length && canManageDutyTasks && !dutyRoleSeedAttempted.current) {
        dutyRoleSeedAttempted.current = true;
        const batch = writeBatch(db);
        DEFAULT_DUTY_ROLES.forEach((role, index) => {
          batch.set(doc(db, "dutyRoles", role.id), {
            name: role.name,
            active: true,
            order: index,
            createdAt: Date.now(),
          });
        });
        batch.commit().catch((error) => {
          console.error("Default duty roles seed failed:", error);
          setDutyTaskError(`Default duty roles save nahi hue: ${getErrorMessage(error)}`);
        });
      }
    }, (error) => {
      console.error("Duty roles load failed:", error);
      setDutyTaskError(`Duty roles load nahi hue: ${getErrorMessage(error)}`);
    });
    return unsubscribe;
  }, [canManageDutyTasks]);

  useEffect(() => {
    const unsubscribe = onSnapshot(collection(db, "taskTemplates"), (snapshot) => {
      setTaskTemplates(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))
        .sort((a, b) => String(a.dutyRole).localeCompare(String(b.dutyRole)) || Number(a.order || 0) - Number(b.order || 0)));
      setDutyTaskError("");
    }, (error) => {
      console.error("Duty task templates load failed:", error);
      setDutyTaskError(`Duty task templates load nahi hue: ${getErrorMessage(error)}`);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!canManageDutyTasks) {
      setDailyTaskRecords([]);
      return undefined;
    }
    const records = {
      month: new Map(),
      selectedDate: new Map(),
    };
    const publishRecords = () => {
      const merged = new Map(records.month);
      records.selectedDate.forEach((record, id) => merged.set(id, record));
      setDailyTaskRecords([...merged.values()]);
      setDutyTaskError("");
    };
    const handleSnapshot = (source, snapshot) => {
      records[source].clear();
      snapshot.docs.forEach((entry) => {
        records[source].set(entry.id, { id: entry.id, ...entry.data() });
      });
      publishRecords();
    };
    const handleError = (error) => {
      console.error("Daily duty tasks load failed:", error);
      setDutyTaskError(`Daily duty task progress load nahi hua: ${getErrorMessage(error)}`);
    };
    const monthQuery = query(
      collection(db, "dailyTasks"),
      where("date", ">=", `${month}-01`),
      where("date", "<", `${nextMonthKey(month)}-01`),
    );
    const unsubscribeMonth = onSnapshot(monthQuery, (snapshot) => {
      handleSnapshot("month", snapshot);
    }, handleError);
    const unsubscribeSelectedDate = progressDate.startsWith(`${month}-`)
      ? () => {}
      : onSnapshot(
        query(collection(db, "dailyTasks"), where("date", "==", progressDate)),
        (snapshot) => handleSnapshot("selectedDate", snapshot),
        handleError,
      );
    return () => {
      unsubscribeMonth();
      unsubscribeSelectedDate();
    };
  }, [canManageDutyTasks, month, progressDate]);

  useEffect(() => {
    if (!templateDraft.dutyRole) {
      const activeRole = dutyRoles.find((role) => role.active !== false);
      if (activeRole) setTemplateDraft((current) => ({ ...current, dutyRole: activeRole.id }));
    }
  }, [dutyRoles, templateDraft.dutyRole]);

  useEffect(() => {
    if (!canSendStaffNotifications) {
      setStaffNotifications([]);
      setNotificationHistoryLoading(false);
      return undefined;
    }
    setNotificationHistoryLoading(true);
    const unsubscribe = onSnapshot(
      query(collection(db, "staffNotifications"), orderBy("createdAt", "desc")),
      (snapshot) => {
        setStaffNotifications(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        setNotificationHistoryLoading(false);
        setLoadError("");
      },
      (error) => {
        console.error("Staff notification history load failed:", error);
        setNotificationHistoryLoading(false);
        setLoadError(`Notification history load nahi hui: ${getErrorMessage(error)}`);
      },
    );
    return unsubscribe;
  }, [canSendStaffNotifications]);

  useEffect(() => {
    const shiftsRef = doc(db, "settings", "shifts");
    const unsubscribe = onSnapshot(shiftsRef, (snapshot) => {
      if (snapshot.exists()) {
        const savedShifts = snapshot.data()?.shifts;
        if (!savedShifts || typeof savedShifts !== "object") {
          setLoadError("Shift settings ka format invalid hai.");
          setShiftSettingsLoading(false);
          return;
        }
        setShifts(savedShifts);
        setShiftDrafts(savedShifts);
      } else {
        setShifts(DEFAULT_SHIFTS);
        setShiftDrafts(DEFAULT_SHIFTS);
        if (canEditShifts) {
          setDoc(shiftsRef, { shifts: DEFAULT_SHIFTS }).catch((error) => {
            console.error("Default shift settings seed failed:", error);
            setLoadError(`Default shifts save nahi hue: ${getErrorMessage(error)}`);
          });
        }
      }
      setShiftSettingsLoading(false);
    }, (error) => {
      console.error("Shift settings load failed:", error);
      setLoadError(`Shift settings load nahi hui: ${getErrorMessage(error)}`);
      setShiftSettingsLoading(false);
    });
    return unsubscribe;
  }, [canEditShifts]);

  useEffect(() => {
    const unsubscribe = onSnapshot(collection(db, "staffPayroll"), (snapshot) => {
      const payrollMap = {};
      snapshot.docs.forEach((payrollDoc) => {
        const data = payrollDoc.data();
        payrollMap[payrollDoc.id] = data;
        const altId = String(data?.uid || data?.staffId || "").trim();
        if (altId && !payrollMap[altId]) payrollMap[altId] = data;
      });
      setLegacyPayroll(payrollMap);
    }, (error) => {
      console.error("Legacy staff payroll load failed:", error);
      setLoadError(`Payroll data load nahi hua: ${getErrorMessage(error)}`);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const unsubscribeRequests = onSnapshot(collection(db, "advances"), (snapshot) => {
      setAdvanceRequests(snapshot.docs.map((entry) => {
        const data = entry.data();
        return {
          id: entry.id,
          ...data,
          collectionName: "advances",
          source: data.source || "request",
        };
      }));
    }, (error) => {
      console.error("Advance requests load failed:", error);
      setLoadError(`Advance requests load nahi hui: ${getErrorMessage(error)}`);
    });
    const unsubscribeLegacy = onSnapshot(collection(db, "staffAdvances"), (snapshot) => {
      setLegacyAdvances(snapshot.docs.map((entry) => {
        const data = entry.data();
        return {
          id: entry.id,
          ...data,
          collectionName: "staffAdvances",
          source: data.source || "request",
        };
      }));
    }, (error) => {
      console.error("Legacy staff advances load failed:", error);
      setLoadError(`Payroll advances load nahi hui: ${getErrorMessage(error)}`);
    });
    const unsubscribePayments = onSnapshot(collection(db, "salaryPayments"), (snapshot) => {
      setSalaryPayments(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
    }, (error) => {
      console.error("Salary payments load failed:", error);
      setLoadError(`Salary payments load nahi hui: ${getErrorMessage(error)}`);
    });
    const unsubscribeCarryForwards = onSnapshot(collection(db, "salaryCarryForwards"), (snapshot) => {
      setSalaryCarryForwards(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
    }, (error) => {
      console.error("Salary carry-forward load failed:", error);
      setLoadError(`Carry-forward balances load nahi hue: ${getErrorMessage(error)}`);
    });
    const unsubscribeLeaves = onSnapshot(collection(db, "leaveRequests"), (snapshot) => {
      setLeaveRequests(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
    }, (error) => {
      console.error("Leave requests load failed:", error);
      setLoadError(`Leave requests load nahi hui: ${getErrorMessage(error)}`);
    });
    return () => {
      unsubscribeRequests();
      unsubscribeLegacy();
      unsubscribePayments();
      unsubscribeCarryForwards();
      unsubscribeLeaves();
    };
  }, []);

  useEffect(() => {
    const unsubscribe = onSnapshot(doc(db, "settings", "restaurant"), (snapshot) => {
      if (snapshot.exists()) {
        const settings = snapshot.data();
        setGpsForm({
          lat: String(settings.lat),
          lng: String(settings.lng),
          radius: String(normalizeAttendanceRadiusMeters(settings.radius)),
        });
        setGpsSaved({ lat: settings.lat, lng: settings.lng });
      }
      setGpsLoading(false);
    }, (error) => {
      console.error("Restaurant GPS settings load failed:", error);
      setLoadError(`GPS settings load nahi hui: ${getErrorMessage(error)}`);
      setGpsLoading(false);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const startDate = `${month}-01`;
    const endDate = `${nextMonthKey(month)}-01`;
    const attendanceQuery = query(
      collection(db, "attendance"),
      where("date", ">=", startDate),
      where("date", "<", endDate),
    );
    const gpsQuery = query(
      collection(db, "staffAttendance"),
      where("date", ">=", startDate),
      where("date", "<", endDate),
    );
    const unsubscribeManual = onSnapshot(attendanceQuery, (snapshot) => {
      setManualAttendance(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
      setManualAttendanceLoading(false);
    }, (error) => {
      console.error("Monthly manual attendance load failed:", error);
      setLoadError(`Monthly attendance load nahi hui: ${getErrorMessage(error)}`);
      setManualAttendanceLoading(false);
    });
    const unsubscribeGps = onSnapshot(gpsQuery, (snapshot) => {
      setGpsAttendance(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data(), source: "gps" })));
      setGpsAttendanceLoading(false);
    }, (error) => {
      console.error("Monthly GPS attendance load failed:", error);
      setLoadError(`Monthly GPS attendance load nahi hui: ${getErrorMessage(error)}`);
      setGpsAttendanceLoading(false);
    });
    return () => {
      unsubscribeManual();
      unsubscribeGps();
    };
  }, [month]);

  useEffect(() => {
    const refreshDate = () => {
      const nextDate = getTodayIST();
      const previousDate = attendanceDateRef.current;
      attendanceDateRef.current = nextDate;
      setAttendanceToday(nextDate);
      if (previousDate && previousDate !== nextDate) {
        setAttendanceForm((form) => form.date === previousDate ? { ...form, date: nextDate } : form);
        setPaymentForm((form) => form.date === previousDate ? { ...form, date: nextDate } : form);
        setAdvanceForm((form) => form.date === previousDate ? { ...form, date: nextDate } : form);
      }
    };
    refreshDate();
    const timer = window.setInterval(refreshDate, 30000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refreshDate();
    };
    window.addEventListener("focus", refreshDate);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshDate);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (!monthDraft) setMonth(currentMonthKey());
    if (!attendanceForm.date) {
      setAttendanceForm((form) => ({ ...form, date: todayIST }));
    }
    if (!paymentForm.date) setPaymentForm((form) => ({ ...form, date: todayIST }));
    if (!advanceForm.date) setAdvanceForm((form) => ({ ...form, date: todayIST }));
  }, [advanceForm.date, attendanceForm.date, monthDraft, paymentForm.date, todayIST]);

  useEffect(() => {
    if (currentAdminMember?.active === false
      || !["admin", "owner", "manager"].includes(String(currentAdminRole || "").toLowerCase())) {
      setPendingApprovalAttendance([]);
      setPendingAttendanceLoading(false);
      return undefined;
    }
    setPendingAttendanceLoading(true);
    setPendingAttendanceError("");

    let fallbackUnsubscribe = null;
    const unsubscribe = onSnapshot(
      query(collection(db, "attendance"), where("status", "==", "pending_approval"), orderBy("date", "desc")),
      (snapshot) => {
        setPendingApprovalAttendance(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))
          .sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))));
        setPendingAttendanceError("");
        setPendingAttendanceLoading(false);
      },
      (error) => {
        console.warn("Pending attendance indexed query failed; trying client-sorted fallback:", error);
        fallbackUnsubscribe = onSnapshot(
          query(collection(db, "attendance"), where("status", "==", "pending_approval")),
          (fallbackSnapshot) => {
            setPendingApprovalAttendance(fallbackSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))
              .sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))));
            setPendingAttendanceError("Index deploy ho raha hai. Pending list temporary client sorting se load hui.");
            setPendingAttendanceLoading(false);
          },
          (fallbackError) => {
            console.error("Pending attendance fallback load failed:", fallbackError);
            setPendingApprovalAttendance([]);
            setPendingAttendanceError("Pending approval list abhi load nahi hui. Firestore rules ya network check karke dobara try karein.");
            setPendingAttendanceLoading(false);
          },
        );
      },
    );

    return () => {
      unsubscribe();
      fallbackUnsubscribe?.();
    };
  }, [currentAdminMember?.active, currentAdminRole]);

  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid
      || currentAdminMember?.active === false
      || !["admin", "owner", "manager"].includes(String(currentAdminRole || "").toLowerCase())) {
      setAttendanceServerMinutes(null);
      return undefined;
    }
    let active = true;
    const synchronize = async () => {
      try {
        const timestamp = await fetchFirebaseServerTime(uid);
        if (active) setAttendanceServerMinutes(getIndiaMinutes(timestamp));
      } catch (error) {
        console.warn("Attendance server time unavailable; derived auto-checkout will use date-only state.", error);
        if (active) setAttendanceServerMinutes(null);
      }
    };
    void synchronize();
    const timer = window.setInterval(() => void synchronize(), 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [currentAdminMember?.active, currentAdminRole]);

  const activeMembers = useMemo(
    () => members.filter((member) => member.active !== false),
    [members],
  );
  const membersById = useMemo(
    () => new Map(members.map((member) => [member.id, member])),
    [members],
  );
  const resolveCanonicalStaffId = useMemo(() => {
    const aliasToMemberId = new Map();
    members.forEach((member) => {
      aliasToMemberId.set(member.id, member.id);
      [member.uid, member.staffId, member.authUid].forEach((alias) => {
        const trimmed = String(alias || "").trim();
        if (trimmed && !aliasToMemberId.has(trimmed)) aliasToMemberId.set(trimmed, member.id);
      });
    });
    return (rawId) => {
      const key = String(rawId || "").trim();
      return aliasToMemberId.get(key) || key;
    };
  }, [members]);

  const allAttendanceRecords = useMemo(() => {
    const recordsByStaffDate = new Map();
    [...gpsAttendance, ...manualAttendance].forEach((record) => {
      const rawStaffId = getStaffId(record);
      const staffId = resolveCanonicalStaffId(rawStaffId);
      if (!staffId || !record.date) return;
      const key = `${staffId}_${record.date}`;
      const member = membersById.get(staffId);
      const shift = shifts[record.shiftId] || shifts[member?.shiftId] || null;
      const status = normalizedAttendanceStatus(record, shift);
      if (!status) return;
      const late = isAttendanceLate({ ...record, status }, shift);
      const lateFineApplicable = isLateFineApplicable({ ...record, status, late }, shift);
      const effectiveLateFineAmount = getAttendanceLateFineAmount({ ...record, status, late }, shift);
      const normalized = {
        ...record,
        staffId,
        status,
        source: attendanceSource(record),
        late,
        lateFineApplicable,
        effectiveLateFineAmount,
        effectiveCheckOutAt: derivedCheckOutAt(record, todayIST, attendanceServerMinutes),
      };
      const current = recordsByStaffDate.get(key);
      const sourcePriority = { gps: 0, manual: 1, leave: 2 };
      const currentIsCanonical = current?.id === `${staffId}_${record.date}`;
      const normalizedIsCanonical = normalized.id === `${staffId}_${record.date}`;
      if (!current
        || (normalized.source === current.source && normalizedIsCanonical && !currentIsCanonical)
        || sourcePriority[normalized.source] > sourcePriority[current.source]) {
        recordsByStaffDate.set(key, normalized);
      }
    });
    return recordsByStaffDate;
  }, [attendanceServerMinutes, gpsAttendance, manualAttendance, membersById, resolveCanonicalStaffId, shifts, todayIST]);

  const attendanceStatsByStaff = useMemo(() => {
    const stats = new Map();
    allAttendanceRecords.forEach((record) => {
      if (!record.date?.startsWith(`${month}-`)) return;
      if (!isDateCountedInPayroll(record.date)) return;
      const staffId = resolveCanonicalStaffId(getStaffId(record));
      const current = stats.get(staffId) || {
        presentDays: 0,
        paidLeaveDays: 0,
        lateDays: 0,
        lateFineDays: 0,
        lateFineAmount: 0,
        pendingApprovalDays: 0,
      };
      if (record.status === "Pending approval") current.pendingApprovalDays += 1;
      else if (record.status === "Paid Leave") current.paidLeaveDays += 1;
      else current.presentDays += attendanceDayValue(record.status);
      if (record.late) current.lateDays += 1;
      const dayFine = Number(record.effectiveLateFineAmount || 0);
      if (dayFine > 0) {
        current.lateFineDays += 1;
        current.lateFineAmount += dayFine;
      }
      stats.set(staffId, current);
    });
    return stats;
  }, [allAttendanceRecords, month, resolveCanonicalStaffId]);

  const attendanceMonthlySummary = useMemo(() => {
    const summary = { present: 0, halfDay: 0, absent: 0, leave: 0, late: 0, pending: 0 };
    allAttendanceRecords.forEach((record) => {
      if (!record.date?.startsWith(`${month}-`)) return;
      if (record.status === "Present") summary.present += 1;
      else if (record.status === "Half Day") summary.halfDay += 1;
      else if (record.status === "Absent") summary.absent += 1;
      else if (record.status === "Paid Leave") summary.leave += 1;
      else if (record.status === "Pending approval") summary.pending += 1;
      if (record.late) summary.late += 1;
    });
    return summary;
  }, [allAttendanceRecords, month]);

  const approvedAdvanceTotals = useMemo(() => {
    const totals = new Map();
    [...advanceRequests, ...legacyAdvances].forEach((advance) => {
      const staffId = resolveCanonicalStaffId(getStaffId(advance));
      const amount = Number(advance.amount);
      if (!staffId
        || String(advance.status || "").toLowerCase() !== "approved"
        || getAdvancePayrollMonth(advance) !== month
        || !Number.isFinite(amount)
        || amount < 0) return;
      totals.set(staffId, (totals.get(staffId) || 0) + amount);
    });
    return totals;
  }, [advanceRequests, legacyAdvances, month, resolveCanonicalStaffId]);

  const approvedAdvancesByStaff = useMemo(() => {
    const advancesByStaff = new Map();
    [...advanceRequests, ...legacyAdvances].forEach((advance) => {
      const staffId = resolveCanonicalStaffId(getStaffId(advance));
      if (!staffId
        || String(advance.status || "").toLowerCase() !== "approved"
        || getAdvancePayrollMonth(advance) !== month) return;
      const list = advancesByStaff.get(staffId) || [];
      list.push(advance);
      advancesByStaff.set(staffId, list);
    });
    advancesByStaff.forEach((list) => list.sort((a, b) => {
      const dateA = a.date || getAdvancePayrollMonth(a);
      const dateB = b.date || getAdvancePayrollMonth(b);
      return String(dateB).localeCompare(String(dateA));
    }));
    return advancesByStaff;
  }, [advanceRequests, legacyAdvances, month, resolveCanonicalStaffId]);

  const payrollMembers = useMemo(() => members.filter((member) => {
    const monthlySalary = resolveMemberMonthlySalary(member, legacyPayroll);
    const hasActivity = attendanceStatsByStaff.has(member.id)
      || approvedAdvanceTotals.has(member.id)
      || salaryPayments.some((payment) => resolveCanonicalStaffId(getStaffId(payment)) === member.id && payment.month === month)
      || salaryCarryForwards.some((entry) => resolveCanonicalStaffId(getStaffId(entry)) === member.id && entry.month === month);
    if (member.active === false) return hasActivity;
    if (monthlySalary > 0 || hasActivity) return true;
    if (!displayStaffName(member)) return false;
    return !["admin", "owner"].includes(String(member.role || "").toLowerCase());
  }), [
    attendanceStatsByStaff,
    approvedAdvanceTotals,
    legacyPayroll,
    members,
    month,
    resolveCanonicalStaffId,
    salaryCarryForwards,
    salaryPayments,
  ]);
  const hiddenUnnamedCount = useMemo(() => members.filter((member) => {
    if (member.active === false || displayStaffName(member)) return false;
    const monthlySalary = resolveMemberMonthlySalary(member, legacyPayroll);
    const hasActivity = attendanceStatsByStaff.has(member.id)
      || approvedAdvanceTotals.has(member.id)
      || salaryPayments.some((payment) => resolveCanonicalStaffId(getStaffId(payment)) === member.id && payment.month === month)
      || salaryCarryForwards.some((entry) => resolveCanonicalStaffId(getStaffId(entry)) === member.id && entry.month === month);
    return monthlySalary <= 0 && !hasActivity;
  }).length, [
    attendanceStatsByStaff,
    approvedAdvanceTotals,
    legacyPayroll,
    members,
    month,
    resolveCanonicalStaffId,
    salaryCarryForwards,
    salaryPayments,
  ]);
  const selectedMember = members.find((member) => member.id === selectedMemberId) || null;

  const allAdvances = useMemo(
    () => [...advanceRequests, ...legacyAdvances],
    [advanceRequests, legacyAdvances],
  );
  const payrollRows = useMemo(() => payrollMembers.map((member) => {
    const stats = attendanceStatsByStaff.get(member.id) || {
      presentDays: 0,
      paidLeaveDays: 0,
      lateDays: 0,
      lateFineDays: 0,
      lateFineAmount: 0,
    };
    const approvedAdvance = approvedAdvanceTotals.get(member.id) || 0;
    const monthlySalary = resolveMemberMonthlySalary(member, legacyPayroll);
    const salary = calculateStaffSalary({
      monthlySalary,
      presentDays: stats.presentDays,
      paidLeaveDays: stats.paidLeaveDays,
      lateFineDays: stats.lateFineDays || 0,
      lateFineAmountOverride: stats.lateFineAmount || 0,
      totalApprovedAdvance: approvedAdvance,
      daysInPayPeriod: daysInMonth(month),
    });
    const carryForwardIn = salaryCarryForwards
      .filter((entry) => resolveCanonicalStaffId(getStaffId(entry)) === member.id
        && entry.month === month
        && String(entry.status || "active").toLowerCase() === "active")
      .reduce((total, entry) => total + Number(entry.amount || 0), 0);
    const paid = salaryPayments
      .filter((payment) => resolveCanonicalStaffId(getStaffId(payment)) === member.id
        && payment.month === month
        && String(payment.status || "paid").toLowerCase() !== "cancelled")
      .reduce((total, payment) => total + Number(payment.amount || 0), 0);
    const payable = Math.round(salary.finalPayable + carryForwardIn);
    const { balanceDue } = calculateSalaryBalance(payable, paid);
    return {
      member,
      monthlySalary,
      stats,
      salary,
      approvedAdvance,
      carryForwardIn,
      payable,
      paid,
      balanceDue,
      status: balanceDue === 0 ? "Paid" : paid > 0 ? "Partial" : "Unpaid",
    };
  }), [
    attendanceStatsByStaff,
    approvedAdvanceTotals,
    legacyPayroll,
    month,
    payrollMembers,
    resolveCanonicalStaffId,
    salaryCarryForwards,
    salaryPayments,
  ]);
  const payrollSummary = useMemo(() => payrollRows.reduce((summary, row) => ({
    gross: summary.gross + row.salary.grossSalary,
    lateFine: summary.lateFine + row.salary.lateFineAmount,
    advances: summary.advances + row.approvedAdvance,
    paid: summary.paid + row.paid,
    payable: summary.payable + row.balanceDue,
  }), { gross: 0, lateFine: 0, advances: 0, paid: 0, payable: 0 }), [payrollRows]);
  const taskProgressByStaff = useMemo(() => {
    const records = new Map();
    dailyTaskRecords.filter((record) => record.date === progressDate)
      .forEach((record) => records.set(record.staffId, record));
    return records;
  }, [dailyTaskRecords, progressDate]);
  const monthlyTaskProgressByStaff = useMemo(() => {
    const progress = new Map();
    dailyTaskRecords.filter((record) => (
      String(record.date || "").startsWith(month)
      && record.date <= todayIST
    ))
      .forEach((record) => {
        const tasks = [...(record.tasks || []), ...(record.extraTasks || [])];
        const row = progress.get(record.staffId) || { done: 0, total: 0 };
        row.total += tasks.length;
        row.done += tasks.filter((task) => task.done === true).length;
        progress.set(record.staffId, row);
      });
    return progress;
  }, [dailyTaskRecords, month, todayIST]);

  const advanceHistory = useMemo(() => allAdvances.filter((advance) => (
    (advanceFilterStaff === "all" || resolveCanonicalStaffId(getStaffId(advance)) === advanceFilterStaff)
    && (advanceFilterMonth === "all" || getAdvancePayrollMonth(advance) === advanceFilterMonth)
    && (advanceFilterStatus === "all" || String(advance.status || "Pending").toLowerCase() === advanceFilterStatus.toLowerCase())
  )).sort((a, b) => String(b.date || getAdvancePayrollMonth(b)).localeCompare(String(a.date || getAdvancePayrollMonth(a)))), [
    advanceFilterMonth,
    advanceFilterStaff,
    advanceFilterStatus,
    allAdvances,
    resolveCanonicalStaffId,
  ]);
  const advanceHistoryTotal = useMemo(
    () => advanceHistory.reduce((sum, advance) => {
      const amount = Number(advance.amount || 0);
      return Number.isFinite(amount) ? sum + amount : sum;
    }, 0),
    [advanceHistory],
  );
  const approvedAdvanceSummary = useMemo(() => {
    const byStaff = new Map();
    const seenNamesByStaff = new Map();
    allAdvances.forEach((advance) => {
      const staffId = resolveCanonicalStaffId(getStaffId(advance));
      if (!staffId) return;
      const rawName = String(advance.staffName || advance.name || "").trim();
      if (rawName) {
        const names = seenNamesByStaff.get(staffId) || new Set();
        names.add(rawName);
        seenNamesByStaff.set(staffId, names);
      }
      if (String(advance.status || "").toLowerCase() !== "approved") return;
      const amount = Number(advance.amount || 0);
      if (!Number.isFinite(amount) || amount < 0) return;
      const current = byStaff.get(staffId) || { month: 0, overall: 0 };
      current.overall += amount;
      if (getAdvancePayrollMonth(advance) === month) current.month += amount;
      byStaff.set(staffId, current);
    });
    return {
      byStaff,
      seenNamesByStaff,
      month: [...byStaff.values()].reduce((total, entry) => total + entry.month, 0),
      overall: [...byStaff.values()].reduce((total, entry) => total + entry.overall, 0),
    };
  }, [allAdvances, month, resolveCanonicalStaffId]);
  const viewStaffAdvanceBreakdown = (staffId) => {
    setAdvanceFilterStaff(staffId);
    setAdvanceFilterMonth("all");
    setAdvanceFilterStatus("Approved");
    window.setTimeout(() => {
      advanceHistoryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  };

  const pendingRequests = useMemo(
    () => allAdvances
      .filter((advance) => String(advance.status || "").toLowerCase() === "pending")
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)),
    [allAdvances],
  );

  const reportError = (context, error) => {
    console.error(`${context}:`, error);
    const message = `${context}: ${getErrorMessage(error)}`;
    setActionError(message);
    window.alert(message);
  };

  const handleAddStaff = async (event) => {
    event.preventDefault();
    setActionError("");
    setCreatedStaffCredentials(null);
    const uid = newStaff.uid.trim();
    const email = newStaff.email.trim().toLowerCase();
    const name = newStaff.name.trim();
    const phone = normalizeStaffPhone(newStaff.phone);
    const monthlySalary = newStaff.monthlySalary.trim() ? Number(newStaff.monthlySalary) : NaN;
    const validRole = ROLES.some((role) => role.value === newStaff.role);
    if (
      !name ||
      (newStaff.accountMode === "create" && !phone) ||
      !validRole ||
      !Number.isFinite(monthlySalary) ||
      monthlySalary < 0 ||
      (newStaff.accountMode === "create"
        ? !email
        : !uid)
    ) {
      setActionError(newStaff.accountMode === "create"
        ? "Name, role, valid salary, email, aur sahi WhatsApp number bharein."
        : "Name, role, valid salary, aur existing Auth UID sahi bharein.");
      return;
    }
    setBusyId("add-staff");
    try {
      if (newStaff.accountMode === "create") {
        const response = await httpsCallable(functions, "createStaffAccount")({
          email,
          name,
          phone,
          role: newStaff.role,
          monthlySalary,
          active: newStaff.active,
          shiftId: newStaff.shiftId || "",
          dutyRole: newStaff.dutyRole || "",
        });
        setCreatedStaffCredentials(response.data);
        try {
          await updateDoc(doc(db, "staff", response.data.uid), { dutyRole: newStaff.dutyRole || "" });
        } catch (error) {
          console.error("New staff duty role save failed:", error);
          setActionError(`Staff account ban gaya, lekin duty role save nahi hua: ${getErrorMessage(error)}`);
          return;
        }
        if (!response.data.emailSent) {
          setActionError("Account ban gaya, email nahi gaya, WhatsApp wala button use karo.");
        }
      } else {
        await runTransaction(db, async (transaction) => {
          const staffRef = doc(db, "staff", uid);
          if ((await transaction.get(staffRef)).exists()) {
            throw new Error("Is Auth UID ka staff profile pehle se maujood hai.");
          }
          transaction.set(staffRef, {
            name,
            role: newStaff.role,
            dutyRole: newStaff.dutyRole || "",
            monthlySalary,
            active: newStaff.active,
            shiftId: newStaff.shiftId || "",
          });
        });
      }
      setNewStaff({
        accountMode: "create",
        uid: "",
        email: "",
        phone: "",
        name: "",
        role: "staff",
        dutyRole: "",
        monthlySalary: "",
        active: true,
        shiftId: "morning",
      });
      setAddStaffOpen(false);
    } catch (error) {
      const message = error?.code === "functions/not-found"
        ? "createStaffAccount Cloud Function deploy karein, phir dobara try karein."
        : getErrorMessage(error);
      setActionError(`Staff member add nahi hua: ${message}`);
      console.error("Staff member add failed:", error);
    } finally {
      setBusyId("");
    }
  };

  const handleSendStaffNotification = async (event) => {
    event.preventDefault();
    if (notificationSendLock.current) return;
    const title = notificationTitle.trim();
    const message = notificationMessage.trim();
    const recipients = notificationRecipients;
    const adminUid = auth.currentUser?.uid;
    const sender = members.find((member) => member.id === adminUid);
    if (!adminUid || !canSendStaffNotifications || !sender) {
      setNotificationError("Sirf active admin, owner, ya manager notification bhej sakte hain.");
      return;
    }
    if (!recipients.length) {
      setNotificationError("Kam se kam ek active staff select karein.");
      return;
    }
    if (recipients.length > 500) {
      setNotificationError("Ek baar mein zyada se zyada 500 staff ko bhej sakte hain.");
      return;
    }
    if (title.length < 1 || title.length > 60 || message.length < 1 || message.length > 300) {
      setNotificationError("Title 1–60 aur message 1–300 characters ka hona chahiye.");
      return;
    }
    if (!window.confirm(`${recipients.length} staff ko notification bheja jayega. Continue?`)) return;

    notificationSendLock.current = true;
    setSendingNotification(true);
    setNotificationError("");
    setNotificationSuccess("");
    try {
      const batchId = doc(collection(db, "staffNotifications")).id;
      const batch = writeBatch(db);
      recipients.forEach((member) => {
        batch.set(doc(collection(db, "staffNotifications")), {
          toStaffId: member.id,
          title,
          message,
          type: notificationType,
          fromId: adminUid,
          fromName: displayStaffName(sender),
          createdAt: serverTimestamp(),
          expiresAt: Timestamp.fromMillis(Date.now() + 60 * 24 * 60 * 60 * 1000),
          read: false,
          readAt: null,
          batchId,
        });
      });
      await batch.commit();
      setNotificationSuccess(`Notification ${recipients.length} staff ko bhej diya.`);
      setNotificationTitle("");
      setNotificationMessage("");
      setNotificationStaffId("");
      setNotificationStaffIds([]);
    } catch (error) {
      console.error("Staff notification send failed:", error);
      setNotificationError(`Notification nahi bheja gaya: ${getErrorMessage(error)}`);
    } finally {
      notificationSendLock.current = false;
      setSendingNotification(false);
    }
  };

  const handleSaveGps = async (event) => {
    event.preventDefault();
    setActionError("");
    setGpsError("");
    const lat = Number(gpsForm.lat);
    const lng = Number(gpsForm.lng);
    const radius = normalizeAttendanceRadiusMeters(gpsForm.radius);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90
      || !Number.isFinite(lng) || lng < -180 || lng > 180
      || !Number.isFinite(radius) || radius <= 0 || radius > 10000) {
      setGpsError("Valid latitude, longitude aur radius (1–10,000 meters) enter karein.");
      return;
    }
    setBusyId("gps");
    try {
      await setDoc(doc(db, "settings", "restaurant"), { lat, lng, radius }, { merge: true });
      setGpsSaved({ lat, lng });
    } catch (error) {
      setGpsError(`GPS settings save nahi hui: ${getErrorMessage(error)}`);
      console.error("GPS settings save failed:", error);
    } finally {
      setBusyId("");
    }
  };

  const handleUseCurrentLocation = () => {
    setGpsError("");
    setGpsAccuracy(null);
    if (!window.isSecureContext && !["localhost", "127.0.0.1"].includes(window.location.hostname)) {
      setGpsError("Location ke liye HTTPS connection zaroori hai. Secure URL par app kholkar dobara try karein.");
      return;
    }
    if (!navigator.geolocation) {
      setGpsError("Is browser mein location service available nahi hai.");
      return;
    }
    setGpsLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setGpsForm((form) => ({
          ...form,
          lat: String(coords.latitude),
          lng: String(coords.longitude),
        }));
        setGpsAccuracy(Math.round(coords.accuracy));
        setGpsLocating(false);
      },
      (error) => {
        const message = error.code === 1
          ? "Location permission deny hui. Browser settings mein permission allow karein."
          : error.code === 3
            ? "Location request timeout ho gayi. GPS on karke dobara try karein."
            : "Current location nahi mil saki. Device GPS/location settings check karein.";
        setGpsError(message);
        setGpsLocating(false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };

  const handleAdvanceDecision = async (advance, status) => {
    const adminUid = auth.currentUser?.uid;
    if (!adminUid) {
      setActionError("Admin session expire ho gaya. Dobara sign in karein.");
      return;
    }
    const requestedAmount = Number(advance.requestedAmount ?? advance.amount ?? 0);
    let approvedAmount = requestedAmount;
    const adminNote = (advanceNoteDrafts[advance.id] || "").trim();
    if (status === "Approved") {
      const rawDraft = advanceAmountDrafts[advance.id];
      approvedAmount = rawDraft === undefined || rawDraft === "" ? requestedAmount : Number(rawDraft);
      if (!Number.isFinite(approvedAmount) || approvedAmount <= 0 || approvedAmount > 10000000) {
        setActionError("Valid approved amount enter karein (₹0 se zyada, max ₹1 crore).");
        return;
      }
    }
    setActionError("");
    const operationId = `advance-${advance.id}`;
    setBusyId(operationId);
    try {
      const isPartialApproval = status === "Approved" && Math.abs(approvedAmount - requestedAmount) >= 0.01;
      const update = status === "Approved"
        ? {
          status,
          amount: approvedAmount,
          ...(isPartialApproval ? { requestedAmount } : {}),
          ...(adminNote ? { adminNote } : {}),
          approvedBy: adminUid,
          approvedAt: Date.now(),
        }
        : {
          status,
          rejectedBy: adminUid,
          rejectedAt: Date.now(),
          adminNote,
        };
      await updateDoc(doc(db, advance.collectionName, advance.id), update);
      setAdvanceAmountDrafts((current) => {
        if (!(advance.id in current)) return current;
        const next = { ...current };
        delete next[advance.id];
        return next;
      });
      const canonicalStaffId = resolveCanonicalStaffId(getStaffId(advance));
      if (canonicalStaffId && membersById.has(canonicalStaffId)) {
        try {
          await setDoc(doc(collection(db, "notifications")), {
            userId: canonicalStaffId,
            title: `Advance ${status.toLowerCase()}`,
            message: status === "Approved"
              ? isPartialApproval
                ? `Your advance request of ${formatCurrency(requestedAmount)} was approved for ${formatCurrency(approvedAmount)}.${adminNote ? ` Admin note: ${adminNote}` : ""}`
                : `Your advance request for ${formatCurrency(approvedAmount)} was approved.${adminNote ? ` Admin note: ${adminNote}` : ""}`
              : `Your advance request was rejected.${adminNote ? ` Admin note: ${adminNote}` : ""}`,
            read: false,
            createdAt: Date.now(),
          });
        } catch (notifError) {
          console.warn("Advance notification skipped:", notifError);
        }
      }
    } catch (error) {
      reportError(`Advance ${status === "Approved" ? "approve" : "reject"} nahi hua`, error);
    } finally {
      setBusyId("");
    }
  };

  const handleAddManualAdvance = async (event) => {
    event.preventDefault();
    const amount = Number(advanceForm.amount);
    const member = members.find((entry) => entry.id === advanceForm.staffId);
    const note = advanceForm.note.trim();
    if (!member || !Number.isFinite(amount) || amount <= 0 || amount > 10000000
      || !isValidDateKey(advanceForm.date) || note.length > 500) {
      setActionError("Staff, valid date, aur ₹0 se zyada (maximum ₹1 crore) ka advance enter karein.");
      return;
    }
    const adminUid = auth.currentUser?.uid;
    if (!adminUid) {
      setActionError("Admin session expire ho gaya. Dobara sign in karein.");
      return;
    }
    setActionError("");
    setBusyId("manual-advance");
    try {
      await addDoc(collection(db, "advances"), {
        staffId: member.id,
        staffName: displayStaffName(member),
        amount,
        date: advanceForm.date,
        month: getAdvancePayrollMonth({ date: advanceForm.date }),
        note,
        reason: note || "Manual advance",
        source: "manual",
        status: "Approved",
        createdAt: Date.now(),
        approvedBy: adminUid,
        approvedAt: Date.now(),
      });
      setAdvanceForm((form) => ({ ...form, amount: "", note: "" }));
    } catch (error) {
      reportError("Manual advance save nahi hua", error);
    } finally {
      setBusyId("");
    }
  };

  const openEditAdvance = (advance) => {
    setActionError("");
    setEditingAdvance({
      advance,
      amount: String(advance.amount ?? ""),
      date: /^\d{4}-\d{2}-\d{2}$/.test(advance.date || "") ? advance.date : todayIST,
      note: String(advance.note || advance.reason || ""),
    });
  };

  const handleSaveEditedAdvance = async (event) => {
    event.preventDefault();
    if (!editingAdvance) return;
    const { advance } = editingAdvance;
    const amount = Number(editingAdvance.amount);
    const date = String(editingAdvance.date || "").trim();
    const note = String(editingAdvance.note || "").trim();
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000
      || !isValidDateKey(date) || note.length > 500) {
      setActionError("Valid amount (₹1–₹1 crore), valid date, aur note (max 500 chars) bharein.");
      return;
    }
    const staffId = getStaffId(advance);
    const canonicalStaffId = resolveCanonicalStaffId(staffId);
    const oldMonth = getAdvancePayrollMonth(advance);
    const newMonth = getAdvancePayrollMonth({ date });
    const salaryAlreadyPaid = salaryPayments.some((payment) => {
      const paymentStaffId = resolveCanonicalStaffId(getStaffId(payment));
      return (paymentStaffId === canonicalStaffId || payment.staffId === staffId)
        && (payment.month === oldMonth || payment.month === newMonth)
        && String(payment.status || "paid").toLowerCase() !== "cancelled"
        && Number(payment.amount) > 0;
    });
    if (salaryAlreadyPaid
      && String(advance.status || "").toLowerCase() === "approved"
      && !window.confirm("Is month ke salary payment mein ye advance already adjust hua ho sakta hai. Phir bhi edit karein?")) return;

    const adminUid = auth.currentUser?.uid;
    if (!adminUid) {
      setActionError("Admin session expire ho gaya. Dobara sign in karein.");
      return;
    }
    const originalAmount = Number(advance.requestedAmount ?? advance.amount ?? amount);
    const amountChanged = Math.abs(amount - Number(advance.amount || 0)) >= 0.01;
    setBusyId(`edit-advance-${advance.id}`);
    setActionError("");
    try {
      const isLegacy = advance.collectionName === "staffAdvances";
      const patch = isLegacy
        ? {
          amount,
          month: newMonth,
          note,
          editedBy: adminUid,
          editedAt: Date.now(),
        }
        : {
          amount,
          date,
          month: newMonth,
          note,
          reason: note || advance.reason || "Advance",
          ...(amountChanged && advance.requestedAmount == null ? { requestedAmount: originalAmount } : {}),
          editedBy: adminUid,
          editedAt: Date.now(),
        };
      await updateDoc(doc(db, advance.collectionName, advance.id), patch);
      setEditingAdvance(null);
    } catch (error) {
      reportError("Advance edit nahi hua", error);
    } finally {
      setBusyId("");
    }
  };

  const openPayrollSection = (memberId, section) => {
    setEditingModalProfile(false);
    setSelectedMemberId(memberId);
    window.setTimeout(() => {
      if (section === "calendar") modalCalendarRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      if (section === "payments") modalPaymentsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      if (section === "advances") modalAdvancesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
  };

  const handleSaveStaffWeeklyOff = async (member, weeklyOffDay) => {
    setActionError("");
    setBusyId(`weekly-off-${member.id}`);
    try {
      await updateDoc(doc(db, "staff", member.id), { weeklyOffDay });
    } catch (error) {
      reportError("Weekly off update nahi hua", error);
    } finally {
      setBusyId("");
    }
  };

  const handleApplySuggestedRoster = async () => {
    if (!suggestedRosterDraft || suggestedRosterDraft.size === 0) return;
    setActionError("");
    setBusyId("apply-weekly-off-roster");
    try {
      const batch = writeBatch(db);
      suggestedRosterDraft.forEach((day, staffId) => {
        batch.update(doc(db, "staff", staffId), { weeklyOffDay: day });
      });
      await batch.commit();
      setSuggestedRosterDraft(null);
    } catch (error) {
      reportError("Weekly off roster save nahi hua", error);
    } finally {
      setBusyId("");
    }
  };

  const handleSaveInlineSalary = async (member) => {
    if (!inlineSalaryEdit || inlineSalaryEdit.memberId !== member.id) return;
    const nextSalary = Number(inlineSalaryEdit.value);
    if (inlineSalaryEdit.value === "" || !Number.isFinite(nextSalary) || nextSalary < 0 || nextSalary > 100000000) {
      setActionError("Valid monthly salary enter karein (₹0 se zyada).");
      return;
    }
    const adminUid = auth.currentUser?.uid;
    if (!adminUid) {
      setActionError("Admin session expire ho gaya. Dobara sign in karein.");
      return;
    }
    setBusyId(`inline-salary-${member.id}`);
    setActionError("");
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "staff", member.id), { monthlySalary: nextSalary });
      batch.set(doc(db, "staffPayroll", member.id), {
        uid: member.id,
        monthlySalary: nextSalary,
        updatedAt: Date.now(),
        updatedBy: adminUid,
      }, { merge: true });
      await batch.commit();
      setStaffDrafts((current) => ({
        ...current,
        [member.id]: { ...current[member.id], monthlySalary: String(nextSalary) },
      }));
      setInlineSalaryEdit(null);
    } catch (error) {
      reportError("Monthly salary update nahi hui", error);
    } finally {
      setBusyId("");
    }
  };

  const handleCancelAdvance = async (advance) => {
    if (!window.confirm("Is advance ko cancel karein? Record history mein rahega.")) return;
    const staffId = getStaffId(advance);
    const advanceMonth = getAdvancePayrollMonth(advance);
    const salaryAlreadyPaid = salaryPayments.some((payment) => (
      payment.staffId === staffId
      && payment.month === advanceMonth
      && String(payment.status || "paid").toLowerCase() !== "cancelled"
      && Number(payment.amount) > 0
    ));
    if (salaryAlreadyPaid
      && String(advance.status || "").toLowerCase() === "approved"
      && !window.confirm("Is month ke salary payment mein ye advance already adjust hua ho sakta hai. Phir bhi cancel karein?")) return;
    const adminUid = auth.currentUser?.uid;
    if (!adminUid) {
      setActionError("Admin session expire ho gaya. Dobara sign in karein.");
      return;
    }
    setBusyId(`cancel-advance-${advance.id}`);
    setActionError("");
    try {
      await updateDoc(doc(db, advance.collectionName, advance.id), {
        status: "Cancelled",
        cancelledBy: adminUid,
        cancelledAt: Date.now(),
      });
    } catch (error) {
      reportError("Advance cancel nahi hua", error);
    } finally {
      setBusyId("");
    }
  };

  const commitAttendanceOperations = async (operations) => {
    for (let offset = 0; offset < operations.length; offset += 450) {
      const batch = writeBatch(db);
      operations.slice(offset, offset + 450).forEach((operation) => {
        if (operation.type === "delete") batch.delete(operation.ref);
        else batch.set(operation.ref, operation.data);
      });
      await batch.commit();
    }
  };

  const removeLeaveAttendance = async (leave) => {
    const dates = dateRangeInclusive(leave.fromDate, leave.toDate);
    const operations = [];
    for (const date of dates) {
      const snapshot = await getDocs(query(collection(db, "attendance"), where("date", "==", date)));
      snapshot.docs.forEach((entry) => {
        const record = entry.data();
        if (getStaffId(record) === leave.staffId
          && record.source === "leave"
          && record.leaveRequestId === leave.id) {
          operations.push({ type: "delete", ref: entry.ref });
        }
      });
    }
    await commitAttendanceOperations(operations);
  };

  const handleLeaveDecision = async (leave, nextStatus) => {
    const adminUid = auth.currentUser?.uid;
    if (!adminUid) {
      setActionError("Admin session expire ho gaya. Dobara sign in karein.");
      return;
    }
    setActionError("");
    setBusyId(`leave-${leave.id}`);
    try {
      if (nextStatus === "approved") {
        const dates = dateRangeInclusive(leave.fromDate, leave.toDate);
        const attendanceOps = [];
        const presentConflicts = [];
        const status = leave.type === "Paid Leave"
          ? "Paid Leave"
          : leave.type === "Half Day" ? "Half Day" : "Absent";
        for (const date of dates) {
          const [attendanceSnapshot, gpsSnapshot] = await Promise.all([
            getDocs(query(collection(db, "attendance"), where("date", "==", date))),
            getDocs(query(collection(db, "staffAttendance"), where("date", "==", date))),
          ]);
          const sameStaff = attendanceSnapshot.docs.filter((entry) => getStaffId(entry.data()) === leave.staffId);
          const hasPresent = [...sameStaff, ...gpsSnapshot.docs.filter((entry) => getStaffId(entry.data()) === leave.staffId)]
            .some((entry) => normalizedAttendanceStatus(entry.data()) === "Present");
          if (hasPresent) presentConflicts.push(date);
          const canonicalRef = doc(db, "attendance", `${leave.staffId}_${date}`);
          attendanceOps.push({
            type: "set",
            ref: canonicalRef,
            data: {
              staffId: leave.staffId,
              date,
              status,
              markedBy: "admin",
              source: "leave",
              leaveRequestId: leave.id,
            },
          });
          sameStaff.forEach((entry) => {
            if (entry.id !== canonicalRef.id) attendanceOps.push({ type: "delete", ref: entry.ref });
          });
        }
        if (presentConflicts.length
          && !window.confirm(`Attendance already marked Present on ${presentConflicts.join(", ")}. Replace with leave status?`)) return;
        await commitAttendanceOperations(attendanceOps);
      } else {
        await removeLeaveAttendance(leave);
      }

      const decision = {
        status: nextStatus,
        adminNote: (leaveNoteDrafts[leave.id] || "").trim(),
        decidedBy: adminUid,
        decidedAt: Date.now(),
      };
      if (nextStatus === "cancelled") {
        decision.cancelledBy = adminUid;
        decision.cancelledAt = Date.now();
      }
      const batch = writeBatch(db);
      batch.update(doc(db, "leaveRequests", leave.id), decision);
      if (nextStatus !== "cancelled") {
        batch.set(doc(collection(db, "notifications")), {
          userId: leave.staffId,
          title: `Leave request ${nextStatus}`,
          message: `Your ${leave.type} request for ${leave.fromDate} to ${leave.toDate} was ${nextStatus}.${decision.adminNote ? ` Admin note: ${decision.adminNote}` : ""}`,
          read: false,
          createdAt: Date.now(),
        });
      }
      await batch.commit();
    } catch (error) {
      reportError(`Leave request ${nextStatus} nahi hui`, error);
    } finally {
      setBusyId("");
    }
  };

  const openPaymentModal = (row) => {
    setPaymentMemberId(row.member.id);
    setPaymentForm({
      amount: String(row.balanceDue),
      date: todayIST,
      note: "",
      carryForward: false,
    });
  };

  const handleCreateSalaryPayment = async (event) => {
    event.preventDefault();
    const row = payrollRows.find((entry) => entry.member.id === paymentMemberId);
    const amount = Number(paymentForm.amount);
    const date = paymentForm.date;
    const note = paymentForm.note.trim();
    const adminUid = auth.currentUser?.uid;
    if (!row || !adminUid || !Number.isFinite(amount) || amount < 0
      || amount > row.balanceDue || !isValidDateKey(date) || note.length > 500
      || (amount === 0 && !paymentForm.carryForward)) {
      setActionError("Payment amount valid balance se zyada nahi ho sakta; zero payment ke liye carry-forward select karein.");
      return;
    }
    const remaining = calculateSalaryBalance(row.payable, row.paid + amount).balanceDue;
    const carryRef = doc(db, "salaryCarryForwards", `${row.member.id}_${month}`);
    const existingCarry = salaryCarryForwards.find((entry) => entry.id === carryRef.id);
    setActionError("");
    setBusyId("salary-payment");
    try {
      const batch = writeBatch(db);
      if (amount > 0) {
        const paymentRef = doc(collection(db, "salaryPayments"));
        batch.set(paymentRef, {
          staffId: row.member.id,
          month,
          amount,
          date,
          note,
          createdBy: adminUid,
          createdAt: Date.now(),
          status: "paid",
        });
        const notificationRef = doc(collection(db, "notifications"));
        batch.set(notificationRef, {
          userId: row.member.id,
          title: "Salary payment received",
          message: `Salary payment of ${formatCurrency(amount)} for ${month} was recorded.`,
          read: false,
          createdAt: Date.now(),
        });
      }
      if (remaining > 0 && paymentForm.carryForward) {
        batch.set(carryRef, {
          staffId: row.member.id,
          fromMonth: month,
          month: nextMonthKey(month),
          amount: remaining,
          status: "active",
          createdBy: existingCarry?.createdBy || adminUid,
          createdAt: existingCarry?.createdAt || Date.now(),
          updatedAt: Date.now(),
          updatedBy: adminUid,
        });
      } else if (existingCarry && String(existingCarry.status || "active").toLowerCase() === "active") {
        batch.update(carryRef, {
          status: "cancelled",
          cancelledAt: Date.now(),
          cancelledBy: adminUid,
          updatedAt: Date.now(),
          updatedBy: adminUid,
        });
      }
      await batch.commit();
      setPaymentMemberId("");
    } catch (error) {
      reportError("Salary payment save nahi hui", error);
    } finally {
      setBusyId("");
    }
  };

  const handleCancelSalaryPayment = async (payment) => {
    if (!window.confirm("Is salary payment ko cancel karein? Payment history mein rahegi aur balance dobara calculate hoga.")) return;
    const adminUid = auth.currentUser?.uid;
    if (!adminUid) {
      setActionError("Admin session expire ho gaya. Dobara sign in karein.");
      return;
    }
    const row = payrollRows.find((entry) => entry.member.id === payment.staffId);
    const outgoingCarry = salaryCarryForwards.find((entry) => (
      entry.staffId === payment.staffId && entry.fromMonth === payment.month
      && String(entry.status || "active").toLowerCase() === "active"
    ));
    setBusyId(`cancel-payment-${payment.id}`);
    setActionError("");
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "salaryPayments", payment.id), {
        status: "cancelled",
        cancelledBy: adminUid,
        cancelledAt: Date.now(),
      });
      if (row && outgoingCarry) {
        const paidAfterCancellation = salaryPayments
          .filter((entry) => entry.staffId === payment.staffId
            && entry.month === payment.month
            && entry.id !== payment.id
            && String(entry.status || "paid").toLowerCase() !== "cancelled")
          .reduce((total, entry) => total + Number(entry.amount || 0), 0);
        const updatedBalance = calculateSalaryBalance(row.payable, paidAfterCancellation).balanceDue;
        batch.update(doc(db, "salaryCarryForwards", outgoingCarry.id), updatedBalance > 0
          ? { amount: updatedBalance, updatedAt: Date.now(), updatedBy: adminUid }
          : { status: "cancelled", cancelledAt: Date.now(), cancelledBy: adminUid, updatedAt: Date.now(), updatedBy: adminUid });
      }
      await batch.commit();
    } catch (error) {
      reportError("Salary payment cancel nahi hui", error);
    } finally {
      setBusyId("");
    }
  };

  const evaluateStatusForTime = (staffId, date, status, inTime) => {
    if (!inTime || !date || !["Present", "Late"].includes(status)) return status;
    const member = membersById.get(staffId);
    const shiftId = member?.shiftId || "";
    const shift = shifts[shiftId];
    const checkInAt = attendanceTimestamp(date, inTime);
    if (!checkInAt || !shift) return status;
    try {
      const automatic = autoStatus(checkInAt, shift, null);
      return automatic.status === "Half Day" ? "Half Day" : status;
    } catch {
      return status;
    }
  };

  const saveAttendance = async (
    staffId,
    date,
    status,
    inTime = attendanceForm.checkInTime,
    { autoHalfDay = false, lateFineAmountOverride = undefined } = {},
  ) => {
    setActionError("");
    if (!staffId || !isValidDateKey(date) || date > todayIST || !ATTENDANCE_STATUSES.includes(status)) {
      setActionError("Staff, aaj ya usse pehle ki valid date, aur attendance status select karein.");
      return;
    }
    setBusyId("attendance");
    try {
      const attendanceRef = doc(db, "attendance", `${staffId}_${date}`);
      const [sameDaySnapshot, legacySnapshot] = await Promise.all([
        getDocs(query(collection(db, "attendance"), where("staffId", "==", staffId), where("date", "==", date))),
        getDocs(query(collection(db, "staffAttendance"), where("uid", "==", staffId), where("date", "==", date))),
      ]);
      const existingRecords = [...sameDaySnapshot.docs, ...legacySnapshot.docs];
      const existingRecord = existingRecords.find((entry) => normalizedAttendanceStatus(entry.data()));
      if (existingRecord) {
        const existingStatus = normalizedAttendanceStatus(existingRecord.data()) || "GPS attendance";
        if (!window.confirm(`Already marked as ${existingStatus}, replace?`)) return;
      }
      const currentRecord = allAttendanceRecords.get(`${staffId}_${date}`);
      const member = membersById.get(staffId);
      const shiftId = member?.shiftId || currentRecord?.shiftId || "";
      const shift = shifts[shiftId];
      const checkInAt = inTime
        ? attendanceTimestamp(date, inTime)
        : currentRecord?.checkInAt || null;
      const checkOutAt = currentRecord?.checkOutAt || null;
      let automatic = null;
      if (checkInAt && shift) {
        try {
          automatic = autoStatus(checkInAt, shift, checkOutAt);
        } catch (shiftError) {
          console.warn("Auto shift status evaluation skipped:", shiftError);
        }
      }
      const effectiveStatus = autoHalfDay && automatic?.status === "Half Day" && ["Present", "Late"].includes(status)
        ? "Half Day"
        : status;
      const halfDayThreshold = shift?.halfDayLateMinutes !== "" && shift?.halfDayLateMinutes != null && Number(shift.halfDayLateMinutes) > 0
        ? Number(shift.halfDayLateMinutes)
        : 300;
      const lateGraceThreshold = shift?.lateGraceMinutes !== "" && shift?.lateGraceMinutes != null && Number.isFinite(Number(shift.lateGraceMinutes))
        ? Number(shift.lateGraceMinutes)
        : 30;
      const earlyLeaveThreshold = shift?.earlyLeaveHours !== "" && shift?.earlyLeaveHours != null && Number.isFinite(Number(shift.earlyLeaveHours))
        ? Number(shift.earlyLeaveHours)
        : 2;
      const hasCustomLateFine = lateFineAmountOverride !== undefined && lateFineAmountOverride !== "";
      const parsedLateFine = hasCustomLateFine ? Number(lateFineAmountOverride) : null;
      if (hasCustomLateFine && (!Number.isFinite(parsedLateFine) || parsedLateFine < 0 || parsedLateFine > 100000)) {
        throw new Error("Valid late fine enter karein (₹0 se ₹1,00,000).");
      }
      const existingLateFine = currentRecord?.lateFineAmount;
      const finalLateFine = hasCustomLateFine
        ? parsedLateFine
        : (existingLateFine !== undefined && existingLateFine !== null && lateFineAmountOverride === undefined
          ? Number(existingLateFine)
          : undefined);
      const attendanceData = {
        staffId,
        date,
        status: effectiveStatus,
        markedBy: "admin",
        source: "manual",
        ...(checkInAt ? { checkInAt } : {}),
        ...(checkOutAt ? { checkOutAt } : {}),
        ...(currentRecord?.autoCheckout ? { autoCheckout: true } : {}),
        ...(finalLateFine !== undefined && Number.isFinite(finalLateFine) ? { lateFineAmount: finalLateFine } : {}),
        ...(currentRecord?.verified != null ? { verified: currentRecord.status === "Pending approval" ? true : currentRecord.verified } : {}),
        ...(currentRecord?.verifyReason ? { verifyReason: currentRecord.verifyReason } : {}),
        ...(currentRecord?.lastKnownCoords ? { lastKnownCoords: currentRecord.lastKnownCoords } : {}),
        ...(currentRecord?.distanceMeters != null ? { distanceMeters: currentRecord.distanceMeters } : {}),
        ...(currentRecord?.accuracyMeters != null ? { accuracyMeters: currentRecord.accuracyMeters } : {}),
        ...(shift ? {
          shiftId,
          shiftName: shift.name,
          shiftStartTime: shift.startTime,
          shiftEndTime: shift.endTime,
          breakStart: shift.breakStart || "",
          breakEnd: shift.breakEnd || "",
          halfDayLateMinutes: halfDayThreshold,
          lateGraceMinutes: lateGraceThreshold,
          earlyLeaveHours: earlyLeaveThreshold,
        } : {}),
        ...(automatic ? {
          late: effectiveStatus === "Late" || automatic.late,
          lateMinutes: automatic.lateMinutes,
          earlyLeave: automatic.earlyLeave,
          ...(checkOutAt ? { workedMinutes: calculateWorkedMinutes(checkInAt, checkOutAt, shift) } : {}),
        } : effectiveStatus === "Late" ? { late: true } : {}),
      };
      const batch = writeBatch(db);
      batch.set(attendanceRef, attendanceData);
      batch.set(doc(collection(db, "notifications")), {
        userId: staffId,
        title: "Attendance updated",
        message: `Admin updated your attendance for ${date} to ${effectiveStatus}.`,
        read: false,
        createdAt: Date.now(),
      });
      sameDaySnapshot.docs.forEach((entry) => {
        if (entry.id !== attendanceRef.id) batch.delete(entry.ref);
      });
      legacySnapshot.docs.forEach((entry) => batch.delete(entry.ref));
      await batch.commit();
      setMonth(date.slice(0, 7));
      setAttendanceForm((form) => ({
        ...form,
        staffId,
        date,
        status: effectiveStatus,
        checkInTime: checkInAt ? indiaTimeInput(checkInAt) : "",
      }));
      setActionError("");
    } catch (error) {
      reportError("Attendance mark nahi hui", error);
    } finally {
      setBusyId("");
    }
  };

  const reviewPendingAttendance = async (record, approve) => {
    setActionError("");
    setBusyId(`review-${record.id}`);
    try {
      const staffId = resolveCanonicalStaffId(getStaffId(record));
      const member = membersById.get(staffId);
      const shiftId = record.shiftId || member?.shiftId || "";
      const shift = shifts[shiftId];
      let automatic = null;
      if (approve && record.checkInAt && shift) {
        try {
          automatic = autoStatus(record.checkInAt, shift, record.checkOutAt || null);
        } catch (shiftError) {
          console.warn("Pending attendance autoStatus skipped:", shiftError);
        }
      }
      const nextStatus = approve ? (automatic?.status || "Present") : "absent";
      await updateDoc(doc(db, "attendance", record.id), {
        status: nextStatus,
        markedBy: approve ? "admin_approved" : "admin",
        verified: approve,
        ...(approve && automatic ? {
          late: automatic.late,
          lateMinutes: automatic.lateMinutes,
          earlyLeave: automatic.earlyLeave,
          ...(shift ? {
            shiftId,
            shiftName: shift.name,
            shiftStartTime: shift.startTime,
            shiftEndTime: shift.endTime,
            halfDayLateMinutes: Number(shift.halfDayLateMinutes) > 0 ? Number(shift.halfDayLateMinutes) : 300,
            lateGraceMinutes: Number.isFinite(Number(shift.lateGraceMinutes)) && shift.lateGraceMinutes !== "" ? Number(shift.lateGraceMinutes) : 30,
          } : {}),
        } : {}),
        reviewedAt: serverTimestamp(),
        reviewedBy: auth.currentUser.uid,
      });
    } catch (error) {
      reportError("Pending attendance review save nahi hua", error);
    } finally {
      setBusyId("");
    }
  };

  const handleMarkAttendance = (event) => {
    event.preventDefault();
    return saveAttendance(
      attendanceForm.staffId,
      attendanceForm.date,
      attendanceForm.status,
      attendanceForm.checkInTime,
      { autoHalfDay: false },
    );
  };

  const handleSaveStaffField = async (member, field) => {
    const value = staffDrafts[member.id]?.[field];
    if (value === undefined) return;
    const saveKey = `${member.id}-${field}`;
    setStaffSaveStates((current) => ({ ...current, [saveKey]: { status: "saving", message: "" } }));
    try {
      let updates = { [field]: value };
      if (field === "name") {
        updates.name = String(value).trim();
        if (!updates.name) throw new Error("Staff name khali nahi ho sakta.");
      } else if (field === "monthlySalary") {
        updates.monthlySalary = Number(value);
        if (value === "" || !Number.isFinite(updates.monthlySalary) || updates.monthlySalary < 0) {
          throw new Error("Valid non-negative monthly salary enter karein.");
        }
      } else if (field === "role" && !ROLES.some((role) => role.value === value)) {
        throw new Error("Valid staff role select karein.");
      } else if (field === "dutyRole" && value && !dutyRoles.some((role) => role.id === value)) {
        throw new Error("Valid duty role select karein.");
      } else if (field === "shiftId" && value && !shifts[value]) {
        throw new Error("Valid shift select karein.");
      } else if (field === "phone") {
        const phone = String(value || "").trim();
        updates.phone = phone ? normalizeStaffPhone(phone) : "";
        if (phone && !updates.phone) throw new Error("Valid WhatsApp number enter karein.");
      }

      if (field === "monthlySalary") {
        const adminUid = auth.currentUser?.uid;
        if (!adminUid) throw new Error("Admin session expire ho gaya. Dobara sign in karein.");
        const batch = writeBatch(db);
        batch.update(doc(db, "staff", member.id), updates);
        batch.set(doc(db, "staffPayroll", member.id), {
          uid: member.id,
          monthlySalary: updates.monthlySalary,
          updatedAt: Date.now(),
          updatedBy: adminUid,
        }, { merge: true });
        await batch.commit();
      } else {
        await updateDoc(doc(db, "staff", member.id), updates);
      }
      setStaffDrafts((current) => ({
        ...current,
        [member.id]: { ...current[member.id], [field]: field === "monthlySalary" ? String(updates.monthlySalary) : updates[field] },
      }));
      setStaffSaveStates((current) => ({ ...current, [saveKey]: { status: "saved", message: "" } }));
    } catch (error) {
      setStaffSaveStates((current) => ({ ...current, [saveKey]: { status: "error", message: getErrorMessage(error) } }));
      console.error(`Staff ${field} save failed for ${member.id}:`, error);
    }
  };

  const handleSaveStaffRow = async (member) => {
    const draft = staffDrafts[member.id] || {};
    const name = String(draft.name ?? displayStaffName(member) ?? "").trim();
    const phone = String(draft.phone ?? staffPhone(member) ?? "").trim();
    const role = String(draft.role ?? member.role ?? "staff").trim();
    const dutyRole = String(draft.dutyRole ?? member.dutyRole ?? "").trim();
    const shiftId = String(draft.shiftId ?? staffShiftId(member) ?? "").trim();
    const monthlySalary = String(draft.monthlySalary ?? legacyPayroll[member.id]?.monthlySalary ?? staffMonthlySalary(member) ?? "").trim();
    const skipGeofence = Boolean(draft.skipGeofence ?? member.skipGeofence === true);

    const saveKey = `${member.id}-row`;
    setStaffSaveStates((current) => ({ ...current, [saveKey]: { status: "saving", message: "" } }));

    try {
      if (!name) throw new Error("Naam daalo.");
      if (!ROLES.some((entry) => entry.value === role)) throw new Error("Valid staff role select karein.");
      if (dutyRole && !dutyRoles.some((entry) => entry.id === dutyRole)) throw new Error("Valid duty role select karein.");
      if (shiftId && !shifts[shiftId]) throw new Error("Valid shift select karein.");

      const normalizedPhone = phone ? normalizeStaffPhone(phone) : "";
      if (phone && !normalizedPhone) throw new Error("Valid WhatsApp number enter karein.");

      const salary = Number(monthlySalary);
      if (monthlySalary === "" || !Number.isFinite(salary) || salary < 0) {
        throw new Error("Valid non-negative monthly salary enter karein.");
      }

      const adminUid = auth.currentUser?.uid;
      if (!adminUid) throw new Error("Admin session expire ho gaya. Dobara sign in karein.");

      const updates = {
        name,
        phone: normalizedPhone,
        role,
        dutyRole,
        shiftId,
        monthlySalary: salary,
        active: member.active !== false,
        skipGeofence,
      };
      const batch = writeBatch(db);
      batch.update(doc(db, "staff", member.id), updates);
      batch.set(doc(db, "staffPayroll", member.id), {
        uid: member.id,
        monthlySalary: salary,
        updatedAt: Date.now(),
        updatedBy: adminUid,
      }, { merge: true });
      await batch.commit();

      setStaffDrafts((current) => ({
        ...current,
        [member.id]: {
          ...draft,
          name,
          phone: normalizedPhone,
          role,
          dutyRole,
          shiftId,
          monthlySalary: String(salary),
          skipGeofence,
        },
      }));
      setStaffSaveStates((current) => ({ ...current, [saveKey]: { status: "saved", message: "" } }));
    } catch (error) {
      setStaffSaveStates((current) => ({
        ...current,
        [saveKey]: { status: "error", message: getErrorMessage(error) },
      }));
      console.error(`Staff row save failed for ${member.id}:`, error);
    }
  };

  const addDutyRole = async (event) => {
    event.preventDefault();
    const name = dutyRoleDraft.trim();
    const id = dutyRoleIdFromName(name);
    if (!name || !id) {
      setDutyTaskError("Duty role ka naam likhein.");
      return;
    }
    if (dutyRoles.some((role) => role.id === id)) {
      setDutyTaskError("Is naam ka duty role pehle se hai.");
      return;
    }
    try {
      await setDoc(doc(db, "dutyRoles", id), {
        name,
        active: true,
        order: dutyRoles.length,
        createdAt: Date.now(),
      });
      setDutyRoleDraft("");
      setDutyTaskError("");
    } catch (error) {
      console.error("Duty role add failed:", error);
      setDutyTaskError(`Duty role add nahi hua: ${getErrorMessage(error)}`);
    }
  };

  const saveDutyRoleName = async (role) => {
    const name = String(dutyRoleNameDrafts[role.id] ?? role.name).trim();
    if (!name) {
      setDutyTaskError("Duty role ka naam khali nahi ho sakta.");
      return;
    }
    try {
      await updateDoc(doc(db, "dutyRoles", role.id), { name, updatedAt: Date.now() });
      setDutyRoleNameDrafts((current) => ({ ...current, [role.id]: name }));
      setDutyTaskError("");
    } catch (error) {
      console.error(`Duty role rename failed for ${role.id}:`, error);
      setDutyTaskError(`Duty role rename nahi hua: ${getErrorMessage(error)}`);
    }
  };

  const toggleDutyRole = async (role, active) => {
    try {
      await updateDoc(doc(db, "dutyRoles", role.id), { active, updatedAt: Date.now() });
      setDutyTaskError("");
    } catch (error) {
      console.error(`Duty role status update failed for ${role.id}:`, error);
      setDutyTaskError(`Duty role status save nahi hua: ${getErrorMessage(error)}`);
    }
  };

  const saveTaskTemplate = async (event) => {
    event.preventDefault();
    const title = templateDraft.title.trim();
    if (!title || !dutyRoles.some((role) => role.id === templateDraft.dutyRole)) {
      setDutyTaskError("Task title aur valid duty role select karein.");
      return;
    }
    try {
      const current = taskTemplates.find((task) => task.id === editingTemplateId);
      const taskRef = editingTemplateId
        ? doc(db, "taskTemplates", editingTemplateId)
        : doc(collection(db, "taskTemplates"));
      const maxOrder = taskTemplates
        .filter((task) => task.dutyRole === templateDraft.dutyRole)
        .reduce((max, task) => Math.max(max, Number(task.order || 0)), -1) + 1;
      const order = current?.dutyRole === templateDraft.dutyRole && Number.isFinite(Number(current.order))
        ? current.order
        : maxOrder;
      await setDoc(taskRef, {
        dutyRole: templateDraft.dutyRole,
        title,
        section: templateDraft.section,
        order,
        active: current?.active !== false,
        requirePhoto: templateDraft.requirePhoto,
        requireNote: templateDraft.requireNote,
      });
      setEditingTemplateId("");
      setTemplateDraft((draft) => ({ ...draft, title: "", section: "opening", requirePhoto: false, requireNote: false }));
      setDutyTaskError("");
    } catch (error) {
      console.error("Duty task template save failed:", error);
      setDutyTaskError(`Duty task template save nahi hua: ${getErrorMessage(error)}`);
    }
  };

  const editTaskTemplate = (task) => {
    setEditingTemplateId(task.id);
    setTemplateDraft({
      dutyRole: task.dutyRole,
      title: task.title,
      section: task.section,
      requirePhoto: task.requirePhoto === true,
      requireNote: task.requireNote === true,
    });
  };

  const deleteTaskTemplate = async (task) => {
    if (!window.confirm(`"${task.title}" template delete karein?`)) return;
    try {
      await deleteDoc(doc(db, "taskTemplates", task.id));
      setDutyTaskError("");
    } catch (error) {
      console.error(`Duty task template delete failed for ${task.id}:`, error);
      setDutyTaskError(`Duty task template delete nahi hua: ${getErrorMessage(error)}`);
    }
  };

  const moveTaskTemplate = async (task, direction) => {
    const group = taskTemplates.filter((entry) => entry.dutyRole === task.dutyRole)
      .sort((a, b) => Number(a.order || 0) - Number(b.order || 0));
    const index = group.findIndex((entry) => entry.id === task.id);
    const neighbor = group[index + direction];
    if (!neighbor) return;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "taskTemplates", task.id), { order: neighbor.order });
      batch.update(doc(db, "taskTemplates", neighbor.id), { order: task.order });
      await batch.commit();
      setDutyTaskError("");
    } catch (error) {
      console.error("Duty task reorder failed:", error);
      setDutyTaskError(`Duty task reorder nahi hua: ${getErrorMessage(error)}`);
    }
  };

  const toggleTaskTemplate = async (task, active) => {
    try {
      await updateDoc(doc(db, "taskTemplates", task.id), { active });
      setDutyTaskError("");
    } catch (error) {
      console.error(`Duty task status update failed for ${task.id}:`, error);
      setDutyTaskError(`Duty task status save nahi hua: ${getErrorMessage(error)}`);
    }
  };

  const loadDefaultChecklist = async () => {
    try {
      const snapshot = await getDocs(collection(db, "taskTemplates"));
      const existingIds = new Set(snapshot.docs.map((entry) => entry.id));
      const savedTemplates = snapshot.docs.map((entry) => entry.data());
      const nextOrderByRole = new Map();
      savedTemplates.forEach((task) => {
        nextOrderByRole.set(task.dutyRole, Math.max(nextOrderByRole.get(task.dutyRole) || 0, Number(task.order || 0) + 1));
      });
      const batch = writeBatch(db);
      let added = 0;
      DEFAULT_DUTY_TASKS.forEach((task) => {
        const id = defaultTaskId(task);
        if (existingIds.has(id)) return;
        const order = nextOrderByRole.get(task.dutyRole) || 0;
        nextOrderByRole.set(task.dutyRole, order + 1);
        batch.set(doc(db, "taskTemplates", id), {
          ...task,
          order,
          active: true,
          requirePhoto: false,
          requireNote: false,
        });
        added += 1;
      });
      if (added) await batch.commit();
      setDutyTaskError(added ? `${added} default tasks load hue.` : "Default tasks pehle se loaded hain.");
    } catch (error) {
      console.error("Default duty task templates seed failed:", error);
      setDutyTaskError(`Default checklist load nahi hui: ${getErrorMessage(error)}`);
    }
  };

  const assignExtraTask = async (event) => {
    event.preventDefault();
    const title = extraTaskDraft.title.trim();
    if (!title || !isValidDateKey(extraTaskDraft.date)) {
      setDutyTaskError("Extra task ka title aur valid date enter karein.");
      return;
    }
    const targets = extraTaskDraft.targetType === "staff"
      ? members.filter((member) => member.id === extraTaskDraft.targetId && member.active !== false)
      : members.filter((member) => member.dutyRole === extraTaskDraft.targetId && member.active !== false);
    if (!targets.length) {
      setDutyTaskError("Selected staff/duty role ke liye active staff nahi mila.");
      return;
    }
    const deadlineTime = extraTaskDraft.deadline
      ? Date.parse(`${extraTaskDraft.deadline}:00+05:30`)
      : null;
    if (extraTaskDraft.deadline && !Number.isFinite(deadlineTime)) {
      setDutyTaskError("Valid deadline enter karein.");
      return;
    }
    const deadline = deadlineTime == null ? "" : new Date(deadlineTime).toISOString();
    setAssigningExtraTask(true);
    try {
      const result = await httpsCallable(functions, "assignDailyExtraTask")({
        targetType: extraTaskDraft.targetType,
        targetId: extraTaskDraft.targetId,
        title,
        date: extraTaskDraft.date,
        deadline,
      });
      setExtraTaskDraft((draft) => ({ ...draft, title: "", deadline: "" }));
      setDutyTaskError(`${result.data.assignedCount} staff ke liye extra task assign hua.`);
    } catch (error) {
      console.error("Extra duty task assignment failed:", error);
      setDutyTaskError(`Extra task assign nahi hua: ${getErrorMessage(error)}`);
    } finally {
      setAssigningExtraTask(false);
    }
  };

  const handleToggleActive = async (member, active) => {
    const saveKey = `${member.id}-active`;
    setStaffSaveStates((current) => ({ ...current, [saveKey]: { status: "saving", message: "" } }));
    try {
      await updateDoc(doc(db, "staff", member.id), { active });
      setStaffSaveStates((current) => ({ ...current, [saveKey]: { status: "saved", message: "" } }));
    } catch (error) {
      setStaffSaveStates((current) => ({ ...current, [saveKey]: { status: "error", message: getErrorMessage(error) } }));
      console.error(`Staff active status save failed for ${member.id}:`, error);
    }
  };

  const handleSaveShiftField = async (shiftId, field) => {
    const shift = shiftDrafts[shiftId];
    if (!shift) return;
    const saveKey = `${shiftId}-${field}`;
    const nextShift = { ...shift };
    if (["startTime", "endTime", "breakStart", "breakEnd"].includes(field)) {
      if (field.startsWith("break") && !nextShift.breakStart && !nextShift.breakEnd) {
        delete nextShift.breakStart;
        delete nextShift.breakEnd;
      } else if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(nextShift[field] || ""))) {
        setShiftSaveStates((current) => ({ ...current, [saveKey]: { status: "error", message: "Valid 24-hour time enter karein." } }));
        return;
      }
    } else if (field === "name") {
      if (!String(nextShift.name || "").trim() || String(nextShift.name).length > 80) {
        setShiftSaveStates((current) => ({ ...current, [saveKey]: { status: "error", message: "Shift name required hai (max 80 characters)." } }));
        return;
      }
      nextShift.name = String(nextShift.name).trim();
    } else {
      const value = Number(nextShift[field]);
      const integerField = field === "halfDayLateMinutes" || field === "lateGraceMinutes";
      const max = field === "earlyLeaveHours" ? 12 : 720;
      if (!Number.isFinite(value) || value < 0 || value > max || (integerField && !Number.isInteger(value))) {
        setShiftSaveStates((current) => ({ ...current, [saveKey]: { status: "error", message: "Shift threshold valid range mein enter karein." } }));
        return;
      }
      nextShift[field] = value;
    }
    if (Boolean(nextShift.breakStart) !== Boolean(nextShift.breakEnd)) {
      setShiftSaveStates((current) => ({ ...current, [saveKey]: { status: "error", message: "Break start aur end dono enter karein ya dono khali chhodein." } }));
      return;
    }
    const updatedShifts = { ...shiftDrafts, [shiftId]: nextShift };
    setShiftSaveStates((current) => ({ ...current, [saveKey]: { status: "saving", message: "" } }));
    try {
      await setDoc(doc(db, "settings", "shifts"), { shifts: updatedShifts });
      setShiftSaveStates((current) => ({ ...current, [saveKey]: { status: "saved", message: "" } }));
    } catch (error) {
      console.error(`Shift ${field} save failed:`, error);
      setShiftSaveStates((current) => ({ ...current, [saveKey]: { status: "error", message: getErrorMessage(error) } }));
    }
  };

  const inputStyle = {
    width: "100%",
    minWidth: 0,
    boxSizing: "border-box",
    padding: "10px 12px",
    color: C.ink,
    background: C.bg,
    border: `1px solid ${C.line}`,
    borderRadius: 9,
    font: "inherit",
  };
  const buttonStyle = {
    border: 0,
    borderRadius: 9,
    padding: "10px 14px",
    background: C.gold,
    color: "#0B111A",
    fontWeight: 800,
    cursor: "pointer",
    font: "inherit",
  };
  const cardStyle = {
    background: C.card,
    border: `1px solid ${C.line}`,
    borderRadius: 14,
    padding: 16,
  };
  const labelStyle = { display: "grid", gap: 6, color: C.gray, fontSize: 12, fontWeight: 700 };
  const renderStaffSaveStatus = (member, field) => {
    const state = staffSaveStates[`${member.id}-${field}`];
    if (!state) return null;
    if (state.status === "saving") return <small style={{ color: C.gray }}>Saving...</small>;
    if (state.status === "saved") return <small style={{ color: C.green }}>Saved ✓</small>;
    return <small role="alert" style={{ color: "#FCA5A5" }}>{state.message}</small>;
  };

  const pendingLeaveCount = useMemo(
    () => leaveRequests.filter((leave) => String(leave.status || "").toLowerCase() === "pending").length,
    [leaveRequests],
  );
  const filteredStaffMembers = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    if (!q) return members;
    return members.filter((member) => [
      displayStaffName(member),
      member.role,
      dutyRoleLabels[member.dutyRole],
      staffPhone(member),
      shifts[staffShiftId(member)]?.name,
      member.id,
    ].filter(Boolean).join(" ").toLowerCase().includes(q));
  }, [members, staffSearch, dutyRoleLabels, shifts]);
  const visiblePayrollRows = useMemo(() => {
    const q = payrollSearch.trim().toLowerCase();
    if (!q) return payrollRows;
    return payrollRows.filter(({ member, status }) => [
      displayStaffName(member),
      member.role,
      dutyRoleLabels[member.dutyRole],
      status,
    ].filter(Boolean).join(" ").toLowerCase().includes(q));
  }, [payrollRows, payrollSearch, dutyRoleLabels]);

  return (
    <section className="adm-shell">
      <header className="adm-header">
        <div className="adm-header-top">
          <div>
            <span className="adm-eyebrow">TEAM &amp; OPERATIONS</span>
            <h2 className="adm-title">Staff &amp; Payroll Dashboard</h2>
            <p className="adm-subtitle">
              Manage team profiles, shifts, duty tasks, attendance, advances, leaves &amp; monthly payroll.
            </p>
          </div>
          <div className="adm-header-stats">
            <span className="adm-stat-chip is-ok">
              Active Staff <strong>{activeMembers.length}</strong>
            </span>
            {pendingRequests.length > 0 && (
              <span className="adm-stat-chip is-warn">
                Advances <strong>{pendingRequests.length}</strong>
              </span>
            )}
            {pendingLeaveCount > 0 && (
              <span className="adm-stat-chip is-warn">
                Leaves <strong>{pendingLeaveCount}</strong>
              </span>
            )}
            {pendingApprovalAttendance.length > 0 && (
              <span className="adm-stat-chip is-warn">
                Attendance <strong>{pendingApprovalAttendance.length}</strong>
              </span>
            )}
          </div>
        </div>
        <div><StaffBillingUpgrades canConfigure={canManageDutyTasks} /></div>
      </header>

      <nav className="adm-tabs" aria-label="Staff admin sections">
        {TABS.filter((tab) => tab.id !== "notifications" || canSendStaffNotifications).map((tab) => {
          const badgeCount = tab.id === "advances"
            ? pendingRequests.length
            : tab.id === "leaves"
              ? pendingLeaveCount
              : tab.id === "payroll"
                ? pendingApprovalAttendance.length
                : 0;
          return (
            <button
              key={tab.id}
              type="button"
              className={`adm-tab${activeTab === tab.id ? " is-active" : ""}`}
              onClick={() => {
                if (tab.id !== "staff") {
                  setCreatedStaffCredentials(null);
                }
                setActiveTab(tab.id);
              }}
              aria-pressed={activeTab === tab.id}
            >
              <span>{tab.label}</span>
              {badgeCount > 0 && <span className="adm-tab-badge">{badgeCount}</span>}
            </button>
          );
        })}
      </nav>

      {actionError && (
        <div role="alert" style={{ marginBottom: 12, padding: 12, color: "#FCA5A5", background: "#451A1A", borderRadius: 10, fontSize: 13 }}>
          {actionError}
        </div>
      )}
      {activeTab === "staff" && createdStaffCredentials && (
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="created-staff-title"
          style={{ ...cardStyle, marginBottom: 14, border: `1px solid ${C.gold}` }}
        >
          <h3 id="created-staff-title" style={{ margin: "0 0 10px", color: C.ink }}>Staff account created</h3>
          <div style={{ color: C.gray, fontSize: 13, lineHeight: 1.7 }}>
            <div>Name: {createdStaffCredentials.name}</div>
            <div>Login ID: {createdStaffCredentials.email}</div>
            <div>
              Temporary password: <strong style={{ color: C.ink, userSelect: "all" }}>{createdStaffCredentials.temporaryPassword}</strong>
            </div>
            <div>
              {createdStaffCredentials.emailSent
                ? "Welcome email sent."
                : "Account ban gaya, email nahi gaya, WhatsApp wala button use karo."}
            </div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 9, marginTop: 14 }}>
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setCreatedStaffCredentials(null)}
              style={{ ...buttonStyle, width: "auto", display: "inline-flex", alignItems: "center", textDecoration: "none" }}
            >
              WhatsApp par bhejo
            </a>
            <button type="button" onClick={() => setCreatedStaffCredentials(null)} style={{ ...buttonStyle, width: "auto", background: C.cardAlt }}>
              Close
            </button>
          </div>
        </section>
      )}

      {activeTab === "staff" && (
        <div>
          <div className="adm-toolbar">
            <input
              type="search"
              className="adm-search"
              aria-label="Search staff directory"
              placeholder="Search name, phone, role, shift…"
              value={staffSearch}
              onChange={(event) => setStaffSearch(event.target.value)}
            />
            <div className="adm-toolbar-group">
              <div className="adm-view-toggle" role="group" aria-label="Staff layout view">
                <button type="button" className={staffViewMode === "cards" ? "is-active" : ""} onClick={() => setStaffViewMode("cards")}>Cards</button>
                <button type="button" className={staffViewMode === "table" ? "is-active" : ""} onClick={() => setStaffViewMode("table")}>Table</button>
              </div>
              <button
                type="button"
                onClick={() => setAddStaffOpen((open) => !open)}
                aria-expanded={addStaffOpen}
                className={`adm-btn ${addStaffOpen ? "" : "adm-btn-primary"}`}
              >
                {addStaffOpen ? "✕ Close form" : "+ Add staff profile"}
              </button>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: isMobile || !addStaffOpen ? "1fr" : "minmax(280px, 360px) 1fr", gap: 14 }}>
          {addStaffOpen && (
            <form onSubmit={handleAddStaff} style={{ ...cardStyle, display: "grid", alignContent: "start", gap: 12 }}>
            <div style={{ color: C.gray, fontSize: 12 }}>
              Temporary password server par generate hoga. Staff ko email bheja jayega aur aap WhatsApp se bhi share kar sakte hain.
            </div>
            <label style={labelStyle}>
              Name
              <input required maxLength={80} value={newStaff.name} onChange={(event) => setNewStaff((form) => ({ ...form, name: event.target.value }))} style={inputStyle} />
            </label>
            <label style={labelStyle}>
              Role
              <select value={newStaff.role} onChange={(event) => setNewStaff((form) => ({ ...form, role: event.target.value }))} style={inputStyle}>
                {ROLES.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
              </select>
            </label>
            <label style={labelStyle}>
              Duty role
              <select value={newStaff.dutyRole} onChange={(event) => setNewStaff((form) => ({ ...form, dutyRole: event.target.value }))} style={inputStyle}>
                <option value="">Unassigned</option>
                {dutyRoles.filter((role) => role.active !== false).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
              </select>
            </label>
            <label style={labelStyle}>
              Monthly salary (₹)
              <input required type="number" min="0" step="0.01" value={newStaff.monthlySalary} onChange={(event) => setNewStaff((form) => ({ ...form, monthlySalary: event.target.value }))} style={inputStyle} />
            </label>
            <label style={labelStyle}>
              Shift
              <select value={newStaff.shiftId} onChange={(event) => setNewStaff((form) => ({ ...form, shiftId: event.target.value }))} style={inputStyle}>
                <option value="">No shift</option>
                {Object.entries(shifts).map(([shiftId, shift]) => <option key={shiftId} value={shiftId}>{shift.name}</option>)}
              </select>
            </label>
            <label style={labelStyle}>
              Firebase account setup
              <select value={newStaff.accountMode} onChange={(event) => setNewStaff((form) => ({ ...form, accountMode: event.target.value }))} style={inputStyle}>
                <option value="create">Create new Auth account</option>
                <option value="existing">Link existing Auth UID</option>
              </select>
            </label>
            {newStaff.accountMode === "create" ? (
              <>
                <label style={labelStyle}>
                  Staff email
                  <input required type="email" autoComplete="email" value={newStaff.email} onChange={(event) => setNewStaff((form) => ({ ...form, email: event.target.value }))} style={inputStyle} />
                </label>
                <label style={labelStyle}>
                  Staff WhatsApp number
                  <input required type="tel" autoComplete="tel" value={newStaff.phone} onChange={(event) => setNewStaff((form) => ({ ...form, phone: event.target.value }))} placeholder="10-digit number or +country code" style={inputStyle} />
                </label>
              </>
            ) : (
              <label style={labelStyle}>
                Existing Firebase Auth UID
                <input required value={newStaff.uid} onChange={(event) => setNewStaff((form) => ({ ...form, uid: event.target.value }))} style={inputStyle} />
              </label>
            )}
            <label style={{ display: "flex", alignItems: "center", gap: 9, color: C.ink, fontSize: 13, fontWeight: 700 }}>
              <input type="checkbox" checked={newStaff.active} onChange={(event) => setNewStaff((form) => ({ ...form, active: event.target.checked }))} />
              Active staff
            </label>
            <button type="submit" disabled={busyId === "add-staff"} style={buttonStyle}>
              {busyId === "add-staff" ? "Adding..." : "Add staff"}
            </button>
            </form>
          )}

          <section className="adm-card">
            <div className="adm-toolbar" style={{ marginBottom: 12 }}>
              <h3 className="adm-card-title">Existing staff ({filteredStaffMembers.length}{staffSearch ? ` / ${members.length}` : ""})</h3>
            </div>
            {staffLoadError && (
              <div role="alert" style={{ marginBottom: 8, color: "#FCA5A5", fontSize: 12 }}>
                {staffLoadError}
              </div>
            )}
            {filteredStaffMembers.length === 0
              ? <div style={{ color: "var(--adm-muted)", fontSize: 13 }}>{members.length ? "No staff match your search." : "No staff profiles found."}</div>
              : staffViewMode === "cards" ? (
                <div className="adm-staff-grid">
                  {filteredStaffMembers.map((member) => {
                    const rowState = staffSaveStates[`${member.id}-row`];
                    const welcomeUrl = staffWelcomeWhatsAppUrl(
                      member,
                      staffDrafts[member.id]?.name ?? displayStaffName(member),
                      staffDrafts[member.id]?.phone ?? staffPhone(member),
                    );
                    const isActive = member.active !== false;
                    return (
                      <article key={member.id} className={`adm-staff-card${isActive ? "" : " is-inactive"}`}>
                        <div className="adm-staff-card-head">
                          <div className="adm-staff-identity">
                            <span className="adm-avatar" aria-hidden="true">{staffInitials(member)}</span>
                            <div className="adm-staff-name-wrap">
                              <h4 className="adm-staff-name">{displayStaffName(member) || "Unnamed Staff"}</h4>
                              <div className="adm-staff-meta">
                                <span className="adm-badge is-orange">{member.role || "staff"}</span>
                                {member.dutyRole && <span className="adm-badge is-blue">{dutyRoleLabels[member.dutyRole] || member.dutyRole}</span>}
                                {!member.shiftId && <span className="adm-badge is-red">No shift</span>}
                              </div>
                            </div>
                          </div>
                          <span className={`adm-badge ${isActive ? "is-green" : "is-red"}`}>{isActive ? "Active" : "Inactive"}</span>
                        </div>

                        <div className="adm-staff-fields">
                          <label className="adm-staff-field">Name
                            <input
                              aria-label={`Name for ${member.id}`}
                              maxLength={80}
                              placeholder="Naam daalo"
                              value={staffDrafts[member.id]?.name ?? displayStaffName(member) ?? ""}
                              onChange={(event) => setStaffDrafts((current) => ({ ...current, [member.id]: { ...current[member.id], name: event.target.value } }))}
                            />
                            {renderStaffSaveStatus(member, "name")}
                          </label>
                          <label className="adm-staff-field">WhatsApp
                            <input
                              aria-label={`WhatsApp number for ${member.id}`}
                              type="tel"
                              autoComplete="tel"
                              value={staffDrafts[member.id]?.phone ?? staffPhone(member) ?? ""}
                              onChange={(event) => setStaffDrafts((current) => ({ ...current, [member.id]: { ...current[member.id], phone: event.target.value } }))}
                              placeholder="+91..."
                            />
                            {renderStaffSaveStatus(member, "phone")}
                          </label>
                          <label className="adm-staff-field">Shift
                            <select
                              aria-label={`Shift for ${member.id}`}
                              value={staffDrafts[member.id]?.shiftId ?? staffShiftId(member) ?? ""}
                              onChange={(event) => setStaffDrafts((current) => ({ ...current, [member.id]: { ...current[member.id], shiftId: event.target.value } }))}
                            >
                              <option value="">No shift</option>
                              {Object.entries(shifts).map(([shiftId, shift]) => <option key={shiftId} value={shiftId}>{shift.name}</option>)}
                            </select>
                            {renderStaffSaveStatus(member, "shiftId")}
                          </label>
                          <label className="adm-staff-field">Monthly Salary (₹)
                            <input
                              aria-label={`Monthly salary for ${member.id}`}
                              type="number"
                              min="0"
                              step="0.01"
                              value={staffDrafts[member.id]?.monthlySalary ?? legacyPayroll[member.id]?.monthlySalary ?? (staffMonthlySalary(member) || "")}
                              onChange={(event) => setStaffDrafts((current) => ({ ...current, [member.id]: { ...current[member.id], monthlySalary: event.target.value } }))}
                            />
                            {renderStaffSaveStatus(member, "monthlySalary")}
                          </label>
                          <label className="adm-staff-field">Role
                            <select
                              aria-label={`Role for ${member.id}`}
                              value={staffDrafts[member.id]?.role ?? member.role ?? "staff"}
                              onChange={(event) => setStaffDrafts((current) => ({ ...current, [member.id]: { ...current[member.id], role: event.target.value } }))}
                            >
                              {ROLES.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
                            </select>
                            {renderStaffSaveStatus(member, "role")}
                          </label>
                          <label className="adm-staff-field">Duty Role
                            <select
                              aria-label={`Duty role for ${member.id}`}
                              value={staffDrafts[member.id]?.dutyRole ?? member.dutyRole ?? ""}
                              onChange={(event) => setStaffDrafts((current) => ({ ...current, [member.id]: { ...current[member.id], dutyRole: event.target.value } }))}
                            >
                              <option value="">Unassigned</option>
                              {member.dutyRole && !dutyRoles.some((entry) => entry.id === member.dutyRole && entry.active !== false)
                                && <option value={member.dutyRole}>{dutyRoleLabels[member.dutyRole] || member.dutyRole} (Inactive)</option>}
                              {dutyRoles.filter((entry) => entry.active !== false).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                            </select>
                            {renderStaffSaveStatus(member, "dutyRole")}
                          </label>
                        </div>

                        <div className="adm-staff-toggles">
                          <label style={{ color: isActive ? "#86efac" : "var(--adm-muted)" }}>
                            <input type="checkbox" checked={isActive} onChange={(event) => handleToggleActive(member, event.target.checked)} />
                            Active
                          </label>
                          <label>
                            <input
                              type="checkbox"
                              aria-label={`Skip geofence for ${member.id}`}
                              checked={staffDrafts[member.id]?.skipGeofence ?? member.skipGeofence === true}
                              onChange={(event) => setStaffDrafts((current) => ({
                                ...current,
                                [member.id]: { ...current[member.id], skipGeofence: event.target.checked },
                              }))}
                            />
                            Skip geofence
                          </label>
                        </div>

                        <div className="adm-staff-actions">
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                            <button
                              type="button"
                              disabled={rowState?.status === "saving"}
                              onClick={() => void handleSaveStaffRow(member)}
                              className="adm-btn adm-btn-primary adm-btn-sm"
                            >
                              {rowState?.status === "saving" ? "Saving…" : "Save Changes"}
                            </button>
                            {welcomeUrl ? (
                              <a
                                href={welcomeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="adm-btn adm-btn-green adm-btn-sm"
                              >
                                WhatsApp
                              </a>
                            ) : (
                              <button type="button" disabled className="adm-btn adm-btn-sm">
                                No Phone
                              </button>
                            )}
                          </div>
                          {rowState?.status === "saved" && <small style={{ color: "#86efac", fontWeight: 700 }}>Saved ✓</small>}
                          {rowState?.status === "error" && <small role="alert" style={{ color: "#FCA5A5" }}>{rowState.message}</small>}
                        </div>
                        <div className="adm-staff-uid" title={member.id}>UID: {member.id}</div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="adm-table-wrap">
                  <table className="adm-table" style={{ minWidth: 1320 }}>
                    <thead>
                      <tr>
                        {["Name", "WhatsApp number", "Shift", "Role", "Duty role", "Monthly salary", "Status", "Skip geofence", "Auth UID", "Save", "WhatsApp welcome"].map((heading) => (
                          <th key={heading}>{heading}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredStaffMembers.map((member) => (
                        <tr key={member.id}>
                          <td style={{ padding: "8px", borderBottom: `1px solid ${C.line}` }}>
                            <input
                              aria-label={`Name for ${member.id}`}
                              maxLength={80}
                              placeholder="Naam daalo"
                              value={staffDrafts[member.id]?.name ?? displayStaffName(member) ?? ""}
                              onChange={(event) => setStaffDrafts((current) => ({ ...current, [member.id]: { ...current[member.id], name: event.target.value } }))}
                              style={{ ...inputStyle, minWidth: 120, padding: "7px 8px" }}
                            />
                            {renderStaffSaveStatus(member, "name")}
                          </td>
                          <td style={{ padding: "8px", borderBottom: `1px solid ${C.line}` }}>
                            <input
                              aria-label={`WhatsApp number for ${member.id}`}
                              type="tel"
                              autoComplete="tel"
                              value={staffDrafts[member.id]?.phone ?? staffPhone(member) ?? ""}
                              onChange={(event) => setStaffDrafts((current) => ({ ...current, [member.id]: { ...current[member.id], phone: event.target.value } }))}
                              placeholder="+91..."
                              style={{ ...inputStyle, minWidth: 145, padding: "7px 8px" }}
                            />
                            {renderStaffSaveStatus(member, "phone")}
                          </td>
                          <td style={{ padding: "8px", borderBottom: `1px solid ${C.line}` }}>
                            <select
                              aria-label={`Shift for ${member.id}`}
                              value={staffDrafts[member.id]?.shiftId ?? staffShiftId(member) ?? ""}
                              onChange={(event) => setStaffDrafts((current) => ({ ...current, [member.id]: { ...current[member.id], shiftId: event.target.value } }))}
                              style={{ ...inputStyle, minWidth: 110, padding: "7px 8px" }}
                            >
                              <option value="">No shift</option>
                              {Object.entries(shifts).map(([shiftId, shift]) => <option key={shiftId} value={shiftId}>{shift.name}</option>)}
                            </select>
                            {!member.shiftId && <small style={{ display: "block", color: "#FCA5A5" }}>No shift assigned</small>}
                            {renderStaffSaveStatus(member, "shiftId")}
                          </td>
                          <td style={{ padding: "8px", borderBottom: `1px solid ${C.line}` }}>
                            <select
                              aria-label={`Role for ${member.id}`}
                              value={staffDrafts[member.id]?.role ?? member.role ?? "staff"}
                              onChange={(event) => setStaffDrafts((current) => ({ ...current, [member.id]: { ...current[member.id], role: event.target.value } }))}
                              style={{ ...inputStyle, minWidth: 110, padding: "7px 8px" }}
                            >
                              {ROLES.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
                            </select>
                            {renderStaffSaveStatus(member, "role")}
                          </td>
                          <td style={{ padding: "8px", borderBottom: `1px solid ${C.line}` }}>
                            <select
                              aria-label={`Duty role for ${member.id}`}
                              value={staffDrafts[member.id]?.dutyRole ?? member.dutyRole ?? ""}
                              onChange={(event) => setStaffDrafts((current) => ({ ...current, [member.id]: { ...current[member.id], dutyRole: event.target.value } }))}
                              style={{ ...inputStyle, minWidth: 120, padding: "7px 8px" }}
                            >
                              <option value="">Unassigned</option>
                              {member.dutyRole && !dutyRoles.some((entry) => entry.id === member.dutyRole && entry.active !== false)
                                && <option value={member.dutyRole}>{dutyRoleLabels[member.dutyRole] || member.dutyRole} (Inactive)</option>}
                              {dutyRoles.filter((entry) => entry.active !== false).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                            </select>
                            {renderStaffSaveStatus(member, "dutyRole")}
                          </td>
                          <td style={{ padding: "8px", borderBottom: `1px solid ${C.line}` }}>
                            <input
                              aria-label={`Monthly salary for ${member.id}`}
                              type="number"
                              min="0"
                              step="0.01"
                              value={staffDrafts[member.id]?.monthlySalary ?? legacyPayroll[member.id]?.monthlySalary ?? (staffMonthlySalary(member) || "")}
                              onChange={(event) => setStaffDrafts((current) => ({ ...current, [member.id]: { ...current[member.id], monthlySalary: event.target.value } }))}
                              style={{ ...inputStyle, minWidth: 120, padding: "7px 8px" }}
                            />
                            {renderStaffSaveStatus(member, "monthlySalary")}
                          </td>
                          <td style={{ padding: "8px", borderBottom: `1px solid ${C.line}` }}>
                            <label style={{ display: "flex", alignItems: "center", gap: 6, color: member.active === false ? C.gray : C.green }}>
                              <input type="checkbox" checked={member.active !== false} onChange={(event) => handleToggleActive(member, event.target.checked)} />
                              {member.active === false ? "Inactive" : "Active"}
                            </label>
                            {renderStaffSaveStatus(member, "active")}
                          </td>
                          <td style={{ padding: "8px", borderBottom: `1px solid ${C.line}` }}>
                            <label style={{ display: "flex", alignItems: "center", gap: 6, color: C.gray }}>
                              <input
                                type="checkbox"
                                aria-label={`Skip geofence for ${member.id}`}
                                checked={staffDrafts[member.id]?.skipGeofence ?? member.skipGeofence === true}
                                onChange={(event) => setStaffDrafts((current) => ({
                                  ...current,
                                  [member.id]: { ...current[member.id], skipGeofence: event.target.checked },
                                }))}
                              />
                              Skip geofence
                            </label>
                            {renderStaffSaveStatus(member, "skipGeofence")}
                          </td>
                          <td style={{ padding: "10px 8px", borderBottom: `1px solid ${C.line}`, fontSize: 11 }}>{member.id}</td>
                          <td style={{ padding: "8px", borderBottom: `1px solid ${C.line}` }}>
                            {(() => {
                              const rowState = staffSaveStates[`${member.id}-row`];
                              return (
                                <div style={{ display: "grid", gap: 5, minWidth: 90 }}>
                                  <button
                                    type="button"
                                    disabled={rowState?.status === "saving"}
                                    onClick={() => void handleSaveStaffRow(member)}
                                    style={{ ...buttonStyle, padding: "7px 9px", whiteSpace: "nowrap" }}
                                  >
                                    {rowState?.status === "saving" ? "Saving..." : "Save row"}
                                  </button>
                                  {rowState?.status === "saved" && <small style={{ color: C.green }}>Saved ✓</small>}
                                  {rowState?.status === "error" && <small role="alert" style={{ color: "#FCA5A5" }}>{rowState.message}</small>}
                                </div>
                              );
                            })()}
                          </td>
                          <td style={{ padding: "8px", borderBottom: `1px solid ${C.line}` }}>
                            {staffWelcomeWhatsAppUrl(
                              member,
                              staffDrafts[member.id]?.name ?? displayStaffName(member),
                              staffDrafts[member.id]?.phone ?? staffPhone(member),
                            ) ? (
                              <a
                                href={staffWelcomeWhatsAppUrl(
                                  member,
                                  staffDrafts[member.id]?.name ?? member.name,
                                  staffDrafts[member.id]?.phone ?? member.phone ?? "",
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{ ...buttonStyle, width: "auto", display: "inline-flex", alignItems: "center", textDecoration: "none", whiteSpace: "nowrap" }}
                              >
                                WhatsApp par bhejo
                              </a>
                            ) : (
                              <button type="button" disabled style={{ ...buttonStyle, width: "auto", padding: "8px 10px", whiteSpace: "nowrap", opacity: 0.55 }}>
                                Pehle number add karein
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
          </section>
                  </div>
        </div>
      )}

      {activeTab === "dutyTasks" && (
        <section style={{ display: "grid", gap: 14 }}>
          {dutyTaskError && <div role="alert" style={{ color: "#FCA5A5", background: "#451A1A", borderRadius: 9, padding: 10, fontSize: 12 }}>{dutyTaskError}</div>}
          {!canManageDutyTasks && !canAssignDutyTasks && <div style={{ color: C.gold, fontSize: 12 }}>Duty roles aur task templates sirf admin/owner edit kar sakte hain.</div>}

          <section style={cardStyle}>
            <h3 style={{ margin: "0 0 12px", color: C.ink, fontSize: 16 }}>Duty roles</h3>
            {canManageDutyTasks && (
              <form onSubmit={addDutyRole} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
                <input aria-label="New duty role name" value={dutyRoleDraft} onChange={(event) => setDutyRoleDraft(event.target.value)} placeholder="e.g. Barista" maxLength={40} style={{ ...inputStyle, flex: "1 1 200px" }} />
                <button type="submit" style={{ ...buttonStyle, width: "auto" }}>Add role</button>
              </form>
            )}
            <div style={{ display: "grid", gap: 8 }}>
              {dutyRoles.map((role) => (
                <div key={role.id} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <input aria-label={`Duty role name ${role.id}`} disabled={!canManageDutyTasks} value={dutyRoleNameDrafts[role.id] ?? role.name} onChange={(event) => setDutyRoleNameDrafts((current) => ({ ...current, [role.id]: event.target.value }))} style={{ ...inputStyle, flex: "1 1 180px" }} />
                  {canManageDutyTasks && <>
                    <button type="button" onClick={() => void saveDutyRoleName(role)} style={{ ...buttonStyle, width: "auto", padding: "8px 10px" }}>Rename</button>
                    <button type="button" onClick={() => void toggleDutyRole(role, role.active === false)} style={{ ...buttonStyle, width: "auto", padding: "8px 10px", background: role.active === false ? C.green : C.cardAlt }}>
                      {role.active === false ? "Turn on" : "Turn off"}
                    </button>
                  </>}
                  <span style={{ color: role.active === false ? C.gray : C.green, fontSize: 11 }}>{role.active === false ? "Off" : "On"} · {role.id}</span>
                </div>
              ))}
              {!dutyRoles.length && <div style={{ color: C.gray, fontSize: 12 }}>Duty roles load ho rahe hain ya available nahi hain.</div>}
            </div>
          </section>

          <section style={cardStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
              <h3 style={{ margin: 0, color: C.ink, fontSize: 16 }}>Task templates</h3>
              {canManageDutyTasks && <button type="button" onClick={() => void loadDefaultChecklist()} style={{ ...buttonStyle, width: "auto" }}>Load default checklist</button>}
            </div>
            {canManageDutyTasks && (
              <form onSubmit={saveTaskTemplate} style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: 9, marginBottom: 16 }}>
                <label style={labelStyle}>Duty role
                  <select value={templateDraft.dutyRole} onChange={(event) => setTemplateDraft((current) => ({ ...current, dutyRole: event.target.value }))} style={inputStyle}>
                    {dutyRoles.map((role) => <option key={role.id} value={role.id}>{role.name}{role.active === false ? " (Off)" : ""}</option>)}
                  </select>
                </label>
                <label style={labelStyle}>Task title
                  <input required maxLength={120} value={templateDraft.title} onChange={(event) => setTemplateDraft((current) => ({ ...current, title: event.target.value }))} style={inputStyle} />
                </label>
                <label style={labelStyle}>Section
                  <select value={templateDraft.section} onChange={(event) => setTemplateDraft((current) => ({ ...current, section: event.target.value }))} style={inputStyle}>
                    {["opening", "service", "closing"].map((section) => <option key={section} value={section}>{section[0].toUpperCase() + section.slice(1)}</option>)}
                  </select>
                </label>
                <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap", color: C.ink, fontSize: 12 }}>
                  <label><input type="checkbox" checked={templateDraft.requirePhoto} onChange={(event) => setTemplateDraft((current) => ({ ...current, requirePhoto: event.target.checked }))} /> Require photo</label>
                  <label><input type="checkbox" checked={templateDraft.requireNote} onChange={(event) => setTemplateDraft((current) => ({ ...current, requireNote: event.target.checked }))} /> Require note</label>
                  <button type="submit" style={{ ...buttonStyle, width: "auto" }}>{editingTemplateId ? "Save template" : "Add template"}</button>
                  {editingTemplateId && <button type="button" onClick={() => { setEditingTemplateId(""); setTemplateDraft((current) => ({ ...current, title: "", section: "opening", requirePhoto: false, requireNote: false })); }} style={{ ...buttonStyle, width: "auto", background: C.cardAlt }}>Cancel edit</button>}
                </div>
              </form>
            )}
            <div style={{ display: "grid", gap: 12 }}>
              {dutyRoles.map((role) => {
                const templates = taskTemplates.filter((task) => task.dutyRole === role.id)
                  .sort((a, b) => Number(a.order || 0) - Number(b.order || 0));
                return (
                  <section key={role.id} style={{ borderTop: `1px solid ${C.line}`, paddingTop: 10 }}>
                    <h4 style={{ margin: "0 0 8px", color: C.ink }}>{role.name} {role.active === false ? "(Off)" : ""}</h4>
                    {!templates.length && <div style={{ color: C.gray, fontSize: 12 }}>No task templates.</div>}
                    <div style={{ display: "grid", gap: 7 }}>
                      {templates.map((task, index) => (
                        <article key={task.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", border: `1px solid ${C.line}`, borderRadius: 8, padding: 9 }}>
                          <div style={{ color: C.ink, fontSize: 12 }}>
                            <strong>{task.title}</strong>
                            <span style={{ color: C.gray }}> · {task.section} · {task.active === false ? "Off" : "On"}</span>
                            {(task.requirePhoto || task.requireNote) && <small style={{ display: "block", color: C.gold, marginTop: 3 }}>{task.requirePhoto ? "Photo required" : ""}{task.requirePhoto && task.requireNote ? " · " : ""}{task.requireNote ? "Note required" : ""}</small>}
                          </div>
                          {canManageDutyTasks && <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                            <button type="button" disabled={index === 0} onClick={() => void moveTaskTemplate(task, -1)} style={{ ...buttonStyle, width: "auto", padding: "6px 8px" }}>↑</button>
                            <button type="button" disabled={index === templates.length - 1} onClick={() => void moveTaskTemplate(task, 1)} style={{ ...buttonStyle, width: "auto", padding: "6px 8px" }}>↓</button>
                            <button type="button" onClick={() => void toggleTaskTemplate(task, task.active === false)} style={{ ...buttonStyle, width: "auto", padding: "6px 8px", background: C.cardAlt }}>{task.active === false ? "Enable" : "Disable"}</button>
                            <button type="button" onClick={() => editTaskTemplate(task)} style={{ ...buttonStyle, width: "auto", padding: "6px 8px" }}>Edit</button>
                            <button type="button" onClick={() => void deleteTaskTemplate(task)} style={{ ...buttonStyle, width: "auto", padding: "6px 8px", background: "#7F1D1D" }}>Delete</button>
                          </div>}
                        </article>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          </section>

          <section style={cardStyle}>
            <h3 style={{ margin: "0 0 12px", color: C.ink, fontSize: 16 }}>Assign one-time task</h3>
            {canAssignDutyTasks && (
              <form onSubmit={assignExtraTask} style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: 9 }}>
                <label style={labelStyle}>Assign to
                  <select value={extraTaskDraft.targetType} onChange={(event) => setExtraTaskDraft((current) => ({ ...current, targetType: event.target.value, targetId: "" }))} style={inputStyle}>
                    <option value="staff">One staff member</option>
                    <option value="dutyRole">All staff in a duty role</option>
                  </select>
                </label>
                <label style={labelStyle}>{extraTaskDraft.targetType === "staff" ? "Staff member" : "Duty role"}
                  <select required value={extraTaskDraft.targetId} onChange={(event) => setExtraTaskDraft((current) => ({ ...current, targetId: event.target.value }))} style={inputStyle}>
                    <option value="">Select</option>
                    {extraTaskDraft.targetType === "staff"
                      ? members.filter((member) => member.active !== false).map((member) => <option key={member.id} value={member.id}>{displayStaffName(member)} · {dutyRoleLabels[member.dutyRole] || "Unassigned"}</option>)
                      : dutyRoles.filter((role) => role.active !== false).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
                  </select>
                </label>
                <label style={labelStyle}>Task title
                  <input required maxLength={120} value={extraTaskDraft.title} onChange={(event) => setExtraTaskDraft((current) => ({ ...current, title: event.target.value }))} style={inputStyle} />
                </label>
                <label style={labelStyle}>Date (IST)
                  <input required type="date" min={todayIST} value={extraTaskDraft.date} onChange={(event) => setExtraTaskDraft((current) => ({ ...current, date: event.target.value }))} style={inputStyle} />
                </label>
                <label style={labelStyle}>Deadline (optional, IST)
                  <input type="datetime-local" value={extraTaskDraft.deadline} onChange={(event) => setExtraTaskDraft((current) => ({ ...current, deadline: event.target.value }))} style={inputStyle} />
                </label>
                <button type="submit" disabled={assigningExtraTask} style={{ ...buttonStyle, width: "auto", alignSelf: "end" }}>{assigningExtraTask ? "Assigning..." : "Assign task"}</button>
              </form>
            )}
          </section>
        </section>
      )}

      {activeTab === "shifts" && (
        <section style={{ display: "grid", gap: 12 }}>
          {shiftSettingsLoading && <div style={{ color: C.gray }}>Shift settings load ho rahi hain...</div>}
          {!canEditShifts && <div style={{ color: C.gold, fontSize: 12 }}>Shift settings sirf admin/owner edit kar sakte hain.</div>}
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: 12 }}>
            {Object.entries(shiftDrafts).map(([shiftId, shift]) => (
              <section key={shiftId} style={cardStyle}>
                <h3 style={{ color: C.ink, margin: "0 0 12px" }}>Shift {shiftId === "morning" ? "A" : "B"}</h3>
                <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 10 }}>
                  {[
                    ["name", "Shift name", "text"],
                    ["startTime", "Start time", "time"],
                    ["endTime", "End time", "time"],
                    ["breakStart", "Rest starts (optional)", "time"],
                    ["breakEnd", "Rest ends (optional)", "time"],
                    ["halfDayLateMinutes", "Half Day after (minutes)", "number"],
                    ["lateGraceMinutes", "Late badge after (minutes)", "number"],
                    ["earlyLeaveHours", "Early leave threshold (hours)", "number"],
                  ].map(([field, label, type]) => {
                    const saveState = shiftSaveStates[`${shiftId}-${field}`];
                    return (
                      <label key={field} style={labelStyle}>
                        {label}
                        <input
                          type={type}
                          min={type === "number" ? 0 : undefined}
                          max={field === "earlyLeaveHours" ? 12 : 720}
                          step={field === "earlyLeaveHours" ? "0.5" : type === "number" ? "1" : undefined}
                          value={shift[field] ?? ""}
                          disabled={!canEditShifts}
                          onChange={(event) => setShiftDrafts((current) => ({
                            ...current,
                            [shiftId]: { ...current[shiftId], [field]: event.target.value },
                          }))}
                          onBlur={() => handleSaveShiftField(shiftId, field)}
                          style={inputStyle}
                        />
                        {saveState?.status === "saving" && <small style={{ color: C.gray }}>Saving...</small>}
                        {saveState?.status === "saved" && <small style={{ color: C.green }}>Saved ✓</small>}
                        {saveState?.status === "error" && <small role="alert" style={{ color: "#FCA5A5" }}>{saveState.message}</small>}
                      </label>
                    );
                  })}
                </div>
                {shift.breakStart && shift.breakEnd && (
                  <small style={{ display: "block", color: C.gray, marginTop: 10 }}>
                    Unpaid rest: {shift.breakStart}–{shift.breakEnd}
                  </small>
                )}
              </section>
            ))}
          </div>
        </section>
      )}

      {activeTab === "gps" && (
        <form onSubmit={handleSaveGps} style={{ ...cardStyle, maxWidth: 600, display: "grid", gap: 14 }}>
          <div>
            <h3 style={{ margin: 0, color: C.ink, fontSize: 16 }}>Restaurant geofence</h3>
            <div style={{ marginTop: 5, color: C.gray, fontSize: 12 }}>
              These coordinates and radius are used by staff GPS check-in.
            </div>
          </div>
          {gpsLoading && <div style={{ color: C.gray, fontSize: 12 }}>Loading saved GPS settings...</div>}
          <button type="button" onClick={handleUseCurrentLocation} disabled={gpsLocating} style={{ ...buttonStyle, justifySelf: "start" }}>
            {gpsLocating ? "Getting location..." : "Use Current Location"}
          </button>
          <label style={labelStyle}>
            Latitude
            <input required type="number" min="-90" max="90" step="any" value={gpsForm.lat} onChange={(event) => setGpsForm((form) => ({ ...form, lat: event.target.value }))} style={inputStyle} />
          </label>
          <label style={labelStyle}>
            Longitude
            <input required type="number" min="-180" max="180" step="any" value={gpsForm.lng} onChange={(event) => setGpsForm((form) => ({ ...form, lng: event.target.value }))} style={inputStyle} />
          </label>
          <label style={labelStyle}>
            Allowed radius (meters)
            <input required type="number" min="1" max="10000" step="1" value={gpsForm.radius} onChange={(event) => setGpsForm((form) => ({ ...form, radius: event.target.value }))} style={inputStyle} />
          </label>
          {(gpsAccuracy != null || gpsForm.lat || gpsForm.lng) && (
            <div style={{ color: C.gray, fontSize: 12 }}>
              Preview: {gpsForm.lat}, {gpsForm.lng}
              {gpsAccuracy != null ? ` · Accuracy ±${gpsAccuracy} m` : ""}
            </div>
          )}
          {gpsSaved && (
            <a
              href={`https://www.google.com/maps?q=${gpsSaved.lat},${gpsSaved.lng}`}
              target="_blank"
              rel="noreferrer"
              style={{ color: C.gold, fontWeight: 800, fontSize: 13, justifySelf: "start" }}
            >
              Open in Maps
            </a>
          )}
          {gpsError && <div role="alert" style={{ color: "#FCA5A5", background: "#451A1A", borderRadius: 9, padding: 10, fontSize: 12 }}>{gpsError}</div>}
          <button type="submit" disabled={busyId === "gps"} style={{ ...buttonStyle, justifySelf: "start" }}>
            {busyId === "gps" ? "Saving..." : "Save Location"}
          </button>
        </form>
      )}

      {activeTab === "advances" && (
        <section style={{ display: "grid", gap: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(3, 1fr)", gap: 10 }}>
            {[
              ["Approved advances · selected month", approvedAdvanceSummary.month],
              ["Approved advances · overall", approvedAdvanceSummary.overall],
              ["Pending requests", pendingRequests.length],
            ].map(([label, value]) => (
              <div key={label} style={{ ...cardStyle, padding: 13 }}>
                <div style={{ color: C.gray, fontSize: 11 }}>{label}</div>
                <strong style={{ display: "block", color: C.gold, fontSize: 17, marginTop: 5 }}>
                  {typeof value === "number" && label !== "Pending requests" ? formatCurrency(value) : value}
                </strong>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddManualAdvance} style={{ ...cardStyle, display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(4, minmax(0, 1fr)) auto", gap: 10, alignItems: "end" }}>
            <label style={labelStyle}>
              Staff
              <select required value={advanceForm.staffId} onChange={(event) => setAdvanceForm((form) => ({ ...form, staffId: event.target.value }))} style={inputStyle}>
                <option value="">Select staff</option>
                {activeMembers.map((member) => <option key={member.id} value={member.id}>{displayStaffFallback(member)}</option>)}
              </select>
            </label>
            <label style={labelStyle}>
              Amount (₹)
              <input required type="number" min="0.01" max="10000000" step="0.01" value={advanceForm.amount} onChange={(event) => setAdvanceForm((form) => ({ ...form, amount: event.target.value }))} style={inputStyle} />
            </label>
            <label style={labelStyle}>
              Date
              <input required type="date" value={advanceForm.date} onChange={(event) => setAdvanceForm((form) => ({ ...form, date: event.target.value }))} style={inputStyle} />
            </label>
            <label style={labelStyle}>
              Note
              <input maxLength={500} value={advanceForm.note} onChange={(event) => setAdvanceForm((form) => ({ ...form, note: event.target.value }))} style={inputStyle} />
            </label>
            <button type="submit" disabled={busyId === "manual-advance"} style={buttonStyle}>
              {busyId === "manual-advance" ? "Saving..." : "Add approved advance"}
            </button>
          </form>

          <section style={cardStyle}>
            <h3 style={{ margin: "0 0 12px", color: C.ink, fontSize: 16 }}>Pending staff requests ({pendingRequests.length})</h3>
            {pendingRequests.length === 0
              ? <div style={{ color: C.gray, fontSize: 13 }}>No pending advance requests.</div>
              : (
                <div style={{ display: "grid", gap: 10 }}>
                  {pendingRequests.map((advance) => {
                    const staffId = getStaffId(advance);
                    const member = membersById.get(resolveCanonicalStaffId(staffId)) || members.find((entry) => entry.id === staffId);
                    const requestBusy = busyId === `advance-${advance.id}`;
                    const requestedAmt = Number(advance.requestedAmount ?? advance.amount ?? 0);
                    const draftAmt = advanceAmountDrafts[advance.id] ?? String(requestedAmt || "");
                    const parsedDraftAmt = Number(draftAmt);
                    const isPartialDraft = Number.isFinite(parsedDraftAmt) && parsedDraftAmt > 0 && Math.abs(parsedDraftAmt - requestedAmt) >= 0.01;
                    return (
                      <article key={`${advance.collectionName}-${advance.id}`} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, padding: 13, border: `1px solid ${C.line}`, borderRadius: 11 }}>
                        <div style={{ minWidth: 220, flex: 1 }}>
                          <div style={{ color: C.ink, fontWeight: 800 }}>{member ? displayStaffFallback(member) : advance.staffName || advance.name || staffId || "Unknown staff"}</div>
                          <div style={{ color: C.gray, fontSize: 12, marginTop: 4 }}>
                            Requested: <strong style={{ color: C.gold }}>{formatCurrency(requestedAmt)}</strong> · {advance.reason || advance.note || "No note"} · {advance.date || advance.month || ""}
                          </div>
                          {isPartialDraft && (
                            <div style={{ color: "#fbbf24", fontSize: 11, fontWeight: 700, marginTop: 4 }}>
                              ⚠ Partial approve: {formatCurrency(parsedDraftAmt)} (Requested: {formatCurrency(requestedAmt)})
                            </div>
                          )}
                          <input
                            aria-label={`Admin note for ${displayStaffFallback(member || { id: staffId })}`}
                            placeholder="Optional admin note"
                            value={advanceNoteDrafts[advance.id] || ""}
                            onChange={(event) => setAdvanceNoteDrafts((current) => ({ ...current, [advance.id]: event.target.value }))}
                            style={{ ...inputStyle, marginTop: 7, maxWidth: 340, padding: "7px 8px" }}
                          />
                        </div>
                        <div style={{ display: "flex", alignItems: "flex-end", gap: 8, flexWrap: "wrap" }}>
                          <label style={{ display: "grid", gap: 3, fontSize: 10, color: C.gray, fontWeight: 700 }}>
                            Approve ₹
                            <input
                              type="number"
                              min="1"
                              max="10000000"
                              step="1"
                              aria-label={`Approve amount for ${displayStaffFallback(member || { id: staffId })}`}
                              value={draftAmt}
                              onChange={(event) => setAdvanceAmountDrafts((current) => ({ ...current, [advance.id]: event.target.value }))}
                              style={{ ...inputStyle, width: 112, minHeight: 36, padding: "6px 8px", fontWeight: 800, color: C.gold }}
                            />
                          </label>
                          <button type="button" disabled={requestBusy} onClick={() => handleAdvanceDecision(advance, "Approved")} style={{ ...buttonStyle, minHeight: 36 }}>
                            {requestBusy ? "Saving..." : isPartialDraft ? `Approve ₹${parsedDraftAmt.toLocaleString("en-IN")}` : "Approve"}
                          </button>
                          <button type="button" disabled={requestBusy} onClick={() => handleAdvanceDecision(advance, "Rejected")} style={{ ...buttonStyle, minHeight: 36, background: "#5B2630", color: "#FCA5A5" }}>
                            Reject
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
          </section>

          <section style={cardStyle}>
            <h3 style={{ margin: "0 0 12px", color: C.ink, fontSize: 16 }}>Approved advance totals by staff</h3>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", color: C.ink, fontSize: 12 }}>
                <thead><tr style={{ textAlign: "left", color: C.gray }}>
                  {["Staff", `${month} approved`, "Overall approved", "Breakdown"].map((heading) => <th key={heading} style={{ padding: 9, borderBottom: `1px solid ${C.line}` }}>{heading}</th>)}
                </tr></thead>
                <tbody>{members.map((member) => {
                  const total = approvedAdvanceSummary.byStaff.get(member.id) || { month: 0, overall: 0 };
                  const seenNames = !displayStaffName(member)
                    ? [...(approvedAdvanceSummary.seenNamesByStaff.get(member.id) || [])]
                    : [];
                  return (
                    <tr key={member.id}>
                      <td style={{ padding: 9, borderBottom: `1px solid ${C.line}` }}>
                        {displayStaffFallback(member)}
                        {seenNames.length > 0 && (
                          <span style={{ display: "block", fontSize: 10, color: "#fbbf24", marginTop: 2 }}>
                            Seen in advances as: {seenNames.join(", ")}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: 9, borderBottom: `1px solid ${C.line}` }}>{formatCurrency(total.month)}</td>
                      <td style={{ padding: 9, borderBottom: `1px solid ${C.line}`, fontWeight: total.overall > 0 ? 800 : 400 }}>{formatCurrency(total.overall)}</td>
                      <td style={{ padding: 9, borderBottom: `1px solid ${C.line}` }}>
                        {total.overall > 0 ? (
                          <button
                            type="button"
                            onClick={() => viewStaffAdvanceBreakdown(member.id)}
                            style={{ ...buttonStyle, padding: "5px 10px", fontSize: 11, background: "rgba(249,115,22,0.16)", color: "#fdba74", border: "1px solid rgba(249,115,22,0.35)" }}
                          >
                            View {formatCurrency(total.overall)}
                          </button>
                        ) : "—"}
                      </td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          </section>

          <section ref={advanceHistoryRef} style={cardStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
              <h3 style={{ margin: 0, color: C.ink, fontSize: 16 }}>
                Advance history ({advanceHistory.length}{advanceHistory.length ? ` · Total ${formatCurrency(advanceHistoryTotal)}` : ""})
              </h3>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <select aria-label="Filter advances by staff" value={advanceFilterStaff} onChange={(event) => setAdvanceFilterStaff(event.target.value)} style={{ ...inputStyle, width: 180 }}>
                  <option value="all">All staff</option>
                  {members.map((member) => <option key={member.id} value={member.id}>{displayStaffFallback(member)}</option>)}
                </select>
                <select aria-label="Filter advances by month" value={advanceFilterMonth} onChange={(event) => setAdvanceFilterMonth(event.target.value)} style={{ ...inputStyle, width: 150 }}>
                  <option value="all">All months</option>
                  {[...new Set(allAdvances.map(getAdvancePayrollMonth).filter(Boolean))].sort().reverse().map((entryMonth) => <option key={entryMonth} value={entryMonth}>{entryMonth}</option>)}
                </select>
                <select aria-label="Filter advances by status" value={advanceFilterStatus} onChange={(event) => setAdvanceFilterStatus(event.target.value)} style={{ ...inputStyle, width: 135 }}>
                  <option value="all">All statuses</option>
                  {["Approved", "Pending", "Rejected", "Cancelled"].map((statusOption) => <option key={statusOption} value={statusOption}>{statusOption}</option>)}
                </select>
                {(advanceFilterStaff !== "all" || advanceFilterMonth !== month || advanceFilterStatus !== "all") && (
                  <button
                    type="button"
                    onClick={() => {
                      setAdvanceFilterStaff("all");
                      setAdvanceFilterMonth(month);
                      setAdvanceFilterStatus("all");
                    }}
                    style={{ ...buttonStyle, padding: "7px 10px", fontSize: 11, background: "rgba(255,255,255,0.08)", color: C.ink }}
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 700, color: C.ink, fontSize: 12 }}>
                <thead><tr style={{ textAlign: "left", color: C.gray }}>
                  {["Date", "Staff", "Amount", "Status", "Source", "Note", "Action"].map((heading) => <th key={heading} style={{ padding: 9, borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap" }}>{heading}</th>)}
                </tr></thead>
                <tbody>
                  {advanceHistory.map((advance) => {
                    const rawStaffId = getStaffId(advance);
                    const canonicalId = resolveCanonicalStaffId(rawStaffId);
                    const member = membersById.get(canonicalId) || members.find((entry) => entry.id === rawStaffId);
                    const memberName = member ? displayStaffName(member) : "";
                    const fallbackLabel = String(advance.staffName || advance.name || member?.email || member?.phone || rawStaffId || "Unknown").trim();
                    const isUnlinked = !member || !memberName;
                    const cancelled = String(advance.status || "").toLowerCase() === "cancelled";
                    const rowBusy = busyId === `cancel-advance-${advance.id}`;
                    return (
                      <tr key={`${advance.collectionName}-${advance.id}`}>
                        <td style={{ padding: 9, borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap" }}>{advance.date || advance.month || "—"}</td>
                        <td style={{ padding: 9, borderBottom: `1px solid ${C.line}` }}>
                          {memberName || fallbackLabel}
                          {isUnlinked && (
                            <span style={{ display: "block", fontSize: 10, color: "#fbbf24", marginTop: 2 }}>
                              ⚠ {!member ? `Unlinked ID: ${rawStaffId || "missing"}` : `No name on staff doc (${member.id})`}
                            </span>
                          )}
                        </td>
                        <td style={{ padding: 9, borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap" }}>
                          {formatCurrency(Number(advance.amount || 0))}
                          {advance.requestedAmount != null && Math.abs(Number(advance.requestedAmount) - Number(advance.amount || 0)) >= 0.01 && (
                            <span style={{ display: "block", fontSize: 10, color: "#fbbf24", marginTop: 2 }}>
                              Req: {formatCurrency(Number(advance.requestedAmount))}
                            </span>
                          )}
                        </td>
                        <td style={{ padding: 9, borderBottom: `1px solid ${C.line}` }}>{advance.status || "Pending"}</td>
                        <td style={{ padding: 9, borderBottom: `1px solid ${C.line}` }}>{advance.source || "request"}</td>
                        <td style={{ padding: 9, borderBottom: `1px solid ${C.line}` }}>{advance.note || advance.reason || "—"}</td>
                        <td style={{ padding: 9, borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap" }}>
                          {!cancelled && (
                            <div style={{ display: "inline-flex", gap: 6 }}>
                              <button
                                type="button"
                                disabled={rowBusy || busyId === `edit-advance-${advance.id}`}
                                onClick={() => openEditAdvance(advance)}
                                style={{ ...buttonStyle, padding: "6px 9px", background: "rgba(249,115,22,0.18)", color: "#fdba74", border: "1px solid rgba(249,115,22,0.4)" }}
                              >
                                Edit
                              </button>
                              <button type="button" disabled={rowBusy} onClick={() => handleCancelAdvance(advance)} style={{ ...buttonStyle, padding: "6px 9px", background: "#5B2630", color: "#FCA5A5" }}>{rowBusy ? "..." : "Cancel"}</button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {!advanceHistory.length && <tr><td colSpan={7} style={{ padding: 14, color: C.gray, textAlign: "center" }}>No advances match these filters.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </section>
      )}

      {activeTab === "leaves" && (
        <section style={{ ...cardStyle, display: "grid", gap: 12 }}>
          <h3 style={{ margin: 0, color: C.ink, fontSize: 16 }}>Staff leave requests ({leaveRequests.length})</h3>
          {leaveRequests.length === 0
            ? <div style={{ color: C.gray, fontSize: 13 }}>No leave requests yet.</div>
            : [...leaveRequests].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map((leave) => {
              const member = members.find((entry) => entry.id === leave.staffId);
              const status = String(leave.status || "pending").toLowerCase();
              const decisionBusy = busyId === `leave-${leave.id}`;
              const statusColor = status === "approved" ? C.green
                : status === "rejected" || status === "cancelled" ? "#FCA5A5" : C.gold;
              return (
                <article key={leave.id} style={{ padding: 13, border: `1px solid ${C.line}`, borderRadius: 11, display: "grid", gap: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <div>
                      <strong style={{ color: C.ink }}>{member ? displayStaffName(member) : leave.staffName || leave.staffId}</strong>
                      <div style={{ color: C.gray, fontSize: 12, marginTop: 4 }}>{leave.fromDate} – {leave.toDate} · {leave.type}</div>
                      <div style={{ color: C.gray, fontSize: 12, marginTop: 3 }}>{leave.reason}</div>
                    </div>
                    <strong style={{ color: statusColor, textTransform: "capitalize" }}>{status}</strong>
                  </div>
                  {leave.adminNote && <div style={{ color: C.gray, fontSize: 12 }}>Admin note: {leave.adminNote}</div>}
                  {status === "pending" && (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      <input
                        aria-label={`Admin note for ${leave.staffName || leave.staffId}`}
                        maxLength={500}
                        placeholder="Optional admin note"
                        value={leaveNoteDrafts[leave.id] || ""}
                        onChange={(event) => setLeaveNoteDrafts((current) => ({ ...current, [leave.id]: event.target.value }))}
                        style={{ ...inputStyle, maxWidth: 360 }}
                      />
                      <button type="button" disabled={decisionBusy} onClick={() => handleLeaveDecision(leave, "approved")} style={buttonStyle}>
                        {decisionBusy ? "Saving..." : "Approve"}
                      </button>
                      <button type="button" disabled={decisionBusy} onClick={() => handleLeaveDecision(leave, "rejected")} style={{ ...buttonStyle, background: "#5B2630", color: "#FCA5A5" }}>
                        Reject
                      </button>
                    </div>
                  )}
                  {status === "approved" && (
                    <button type="button" disabled={decisionBusy} onClick={() => {
                      if (window.confirm("Approved leave cancel karein aur is request se bane attendance records hata dein?")) {
                        handleLeaveDecision(leave, "cancelled");
                      }
                    }} style={{ ...buttonStyle, justifySelf: "start", background: "#5B2630", color: "#FCA5A5" }}>
                      {decisionBusy ? "Cancelling..." : "Cancel approved leave"}
                    </button>
                  )}
                </article>
              );
            })}
        </section>
      )}

      {activeTab === "notifications" && canSendStaffNotifications && (
        <section style={{ display: "grid", gap: 14 }}>
          <form onSubmit={handleSendStaffNotification} style={{ ...cardStyle, display: "grid", gap: 12 }}>
            <div>
              <h3 style={{ margin: 0, color: C.ink, fontSize: 16 }}>Notification bhejo</h3>
              <div style={{ marginTop: 4, color: C.gray, fontSize: 12 }}>Sirf active staff members ko notification jayega.</div>
            </div>
            <label style={labelStyle}>
              Receiver
              <select value={notificationMode} onChange={(event) => setNotificationMode(event.target.value)} style={inputStyle}>
                <option value="single">Ek staff</option>
                <option value="multiple">Multiple staff</option>
                <option value="all">Sabhi active staff</option>
              </select>
            </label>
            {notificationMode === "all" ? (
              <div style={{ color: C.gray, fontSize: 12 }}>
                {members.filter(canReceiveStaffNotification).length} active staff ko bheja jayega.
              </div>
            ) : (
              <div style={{ display: "grid", gap: 9 }}>
                <label style={labelStyle}>
                  Staff search
                  <input
                    type="search"
                    value={notificationSearch}
                    onChange={(event) => setNotificationSearch(event.target.value)}
                    placeholder="Naam, role ya UID search karein"
                    style={inputStyle}
                  />
                </label>
                {notificationMode === "single" ? (
                  <label style={labelStyle}>
                    Staff member
                    <select required value={notificationStaffId} onChange={(event) => setNotificationStaffId(event.target.value)} style={inputStyle}>
                      <option value="">Select active staff</option>
                      {filteredNotificationMembers.map((member) => (
                        <option key={member.id} value={member.id}>{displayStaffName(member)} · {member.role || "staff"}</option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <fieldset style={{ border: `1px solid ${C.line}`, borderRadius: 9, padding: 10, maxHeight: 220, overflowY: "auto" }}>
                    <legend style={{ color: C.gray, fontSize: 12 }}>Active staff · {notificationStaffIds.length} selected</legend>
                    {filteredNotificationMembers.length === 0
                      ? <div style={{ color: C.gray, fontSize: 12 }}>Matching active staff nahi mila.</div>
                      : filteredNotificationMembers.map((member) => (
                        <label key={member.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 2px", color: C.ink, fontSize: 12 }}>
                          <input
                            type="checkbox"
                            checked={notificationStaffIds.includes(member.id)}
                            onChange={(event) => setNotificationStaffIds((current) => event.target.checked
                              ? [...new Set([...current, member.id])]
                              : current.filter((id) => id !== member.id))}
                          />
                          <span>{displayStaffName(member)} · {member.role || "staff"}</span>
                        </label>
                      ))}
                  </fieldset>
                )}
              </div>
            )}
            <label style={labelStyle}>
              Title · {notificationTitle.length}/60
              <input
                required
                maxLength={60}
                value={notificationTitle}
                onChange={(event) => setNotificationTitle(event.target.value)}
                style={inputStyle}
              />
            </label>
            <label style={labelStyle}>
              Message · {notificationMessage.length}/300
              <textarea
                required
                maxLength={300}
                rows={4}
                value={notificationMessage}
                onChange={(event) => setNotificationMessage(event.target.value)}
                style={{ ...inputStyle, resize: "vertical" }}
              />
            </label>
            <label style={labelStyle}>
              Type
              <select value={notificationType} onChange={(event) => setNotificationType(event.target.value)} style={inputStyle}>
                <option value="Info">Info</option>
                <option value="Important">Important</option>
                <option value="Warning">Warning</option>
              </select>
            </label>
            {notificationError && <div role="alert" style={{ color: "#FCA5A5", background: "#451A1A", borderRadius: 9, padding: 10, fontSize: 12 }}>{notificationError}</div>}
            {notificationSuccess && <div role="status" style={{ color: C.green, fontSize: 12 }}>{notificationSuccess}</div>}
            <button type="submit" disabled={sendingNotification || !notificationRecipients.length || notificationRecipients.length > 500} style={{ ...buttonStyle, justifySelf: "start" }}>
              {sendingNotification ? "Sending..." : "Notification bhejo"}
            </button>
            {notificationRecipients.length > 500 && (
              <div role="alert" style={{ color: "#FCA5A5", fontSize: 12 }}>Ek atomic send mein maximum 500 recipients allowed hain.</div>
            )}
          </form>

          <section style={cardStyle}>
            <h3 style={{ margin: "0 0 12px", color: C.ink, fontSize: 16 }}>Bheji hui notifications</h3>
            {notificationHistoryLoading
              ? <div style={{ color: C.gray, fontSize: 13 }}>Notification history load ho rahi hai...</div>
              : notificationHistory.length === 0
                ? <div style={{ color: C.gray, fontSize: 13 }}>Abhi koi notification nahi bheji gayi.</div>
                : <div style={{ display: "grid", gap: 10 }}>
                  {notificationHistory.map((group) => {
                    const createdAt = group.createdAt && typeof group.createdAt.toDate === "function"
                      ? group.createdAt.toDate()
                      : new Date(Number(group.createdAt || 0));
                    const typeColor = group.type === "Warning" ? "#FCA5A5"
                      : group.type === "Important" ? C.gold : C.blue;
                    return (
                      <article key={group.batchId} style={{ padding: 12, border: `1px solid ${C.line}`, borderRadius: 10, display: "grid", gap: 5 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                          <strong style={{ color: C.ink }}>{group.title}</strong>
                          <span style={{ color: typeColor, fontSize: 11, fontWeight: 800 }}>{group.type || "Info"}</span>
                        </div>
                        <div style={{ color: C.gray, fontSize: 12, whiteSpace: "pre-wrap" }}>{group.message}</div>
                        <div style={{ color: C.gray, fontSize: 11 }}>
                          To: {group.recipients.join(", ") || "—"}
                        </div>
                        <div style={{ color: C.gray, fontSize: 11 }}>
                          By {group.fromName || "Admin"} · {Number.isNaN(createdAt.getTime()) ? "Time unavailable" : createdAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                          {" · "}{group.readCount}/{group.recipients.length} read
                        </div>
                      </article>
                    );
                  })}
                </div>}
          </section>
        </section>
      )}

      {activeTab === "payroll" && (
        <section>
          <section style={{ ...cardStyle, marginBottom: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
              <h3 style={{ margin: 0, color: C.ink, fontSize: 16 }}>Duty task progress</h3>
              <label style={{ display: "flex", alignItems: "center", gap: 8, color: C.gray, fontSize: 12, fontWeight: 700 }}>
                Checklist date
                <input type="date" max={todayIST} value={progressDate} onChange={(event) => {
                  if (isValidDateKey(event.target.value) && event.target.value <= todayIST) setProgressDate(event.target.value);
                }} style={{ ...inputStyle, width: 170 }} />
              </label>
            </div>
            {dutyTaskError && <div role="alert" style={{ color: "#FCA5A5", fontSize: 12, marginBottom: 8 }}>{dutyTaskError}</div>}
            <div style={{ display: "grid", gap: 8 }}>
              {members.map((member) => {
                const record = taskProgressByStaff.get(member.id);
                const tasks = [...(record?.tasks || []), ...(record?.extraTasks || [])];
                const pending = tasks.filter((task) => task.done !== true);
                return (
                  <article key={member.id} style={{ padding: 10, border: `1px solid ${C.line}`, borderRadius: 9 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", color: C.ink, fontSize: 13 }}>
                      <strong>{displayStaffName(member)} · {dutyRoleLabels[member.dutyRole] || "Unassigned"}</strong>
                      <span style={{ color: C.gold, fontWeight: 800 }}>{tasks.filter((task) => task.done === true).length}/{tasks.length} done</span>
                    </div>
                    {!record
                      ? <div style={{ color: C.gray, fontSize: 12, marginTop: 5 }}>Is date ke liye checklist nahi bani.</div>
                      : <div style={{ color: C.gray, fontSize: 12, marginTop: 5 }}>
                        {pending.length
                          ? `Pending: ${pending.map((task) => task.title).join(", ")}`
                          : "All tasks complete."}
                      </div>}
                  </article>
                );
              })}
              {!members.length && <div style={{ color: C.gray, fontSize: 12 }}>Staff profiles available nahi hain.</div>}
            </div>
          </section>
          <div className="adm-toolbar">
            <div>
              <h3 className="adm-card-title" style={{ fontSize: 17 }}>Payroll &amp; Attendance</h3>
              <div style={{ marginTop: 3, color: "var(--adm-muted)", fontSize: 12 }}>GPS and manually marked attendance combined by unique staff/date.</div>
            </div>
            <div className="adm-toolbar-group">
              <input
                type="search"
                className="adm-search"
                aria-label="Search payroll staff"
                placeholder="Search staff, role or status…"
                value={payrollSearch}
                onChange={(event) => setPayrollSearch(event.target.value)}
                style={{ minWidth: 180 }}
              />
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  aria-label="Previous month"
                  onClick={() => {
                    const prev = shiftMonthKey(month, -1);
                    setGpsAttendanceLoading(true);
                    setManualAttendanceLoading(true);
                    setMonth(prev);
                  }}
                  style={{ ...buttonStyle, minWidth: 38, minHeight: 38, padding: "0 10px", fontSize: 16, background: C.cardAlt || "#1f2937", color: C.ink, border: `1px solid ${C.line}` }}
                >
                  ‹
                </button>
                <input
                  type="month"
                  aria-label="Select payroll month"
                  value={month}
                  onChange={(event) => {
                    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value)) {
                      setGpsAttendanceLoading(true);
                      setManualAttendanceLoading(true);
                      setMonth(event.target.value);
                    }
                  }}
                  style={{ ...inputStyle, width: 158, minHeight: 38, padding: "6px 10px", colorScheme: "dark" }}
                />
                <button
                  type="button"
                  aria-label="Next month"
                  onClick={() => {
                    const next = shiftMonthKey(month, 1);
                    setGpsAttendanceLoading(true);
                    setManualAttendanceLoading(true);
                    setMonth(next);
                  }}
                  style={{ ...buttonStyle, minWidth: 38, minHeight: 38, padding: "0 10px", fontSize: 16, background: C.cardAlt || "#1f2937", color: C.ink, border: `1px solid ${C.line}` }}
                >
                  ›
                </button>
              </div>
            </div>
          </div>

          <div className="adm-kpi-grid">
            {[
              ["Total Gross", payrollSummary.gross, "is-blue", null],
              ["Late Fines", payrollSummary.lateFine, payrollSummary.lateFine > 0 ? "is-red" : "", null],
              ["Advances", payrollSummary.advances, "is-gold", () => {
                setAdvanceFilterStaff("all");
                setAdvanceFilterMonth(month);
                setAdvanceFilterStatus("Approved");
                setActiveTab("advances");
              }],
              ["Total Paid", payrollSummary.paid, "is-green", null],
              ["Total Payable", payrollSummary.payable, "is-accent is-highlight", null],
            ].map(([label, amount, tone, onClick]) => (
              <div
                key={label}
                className={`adm-kpi-card ${tone}`}
                role={onClick ? "button" : undefined}
                tabIndex={onClick ? 0 : undefined}
                onClick={onClick || undefined}
                onKeyDown={onClick ? (event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onClick();
                  }
                } : undefined}
                style={onClick ? { cursor: "pointer" } : undefined}
                title={onClick ? "Click to open Advances" : undefined}
              >
                <span className="adm-kpi-label">{label} · {month}{onClick ? " ↗" : ""}</span>
                <strong className="adm-kpi-value">{formatCurrency(amount)}</strong>
              </div>
            ))}
          </div>

          <div className="adm-att-strip">
            {[
              ["Present", attendanceMonthlySummary.present, "is-green"],
              ["Half Day", attendanceMonthlySummary.halfDay, "is-amber"],
              ["Absent", attendanceMonthlySummary.absent, "is-red"],
              ["Leave", attendanceMonthlySummary.leave, "is-blue"],
              ["Late", attendanceMonthlySummary.late, "is-orange"],
              ["Pending", attendanceMonthlySummary.pending, attendanceMonthlySummary.pending > 0 ? "is-amber" : ""],
            ].map(([label, count, dotTone]) => (
              <div
                key={label}
                className="adm-att-pill"
                role={label === "Pending" ? "button" : undefined}
                tabIndex={label === "Pending" ? 0 : undefined}
                onClick={label === "Pending" ? () => pendingAttendanceRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }) : undefined}
                style={label === "Pending" ? { cursor: "pointer" } : undefined}
              >
                <span className="adm-att-pill-label">
                  <span className={`adm-att-dot ${dotTone}`} aria-hidden="true" />
                  {label}
                </span>
                <strong>{count}</strong>
              </div>
            ))}
          </div>

          <section ref={pendingAttendanceRef} className={`adm-card${pendingApprovalAttendance.length > 0 ? " adm-attention-card" : ""}`} style={{ marginBottom: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: pendingApprovalAttendance.length ? 10 : 0 }}>
              <h4 className="adm-card-title" style={{ fontSize: 14 }}>
                Pending Attendance Approvals
              </h4>
              <span className={`adm-badge ${pendingApprovalAttendance.length > 0 ? "is-amber" : "is-green"}`}>
                {pendingApprovalAttendance.length > 0 ? `${pendingApprovalAttendance.length} Pending` : "All Clear"}
              </span>
            </div>
            {pendingAttendanceError && (
              <div role="status" style={{ marginBottom: 8, color: C.gold, fontSize: 12 }}>
                {pendingAttendanceError}
              </div>
            )}
            {pendingAttendanceLoading
              ? <div style={{ color: C.gray, fontSize: 12 }}>Pending attendance load ho rahi hai...</div>
              : pendingApprovalAttendance.length === 0
                ? <div style={{ color: C.gray, fontSize: 12 }}>Koi attendance pending nahi hai.</div>
                : <div style={{ display: "grid", gap: 8 }}>
                  {pendingApprovalAttendance.map((record) => {
                    const member = membersById.get(resolveCanonicalStaffId(getStaffId(record)));
                    const busy = busyId === `review-${record.id}`;
                    const distance = record.distanceMeters ?? record.lastKnownCoords?.distanceMeters;
                    const accuracy = record.accuracyMeters ?? record.lastKnownCoords?.accuracy;
                    return (
                      <article key={record.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", padding: 10, border: `1px solid ${C.line}`, borderRadius: 9 }}>
                        <div style={{ color: C.ink, fontSize: 12 }}>
                          <strong>{displayStaffFallback(member || { id: getStaffId(record) })}</strong>
                          {" · "}{record.date} · {record.checkInAt ? formatIndiaTime(record.checkInAt) : "Time unavailable"}
                          <div style={{ color: C.gray, marginTop: 3 }}>
                            {Number.isFinite(Number(distance)) ? `Distance ${Math.round(Number(distance))}m` : "Distance unavailable"}
                            {" · "}{Number.isFinite(Number(accuracy)) ? `Accuracy ±${Math.round(Number(accuracy))}m` : "Accuracy unavailable"}
                            {" · "}{record.verifyReason || "GPS verification unavailable"}
                          </div>
                        </div>
                        <div style={{ display: "flex", gap: 7 }}>
                          <button type="button" disabled={busy} onClick={() => reviewPendingAttendance(record, true)} style={buttonStyle}>
                            {busy ? "Saving..." : "Approve"}
                          </button>
                          <button type="button" disabled={busy} onClick={() => reviewPendingAttendance(record, false)} style={{ ...buttonStyle, background: C.red }}>
                            Reject
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>}
          </section>

          <form onSubmit={handleMarkAttendance} style={{ ...cardStyle, display: "grid", gridTemplateColumns: isMobile ? "1fr" : "minmax(160px, 1fr) minmax(140px, 160px) minmax(130px, 150px) minmax(110px, 130px) auto", gap: 10, alignItems: "end", marginBottom: 14 }}>
            <label style={labelStyle}>
              Staff member
              <select required value={attendanceForm.staffId} onChange={(event) => {
                const nextStaffId = event.target.value;
                setAttendanceForm((form) => ({
                  ...form,
                  staffId: nextStaffId,
                  checkInTime: "",
                  status: form.status === "Half Day" ? "Present" : form.status,
                }));
              }} style={inputStyle}>
                <option value="">Select staff</option>
                {activeMembers.map((member) => <option key={member.id} value={member.id}>{displayStaffFallback(member)}</option>)}
              </select>
            </label>
            <label style={labelStyle}>
              Attendance date
              <input required type="date" max={todayIST} value={attendanceForm.date} onChange={(event) => {
                const nextDate = event.target.value;
                setAttendanceForm((form) => ({
                  ...form,
                  date: nextDate,
                  status: evaluateStatusForTime(form.staffId, nextDate, form.status, form.checkInTime),
                }));
              }} style={inputStyle} />
            </label>
            <label style={labelStyle}>
              Status
              <select value={attendanceForm.status} onChange={(event) => setAttendanceForm((form) => ({ ...form, status: event.target.value }))} style={inputStyle}>
                {ATTENDANCE_STATUSES.map((status) => <option key={status} value={status}>{status}</option>)}
              </select>
            </label>
            <label style={labelStyle}>
              In time (optional)
              <input type="time" value={attendanceForm.checkInTime} onChange={(event) => {
                const nextInTime = event.target.value;
                setAttendanceForm((form) => ({
                  ...form,
                  checkInTime: nextInTime,
                  status: nextInTime
                    ? evaluateStatusForTime(form.staffId, form.date, form.status === "Half Day" ? "Present" : form.status, nextInTime)
                    : form.status,
                }));
              }} style={inputStyle} />
            </label>
            <button type="submit" disabled={busyId === "attendance" || !activeMembers.length} style={buttonStyle}>
              {busyId === "attendance" ? "Saving..." : "Save Attendance"}
            </button>
          </form>

          {(gpsAttendanceLoading || manualAttendanceLoading) && (
            <div style={{ color: C.gray, padding: 12 }}>Attendance data load ho raha hai...</div>
          )}
          {hiddenUnnamedCount > 0 && (
            <div style={{ color: "#fbbf24", background: "rgba(251, 191, 36, 0.08)", border: "1px solid rgba(251, 191, 36, 0.25)", borderRadius: 10, padding: "8px 12px", fontSize: 12, marginBottom: 10 }}>
              ℹ {hiddenUnnamedCount} blank-name staff doc{hiddenUnnamedCount > 1 ? "s" : ""} (0 activity, ₹0 salary) payroll se hide kiye gaye hain. Naam/salary set karne ke liye Staff tab → Existing staff dekhein.
            </div>
          )}
          <section className="adm-card" style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div>
                <h4 className="adm-card-title" style={{ margin: 0, fontSize: 14 }}>
                  📅 Weekly Off Planner (Admin Control) · Max {PAYROLL_PAID_DAYS_CAP} Paid Days Rule
                </h4>
                <div style={{ color: "var(--adm-muted)", fontSize: 11, marginTop: 3 }}>
                  Poora 30 din kaam karne par bhi salary max <strong>{PAYROLL_PAID_DAYS_CAP} din</strong> ki hi banegi. Har staff ko alag din (Mon–Thu) weekly off do taaki Fri–Sun full team rahe!
                </div>
              </div>
              <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => {
                    setSuggestedRosterDraft(suggestWeeklyOffRoster(activeMembers));
                    setOffPlannerOpen(true);
                  }}
                  style={{ ...buttonStyle, padding: "7px 11px", fontSize: 11, background: "rgba(249,115,22,0.18)", color: "#fdba74", border: "1px solid rgba(249,115,22,0.45)" }}
                >
                  ✨ Auto-Suggest Best Days
                </button>
                <button
                  type="button"
                  onClick={() => setOffPlannerOpen((open) => !open)}
                  style={{ ...buttonStyle, padding: "7px 11px", fontSize: 11, background: "transparent", border: `1px solid ${C.line}`, color: C.ink }}
                >
                  {offPlannerOpen ? "Hide Planner" : "Open Planner"}
                </button>
              </div>
            </div>
            {offPlannerOpen && (() => {
              const eligible = activeMembers.filter((m) => displayStaffName(m) && !["admin", "owner", "delivery"].includes(String(m.role || "").toLowerCase()));
              const assignedDayFor = (m) => (suggestedRosterDraft?.has(m.id) ? suggestedRosterDraft.get(m.id) : String(m.weeklyOffDay || ""));
              const dayBuckets = WEEKDAY_OPTIONS.filter((opt) => opt.value).map((opt) => {
                const list = eligible.filter((m) => assignedDayFor(m) === opt.value);
                const roleCounts = new Map();
                list.forEach((m) => {
                  const key = dutyRoleLabels[m.dutyRole] || m.role || "staff";
                  roleCounts.set(key, (roleCounts.get(key) || 0) + 1);
                });
                const duplicateRoles = [...roleCounts.entries()].filter(([, count]) => count > 1).map(([name]) => name);
                return { ...opt, list, isPeak: PEAK_WEEKDAYS.includes(opt.value), duplicateRoles };
              });
              return (
                <div style={{ marginTop: 12, display: "grid", gap: 12 }}>
                  {suggestedRosterDraft && (
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "9px 12px", borderRadius: 10, background: "rgba(249,115,22,0.12)", border: "1px solid rgba(249,115,22,0.4)", fontSize: 12 }}>
                      <span style={{ color: "#fdba74", fontWeight: 700 }}>
                        ✨ Suggested Mon–Thu balanced roster preview (same role ek din off nahi hai). Save karne ke liye Apply dabayein.
                      </span>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button type="button" disabled={busyId === "apply-weekly-off-roster"} onClick={handleApplySuggestedRoster} style={{ ...buttonStyle, padding: "6px 11px", fontSize: 11 }}>
                          {busyId === "apply-weekly-off-roster" ? "Saving..." : "Apply Suggested Roster"}
                        </button>
                        <button type="button" onClick={() => setSuggestedRosterDraft(null)} style={{ ...buttonStyle, padding: "6px 10px", fontSize: 11, background: "transparent", border: `1px solid ${C.line}`, color: C.ink }}>
                          Discard
                        </button>
                      </div>
                    </div>
                  )}
                  <div style={{ display: "grid", gridTemplateColumns: isMobile ? "repeat(2, minmax(0, 1fr))" : "repeat(7, minmax(0, 1fr))", gap: 7 }}>
                    {dayBuckets.map((bucket) => (
                      <div key={bucket.value} style={{ padding: 9, borderRadius: 9, background: C.bg, border: `1px solid ${bucket.isPeak && bucket.list.length > 0 ? "#EF4444" : bucket.duplicateRoles.length > 0 ? "#F59E0B" : C.line}`, fontSize: 11 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                          <strong style={{ color: bucket.isPeak ? "#FCA5A5" : "#fff" }}>{bucket.value.toUpperCase()}</strong>
                          <span style={{ fontSize: 10, color: bucket.list.length > 0 ? "#fdba74" : C.gray }}>{bucket.list.length} off</span>
                        </div>
                        {bucket.isPeak && bucket.list.length > 0 && <small style={{ display: "block", color: "#FCA5A5", fontSize: 9, marginTop: 2 }}>⚠ Peak day off!</small>}
                        {bucket.duplicateRoles.length > 0 && <small style={{ display: "block", color: "#fbbf24", fontSize: 9, marginTop: 2 }}>⚠ Same role: {bucket.duplicateRoles.join(", ")}</small>}
                        <div style={{ marginTop: 5, display: "grid", gap: 2, color: C.gray, fontSize: 10 }}>
                          {bucket.list.length ? bucket.list.map((m) => (
                            <span key={m.id} style={{ color: C.ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {displayStaffName(m)}
                            </span>
                          )) : <span>Full team</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, color: C.ink }}>
                      <thead>
                        <tr style={{ textAlign: "left", color: C.gray }}>
                          <th style={{ padding: "6px 8px", borderBottom: `1px solid ${C.line}` }}>Staff</th>
                          <th style={{ padding: "6px 8px", borderBottom: `1px solid ${C.line}` }}>Role</th>
                          <th style={{ padding: "6px 8px", borderBottom: `1px solid ${C.line}` }}>Leaves taken / 4</th>
                          <th style={{ padding: "6px 8px", borderBottom: `1px solid ${C.line}` }}>Assigned Weekly Off</th>
                        </tr>
                      </thead>
                      <tbody>
                        {eligible.map((member) => {
                          const stats = attendanceStatsByStaff.get(member.id) || { presentDays: 0, paidLeaveDays: 0 };
                          const daysSoFar = Math.min(30, new Date().getDate());
                          const usedOff = Math.max(0, Math.round((Math.min(month === currentMonthKey() ? daysSoFar : 30, 30) - stats.presentDays) * 2) / 2);
                          const currentVal = assignedDayFor(member);
                          return (
                            <tr key={member.id}>
                              <td style={{ padding: "6px 8px", borderBottom: `1px solid ${C.line}`, fontWeight: 700 }}>{displayStaffName(member)}</td>
                              <td style={{ padding: "6px 8px", borderBottom: `1px solid ${C.line}`, color: C.gray }}>{dutyRoleLabels[member.dutyRole] || member.role || "staff"}</td>
                              <td style={{ padding: "6px 8px", borderBottom: `1px solid ${C.line}`, color: usedOff >= 4 ? "#86efac" : "#fbbf24", fontWeight: 700 }}>
                                {Math.min(usedOff, 4)} / 4{usedOff < 4 ? ` (${Math.max(0, Math.round((4 - usedOff) * 2) / 2)} baki)` : " ✓"}
                              </td>
                              <td style={{ padding: "6px 8px", borderBottom: `1px solid ${C.line}` }}>
                                <select
                                  aria-label={`Weekly off day for ${displayStaffName(member)}`}
                                  disabled={busyId === `weekly-off-${member.id}`}
                                  value={currentVal}
                                  onChange={(event) => {
                                    const nextVal = event.target.value;
                                    if (suggestedRosterDraft) {
                                      setSuggestedRosterDraft((prev) => {
                                        const next = new Map(prev);
                                        next.set(member.id, nextVal);
                                        return next;
                                      });
                                    } else {
                                      void handleSaveStaffWeeklyOff(member, nextVal);
                                    }
                                  }}
                                  style={{ ...inputStyle, minHeight: 32, padding: "4px 8px", width: 165 }}
                                >
                                  {WEEKDAY_OPTIONS.map((opt) => (
                                    <option key={opt.value || "none"} value={opt.value}>{opt.label}</option>
                                  ))}
                                </select>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}
          </section>
          <div style={{ color: "var(--adm-muted)", fontSize: 11, marginBottom: 8 }}>
            💡 Har cell clickable hai: <strong>Monthly</strong> pe click karke salary edit karein · <strong>Present / Late / Leave</strong> pe click karke calendar edit karein · <strong>Advances</strong> pe click karke edit/cancel karein · <strong>Paid / Balance</strong> pe click karke payment karein.
          </div>
          <div className="adm-table-wrap">
            <table className="adm-table" style={{ minWidth: 1120 }}>
              <thead>
                <tr>
                  {["Staff", "Present", "Paid Leave", "Earned", "Paid Days", "Monthly", "Per Day", "Gross", "Late Fine", "Advances", "Carry Fwd", "Payable", "Paid", "Balance Due", "Status", "Actions"].map((heading) => (
                    <th key={heading}>{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visiblePayrollRows.map((payrollRow) => {
                  const { member, monthlySalary, stats, salary, approvedAdvance } = payrollRow;
                  const { presentDays, paidLeaveDays } = stats;
                  const dateValue = presentDays.toLocaleString("en-IN", { maximumFractionDigits: 1 });
                  const statusTone = payrollRow.status === "Paid" ? "is-green"
                    : payrollRow.status === "Partial" ? "is-amber" : "is-red";
                  const taskStats = monthlyTaskProgressByStaff.get(member.id);
                  const taskPct = taskStats?.total ? Math.round((taskStats.done / taskStats.total) * 100) : 0;
                  return (
                    <tr
                      key={member.id}
                      onClick={() => setSelectedMemberId(member.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setSelectedMemberId(member.id);
                        }
                      }}
                      tabIndex={0}
                      aria-label={`View payroll details for ${displayStaffFallback(member)}`}
                      style={{ cursor: "pointer" }}
                    >
                      <td style={{ fontWeight: 800, whiteSpace: "nowrap" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                          <span className="adm-avatar" style={{ width: 32, height: 32, flexBasis: 32, fontSize: 11, borderRadius: 9 }} aria-hidden="true">
                            {staffInitials(member)}
                          </span>
                          <div>
                            <div style={{ color: "#fff" }}>{displayStaffName(member) || member.email || member.phone || member.id}</div>
                            {!displayStaffName(member) && (
                              <small style={{ display: "block", color: "#fbbf24", fontSize: 10, fontWeight: 700, marginTop: 1 }}>
                                ⚠ Unnamed staff doc — naam/salary set karein ya link karein
                              </small>
                            )}
                            <div className="adm-mini-progress">
                              <small style={{ color: "var(--adm-muted)", fontSize: 10, fontWeight: 600 }}>
                                {dutyRoleLabels[member.dutyRole] || "Unassigned"} · {taskPct}%
                              </small>
                              <span className="adm-mini-progress-track" aria-hidden="true">
                                <span className="adm-mini-progress-fill" style={{ width: `${Math.min(100, taskPct)}%` }} />
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td
                        title="Attendance calendar edit karne ke liye click karein"
                        onClick={(event) => {
                          event.stopPropagation();
                          openPayrollSection(member.id, "calendar");
                        }}
                        style={{ cursor: "pointer", textDecoration: "underline dotted rgba(148,163,184,0.4)", textUnderlineOffset: 3 }}
                      >
                        {dateValue}
                      </td>
                      <td
                        title="Leave/attendance calendar edit karne ke liye click karein"
                        onClick={(event) => {
                          event.stopPropagation();
                          openPayrollSection(member.id, "calendar");
                        }}
                        style={{ cursor: "pointer" }}
                      >
                        {paidLeaveDays}
                      </td>
                      <td
                        title="Attendance calendar dekhne ke liye click karein"
                        onClick={(event) => {
                          event.stopPropagation();
                          openPayrollSection(member.id, "calendar");
                        }}
                        style={{ cursor: "pointer" }}
                      >
                        {salary.earnedLeaves}
                      </td>
                      <td
                        title="Attendance calendar edit karne ke liye click karein"
                        onClick={(event) => {
                          event.stopPropagation();
                          openPayrollSection(member.id, "calendar");
                        }}
                        style={{ cursor: "pointer" }}
                      >
                        <strong>{salary.totalPaidDays}</strong>
                        {salary.cappedDays > 0 && (
                          <small style={{ display: "block", fontSize: 9, color: "#fbbf24" }} title={`Raw ${salary.rawPaidDays} days capped at ${PAYROLL_PAID_DAYS_CAP} days`}>
                            {salary.rawPaidDays} → max {PAYROLL_PAID_DAYS_CAP}
                          </small>
                        )}
                      </td>
                      <td
                        style={{ whiteSpace: "nowrap", cursor: "pointer" }}
                        title="Monthly salary edit karne ke liye click karein"
                        onClick={(event) => {
                          event.stopPropagation();
                          if (inlineSalaryEdit?.memberId !== member.id) {
                            setInlineSalaryEdit({ memberId: member.id, value: String(monthlySalary) });
                          }
                        }}
                      >
                        {inlineSalaryEdit?.memberId === member.id ? (
                          <div style={{ display: "inline-flex", gap: 4, alignItems: "center" }} onClick={(event) => event.stopPropagation()}>
                            <input
                              type="number"
                              min="0"
                              max="100000000"
                              step="100"
                              autoFocus
                              aria-label={`Edit monthly salary for ${displayStaffFallback(member)}`}
                              value={inlineSalaryEdit.value}
                              onChange={(event) => setInlineSalaryEdit({ memberId: member.id, value: event.target.value })}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  void handleSaveInlineSalary(member);
                                } else if (event.key === "Escape") {
                                  setInlineSalaryEdit(null);
                                }
                              }}
                              style={{ ...inputStyle, width: 88, minHeight: 30, padding: "4px 6px", fontSize: 12 }}
                            />
                            <button
                              type="button"
                              disabled={busyId === `inline-salary-${member.id}`}
                              onClick={() => void handleSaveInlineSalary(member)}
                              style={{ ...buttonStyle, padding: "4px 7px", minHeight: 30, fontSize: 11 }}
                            >
                              ✓
                            </button>
                            <button
                              type="button"
                              onClick={() => setInlineSalaryEdit(null)}
                              style={{ ...buttonStyle, padding: "4px 6px", minHeight: 30, fontSize: 11, background: "transparent", border: `1px solid ${C.line}`, color: C.ink }}
                            >
                              ×
                            </button>
                          </div>
                        ) : (
                          <span>{formatCurrency(monthlySalary)} <small style={{ color: C.gold, opacity: 0.7 }}>✎</small></span>
                        )}
                      </td>
                      <td style={{ whiteSpace: "nowrap", color: "var(--adm-muted)" }}>{formatCurrency(salary.perDaySalary)}</td>
                      <td style={{ whiteSpace: "nowrap" }}>{formatCurrency(salary.grossSalary)}</td>
                      <td
                        title="Late entries dekhne/edit karne ke liye click karein"
                        onClick={(event) => {
                          event.stopPropagation();
                          openPayrollSection(member.id, "calendar");
                        }}
                        style={{ whiteSpace: "nowrap", cursor: "pointer", color: salary.lateFineAmount > 0 ? "#FCA5A5" : "var(--adm-muted)" }}
                      >
                        {salary.lateFineAmount > 0 ? `− ${formatCurrency(salary.lateFineAmount)}` : formatCurrency(0)}
                        {salary.lateFineDays > 0 && <small style={{ display: "block", fontSize: 10 }}>{salary.lateFineDays} day{salary.lateFineDays > 1 ? "s" : ""} ✎</small>}
                      </td>
                      <td
                        title="Advances dekhne/edit karne ke liye click karein"
                        onClick={(event) => {
                          event.stopPropagation();
                          openPayrollSection(member.id, "advances");
                        }}
                        style={{ whiteSpace: "nowrap", cursor: "pointer", color: approvedAdvance > 0 ? "#fdba74" : undefined, textDecoration: approvedAdvance > 0 ? "underline dotted rgba(253,186,116,0.5)" : "none", textUnderlineOffset: 3 }}
                      >
                        − {formatCurrency(approvedAdvance)}
                      </td>
                      <td style={{ whiteSpace: "nowrap", color: payrollRow.carryForwardIn > 0 ? "#fbbf24" : "var(--adm-muted)" }}>{formatCurrency(payrollRow.carryForwardIn)}</td>
                      <td
                        title="Salary details dekhne ke liye click karein"
                        onClick={(event) => {
                          event.stopPropagation();
                          openPayrollSection(member.id, "payments");
                        }}
                        style={{ whiteSpace: "nowrap", cursor: "pointer", color: "#fdba74", fontWeight: 900 }}
                      >
                        {formatCurrency(payrollRow.payable)}
                      </td>
                      <td
                        title="Payment history dekhne/cancel karne ke liye click karein"
                        onClick={(event) => {
                          event.stopPropagation();
                          openPayrollSection(member.id, "payments");
                        }}
                        style={{ whiteSpace: "nowrap", cursor: "pointer", color: "#86efac" }}
                      >
                        {formatCurrency(payrollRow.paid)}
                      </td>
                      <td
                        title={payrollRow.balanceDue > 0 ? "Pay karne ke liye click karein" : "Payment history dekhne ke liye click karein"}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (payrollRow.balanceDue > 0) openPaymentModal(payrollRow);
                          else openPayrollSection(member.id, "payments");
                        }}
                        style={{ whiteSpace: "nowrap", cursor: "pointer", color: payrollRow.balanceDue > 0 ? "#FCA5A5" : "#86efac", fontWeight: 800 }}
                      >
                        {formatCurrency(payrollRow.balanceDue)}
                      </td>
                      <td
                        title="Payment record/history kholne ke liye click karein"
                        onClick={(event) => {
                          event.stopPropagation();
                          if (payrollRow.balanceDue > 0) openPaymentModal(payrollRow);
                          else openPayrollSection(member.id, "payments");
                        }}
                        style={{ cursor: "pointer" }}
                      >
                        <span className={`adm-badge ${statusTone}`}>{payrollRow.status}</span>
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "nowrap" }}>
                          <SalarySlipTools
                            staffName={displayStaffName(member)}
                            staffRole={member.role || dutyRoleLabels[member.dutyRole] || "Staff"}
                            month={month}
                            monthlySalary={monthlySalary}
                            perDayRate={salary.perDaySalary}
                            attendanceDays={presentDays}
                            paidLeaveDays={paidLeaveDays}
                            grossSalary={salary.grossSalary}
                            lateFineDays={salary.lateFineDays}
                            lateFineDeduction={salary.lateFineAmount}
                            advanceDeduction={approvedAdvance}
                            netPayout={payrollRow.payable}
                            payoutDate={`${nextMonthKey(month)}-12`}
                            paidAmount={payrollRow.paid}
                            balanceDue={payrollRow.balanceDue}
                            phone={member.phone}
                          />
                          <button
                            type="button"
                            disabled={payrollRow.balanceDue <= 0}
                            onClick={(event) => {
                              event.stopPropagation();
                              openPaymentModal(payrollRow);
                            }}
                            className="adm-btn adm-btn-primary adm-btn-sm"
                          >
                            Pay
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!visiblePayrollRows.length && (
                  <tr><td colSpan={16} style={{ padding: 20, color: "var(--adm-muted)", textAlign: "center" }}>
                    {payrollRows.length ? "No staff match your search." : "No staff profiles available for this month."}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>

          {selectedMember && (() => {
            const stats = attendanceStatsByStaff.get(selectedMember.id) || { presentDays: 0, paidLeaveDays: 0, lateDays: 0, lateFineDays: 0, lateFineAmount: 0 };
            const approvedAdvance = approvedAdvanceTotals.get(selectedMember.id) || 0;
            const monthlySalary = resolveMemberMonthlySalary(selectedMember, legacyPayroll);
            const payrollRow = payrollRows.find((entry) => entry.member.id === selectedMember.id);
            const salary = calculateStaffSalary({
              monthlySalary,
              presentDays: stats.presentDays,
              paidLeaveDays: stats.paidLeaveDays,
              lateFineDays: stats.lateFineDays || 0,
              lateFineAmountOverride: stats.lateFineAmount || 0,
              totalApprovedAdvance: approvedAdvance,
              daysInPayPeriod: daysInMonth(month),
            });
            const payable = Math.round(payrollRow?.payable ?? salary.finalPayable);
            const paid = payrollRow?.paid ?? salaryPayments
              .filter((payment) => resolveCanonicalStaffId(getStaffId(payment)) === selectedMember.id
                && payment.month === month
                && String(payment.status || "paid").toLowerCase() !== "cancelled")
              .reduce((total, payment) => total + Number(payment.amount || 0), 0);
            const balanceDue = payrollRow?.balanceDue ?? calculateSalaryBalance(payable, paid).balanceDue;
            const paymentHistory = salaryPayments
              .filter((payment) => resolveCanonicalStaffId(getStaffId(payment)) === selectedMember.id && payment.month === month)
              .sort((a, b) => String(b.date).localeCompare(String(a.date)));
            const calendarCount = daysInMonth(month);
            const firstWeekday = new Date(`${month}-01T00:00:00`).getDay();
            const selectedDateRecord = allAttendanceRecords.get(`${selectedMember.id}_${attendanceForm.date}`);
            return (
              <div
                role="presentation"
                className="adm-modal-backdrop"
                onClick={() => setSelectedMemberId("")}
              >
                <section
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="payroll-detail-title"
                  className="adm-modal-panel"
                  onClick={(event) => event.stopPropagation()}
                >
                  <header style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "start", flexWrap: "wrap" }}>
                    <div>
                      <h3 id="payroll-detail-title" style={{ margin: 0, color: C.ink }}>{displayStaffFallback(selectedMember)}</h3>
                      <div style={{ color: C.gray, marginTop: 4, fontSize: 12 }}>
                        {selectedMember.role || "staff"} · Salary {formatCurrency(monthlySalary)} · {month}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 7, alignItems: "center" }}>
                      <button
                        type="button"
                        onClick={() => setEditingModalProfile((current) => !current)}
                        style={{ ...buttonStyle, padding: "7px 11px", background: "rgba(249,115,22,0.16)", color: "#fdba74", border: "1px solid rgba(249,115,22,0.4)" }}
                      >
                        {editingModalProfile ? "Hide Edit" : "✎ Edit Staff & Salary"}
                      </button>
                      <button type="button" onClick={() => { setEditingModalProfile(false); setSelectedMemberId(""); }} aria-label="Close payroll details" style={{ ...buttonStyle, padding: "7px 11px" }}>Close</button>
                    </div>
                  </header>

                  {editingModalProfile && (
                    <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: C.cardAlt, border: `1px solid ${C.line}`, display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(4, minmax(0, 1fr)) auto", gap: 8, alignItems: "end" }}>
                      <label style={labelStyle}>
                        Name
                        <input
                          value={staffDrafts[selectedMember.id]?.name ?? displayStaffName(selectedMember)}
                          onChange={(event) => setStaffDrafts((current) => ({ ...current, [selectedMember.id]: { ...current[selectedMember.id], name: event.target.value } }))}
                          style={inputStyle}
                        />
                      </label>
                      <label style={labelStyle}>
                        Monthly Salary (₹)
                        <input
                          type="number"
                          min="0"
                          max="100000000"
                          step="100"
                          value={staffDrafts[selectedMember.id]?.monthlySalary ?? String(monthlySalary)}
                          onChange={(event) => setStaffDrafts((current) => ({ ...current, [selectedMember.id]: { ...current[selectedMember.id], monthlySalary: event.target.value } }))}
                          style={inputStyle}
                        />
                      </label>
                      <label style={labelStyle}>
                        Role
                        <select
                          value={staffDrafts[selectedMember.id]?.role ?? selectedMember.role ?? "staff"}
                          onChange={(event) => setStaffDrafts((current) => ({ ...current, [selectedMember.id]: { ...current[selectedMember.id], role: event.target.value } }))}
                          style={inputStyle}
                        >
                          {ROLES.map((roleOption) => <option key={roleOption.value} value={roleOption.value}>{roleOption.label}</option>)}
                        </select>
                      </label>
                      <label style={labelStyle}>
                        Shift
                        <select
                          value={staffDrafts[selectedMember.id]?.shiftId ?? staffShiftId(selectedMember) ?? ""}
                          onChange={(event) => setStaffDrafts((current) => ({ ...current, [selectedMember.id]: { ...current[selectedMember.id], shiftId: event.target.value } }))}
                          style={inputStyle}
                        >
                          <option value="">No shift</option>
                          {Object.entries(shifts).map(([shiftId, shift]) => <option key={shiftId} value={shiftId}>{shift.name}</option>)}
                        </select>
                      </label>
                      <button
                        type="button"
                        onClick={async () => {
                          await handleSaveStaffRow(selectedMember);
                          setEditingModalProfile(false);
                        }}
                        style={{ ...buttonStyle, minHeight: 38 }}
                      >
                        Save
                      </button>
                    </div>
                  )}

                  {actionError && (
                    <div role="alert" style={{ marginTop: 12, padding: 10, color: "#FCA5A5", background: "#451A1A", borderRadius: 9, fontSize: 12 }}>
                      {actionError}
                    </div>
                  )}

                  <div style={{ marginTop: 16, display: "grid", gridTemplateColumns: isMobile ? "repeat(2, minmax(0, 1fr))" : "repeat(6, minmax(0, 1fr))", gap: 8 }}>
                    {[
                      ["Per day", salary.perDaySalary, () => setEditingModalProfile(true)],
                      ["Gross", salary.grossSalary, () => modalCalendarRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })],
                      [`Late fine (${salary.lateFineDays}d)`, salary.lateFineAmount > 0 ? -salary.lateFineAmount : 0, () => modalCalendarRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })],
                      ["Advances", approvedAdvance, () => modalAdvancesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })],
                      ["Final payable", payable, () => modalPaymentsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })],
                      ["Balance due", balanceDue, () => { if (payrollRow && balanceDue > 0) openPaymentModal(payrollRow); }],
                    ].map(([label, amount, onClick]) => (
                      <button
                        key={label}
                        type="button"
                        onClick={onClick}
                        style={{ background: C.cardAlt, padding: 10, borderRadius: 9, border: `1px solid ${C.line}`, textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}
                      >
                        <div style={{ color: C.gray, fontSize: 11 }}>{label}</div>
                        <strong style={{ display: "block", color: label === "Final payable" ? C.gold : amount < 0 ? "#FCA5A5" : C.ink, marginTop: 4 }}>
                          {amount < 0 ? `− ${formatCurrency(Math.abs(amount))}` : formatCurrency(amount)}
                        </strong>
                      </button>
                    ))}
                  </div>
                  {salary.carryForwardAdvance > 0 && (
                    <div style={{ color: "#FCA5A5", fontSize: 12, marginTop: 8 }}>Carry forward advance: {formatCurrency(salary.carryForwardAdvance)}</div>
                  )}
                  {payrollRow?.carryForwardIn > 0 && (
                    <div style={{ color: C.gold, fontSize: 12, marginTop: 8 }}>Previous month carry forward: {formatCurrency(payrollRow.carryForwardIn)}</div>
                  )}
                  {calendarCount > 30 && (
                    <div style={{ color: C.gray, fontSize: 11, marginTop: 8 }}>
                      Salary basis: Days 1–30 only (31st day is excluded from payroll; earned leaves unchanged).
                    </div>
                  )}

                  <h4 ref={modalCalendarRef} style={{ color: C.ink, margin: "20px 0 8px" }}>Attendance calendar <small style={{ color: C.gray, fontWeight: 500 }}>(kisi bhi date par click karke edit karein)</small></h4>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 4, color: C.gray, fontSize: 10, textAlign: "center" }}>
                    {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <strong key={day} style={{ padding: 4 }}>{day}</strong>)}
                    {Array.from({ length: firstWeekday }, (_, index) => <span key={`blank-${index}`} />)}
                    {Array.from({ length: calendarCount }, (_, index) => {
                      const day = index + 1;
                      const date = `${month}-${String(day).padStart(2, "0")}`;
                      const record = allAttendanceRecords.get(`${selectedMember.id}_${date}`);
                      const isAutoAbsent = !record && (date < todayIST || (date === todayIST && Number.isFinite(attendanceServerMinutes) && attendanceServerMinutes >= 22 * 60));
                      const status = record?.status || (isAutoAbsent ? "Absent" : "");
                      const color = status === "Present" ? C.green
                        : status === "Half Day" ? C.gold
                          : status === "Late" ? C.gold
                            : status === "Pending approval" ? "#FDBA74"
                          : status === "Absent" ? "#F87171"
                            : status === "Paid Leave" ? C.blue
                              : C.gray;
                      return (
                        <button
                          key={date}
                          type="button"
                          disabled={date > todayIST}
                          onClick={() => {
                            setAttendanceForm((form) => ({
                              ...form,
                              staffId: selectedMember.id,
                              date,
                              status: ATTENDANCE_STATUSES.includes(status) ? status : "Present",
                              checkInTime: record?.checkInAt ? indiaTimeInput(record.checkInAt) : "",
                            }));
                            setLateFineDraft(record?.lateFineAmount != null ? String(record.lateFineAmount) : "");
                          }}
                          title={record
                            ? `${status} · ${record.source === "gps" ? "GPS" : record.source === "leave" ? "Leave" : record.source === "auto" ? "Auto" : "Manual"}`
                            : isAutoAbsent ? "Auto Absent (no check-in marked)" : "Not marked"}
                          style={{ minWidth: 0, padding: "6px 2px", border: `1px solid ${date === attendanceForm.date ? C.gold : C.line}`, borderRadius: 7, background: C.bg, color: date > todayIST ? C.gray : color, cursor: date > todayIST ? "not-allowed" : "pointer", opacity: date > todayIST ? 0.45 : 1 }}
                        >
                          <span style={{ display: "block", fontSize: 12, fontWeight: 800 }}>{day}</span>
                          <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", fontSize: 8 }}>{status || "—"}</span>
                          {record && <span style={{ display: "block", fontSize: 7 }}>{record.source === "gps" ? "GPS" : record.source === "leave" ? "Leave" : record.source === "auto" ? "Auto" : "Manual"}</span>}
                          {isAutoAbsent && <span style={{ display: "block", fontSize: 7, opacity: 0.8 }}>Auto</span>}
                          {record?.checkInAt && <span style={{ display: "block", fontSize: 7 }}>In {formatIndiaTime(record.checkInAt)}</span>}
                          {(record?.effectiveCheckOutAt || record?.checkOutAt) && <span style={{ display: "block", fontSize: 7 }}>Out {formatIndiaTime(record.effectiveCheckOutAt || record.checkOutAt)}</span>}
                          {record?.shiftName && <span style={{ display: "block", fontSize: 7 }}>{record.shiftName}</span>}
                          {record?.late && <span style={{ display: "block", fontSize: 7, color: C.gold }}>Late {record.lateMinutes || 0}m{record.effectiveLateFineAmount > 0 ? ` · −₹${record.effectiveLateFineAmount}` : record.lateFineAmount === 0 ? " · Waived" : ""}</span>}
                          {!record?.late && record?.effectiveLateFineAmount > 0 && <span style={{ display: "block", fontSize: 7, color: "#FCA5A5" }}>Fine −₹{record.effectiveLateFineAmount}</span>}
                          {(record?.autoCheckout || record?.effectiveCheckOutAt) && <span style={{ display: "block", fontSize: 7, color: C.green }}>Auto checkout</span>}
                          {record?.earlyLeave && <span style={{ display: "block", fontSize: 7, color: C.gold }}>Early leave</span>}
                        </button>
                      );
                    })}
                  </div>

                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      saveAttendance(selectedMember.id, attendanceForm.date, attendanceForm.status, attendanceForm.checkInTime, {
                        autoHalfDay: false,
                        lateFineAmountOverride: lateFineDraft,
                      });
                    }}
                    style={{ display: "flex", alignItems: "end", gap: 8, flexWrap: "wrap", marginTop: 12 }}
                  >
                    <label style={{ ...labelStyle, flex: 1, minWidth: 150 }}>
                      Update {attendanceForm.date}
                      <select value={attendanceForm.status} onChange={(event) => setAttendanceForm((form) => ({ ...form, status: event.target.value }))} style={inputStyle}>
                        {ATTENDANCE_STATUSES.map((status) => <option key={status} value={status}>{status}</option>)}
                      </select>
                    </label>
                    <label style={{ ...labelStyle, width: 150 }}>
                      Late Fine (₹)
                      <input
                        type="number"
                        min="0"
                        max="100000"
                        step="1"
                        placeholder={selectedDateRecord?.lateFineApplicable ? `Auto ₹${LATE_FINE_PER_DAY}` : "0"}
                        value={lateFineDraft}
                        onChange={(event) => setLateFineDraft(event.target.value)}
                        style={inputStyle}
                      />
                    </label>
                    <button type="submit" disabled={busyId === "attendance" || attendanceForm.date > todayIST} style={buttonStyle}>
                      {busyId === "attendance" ? "Saving..." : "Save status & fine"}
                    </button>
                    {selectedDateRecord && Number(selectedDateRecord.effectiveLateFineAmount || 0) > 0 && (
                      <button
                        type="button"
                        disabled={busyId === "attendance"}
                        onClick={() => {
                          setLateFineDraft("0");
                          saveAttendance(selectedMember.id, attendanceForm.date, attendanceForm.status, attendanceForm.checkInTime, {
                            autoHalfDay: false,
                            lateFineAmountOverride: "0",
                          });
                        }}
                        style={{ ...buttonStyle, background: "rgba(34,197,94,0.18)", color: "#86efac", border: "1px solid rgba(34,197,94,0.4)" }}
                      >
                        Waive Fine (₹0)
                      </button>
                    )}
                  </form>
                  {selectedDateRecord && (
                    <div style={{ marginTop: 6, color: C.gray, fontSize: 11 }}>
                      Current: {selectedDateRecord.status}
                      {" · "}{selectedDateRecord.source === "gps" ? "GPS" : "Manual"}
                      {selectedDateRecord.autoCheckout ? " · Auto checkout at 10:00 PM" : ""}
                    </div>
                  )}

                  <div ref={modalPaymentsRef} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, margin: "20px 0 8px", flexWrap: "wrap" }}>
                    <h4 style={{ color: C.ink, margin: 0 }}>Salary payment history · {month}</h4>
                    {payrollRow && balanceDue > 0 && (
                      <button type="button" onClick={() => openPaymentModal(payrollRow)} style={{ ...buttonStyle, padding: "5px 10px", fontSize: 11 }}>
                        + Record Payment
                      </button>
                    )}
                  </div>
                  {paymentHistory.length === 0
                    ? <div style={{ color: C.gray, fontSize: 12 }}>No salary payments recorded for this month.</div>
                    : paymentHistory.map((payment) => {
                      const cancelled = String(payment.status || "paid").toLowerCase() === "cancelled";
                      const paymentBusy = busyId === `cancel-payment-${payment.id}`;
                      return (
                        <div key={payment.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "8px 0", borderTop: `1px solid ${C.line}`, color: C.ink, fontSize: 12 }}>
                          <div>
                            <strong>{payment.date} · {formatCurrency(Number(payment.amount || 0))}</strong>
                            {payment.note && <div style={{ marginTop: 3, color: C.gray }}>{payment.note}</div>}
                            {cancelled && <small style={{ color: "#FCA5A5" }}>Cancelled</small>}
                          </div>
                          {!cancelled && (
                            <button type="button" disabled={paymentBusy} onClick={() => handleCancelSalaryPayment(payment)} style={{ ...buttonStyle, padding: "6px 9px", background: "#5B2630", color: "#FCA5A5" }}>
                              {paymentBusy ? "..." : "Cancel payment"}
                            </button>
                          )}
                        </div>
                      );
                    })}

                  <div ref={modalAdvancesRef} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, margin: "20px 0 8px", flexWrap: "wrap" }}>
                    <h4 style={{ color: C.ink, margin: 0 }}>Approved advances</h4>
                    <button
                      type="button"
                      onClick={() => {
                        setAdvanceForm((form) => ({ ...form, staffId: selectedMember.id }));
                        setAdvanceFilterStaff(selectedMember.id);
                        setAdvanceFilterMonth(month);
                        setAdvanceFilterStatus("all");
                        setSelectedMemberId("");
                        setActiveTab("advances");
                      }}
                      style={{ ...buttonStyle, padding: "5px 10px", fontSize: 11, background: "rgba(249,115,22,0.16)", color: "#fdba74", border: "1px solid rgba(249,115,22,0.4)" }}
                    >
                      + Add / Manage Advance
                    </button>
                  </div>
                  {(approvedAdvancesByStaff.get(selectedMember.id) || []).length === 0
                    ? <div style={{ color: C.gray, fontSize: 12 }}>Is month mein approved advance nahi hai.</div>
                    : (approvedAdvancesByStaff.get(selectedMember.id) || []).map((advance) => {
                      const advCancelBusy = busyId === `cancel-advance-${advance.id}`;
                      return (
                        <div key={`${advance.collectionName || advance.source}-${advance.id}`} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "8px 0", borderTop: `1px solid ${C.line}`, color: C.ink, fontSize: 12, flexWrap: "wrap" }}>
                          <div>
                            <strong>{advance.date || advance.month || (advance.createdAt ? new Date(typeof advance.createdAt.toDate === "function" ? advance.createdAt.toDate() : advance.createdAt).toLocaleDateString("en-CA") : "Date unavailable")}</strong>
                            {" · "}
                            <strong>{formatCurrency(Number(advance.amount || 0))}</strong>
                            {(advance.note || advance.reason) && <div style={{ fontSize: 11, color: C.gray, marginTop: 2 }}>{advance.note || advance.reason}</div>}
                          </div>
                          <div style={{ display: "inline-flex", gap: 6 }}>
                            <button
                              type="button"
                              onClick={() => openEditAdvance(advance)}
                              style={{ ...buttonStyle, padding: "5px 9px", fontSize: 11, background: "rgba(249,115,22,0.18)", color: "#fdba74", border: "1px solid rgba(249,115,22,0.4)" }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={advCancelBusy}
                              onClick={() => handleCancelAdvance(advance)}
                              style={{ ...buttonStyle, padding: "5px 9px", fontSize: 11, background: "#5B2630", color: "#FCA5A5" }}
                            >
                              {advCancelBusy ? "..." : "Cancel"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </section>
              </div>
            );
          })()}

          {paymentMemberId && (() => {
            const paymentRow = payrollRows.find((entry) => entry.member.id === paymentMemberId);
            if (!paymentRow) return null;
            const amount = Number(paymentForm.amount);
            const remaining = Number.isFinite(amount)
              ? calculateSalaryBalance(paymentRow.payable, paymentRow.paid + amount).balanceDue
              : paymentRow.balanceDue;
            return (
              <div
                role="presentation"
                className="adm-modal-backdrop"
                style={{ zIndex: 1100 }}
                onClick={() => setPaymentMemberId("")}
              >
                <form
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="salary-payment-title"
                  className="adm-modal-panel is-narrow"
                  onSubmit={handleCreateSalaryPayment}
                  onClick={(event) => event.stopPropagation()}
                  style={{ display: "grid", gap: 12 }}
                >
                  <h3 id="salary-payment-title" style={{ margin: 0, color: C.ink }}>Salary payment · {displayStaffFallback(paymentRow.member)}</h3>
                  <label style={labelStyle}>
                    Payable amount (₹)
                    <input readOnly value={paymentRow.payable.toFixed(2)} style={inputStyle} />
                  </label>
                  <div style={{ color: C.gray, fontSize: 12 }}>Balance due before this payment: {formatCurrency(paymentRow.balanceDue)}</div>
                  <label style={labelStyle}>
                    Amount paying now (₹)
                    <input required type="number" min="0" max={paymentRow.balanceDue} step="0.01" value={paymentForm.amount} onChange={(event) => setPaymentForm((form) => ({ ...form, amount: event.target.value }))} style={inputStyle} />
                  </label>
                  <label style={labelStyle}>
                    Payment date
                    <input required type="date" value={paymentForm.date} onChange={(event) => setPaymentForm((form) => ({ ...form, date: event.target.value }))} style={inputStyle} />
                  </label>
                  <label style={labelStyle}>
                    Note (optional)
                    <input maxLength={500} value={paymentForm.note} onChange={(event) => setPaymentForm((form) => ({ ...form, note: event.target.value }))} style={inputStyle} />
                  </label>
                  {remaining > 0 && (
                    <label style={{ display: "flex", alignItems: "center", gap: 8, color: C.ink, fontSize: 13 }}>
                      <input type="checkbox" checked={paymentForm.carryForward} onChange={(event) => setPaymentForm((form) => ({ ...form, carryForward: event.target.checked }))} />
                      Carry forward balance ({formatCurrency(remaining)}) to {nextMonthKey(month)}
                    </label>
                  )}
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="submit" disabled={busyId === "salary-payment"} style={buttonStyle}>
                      {busyId === "salary-payment" ? "Saving..." : "Save payment"}
                    </button>
                    <button type="button" onClick={() => setPaymentMemberId("")} style={{ ...buttonStyle, background: C.cardAlt, color: C.ink }}>Close</button>
                  </div>
                </form>
              </div>
            );
          })()}
        </section>
      )}

      {activeTab === "rent" && (
        <RentManagement C={C} isMobile={isMobile} />
      )}

      {editingAdvance && (() => {
        const { advance } = editingAdvance;
        const rawStaffId = getStaffId(advance);
        const member = membersById.get(resolveCanonicalStaffId(rawStaffId)) || members.find((entry) => entry.id === rawStaffId);
        const staffLabel = (member ? displayStaffFallback(member) : "") || advance.staffName || advance.name || rawStaffId || "Staff";
        const savingEdit = busyId === `edit-advance-${advance.id}`;
        return (
          <div
            role="presentation"
            className="adm-modal-backdrop"
            style={{ zIndex: 1150 }}
            onClick={() => !savingEdit && setEditingAdvance(null)}
          >
            <form
              role="dialog"
              aria-modal="true"
              aria-labelledby="edit-advance-title"
              className="adm-modal-panel is-narrow"
              onSubmit={handleSaveEditedAdvance}
              onClick={(event) => event.stopPropagation()}
              style={{ display: "grid", gap: 12 }}
            >
              <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <h3 id="edit-advance-title" style={{ margin: 0, color: C.ink }}>Edit advance</h3>
                <button type="button" disabled={savingEdit} onClick={() => setEditingAdvance(null)} style={{ ...buttonStyle, padding: "6px 10px", background: "transparent", border: `1px solid ${C.line}`, color: C.ink }}>Close</button>
              </header>
              <div style={{ fontSize: 12, color: C.gray }}>
                Staff: <strong style={{ color: C.ink }}>{staffLabel}</strong> · Status: <strong style={{ color: C.gold }}>{advance.status || "Pending"}</strong>
              </div>
              <label style={labelStyle}>
                Amount (₹)
                <input
                  required
                  type="number"
                  min="1"
                  max="10000000"
                  step="0.01"
                  value={editingAdvance.amount}
                  onChange={(event) => setEditingAdvance((current) => ({ ...current, amount: event.target.value }))}
                  style={inputStyle}
                />
              </label>
              {advance.collectionName !== "staffAdvances" && (
                <label style={labelStyle}>
                  Date
                  <input
                    required
                    type="date"
                    value={editingAdvance.date}
                    onChange={(event) => setEditingAdvance((current) => ({ ...current, date: event.target.value }))}
                    style={inputStyle}
                  />
                </label>
              )}
              <label style={labelStyle}>
                Note / Reason
                <input
                  maxLength={500}
                  value={editingAdvance.note}
                  onChange={(event) => setEditingAdvance((current) => ({ ...current, note: event.target.value }))}
                  style={inputStyle}
                />
              </label>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                <button type="button" disabled={savingEdit} onClick={() => setEditingAdvance(null)} style={{ ...buttonStyle, background: "transparent", border: `1px solid ${C.line}`, color: C.ink }}>Cancel</button>
                <button type="submit" disabled={savingEdit} style={buttonStyle}>{savingEdit ? "Saving..." : "Save changes"}</button>
              </div>
            </form>
          </div>
        );
      })()}
    </section>
  );
}
