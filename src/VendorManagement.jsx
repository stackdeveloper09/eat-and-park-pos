import { useEffect, useMemo, useRef, useState } from "react";
import {
  addDoc, arrayRemove, arrayUnion, collection, deleteDoc, deleteField, doc, onSnapshot, query, runTransaction, serverTimestamp, setDoc,
  updateDoc, where, writeBatch,
} from "firebase/firestore";
import { db, auth } from "./firebase";
import { sendPushNotification } from "./utils/sendPush";
import {
  buildVendorAlertDigest,
  formatPaymentDisplayStatus,
  generatePaymentInvoiceNumber,
  getVendorCreditStatus,
  getVendorDueStatus,
  isUtrExempt,
  matchesVendorLedgerFilter,
} from "./lib/vendorAlerts";
import { CATEGORY_COLOR_PRESETS, CATEGORY_ICON_OPTIONS, resolveCategoryMeta } from "./lib/inventoryHelpers";
import {
  buildVendorLedger,
  calculateVendorExpectedDue,
  calculateVendorLedgerSummary,
  calculateVendorReceivedStockTotal,
  calculateVendorDue,
  getVendorRequirementStatus,
  getReceivedVendorRequirements,
  getConfirmedVendorPayments,
  getConfirmedVendorPaymentTotal,
  openingBalanceForLedgerSlice,
} from "./lib/vendorLedger";
import {
  collectVendorCategories, DEFAULT_VENDOR_CATEGORIES, vendorCategory, VENDOR_ITEM_TEMPLATES,
} from "./lib/vendorCategories";
import { vendorPaymentExpenseData, vendorPaymentExpenseId } from "./lib/vendorPaymentExpenses";
import { saveVendorReceiptAndSyncInventory, updateSyncedVendorRequirementAndInventory } from "./lib/vendorInventorySync";
import { compressVendorPhoto } from "./lib/vendorMedia";
import { normalizeIndianPhone } from "./lib/vendorPhone";
import { formatVendorName } from "./lib/vendorDisplay";
import { matchVendor, parseStockList, rememberVendor } from "./lib/parseStockList";
import {
  calculateRateTotal,
  canonicalUnit,
  collectReceivedRateCandidates,
  defaultRateUnitFor,
  detectSuspectRateUnit,
  findInventoryItemMatch,
  findOtherVendorRate,
  findVendorRate,
  getUnitMismatchInfo,
  rateDiffersByMoreThanThirtyPercent,
  smartRateUnitOnUnitChange,
  STANDARD_VENDOR_UNITS,
  vendorRateDocId,
} from "./lib/vendorRates";
import {
  mergeVendorRates,
  removeVendorRate,
  saveQuoteAndVendorRates,
  saveVendorRate,
} from "./lib/vendorRateStore";
import VendorReceiptButton, { RateSpikeBadge } from "./features/VendorQuickReceipts";
import RecipeInventoryTools from "./features/RecipeInventoryTools";
import "./AdminShell.css";
import "./VendorManagement.css";

const todayKey = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const money = (value) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(Number(value) || 0);
const displayedDue = (value) => Math.max(0, Number(value) || 0);
const advanceDue = (value) => Math.max(0, -(Number(value) || 0));
const remainingBalanceLabel = (balance) => {
  const num = Number(balance) || 0;
  return num < 0 ? `Advance ${money(Math.abs(num))}` : `Remaining ${money(num)}`;
};
const formatLedgerDelta = (entry) => {
  const delta = Number(entry?.delta) || 0;
  if (entry?.kind === "payment" && delta === 0) {
    return `${money(Math.abs(Number(entry.amount) || 0))}`;
  }
  return `${delta < 0 ? "−" : "+"}${money(Math.abs(delta))}`;
};
const toMillisSafe = (value) => {
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (typeof value?.seconds === "number") return value.seconds * 1000;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const stampDate = (value) => {
  if (typeof value === "string" && value) return value;
  const ms = toMillisSafe(value);
  return ms ? new Date(ms).toISOString().slice(0, 10) : todayKey();
};
const offsetDateKey = (value, offset) => {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const shortDateLabel = (value) => new Date(`${value}T12:00:00`).toLocaleDateString("en-IN", {
  day: "numeric",
  month: "short",
});
const nowMillis = () => Date.now();
const rateDateLabel = (value) => {
  const date = value?.toDate ? value.toDate() : new Date(Number(value) || value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
  });
};
const lastRateLabel = (rate) => rate
  ? `Last: Rs ${Number(rate.rate).toLocaleString("en-IN", { maximumFractionDigits: 2 })}/${rate.rateUnit}, ${rateDateLabel(rate.updatedAt)}`
  : "";
const whatsappUrl = (phone, message) => {
  const normalizedPhone = normalizeIndianPhone(phone);
  return normalizedPhone ? `https://wa.me/91${normalizedPhone}?text=${encodeURIComponent(message)}` : "";
};
const createRequirementDraft = () => ({
  clientRequestId: crypto.randomUUID(),
  category: "",
  vendorId: "",
  note: "",
  items: [{ name: "", quantity: "1", unit: "kg", unitPrice: "" }],
});
const snapshotRows = (snapshot) => Array.from(new Map(snapshot.docs.map((entry) => [
  entry.id,
  { id: entry.id, ...entry.data() },
])).values());

function Status({ value }) {
  const raw = String(value || "Pending").trim();
  const display = raw.toLowerCase() === "pending_approval"
    ? "Waiting for Admin Approval"
    : raw.toLowerCase() === "approved"
      ? "Approved"
      : raw.toLowerCase() === "rejected"
        ? "Rejected"
        : formatPaymentDisplayStatus(raw);
  const status = raw.toLowerCase() === "pending_approval"
    ? "pending"
    : String(display || "Pending").toLowerCase();
  return <span className="vendor-status" data-status={status}>{display}</span>;
}

function DueWarningBadge({ dueStatus }) {
  if (!dueStatus || dueStatus.status === "settled" && dueStatus.alertLevel === "none") {
    return <span className="vendor-status" data-status="paid">Settled</span>;
  }
  if (!dueStatus.dueDate) {
    return <span className="vendor-status" data-status="pending">Due</span>;
  }
  const palette = dueStatus.alertLevel === "critical"
    ? { background: "#7f1d1d", color: "#fecaca", borderColor: "#b91c1c" }
    : dueStatus.alertLevel === "warning"
      ? { background: "#78350f", color: "#fde68a", borderColor: "#d97706" }
      : { background: "#1e293b", color: "#cbd5e1", borderColor: "#475569" };
  return (
    <span className="vendor-status" style={{ ...palette, border: `1px solid ${palette.borderColor}` }}>
      {dueStatus.label}
    </span>
  );
}

function CreditLimitMeter({ creditStatus, compact = false }) {
  if (!creditStatus?.hasLimit) return null;
  const barWidth = Math.min(100, Math.max(0, Math.round(creditStatus.effectivePercent)));
  const color = creditStatus.level === "exceeded"
    ? "#ef4444"
    : creditStatus.level === "danger"
      ? "#f97316"
      : creditStatus.level === "warning"
        ? "#eab308"
        : "#10b981";
  const bannerBg = creditStatus.level === "exceeded"
    ? "#450a0a"
    : creditStatus.level === "danger"
      ? "#431407"
      : creditStatus.level === "warning"
        ? "#422006"
        : "#052e16";
  return (
    <div style={{ marginTop: compact ? 6 : 8, padding: compact ? "6px 8px" : "8px 10px", borderRadius: 8, background: bannerBg, border: `1px solid ${color}66` }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 10, fontWeight: 750, color: "#f8fafc" }}>
        <span style={{ color: creditStatus.level === "ok" ? "#86efac" : "#fde68a" }}>
          {creditStatus.level === "exceeded" || creditStatus.level === "danger" ? "⚠ " : ""}
          {creditStatus.label}
        </span>
        <span style={{ fontFamily: "monospace", color: "#cbd5e1" }}>
          {money(creditStatus.projectedDue)} / {money(creditStatus.limit)}
        </span>
      </div>
      <div style={{ marginTop: 5, height: 6, borderRadius: 999, background: "#1e293b", overflow: "hidden" }} role="progressbar" aria-valuenow={barWidth} aria-valuemin={0} aria-valuemax={100}>
        <div style={{ width: `${barWidth}%`, height: "100%", background: color, borderRadius: 999, transition: "width 0.2s ease" }} />
      </div>
      {creditStatus.remaining < 0 && (
        <div style={{ marginTop: 4, fontSize: 10, color: "#fca5a5" }}>
          Exceeded by {money(Math.abs(creditStatus.remaining))}
        </div>
      )}
    </div>
  );
}

export default function VendorManagement({
  isMobile,
  waiterName,
  canManageVendorAccess = false,
  canManageVendorRates = false,
}) {
  const noticeTimerRef = useRef(null);
  const pendingMessageReadsRef = useRef(new Set());
  const sendingRef = useRef(false);
  const vendorAlertsDispatchedRef = useRef(new Set());
  const syncedExpenseSigRef = useRef(new Map());
  const expenseSyncInFlightRef = useRef(new Set());
  const expensesBaselineLoadedRef = useRef(false);
  const [vendors, setVendors] = useState([]);
  const [savedCustomCategories, setSavedCustomCategories] = useState([]);
  const [categoryMeta, setCategoryMeta] = useState({});
  const [categoryDraftColor, setCategoryDraftColor] = useState("#F97316");
  const [categoryDraftIcon, setCategoryDraftIcon] = useState("📦");
  const [vendorOpsExpanded, setVendorOpsExpanded] = useState(false);
  const [customCategoriesOpen, setCustomCategoriesOpen] = useState(false);
  const [expandedCustomCats, setExpandedCustomCats] = useState(() => new Set());
  const [deletingCategory, setDeletingCategory] = useState(null);
  const [reassignTargetCategory, setReassignTargetCategory] = useState("Other");
  const [deletingRequirementId, setDeletingRequirementId] = useState("");
  const [inventoryItems, setInventoryItems] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [requirements, setRequirements] = useState([]);
  const [vendorRates, setVendorRates] = useState([]);
  const [paymentRequests, setPaymentRequests] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState(null);
  const [saving, setSaving] = useState(false);
  const [vendorId, setVendorId] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sectionTab, setSectionTab] = useState("overview");
  const [vendorSubtab, setVendorSubtab] = useState("overview");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dueFormulaOpen, setDueFormulaOpen] = useState(false);
  const [drawerVendorId, setDrawerVendorId] = useState("");
  const [drawerTab, setDrawerTab] = useState("Ledger");
  const [todayDate, setTodayDate] = useState(todayKey);
  const [expandedRequirementId, setExpandedRequirementId] = useState("");
  const [cancellingRequirementId, setCancellingRequirementId] = useState("");
  const [decidingDirectReqId, setDecidingDirectReqId] = useState("");
  const [decidingPaymentReqId, setDecidingPaymentReqId] = useState("");
  const [requirementFormOpen, setRequirementFormOpen] = useState(false);
  const [stockPasteOpen, setStockPasteOpen] = useState(false);
  const [stockPasteText, setStockPasteText] = useState("");
  const [stockPasteRows, setStockPasteRows] = useState([]);
  const [stockPasteBusy, setStockPasteBusy] = useState(false);
  const [messages, setMessages] = useState([]);
  const [messageVendorId, setMessageVendorId] = useState("");
  const [messageDraft, setMessageDraft] = useState("");
  const [messageAttachment, setMessageAttachment] = useState(null);
  const [messageType, setMessageType] = useState("message");
  const [broadcastMessage, setBroadcastMessage] = useState(false);
  const [messageSaving, setMessageSaving] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [requirementCategoryFilter, setRequirementCategoryFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [ledgerVendorId, setLedgerVendorId] = useState("");
  const [ledgerMonth, setLedgerMonth] = useState(() => todayKey().slice(0, 7));
  const [ledgerFrom, setLedgerFrom] = useState("");
  const [ledgerTo, setLedgerTo] = useState("");
  const [ledgerView, setLedgerView] = useState("daily");
  const [expandedLedgerMonth, setExpandedLedgerMonth] = useState(() => todayKey().slice(0, 7));
  const [managementSearch, setManagementSearch] = useState("");
  const [ledgerQuickSearch, setLedgerQuickSearch] = useState("");
  const [vendorStatusChip, setVendorStatusChip] = useState("All");
  const [paymentInvoiceModal, setPaymentInvoiceModal] = useState(null);
  const [alertsExpanded, setAlertsExpanded] = useState(false);
  const [analyticsRange, setAnalyticsRange] = useState("7d");
  const [accountOpen, setAccountOpen] = useState(false);
  const [account, setAccount] = useState({ name: "", phone: "", openingDue: "", category: "Other", customCategory: "", creditLimit: "", creditTermDays: "", nextDueDate: "" });
  const [editingVendor, setEditingVendor] = useState("");
  const [categoryDraft, setCategoryDraft] = useState("");
  const [categoryBusy, setCategoryBusy] = useState("");
  const [requirement, setRequirement] = useState(createRequirementDraft);
  const [requestPaymentDetails, setRequestPaymentDetails] = useState({});
  const [requirementPhoto, setRequirementPhoto] = useState(null);
  const [requestAmounts, setRequestAmounts] = useState({});
  const [paymentForm, setPaymentForm] = useState({ vendorId: "", amount: "", mode: "cash", date: todayKey(), note: "", reference: "", internalClearing: false });
  const [paymentEditor, setPaymentEditor] = useState(null);
  const [adminWhatsAppNumber, setAdminWhatsAppNumber] = useState("");
  const [savingWhatsApp, setSavingWhatsApp] = useState(false);
  const [loginAccessBusyVendorId, setLoginAccessBusyVendorId] = useState("");
  const [pendingShare, setPendingShare] = useState(null);
  const [requirementEditor, setRequirementEditor] = useState(null);
  const [requirementEditorSaving, setRequirementEditorSaving] = useState(false);
  const [directApproveEditor, setDirectApproveEditor] = useState(null);
  const [directApproveSaving, setDirectApproveSaving] = useState(false);
  const [receiptEditor, setReceiptEditor] = useState(null);
  const [receiptDraft, setReceiptDraft] = useState({ items: [], billAmount: "", note: "" });
  const [receiptSaving, setReceiptSaving] = useState(false);
  const [rateMigrationBusy, setRateMigrationBusy] = useState(false);

  useEffect(() => {
    const initialSnapshots = new Set();
    const expectedSnapshots = canManageVendorAccess ? 8 : 7;
    const markLoaded = (key) => {
      initialSnapshots.add(key);
      if (initialSnapshots.size === expectedSnapshots) setLoading(false);
    };
    const handleError = (error) => {
      console.error("Vendor management data load failed:", error);
      setLoadError(error?.message || "Vendor data could not be loaded.");
      setLoading(false);
    };
    const unsubscribers = [
      onSnapshot(collection(db, "vendors"), (snapshot) => {
        setVendors(snapshotRows(snapshot)
          .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))));
        markLoaded("vendors");
      }, handleError),
      onSnapshot(query(collection(db, "expenses"), where("mode", "==", "credit")), (snapshot) => {
        setExpenses(snapshotRows(snapshot));
        markLoaded("expenses");
      }, handleError),
      onSnapshot(collection(db, "vendorRequirements"), (snapshot) => {
        setRequirements(snapshotRows(snapshot));
        markLoaded("requirements");
      }, handleError),
      onSnapshot(collection(db, "vendorRates"), (snapshot) => {
        setVendorRates(snapshotRows(snapshot));
        markLoaded("vendorRates");
      }, handleError),
      onSnapshot(collection(db, "vendorPaymentRequests"), (snapshot) => {
        setPaymentRequests(snapshotRows(snapshot));
        markLoaded("paymentRequests");
      }, handleError),
      onSnapshot(collection(db, "vendorPayments"), (snapshot) => {
        setPayments(snapshotRows(snapshot));
        markLoaded("payments");
      }, handleError),
      onSnapshot(doc(db, "vendorSettings", "main"), (snapshot) => {
        const settings = snapshot.exists() ? snapshot.data() : {};
        setAdminWhatsAppNumber(settings.adminWhatsAppNumber || "");
        setSavedCustomCategories(Array.isArray(settings.customCategories) ? settings.customCategories : []);
        setCategoryMeta(settings.categoryMeta && typeof settings.categoryMeta === "object" ? settings.categoryMeta : {});
        markLoaded("settings");
      }, handleError),
      onSnapshot(doc(db, "inventory", "items"), (snapshot) => {
        setInventoryItems(snapshot.exists() && Array.isArray(snapshot.data().list) ? snapshot.data().list : []);
      }, () => {}),
    ];
    if (canManageVendorAccess) {
      unsubscribers.push(onSnapshot(collection(db, "vendorMessages"), (snapshot) => {
        setMessages(snapshotRows(snapshot)
          .sort((left, right) => Number(left.createdAt || 0) - Number(right.createdAt || 0)));
        markLoaded("messages");
      }, handleError));
    }
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [canManageVendorAccess]);

  useEffect(() => {
    if (!drawerVendorId) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setDrawerVendorId("");
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [drawerVendorId]);

  const showNotice = (message, type = "success") => {
    window.clearTimeout(noticeTimerRef.current);
    setNotice({ message, type });
    if (type !== "error") {
      noticeTimerRef.current = window.setTimeout(() => setNotice(null), 4500);
    }
  };
  useEffect(() => () => window.clearTimeout(noticeTimerRef.current), []);
  useEffect(() => {
    if (loading) return;
    const confirmedIds = new Set(getConfirmedVendorPayments(payments, paymentRequests)
      .map((payment) => payment.id));
    const vendorNameById = new Map(vendors.map((vendor) => [vendor.id, vendor.name || "Vendor"]));

    // Build deterministic signature for each payment so we NEVER fire N parallel
    // runTransaction calls on every snapshot update (the old O(N) storm).
    const changed = [];
    payments.forEach((payment) => {
      if (!payment.id || !payment.vendorId) return;
      const vendorName = vendorNameById.get(payment.vendorId) || "Vendor";
      const isConfirmed = confirmedIds.has(payment.id);
      const expenseData = vendorPaymentExpenseData(payment, vendorName);
      const signature = JSON.stringify({
        isConfirmed,
        d: expenseData.date,
        a: expenseData.amount,
        v: expenseData.vendorId,
        n: expenseData.vendorName,
        m: expenseData.mode,
        nt: expenseData.note,
        r: expenseData.reference,
      });
      const prevSig = syncedExpenseSigRef.current.get(payment.id);
      if (prevSig === signature || expenseSyncInFlightRef.current.has(payment.id)) return;
      // On initial load, only sync payments linked to a vendor confirmation request
      // (direct payments created via recordPayment/payFullDue already write expenses atomically).
      if (!expensesBaselineLoadedRef.current && !payment.paymentRequestId) {
        syncedExpenseSigRef.current.set(payment.id, signature);
        return;
      }
      changed.push({ payment, isConfirmed, expenseData, signature });
    });
    expensesBaselineLoadedRef.current = true;
    if (!changed.length) return;

    let cancelled = false;
    const syncQueue = async () => {
      for (const { payment, isConfirmed, expenseData, signature } of changed) {
        if (cancelled) break;
        expenseSyncInFlightRef.current.add(payment.id);
        const expenseRef = doc(db, "expenses", vendorPaymentExpenseId(payment.id));
        try {
          await runTransaction(db, async (transaction) => {
            const expenseSnapshot = await transaction.get(expenseRef);
            const currentExpense = expenseSnapshot.exists() ? expenseSnapshot.data() : null;
            if (currentExpense && currentExpense.sourceId !== payment.id) {
              throw new Error(`Vendor payment expense ID collision for ${payment.id}.`);
            }
            if (!isConfirmed) {
              if (currentExpense) transaction.delete(expenseRef);
              return;
            }
            const unchanged = currentExpense
              && Object.entries(expenseData).every(([key, value]) => currentExpense[key] === value);
            if (!unchanged) {
              if (currentExpense) transaction.update(expenseRef, expenseData);
              else transaction.set(expenseRef, expenseData);
            }
          });
          syncedExpenseSigRef.current.set(payment.id, signature);
        } catch (error) {
          console.error("Vendor payment expense sync failed:", payment.id, error);
        } finally {
          expenseSyncInFlightRef.current.delete(payment.id);
        }
      }
    };
    void syncQueue();
    return () => { cancelled = true; };
  }, [loading, payments, paymentRequests, vendors]);

  const saveAdminWhatsApp = async (event) => {
    event.preventDefault();
    const phone = normalizeIndianPhone(adminWhatsAppNumber);
    if (!phone) {
      showNotice("Enter a valid 10-digit Indian WhatsApp number.", "error");
      return;
    }
    setSavingWhatsApp(true);
    try {
      await setDoc(doc(db, "vendorSettings", "main"), {
        adminWhatsAppNumber: phone,
        updatedAt: Date.now(),
        updatedBy: auth.currentUser?.uid || "",
      }, { merge: true });
      setAdminWhatsAppNumber(phone);
      showNotice("Admin WhatsApp number saved.");
    } catch (error) {
      showNotice(`Could not save WhatsApp setting: ${error.message}`, "error");
    } finally { setSavingWhatsApp(false); }
  };
  const categories = useMemo(
    () => collectVendorCategories(vendors, savedCustomCategories),
    [vendors, savedCustomCategories],
  );
  const unreadAdminMessageCount = useMemo(
    () => messages.filter((message) => message.senderRole === "vendor" && message.readByAdmin !== true).length,
    [messages],
  );
  const groupByVendor = (list) => {
    const map = new Map();
    for (const entry of list) {
      if (!entry?.vendorId) continue;
      let bucket = map.get(entry.vendorId);
      if (!bucket) { bucket = []; map.set(entry.vendorId, bucket); }
      bucket.push(entry);
    }
    return map;
  };
  const expensesByVendor = useMemo(() => groupByVendor(expenses), [expenses]);
  const requirementsByVendor = useMemo(() => groupByVendor(requirements), [requirements]);
  const paymentsByVendor = useMemo(() => groupByVendor(payments), [payments]);
  const paymentRequestsByVendor = useMemo(() => groupByVendor(paymentRequests), [paymentRequests]);
  const vendorRows = useMemo(() => vendors.map((vendor) => {
    const vendorExpenses = expensesByVendor.get(vendor.id) || [];
    const vendorRequirements = requirementsByVendor.get(vendor.id) || [];
    const vendorPayments = paymentsByVendor.get(vendor.id) || [];
    const vendorPaymentRequests = paymentRequestsByVendor.get(vendor.id) || [];
    const receivedStock = calculateVendorReceivedStockTotal(vendorRequirements);
    const purchaseTotal = vendorExpenses.reduce((sum, entry) => sum + (Number(entry.amount) || 0), 0)
      + receivedStock;
    const paidTotal = getConfirmedVendorPaymentTotal(vendorPayments, vendorPaymentRequests);
    const vendorLedgerEntries = buildVendorLedger({
      openingDue: vendor.openingDue,
      expenses: vendorExpenses,
      requirements: vendorRequirements,
      payments: vendorPayments,
      paymentRequests: vendorPaymentRequests,
    });
    const disputedCount = vendorLedgerEntries.filter((entry) =>
      entry.kind === "payment" && entry.paymentStatus === "Disputed").length
      + vendorPaymentRequests.filter((request) =>
        String(request.status || "").toLowerCase() === "disputed"
        && !vendorPayments.some((payment) => payment.paymentRequestId === request.id)).length;
    const awaitingConfirmationCount = vendorLedgerEntries.filter((entry) =>
      entry.kind === "payment" && entry.paymentStatus === "Awaiting confirmation").length;
    const due = calculateVendorDue({
      openingDue: vendor.openingDue,
      expenses: vendorExpenses,
      requirements: vendorRequirements,
      payments: vendorPayments,
      paymentRequests: vendorPaymentRequests,
    });
    const dueStatus = getVendorDueStatus(vendor, { today: todayKey(), dueAmount: due, requirements: vendorRequirements });
    const creditStatus = getVendorCreditStatus(due, vendor.creditLimit);
    return {
      ...vendor,
      category: vendorCategory(vendor),
      due,
      dueStatus,
      creditStatus,
      expectedDue: calculateVendorExpectedDue(vendorRequirements),
      receivedStock,
      purchases: purchaseTotal,
      paid: paidTotal,
      disputedCount,
      awaitingConfirmationCount,
    };
  }), [vendors, expensesByVendor, requirementsByVendor, paymentsByVendor, paymentRequestsByVendor]);
  const vendorAlerts = useMemo(
    () => buildVendorAlertDigest(vendorRows, { today: todayKey(), requirements }),
    [vendorRows, requirements],
  );
  useEffect(() => {
    if (loading || !vendorAlerts.length || !auth.currentUser?.uid) return;
    const storageKey = "enp_vendor_alert_keys";
    let seen = new Set();
    try {
      seen = new Set(JSON.parse(sessionStorage.getItem(storageKey) || "[]"));
    } catch { /* ignore storage errors */ }
    const freshAlerts = vendorAlerts.filter((alert) => !vendorAlertsDispatchedRef.current.has(alert.key) && !seen.has(alert.key));
    if (!freshAlerts.length) return;
    freshAlerts.slice(0, 3).forEach((alert) => {
      vendorAlertsDispatchedRef.current.add(alert.key);
      seen.add(alert.key);
      try {
        void sendPushNotification({
          targetRole: "admin",
          targetId: auth.currentUser.uid,
          title: alert.title,
          body: alert.body,
          url: "/",
        });
      } catch (pushError) {
        console.warn("Could not trigger vendor alert push:", pushError);
      }
    });
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(Array.from(seen).slice(-50)));
    } catch { /* ignore storage errors */ }
  }, [loading, vendorAlerts]);
  const activeVendors = vendorRows.filter((vendor) => vendor.active !== false);
  const vendorOptionLabel = (vendor) => {
    const due = Number(vendor.due) || 0;
    return `${formatVendorName(vendor.name)} · due ${money(displayedDue(due))}${advanceDue(due) > 0 ? ` · Advance ${money(advanceDue(due))}` : ""}`;
  };
  const vendorLastTransactionDate = (id) => {
    const dates = [
      ...expenses.filter((entry) => entry.vendorId === id).map((entry) => stampDate(entry.date || entry.createdAt)),
      ...requirements.filter((entry) => entry.vendorId === id)
        .map((entry) => stampDate(entry.receivedDate || entry.date || entry.createdAt)),
      ...payments.filter((entry) => entry.vendorId === id).map((entry) => stampDate(entry.date || entry.createdAt)),
    ].sort();
    return dates[dates.length - 1] || "No transactions yet";
  };
  const totalLiveDue = vendorRows.reduce((sum, vendor) => sum + (Number(vendor.due) || 0), 0);
  const pendingStockApprovalCount = requirements.filter((entry) =>
    ["requested", "pending", "pending vendor approval"].includes(String(entry.status || "").trim().toLowerCase())).length;
  const pendingPaymentRequestCount = paymentRequests.filter((entry) =>
    ["pending", "requested"].includes(String(entry.status || "Pending").trim().toLowerCase())).length;
  const vendorSearchIndex = useMemo(() => new Map(vendors.map((vendor) => {
    const vendorExpenses = expensesByVendor.get(vendor.id) || [];
    const vendorRequirements = requirementsByVendor.get(vendor.id) || [];
    const vendorPayments = paymentsByVendor.get(vendor.id) || [];
    const vendorRequests = paymentRequestsByVendor.get(vendor.id) || [];
    const searchable = [
      vendor.name,
      vendor.category,
      vendor.phone,
      ...vendorExpenses.flatMap((entry) => [entry.note, entry.description, entry.amount, entry.date]),
      ...vendorRequirements.flatMap((entry) => [
        entry.note, entry.category, entry.amount, entry.status,
        ...(entry.items || []).map((item) => item.name),
      ]),
      ...vendorPayments.flatMap((entry) => [entry.note, entry.reference, entry.mode, entry.amount, entry.date]),
      ...vendorRequests.flatMap((entry) => [entry.note, entry.reference, entry.status, entry.amount, entry.date]),
    ].filter(Boolean).join(" ").toLowerCase();
    return [vendor.id, searchable];
  })), [vendors, expensesByVendor, requirementsByVendor, paymentsByVendor, paymentRequestsByVendor]);
  const matchesVendorSearch = (id, ...values) => {
    const needle = managementSearch.trim().toLowerCase();
    if (!needle) return true;
    return `${vendorSearchIndex.get(id) || ""} ${values.filter(Boolean).join(" ").toLowerCase()}`.includes(needle);
  };
  const categorySummary = categories.map((category) => {
    const categoryVendors = vendorRows.filter((vendor) => vendor.category === category);
    return {
      category,
      count: categoryVendors.length,
      due: categoryVendors.reduce((sum, vendor) => sum + displayedDue(vendor.due), 0),
      expectedDue: categoryVendors.reduce((sum, vendor) => sum + vendor.expectedDue, 0),
      advance: categoryVendors.reduce((sum, vendor) => sum + advanceDue(vendor.due), 0),
    };
  });
  const addVendorCategory = async (event) => {
    event.preventDefault();
    const category = categoryDraft.trim();
    if (!category || category.length > 80) {
      showNotice("Enter a category name up to 80 characters.", "error");
      return;
    }
    if (categories.some((existing) => existing.toLowerCase() === category.toLowerCase())) {
      showNotice("That vendor category already exists.", "error");
      return;
    }
    setCategoryBusy("__adding__");
    try {
      await setDoc(doc(db, "vendorSettings", "main"), {
        customCategories: arrayUnion(category),
        categoryMeta: {
          ...categoryMeta,
          [category]: { color: categoryDraftColor, icon: categoryDraftIcon },
        },
        updatedAt: Date.now(),
        updatedBy: auth.currentUser?.uid || "",
      }, { merge: true });
      setCategoryDraft("");
      showNotice("Vendor category added.");
    } catch (error) {
      showNotice(`Could not add vendor category: ${error.message}`, "error");
    } finally {
      setCategoryBusy("");
    }
  };
  const updateCategoryMeta = async (category, patch) => {
    const nextMeta = {
      ...resolveCategoryMeta(category, categoryMeta),
      ...patch,
    };
    setCategoryBusy(`meta:${category}`);
    try {
      await setDoc(doc(db, "vendorSettings", "main"), {
        categoryMeta: {
          ...categoryMeta,
          [category]: nextMeta,
        },
        updatedAt: Date.now(),
        updatedBy: auth.currentUser?.uid || "",
      }, { merge: true });
      showNotice(`Updated style for "${category}".`);
    } catch (error) {
      showNotice(`Could not update category style: ${error.message}`, "error");
    } finally {
      setCategoryBusy("");
    }
  };
  const openDeleteCategoryModal = (category) => {
    if (DEFAULT_VENDOR_CATEGORIES.includes(category)) return;
    const fallbackTarget = categories.find((entry) => entry !== category) || "Other";
    setReassignTargetCategory(fallbackTarget);
    setDeletingCategory(category);
  };
  const confirmDeleteVendorCategory = async () => {
    const category = deletingCategory;
    if (!category || DEFAULT_VENDOR_CATEGORIES.includes(category)) return;
    const assignedVendors = vendorRows.filter((vendor) => vendor.category === category);
    const targetCategory = reassignTargetCategory || "Other";
    if (assignedVendors.length > 0 && targetCategory === category) {
      showNotice("Choose a different target category to reassign existing vendors.", "error");
      return;
    }
    setCategoryBusy(category);
    try {
      const batch = writeBatch(db);
      assignedVendors.forEach((vendor) => {
        batch.update(doc(db, "vendors", vendor.id), {
          category: targetCategory,
          updatedAt: Date.now(),
        });
      });
      batch.set(doc(db, "vendorSettings", "main"), {
        customCategories: arrayRemove(category),
        updatedAt: Date.now(),
        updatedBy: auth.currentUser?.uid || "",
      }, { merge: true });
      await batch.commit();
      if (categoryFilter === category) setCategoryFilter("all");
      if (requirementCategoryFilter === category) setRequirementCategoryFilter("all");
      if (account.category === category) setAccount((previous) => ({ ...previous, category: targetCategory }));
      setDeletingCategory(null);
      showNotice(assignedVendors.length
        ? `Reassigned ${assignedVendors.length} vendor${assignedVendors.length === 1 ? "" : "s"} to "${targetCategory}" and deleted "${category}".`
        : `Deleted "${category}" category.`);
    } catch (error) {
      showNotice(`Could not delete vendor category: ${error.message}`, "error");
    } finally {
      setCategoryBusy("");
    }
  };
  const filteredVendorRows = vendorRows
    .filter((vendor) => categoryFilter === "all" || vendor.category === categoryFilter)
    .filter((vendor) => matchesVendorSearch(vendor.id, vendor.due, vendor.expectedDue, vendor.dueStatus?.label, vendor.phone))
    .filter((vendor) => matchesVendorLedgerFilter(vendor, {
      statusFilter: vendorStatusChip,
      search: ledgerQuickSearch,
      dueStatus: vendor.dueStatus,
    }));
  const getVendorTodayDue = (id, date = todayKey()) => {
    return calculateVendorDue({
      expenses: expenses.filter((entry) => entry.vendorId === id
        && stampDate(entry.date || entry.createdAt) === date),
      requirements: requirements.filter((entry) => entry.vendorId === id
        && stampDate(entry.receivedDate || entry.date || entry.createdAt) === date),
      payments: payments.filter((entry) => entry.vendorId === id
        && stampDate(entry.date || entry.createdAt) === date),
      paymentRequests: paymentRequests.filter((entry) => entry.vendorId === id),
    });
  };
  const todayCreditBills = expenses.filter((entry) => stampDate(entry.date || entry.createdAt) === todayDate);
  const todayStockRequirements = requirements.filter((entry) =>
    stampDate(entry.receivedDate || entry.date || entry.createdAt) === todayDate);
  const todayPayments = payments.filter((entry) => stampDate(entry.date || entry.createdAt) === todayDate);
  const todayExpectedDue = calculateVendorExpectedDue(todayStockRequirements);
  const todayPaymentsTotal = getConfirmedVendorPaymentTotal(todayPayments, paymentRequests);
  const paidTodayMetric = getConfirmedVendorPaymentTotal(
    payments.filter((entry) => stampDate(entry.date || entry.createdAt) === todayKey()),
    paymentRequests,
  );
  const analyticsDayCount = analyticsRange === "today" ? 1 : analyticsRange === "30d" ? 30 : 7;
  const analyticsTrend = useMemo(() => {
    const baseDate = todayKey();
    return Array.from({ length: analyticsDayCount }, (_, index) => {
      const key = offsetDateKey(baseDate, index - analyticsDayCount + 1);
      const dayPayments = payments.filter((entry) => stampDate(entry.date || entry.createdAt) === key);
      const dayRequirements = requirements.filter((entry) =>
        stampDate(entry.receivedDate || entry.date || entry.createdAt) === key);
      const dayExpenses = expenses.filter((entry) => stampDate(entry.date || entry.createdAt) === key);
      return {
        key,
        label: analyticsDayCount === 1 ? "Today" : shortDateLabel(key),
        payments: getConfirmedVendorPaymentTotal(dayPayments, paymentRequests),
        supplies: dayExpenses.reduce((sum, entry) => sum + (Number(entry.amount) || 0), 0)
          + calculateVendorReceivedStockTotal(dayRequirements),
      };
    });
  }, [analyticsDayCount, expenses, payments, paymentRequests, requirements]);
  const analyticsMaxValue = Math.max(1, ...analyticsTrend.flatMap((entry) => [entry.payments, entry.supplies]));
  const pendingApprovalPreview = requirements
    .filter((entry) => ["requested", "pending", "pending vendor approval"]
      .includes(String(entry.status || "").trim().toLowerCase()))
    .filter((entry) => matchesVendorSearch(
      entry.vendorId, entry.note, (entry.items || []).map((item) => item.name).join(" "),
    ))
    .sort((left, right) => Number(right.createdAt || 0) - Number(left.createdAt || 0))
    .slice(0, 3);
  const todayDueTotal = calculateVendorDue({
    expenses: todayCreditBills,
    requirements: todayStockRequirements,
    payments: todayPayments,
    paymentRequests,
  });
  const todayVendorRows = vendorRows.map((vendor) => {
    const entries = todayStockRequirements.filter((entry) => entry.vendorId === vendor.id);
    return {
      vendor,
      items: entries.flatMap((entry) => ((entry.receivedItems || entry.items) || []).map((item) =>
        `${item.name} x ${item.quantity}${item.unit ? ` ${item.unit}` : ""}`)),
      amount: calculateVendorReceivedStockTotal(entries),
      expectedDue: calculateVendorExpectedDue(entries),
      status: [...new Set(entries.map((entry) => getVendorRequirementStatus(entry) || "Pending"))].join(", "),
      hasEntries: entries.length > 0,
    };
  }).filter((entry) => entry.hasEntries && matchesVendorSearch(
    entry.vendor.id, entry.items.join(" "), entry.amount, entry.status,
  ));
  const vendorsForRequirement = activeVendors.filter((vendor) => requirement.category
    && vendorCategory(vendor) === requirement.category);
  const requirementCategory = (entry) => entry.category
    ? vendorCategory(entry)
    : vendorCategory(vendors.find((vendor) => vendor.id === entry.vendorId));

  const allRequirements = requirements
    .filter((entry) => !vendorId || entry.vendorId === vendorId)
    .filter((entry) => matchesVendorSearch(
      entry.vendorId,
      entry.note,
      entry.category,
      (entry.items || []).map((item) => item.name).join(" "),
      entry.amount,
      entry.status,
    ))
    .filter((entry) => requirementCategoryFilter === "all" || requirementCategory(entry) === requirementCategoryFilter)
    .filter((entry) => !statusFilter || statusFilter === "all"
      || String(getVendorRequirementStatus(entry) || "Requested").toLowerCase() === statusFilter.toLowerCase())
    .filter((entry) => {
      const date = stampDate(entry.date || entry.createdAt);
      return (!dateFrom || date >= dateFrom) && (!dateTo || date <= dateTo);
    })
    .sort((a, b) => toMillisSafe(b.createdAt) - toMillisSafe(a.createdAt));
  const isPendingApprovalEntry = (entry) =>
    String(entry?.status || "").trim().toLowerCase() === "pending_approval";
  const pendingVendorApprovalCount = requirements.filter(isPendingApprovalEntry).length;
  const requirementStatusKey = (entry) => String(getVendorRequirementStatus(entry) || "Requested").trim().toLowerCase();
  const requirementStatusSections = [
    {
      key: "pending_vendor_approvals",
      title: "Pending Vendor Approvals",
      alwaysShow: statusFilter === "pending_approval" || pendingVendorApprovalCount > 0,
      entries: allRequirements.filter((entry) => requirementStatusKey(entry) === "pending_approval"),
    },
    {
      key: "requested",
      title: "Requested",
      alwaysShow: true,
      entries: allRequirements.filter((entry) =>
        ["requested", "pending", "pending vendor approval"].includes(requirementStatusKey(entry))),
    },
    {
      key: "received",
      title: "Received",
      alwaysShow: true,
      entries: allRequirements.filter((entry) => requirementStatusKey(entry) === "received"),
    },
    {
      key: "cancelled",
      title: "Cancelled / Rejected",
      alwaysShow: true,
      entries: allRequirements.filter((entry) =>
        requirementStatusKey(entry).includes("cancel") || requirementStatusKey(entry).includes("reject")),
    },
    {
      key: "approved",
      title: "Approved · expected",
      entries: allRequirements.filter((entry) => requirementStatusKey(entry) === "approved"),
    },
    {
      key: "partial",
      title: "Partial",
      entries: allRequirements.filter((entry) => requirementStatusKey(entry) === "partial"),
    },
    {
      key: "other",
      title: "Other statuses",
      entries: allRequirements.filter((entry) => ![
        "requested", "pending", "pending vendor approval", "pending_approval", "received", "rejected", "approved", "partial",
      ].includes(requirementStatusKey(entry)) && !requirementStatusKey(entry).includes("cancel")),
    },
  ];
  const allPaymentRequests = paymentRequests
    .filter((entry) => !vendorId || entry.vendorId === vendorId)
    .filter((entry) => matchesVendorSearch(entry.vendorId, entry.note, entry.reference, entry.amount, entry.status))
    .filter((entry) => {
      if (!statusFilter || statusFilter === "all") return true;
      const entryStatus = String(entry.status || "Pending").toLowerCase();
      const filterStatus = statusFilter.toLowerCase();
      if (filterStatus === "paid") return entryStatus === "confirmed" || entryStatus === "paid";
      return entryStatus === filterStatus;
    })
    .filter((entry) => {
      const date = stampDate(entry.date || entry.createdAt);
      return (!dateFrom || date >= dateFrom) && (!dateTo || date <= dateTo);
    })
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  const itemTotal = requirement.items.reduce((sum, item) => {
    return sum + (calculateRateTotal(item.quantity, item.unit, item.unitPrice, item.rateUnit || item.unit) || 0);
  }, 0);
  const ledgerVendor = vendorRows.find((vendor) => vendor.id === ledgerVendorId);
  const drawerVendor = vendorRows.find((vendor) => vendor.id === drawerVendorId);
  const drawerRequirements = requirements.filter((entry) => entry.vendorId === drawerVendor?.id);
  const drawerExpectedDue = calculateVendorExpectedDue(drawerRequirements);
  const drawerReceivedRequirements = getReceivedVendorRequirements(drawerRequirements);
  const todayDrawerRequirements = drawerRequirements.filter((entry) =>
    stampDate(entry.receivedDate || entry.date || entry.createdAt) === todayDate);
  const todayDrawerExpectedDue = calculateVendorExpectedDue(todayDrawerRequirements);
  const drawerLedger = drawerVendor ? buildVendorLedger({
    openingDue: drawerVendor.openingDue,
    expenses: expenses.filter((entry) => entry.vendorId === drawerVendor.id),
    requirements: requirements.filter((entry) => entry.vendorId === drawerVendor.id),
    payments: payments.filter((entry) => entry.vendorId === drawerVendor.id),
    paymentRequests: paymentRequests.filter((entry) => entry.vendorId === drawerVendor.id),
  }) : [];
  const ledgerVendorExpenses = expenses.filter((entry) => entry.vendorId === ledgerVendor?.id);
  const ledgerVendorRequirements = requirements.filter((entry) => entry.vendorId === ledgerVendor?.id);
  const ledgerVendorPayments = payments.filter((entry) => entry.vendorId === ledgerVendor?.id);
  const ledgerVendorPaymentRequests = paymentRequests.filter((entry) => entry.vendorId === ledgerVendor?.id);
  const ledgerRows = ledgerVendor ? buildVendorLedger({
    openingDue: ledgerVendor.openingDue,
    expenses: ledgerVendorExpenses,
    requirements: ledgerVendorRequirements,
    payments: ledgerVendorPayments,
    paymentRequests: ledgerVendorPaymentRequests,
  }) : [];
  const monthStart = `${ledgerMonth}-01`;
  const monthEnd = `${ledgerMonth}-${String(new Date(
    Number(ledgerMonth.slice(0, 4)),
    Number(ledgerMonth.slice(5, 7)),
    0,
  ).getDate()).padStart(2, "0")}`;
  const rangeFrom = ledgerFrom || (ledgerTo ? `${ledgerTo.slice(0, 7)}-01` : monthStart);
  const rangeTo = ledgerTo || (ledgerFrom ? todayKey() : monthEnd);
  const periodFrom = rangeFrom <= rangeTo ? rangeFrom : rangeTo;
  const periodTo = rangeFrom <= rangeTo ? rangeTo : rangeFrom;
  const ledgerData = ledgerRows.filter((entry) => entry.date >= periodFrom && entry.date <= periodTo);
  const ledgerSummary = calculateVendorLedgerSummary({
    openingDue: ledgerVendor?.openingDue,
    expenses: ledgerVendorExpenses,
    requirements: ledgerVendorRequirements,
    payments: ledgerVendorPayments,
    paymentRequests: ledgerVendorPaymentRequests,
    from: periodFrom,
    to: periodTo,
  });
  const ledgerMonths = [...new Set([todayKey().slice(0, 7), ledgerMonth, ...ledgerRows
    .map((entry) => entry.date.slice(0, 7)).filter((month) => /^\d{4}-\d{2}$/.test(month))])]
    .sort((left, right) => right.localeCompare(left));
  const monthlyLedgerRows = ledgerMonths
    .filter((month) => !ledgerFrom && !ledgerTo
      || `${month}-31` >= periodFrom && `${month}-01` <= periodTo)
    .map((month) => {
      const start = `${month}-01`;
      const lastDay = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
      const end = `${month}-${String(lastDay).padStart(2, "0")}`;
      const from = ledgerFrom || ledgerTo ? (start < periodFrom ? periodFrom : start) : start;
      const to = ledgerFrom || ledgerTo ? (end > periodTo ? periodTo : end) : end;
      return {
        month,
        ...calculateVendorLedgerSummary({
          openingDue: ledgerVendor?.openingDue,
          expenses: ledgerVendorExpenses,
          requirements: ledgerVendorRequirements,
          payments: ledgerVendorPayments,
          paymentRequests: ledgerVendorPaymentRequests,
          from,
          to,
        }),
      };
    });
  const filteredPayments = payments
    .filter((payment) => !vendorId || payment.vendorId === vendorId)
    .filter((payment) => matchesVendorSearch(
      payment.vendorId, payment.note, payment.reference, payment.mode, payment.amount, payment.date,
    ))
    .filter(() => statusFilter === "all" || statusFilter.toLowerCase() === "paid")
    .filter((payment) => (!dateFrom || stampDate(payment.date || payment.createdAt) >= dateFrom)
      && (!dateTo || stampDate(payment.date || payment.createdAt) <= dateTo))
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))
      || Number(b.createdAt || 0) - Number(a.createdAt || 0));
  const confirmedPaymentIds = new Set(getConfirmedVendorPayments(payments, paymentRequests)
    .map((payment) => payment.id));
  const paymentRequestsById = new Map(paymentRequests.map((request) => [request.id, request]));
  const paymentStatusLabel = (payment) => {
    const request = paymentRequestsById.get(payment.paymentRequestId);
    if (request?.confirmationRequired === true) {
      if (request.status === "Disputed") return "Disputed";
      if (request.status === "Confirmed") return "Paid";
      return "Awaiting confirmation";
    }
    return confirmedPaymentIds.has(payment.id) ? "Paid" : "Awaiting confirmation";
  };
  const todayDrawerPayments = drawerVendor ? payments.filter((entry) => entry.vendorId === drawerVendor.id
    && stampDate(entry.date || entry.createdAt) === todayDate) : [];
  const todayDrawerPaymentRequests = drawerVendor
    ? paymentRequests.filter((entry) => entry.vendorId === drawerVendor.id) : [];
  const todayDrawerConfirmedPaymentIds = new Set(getConfirmedVendorPayments(
    todayDrawerPayments, todayDrawerPaymentRequests,
  ).map((payment) => payment.id));
  const activeMessageVendorId = activeVendors.some((vendor) => vendor.id === messageVendorId)
    ? messageVendorId
    : activeVendors[0]?.id || "";
  const selectedMessageVendor = activeVendors.find((vendor) => vendor.id === activeMessageVendorId);
  const messageThread = messages.filter((message) => message.vendorId === activeMessageVendorId);
  const speakMessage = (text) => {
    if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
      showNotice("Read-aloud is not supported in this browser.", "error");
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-IN";
    window.speechSynthesis.speak(utterance);
  };
  const choosePhoto = async (file, onReady) => {
    if (!file) return;
    try {
      onReady(await compressVendorPhoto(file));
      showNotice("Photo attached.");
    } catch (error) {
      showNotice(error.message || "Could not attach the photo.", "error");
    }
  };

  useEffect(() => {
    if (sectionTab !== "messages" || !activeMessageVendorId) return undefined;
    const unread = messages.filter((message) => message.vendorId === activeMessageVendorId
      && message.senderRole === "vendor" && message.readByAdmin !== true
      && !pendingMessageReadsRef.current.has(message.id));
    if (!unread.length) return undefined;
    unread.forEach((message) => pendingMessageReadsRef.current.add(message.id));
    const markAsRead = async () => {
      try {
        for (let index = 0; index < unread.length; index += 10) {
          const batch = writeBatch(db);
          unread.slice(index, index + 10).forEach((message) => {
            batch.update(doc(db, "vendorMessages", message.id), {
              readByAdmin: true,
              readByAdminAt: nowMillis(),
            });
          });
          await batch.commit();
        }
      } catch (error) {
        showNotice(`Could not mark vendor messages as read: ${error.message}`, "error");
        unread.forEach((message) => pendingMessageReadsRef.current.delete(message.id));
      }
    };
    markAsRead();
    return undefined;
  }, [messages, activeMessageVendorId, sectionTab]);

  const sendAdminMessage = async (event) => {
    event.preventDefault();
    const body = messageDraft.trim() || (messageAttachment ? "Bill / slip photo" : "");
    const targets = broadcastMessage ? activeVendors : [selectedMessageVendor].filter(Boolean);
    if (!body || body.length > 2000 || !targets.length) {
      showNotice(!body ? "Enter a message before sending." : "Select an active vendor to receive this message.", "error");
      return;
    }
    setMessageSaving(true);
    try {
      for (let index = 0; index < targets.length; index += 10) {
        const batch = writeBatch(db);
        targets.slice(index, index + 10).forEach((target) => {
          const messageRef = doc(collection(db, "vendorMessages"));
          batch.set(messageRef, {
            vendorId: target.id,
            senderRole: "admin",
            senderId: auth.currentUser?.uid || "",
            senderName: waiterName || "Restaurant Admin",
            body,
            type: broadcastMessage ? "notification" : messageType,
            date: todayKey(),
            createdAt: nowMillis(),
            readByVendor: false,
            readByAdmin: true,
            broadcast: broadcastMessage,
            ...(messageAttachment ? { media: messageAttachment } : {}),
          });
        });
        await batch.commit();
      }
      setMessageDraft("");
      setMessageAttachment(null);
      setBroadcastMessage(false);
      setMessageType("message");
      showNotice(broadcastMessage
        ? `Announcement sent to ${targets.length} active vendor${targets.length === 1 ? "" : "s"}.`
        : `${messageType === "notification" ? "Notification" : "Message"} sent to ${formatVendorName(targets[0].name)}.`);
    } catch (error) {
      showNotice(`Could not send vendor message: ${error.message}`, "error");
    } finally {
      setMessageSaving(false);
    }
  };

  const saveAccount = async (event) => {
    event.preventDefault();
    const name = account.name.trim();
    const phone = account.phone.trim() ? normalizeIndianPhone(account.phone) : "";
    const openingDue = Number(account.openingDue || 0);
    const creditLimit = account.creditLimit === "" || account.creditLimit == null ? 0 : Number(account.creditLimit);
    const creditTermDays = account.creditTermDays === "" || account.creditTermDays == null ? 0 : Math.round(Number(account.creditTermDays));
    const nextDueDate = String(account.nextDueDate || "").trim();
    const category = account.category === "__custom__" ? account.customCategory.trim() : account.category;
    if (!name || !category || category.length > 80 || !Number.isFinite(openingDue) || openingDue < 0 || openingDue > 100000000
      || !Number.isFinite(creditLimit) || creditLimit < 0 || creditLimit > 100000000
      || !Number.isFinite(creditTermDays) || creditTermDays < 0 || creditTermDays > 365
      || (nextDueDate && !/^\d{4}-\d{2}-\d{2}$/.test(nextDueDate))
      || (account.phone.trim() && !phone)) {
      showNotice("Enter a vendor name, category, valid phone number, non-negative opening due/credit limit, and valid due date.", "error");
      return;
    }
    if (vendors.some((vendor) => vendor.id !== editingVendor && String(vendor.name || "").trim().toLowerCase() === name.toLowerCase())) {
      showNotice("A vendor with this name already exists.", "error");
      return;
    }
    if (phone && vendors.some((vendor) => vendor.id !== editingVendor && vendor.phone === phone)) {
      showNotice("This phone number is already linked to another vendor account.", "error");
      return;
    }
    const previousVendor = vendors.find((vendor) => vendor.id === editingVendor);
    if (previousVendor && Number(previousVendor.openingDue || 0) !== openingDue
      && !window.confirm("Changing the opening due will change the existing vendor balance. Continue?")) return;
    setSaving(true);
    try {
      const details = { name, phone, category, openingDue, creditLimit, creditTermDays, nextDueDate };
      const batch = writeBatch(db);
      const vendorRef = editingVendor
        ? doc(db, "vendors", editingVendor)
        : doc(collection(db, "vendors"));
      if (editingVendor) batch.update(vendorRef, details);
      else batch.set(vendorRef, {
        ...details,
        active: true,
        loginEnabled: false,
        createdAt: Date.now(),
      });
      const customCategoriesToKeep = [
        previousVendor ? vendorCategory(previousVendor) : "",
        category,
      ].filter((value) => value && !DEFAULT_VENDOR_CATEGORIES.includes(value));
      if (customCategoriesToKeep.length) {
        batch.set(doc(db, "vendorSettings", "main"), {
          customCategories: arrayUnion(...customCategoriesToKeep),
          updatedAt: Date.now(),
          updatedBy: auth.currentUser?.uid || "",
        }, { merge: true });
      }
      await batch.commit();
      setAccount({ name: "", phone: "", openingDue: "", category: "Other", customCategory: "", creditLimit: "", creditTermDays: "", nextDueDate: "" });
      setEditingVendor("");
      setAccountOpen(false);
      showNotice(editingVendor ? "Vendor account updated." : "Vendor added.");
    } catch (error) {
      showNotice(`Could not save vendor: ${error.message}`, "error");
    } finally { setSaving(false); }
  };

  const editAccount = (vendor) => {
    setEditingVendor(vendor.id);
    setAccount({
      name: vendor.name || "",
      phone: vendor.phone || "",
      openingDue: String(vendor.openingDue || 0),
      category: vendorCategory(vendor),
      customCategory: "",
      creditLimit: vendor.creditLimit > 0 ? String(vendor.creditLimit) : "",
      creditTermDays: vendor.creditTermDays > 0 ? String(vendor.creditTermDays) : "",
      nextDueDate: vendor.nextDueDate || "",
    });
    setAccountOpen(true);
  };

  const toggleAccount = async (vendor) => {
    const enabling = vendor.loginEnabled !== true;
    if (enabling && (!vendor.phone || !normalizeIndianPhone(vendor.phone))) {
      showNotice("Add a valid Indian mobile number before enabling phone login.", "error");
      return;
    }
    if (enabling && vendor.active === false) {
      showNotice("Enable this vendor account before enabling phone login.", "error");
      return;
    }
    const action = enabling ? "Enable" : "Disable";
    if (!window.confirm(`${action} ${formatVendorName(vendor.name)}'s phone login? Vendors will sign in using an SMS verification code.`)) return;
    setLoginAccessBusyVendorId(vendor.id);
    try {
      await updateDoc(doc(db, "vendors", vendor.id), {
        loginEnabled: enabling,
        ...(enabling ? { phone: normalizeIndianPhone(vendor.phone) } : {}),
        loginCodeHash: deleteField(),
        loginCodeCiphertext: deleteField(),
        loginCodeIv: deleteField(),
        loginCodeTag: deleteField(),
        loginCodeUsedAt: deleteField(),
        loginCode: deleteField(),
        loginCodeMode: deleteField(),
        updatedAt: Date.now(),
      });
      showNotice(`${formatVendorName(vendor.name)}'s phone login ${enabling ? "enabled" : "disabled"}.`);
    } catch (error) {
      showNotice(`Could not change vendor phone login: ${error.message}`, "error");
    } finally {
      setLoginAccessBusyVendorId("");
    }
  };

  const toggleVendorActive = async (vendor) => {
    const enabling = vendor.active === false;
    const action = enabling ? "Activate" : "Deactivate";
    if (!window.confirm(`${action} ${formatVendorName(vendor.name)}'s account?`)) return;
    try {
      await updateDoc(doc(db, "vendors", vendor.id), { active: enabling, updatedAt: Date.now() });
      showNotice(`${formatVendorName(vendor.name)}'s account ${enabling ? "activated" : "deactivated"}.`);
    } catch (error) {
      showNotice(`Could not change vendor status: ${error.message}`, "error");
    }
  };

  const cancelRequirement = async (entry) => {
    if (!window.confirm(`Cancel ${selectedVendor(entry.vendorId)}'s pending stock requirement?`)) return;
    setCancellingRequirementId(entry.id);
    try {
      await runTransaction(db, async (transaction) => {
        const requirementRef = doc(db, "vendorRequirements", entry.id);
        const snapshot = await transaction.get(requirementRef);
        const status = String(snapshot.data()?.status || "Requested").toLowerCase();
        if (!snapshot.exists() || !["requested", "pending vendor approval"].includes(status)) {
          throw new Error("This stock requirement is no longer pending.");
        }
        transaction.update(requirementRef, { status: "Cancelled" });
      });
      showNotice("Pending stock requirement cancelled.");
    } catch (error) {
      showNotice(`Could not cancel stock requirement: ${error.message}`, "error");
    } finally {
      setCancellingRequirementId("");
    }
  };

  const deleteRequirementRow = async (entry) => {
    if (!window.confirm(`Delete this stock requirement for ${selectedVendor(entry.vendorId)}? This removes it permanently.`)) return;
    setDeletingRequirementId(entry.id);
    try {
      await deleteDoc(doc(db, "vendorRequirements", entry.id));
      if (expandedRequirementId === entry.id) setExpandedRequirementId("");
      showNotice("Stock requirement deleted.");
    } catch (error) {
      showNotice(`Could not delete stock requirement: ${error.message}`, "error");
    } finally {
      setDeletingRequirementId("");
    }
  };

  const parsePastedStock = () => {
    const history = [
      ...requirements.flatMap((entry) => (entry.items || []).map((item) => ({
        item: item.name,
        vendorId: entry.vendorId,
      }))),
      ...vendorRates
        .filter((rate) => rate.vendorId && rate.itemName)
        .map((rate) => ({ item: rate.itemName, vendorId: rate.vendorId })),
    ];
    const preferredVendorByItem = new Map(
      inventoryItems
        .filter((item) => item?.name && item?.vendorId)
        .map((item) => [String(item.name).trim().toLowerCase(), item.vendorId]),
    );
    const activeVendorIds = new Set(vendors.filter((v) => v.active !== false).map((v) => v.id));
    const parsedRows = parseStockList(stockPasteText).map((row, index) => {
      const normalizedName = String(row.item || "").trim().toLowerCase();
      const preferredId = preferredVendorByItem.get(normalizedName);
      const preferredMatch = preferredId && activeVendorIds.has(preferredId)
        ? { vendorId: preferredId, candidates: [preferredId] }
        : matchVendor(row, vendors.map((v) => ({ ...v, category: vendorCategory(v) })), history);
      return {
        ...row,
        id: `${Date.now()}-${index}`,
        rowId: `${Date.now()}-${index}`,
        clientRequestIds: {},
        ...preferredMatch,
      };
    });
    const mergedRows = new Map();
    parsedRows.forEach((row) => {
      const key = JSON.stringify([row.vendorId || "", row.item.toLowerCase(), row.unit.toLowerCase()]);
      const existing = mergedRows.get(key);
      if (existing) existing.qty += row.qty;
      else mergedRows.set(key, row);
    });
    const rows = [...mergedRows.values()];
    setStockPasteRows(rows);
    if (!rows.length) {
      showNotice("Paste a list with at least one item to parse (e.g. 2 kg onion, paneer 5 kg).", "error");
    } else {
      const matchedCount = rows.filter((row) => row.vendorId).length;
      showNotice(`Parsed ${rows.length} item${rows.length === 1 ? "" : "s"} (${matchedCount} auto-matched to preferred vendors).`);
    }
  };

  const updateStockPasteRow = (rowId, changes) => {
    setStockPasteRows((rows) => rows.map((row) => row.rowId === rowId ? { ...row, ...changes } : row));
  };

  const sendAllPastedStock = async () => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setStockPasteBusy(true);
    try {
      if (!stockPasteRows.length) {
        showNotice("Parse a stock list first.", "error");
        return;
      }
      if (stockPasteRows.some((row) => !row.vendorId)) {
        showNotice("Choose a vendor for every unmatched item before sending.", "error");
        return;
      }
      const groups = new Map();
      stockPasteRows.forEach((row) => {
        if (!groups.has(row.vendorId)) groups.set(row.vendorId, []);
        groups.get(row.vendorId).push(row);
      });
      for (const [targetVendorId, rows] of groups) {
        const targetVendor = vendors.find((vendor) => vendor.id === targetVendorId);
        if (!targetVendor) {
          showNotice("A selected vendor is no longer available.", "error");
          return;
        }
        const clientRequestId = rows.map((row) => row.clientRequestIds?.[targetVendorId]).find(Boolean)
          || crypto.randomUUID();
        const rowIds = new Set(rows.map((row) => row.id));
        setStockPasteRows((currentRows) => currentRows.map((row) => rowIds.has(row.id) ? {
          ...row,
          clientRequestIds: { ...row.clientRequestIds, [targetVendorId]: clientRequestId },
        } : row));
        const sent = await sendRequirement({
          category: vendorCategory(targetVendor),
          vendorId: targetVendor.id,
          note: "",
          items: rows.map((row) => ({
            name: row.item,
            quantity: String(row.qty),
            unit: row.unit,
            unitPrice: "",
          })),
        }, { keepForm: true, fromBatch: true, clientRequestId });
        if (!sent) return;
      }
      stockPasteRows.forEach((row) => rememberVendor(row.item, row.vendorId));
      setStockPasteText("");
      setStockPasteRows([]);
      setStockPasteOpen(false);
      showNotice(`Stock requirements sent to ${groups.size} vendor${groups.size === 1 ? "" : "s"}.`);
    } finally {
      setStockPasteBusy(false);
      sendingRef.current = false;
    }
  };

  const sendRequirement = async (draft = requirement, options = {}) => {
    const fromBatch = options.fromBatch === true;
    if (!fromBatch) {
      if (sendingRef.current) return false;
      sendingRef.current = true;
      setSaving(true);
    }
    try {
      const draftItems = draft.items || [];
      const draftTotal = draftItems.reduce((sum, item) => {
        const total = calculateRateTotal(item.quantity, item.unit, item.unitPrice, item.rateUnit || item.unit);
        return sum + (total || 0);
      }, 0);
      const allowedVendors = activeVendors.filter((vendor) => vendorCategory(vendor) === draft.category);
      if (!draft.category || !draft.vendorId || !allowedVendors.some((vendor) => vendor.id === draft.vendorId)
        || !draftItems.length || draftItems.some((item) => !String(item.name || "").trim()
        || String(item.name).trim().length > 100 || !Number.isFinite(Number(item.quantity))
        || !(Number(item.quantity) > 0)
        || !String(item.unit || "").trim() || String(item.unit).trim().length > 20
        || (String(item.rateUnit || item.unit || "").trim().length > 20)
        || (String(item.unitPrice || "").trim() && (!Number.isFinite(Number(item.unitPrice))
          || !(Number(item.unitPrice) >= 0)
          || calculateRateTotal(item.quantity, item.unit, item.unitPrice, item.rateUnit || item.unit) == null)))
        || !Number.isFinite(draftTotal) || draftTotal < 0 || draftTotal > 100000000) {
        showNotice("Choose a vendor and enter valid stock items and quantities.", "error");
        return false;
      }
      const targetVendor = allowedVendors.find((vendor) => vendor.id === draft.vendorId);
      const clientRequestId = options.clientRequestId || draft.clientRequestId || crypto.randomUUID();
      // Check live snapshot state in 0ms instead of blocking on a network getDocs scan.
      if (requirements.some((entry) => entry.clientRequestId === clientRequestId && entry.vendorId === draft.vendorId)) {
        if (!options.keepForm) {
          setRequirement(createRequirementDraft());
          setRequirementPhoto(null);
        }
        showNotice("This requirement was already sent.");
        return true;
      }
      const photo = options.keepForm ? null : requirementPhoto;
      await addDoc(collection(db, "vendorRequirements"), {
        clientRequestId,
        receiptRequired: true,
        vendorId: draft.vendorId,
        category: draft.category,
        items: draftItems.map((item) => ({
          name: item.name.trim(),
          quantity: Number(item.quantity),
          unit: item.unit.trim(),
          rateUnit: String(item.rateUnit || item.unit).trim(),
          unitPrice: String(item.unitPrice || "").trim() ? Number(item.unitPrice) : null,
          total: String(item.unitPrice || "").trim()
            ? calculateRateTotal(item.quantity, item.unit, item.unitPrice, item.rateUnit || item.unit)
            : null,
        })),
        amount: draftTotal,
        note: String(draft.note || "").trim(),
        status: "Requested",
        date: todayKey(),
        createdAt: nowMillis(),
        createdBy: auth.currentUser?.uid || "",
        ...(photo ? { photo } : {}),
      });
      const message = [
        `Namaste ${formatVendorName(targetVendor.name)},`,
        "Stock requirement from Eat & Park:",
        `Category: ${draft.category}`,
        "Items:",
        ...draftItems.map((item) => `• ${item.name.trim()} — ${item.quantity} ${item.unit.trim()}`),
        String(draft.note || "").trim() ? `Note: ${String(draft.note).trim()}` : "",
        `Vendor Portal: ${window.location.origin}/vendor`,
      ].filter(Boolean).join("\n");
      const shareUrl = whatsappUrl(targetVendor.phone, message);
      setPendingShare(shareUrl ? { url: shareUrl, vendorName: formatVendorName(targetVendor.name) } : null);
      try {
        void sendPushNotification({
          targetRole: "vendor",
          targetId: draft.vendorId,
          title: "New Stock Request",
          body: `${draftItems.length} item${draftItems.length === 1 ? "" : "s"} requested (${draft.category}).`,
          url: "/vendor",
        });
      } catch (pushError) {
        console.warn("Could not trigger vendor stock push:", pushError);
      }
      if (!options.keepForm) {
        setRequirement(createRequirementDraft());
        setRequirementPhoto(null);
      }
      showNotice(shareUrl
        ? "Stock requirement saved. Send it to the vendor on WhatsApp."
        : "Stock requirement saved. Add a valid vendor phone number to share it on WhatsApp.");
      return true;
    } catch (error) {
      showNotice(`Could not send requirement: ${error.message}`, "error");
      return false;
    }
    finally {
      if (!fromBatch) {
        setSaving(false);
        sendingRef.current = false;
      }
    }
  };

  const fixSuspectRateUnits = async (entry) => {
    if (!entry?.id) return;
    const isSynced = entry.syncedToInventory === true;
    const sourceItems = isSynced && Array.isArray(entry.receivedItems) && entry.receivedItems.length
      ? entry.receivedItems
      : (entry.items || []);
    let changedCount = 0;
    const fixedItems = sourceItems.map((item) => {
      const check = detectSuspectRateUnit(item);
      if (!check.suspect) return item;
      changedCount += 1;
      const total = check.suggestedTotal;
      return {
        ...item,
        rateUnit: check.suggestedRateUnit,
        total,
      };
    });
    if (!changedCount) return;
    const nextAmount = Math.round(fixedItems.reduce((sum, item) => sum + (Number(item.total) || 0), 0) * 100) / 100;
    try {
      if (isSynced) {
        await updateSyncedVendorRequirementAndInventory({
          db,
          requirementId: entry.id,
          items: fixedItems,
          receivedAmount: nextAmount,
          note: String(entry.receivedNote || entry.note || ""),
          updatedAt: Date.now(),
          updatedBy: auth.currentUser?.uid || "",
          receivedDate: entry.receivedDate || entry.date || todayKey(),
          free: nextAmount === 0,
        });
      } else {
        await updateDoc(doc(db, "vendorRequirements", entry.id), {
          items: fixedItems,
          amount: nextAmount,
          rateReviewedAt: Date.now(),
          rateReviewedBy: auth.currentUser?.uid || "",
        });
      }
      showNotice(`Fixed ${changedCount} rate unit${changedCount === 1 ? "" : "s"} — total updated to ${money(nextAmount)}.`);
    } catch (error) {
      showNotice(`Could not fix rate units: ${error.message}`, "error");
    }
  };

  const markPartialRequirementReceived = async (entry) => {
    if (!canManageVendorAccess || !entry?.id || entry.status !== "Partial") return;
    const settledAmount = entry.receivedAmount != null
      ? Number(entry.receivedAmount)
      : Number(entry.amount) || 0;
    try {
      await updateDoc(doc(db, "vendorRequirements", entry.id), {
        status: "Received",
        amount: settledAmount,
        receivedAmount: settledAmount,
        markedReceivedAt: Date.now(),
        markedReceivedBy: auth.currentUser?.uid || "",
      });
      showNotice("Marked as Received — no expected due remaining.");
    } catch (error) {
      showNotice(`Could not mark as Received: ${error.message}`, "error");
    }
  };

  const openRequirementEditor = (entry) => {
    const sourceItems = entry.syncedToInventory === true && Array.isArray(entry.receivedItems) && entry.receivedItems.length
      ? entry.receivedItems
      : (entry.items || []);
    setRequirementEditor({
      ...entry,
      free: entry.free === true,
      note: String(entry.receivedNote || entry.note || ""),
      billAmount: entry.syncedToInventory === true && entry.receivedAmount != null ? String(entry.receivedAmount) : "",
      items: sourceItems.map((item) => {
        const savedRate = findVendorRate(vendorRates, entry.vendorId, item.name);
        const unit = String(item.unit || "").trim();
        return {
          ...item,
          name: String(item.name || ""),
          quantity: String(item.quantity ?? ""),
          unit,
          rateUnit: String(item.rateUnit || savedRate?.rateUnit || unit || ""),
          unitPrice: item.unitPrice == null && savedRate
            ? String(savedRate.rate)
            : item.unitPrice == null ? "" : String(item.unitPrice),
          unitAction: "auto",
        };
      }),
    });
  };

  const saveRequirementRates = async (event) => {
    event.preventDefault();
    if (!requirementEditor || requirementEditorSaving) return;
    const isSynced = requirementEditor.syncedToInventory === true;
    const isPendingStage = ["requested", "pending vendor approval", "pending_approval", "pending"]
      .includes(String(requirementEditor.status || "").trim().toLowerCase());

    if (!requirementEditor.items.length
      || requirementEditor.items.some((item) => !String(item.name || "").trim()
        || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0
        || !String(item.unit || "").trim() || !String(item.rateUnit || item.unit || "").trim())) {
      showNotice("Enter valid item names, positive quantities, and units for every row.", "error");
      return;
    }

    const allowOptionalRate = isPendingStage;
    const items = [];
    for (const item of requirementEditor.items) {
      const name = String(item.name).trim();
      const quantity = Number(item.quantity);
      const unit = String(item.unit).trim();
      const rateUnit = String(item.rateUnit || unit).trim();
      const rawRate = String(item.unitPrice ?? "").trim();
      const hasRate = rawRate !== "";
      if (!allowOptionalRate && !hasRate && !isSynced) {
        showNotice(`Enter a unit rate for "${name}" (or 0 if free).`, "error");
        return;
      }
      if (hasRate) {
        const numericRate = Number(rawRate);
        if (!Number.isFinite(numericRate) || numericRate < 0) {
          showNotice(`Enter a valid rate for "${name}".`, "error");
          return;
        }
        const computedTotal = item.unitAction === "use-inventory-unit" || item.unitAction === "update-inventory-unit"
          ? calculateRateTotal(quantity, unit, numericRate, rateUnit) ?? (quantity * numericRate)
          : calculateRateTotal(quantity, unit, numericRate, rateUnit);
        if (computedTotal == null) {
          showNotice(`Rate unit "${rateUnit}" doesn't match item unit "${unit}" for "${name}". Match the rate unit first.`, "error");
          return;
        }
        items.push({
          name,
          quantity,
          unit,
          rateUnit,
          unitPrice: numericRate,
          total: Math.round(computedTotal * 100) / 100,
          ...(item.unitAction && item.unitAction !== "auto" ? { unitAction: item.unitAction } : {}),
        });
      } else {
        items.push({
          name,
          quantity,
          unit,
          rateUnit,
          unitPrice: null,
          total: Math.max(0, Number(item.total) || 0),
          ...(item.unitAction && item.unitAction !== "auto" ? { unitAction: item.unitAction } : {}),
        });
      }
    }

    const hasBillOverride = isSynced && String(requirementEditor.billAmount ?? "").trim() !== "";
    const lineTotal = Math.round(items.reduce((sum, item) => sum + (Number(item.total) || 0), 0) * 100) / 100;
    const amount = hasBillOverride ? Number(requirementEditor.billAmount) : lineTotal;
    if (!Number.isFinite(amount) || amount < 0 || amount > 100000000) {
      showNotice("The total amount is invalid.", "error");
      return;
    }
    if (!isPendingStage && amount === 0 && requirementEditor.free !== true) {
      showNotice("Mark this requirement free / zero cost before saving.", "error");
      return;
    }
    const cleanNote = String(requirementEditor.note || "").trim();

    setRequirementEditorSaving(true);
    try {
      if (isSynced) {
        await updateSyncedVendorRequirementAndInventory({
          db,
          requirementId: requirementEditor.id,
          items,
          receivedAmount: amount,
          note: cleanNote,
          updatedAt: Date.now(),
          updatedBy: auth.currentUser?.uid || "",
          receivedDate: requirementEditor.receivedDate || requirementEditor.date || todayKey(),
          free: amount === 0,
        });
        setRequirementEditor(null);
        showNotice("Stock entry, inventory & vendor due updated.");
        return;
      }

      const cleanItems = items.map(({ unitAction, ...rest }) => rest);
      const hasAnyRate = cleanItems.some((item) => item.unitPrice != null && item.unitPrice > 0);
      if (hasAnyRate && requirementEditor.status === "Approved") {
        const result = await saveQuoteAndVendorRates({
          db,
          requirementId: requirementEditor.id,
          vendorId: requirementEditor.vendorId,
          items: cleanItems,
          updatedBy: auth.currentUser?.uid || "",
          requirementUpdate: {
            items: cleanItems,
            amount,
            note: cleanNote,
            free: amount === 0,
            rateReviewedAt: Date.now(),
            rateReviewedBy: auth.currentUser?.uid || "",
          },
        });
        setRequirementEditor(null);
        showNotice(result.ratesSaved
          ? "Stock requirement updated; vendor due and rates recalculated."
          : "Requirement updated (rate memory denied by Firestore rules).",
          result.ratesSaved ? "success" : "error");
      } else {
        await updateDoc(doc(db, "vendorRequirements", requirementEditor.id), {
          items: cleanItems,
          amount,
          note: cleanNote,
          free: amount === 0 && !isPendingStage,
          rateReviewedAt: Date.now(),
          rateReviewedBy: auth.currentUser?.uid || "",
        });
        setRequirementEditor(null);
        showNotice("Stock requirement updated successfully.");
      }
    } catch (error) {
      showNotice(`Could not update stock requirement: ${error.message}`, "error");
    } finally {
      setRequirementEditorSaving(false);
    }
  };

  const openReceiptEditor = (entry) => {
    if (!canManageVendorAccess || entry.status !== "Approved" || entry.receiptRequired !== true
      || entry.syncedToInventory === true) return;
    setReceiptEditor(entry);
    setReceiptDraft({
      items: (entry.items || []).map((item) => ({
        ...item,
        name: String(item.name || ""),
        unit: String(item.unit || ""),
        rateUnit: String(item.rateUnit || item.unit || ""),
        unitPrice: item.unitPrice == null ? "" : String(item.unitPrice),
        receivedQuantity: String(item.quantity ?? ""),
        unitAction: "auto",
      })),
      billAmount: "",
      note: String(entry.note || ""),
    });
  };

  const saveRequirementReceipt = async (event) => {
    event.preventDefault();
    if (!receiptEditor || receiptDraft.items.length === 0) return;
    const receivedItems = [];
    for (const item of receiptDraft.items) {
      const name = String(item.name || "").trim();
      const quantity = Number(item.receivedQuantity);
      const unit = String(item.unit || "").trim();
      const rateUnit = String(item.rateUnit || unit).trim();
      const rawRate = String(item.unitPrice ?? "").trim();
      const unitPrice = rawRate === "" ? null : Number(rawRate);
      if (!name || !unit || !Number.isFinite(quantity) || quantity < 0 || quantity > 1000000) {
        showNotice("Enter valid item names, units, and received quantities.", "error");
        return;
      }
      if (unitPrice != null && (!Number.isFinite(unitPrice) || unitPrice < 0)) {
        showNotice(`Enter a valid rate for "${name}".`, "error");
        return;
      }
      const computedTotal = unitPrice != null
        ? (calculateRateTotal(quantity, unit, unitPrice, rateUnit) ?? (quantity * unitPrice))
        : 0;
      receivedItems.push({
        name,
        quantity,
        unit,
        rateUnit,
        unitPrice,
        total: Math.round(computedTotal * 100) / 100,
        ...(item.unitAction && item.unitAction !== "auto" ? { unitAction: item.unitAction } : {}),
      });
    }
    if (!receivedItems.some((item) => item.quantity > 0)) {
      showNotice("Enter at least one received quantity.", "error");
      return;
    }
    const hasBillAmount = String(receiptDraft.billAmount).trim() !== "";
    const billAmount = hasBillAmount ? Number(receiptDraft.billAmount) : null;
    if ((hasBillAmount && (!Number.isFinite(billAmount) || billAmount < 0 || billAmount > 100000000))
      || (!hasBillAmount && receivedItems.some((item) => item.quantity > 0 && item.unitPrice == null))) {
      showNotice("Enter a valid bill amount or ensure every received item has a rate.", "error");
      return;
    }
    const receivedAmount = hasBillAmount
      ? billAmount
      : Math.round(receivedItems.reduce((sum, item) => sum + item.total, 0) * 100) / 100;
    const isComplete = receivedItems.every((item, index) => {
      const origQty = Number(receiptEditor.items?.[index]?.quantity);
      return !Number.isFinite(origQty) || item.quantity >= origQty;
    });
    setReceiptSaving(true);
    try {
      const result = await saveVendorReceiptAndSyncInventory({
        db,
        requirementId: receiptEditor.id,
        receivedItems,
        receivedAmount,
        receivedNote: String(receiptDraft.note || "").trim(),
        receivedAt: Date.now(),
        receivedBy: auth.currentUser?.uid || "",
        receivedDate: todayKey(),
        status: isComplete ? "Received" : "Partial",
      });
      if (result === "already-synced") {
        setReceiptEditor(null);
        showNotice("This receipt was already synced to Saman; stock was not added again.");
        return;
      }
      setReceiptEditor(null);
      setReceiptDraft({ items: [], billAmount: "", note: "" });
      showNotice(`${isComplete ? "Stock received" : "Partial stock received"} and synced to Saman; vendor due recalculated.`);
      try {
        void sendPushNotification({
          targetRole: "vendor",
          targetId: receiptEditor.vendorId,
          title: isComplete ? "Stock Request Received" : "Stock Partially Received",
          body: `${isComplete ? "Complete" : "Partial"} delivery recorded for ${money(receivedAmount)}.`,
          url: "/vendor",
        });
      } catch (pushError) {
        console.warn("Could not trigger vendor receipt push:", pushError);
      }
    } catch (error) {
      showNotice(`Could not save received stock: ${error.message}`, "error");
    } finally {
      setReceiptSaving(false);
    }
  };

  const openDirectApproveEditor = (entry) => {
    if (!canManageVendorAccess || !entry?.id) return;
    const items = (Array.isArray(entry.items) ? entry.items : []).map((item) => {
      const unit = String(item.unit || "").trim();
      const unitPrice = item.unitPrice == null || String(item.unitPrice).trim() === "" ? "" : String(item.unitPrice);
      return {
        name: String(item.name || "").trim(),
        quantity: String(item.quantity ?? ""),
        unit,
        rateUnit: String(item.rateUnit || unit).trim(),
        unitPrice,
        unitAction: "auto",
      };
    });
    setDirectApproveEditor({
      entry,
      items,
      billAmount: Number(entry.amount) > 0 ? String(entry.amount) : "",
      note: String(entry.note || "").trim(),
    });
  };

  const approveDirectVendorRequest = async (entry) => {
    if (!canManageVendorAccess || !entry?.id || decidingDirectReqId) return;
    // Always open the quick Review & Approve modal if any item has a unit mismatch,
    // so admins can resolve pc vs kg in 1 click instead of hitting a cryptic error!
    const rawItems = Array.isArray(entry.items) ? entry.items : [];
    const hasMismatch = rawItems.some((item) => getUnitMismatchInfo(item, inventoryItems).mismatch);
    if (hasMismatch) {
      openDirectApproveEditor(entry);
      return;
    }
    const receivedItems = rawItems.map((item) => {
      const quantity = Number(item.quantity);
      const unitPrice = item.unitPrice == null || String(item.unitPrice).trim() === "" ? null : Number(item.unitPrice);
      const unit = String(item.unit || "").trim();
      const rateUnit = String(item.rateUnit || unit).trim();
      const total = unitPrice != null && Number.isFinite(unitPrice)
        ? Math.round((calculateRateTotal(quantity, unit, unitPrice, rateUnit) ?? (quantity * unitPrice)) * 100) / 100
        : Math.max(0, Number(item.total) || 0);
      return {
        name: String(item.name || "").trim(),
        quantity,
        unit,
        rateUnit,
        unitPrice,
        total,
      };
    }).filter((item) => item.name && Number.isFinite(item.quantity) && item.quantity > 0 && item.unit);
    if (!receivedItems.length) {
      showNotice("This direct stock request has no valid item quantities to approve.", "error");
      return;
    }
    const receivedAmount = Number.isFinite(Number(entry.amount)) && Number(entry.amount) >= 0
      ? Number(entry.amount)
      : receivedItems.reduce((sum, item) => sum + item.total, 0);
    const now = Date.now();
    const actor = auth.currentUser?.uid || "";
    setDecidingDirectReqId(entry.id);
    try {
      const result = await saveVendorReceiptAndSyncInventory({
        db,
        requirementId: entry.id,
        receivedItems,
        receivedAmount,
        receivedNote: String(entry.note || "").trim(),
        receivedAt: now,
        receivedBy: actor,
        receivedDate: todayKey(),
        status: "approved",
        extraUpdate: {
          approvedAt: serverTimestamp(),
          approvedBy: actor,
        },
      });
      if (result === "already-synced") {
        showNotice("This request was already approved and synced to inventory.");
        return;
      }
      showNotice(`Approved, synced to inventory & added to ledger (${money(receivedAmount)}).`);
      try {
        void sendPushNotification({
          targetRole: "vendor",
          targetId: entry.vendorId,
          title: "Direct Stock Request Approved",
          body: `Your direct stock request (${receivedItems.length} item${receivedItems.length === 1 ? "" : "s"}) was approved and added to inventory.`,
          url: "/vendor",
        });
      } catch (pushError) {
        console.warn("Could not trigger vendor direct stock approval push:", pushError);
      }
    } catch (error) {
      showNotice(`Unit / sync issue: ${error.message}`, "error");
      openDirectApproveEditor(entry);
    } finally {
      setDecidingDirectReqId("");
    }
  };

  const confirmDirectApprove = async (event) => {
    event.preventDefault();
    if (!directApproveEditor || directApproveSaving) return;
    const { entry, items, billAmount, note } = directApproveEditor;
    const receivedItems = [];
    for (const item of items) {
      const name = String(item.name || "").trim();
      const quantity = Number(item.quantity);
      const unit = String(item.unit || "").trim();
      const rateUnit = String(item.rateUnit || unit).trim();
      const rawRate = String(item.unitPrice ?? "").trim();
      const unitPrice = rawRate === "" ? null : Number(rawRate);
      if (!name || !unit || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1000000) {
        showNotice("Enter a valid name, unit, and positive quantity for every item.", "error");
        return;
      }
      if (unitPrice != null && (!Number.isFinite(unitPrice) || unitPrice < 0)) {
        showNotice(`Enter a valid rate for "${name}".`, "error");
        return;
      }
      const total = unitPrice != null
        ? Math.round((calculateRateTotal(quantity, unit, unitPrice, rateUnit) ?? (quantity * unitPrice)) * 100) / 100
        : 0;
      receivedItems.push({
        name,
        quantity,
        unit,
        rateUnit,
        unitPrice,
        total,
        ...(item.unitAction && item.unitAction !== "auto" ? { unitAction: item.unitAction } : {}),
      });
    }
    if (!receivedItems.length) {
      showNotice("Add at least one valid item before approving.", "error");
      return;
    }
    const hasBillOverride = String(billAmount ?? "").trim() !== "";
    const finalAmount = hasBillOverride
      ? Number(billAmount)
      : Math.round(receivedItems.reduce((sum, item) => sum + item.total, 0) * 100) / 100;
    if (!Number.isFinite(finalAmount) || finalAmount < 0 || finalAmount > 100000000) {
      showNotice("Enter a valid bill amount.", "error");
      return;
    }
    const actor = auth.currentUser?.uid || "";
    const cleanStoredItems = receivedItems.map(({ unitAction, ...rest }) => rest);
    setDirectApproveSaving(true);
    try {
      const result = await saveVendorReceiptAndSyncInventory({
        db,
        requirementId: entry.id,
        receivedItems,
        receivedAmount: finalAmount,
        receivedNote: String(note || "").trim(),
        receivedAt: Date.now(),
        receivedBy: actor,
        receivedDate: todayKey(),
        status: "approved",
        extraUpdate: {
          items: cleanStoredItems,
          amount: finalAmount,
          note: String(note || "").trim(),
          approvedAt: serverTimestamp(),
          approvedBy: actor,
        },
      });
      setDirectApproveEditor(null);
      if (result === "already-synced") {
        showNotice("This request was already approved and synced to inventory.");
        return;
      }
      showNotice(`Approved, synced to inventory & added to ledger (${money(finalAmount)}).`);
      try {
        void sendPushNotification({
          targetRole: "vendor",
          targetId: entry.vendorId,
          title: "Direct Stock Request Approved",
          body: `Your direct stock request (${receivedItems.length} item${receivedItems.length === 1 ? "" : "s"}) was approved and added to inventory.`,
          url: "/vendor",
        });
      } catch (pushError) {
        console.warn("Could not trigger vendor direct stock approval push:", pushError);
      }
    } catch (error) {
      showNotice(`Could not approve stock request: ${error.message}`, "error");
    } finally {
      setDirectApproveSaving(false);
    }
  };

  const rejectDirectVendorRequest = async (entry) => {
    if (!canManageVendorAccess || !entry?.id || decidingDirectReqId) return;
    const reason = window.prompt("Optional rejection reason:", "");
    if (reason === null) return;
    const trimmedReason = String(reason || "").trim();
    if (trimmedReason.length > 500) {
      showNotice("Rejection reason must be 500 characters or fewer.", "error");
      return;
    }
    setDecidingDirectReqId(entry.id);
    try {
      await updateDoc(doc(db, "vendorRequirements", entry.id), {
        status: "rejected",
        rejectedAt: Date.now(),
        rejectedBy: auth.currentUser?.uid || "",
        rejectionReason: trimmedReason,
      });
      showNotice("Direct stock request rejected. Stock and ledger were not changed.");
      try {
        void sendPushNotification({
          targetRole: "vendor",
          targetId: entry.vendorId,
          title: "Direct Stock Request Rejected",
          body: trimmedReason
            ? `Your direct stock request was rejected: ${trimmedReason}`
            : "Your direct stock request was rejected by Admin.",
          url: "/vendor",
        });
      } catch (pushError) {
        console.warn("Could not trigger vendor direct stock rejection push:", pushError);
      }
    } catch (error) {
      showNotice(`Could not reject direct stock request: ${error.message}`, "error");
    } finally {
      setDecidingDirectReqId("");
    }
  };

  const decidePaymentRequest = async (request, approve) => {
    if (!request?.id || decidingPaymentReqId) return;
    if (!approve) {
      const reason = window.prompt("Optional rejection reason:", "");
      if (reason === null) return;
      if (reason.trim().length > 500) {
        showNotice("Rejection reason must be 500 characters or fewer.", "error");
        return;
      }
      setDecidingPaymentReqId(request.id);
      try {
        await updateDoc(doc(db, "vendorPaymentRequests", request.id), {
          status: "Rejected", rejectionReason: reason.trim(), decidedAt: Date.now(),
          decidedBy: auth.currentUser?.uid || "",
        });
        showNotice("Payment request rejected.");
        try {
          void sendPushNotification({
            targetRole: "vendor",
            targetId: request.vendorId,
            title: "Payment Request Rejected",
            body: reason.trim()
              ? `Request for ${money(request.amount)} was rejected: ${reason.trim()}`
              : `Request for ${money(request.amount)} was rejected.`,
            url: "/vendor",
          });
        } catch (pushError) {
          console.warn("Could not trigger vendor rejection push:", pushError);
        }
      } catch (error) { showNotice(`Could not reject request: ${error.message}`, "error"); }
      finally { setDecidingPaymentReqId(""); }
      return;
    }
    const input = requestAmounts[request.id] ?? String(request.amount || "");
    const approvedAmount = Number(input);
    if (!Number.isFinite(approvedAmount) || approvedAmount <= 0 || approvedAmount > Number(request.amount)) {
      showNotice("Approved payment must be greater than zero and no more than the requested amount.", "error");
      return;
    }
    // Validate mode & Reference/UTR immediately before starting the Firestore transaction
    // so invalid inputs fail instantaneously without a network round-trip.
    const details = requestPaymentDetails[request.id] || {};
    const mode = details.mode || request.mode || "cash";
    const internalClearing = Boolean(details.internalClearing);
    const reference = String(details.reference || "").trim();
    if (!["cash", "upi", "bank"].includes(mode)
      || reference.length > 200
      || (!isUtrExempt(mode, internalClearing) && !reference)) {
      showNotice("Choose a payment mode and enter a Reference / UTR for UPI or bank transfers, or tick Quick internal clearing.", "error");
      return;
    }
    const paymentRef = doc(collection(db, "vendorPayments"));
    const invoiceNumber = generatePaymentInvoiceNumber(paymentRef.id, todayKey());
    setDecidingPaymentReqId(request.id);
    try {
      const approvedMeta = await runTransaction(db, async (transaction) => {
        const requestRef = doc(db, "vendorPaymentRequests", request.id);
        const freshRequest = await transaction.get(requestRef);
        if (!freshRequest.exists() || !["Pending", "Requested"].includes(freshRequest.data().status)) {
          throw new Error("This payment request has already been processed.");
        }
        transaction.update(requestRef, {
          status: "Approved",
          approvedAmount,
          approvedMode: mode,
          reference,
          internalClearing,
          invoiceNumber,
          confirmationRequired: true,
          decidedAt: Date.now(),
          decidedBy: auth.currentUser?.uid || "", paymentId: paymentRef.id,
        });
        transaction.set(paymentRef, {
          vendorId: request.vendorId,
          amount: approvedAmount,
          mode,
          reference,
          internalClearing,
          invoiceNumber,
          status: "Awaiting Vendor Confirmation",
          note: request.note || (internalClearing ? "Internal clearing / adjustment" : "Approved vendor advance"), date: todayKey(),
          paymentRequestId: request.id, by: waiterName || "Staff", createdAt: Date.now(),
        });
        return { mode, reference, internalClearing };
      });
      setRequestPaymentDetails((current) => {
        const next = { ...current };
        delete next[request.id];
        return next;
      });
      setPaymentInvoiceModal({
        invoiceNumber,
        vendorName: selectedVendor(request.vendorId),
        phone: vendors.find((v) => v.id === request.vendorId)?.phone || "",
        date: todayKey(),
        amount: approvedAmount,
        mode: approvedMeta?.mode || request.mode || "cash",
        reference: approvedMeta?.reference || "",
        note: request.note || (approvedMeta?.internalClearing ? "Internal clearing / adjustment" : "Approved vendor advance"),
        status: "Paid (Awaiting vendor confirmation)",
        internalClearing: Boolean(approvedMeta?.internalClearing),
      });
      showNotice(`Payment approved for ${money(approvedAmount)}. Invoice ${invoiceNumber} generated.`);
      try {
        void sendPushNotification({
          targetRole: "vendor",
          targetId: request.vendorId,
          title: "Payment Request Approved",
          body: `Approved ${money(approvedAmount)}. Please confirm receipt in Vendor Portal.`,
          url: "/vendor",
        });
      } catch (pushError) {
        console.warn("Could not trigger vendor approval push:", pushError);
      }
    } catch (error) { showNotice(`Could not approve payment: ${error.message}`, "error"); }
    finally { setDecidingPaymentReqId(""); }
  };

  const recordPayment = async (event) => {
    event.preventDefault();
    const amount = Number(paymentForm.amount);
    if (!paymentForm.vendorId || !Number.isFinite(amount) || amount <= 0 || amount > 100000000
      || !["cash", "upi", "bank"].includes(paymentForm.mode)
      || !/^\d{4}-\d{2}-\d{2}$/.test(paymentForm.date)) {
      showNotice("Choose a vendor and enter a payment greater than zero.", "error");
      return;
    }
    const reference = String(paymentForm.reference || "").trim();
    const internalClearing = Boolean(paymentForm.internalClearing);
    setSaving(true);
    try {
      const paymentRef = doc(collection(db, "vendorPayments"));
      const createdAt = nowMillis();
      const invoiceNumber = generatePaymentInvoiceNumber(paymentRef.id, paymentForm.date);
      const { internalClearing: _ignore, ...cleanForm } = paymentForm;
      const payment = {
        ...cleanForm, amount,
        note: paymentForm.note.trim() || (internalClearing ? "Internal clearing / adjustment" : ""),
        reference,
        internalClearing,
        invoiceNumber,
        by: waiterName || "Staff", createdAt,
      };
      const batch = writeBatch(db);
      batch.set(paymentRef, payment);
      batch.set(doc(db, "expenses", vendorPaymentExpenseId(paymentRef.id)), vendorPaymentExpenseData({
        ...payment,
        id: paymentRef.id,
      }, vendorNameForId(payment.vendorId)));
      await batch.commit();
      setPaymentInvoiceModal({
        invoiceNumber,
        vendorName: selectedVendor(payment.vendorId),
        phone: vendors.find((v) => v.id === payment.vendorId)?.phone || "",
        date: payment.date,
        amount: payment.amount,
        mode: payment.mode,
        reference: payment.reference,
        note: payment.note,
        status: "Paid",
        internalClearing,
      });
      setPaymentForm({ vendorId: "", amount: "", mode: "cash", date: todayKey(), note: "", reference: "", internalClearing: false });
      showNotice(`Vendor payment recorded (Paid · ${invoiceNumber}); balance recalculated.`);
    } catch (error) { showNotice(`Could not record payment: ${error.message}`, "error"); }
    finally { setSaving(false); }
  };

  const payFullDueForVendor = async (vendor, { internalClearing = true, mode = "cash", note = "Full due settlement (internal clearing)" } = {}) => {
    const fullDue = displayedDue(vendor?.due);
    if (!vendor?.id || fullDue <= 0) {
      showNotice("No outstanding due balance to settle for this vendor.", "error");
      return;
    }
    if (!window.confirm(`Settle full due of ${money(fullDue)} for ${formatVendorName(vendor.name)} as Paid?`)) return;
    setSaving(true);
    try {
      const paymentRef = doc(collection(db, "vendorPayments"));
      const date = todayKey();
      const createdAt = nowMillis();
      const invoiceNumber = generatePaymentInvoiceNumber(paymentRef.id, date);
      const payment = {
        vendorId: vendor.id,
        amount: Number(fullDue.toFixed(2)),
        mode,
        date,
        note,
        reference: "",
        internalClearing,
        settlementType: "full_due",
        invoiceNumber,
        by: waiterName || "Staff",
        createdAt,
      };
      const batch = writeBatch(db);
      batch.set(paymentRef, payment);
      batch.set(doc(db, "expenses", vendorPaymentExpenseId(paymentRef.id)), vendorPaymentExpenseData({
        ...payment,
        id: paymentRef.id,
      }, vendorNameForId(vendor.id)));
      await batch.commit();
      setPaymentInvoiceModal({
        invoiceNumber,
        vendorName: formatVendorName(vendor.name),
        phone: vendor.phone || "",
        date,
        amount: payment.amount,
        mode: payment.mode,
        reference: "",
        note,
        status: "Paid",
        internalClearing,
      });
      showNotice(`Full due of ${money(payment.amount)} settled as Paid. Invoice ${invoiceNumber} created.`);
    } catch (error) {
      showNotice(`Could not settle full due: ${error.message}`, "error");
    } finally {
      setSaving(false);
    }
  };

  const savePaymentEdit = async (event) => {
    event.preventDefault();
    const amount = Number(paymentEditor?.amount);
    if (!paymentEditor || !Number.isFinite(amount) || amount <= 0 || amount > 100000000
      || !["cash", "upi", "bank"].includes(paymentEditor.mode)
      || !/^\d{4}-\d{2}-\d{2}$/.test(paymentEditor.date)
      || String(paymentEditor.note || "").length > 500
      || String(paymentEditor.reference || "").length > 200) {
      showNotice("Payment amount must be positive and payment mode must be valid.", "error");
      return;
    }
    if (!window.confirm("Save these changes? Vendor due and Reports will update immediately.")) return;
    try {
      const { id, ...changes } = paymentEditor;
      const paymentRef = doc(db, "vendorPayments", id);
      const requestRef = paymentEditor.paymentRequestId
        ? doc(db, "vendorPaymentRequests", paymentEditor.paymentRequestId)
        : null;
      const expenseRef = doc(db, "expenses", vendorPaymentExpenseId(id));
      const updatedPayment = {
        ...changes,
        amount,
        reference: String(changes.reference || "").trim(),
        updatedAt: nowMillis(),
        updatedBy: auth.currentUser?.uid || "",
      };
      await runTransaction(db, async (transaction) => {
        const [requestSnapshot, expenseSnapshot] = await Promise.all([
          requestRef ? transaction.get(requestRef) : Promise.resolve(null),
          transaction.get(expenseRef),
        ]);
        if (expenseSnapshot.exists() && expenseSnapshot.data().sourceId !== id) {
          throw new Error(`Vendor payment expense ID collision for ${id}.`);
        }
        transaction.update(paymentRef, updatedPayment);
        if (requestSnapshot?.exists() && requestSnapshot.data().paymentId === id) {
          transaction.update(requestRef, {
            approvedAmount: amount,
            approvedMode: changes.mode,
            reference: String(changes.reference || "").trim(),
          });
        }
        if (confirmedPaymentIds.has(id)) {
          transaction.set(expenseRef, vendorPaymentExpenseData({
            ...updatedPayment,
            id,
            vendorId: paymentEditor.vendorId,
            createdAt: paymentEditor.createdAt,
          }, vendorNameForId(paymentEditor.vendorId)));
        } else if (expenseSnapshot.exists()) {
          transaction.delete(expenseRef);
        }
      });
      setPaymentEditor(null);
      showNotice("Payment updated; the vendor balance has been recalculated.");
    } catch (error) { showNotice(`Could not update payment: ${error.message}`, "error"); }
  };

  const removePayment = async (payment) => {
    if (!window.confirm(`Delete this ${money(payment.amount)} payment? The vendor due and Reports balance will increase.`)) return;
    try {
      const paymentRef = doc(db, "vendorPayments", payment.id);
      const requestRef = payment.paymentRequestId
        ? doc(db, "vendorPaymentRequests", payment.paymentRequestId)
        : null;
      const expenseRef = doc(db, "expenses", vendorPaymentExpenseId(payment.id));
      await runTransaction(db, async (transaction) => {
        const [requestSnapshot, expenseSnapshot] = await Promise.all([
          requestRef ? transaction.get(requestRef) : Promise.resolve(null),
          transaction.get(expenseRef),
        ]);
        if (requestSnapshot?.exists() && requestSnapshot.data().paymentId === payment.id) {
          transaction.update(requestRef, {
            status: "Requested",
            approvedAmount: deleteField(),
            approvedMode: deleteField(),
            reference: deleteField(),
            confirmationRequired: deleteField(),
            decidedAt: deleteField(),
            decidedBy: deleteField(),
            paymentId: deleteField(),
          });
        }
        transaction.delete(paymentRef);
        if (expenseSnapshot.exists() && expenseSnapshot.data().sourceId === payment.id) {
          transaction.delete(expenseRef);
        }
      });
      showNotice("Payment deleted; the vendor balance has been recalculated.");
    } catch (error) { showNotice(`Could not delete payment: ${error.message}`, "error"); }
  };

  const field = "vendor-field";
  const button = "vendor-button";
  const vendorNameForId = (id) => vendors.find((vendor) => vendor.id === id)?.name || "Vendor";
  const selectedVendor = (id) => formatVendorName(vendorNameForId(id));
  const ledgerStatusMatches = (entry) => statusFilter === "all"
    || ((statusFilter === "Paid" || statusFilter === "Confirmed") && entry.kind === "payment" && (entry.paymentStatus === "Confirmed" || entry.paymentStatus === "Paid"))
    || (["Awaiting confirmation", "Disputed"].includes(statusFilter)
      && entry.kind === "payment" && entry.paymentStatus === statusFilter)
    || (["Received", "Partial", "Approved"].includes(statusFilter)
      && entry.kind === "purchase" && entry.status === statusFilter);
  const renderLedgerEntries = (entries, baseOpeningDue = 0) => {
    const visibleEntries = entries.filter(ledgerStatusMatches);
    if (!visibleEntries.length) {
      return <div style={{ color: "#8592a7", padding: "14px 0", fontSize: 12 }}>No transactions match the filters.</div>;
    }
    const sliceOpening = openingBalanceForLedgerSlice(entries, baseOpeningDue);
    return (
      <>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 0", borderTop: "1px solid #293448", color: "#9ba8ba", fontSize: 11 }}>
          <span>Opening Balance (Before period)</span>
          <strong style={{ fontFamily: "monospace", color: sliceOpening < 0 ? "#80d6ad" : "#f5f7fb" }}>
            {remainingBalanceLabel(sliceOpening)}
          </strong>
        </div>
        {visibleEntries.map((entry) => {
          const isUnconfirmedPayment = entry.kind === "payment" && Number(entry.delta) === 0;
          const amountColor = isUnconfirmedPayment ? "#9ba8ba" : entry.delta < 0 ? "#80d6ad" : "#ffd09b";
          const hasDetails = (Array.isArray(entry.items) && entry.items.length > 0) || entry.photo?.dataUrl;
          return (
            <div key={`${entry.kind}-${entry.id}`} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, padding: "11px 0", borderTop: "1px solid #293448" }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 750, fontSize: 12 }}>
                  {entry.description} <Status value={entry.kind === "payment" ? entry.paymentStatus : getVendorRequirementStatus(entry)} />
                  {entry.rateByVendor && <span className="vendor-status">Rate by Vendor</span>}
                </div>
                <div style={{ color: "#8592a7", fontSize: 10, marginTop: 4 }}>
                  {entry.date} · {entry.kind === "payment" ? String(entry.mode || "payment").toUpperCase() : "Stock"}
                  {entry.note ? ` · ${entry.note}` : ""}{entry.reference ? ` · Ref ${entry.reference}` : ""}
                  {isUnconfirmedPayment ? " · Not deducted from balance yet" : ""}
                </div>
                {hasDetails && (
                  <details style={{ marginTop: 6, fontSize: 11, color: "#c4ccda" }}>
                    <summary style={{ cursor: "pointer", color: "#9ba8ba", fontSize: 10 }}>View items & bill details</summary>
                    {Array.isArray(entry.items) && entry.items.length > 0 && (
                      <div style={{ marginTop: 4, display: "grid", gap: 3 }}>
                        {entry.items.map((item, idx) => (
                          <div key={`${entry.id}-item-${idx}`} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                            <span>{item.name} ({item.receivedQuantity ?? item.quantity ?? "-"} {item.unit || ""})</span>
                            <span style={{ fontFamily: "monospace" }}>
                              {item.unitPrice != null ? `@ ${money(item.unitPrice)}/${item.rateUnit || item.unit || "unit"} · ` : ""}
                              {item.total != null ? money(item.total) : "—"}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {entry.photo?.dataUrl && (
                      <img src={entry.photo.dataUrl} alt="Vendor bill" style={{ marginTop: 6, maxWidth: 200, borderRadius: 8, border: "1px solid #293448" }} />
                    )}
                  </details>
                )}
              </div>
              <div style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                <div style={{ color: amountColor, fontFamily: "monospace", fontWeight: 850 }}>
                  {formatLedgerDelta(entry)}
                </div>
                {isUnconfirmedPayment && <div style={{ color: "#9ba8ba", fontSize: 9 }}>({entry.paymentStatus})</div>}
                <div style={{ color: entry.balance < 0 ? "#80d6ad" : "#9ba8ba", fontSize: 10, fontWeight: 650 }}>
                  {remainingBalanceLabel(entry.balance)}
                </div>
              </div>
            </div>
          );
        })}
      </>
    );
  };
  const ledgerMonthLabel = (month) => new Date(
    Number(month.slice(0, 4)),
    Number(month.slice(5, 7)) - 1,
    1,
  ).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const openVendorDrawer = (id, tab = "Ledger") => {
    setDrawerVendorId(id);
    setDrawerTab(tab);
    setLedgerVendorId(id);
  };
  const shareVendorStatement = (vendor, entries) => {
    const sliceOpening = openingBalanceForLedgerSlice(entries, vendor.openingDue);
    const message = [
      `Vendor statement · ${formatVendorName(vendor.name)}`,
      `Opening balance: ${remainingBalanceLabel(sliceOpening)}`,
      ...entries.map((entry) => {
        const bal = entry.balance < 0 ? `Advance ${money(advanceDue(entry.balance))}` : money(entry.balance);
        const statusNote = entry.kind === "payment" && Number(entry.delta) === 0 ? ` [${entry.paymentStatus} - not deducted]` : "";
        return `${entry.date} · ${entry.description}${statusNote} · ${formatLedgerDelta(entry)} · Bal: ${bal}`;
      }),
      `Remaining due: ${money(displayedDue(vendor.due))}`,
      ...(advanceDue(vendor.due) > 0 ? [`Advance: ${money(advanceDue(vendor.due))}`] : []),
    ].join("\n");
    const url = whatsappUrl(vendor.phone, message);
    if (!url) {
      showNotice("Add a valid vendor phone number before sharing the statement.", "error");
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };
  const unmatchedStockRows = stockPasteRows.filter((row) => !row.vendorId);
  const matchedStockVendorIds = [...new Set(stockPasteRows.filter((row) => row.vendorId).map((row) => row.vendorId))];
  const navigateVendorSection = (section) => {
    if (["overview", "today", "payments", "ledger"].includes(section)) setVendorSubtab(section);
    setSectionTab(section);
  };
  const openStockWhatsApp = (id, date, items) => {
    const vendor = vendors.find((entry) => entry.id === id);
    if (!vendor) return;
    const message = [
      `Date: ${date}`,
      `Vendor: ${formatVendorName(vendor.name)}`,
      `Category: ${vendorCategory(vendor)}`,
      "Items:",
      ...items.map((item, index) => `${index + 1}. ${item.name ?? item.item} - ${item.quantity ?? item.qty} ${item.unit || ""}`.trim()),
    ].join("\n");
    const digits = String(vendor.phone || "").replace(/\D/g, "");
    const phone = digits.length === 10 ? `91${digits}` : digits;
    const queryText = encodeURIComponent(message);
    const url = phone
      ? `https://wa.me/${phone}?text=${queryText}`
      : `https://wa.me/?text=${queryText}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };
  const openPastedStockWhatsApp = (id) => openStockWhatsApp(
    id,
    todayKey(),
    stockPasteRows.filter((row) => row.vendorId === id),
  );
  const renderStockPasteRow = (row) => {
    const candidateVendors = (row.candidates || [])
      .map((id) => activeVendors.find((vendor) => String(vendor.id) === String(id)))
      .filter(Boolean);
    const otherVendors = activeVendors.filter((vendor) => !candidateVendors
      .some((candidate) => String(candidate.id) === String(vendor.id)));
    const firstOptions = candidateVendors.length ? candidateVendors : activeVendors;
    return (
    <div className="vendor-stock-paste-row" key={row.rowId} style={{
      display: "grid",
      gridTemplateColumns: "minmax(140px, 1.5fr) minmax(75px, .6fr) minmax(80px, .7fr) minmax(135px, 1.2fr) auto",
      gap: 6,
      alignItems: "center",
      minWidth: isMobile ? 560 : 0,
    }}>
      <input className={field} aria-label="Stock item" value={row.item} disabled={stockPasteBusy}
        onChange={(event) => updateStockPasteRow(row.rowId, { item: event.target.value })} />
      <input className={field} aria-label="Stock quantity" type="number" min="0.01" step="0.01" value={row.qty} disabled={stockPasteBusy}
        onChange={(event) => updateStockPasteRow(row.rowId, { qty: event.target.value })} />
      <input className={field} aria-label="Stock unit" list="vendor-standard-units" value={row.unit} disabled={stockPasteBusy}
        onChange={(event) => updateStockPasteRow(row.rowId, { unit: event.target.value })} />
      <select className={field} aria-label="Stock vendor" value={row.vendorId || ""}
        style={{ pointerEvents: "auto", position: "relative", zIndex: 2 }}
        onChange={(event) => {
          rememberVendor(row.item, event.target.value);
          setStockPasteRows((prev) => prev.map((r) => r.rowId === row.rowId
            ? { ...r, vendorId: event.target.value }
            : r));
        }}>
        <option value="">Choose vendor</option>
        {firstOptions.map((vendor) => <option key={vendor.id} value={String(vendor.id)}>{vendorOptionLabel(vendor)}</option>)}
        {!!candidateVendors.length && !!otherVendors.length && <optgroup label="Other vendors">
          {otherVendors.map((vendor) => <option key={vendor.id} value={String(vendor.id)}>{vendorOptionLabel(vendor)}</option>)}
        </optgroup>}
      </select>
      <button type="button" className={`${button} danger`} aria-label={`Delete ${row.item}`}
        disabled={stockPasteBusy} onClick={() => setStockPasteRows((rows) => rows.filter((entry) => entry.rowId !== row.rowId))}>×</button>
    </div>
    );
  };

  return (
    <div className="attendance-vendor">
      <datalist id="vendor-standard-units">
        {STANDARD_VENDOR_UNITS.map((u) => <option key={u} value={u} />)}
      </datalist>
      <header className="vendor-management-header">
        <div className="vendor-management-heading">
          <div>
            <div className="vendor-eyebrow">SUPPLIER OPERATIONS</div>
            <h1>Vendor Management</h1>
          </div>
          <div className="vendor-header-actions">
            {canManageVendorAccess && <RecipeInventoryTools
              canManage={canManageVendorAccess}
              className={`${button} vendor-header-icon`}
              buttonLabel="📦"
              ariaLabel="Recipes and inventory"
            />}
            {canManageVendorAccess && <button type="button" className={`${button} vendor-header-icon`} aria-label={`Vendor messages and notifications, ${unreadAdminMessageCount} unread`}
              onClick={() => navigateVendorSection("messages")} style={{ position: "relative" }}>
              🔔{unreadAdminMessageCount > 0 && <span className="vendor-message-unread-badge">{unreadAdminMessageCount}</span>}
            </button>}
            <button type="button" className={`${button} vendor-header-icon`} aria-label="Toggle vendor settings"
              aria-expanded={settingsOpen || sectionTab === "settings"}
              onClick={() => setSettingsOpen((open) => !open)}>⚙️</button>
          </div>
        </div>
        <div className="vendor-management-tools">
          <label className="vendor-management-search">
            <span aria-hidden="true">⌕</span>
            <input type="search" value={managementSearch} onChange={(event) => setManagementSearch(event.target.value)}
              placeholder="Search vendor or bill..." aria-label="Search vendor or bill" />
          </label>
          <button type="button" className={`${button} primary vendor-record-payment-cta`}
            onClick={() => navigateVendorSection("payments")}>+ Record Payment</button>
        </div>
        <div className="vendor-header-subtitle">
          <span>Supplier balances and operations</span>
          <button type="button" className="vendor-info-toggle" aria-label="Show live due calculation and sign-in information"
            aria-expanded={dueFormulaOpen} onClick={() => setDueFormulaOpen((open) => !open)}>i</button>
        </div>
        {dueFormulaOpen && <p className="vendor-formula-note">
          Live due = opening balance + legacy credit bills + approved stock − recorded payments. Vendor sign-in uses Firebase SMS verification.
        </p>}
      </header>
      {(settingsOpen || sectionTab === "settings") && <section className="vendor-card vendor-settings-card" aria-label="Vendor management settings">
        <h2 className="vendor-section-heading">WhatsApp notification settings</h2>
        <form onSubmit={saveAdminWhatsApp} className="vendor-settings-form">
          <label className="vendor-labeled-field">
            <span>Restaurant WhatsApp for Payment Requests</span>
            <input className={field} inputMode="tel" value={adminWhatsAppNumber} onChange={(event) => setAdminWhatsAppNumber(event.target.value)} placeholder="10-digit number" />
          </label>
          <button type="submit" className={`${button} primary`} disabled={savingWhatsApp}>{savingWhatsApp ? "Saving…" : "Save WhatsApp number"}</button>
        </form>
      </section>}
      {notice && <div role={notice.type === "error" ? "alert" : "status"} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 14, padding: 12, borderRadius: 12, color: notice.type === "error" ? "#ffb4a9" : "#80d6ad", background: notice.type === "error" ? "#451A1A" : "#122c25", border: "1px solid #30394c" }}>
        <span>{notice.message}</span>
        <button type="button" aria-label="Dismiss message" onClick={() => setNotice(null)} style={{ border: 0, background: "transparent", color: "inherit", cursor: "pointer", fontWeight: 900 }}>×</button>
      </div>}
      {pendingShare && <div className="vendor-card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        <span>Requirement ready for {pendingShare.vendorName}.</span>
        <a className={`${button} primary`} style={{ display: "inline-flex", alignItems: "center", textDecoration: "none" }} href={pendingShare.url} target="_blank" rel="noreferrer">Send on WhatsApp</a>
        <button type="button" className={button} onClick={() => setPendingShare(null)}>Dismiss</button>
      </div>}
      {loadError && <div role="alert" className="vendor-card" style={{ color: "#ffb4a9", marginBottom: 14 }}>Could not load vendor ledger: {loadError}</div>}
      {vendorAlerts.length > 0 && (
        <section className="vendor-card" style={{ marginBottom: 12, padding: 10, borderColor: vendorAlerts.some((a) => a.level === "critical") ? "#ef4444" : "#d97706", background: "#1b1416" }}>
          <button
            type="button"
            aria-expanded={alertsExpanded}
            onClick={() => setAlertsExpanded((open) => !open)}
            style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", border: 0, background: "transparent", color: "#fde68a", fontWeight: 800, fontSize: 12, cursor: "pointer", padding: 0 }}
          >
            <span>⚠ {vendorAlerts.length} Vendor Due / Credit Alert{vendorAlerts.length === 1 ? "" : "s"}</span>
            <span style={{ fontSize: 11, color: "#fca5a5" }}>{alertsExpanded ? "Hide" : "Show"}</span>
          </button>
          {alertsExpanded && (
            <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
              {vendorAlerts.map((alert) => (
                <div key={alert.key} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "7px 10px", borderRadius: 8, background: alert.level === "critical" ? "#450a0a" : "#422006", fontSize: 11, color: "#f8fafc" }}>
                  <span><strong>{alert.title}</strong> · {alert.body}</span>
                  <button type="button" className={button} style={{ padding: "3px 8px", fontSize: 10 }} onClick={() => openVendorDrawer(alert.vendorId, "Ledger")}>Open</button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      {loading && <div role="status" style={{ color: "#9ba8ba", padding: 18 }}>Loading vendor ledger…</div>}
      <nav className="adm-tabs vendor-section-tabs" aria-label="Vendor management sections">
        {[
          ["overview", "Overview"],
          ["payments", "Pay & Requests"],
          ["ledger", "Ledgers & History"],
          ["requirements", "Stock & Categories"],
          ["settings", "Settings"],
        ].map(([id, label]) => {
          const badge = id === "payments"
            ? pendingPaymentRequestCount
            : id === "requirements"
              ? pendingVendorApprovalCount
              : 0;
          return (
            <button key={id} type="button" className={`adm-tab vendor-section-tab${sectionTab === id ? " is-active primary" : ""}`}
              aria-current={sectionTab === id ? "page" : undefined}
              onClick={() => navigateVendorSection(id)}>
              <span>{label}</span>
              {badge > 0 && <span className="adm-tab-badge">{badge}</span>}
            </button>
          );
        })}
        {canManageVendorAccess && <button type="button" className={`adm-tab vendor-section-tab${sectionTab === "messages" ? " is-active primary" : ""}`}
          aria-current={sectionTab === "messages" ? "page" : undefined}
          onClick={() => navigateVendorSection("messages")}>
          <span>Messages &amp; Notifications</span>
          {unreadAdminMessageCount > 0 && <span className="adm-tab-badge vendor-message-nav-badge">{unreadAdminMessageCount}</span>}
        </button>}
        <button type="button" className={`adm-tab vendor-section-tab${sectionTab === "rates" ? " is-active primary" : ""}`}
          aria-current={sectionTab === "rates" ? "page" : undefined}
          onClick={() => navigateVendorSection("rates")}>Saved Rates</button>
      </nav>

      <nav className="vendor-mobile-bottom-nav" aria-label={`Quick vendor views · last selected ${vendorSubtab}`}>
        {[["overview", "Overview"], ["payments", "Pay"], ["ledger", "Ledger"], ["requirements", "Stock"], ["rates", "Rates"], ["settings", "Settings"]].map(([id, label]) => (
          <button key={id} type="button" className={sectionTab === id ? "is-active" : ""}
            aria-current={sectionTab === id ? "page" : undefined}
            onClick={() => navigateVendorSection(id)}>{label}</button>
        ))}
      </nav>

      {sectionTab === "rates" && <VendorRateMaster
        rates={vendorRates}
        vendors={vendors}
        requirements={requirements}
        canManage={canManageVendorRates}
        loading={loading}
        migrationBusy={rateMigrationBusy}
        setMigrationBusy={setRateMigrationBusy}
        showNotice={showNotice}
      />}

      {sectionTab === "overview" && (
        <section className="vendor-card" style={{ marginBottom: 12, padding: 12 }}>
          <button
            type="button"
            aria-expanded={vendorOpsExpanded}
            onClick={() => setVendorOpsExpanded((open) => !open)}
            style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, background: "transparent", border: 0, color: "#F8FAFC", font: "inherit", fontWeight: 800, fontSize: 14, cursor: "pointer", padding: 0, textAlign: "left" }}
          >
            <span>{vendorOpsExpanded ? "▼" : "▸"} Vendor Operations Summary</span>
            <span style={{ color: "#FDBA74", fontSize: 12 }}>
              Due: {loading ? "—" : money(totalLiveDue)} · Pending: {loading ? "—" : pendingPaymentRequestCount}
            </span>
          </button>
          {vendorOpsExpanded && (
            <div style={{ marginTop: 12, display: "grid", gap: 12 }}>
              <section className="vendor-summary-strip" aria-label="Vendor operations summary">
        <article className="vendor-summary-card vendor-summary-card-primary">
          <span>Total Vendor Due</span>
          <strong>{loading ? "—" : money(totalLiveDue)}</strong>
        </article>
        <article className="vendor-summary-card">
          <span>Paid Today</span>
          <strong>{loading ? "—" : money(paidTodayMetric)}</strong>
        </article>
        <article className="vendor-summary-card">
          <span>Pending Requests</span>
          <strong>{loading ? "—" : pendingPaymentRequestCount}</strong>
        </article>
      </section>

      <section className="vendor-overview-dashboard" aria-label="Daily vendor overview">
        <section className="vendor-card vendor-analytics-card">
          <div className="vendor-overview-card-heading">
            <div>
              <span className="vendor-eyebrow">PAYOUTS &amp; SUPPLIES</span>
              <h2 className="vendor-section-heading">Vendor activity</h2>
            </div>
            <div className="vendor-analytics-ranges" role="group" aria-label="Analytics period">
              {[["today", "Today"], ["7d", "7D"], ["30d", "30D"]].map(([value, label]) => (
                <button key={value} type="button" className={analyticsRange === value ? "is-active" : ""}
                  aria-pressed={analyticsRange === value} onClick={() => setAnalyticsRange(value)}>{label}</button>
              ))}
            </div>
          </div>
          <div className="vendor-analytics-legend">
            <span><i className="is-payment" />Vendor payouts</span>
            <span><i className="is-supply" />Billed supplies</span>
          </div>
          <div className="vendor-analytics-chart" role="img" aria-label={`${analyticsRange} vendor payouts and billed supplies`}>
            {analyticsTrend.map((day) => (
              <div className="vendor-analytics-day" key={day.key} title={`${day.key} · Payouts ${money(day.payments)} · Supplies ${money(day.supplies)}`}>
                <div className="vendor-analytics-bars">
                  <span className="is-payment" style={{ height: `${Math.max(3, (day.payments / analyticsMaxValue) * 100)}%` }} />
                  <span className="is-supply" style={{ height: `${Math.max(3, (day.supplies / analyticsMaxValue) * 100)}%` }} />
                </div>
                <small>{day.label}</small>
              </div>
            ))}
          </div>
        </section>
        <section className="vendor-card vendor-approval-preview">
          <div className="vendor-overview-card-heading">
            <div>
              <span className="vendor-eyebrow">NEEDS ATTENTION</span>
              <h2 className="vendor-section-heading">Pending stock approvals</h2>
            </div>
            <strong className="vendor-approval-count">{pendingStockApprovalCount}</strong>
          </div>
          {pendingApprovalPreview.map((entry) => (
            <button type="button" className="vendor-approval-preview-row" key={entry.id}
              onClick={() => navigateVendorSection("requirements")}>
              <span><strong>{selectedVendor(entry.vendorId)}</strong><small>{(entry.items || []).map((item) => item.name).join(", ") || "Stock request"}</small></span>
              <span>{entry.date || stampDate(entry.createdAt)} <b>›</b></span>
            </button>
          ))}
          {!pendingApprovalPreview.length && <p className="vendor-approval-empty">No stock approvals are waiting.</p>}
          {pendingStockApprovalCount > pendingApprovalPreview.length && (
            <button type="button" className="vendor-approval-view-all" onClick={() => navigateVendorSection("requirements")}>
              View all {pendingStockApprovalCount} requests
            </button>
          )}
        </section>
      </section>
            </div>
          )}
        </section>
      )}

      {sectionTab === "messages" && canManageVendorAccess && <section className="vendor-card vendor-message-admin" aria-label="Vendor messages and notifications">
        <h2 style={{ fontSize: 17, marginBottom: 6 }}>Vendor Messages / Notifications</h2>
        <p style={{ color: "#9ba8ba", fontSize: 12, marginBottom: 14 }}>Reply to vendor queries, send one-to-one alerts, or broadcast an announcement to all active vendors.</p>
        <div className="vendor-message-thread-heading">
          <label>
            Vendor conversation
            <select className={field} value={activeMessageVendorId} onChange={(event) => setMessageVendorId(event.target.value)} disabled={!activeVendors.length}>
              {activeVendors.map((vendor) => {
                const unread = messages.filter((message) => message.vendorId === vendor.id
                  && message.senderRole === "vendor" && message.readByAdmin !== true).length;
                return <option key={vendor.id} value={vendor.id}>{vendorOptionLabel(vendor)}{unread ? ` · ${unread} unread` : ""}</option>;
              })}
            </select>
          </label>
          <div className="vendor-message-thread" role="log" aria-live="polite">
            {messageThread.map((message) => (
              <article key={message.id} className={`vendor-message-bubble ${message.senderRole === "admin" ? "is-admin" : "is-vendor"}`}>
                <div className="vendor-message-meta">
                  <strong>{message.senderRole === "admin" ? "You" : formatVendorName(message.senderName || "Vendor")}</strong>
                  <span>{message.type === "notification" ? (message.broadcast ? "Broadcast" : "Notification") : "Message"}</span>
                  <button type="button" className="vendor-message-read-button"
                    aria-label={`Read message from ${formatVendorName(message.senderName || "vendor")} aloud`}
                    onClick={() => speakMessage(`${formatVendorName(message.senderName || "Vendor")}. ${message.body}`)}>🔊</button>
                </div>
                <p>{message.body}</p>
                {message.media?.kind === "image" && <img className="vendor-message-photo" src={message.media.dataUrl} alt="Vendor bill or slip" />}
                {message.media?.kind === "audio" && <audio className="vendor-message-audio" controls preload="metadata" src={message.media.dataUrl}>Voice note</audio>}
                <small>{message.date || stampDate(message.createdAt)}</small>
              </article>
            ))}
            {!messageThread.length && <div className="vendor-message-empty">No messages with this vendor yet.</div>}
          </div>
        </div>
        <form className="vendor-message-composer" onSubmit={sendAdminMessage}>
          <label className="vendor-message-broadcast">
            <input type="checkbox" checked={broadcastMessage} onChange={(event) => setBroadcastMessage(event.target.checked)} />
            Broadcast notification to all active vendors
          </label>
          {!broadcastMessage && <div className="vendor-message-recipient">
            Replying to <strong>{selectedMessageVendor ? formatVendorName(selectedMessageVendor.name) : "Select a vendor above"}</strong>
          </div>}
          <div className="vendor-grid">
            <select className={field} aria-label="Message type" value={broadcastMessage ? "notification" : messageType}
              onChange={(event) => setMessageType(event.target.value)} disabled={broadcastMessage}>
              <option value="message">Direct message / reply</option><option value="notification">One-to-one notification</option>
            </select>
          </div>
          <textarea className={field} aria-label="Message or notification" maxLength={2000} rows={3} value={messageDraft}
            onChange={(event) => setMessageDraft(event.target.value)} placeholder="Write a reply, alert, or announcement…" required={!messageAttachment} />
          {messageAttachment && <div className="vendor-message-attachment">
            <img src={messageAttachment.dataUrl} alt="Attached bill or slip" />
            <span>Bill / slip photo attached</span>
            <button type="button" className={button} onClick={() => setMessageAttachment(null)}>Remove photo</button>
          </div>}
          <label className="vendor-message-attachment-label">
            📷 Attach bill / slip photo
            <input type="file" accept="image/*" capture="environment"
              onChange={(event) => { choosePhoto(event.target.files?.[0], setMessageAttachment); event.target.value = ""; }} />
          </label>
          <button type="submit" className={`${button} primary`} disabled={messageSaving || (!messageDraft.trim() && !messageAttachment) || !activeVendors.length}>
            {messageSaving ? "Sending…" : broadcastMessage ? "Broadcast notification" : messageType === "notification" ? "Send notification" : "Send message"}
          </button>
        </form>
      </section>}

      {sectionTab === "ledger" && <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        <h2 className="vendor-section-heading">Vendor directory</h2>
        <button type="button" className={`${button} primary`} onClick={() => {
          setEditingVendor("");
          setAccount({ name: "", phone: "", openingDue: "", category: "Other", customCategory: "", creditLimit: "", creditTermDays: "", nextDueDate: "" });
          setAccountOpen(true);
        }}>+ Add vendor account</button>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 12 }}>
        <input
          className={field}
          type="search"
          aria-label="Quick search vendor ledger"
          placeholder="Search vendor name, phone, or status…"
          value={ledgerQuickSearch}
          onChange={(event) => setLedgerQuickSearch(event.target.value)}
          style={{ flex: "1 1 220px", maxWidth: 340 }}
        />
        <div role="group" aria-label="Vendor ledger status filter" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {["All", "Active", "Settled", "Overdue", "Due"].map((chip) => {
            const active = vendorStatusChip === chip;
            return (
              <button
                key={chip}
                type="button"
                className={button}
                aria-pressed={active}
                onClick={() => setVendorStatusChip(chip)}
                style={{
                  borderColor: active ? "#F97316" : undefined,
                  background: active ? "#F97316" : undefined,
                  color: active ? "#fff" : undefined,
                  padding: "5px 10px",
                  fontSize: 11,
                }}
              >
                {chip}
              </button>
            );
          })}
        </div>
      </div>
      <div aria-label="Filter vendor accounts by category" style={{ display: "flex", gap: 8, overflowX: "auto", marginBottom: 14, paddingBottom: 4 }}>
        {[{
          category: "all",
          count: vendorRows.length,
          due: vendorRows.reduce((sum, vendor) => sum + displayedDue(vendor.due), 0),
          expectedDue: vendorRows.reduce((sum, vendor) => sum + vendor.expectedDue, 0),
          advance: vendorRows.reduce((sum, vendor) => sum + advanceDue(vendor.due), 0),
        }, ...categorySummary].map((summary) => {
          const selected = categoryFilter === summary.category;
          const label = summary.category === "all" ? "All" : summary.category;
          return (
            <button key={summary.category} type="button" className={button} aria-pressed={selected} onClick={() => setCategoryFilter(summary.category)}
              style={{ display: "grid", gap: 3, minWidth: "max-content", borderColor: selected ? "#F97316" : undefined, color: selected ? "#fff" : undefined, background: selected ? "#F97316" : undefined }}>
              <span>{label} · {summary.count}</span>
              <small style={{ fontSize: 10, opacity: 0.8 }}>Due {money(summary.due)}</small>
              {summary.expectedDue > 0 && <small style={{ fontSize: 10, opacity: 0.8 }}>Expected due {money(summary.expectedDue)}</small>}
              {summary.advance > 0 && <small style={{ fontSize: 10, opacity: 0.8 }}>Advance {money(summary.advance)}</small>}
            </button>
          );
        })}
      </div>
      <section className="vendor-grid vendor-account-grid" aria-label="Vendor balances" style={{ marginBottom: 14 }}>
        {filteredVendorRows.map((vendor) => (
          <article
            className="vendor-card vendor-account-card"
            key={vendor.id}
            tabIndex={0}
            aria-label={`${formatVendorName(vendor.name)}, open vendor details`}
            onClick={() => openVendorDrawer(vendor.id)}
            onKeyDown={(event) => {
              if (event.target === event.currentTarget && event.key === "Enter") openVendorDrawer(vendor.id);
            }}
          >
            <div className="vendor-account-heading">
              <div className="vendor-account-identity">
                <span className="vendor-account-avatar" aria-hidden="true">
                  {formatVendorName(vendor.name).split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}
                </span>
                <div className="vendor-account-copy">
                  <strong>{formatVendorName(vendor.name)}</strong>
                  <small>{vendor.phone ? `+91 ${vendor.phone}` : "No login phone"}</small>
                </div>
                <span className="vendor-account-category">{vendor.category}</span>
              </div>
              <div className="vendor-account-badges">
                <button type="button" className="vendor-account-badge" onClick={(event) => {
                  event.stopPropagation();
                  toggleVendorActive(vendor);
                }}>
                  <Status value={vendor.active === false ? "Inactive" : "Active"} />
                </button>
                <button type="button" className="vendor-account-badge" onClick={(event) => {
                  event.stopPropagation();
                  openVendorDrawer(vendor.id, "Settings");
                }}>
                  <span className="vendor-status">{vendor.loginEnabled === true ? "SMS OTP" : "Login off"}</span>
                </button>
                {vendor.disputedCount > 0 && (
                  <button type="button" className="vendor-account-badge" onClick={(event) => {
                    event.stopPropagation();
                    openVendorDrawer(vendor.id, "Ledger");
                  }}>
                    <Status value="Disputed" />
                  </button>
                )}
                {vendor.awaitingConfirmationCount > 0 && (
                  <button type="button" className="vendor-account-badge" onClick={(event) => {
                    event.stopPropagation();
                    openVendorDrawer(vendor.id, "Ledger");
                  }}>
                    <Status value="Awaiting confirmation" />
                  </button>
                )}
                <DueWarningBadge dueStatus={vendor.dueStatus} />
              </div>
            </div>
            <div className="vendor-account-last-transaction">
              Last transaction · {vendorLastTransactionDate(vendor.id)}
              {vendor.dueStatus?.dueDate && vendor.due > 0 ? ` · Due date ${vendor.dueStatus.dueDate}` : ""}
            </div>
            <CreditLimitMeter creditStatus={vendor.creditStatus} compact />
            <div className="vendor-account-metrics">
              <button type="button" onClick={(event) => {
                event.stopPropagation();
                openVendorDrawer(vendor.id, "Ledger");
              }}>
                <span>Current Due · {vendor.due > 0 ? "Due" : vendor.due < 0 ? "Advance" : "Settled"}</span><strong>{money(displayedDue(vendor.due))}</strong>
                {advanceDue(vendor.due) > 0 && <small style={{ display: "block", color: "#ffd09b", fontSize: 9, marginTop: 2 }}>Advance {money(advanceDue(vendor.due))}</small>}
                {vendor.expectedDue > 0 && <small style={{ display: "block", color: "#ffd09b", fontSize: 9, marginTop: 2 }}>Expected due {money(vendor.expectedDue)}</small>}
              </button>
              <button type="button" onClick={(event) => {
                event.stopPropagation();
                openVendorDrawer(vendor.id, "Today");
              }}>
                <span>Today's Due</span><strong>{money(getVendorTodayDue(vendor.id))}</strong>
              </button>
            </div>
            {displayedDue(vendor.due) > 0 && (
              <div style={{ marginTop: 8, display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className={`${button} primary`}
                  disabled={saving}
                  style={{ fontSize: 11, padding: "5px 10px" }}
                  onClick={(event) => {
                    event.stopPropagation();
                    void payFullDueForVendor(vendor);
                  }}
                >
                  Pay Full Due ({money(displayedDue(vendor.due))})
                </button>
              </div>
            )}
          </article>
        ))}
        {!loading && filteredVendorRows.length === 0 && <div className="vendor-card" style={{ color: "#9ba8ba" }}>{vendorRows.length ? "No vendors in this category." : "No vendor accounts yet. Add one to start tracking balances."}</div>}
      </section>
      </>}

      {(sectionTab === "today" || sectionTab === "overview") && <section className="vendor-card vendor-today-section">
        <div className="vendor-today-heading">
          <h2>Today</h2>
          <label className="vendor-today-date">Date
            <input className={field} type="date" value={todayDate} onChange={(event) => setTodayDate(event.target.value)} />
          </label>
        </div>
        <div className="vendor-today-summary">
          <div><span>Expected due</span><strong>{money(todayExpectedDue)}</strong></div>
          <div><span>Total payments</span><strong>{money(todayPaymentsTotal)}</strong></div>
          <div><span>Total due</span><strong>{money(todayDueTotal)}</strong></div>
        </div>
        <div className="vendor-today-table-wrap">
          <div className="vendor-today-row vendor-today-table-heading">
            <strong>Vendor</strong><strong>Stock items</strong><strong>Received / Expected</strong><strong>Status</strong>
          </div>
          {todayVendorRows.map((entry) => (
            <button type="button" className="vendor-today-row vendor-today-table-row" key={entry.vendor.id}
              onClick={() => openVendorDrawer(entry.vendor.id, "Today")}>
              <strong>{formatVendorName(entry.vendor.name)}</strong>
              <span>{entry.items.join(" · ") || "No approved items"}</span>
              <span><strong>{money(entry.amount)}</strong>{entry.expectedDue > 0 && <small style={{ display: "block" }}>Expected {money(entry.expectedDue)}</small>}</span>
              <Status value={entry.status} />
            </button>
          ))}
          {!todayVendorRows.length && <div className="vendor-today-empty">No stock requirements for this date.</div>}
        </div>
      </section>}

      {sectionTab === "requirements" && <>
        <section className="vendor-card vendor-custom-categories">
          <button
            type="button"
            aria-expanded={customCategoriesOpen}
            onClick={() => setCustomCategoriesOpen((open) => !open)}
            style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, background: "transparent", border: 0, color: "#F8FAFC", font: "inherit", fontWeight: 800, fontSize: 14, cursor: "pointer", padding: 0, textAlign: "left" }}
          >
            <span>{customCategoriesOpen ? "▼" : "▸"} Custom categories ({categories.filter((category) => !DEFAULT_VENDOR_CATEGORIES.includes(category)).length})</span>
            <span style={{ color: "#9ba8ba", fontSize: 11 }}>{customCategoriesOpen ? "Hide" : "Expand"}</span>
          </button>
          {customCategoriesOpen && (
            <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
              <form onSubmit={addVendorCategory} className="vendor-category-form" style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <select aria-label="Category icon" value={categoryDraftIcon} onChange={(e) => setCategoryDraftIcon(e.target.value)} className={field} style={{ width: 64 }}>
                  {CATEGORY_ICON_OPTIONS.map((icon) => <option key={icon} value={icon}>{icon}</option>)}
                </select>
                <input className={field} style={{ flex: "1 1 160px" }} aria-label="New vendor category" maxLength={80} value={categoryDraft}
                  onChange={(event) => setCategoryDraft(event.target.value)} placeholder="New category name" />
                <div style={{ display: "flex", gap: 4, alignItems: "center" }} role="group" aria-label="Category color presets">
                  {CATEGORY_COLOR_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.label}
                      aria-label={`Color ${preset.label}`}
                      aria-pressed={categoryDraftColor === preset.hex}
                      onClick={() => setCategoryDraftColor(preset.hex)}
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: "50%",
                        background: preset.hex,
                        border: categoryDraftColor === preset.hex ? "2px solid #fff" : "1px solid rgba(255,255,255,0.25)",
                        cursor: "pointer",
                        padding: 0,
                      }}
                    />
                  ))}
                </div>
                <button type="submit" className={`${button} primary`} disabled={Boolean(categoryBusy)}>
                  {categoryBusy === "__adding__" ? "Adding…" : "+ Add Category"}
                </button>
              </form>
              <div className="vendor-category-list" style={{ display: "grid", gap: 8 }}>
                {categories.filter((category) => !DEFAULT_VENDOR_CATEGORIES.includes(category)).map((category) => {
                  const assignedVendors = vendorRows.filter((vendor) => vendor.category === category);
                  const assignedCount = assignedVendors.length;
                  const meta = resolveCategoryMeta(category, categoryMeta);
                  const isOpen = expandedCustomCats.has(category);
                  return (
                    <div key={category} style={{ border: `1px solid ${meta.color}66`, borderRadius: 10, overflow: "hidden", background: "rgba(15,23,42,0.45)" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "8px 10px", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => setExpandedCustomCats((prev) => {
                            const next = new Set(prev);
                            if (next.has(category)) next.delete(category);
                            else next.add(category);
                            return next;
                          })}
                          style={{ display: "inline-flex", alignItems: "center", gap: 7, background: "transparent", border: 0, color: "#F8FAFC", font: "inherit", cursor: "pointer", padding: 0, textAlign: "left" }}
                        >
                          <span aria-hidden="true" style={{ fontSize: 11, color: "#94A3B8" }}>{isOpen ? "▼" : "▸"}</span>
                          <span style={{ width: 22, height: 22, borderRadius: 6, background: meta.color, display: "inline-grid", placeItems: "center", fontSize: 12 }}>{meta.icon}</span>
                          <strong title={formatVendorName(category)}>{formatVendorName(category)}</strong>
                          <small style={{ color: "#9ba8ba" }}>· {assignedCount} vendor{assignedCount === 1 ? "" : "s"}</small>
                        </button>
                        <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
                          <select aria-label={`Icon for ${category}`} value={meta.icon} disabled={Boolean(categoryBusy)} onChange={(e) => void updateCategoryMeta(category, { icon: e.target.value })} className={field} style={{ width: 54, minHeight: 28, padding: "2px 4px" }}>
                            {CATEGORY_ICON_OPTIONS.map((icon) => <option key={icon} value={icon}>{icon}</option>)}
                          </select>
                          <div style={{ display: "flex", gap: 3 }}>
                            {CATEGORY_COLOR_PRESETS.slice(0, 5).map((preset) => (
                              <button key={preset.id} type="button" aria-label={`Set ${category} color to ${preset.label}`} onClick={() => void updateCategoryMeta(category, { color: preset.hex })} style={{ width: 15, height: 15, borderRadius: "50%", background: preset.hex, border: meta.color === preset.hex ? "2px solid #fff" : "1px solid transparent", cursor: "pointer", padding: 0 }} />
                            ))}
                          </div>
                          <button type="button" className={`${button} danger`} aria-label={`Delete ${category} category`}
                            disabled={Boolean(categoryBusy)}
                            onClick={() => openDeleteCategoryModal(category)}>
                            {categoryBusy === category ? "Deleting…" : "Delete"}
                          </button>
                        </div>
                      </div>
                      {isOpen && (
                        <div style={{ padding: "8px 12px", borderTop: "1px solid rgba(148,163,184,0.18)", fontSize: 12, color: "#CBD5E1" }}>
                          {assignedCount === 0
                            ? "No vendors assigned to this category yet."
                            : assignedVendors.map((v) => formatVendorName(v.name)).join(" · ")}
                        </div>
                      )}
                    </div>
                  );
                })}
                {!categories.some((category) => !DEFAULT_VENDOR_CATEGORIES.includes(category))
                  && <span className="vendor-category-empty">No custom categories yet.</span>}
              </div>
            </div>
          )}
        </section>

        {deletingCategory && (
          <div role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !categoryBusy) setDeletingCategory(null); }} style={{ position: "fixed", inset: 0, zIndex: 3000, display: "grid", placeItems: "center", padding: 14, background: "rgba(0,0,0,0.75)" }}>
            <section role="dialog" aria-modal="true" aria-labelledby="delete-category-title" className="vendor-card" style={{ width: "min(440px, 100%)", display: "grid", gap: 12 }}>
              <h3 id="delete-category-title" style={{ margin: 0, color: "#FCA5A5" }}>Delete &ldquo;{formatVendorName(deletingCategory)}&rdquo;?</h3>
              <p style={{ margin: 0, fontSize: 12, color: "#CBD5E1" }}>
                Choose a target category to reassign any linked vendors so nothing becomes orphaned.
              </p>
              <label style={{ display: "grid", gap: 5, fontSize: 11, fontWeight: 700, color: "#CBD5E1" }}>
                Reassign Items / Vendors to
                <select className={field} value={reassignTargetCategory} onChange={(e) => setReassignTargetCategory(e.target.value)}>
                  {categories.filter((c) => c !== deletingCategory).map((c) => (
                    <option key={c} value={c}>{formatVendorName(c)}</option>
                  ))}
                </select>
              </label>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button type="button" className={button} disabled={Boolean(categoryBusy)} onClick={() => setDeletingCategory(null)}>Cancel</button>
                <button type="button" className={`${button} danger`} disabled={Boolean(categoryBusy)} onClick={() => void confirmDeleteVendorCategory()}>
                  {categoryBusy === deletingCategory ? "Deleting…" : "Reassign & Delete"}
                </button>
              </div>
            </section>
          </div>
        )}
      </>}

      <div className="vendor-grid" style={{ alignItems: "start" }}>
        {sectionTab === "requirements" && (
        <div className="vendor-requirement-compose">
          <section className="vendor-card" style={{ display: "grid", gap: 8, padding: 12 }}>
            <button type="button" className={button} aria-expanded={stockPasteOpen} onClick={() => setStockPasteOpen((open) => !open)}>
              {stockPasteOpen ? "− Hide Paste list" : "+ Paste list"}
            </button>
            {stockPasteOpen && <>
              <textarea className={field} rows={4} value={stockPasteText}
                onChange={(event) => setStockPasteText(event.target.value)}
                placeholder={"Paste items, e.g.\n2 kg onion\npaneer 5 kg"} aria-label="Paste stock list" />
              <button type="button" className={`${button} primary`} onClick={parsePastedStock} disabled={stockPasteBusy}>Parse</button>
              {!!stockPasteRows.length && <div style={{ display: "grid", gap: 10 }}>
                <div style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(140px, 1.5fr) minmax(75px, .6fr) minmax(80px, .7fr) minmax(135px, 1.2fr) auto",
                  gap: 6,
                  minWidth: isMobile ? 560 : 0,
                  color: "#9ba8ba",
                  fontSize: 9,
                  fontWeight: 800,
                }}>
                  <span>Item</span><span>Qty</span><span>Unit</span><span>Vendor</span><span />
                </div>
                {!!unmatchedStockRows.length && <section style={{ display: "grid", gap: 6, overflowX: "auto" }}>
                  <strong style={{ color: "#ffd09b", fontSize: 12 }}>Unmatched items</strong>
                  {unmatchedStockRows.map(renderStockPasteRow)}
                </section>}
                {matchedStockVendorIds.map((id) => (
                  <section key={id} style={{ display: "grid", gap: 6, overflowX: "auto" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <strong style={{ color: "#ffd09b", fontSize: 12 }}>{selectedVendor(id)}</strong>
                      <button type="button" className={button} onClick={() => openPastedStockWhatsApp(id)}
                        style={{ background: "#16a34a", borderColor: "#16a34a", color: "#fff" }}>
                        WhatsApp
                      </button>
                    </div>
                    {stockPasteRows.filter((row) => row.vendorId === id).map(renderStockPasteRow)}
                  </section>
                ))}
                <button type="button" className={`${button} primary`} onClick={sendAllPastedStock} disabled={stockPasteBusy}>
                  {stockPasteBusy ? "Sending…" : "Send all"}
                </button>
              </div>}
            </>}
          </section>
          <button type="button" className={`${button} primary vendor-new-requirement`} onClick={() => setRequirementFormOpen((open) => !open)}>
            {requirementFormOpen ? "− Close form" : "+ New requirement"}
          </button>
          {requirementFormOpen && <form className="vendor-card" onSubmit={(event) => event.preventDefault()}>
          <h2 style={{ fontSize: 16, marginBottom: 14 }}>Send stock requirement</h2>
          <div style={{ display: "grid", gap: 10 }}>
            <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Step 1 · Category
              <select className={field} value={requirement.category} onChange={(event) => {
                const category = event.target.value;
                const unit = (VENDOR_ITEM_TEMPLATES[category] || [])[0]?.unit || "unit";
                setRequirementPhoto(null);
                  setRequirement({ ...requirement, category, vendorId: "", items: [{ name: "", quantity: "1", unit, rateUnit: unit, unitPrice: "" }] });
              }} required>
                <option value="">Choose category</option>{categories.map((category) => <option key={category} value={category}>{category}</option>)}
              </select>
            </label>
            <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Step 2 · Vendor
              <select className={field} value={requirement.vendorId} onChange={(event) => {
                if (event.target.value !== requirement.vendorId) setRequirementPhoto(null);
                const nextVendorId = event.target.value;
                setRequirement({
                  ...requirement,
                  vendorId: nextVendorId,
                  items: requirement.items.map((item) => {
                    if (String(item.unitPrice || "").trim()) return item;
                    const savedRate = findVendorRate(vendorRates, nextVendorId, item.name);
                    return savedRate
                      ? { ...item, unitPrice: String(savedRate.rate), rateUnit: savedRate.rateUnit }
                      : item;
                  }),
                });
              }} required disabled={!requirement.category}>
                <option value="">Choose vendor</option>{vendorsForRequirement.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendorOptionLabel(vendor)}</option>)}
              </select>
            </label>
            {requirement.category && <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ color: "#8592a7", fontSize: 10, fontWeight: 800 }}>QUICK ITEMS</span>
              {(VENDOR_ITEM_TEMPLATES[requirement.category] || []).map((template) => (
                <button key={template.name} type="button" className={button} onClick={() => {
                  const newItem = { ...template, quantity: "1", rateUnit: template.unit, unitPrice: "" };
                  const firstIsBlank = requirement.items.length === 1 && !requirement.items[0].name.trim();
                  setRequirement({ ...requirement, items: firstIsBlank ? [newItem] : [...requirement.items, newItem] });
                }}>{template.name}</button>
              ))}
            </div>}
            <div style={{ overflowX: "auto" }}>
            {requirement.items.map((item, index) => {
              const savedRate = findVendorRate(vendorRates, requirement.vendorId, item.name);
              const otherRate = requirement.vendorId
                ? findOtherVendorRate(vendorRates, requirement.vendorId, item.name)
                : null;
              const invInfo = getUnitMismatchInfo(item, inventoryItems);
              const updateItem = (changes) => setRequirement((current) => ({
                ...current,
                items: current.items.map((entry, itemIndex) => itemIndex === index
                  ? { ...entry, ...changes }
                  : entry),
              }));
              return (
                <div key={index} className="vendor-item-row-wrap" style={{ marginBottom: 8 }}>
                  <div className="vendor-item-row" style={{ display: "grid", gridTemplateColumns: "minmax(120px, 2fr) minmax(65px, 0.9fr) minmax(78px, 0.9fr) minmax(85px, 1fr) minmax(78px, 0.9fr) minmax(85px, 1fr) auto", gap: 6, minWidth: isMobile ? 680 : 0 }}>
                    <div>
                      <input className={field} maxLength={100} value={item.name} placeholder="Item" aria-label="Item name" onChange={(event) => {
                        const name = event.target.value;
                        const matchingRate = findVendorRate(vendorRates, requirement.vendorId, name);
                        const invMatch = findInventoryItemMatch(inventoryItems, name);
                        const nextUnit = invMatch?.unit ? canonicalUnit(invMatch.unit) : null;
                        const safeRateUnit = matchingRate?.rateUnit || (nextUnit ? defaultRateUnitFor(nextUnit) : undefined);
                        updateItem({
                          name,
                          ...(nextUnit ? { unit: nextUnit, rateUnit: safeRateUnit } : {}),
                          ...(!String(item.unitPrice || "").trim() && matchingRate
                            ? { unitPrice: String(matchingRate.rate), rateUnit: matchingRate.rateUnit }
                            : {}),
                        });
                      }} />
                      {(() => {
                      const suspect = detectSuspectRateUnit(item);
                      if (!suspect.suspect) return null;
                      return (
                        <div className="vendor-unit-banner is-warn">
                          <span>
                            ⚠ <strong>₹{item.unitPrice} / {suspect.currentRateUnit}</strong> = <strong>{money(suspect.currentTotal)}</strong>!
                            Did you mean <strong>/{suspect.suggestedRateUnit}</strong> ({money(suspect.suggestedTotal)})?
                          </span>
                          <button type="button" className="vendor-inline-fix-btn"
                            onClick={() => updateRow({ rateUnit: suspect.suggestedRateUnit })}>
                            Fix → /{suspect.suggestedRateUnit} ({money(suspect.suggestedTotal)})
                          </button>
                        </div>
                      );
                    })()}
                    {invInfo.matched && (
                        <small style={{ display: "block", marginTop: 3, fontSize: 10, color: invInfo.mismatch ? "#fca5a5" : "#86efac" }}>
                          Inventory: {invInfo.inventoryUnit}
                          {invInfo.mismatch && (
                            <>
                              {" · "}
                              <button type="button" className="vendor-inline-fix-btn"
                                onClick={() => updateItem({ unit: invInfo.inventoryUnit, rateUnit: invInfo.inventoryUnit })}>
                                Use {invInfo.inventoryUnit}
                              </button>
                            </>
                          )}
                        </small>
                      )}
                    </div>
                    <input className={field} type="number" min="0.01" step="0.01" value={item.quantity} placeholder="Qty" aria-label="Quantity"
                      onChange={(event) => updateItem({ quantity: event.target.value })} />
                    <input className={field} list="vendor-standard-units" maxLength={20} value={item.unit} placeholder="Unit" aria-label="Unit"
                      onChange={(event) => {
                        const nextUnit = event.target.value;
                        const hasRate = String(item.unitPrice ?? "").trim() !== "";
                        updateItem({
                          unit: nextUnit,
                          rateUnit: smartRateUnitOnUnitChange(nextUnit, item.unit, item.rateUnit || item.unit, hasRate),
                        });
                      }} />
                    <div>
                      <input className={field} type="number" min="0" step="0.01" value={item.unitPrice}
                        placeholder={otherRate ? `Other: Rs ${otherRate.rate}/${otherRate.rateUnit}` : "Unit ₹ optional"}
                        aria-label="Unit price (optional; vendor may quote)"
                        onChange={(event) => updateItem({ unitPrice: event.target.value })} />
                      {(() => {
                        const suspect = detectSuspectRateUnit({ ...item, rateUnit: item.rateUnit || item.unit });
                        if (!suspect.suspect) return null;
                        return (
                          <button type="button" className="vendor-inline-fix-btn" style={{ marginTop: 4 }}
                            onClick={() => updateItem({ rateUnit: suspect.suggestedRateUnit })}>
                            Fix → /{suspect.suggestedRateUnit} ({money(suspect.suggestedTotal)})
                          </button>
                        );
                      })()}
                      {savedRate && <small style={{ display: "block", color: "#9ba8ba" }}>{lastRateLabel(savedRate)}</small>}
                      {!savedRate && otherRate && <button type="button" className={button} style={{ padding: "3px 6px", color: "#9ba8ba", fontSize: 9 }}
                        onClick={() => updateItem({ unitPrice: String(otherRate.rate), rateUnit: otherRate.rateUnit })}>
                        Use other vendor's rate
                      </button>}
                      {savedRate && rateDiffersByMoreThanThirtyPercent(item.unitPrice, savedRate.rate)
                        && <small role="status" style={{ display: "block", color: "#ffd09b" }}>Rate pichhli baar se bahut alag hai</small>}
                    </div>
                    <input className={field} list="vendor-standard-units" maxLength={20} value={item.rateUnit || item.unit} placeholder="Rate unit" aria-label="Rate unit"
                      onChange={(event) => updateItem({ rateUnit: event.target.value })} />
                    <div aria-label="Item total" style={{ display: "grid", alignContent: "center", padding: "0 8px", color: "#ffd09b", fontSize: 12, fontWeight: 800, whiteSpace: "nowrap" }}>
                      {money(calculateRateTotal(item.quantity, item.unit, item.unitPrice, item.rateUnit || item.unit) || 0)}
                    </div>
                    <button type="button" className={`${button} danger`} aria-label="Remove item"
                      onClick={() => setRequirement({ ...requirement, items: requirement.items.filter((_, itemIndex) => itemIndex !== index) })}>×</button>
                  </div>
                </div>
              );
            })}
            </div>
            <button type="button" className={button} disabled={requirement.items.length >= 50} onClick={() => {
              const unit = (VENDOR_ITEM_TEMPLATES[requirement.category] || [])[0]?.unit || "unit";
              setRequirement({ ...requirement, items: [...requirement.items, { name: "", quantity: "1", unit, rateUnit: unit, unitPrice: "" }] });
            }}>+ Add item</button>
            <textarea className={field} maxLength={500} value={requirement.note} onChange={(event) => setRequirement({ ...requirement, note: event.target.value })} placeholder="Optional note / delivery details" />
            {requirementPhoto && <div className="vendor-message-attachment">
              <img src={requirementPhoto.dataUrl} alt="Stock requirement bill or slip" />
              <span>Bill / slip photo attached</span>
              <button type="button" className={button} onClick={() => setRequirementPhoto(null)}>Remove photo</button>
            </div>}
            <label className="vendor-message-attachment-label">
              📷 Attach bill / slip photo
              <input type="file" accept="image/*" capture="environment"
                onChange={(event) => { choosePhoto(event.target.files?.[0], setRequirementPhoto); event.target.value = ""; }} />
            </label>
          </div>
          <div style={{ color: "#9ba8ba", fontSize: 12, margin: "10px 0" }}>Requirement total: <strong style={{ color: "#f5f7fb" }}>{requirement.items.some((item) => item.unitPrice.trim()) ? money(itemTotal) : "Vendor to quote"}</strong> · Pending approval does not change due.</div>
          {(() => {
            const poVendor = vendorRows.find((vendor) => vendor.id === requirement.vendorId);
            if (!poVendor) return null;
            const projectedCredit = getVendorCreditStatus(poVendor.due, poVendor.creditLimit, itemTotal);
            return projectedCredit.hasLimit ? (
              <div style={{ marginBottom: 10 }}>
                <CreditLimitMeter creditStatus={projectedCredit} />
              </div>
            ) : null;
          })()}
          <button type="button" className={`${button} primary`} onClick={() => sendRequirement()}
            disabled={saving || stockPasteBusy || !activeVendors.length}>
            {saving || stockPasteBusy ? "Sending…" : "Send for vendor approval"}
          </button>
          </form>}
        </div>
        )}
      </div>

      {sectionTab === "payments" && <section className="vendor-card vendor-payment-card" style={{ marginTop: 14 }}>
        <div className="vendor-overview-card-heading">
          <div>
            <span className="vendor-eyebrow">PAYMENT ENTRY</span>
            <h2 className="vendor-section-heading">Record vendor payment</h2>
          </div>
        </div>
        <form onSubmit={recordPayment} className="vendor-grid vendor-payment-form">
          <label className="vendor-labeled-field">Vendor
            <select className={field} value={paymentForm.vendorId} onChange={(event) => setPaymentForm({ ...paymentForm, vendorId: event.target.value })} required disabled={loading}>
              <option value="">{loading ? "Loading live vendor balances…" : "Choose vendor"}</option>
              {activeVendors.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendorOptionLabel(vendor)}</option>)}
            </select>
            {paymentForm.vendorId && <span className="vendor-payment-category">
              {vendorRows.find((vendor) => vendor.id === paymentForm.vendorId)?.category || ""}
            </span>}
          </label>
          <label className="vendor-labeled-field">Amount
            <input className={`${field} vendor-payment-amount-input`} type="number" min="0.01" step="0.01" value={paymentForm.amount} onChange={(event) => setPaymentForm({ ...paymentForm, amount: event.target.value })} placeholder="₹ 0.00" required />
          </label>
          <div className="vendor-labeled-field">
            <span>Payment mode</span>
            <div className="vendor-payment-mode-chips" role="group" aria-label="Payment mode">
              {[["upi", "UPI"], ["cash", "Cash"], ["bank", "Bank"]].map(([value, label]) => (
                <button key={value} type="button" className={paymentForm.mode === value ? "is-active" : ""}
                  aria-pressed={paymentForm.mode === value}
                  onClick={() => setPaymentForm({ ...paymentForm, mode: value })}>{label}</button>
              ))}
            </div>
          </div>
          <label className="vendor-labeled-field">Payment date
            <input className={field} type="date" value={paymentForm.date} max={todayKey()} onChange={(event) => setPaymentForm({ ...paymentForm, date: event.target.value })} required />
          </label>
          <label className="vendor-labeled-field">Notes
            <input className={field} maxLength={500} value={paymentForm.note} onChange={(event) => setPaymentForm({ ...paymentForm, note: event.target.value })} placeholder="Payment note" />
          </label>
          <label className="vendor-labeled-field">Reference / UTR
            <input className={field} maxLength={200} value={paymentForm.reference} onChange={(event) => setPaymentForm({ ...paymentForm, reference: event.target.value })} placeholder={paymentForm.internalClearing ? "Optional (internal clearing)" : "Reference / UTR (optional)"} />
          </label>
          <label style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "#cbd5e1" }}>
            <input
              type="checkbox"
              checked={Boolean(paymentForm.internalClearing)}
              onChange={(event) => setPaymentForm({ ...paymentForm, internalClearing: event.target.checked })}
            />
            Quick internal clearing / cash adjustment (bypass UTR / reference requirement)
          </label>
          {(() => {
            const previewVendor = vendorRows.find((vendor) => vendor.id === paymentForm.vendorId);
            if (!previewVendor) return null;
            const currentDue = Number(previewVendor.due) || 0;
            const payAmount = Math.max(0, Number(paymentForm.amount) || 0);
            const afterDue = currentDue - payAmount;
            return (
              <div style={{ gridColumn: "1 / -1", display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 14, padding: "10px 12px", borderRadius: 10, background: "#141b29", border: "1px solid #293448", fontSize: 12 }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center" }}>
                  <span>Current: <strong>{remainingBalanceLabel(currentDue)}</strong></span>
                  <span style={{ color: "#80d6ad" }}>Payment: <strong>−{money(payAmount)}</strong></span>
                  <span style={{ color: afterDue < 0 ? "#80d6ad" : "#ffd09b" }}>After Payment: <strong>{remainingBalanceLabel(afterDue)}</strong></span>
                  <DueWarningBadge dueStatus={previewVendor.dueStatus} />
                </div>
                {displayedDue(currentDue) > 0 && (
                  <button
                    type="button"
                    className={button}
                    style={{ fontSize: 11, borderColor: "#10b981", color: "#86efac" }}
                    onClick={() => setPaymentForm({
                      ...paymentForm,
                      amount: String(displayedDue(currentDue).toFixed(2)),
                      internalClearing: true,
                      note: paymentForm.note || "Full due settlement",
                    })}
                  >
                    Fill Full Due ({money(displayedDue(currentDue))})
                  </button>
                )}
              </div>
            );
          })()}
          <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="submit" className={`${button} primary`} disabled={saving}>{saving ? "Saving…" : "Save Payment"}</button>
            {(() => {
              const targetVendor = vendorRows.find((vendor) => vendor.id === paymentForm.vendorId);
              if (!targetVendor || displayedDue(targetVendor.due) <= 0) return null;
              return (
                <button
                  type="button"
                  className={button}
                  disabled={saving}
                  style={{ background: "#059669", borderColor: "#059669", color: "#fff" }}
                  onClick={() => void payFullDueForVendor(targetVendor, {
                    mode: paymentForm.mode,
                    internalClearing: true,
                    note: paymentForm.note.trim() || "Full due settlement",
                  })}
                >
                  Pay Full Due ({money(displayedDue(targetVendor.due))})
                </button>
              );
            })()}
          </div>
        </form>
      </section>}

      {(sectionTab === "requirements" || sectionTab === "payments") && <section className="vendor-card" style={{ marginTop: 14 }}>
        <h2 style={{ fontSize: 16, marginBottom: 12 }}>{sectionTab === "requirements" ? "Stock requirements" : "Incoming payment requests"}</h2>
        <div className="vendor-grid" style={{ marginBottom: 12 }}>
          <select className={field} value={vendorId} onChange={(event) => setVendorId(event.target.value)}><option value="">All vendors</option>{vendorRows.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendorOptionLabel(vendor)}</option>)}</select>
          <select className={field} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="pending_approval">Pending Vendor Approvals ({pendingVendorApprovalCount})</option><option value="Requested">Requested</option><option value="Pending Vendor Approval">Pending Vendor Approval (legacy)</option><option value="Pending">Pending (legacy)</option><option value="Approved">Approved · expected</option><option value="Received">Received</option><option value="Partial">Partial</option><option value="Paid">Paid</option><option value="Disputed">Disputed</option><option value="Rejected">Rejected</option><option value="Cancelled">Cancelled</option><option value="Canceled">Canceled</option></select>
          <label className="vendor-labeled-field">From date
            <input className={field} type="date" aria-label="Filter from date" placeholder="From date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
          </label>
          <label className="vendor-labeled-field">To date
            <input className={field} type="date" aria-label="Filter to date" placeholder="To date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
          </label>
        </div>
        {sectionTab === "requirements" && <>
        <div aria-label="Quick filter direct vendor requests" style={{ display: "flex", gap: 7, flexWrap: "wrap", padding: "0 0 10px" }}>
          <button
            type="button"
            className={button}
            aria-pressed={statusFilter === "all"}
            style={{ borderColor: statusFilter === "all" ? "#F97316" : undefined, color: statusFilter === "all" ? "#fff" : undefined, background: statusFilter === "all" ? "#F97316" : undefined }}
            onClick={() => setStatusFilter("all")}
          >
            All Stock Requests
          </button>
          <button
            type="button"
            className={button}
            aria-pressed={statusFilter === "pending_approval"}
            style={{
              borderColor: statusFilter === "pending_approval" ? "#F59E0B" : pendingVendorApprovalCount > 0 ? "rgba(245, 158, 11, 0.55)" : undefined,
              color: statusFilter === "pending_approval" ? "#111827" : pendingVendorApprovalCount > 0 ? "#fde68a" : undefined,
              background: statusFilter === "pending_approval" ? "#F59E0B" : undefined,
            }}
            onClick={() => setStatusFilter("pending_approval")}
          >
            Pending Vendor Approvals ({pendingVendorApprovalCount})
          </button>
        </div>
        <div aria-label="Filter requirements by category" style={{ display: "flex", gap: 7, overflowX: "auto", padding: "0 0 10px" }}>
          {["all", ...categories].map((category) => <button key={category} type="button" className={button} aria-pressed={requirementCategoryFilter === category}
            style={{ minWidth: "max-content", borderColor: requirementCategoryFilter === category ? "#F97316" : undefined, color: requirementCategoryFilter === category ? "#fff" : undefined, background: requirementCategoryFilter === category ? "#F97316" : undefined }}
            onClick={() => setRequirementCategoryFilter(category)}>{category === "all" ? "All categories" : category}</button>)}
        </div>
        <h3 style={{ fontSize: 13, color: "#c4ccda", margin: "14px 0 8px" }}>Stock requirements</h3>
        {requirementStatusSections.filter((group) => group.alwaysShow || group.entries.length > 0).map((group) => (
          <div className="vendor-requirement-status-group" key={group.key}>
            <h4 className="vendor-requirement-status-heading">
              <span>{group.title}</span><span className="vendor-requirement-status-count">{group.entries.length}</span>
            </h4>
            {group.entries.length === 0
              ? <div className="vendor-requirement-status-empty">No {group.title.toLowerCase()} stock requirements.</div>
              : group.entries.map((entry) => {
          const expanded = expandedRequirementId === entry.id;
          const displayStatus = getVendorRequirementStatus(entry);
          const isPendingApproval = isPendingApprovalEntry(entry);
          const isSynced = entry.syncedToInventory === true;
          const rowItems = isSynced && Array.isArray(entry.receivedItems) && entry.receivedItems.length
            ? entry.receivedItems
            : (entry.items || []);
          const mismatchedItems = !isSynced
            ? rowItems
              .map((item) => ({ item, info: getUnitMismatchInfo(item, inventoryItems) }))
              .filter(({ info }) => info.mismatch)
            : [];
          const suspectRateItems = rowItems
            .map((item) => ({ item, check: detectSuspectRateUnit(item) }))
            .filter(({ check }) => check.suspect);
          const suspectFixedTotal = suspectRateItems.length
            ? Math.round(rowItems.reduce((sum, item) => {
              const check = detectSuspectRateUnit(item);
              return sum + (check.suspect ? check.suggestedTotal : (Number(item.total) || 0));
            }, 0) * 100) / 100
            : null;
          const itemsPreviewText = rowItems
            .slice(0, 3)
            .map((item) => `${item.name} ${item.quantity} ${item.unit || ""}`.trim())
            .join(" · ") + (rowItems.length > 3 ? ` +${rowItems.length - 3} more` : "");
          const amount = isPendingApproval
            ? (Number(entry.amount) > 0 ? money(entry.amount) : "Rate optional")
            : ["Requested", "Pending Vendor Approval"].includes(entry.status) && Number(entry.amount) === 0
            && (entry.items || []).every((item) => item.unitPrice == null)
            ? "Vendor to quote"
            : displayStatus === "Approved" && entry.receiptRequired === true
              ? `Expected ${money(entry.amount)}`
              : ["Received", "Partial"].includes(displayStatus)
                ? `Received ${money(entry.receivedAmount ?? entry.amount)}`
                : money(entry.amount);
          return (
            <article key={entry.id} className={`vendor-requirement-row${mismatchedItems.length || suspectRateItems.length ? " has-unit-mismatch" : ""}`}>
              <div className="vendor-req-card-main">
                <button type="button" className="vendor-requirement-summary" aria-expanded={expanded}
                  onClick={() => setExpandedRequirementId(expanded ? "" : entry.id)}>
                  <div className="vendor-req-title-col">
                    <strong className="vendor-req-vendor-name">
                      <span>{selectedVendor(entry.vendorId)}</span>
                      {(entry.initiatedBy === "vendor" || isPendingApproval) && (
                        <span className="vendor-chip vendor-chip-info">Vendor Sent</span>
                      )}
                      {mismatchedItems.length > 0 && (
                        <span className="vendor-chip vendor-chip-warn">
                          ⚠ Unit mismatch ({mismatchedItems.length})
                        </span>
                      )}
                      {suspectRateItems.length > 0 && (
                        <span className="vendor-chip vendor-chip-warn">
                          ⚠ Check rate unit (should be /kg or /L?)
                        </span>
                      )}
                    </strong>
                    <small className="vendor-req-items-preview">{itemsPreviewText || "No items"}</small>
                  </div>
                  <span className="vendor-req-date">{entry.date || stampDate(entry.createdAt)}</span>
                  <strong className="vendor-req-amount">{amount}</strong>
                  <Status value={displayStatus} />
                  <span className="vendor-requirement-chevron" aria-hidden="true">{expanded ? "⌃" : "⌄"}</span>
                </button>
                <div className="vendor-req-actions-bar">
                  {suspectRateItems.length > 0 && (
                    <button
                      type="button"
                      className="vendor-inline-fix-btn"
                      onClick={() => void fixSuspectRateUnits(entry)}
                    >
                      Fix Rate Unit → {money(suspectFixedTotal)}
                    </button>
                  )}
                  {canManageVendorAccess && isPendingApproval && (
                    <>
                      <button
                        type="button"
                        className={`${button} primary vendor-btn-sm vendor-btn-green`}
                        disabled={decidingDirectReqId === entry.id}
                        onClick={() => void approveDirectVendorRequest(entry)}
                      >
                        {decidingDirectReqId === entry.id
                          ? "Approving…"
                          : mismatchedItems.length > 0 ? "Fix Unit & Approve" : "Approve"}
                      </button>
                      <button
                        type="button"
                        className={`${button} vendor-btn-sm`}
                        disabled={decidingDirectReqId === entry.id}
                        onClick={() => openDirectApproveEditor(entry)}
                      >
                        Review / Edit
                      </button>
                      <button
                        type="button"
                        className={`${button} danger vendor-btn-sm`}
                        disabled={decidingDirectReqId === entry.id}
                        onClick={() => void rejectDirectVendorRequest(entry)}
                      >
                        Reject
                      </button>
                    </>
                  )}
                  {!isPendingApproval && (
                    <button
                      type="button"
                      className={`${button} vendor-btn-sm`}
                      onClick={() => openRequirementEditor(entry)}
                    >
                      Edit
                    </button>
                  )}
                  {canManageVendorAccess && entry.status === "Approved" && entry.receiptRequired === true && !isSynced && (
                    <button type="button" className={`${button} primary vendor-btn-sm`} disabled={receiptSaving}
                      onClick={() => openReceiptEditor(entry)}>Saman mil gaya</button>
                  )}
                  <button type="button" className={`${button} vendor-btn-sm vendor-btn-wa`}
                    aria-label={`WhatsApp ${selectedVendor(entry.vendorId)}`}
                    onClick={() => openStockWhatsApp(entry.vendorId, entry.date || stampDate(entry.createdAt), rowItems)}>
                    WhatsApp
                  </button>
                  {canManageVendorAccess && ["Approved", "Received", "Partial"].includes(displayStatus) && (
                    <VendorReceiptButton
                      vendorName={selectedVendor(entry.vendorId)}
                      phone={vendors.find((vendor) => vendor.id === entry.vendorId)?.phone}
                      className={`${button} vendor-btn-sm`}
                      receipt={{
                        kind: "Stock",
                        date: entry.receivedDate || entry.date || stampDate(entry.createdAt),
                        items: rowItems,
                        amount: entry.receivedAmount ?? entry.amount,
                        note: entry.receivedNote || entry.note,
                      }}
                    />
                  )}
                  <button
                    type="button"
                    className={`${button} danger vendor-btn-sm`}
                    aria-label={`Delete requirement for ${selectedVendor(entry.vendorId)}`}
                    title="Delete stock requirement"
                    disabled={deletingRequirementId === entry.id}
                    onClick={() => void deleteRequirementRow(entry)}
                  >
                    {deletingRequirementId === entry.id ? "…" : "Delete"}
                  </button>
                </div>
              </div>
              {expanded && <div className="vendor-requirement-details">
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <span className="vendor-status">{requirementCategory(entry)}</span>
                  {(entry.initiatedBy === "vendor" || isPendingApproval) && (
                    <span className="vendor-chip vendor-chip-info">Vendor Sent</span>
                  )}
                  {entry.rateByVendor && <span className="vendor-status">Rate by Vendor</span>}
                  {isSynced && <span className="vendor-chip vendor-chip-ok">Synced to Saman</span>}
                </div>
                <div className="vendor-req-item-list">
                  {rowItems.map((item, idx) => {
                    const info = getUnitMismatchInfo(item, inventoryItems);
                    const unitDiffers = info.matched
                      && String(item.unit || "").trim().toLowerCase() !== String(info.inventoryUnit || "").trim().toLowerCase();
                    const lineTotal = item.total != null && Number.isFinite(Number(item.total))
                      ? Number(item.total)
                      : item.unitPrice != null
                        ? calculateRateTotal(item.quantity, item.unit, item.unitPrice, item.rateUnit || item.unit)
                        : null;
                    return (
                      <div key={`${entry.id}-detail-${idx}`} className={`vendor-req-item-detail${!isSynced && info.mismatch ? " is-mismatch" : ""}`}>
                        <strong>{item.name}</strong>
                        <span>{item.quantity} {item.unit || ""}</span>
                        <span>{item.unitPrice == null ? "Rate optional" : `${money(item.unitPrice)} / ${item.rateUnit || item.unit}`}</span>
                        {lineTotal != null && <span className="vendor-req-item-total">{money(lineTotal)}</span>}
                        {info.matched && (
                          <span className={`vendor-chip ${!isSynced && info.mismatch ? "vendor-chip-warn" : "vendor-chip-ok"}`}>
                            {unitDiffers && !info.mismatch ? `${item.unit || ""} → Inv: ${info.inventoryUnit}` : `Inv: ${info.inventoryUnit}`}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
                {entry.note && <div>{entry.note}</div>}
                {entry.rejectionReason && <div style={{ color: "#fca5a5" }}>Rejection reason: {entry.rejectionReason}</div>}
                {entry.photo?.dataUrl && <img className="vendor-message-photo" src={entry.photo.dataUrl} alt="Stock requirement bill or slip" />}
                {entry.vendorRemark && <div className="vendor-requirement-remark">Vendor: {entry.vendorRemark}</div>}
                {entry.status === "Approved" && entry.receiptRequired === true && !isSynced && (
                  <div className="vendor-req-receipt-summary">
                    <div className="vendor-req-receipt-stat is-due">
                      <span>Expected due</span>
                      <strong>{money(entry.amount)}</strong>
                    </div>
                    <span style={{ color: "#a89f99", fontSize: 11 }}>Not included in current due yet</span>
                  </div>
                )}
                {["Received", "Partial"].includes(displayStatus) && (() => {
                  const remainingDue = entry.status === "Partial" ? calculateVendorExpectedDue([entry]) : 0;
                  return (
                    <div className="vendor-req-receipt-summary">
                      <div className="vendor-req-receipt-stat">
                        <span>Received amount</span>
                        <strong>{money(entry.receivedAmount ?? entry.amount)}</strong>
                      </div>
                      {entry.status === "Partial" && (
                        <div className={`vendor-req-receipt-stat ${remainingDue > 0 ? "is-due" : "is-clear"}`}>
                          <span>Expected due remaining</span>
                          <strong>{money(remainingDue)}</strong>
                        </div>
                      )}
                      {entry.receivedNote && <div className="vendor-req-receipt-note">Receipt note: {entry.receivedNote}</div>}
                    </div>
                  );
                })()}
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                  {canManageVendorAccess && entry.status === "Partial" && calculateVendorExpectedDue([entry]) <= 0 && (
                    <button type="button" className={`${button} primary vendor-btn-sm vendor-btn-green`}
                      onClick={() => void markPartialRequirementReceived(entry)}>
                      Mark as Received
                    </button>
                  )}
                  {["Requested", "Pending Vendor Approval"].includes(entry.status) && (
                    <button type="button" className={`${button} danger vendor-btn-sm`}
                      disabled={cancellingRequirementId === entry.id}
                      onClick={() => cancelRequirement(entry)}>
                      {cancellingRequirementId === entry.id ? "Cancelling…" : "Cancel requirement"}
                    </button>
                  )}
                  <button type="button" className={`${button} vendor-btn-sm`}
                    onClick={() => (isPendingApproval ? openDirectApproveEditor(entry) : openRequirementEditor(entry))}>
                    {isPendingApproval ? "Review / Edit before Approve" : isSynced ? "Edit stock & sync inventory" : "Edit items / qty / unit / rate"}
                  </button>
                </div>
              </div>}
            </article>
          );
            })}
          </div>
        ))}
        </>}
        {sectionTab === "payments" && <>
        <h3 style={{ fontSize: 13, color: "#c4ccda", margin: "18px 0 8px" }}>Incoming small / advance payment requests</h3>
        {allPaymentRequests.map((entry) => (
          <article key={entry.id} className="vendor-payment-request-card">
            <div className="vendor-payment-request-details">
              <div className="vendor-payment-request-heading">
                <strong>{selectedVendor(entry.vendorId)}</strong>
                <span className="vendor-request-category">{vendorRows.find((vendor) => vendor.id === entry.vendorId)?.category || "Vendor"}</span>
              </div>
              <div className="vendor-payment-request-meta">{entry.date || stampDate(entry.createdAt)} · requested {money(entry.amount)}{entry.note ? ` · ${entry.note}` : ""}</div>
              {entry.approvedAmount != null && <div className="vendor-payment-request-meta">Approved {money(entry.approvedAmount)} via {entry.approvedMode || entry.mode || "cash"}{entry.reference ? ` · Ref / UTR ${entry.reference}` : ""}{entry.internalClearing ? " · Internal clearing" : ""}{entry.confirmationRequired === true ? ` · ${entry.status === "Approved" ? "awaiting vendor confirmation" : formatPaymentDisplayStatus(entry.status)}` : ""}</div>}
              {entry.rejectionReason && <div className="vendor-payment-request-reason">Reason: {entry.rejectionReason}</div>}
            </div>
            <div className="vendor-payment-request-actions">
              {["Pending", "Requested"].includes(entry.status) ? <>
                <div className="vendor-payreq-inputs">
                  <label className="vendor-labeled-field">Amount (₹)
                    <input className={field} aria-label="Approved payment amount" type="number" min="0.01" max={entry.amount} step="0.01" value={requestAmounts[entry.id] ?? entry.amount} onChange={(event) => setRequestAmounts({ ...requestAmounts, [entry.id]: event.target.value })} />
                  </label>
                  <label className="vendor-labeled-field">Mode
                    <select
                      className={field}
                      aria-label={`Payment mode for ${selectedVendor(entry.vendorId)}`}
                      value={requestPaymentDetails[entry.id]?.mode || entry.mode || "cash"}
                      onChange={(event) => setRequestPaymentDetails((current) => ({
                        ...current,
                        [entry.id]: { ...current[entry.id], mode: event.target.value },
                      }))}
                    >
                      <option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option>
                    </select>
                  </label>
                  <label className="vendor-labeled-field vendor-payreq-utr">Reference / UTR
                    <input
                      className={field}
                      aria-label={`Reference / UTR for ${selectedVendor(entry.vendorId)}`}
                      placeholder={requestPaymentDetails[entry.id]?.internalClearing ? "Optional (internal)" : "Required for UPI / bank"}
                      maxLength={200}
                      value={requestPaymentDetails[entry.id]?.reference ?? ""}
                      onChange={(event) => setRequestPaymentDetails((current) => ({
                        ...current,
                        [entry.id]: { ...current[entry.id], reference: event.target.value },
                      }))}
                    />
                  </label>
                </div>
                <div className="vendor-payreq-buttons">
                  <label className="vendor-payreq-check">
                    <input
                      type="checkbox"
                      checked={Boolean(requestPaymentDetails[entry.id]?.internalClearing)}
                      onChange={(event) => setRequestPaymentDetails((current) => ({
                        ...current,
                        [entry.id]: { ...current[entry.id], internalClearing: event.target.checked },
                      }))}
                    />
                    Internal / Cash (no UTR)
                  </label>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    <button type="button" className={`${button} primary vendor-btn-sm`} disabled={decidingPaymentReqId === entry.id} onClick={() => decidePaymentRequest(entry, true)}>
                      {decidingPaymentReqId === entry.id ? "Approving…" : "Approve & Pay"}
                    </button>
                    {(() => {
                      const reqVendor = vendorRows.find((vendor) => vendor.id === entry.vendorId);
                      if (!reqVendor || displayedDue(reqVendor.due) <= 0) return null;
                      return (
                        <button
                          type="button"
                          className={`${button} vendor-btn-sm vendor-btn-green`}
                          disabled={saving || decidingPaymentReqId === entry.id}
                          onClick={() => void payFullDueForVendor(reqVendor, {
                            mode: requestPaymentDetails[entry.id]?.mode || entry.mode || "cash",
                            internalClearing: true,
                            note: `Full due settlement (via request ${entry.date || todayKey()})`,
                          })}
                        >
                          Pay Full Due ({money(displayedDue(reqVendor.due))})
                        </button>
                      );
                    })()}
                    <button type="button" className={`${button} danger vendor-btn-sm`} disabled={decidingPaymentReqId === entry.id} onClick={() => decidePaymentRequest(entry, false)}>
                      {decidingPaymentReqId === entry.id ? "Working…" : "Reject"}
                    </button>
                  </div>
                </div>
              </> : <>
                <strong>{money(entry.approvedAmount ?? entry.amount)}</strong>
                <Status value={entry.status} />
                {entry.invoiceNumber && (
                  <button
                    type="button"
                    className={button}
                    style={{ padding: "4px 8px", fontSize: 10 }}
                    onClick={() => setPaymentInvoiceModal({
                      invoiceNumber: entry.invoiceNumber,
                      vendorName: selectedVendor(entry.vendorId),
                      phone: vendors.find((v) => v.id === entry.vendorId)?.phone || "",
                      date: entry.date || stampDate(entry.createdAt),
                      amount: entry.approvedAmount ?? entry.amount,
                      mode: entry.approvedMode || entry.mode || "cash",
                      reference: entry.reference || "",
                      note: entry.note || "",
                      status: formatPaymentDisplayStatus(entry.status),
                      internalClearing: Boolean(entry.internalClearing),
                    })}
                  >
                    Invoice {entry.invoiceNumber}
                  </button>
                )}
              </>}
            </div>
          </article>
        ))}
        {!allPaymentRequests.length && <div style={{ color: "#8592a7", fontSize: 12 }}>No payment requests match the filters.</div>}
        </>}
      </section>}

      {sectionTab === "ledger" && <section className="vendor-card vendor-ledger-card" style={{ marginTop: 14 }}>
        <div className="vendor-grid vendor-ledger-controls">
          <h2 style={{ fontSize: 16, margin: 0 }}>Vendor Ledger</h2>
          <label className="vendor-labeled-field">Vendor
            <select className={field} aria-label="Ledger vendor" value={ledgerVendorId} onChange={(event) => setLedgerVendorId(event.target.value)}>
              <option value="">Choose vendor</option>{vendorRows.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendorOptionLabel(vendor)}</option>)}
            </select>
          </label>
          <label className="vendor-labeled-field">Month
            <select className={field} aria-label="Ledger month" value={ledgerMonth} onChange={(event) => {
              setLedgerMonth(event.target.value);
              setExpandedLedgerMonth(event.target.value);
              setLedgerFrom("");
              setLedgerTo("");
            }}>
              {ledgerMonths.map((month) => <option key={month} value={month}>{ledgerMonthLabel(month)}</option>)}
            </select>
          </label>
          <label className="vendor-labeled-field">From date
            <input className={field} aria-label="Ledger from date" type="date" value={ledgerFrom} onChange={(event) => setLedgerFrom(event.target.value)} />
          </label>
          <label className="vendor-labeled-field">To date
            <input className={field} aria-label="Ledger to date" type="date" value={ledgerTo} onChange={(event) => setLedgerTo(event.target.value)} />
          </label>
          <label className="vendor-labeled-field">Status
            <select className={field} aria-label="Ledger status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="all">All statuses</option><option value="Received">Received stock</option>
              <option value="Partial">Partial stock</option><option value="Approved">Legacy received stock</option>
              <option value="Paid">Paid payments</option>
              <option value="Awaiting confirmation">Awaiting vendor confirmation</option>
              <option value="Disputed">Disputed payments</option>
            </select>
          </label>
        </div>
        <div style={{ display: "flex", gap: 7, margin: "12px 0" }}>
          {[["daily", "Date-wise"], ["monthly", "Month-wise"]].map(([value, label]) => (
            <button key={value} type="button" className={button} aria-pressed={ledgerView === value}
              onClick={() => setLedgerView(value)}>{label}</button>
          ))}
        </div>
        <div className="vendor-account-metrics vendor-ledger-summary" aria-label="Ledger period summary">
          <div><span>Total Liya</span><strong>{money(ledgerSummary.received)}</strong></div>
          <div><span>Total Diya</span><strong>{money(ledgerSummary.paid)}</strong></div>
          <div>
            <span>Current Due</span><strong>{money(displayedDue(ledgerSummary.due))}</strong>
            {advanceDue(ledgerSummary.due) > 0 && <small>Advance {money(advanceDue(ledgerSummary.due))}</small>}
          </div>
          <div><span>Period</span><strong>{ledgerFrom || ledgerTo ? `${periodFrom} – ${periodTo}` : ledgerMonthLabel(ledgerMonth)}</strong></div>
        </div>
        {ledgerView === "daily" && (
          ledgerVendor
            ? renderLedgerEntries(ledgerData, ledgerVendor.openingDue)
            : <div style={{ color: "#8592a7", padding: "14px 0", fontSize: 12 }}>Choose a vendor to view the ledger.</div>
        )}
        {ledgerView === "monthly" && (ledgerVendor ? (
          <div style={{ marginTop: 10 }}>
            {monthlyLedgerRows.map((row) => {
              const isExpanded = expandedLedgerMonth === row.month;
              const details = ledgerRows.filter((entry) => entry.date.startsWith(row.month)
                && (!(ledgerFrom || ledgerTo) || (entry.date >= periodFrom && entry.date <= periodTo)));
              return (
                <div key={row.month} style={{ borderTop: "1px solid #293448" }}>
                  <button type="button" aria-expanded={isExpanded}
                    onClick={() => {
                      setLedgerMonth(row.month);
                      setExpandedLedgerMonth(isExpanded ? "" : row.month);
                    }}
                    style={{ display: "grid", width: "100%", gridTemplateColumns: "minmax(100px, 1fr) repeat(3, minmax(75px, auto))", gap: 10, alignItems: "center", padding: "11px 4px", border: 0, background: "transparent", color: "#f5f7fb", textAlign: "left", cursor: "pointer" }}>
                    <strong>{ledgerMonthLabel(row.month)}</strong>
                    <span style={{ color: "#ffd09b" }}>Liya +{money(row.received)}</span>
                    <span style={{ color: "#80d6ad" }}>Diya −{money(row.paid)}</span>
                    <strong style={{ color: row.due < 0 ? "#80d6ad" : "#f5f7fb" }}>{row.due < 0 ? `Advance ${money(advanceDue(row.due))}` : `Remaining ${money(row.due)}`}</strong>
                  </button>
                  {isExpanded && renderLedgerEntries(details, ledgerVendor.openingDue)}
                </div>
              );
            })}
            {!monthlyLedgerRows.length && <div style={{ color: "#8592a7", padding: "14px 0", fontSize: 12 }}>No ledger months match this range.</div>}
          </div>
        ) : <div style={{ color: "#8592a7", padding: "14px 0", fontSize: 12 }}>Choose a vendor to view monthly balances.</div>)}
      </section>}

      {sectionTab === "ledger" && <section className="vendor-card vendor-history-section" style={{ marginTop: 14 }}>
        <h2 style={{ fontSize: 16, marginBottom: 8 }}>Payment history</h2>
        <div className="vendor-payment-history-mobile">
          {filteredPayments.map((payment) => (
            <article key={payment.id} className="vendor-payment-history-card">
              <div className="vendor-payment-history-heading">
                <strong>{selectedVendor(payment.vendorId)}</strong>
                <Status value={paymentStatusLabel(payment)} />
              </div>
              <div className="vendor-payment-history-meta">
                <span>{payment.date || stampDate(payment.createdAt)} · {String(payment.mode || "cash").toUpperCase()}{payment.reference ? ` · Ref ${payment.reference}` : ""}{payment.note ? ` · ${payment.note}` : ""}</span>
                <strong>{money(payment.amount)}</strong>
              </div>
              <div className="vendor-payment-history-actions" style={{ flexWrap: "wrap" }}>
                {payment.invoiceNumber && (
                  <button
                    type="button"
                    className={button}
                    onClick={() => setPaymentInvoiceModal({
                      invoiceNumber: payment.invoiceNumber,
                      vendorName: selectedVendor(payment.vendorId),
                      phone: vendors.find((vendor) => vendor.id === payment.vendorId)?.phone || "",
                      date: payment.date || stampDate(payment.createdAt),
                      amount: payment.amount,
                      mode: payment.mode || "cash",
                      reference: payment.reference || "",
                      note: payment.note || "",
                      status: paymentStatusLabel(payment),
                      internalClearing: Boolean(payment.internalClearing),
                    })}
                  >
                    Invoice {payment.invoiceNumber}
                  </button>
                )}
                {canManageVendorAccess && <VendorReceiptButton
                  vendorName={selectedVendor(payment.vendorId)}
                  phone={vendors.find((vendor) => vendor.id === payment.vendorId)?.phone}
                  className={button}
                  receipt={{ kind: "Payment", date: payment.date || stampDate(payment.createdAt), amount: payment.amount, mode: payment.mode, reference: payment.reference, note: payment.note }}
                />}
                <button type="button" className={button} onClick={() => setPaymentEditor({ ...payment, date: payment.date || todayKey(), mode: payment.mode || "cash", note: payment.note || "", reference: payment.reference || "" })}>Edit</button>
                <button type="button" className={`${button} danger`} onClick={() => removePayment(payment)}>Delete</button>
              </div>
            </article>
          ))}
          {!filteredPayments.length && <div style={{ color: "#8592a7", padding: "12px 0", fontSize: 12 }}>No payments match the filters.</div>}
        </div>
        <div className="vendor-payment-history-table">
          <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 620, textAlign: "left", fontSize: 11 }}>
          <thead><tr style={{ color: "#8592a7" }}>{["Date", "Vendor", "Mode / reference", "Amount", "Actions"].map((heading) => <th key={heading} style={{ padding: "9px 8px", borderBottom: "1px solid #30394c" }}>{heading}</th>)}</tr></thead>
          <tbody>{filteredPayments.map((payment) => (
            <tr key={payment.id} style={{ borderTop: "1px solid #293448" }}>
              <td style={{ padding: "10px 8px", whiteSpace: "nowrap" }}>{payment.date || stampDate(payment.createdAt)}</td>
              <td style={{ padding: "10px 8px", fontWeight: 750 }}>{selectedVendor(payment.vendorId)}</td>
              <td style={{ padding: "10px 8px", color: "#9ba8ba" }}>{String(payment.mode || "cash").toUpperCase()} · {payment.note || "Payment"}{payment.reference ? ` · ${payment.reference}` : ""}<div><Status value={paymentStatusLabel(payment)} /></div></td>
              <td style={{ padding: "10px 8px", color: confirmedPaymentIds.has(payment.id) ? "#80d6ad" : "#ffd09b", fontFamily: "monospace", whiteSpace: "nowrap" }}>{money(payment.amount)}</td>
              <td style={{ padding: "10px 8px", whiteSpace: "nowrap" }}>
                {payment.invoiceNumber && (
                  <button
                    type="button"
                    className={button}
                    onClick={() => setPaymentInvoiceModal({
                      invoiceNumber: payment.invoiceNumber,
                      vendorName: selectedVendor(payment.vendorId),
                      phone: vendors.find((vendor) => vendor.id === payment.vendorId)?.phone || "",
                      date: payment.date || stampDate(payment.createdAt),
                      amount: payment.amount,
                      mode: payment.mode || "cash",
                      reference: payment.reference || "",
                      note: payment.note || "",
                      status: paymentStatusLabel(payment),
                      internalClearing: Boolean(payment.internalClearing),
                    })}
                  >
                    Invoice
                  </button>
                )}{" "}
                {canManageVendorAccess && <VendorReceiptButton
                  vendorName={selectedVendor(payment.vendorId)}
                  phone={vendors.find((vendor) => vendor.id === payment.vendorId)?.phone}
                  className={button}
                  receipt={{ kind: "Payment", date: payment.date || stampDate(payment.createdAt), amount: payment.amount, mode: payment.mode, reference: payment.reference, note: payment.note }}
                />}
                <button type="button" className={button} onClick={() => setPaymentEditor({ ...payment, date: payment.date || todayKey(), mode: payment.mode || "cash", note: payment.note || "", reference: payment.reference || "" })}>Edit</button>{" "}<button type="button" className={`${button} danger`} onClick={() => removePayment(payment)}>Delete</button>
              </td>
            </tr>
          ))}
          </tbody>
        </table>
          </div>
        {!filteredPayments.length && <div style={{ color: "#8592a7", padding: "12px 0", fontSize: 12 }}>No payments match the filters.</div>}
        </div>
      </section>}

      {drawerVendor && (
        <div className="vendor-drawer-overlay" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setDrawerVendorId("");
        }}>
          <aside className="vendor-drawer" aria-label={`${formatVendorName(drawerVendor.name)} details`} onMouseDown={(event) => event.stopPropagation()}>
            <header className="vendor-drawer-header">
              <div>
                <h2>{formatVendorName(drawerVendor.name)}</h2>
                <p>{drawerVendor.category} · {drawerVendor.phone ? `+91 ${drawerVendor.phone}` : "No login phone"}</p>
                <div style={{ marginTop: 4, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <DueWarningBadge dueStatus={drawerVendor.dueStatus} />
                  {drawerVendor.dueStatus?.dueDate && drawerVendor.due > 0 && (
                    <span style={{ fontSize: 10, color: "#9ba8ba" }}>Due {drawerVendor.dueStatus.dueDate}</span>
                  )}
                </div>
              </div>
              <button type="button" className={button} aria-label="Close vendor drawer" onClick={() => setDrawerVendorId("")}>×</button>
            </header>
            <nav className="vendor-drawer-tabs" aria-label="Vendor details">
              {["Ledger", "Stock", "Today", "Settings"].map((tab) => (
                <button key={tab} type="button" className={`${button} ${drawerTab === tab ? "primary" : ""}`}
                  aria-current={drawerTab === tab ? "page" : undefined} onClick={() => setDrawerTab(tab)}>{tab}</button>
              ))}
            </nav>
            <div className="vendor-drawer-content">
              {drawerTab === "Ledger" && <>
                <div className="vendor-drawer-summary">
                  <button type="button" onClick={() => setDrawerTab("Ledger")}><span>Current Due</span><strong>{money(displayedDue(drawerVendor.due))}</strong>
                    {advanceDue(drawerVendor.due) > 0 && <small style={{ display: "block", color: "#ffd09b", fontSize: 9, marginTop: 2 }}>Advance {money(advanceDue(drawerVendor.due))}</small>}
                  </button>
                  <button type="button" onClick={() => setDrawerTab("Stock")}><span>Expected due</span><strong>{money(drawerVendor.expectedDue)}</strong>
                    <small>Received stock {money(drawerVendor.receivedStock)}</small>
                  </button>
                  <button type="button" onClick={() => { setVendorId(drawerVendor.id); setSectionTab("payments"); setDrawerVendorId(""); }}><span>Payments</span><strong>{money(drawerVendor.paid)}</strong></button>
                </div>
                <CreditLimitMeter creditStatus={drawerVendor.creditStatus} />
                {displayedDue(drawerVendor.due) > 0 && (
                  <div style={{ marginTop: 10, display: "flex", justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      className={`${button} primary`}
                      disabled={saving}
                      onClick={() => void payFullDueForVendor(drawerVendor)}
                    >
                      Pay Full Due ({money(displayedDue(drawerVendor.due))})
                    </button>
                  </div>
                )}
                <div className="vendor-drawer-list">
                  <div className="vendor-drawer-list-heading">
                    <h3>Ledger</h3>
                    <button type="button" className={`${button} vendor-whatsapp-statement`}
                      onClick={() => shareVendorStatement(drawerVendor, drawerLedger)}>WhatsApp Statement</button>
                  </div>
                  {(() => {
                    const filteredDrawerEntries = drawerLedger.filter((entry) => (!dateFrom || entry.date >= dateFrom) && (!dateTo || entry.date <= dateTo));
                    if (!filteredDrawerEntries.length) return <p className="vendor-drawer-empty">No ledger entries.</p>;
                    const drawerOpening = openingBalanceForLedgerSlice(filteredDrawerEntries, drawerVendor.openingDue);
                    return (
                      <>
                        <div className="vendor-drawer-list-row" style={{ opacity: 0.85 }}>
                          <div><strong>Opening Balance</strong><small>Before shown entries</small></div>
                          <strong>{remainingBalanceLabel(drawerOpening)}</strong>
                        </div>
                        {filteredDrawerEntries.map((entry) => {
                          const isUnconfirmedPayment = entry.kind === "payment" && Number(entry.delta) === 0;
                          const amountColor = isUnconfirmedPayment ? "#9ba8ba" : entry.delta < 0 ? "#80d6ad" : "#ffd09b";
                          return (
                            <div className="vendor-drawer-list-row" key={`${entry.kind}-${entry.id}`}>
                              <div>
                                <strong>{entry.description} <Status value={entry.kind === "payment" ? entry.paymentStatus : getVendorRequirementStatus(entry)} /></strong>
                                <small>{entry.date} · {entry.kind === "payment" ? String(entry.mode || "payment").toUpperCase() : "Stock"}{entry.note ? ` · ${entry.note}` : ""}{isUnconfirmedPayment ? " · Not deducted" : ""}</small>
                              </div>
                              <div style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                                <strong style={{ color: amountColor, fontFamily: "monospace", display: "block" }}>{formatLedgerDelta(entry)}</strong>
                                <small style={{ color: entry.balance < 0 ? "#80d6ad" : "#9ba8ba" }}>{remainingBalanceLabel(entry.balance)}</small>
                              </div>
                            </div>
                          );
                        })}
                      </>
                    );
                  })()}
                </div>
              </>}
              {drawerTab === "Stock" && <div className="vendor-drawer-list">
                <h3>Expected due · {money(drawerExpectedDue)}</h3>
                {drawerRequirements.filter((entry) => entry.receiptRequired === true
                  && ["Approved", "Partial"].includes(entry.status))
                  .sort((a, b) => stampDate(b.date || b.createdAt).localeCompare(stampDate(a.date || a.createdAt)))
                  .map((entry) => (
                    <div className="vendor-drawer-list-row vendor-approved-stock-row" key={`expected-${entry.id}`}>
                      <div><strong>{(entry.items || []).map((item) => `${item.name} x ${item.quantity} ${item.unit || ""}`).join(" · ")}</strong>
                        <small>{entry.date || stampDate(entry.createdAt)} · {entry.status}{entry.note ? ` · ${entry.note}` : ""}</small>
                      </div>
                      <strong>{money(calculateVendorExpectedDue([entry]))}</strong>
                    </div>
                  ))}
                {drawerExpectedDue === 0 && <p className="vendor-drawer-empty">No expected stock due.</p>}
                <h3>Received stock · {money(drawerVendor.receivedStock)}</h3>
                {drawerReceivedRequirements
                  .sort((a, b) => stampDate(b.receivedDate || b.date || b.createdAt)
                    .localeCompare(stampDate(a.receivedDate || a.date || a.createdAt)))
                  .map((entry) => (
                    <div className="vendor-drawer-list-row vendor-approved-stock-row" key={`received-${entry.id}`}>
                      <div><strong>{((entry.receivedItems || entry.items) || []).map((item) =>
                        `${item.name} x ${item.quantity} ${item.unit || ""}`).join(" · ")}</strong>
                        <small>{entry.receivedDate || entry.date || stampDate(entry.receivedAt || entry.createdAt)} · {getVendorRequirementStatus(entry)}{entry.receivedNote ? ` · ${entry.receivedNote}` : entry.note ? ` · ${entry.note}` : ""}</small>
                        {entry.photo?.dataUrl && <img className="vendor-message-photo" src={entry.photo.dataUrl} alt="Received stock bill or slip" />}
                      </div>
                      <strong>{money(entry.receivedAmount ?? entry.amount)}</strong>
                    </div>
                  ))}
                {!drawerReceivedRequirements.length && <p className="vendor-drawer-empty">No received stock entries.</p>}
              </div>}
              {drawerTab === "Today" && <>
                <label className="vendor-today-date">Date
                  <input className={field} type="date" value={todayDate} onChange={(event) => setTodayDate(event.target.value)} />
                </label>
                <div className="vendor-drawer-summary vendor-drawer-summary-single">
                  <div><span>Today's Due</span><strong>{money(getVendorTodayDue(drawerVendor.id, todayDate))}</strong>
                    <small>Expected due {money(todayDrawerExpectedDue)}</small>
                  </div>
                </div>
                <div className="vendor-drawer-list">
                  <h3>Stock requirements</h3>
                  {todayDrawerRequirements.map((entry) => (
                      <div className="vendor-drawer-list-row" key={entry.id}>
                        <div><strong>{((entry.receivedItems || entry.items) || []).map((item) => `${item.name} x ${item.quantity} ${item.unit || ""}`).join(" · ")}</strong>
                          <small>{entry.receivedDate || entry.date || stampDate(entry.createdAt)} · {entry.note || "Stock requirement"}</small></div>
                        <div><strong>{entry.receiptRequired === true && ["Approved", "Partial"].includes(entry.status)
                          ? `Expected ${money(calculateVendorExpectedDue([entry]))}`
                          : getReceivedVendorRequirements([entry]).length
                            ? `Received ${money(calculateVendorReceivedStockTotal([entry]))}`
                            : `Requested ${money(entry.amount)}`}</strong><Status value={getVendorRequirementStatus(entry)} /></div>
                      </div>
                    ))}
                  {expenses.filter((entry) => entry.vendorId === drawerVendor.id
                    && stampDate(entry.date || entry.createdAt) === todayDate)
                    .map((entry) => (
                      <div className="vendor-drawer-list-row" key={`expense-${entry.id}`}>
                        <div><strong>{entry.note || entry.description || "Credit bill"}</strong><small>{stampDate(entry.date || entry.createdAt)} · Bill</small></div>
                        <strong>{money(entry.amount)}</strong>
                      </div>
                    ))}
                  {todayDrawerPayments.map((entry) => (
                      <div className="vendor-drawer-list-row" key={`payment-${entry.id}`}>
                        <div><strong>{entry.note || "Payment"}</strong><small>{stampDate(entry.date || entry.createdAt)} · {String(entry.mode || "payment").toUpperCase()} · {paymentStatusLabel(entry)}</small></div>
                        <strong className={todayDrawerConfirmedPaymentIds.has(entry.id) ? "vendor-payment-amount" : ""}>{todayDrawerConfirmedPaymentIds.has(entry.id) ? "−" : ""}{money(entry.amount)}</strong>
                      </div>
                  ))}
                  {!todayDrawerRequirements.length
                    && !expenses.some((entry) => entry.vendorId === drawerVendor.id && stampDate(entry.date || entry.createdAt) === todayDate)
                    && !payments.some((entry) => entry.vendorId === drawerVendor.id && stampDate(entry.date || entry.createdAt) === todayDate)
                    && <p className="vendor-drawer-empty">No transactions for this date.</p>}
                </div>
              </>}
              {drawerTab === "Settings" && <div className="vendor-drawer-settings">
                <div className="vendor-drawer-setting-row">
                  <div><strong>Account status</strong><small>{drawerVendor.active === false ? "Inactive" : "Active"}</small></div>
                  <button type="button" className={`${button} ${drawerVendor.active === false ? "primary" : "danger"}`}
                    onClick={() => toggleVendorActive(drawerVendor)}>{drawerVendor.active === false ? "Activate" : "Deactivate"}</button>
                </div>
                <div className="vendor-drawer-setting-row">
                  <div><strong>Vendor account</strong><small>Edit name, category, phone, or opening due</small></div>
                  <button type="button" className={button} onClick={() => editAccount(drawerVendor)}>Edit account</button>
                </div>
                <div className="vendor-drawer-setting-row">
                  <div><strong>SMS OTP</strong><small>{drawerVendor.loginEnabled === true ? "Phone login enabled" : "Phone login disabled"}</small></div>
                  {canManageVendorAccess
                    ? <button type="button" className={`${button} ${drawerVendor.loginEnabled === true ? "danger" : "primary"}`}
                      onClick={() => toggleAccount(drawerVendor)}
                      disabled={loginAccessBusyVendorId === drawerVendor.id
                        || (drawerVendor.loginEnabled !== true && (!drawerVendor.phone || drawerVendor.active === false))}>
                      {loginAccessBusyVendorId === drawerVendor.id ? "Saving…" : drawerVendor.loginEnabled === true ? "Disable phone login" : "Enable phone login"}
                    </button>
                    : <span className="vendor-status">Admin, Owner, or Manager</span>}
                </div>
                <button type="button" className={button} onClick={() => setDrawerTab("Ledger")}>View ledger</button>
              </div>}
            </div>
          </aside>
        </div>
      )}

      {accountOpen && (
        <div role="presentation" onClick={(event) => { if (event.target === event.currentTarget) { setAccountOpen(false); setEditingVendor(""); } }}
          style={{ position: "fixed", inset: 0, zIndex: 300, display: "grid", placeItems: "center", padding: 16, background: "rgba(0,0,0,.72)" }}>
          <form role="dialog" aria-modal="true" aria-labelledby="vendor-account-modal-title" className="vendor-card" onSubmit={saveAccount} style={{ width: "min(100%, 520px)" }}>
            <h2 id="vendor-account-modal-title" style={{ fontSize: 18, marginBottom: 14 }}>{editingVendor ? "Edit vendor account" : "Add vendor account"}</h2>
            <div style={{ display: "grid", gap: 10 }}>
              <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Vendor name
                <input className={field} maxLength={100} value={account.name} onChange={(event) => setAccount({ ...account, name: event.target.value })} required />
              </label>
              <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Category
                <select className={field} value={account.category} onChange={(event) => setAccount({ ...account, category: event.target.value, customCategory: "" })} required>
                  {categories.map((category) => <option key={category} value={category}>{category}</option>)}
                  <option value="__custom__">+ Add custom category</option>
                </select>
              </label>
              {account.category === "__custom__" && <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Custom category
                <input className={field} maxLength={80} value={account.customCategory} onChange={(event) => setAccount({ ...account, customCategory: event.target.value })} placeholder="Enter category name" required />
              </label>}
              <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Registered phone
                <input className={field} inputMode="tel" value={account.phone} disabled={Boolean(editingVendor) && !canManageVendorAccess} onChange={(event) => setAccount({ ...account, phone: event.target.value })} placeholder="10-digit phone number for SMS verification" />
              </label>
              <div style={{ padding: 12, border: "1px solid #30394c", borderRadius: 12, background: "#101827", color: "#9ba8ba", fontSize: 11, lineHeight: 1.5 }}>
                Vendor access uses Firebase Phone Authentication. Enable or disable SMS login from the vendor account card after saving a valid phone number.
              </div>
              <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Opening due carried from Reports
                <input className={field} type="number" min="0" step="0.01" value={account.openingDue} onChange={(event) => setAccount({ ...account, openingDue: event.target.value })} />
              </label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Credit limit (₹, optional)
                  <input className={field} type="number" min="0" step="0.01" placeholder="e.g. 25000" value={account.creditLimit ?? ""} onChange={(event) => setAccount({ ...account, creditLimit: event.target.value })} />
                </label>
                <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Credit term (days, optional)
                  <input className={field} type="number" min="0" max="365" step="1" placeholder="e.g. 15" value={account.creditTermDays ?? ""} onChange={(event) => setAccount({ ...account, creditTermDays: event.target.value })} />
                </label>
              </div>
              <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Next due date (optional reminder)
                <input className={field} type="date" value={account.nextDueDate ?? ""} onChange={(event) => setAccount({ ...account, nextDueDate: event.target.value })} />
              </label>
            </div>
            <p style={{ color: "#8592a7", fontSize: 11, lineHeight: 1.5, margin: "12px 0" }}>Changing an existing opening balance requires confirmation. Legacy credit bills and payments remain unchanged.</p>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="submit" className={`${button} primary`} disabled={saving}>{saving ? "Saving…" : editingVendor ? "Save changes" : "Create account"}</button>
              <button type="button" className={button} onClick={() => { setAccountOpen(false); setEditingVendor(""); }}>Cancel</button>
            </div>
          </form>
        </div>
      )}

      {requirementEditor && (
        <div role="presentation" className="vendor-modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget && !requirementEditorSaving) setRequirementEditor(null); }}>
          <form role="dialog" aria-modal="true" aria-labelledby="vendor-requirement-edit-title" className="vendor-card vendor-modal-panel" onSubmit={saveRequirementRates}>
            <div className="vendor-modal-header">
              <div>
                <span className="vendor-eyebrow">{requirementEditor.syncedToInventory === true ? "EDIT RECEIVED STOCK" : "EDIT STOCK REQUIREMENT"}</span>
                <h2 id="vendor-requirement-edit-title" style={{ fontSize: 18, margin: "2px 0 0" }}>
                  {selectedVendor(requirementEditor.vendorId)} · {requirementEditor.category}
                </h2>
                <p style={{ color: "var(--vendor-muted)", fontSize: 12, margin: "4px 0 0" }}>
                  {requirementEditor.syncedToInventory === true
                    ? "Saving updates Inventory, Saman & Vendor Due automatically (delta-adjusted, no double count)."
                    : "Edit item names, quantities, units, or rates anytime."}
                </p>
              </div>
              <button type="button" className={`${button} vendor-btn-sm`} disabled={requirementEditorSaving} aria-label="Close editor" onClick={() => setRequirementEditor(null)}>×</button>
            </div>
            <div className="vendor-editor-list">
              {requirementEditor.items.map((item, index) => {
                const savedRate = findVendorRate(vendorRates, requirementEditor.vendorId, item.name);
                const otherRate = findOtherVendorRate(vendorRates, requirementEditor.vendorId, item.name);
                const invInfo = getUnitMismatchInfo(item, inventoryItems);
                const updateRow = (patch) => setRequirementEditor((prev) => ({
                  ...prev,
                  items: prev.items.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row),
                }));
                return (
                  <div key={`${requirementEditor.id}-${index}`} className={`vendor-editor-row${invInfo.mismatch && item.unitAction === "auto" ? " is-mismatch" : ""}`}>
                    <div className="vendor-editor-grid">
                      <label className="vendor-labeled-field">Item
                        <input className={field} aria-label={`Requirement item ${index + 1}`} maxLength={100} value={item.name}
                          onChange={(event) => updateRow({ name: event.target.value })} />
                      </label>
                      <label className="vendor-labeled-field">Qty
                        <input className={field} aria-label={`Quantity ${index + 1}`} type="number" min="0.01" step="0.01" value={item.quantity}
                          onChange={(event) => updateRow({ quantity: event.target.value })} />
                      </label>
                      <label className="vendor-labeled-field">Unit
                        <input className={field} list="vendor-standard-units" aria-label={`Unit ${index + 1}`} maxLength={20} value={item.unit}
                          onChange={(event) => {
                            const nextUnit = event.target.value;
                            const hasRate = String(item.unitPrice ?? "").trim() !== "";
                            updateRow({
                              unit: nextUnit,
                              unitAction: "auto",
                              rateUnit: smartRateUnitOnUnitChange(nextUnit, item.unit, item.rateUnit || item.unit, hasRate),
                            });
                          }} />
                      </label>
                      <label className="vendor-labeled-field">Rate (₹)
                        <input className={field} aria-label={`Unit rate ${index + 1}`} type="number" min="0" step="0.01" value={item.unitPrice}
                          placeholder={!savedRate && otherRate ? `Other: ${otherRate.rate}` : "Optional"}
                          onChange={(event) => updateRow({ unitPrice: event.target.value })} />
                      </label>
                      <label className="vendor-labeled-field">Rate Unit
                        <input className={field} list="vendor-standard-units" aria-label={`Rate unit ${index + 1}`} maxLength={20} value={item.rateUnit || item.unit}
                          onChange={(event) => updateRow({ rateUnit: event.target.value })} />
                      </label>
                      <div className="vendor-editor-total">
                        <small>Total</small>
                        <strong>{money(calculateRateTotal(item.quantity, item.unit, item.unitPrice, item.rateUnit || item.unit) ?? ((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0)))}</strong>
                      </div>
                      {requirementEditor.items.length > 1 && (
                        <button type="button" className={`${button} danger vendor-btn-sm vendor-editor-remove`} aria-label={`Remove item ${index + 1}`}
                          onClick={() => setRequirementEditor((prev) => ({ ...prev, items: prev.items.filter((_, rowIndex) => rowIndex !== index) }))}>×</button>
                      )}
                    </div>
                    <div className="vendor-editor-meta">
                      {savedRate && <span>{lastRateLabel(savedRate)}</span>}
                      {savedRate && <RateSpikeBadge currentRate={item.unitPrice} lastRate={savedRate.rate} currentUnit={item.rateUnit || item.unit} lastUnit={savedRate.rateUnit} />}
                      {!savedRate && otherRate && <button type="button" className="vendor-inline-fix-btn"
                        onClick={() => updateRow({ unitPrice: String(otherRate.rate), rateUnit: otherRate.rateUnit })}>Use other vendor rate</button>}
                      {savedRate && rateDiffersByMoreThanThirtyPercent(item.unitPrice, savedRate.rate)
                        && <span style={{ color: "#fdba74" }}>Rate pichhli baar se alag hai</span>}
                    </div>
                    {(() => {
                      const suspect = detectSuspectRateUnit(item);
                      if (!suspect.suspect) return null;
                      return (
                        <div className="vendor-unit-banner is-warn">
                          <span>
                            ⚠ <strong>₹{item.unitPrice} / {suspect.currentRateUnit}</strong> = <strong>{money(suspect.currentTotal)}</strong>!
                            Did you mean <strong>/{suspect.suggestedRateUnit}</strong> ({money(suspect.suggestedTotal)})?
                          </span>
                          <button type="button" className="vendor-inline-fix-btn"
                            onClick={() => updateRow({ rateUnit: suspect.suggestedRateUnit })}>
                            Fix → /{suspect.suggestedRateUnit} ({money(suspect.suggestedTotal)})
                          </button>
                        </div>
                      );
                    })()}
                    {invInfo.matched && (
                      <div className={`vendor-unit-banner${invInfo.mismatch && item.unitAction === "auto" ? " is-warn" : ""}`}>
                        <span>
                          Inventory uses <strong>{invInfo.inventoryUnit}</strong>
                          {invInfo.mismatch && item.unitAction === "auto" && ` · entered "${item.unit}"`}
                          {item.unitAction === "use-inventory-unit" && ` · Will save as ${invInfo.inventoryUnit}`}
                          {item.unitAction === "update-inventory-unit" && ` · Will update Inventory unit → ${item.unit}`}
                        </span>
                        {invInfo.mismatch && (
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            <button type="button" className="vendor-inline-fix-btn"
                              onClick={() => updateRow({ unit: invInfo.inventoryUnit, rateUnit: invInfo.inventoryUnit, unitAction: "use-inventory-unit" })}>
                              Use {invInfo.inventoryUnit}
                            </button>
                            <button type="button" className="vendor-inline-fix-btn is-alt"
                              onClick={() => updateRow({ unitAction: "update-inventory-unit" })}>
                              Update Inventory → {item.unit}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <button type="button" className={`${button} vendor-btn-sm`} style={{ marginTop: 10 }}
              onClick={() => setRequirementEditor((prev) => ({
                ...prev,
                items: [...prev.items, { name: "", quantity: "1", unit: "kg", rateUnit: "kg", unitPrice: "", unitAction: "auto" }],
              }))}>
              + Add item
            </button>
            <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
              {requirementEditor.syncedToInventory === true && (
                <label className="vendor-labeled-field">Final Bill Amount Override (₹, optional)
                  <input className={field} type="number" min="0" step="0.01" placeholder="Leave blank to use item total"
                    value={requirementEditor.billAmount ?? ""}
                    onChange={(event) => setRequirementEditor((prev) => ({ ...prev, billAmount: event.target.value }))} />
                </label>
              )}
              <label className="vendor-labeled-field">Note
                <textarea className={field} maxLength={500} rows={2} value={requirementEditor.note || ""}
                  onChange={(event) => setRequirementEditor((prev) => ({ ...prev, note: event.target.value }))} />
              </label>
            </div>
            <div className="vendor-modal-total-row">
              <span>Updated total</span>
              <strong>{money(requirementEditor.billAmount && String(requirementEditor.billAmount).trim() !== ""
                ? Number(requirementEditor.billAmount)
                : requirementEditor.items.reduce((sum, item) =>
                  sum + (calculateRateTotal(item.quantity, item.unit, item.unitPrice, item.rateUnit || item.unit) ?? ((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0))), 0))}</strong>
            </div>
            <label style={{ display: "flex", gap: 7, alignItems: "center", color: "#c4ccda", fontSize: 11, marginBottom: 14 }}>
              <input type="checkbox" checked={requirementEditor.free} onChange={(event) => setRequirementEditor({ ...requirementEditor, free: event.target.checked })} />
              Mark requirement free / zero cost
            </label>
            <div className="vendor-modal-actions">
              <button type="submit" className={`${button} primary`} disabled={requirementEditorSaving}>
                {requirementEditorSaving ? "Saving…" : requirementEditor.syncedToInventory === true ? "Save & Update Inventory" : "Save changes"}
              </button>
              <button type="button" className={button} disabled={requirementEditorSaving} onClick={() => setRequirementEditor(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}

      {directApproveEditor && (
        <div role="presentation" className="vendor-modal-backdrop" onClick={(event) => {
          if (event.target === event.currentTarget && !directApproveSaving) setDirectApproveEditor(null);
        }}>
          <form role="dialog" aria-modal="true" aria-labelledby="vendor-direct-approve-title" className="vendor-card vendor-modal-panel" onSubmit={confirmDirectApprove}>
            <div className="vendor-modal-header">
              <div>
                <span className="vendor-eyebrow">REVIEW &amp; APPROVE VENDOR STOCK</span>
                <h2 id="vendor-direct-approve-title" style={{ fontSize: 18, margin: "2px 0 0" }}>
                  {selectedVendor(directApproveEditor.entry.vendorId)}
                </h2>
                <p style={{ color: "var(--vendor-muted)", fontSize: 12, margin: "4px 0 0" }}>
                  Check qty, unit &amp; rate before adding to inventory. Unit mismatch can be fixed in 1 click.
                </p>
              </div>
              <button type="button" className={`${button} vendor-btn-sm`} disabled={directApproveSaving} aria-label="Close review" onClick={() => setDirectApproveEditor(null)}>×</button>
            </div>
            <div className="vendor-editor-list">
              {directApproveEditor.items.map((item, index) => {
                const invInfo = getUnitMismatchInfo(item, inventoryItems);
                const updateRow = (patch) => setDirectApproveEditor((prev) => ({
                  ...prev,
                  items: prev.items.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row),
                }));
                return (
                  <div key={`da-${index}`} className={`vendor-editor-row${invInfo.mismatch && item.unitAction === "auto" ? " is-mismatch" : ""}`}>
                    <div className="vendor-editor-grid">
                      <label className="vendor-labeled-field">Item
                        <input className={field} maxLength={100} value={item.name}
                          onChange={(event) => updateRow({ name: event.target.value })} />
                      </label>
                      <label className="vendor-labeled-field">Qty
                        <input className={field} type="number" min="0.01" step="0.01" value={item.quantity}
                          onChange={(event) => updateRow({ quantity: event.target.value })} />
                      </label>
                      <label className="vendor-labeled-field">Unit
                        <input className={field} list="vendor-standard-units" maxLength={20} value={item.unit}
                          onChange={(event) => {
                            const nextUnit = event.target.value;
                            const hasRate = String(item.unitPrice ?? "").trim() !== "";
                            updateRow({
                              unit: nextUnit,
                              unitAction: "auto",
                              rateUnit: smartRateUnitOnUnitChange(nextUnit, item.unit, item.rateUnit || item.unit, hasRate),
                            });
                          }} />
                      </label>
                      <label className="vendor-labeled-field">Rate (₹ opt)
                        <input className={field} type="number" min="0" step="0.01" placeholder="Optional" value={item.unitPrice}
                          onChange={(event) => updateRow({ unitPrice: event.target.value })} />
                      </label>
                      <label className="vendor-labeled-field">Rate Unit
                        <input className={field} list="vendor-standard-units" maxLength={20} value={item.rateUnit || item.unit}
                          onChange={(event) => updateRow({ rateUnit: event.target.value })} />
                      </label>
                      <div className="vendor-editor-total">
                        <small>Total</small>
                        <strong>{money(calculateRateTotal(item.quantity, item.unit, item.unitPrice, item.rateUnit || item.unit) ?? ((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0)))}</strong>
                      </div>
                      {directApproveEditor.items.length > 1 && (
                        <button type="button" className={`${button} danger vendor-btn-sm vendor-editor-remove`} aria-label={`Remove item ${index + 1}`}
                          onClick={() => setDirectApproveEditor((prev) => ({ ...prev, items: prev.items.filter((_, rowIndex) => rowIndex !== index) }))}>×</button>
                      )}
                    </div>
                    {invInfo.matched ? (
                      <div className={`vendor-unit-banner${invInfo.mismatch && item.unitAction === "auto" ? " is-warn" : ""}`}>
                        <span>
                          {invInfo.mismatch && item.unitAction === "auto"
                            ? <>⚠ Vendor sent <strong>{item.unit}</strong>, Inventory uses <strong>{invInfo.inventoryUnit}</strong>!</>
                            : item.unitAction === "update-inventory-unit"
                              ? <>✓ Will update Inventory unit to <strong>{item.unit}</strong></>
                              : <>✓ Inventory unit matches: <strong>{invInfo.inventoryUnit}</strong></>}
                        </span>
                        {invInfo.mismatch && (
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            <button type="button" className="vendor-inline-fix-btn"
                              onClick={() => updateRow({ unit: invInfo.inventoryUnit, rateUnit: invInfo.inventoryUnit, unitAction: "use-inventory-unit" })}>
                              Use {invInfo.inventoryUnit}
                            </button>
                            <button type="button" className="vendor-inline-fix-btn is-alt"
                              onClick={() => updateRow({ unitAction: "update-inventory-unit" })}>
                              Update Inventory → {item.unit}
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="vendor-unit-banner">
                        <span>New item — will be added to Inventory as <strong>{item.unit || "—"}</strong></span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <button type="button" className={`${button} vendor-btn-sm`} style={{ marginTop: 10 }}
              onClick={() => setDirectApproveEditor((prev) => ({
                ...prev,
                items: [...prev.items, { name: "", quantity: "1", unit: "kg", rateUnit: "kg", unitPrice: "", unitAction: "auto" }],
              }))}>
              + Add item
            </button>
            <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
              <label className="vendor-labeled-field">Bill amount override (₹, optional)
                <input className={field} type="number" min="0" step="0.01" placeholder="Leave blank to sum items"
                  value={directApproveEditor.billAmount}
                  onChange={(event) => setDirectApproveEditor((prev) => ({ ...prev, billAmount: event.target.value }))} />
              </label>
              <label className="vendor-labeled-field">Note
                <textarea className={field} maxLength={500} rows={2} value={directApproveEditor.note}
                  onChange={(event) => setDirectApproveEditor((prev) => ({ ...prev, note: event.target.value }))} />
              </label>
            </div>
            <div className="vendor-modal-total-row">
              <span>Amount to add to Vendor Due</span>
              <strong>{money(String(directApproveEditor.billAmount || "").trim() !== ""
                ? Number(directApproveEditor.billAmount)
                : directApproveEditor.items.reduce((sum, item) =>
                  sum + (calculateRateTotal(item.quantity, item.unit, item.unitPrice, item.rateUnit || item.unit) ?? ((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0))), 0))}</strong>
            </div>
            <div className="vendor-modal-actions">
              <button type="submit" className={`${button} primary vendor-btn-green`} disabled={directApproveSaving}>
                {directApproveSaving ? "Approving & Syncing…" : "Approve & Sync to Inventory"}
              </button>
              <button type="button" className={button} disabled={directApproveSaving} onClick={() => setDirectApproveEditor(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}

      {receiptEditor && (
        <div role="presentation" className="vendor-modal-backdrop" onClick={(event) => {
          if (event.target === event.currentTarget && !receiptSaving) setReceiptEditor(null);
        }}>
          <form role="dialog" aria-modal="true" aria-labelledby="vendor-receipt-title" className="vendor-card vendor-modal-panel"
            onSubmit={saveRequirementReceipt}>
            <div className="vendor-modal-header">
              <div>
                <span className="vendor-eyebrow">RECORD RECEIVED STOCK</span>
                <h2 id="vendor-receipt-title" style={{ fontSize: 18, margin: "2px 0 0" }}>{selectedVendor(receiptEditor.vendorId)}</h2>
                <p style={{ color: "var(--vendor-muted)", fontSize: 12, margin: "4px 0 0" }}>
                  Edit received qty, unit or rate. Bill amount overrides quantity × rate.
                </p>
              </div>
              <button type="button" className={`${button} vendor-btn-sm`} disabled={receiptSaving} aria-label="Close receipt editor" onClick={() => setReceiptEditor(null)}>×</button>
            </div>
            <div className="vendor-editor-list">
              {receiptDraft.items.map((item, index) => {
                const invInfo = getUnitMismatchInfo(item, inventoryItems);
                const updateRow = (patch) => setReceiptDraft((current) => ({
                  ...current,
                  items: current.items.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row),
                }));
                return (
                  <div key={`${receiptEditor.id}-${index}`} className={`vendor-editor-row${invInfo.mismatch && item.unitAction === "auto" ? " is-mismatch" : ""}`}>
                    <div className="vendor-editor-grid">
                      <label className="vendor-labeled-field">Item
                        <input className={field} value={item.name} maxLength={100}
                          onChange={(event) => updateRow({ name: event.target.value })} />
                      </label>
                      <label className="vendor-labeled-field">Received Qty
                        <input className={field} aria-label={`Received quantity ${item.name}`} type="number" min="0" step="0.01"
                          value={item.receivedQuantity}
                          onChange={(event) => updateRow({ receivedQuantity: event.target.value })} />
                      </label>
                      <label className="vendor-labeled-field">Unit
                        <input className={field} list="vendor-standard-units" maxLength={20} value={item.unit}
                          onChange={(event) => {
                            const nextUnit = event.target.value;
                            const hasRate = String(item.unitPrice ?? "").trim() !== "";
                            updateRow({
                              unit: nextUnit,
                              unitAction: "auto",
                              rateUnit: smartRateUnitOnUnitChange(nextUnit, item.unit, item.rateUnit || item.unit, hasRate),
                            });
                          }} />
                      </label>
                      <label className="vendor-labeled-field">Rate (₹)
                        <input className={field} type="number" min="0" step="0.01" placeholder="Optional" value={item.unitPrice ?? ""}
                          onChange={(event) => updateRow({ unitPrice: event.target.value })} />
                      </label>
                      <label className="vendor-labeled-field">Rate Unit
                        <input className={field} list="vendor-standard-units" maxLength={20} value={item.rateUnit || item.unit}
                          onChange={(event) => updateRow({ rateUnit: event.target.value })} />
                      </label>
                      <div className="vendor-editor-total">
                        <small>Ordered: {item.quantity ?? "—"}</small>
                        <strong>{money(calculateRateTotal(item.receivedQuantity, item.unit, item.unitPrice, item.rateUnit || item.unit) ?? ((Number(item.receivedQuantity) || 0) * (Number(item.unitPrice) || 0)))}</strong>
                      </div>
                    </div>
                    {(() => {
                      const suspect = detectSuspectRateUnit(item);
                      if (!suspect.suspect) return null;
                      return (
                        <div className="vendor-unit-banner is-warn">
                          <span>
                            ⚠ <strong>₹{item.unitPrice} / {suspect.currentRateUnit}</strong> = <strong>{money(suspect.currentTotal)}</strong>!
                            Did you mean <strong>/{suspect.suggestedRateUnit}</strong> ({money(suspect.suggestedTotal)})?
                          </span>
                          <button type="button" className="vendor-inline-fix-btn"
                            onClick={() => updateRow({ rateUnit: suspect.suggestedRateUnit })}>
                            Fix → /{suspect.suggestedRateUnit} ({money(suspect.suggestedTotal)})
                          </button>
                        </div>
                      );
                    })()}
                    {invInfo.matched && (
                      <div className={`vendor-unit-banner${invInfo.mismatch && item.unitAction === "auto" ? " is-warn" : ""}`}>
                        <span>
                          {invInfo.mismatch && item.unitAction === "auto"
                            ? <>⚠ Entered <strong>{item.unit}</strong>, Inventory uses <strong>{invInfo.inventoryUnit}</strong></>
                            : item.unitAction === "update-inventory-unit"
                              ? <>✓ Will update Inventory unit → <strong>{item.unit}</strong></>
                              : <>✓ Inventory uses <strong>{invInfo.inventoryUnit}</strong></>}
                        </span>
                        {invInfo.mismatch && (
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            <button type="button" className="vendor-inline-fix-btn"
                              onClick={() => updateRow({ unit: invInfo.inventoryUnit, rateUnit: invInfo.inventoryUnit, unitAction: "use-inventory-unit" })}>
                              Use {invInfo.inventoryUnit}
                            </button>
                            <button type="button" className="vendor-inline-fix-btn is-alt"
                              onClick={() => updateRow({ unitAction: "update-inventory-unit" })}>
                              Update Inventory → {item.unit}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
              <label className="vendor-labeled-field">Bill amount (optional)
                <input className={field} aria-label="Received stock bill amount" type="number" min="0" step="0.01"
                  value={receiptDraft.billAmount} onChange={(event) => setReceiptDraft({ ...receiptDraft, billAmount: event.target.value })} />
              </label>
              <label className="vendor-labeled-field">Receipt note
                <textarea className={field} maxLength={500} rows={2} value={receiptDraft.note}
                  onChange={(event) => setReceiptDraft({ ...receiptDraft, note: event.target.value })} />
              </label>
            </div>
            <div className="vendor-modal-actions" style={{ marginTop: 14 }}>
              <button type="submit" className={`${button} primary`} disabled={receiptSaving}>
                {receiptSaving ? "Saving…" : "Save received stock"}
              </button>
              <button type="button" className={button} disabled={receiptSaving} onClick={() => setReceiptEditor(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}

      {paymentEditor && (
        <div role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setPaymentEditor(null); }} style={{ position: "fixed", inset: 0, zIndex: 300, display: "grid", placeItems: "center", padding: 16, background: "rgba(0,0,0,.72)" }}>
          <form role="dialog" aria-modal="true" aria-labelledby="vendor-payment-edit-title" className="vendor-card" onSubmit={savePaymentEdit} style={{ width: "min(100%, 480px)" }}>
            <h2 id="vendor-payment-edit-title" style={{ fontSize: 18 }}>Edit payment · {selectedVendor(paymentEditor.vendorId)}</h2>
            <div style={{ display: "grid", gap: 10 }}>
              <input className={field} aria-label="Payment amount" type="number" min="0.01" step="0.01" value={paymentEditor.amount} onChange={(event) => setPaymentEditor({ ...paymentEditor, amount: event.target.value })} required />
              <input className={field} aria-label="Payment date" type="date" value={paymentEditor.date} onChange={(event) => setPaymentEditor({ ...paymentEditor, date: event.target.value })} required />
              <select className={field} aria-label="Payment mode" value={paymentEditor.mode} onChange={(event) => setPaymentEditor({ ...paymentEditor, mode: event.target.value })}><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option></select>
              <input className={field} aria-label="Payment note" maxLength={500} value={paymentEditor.note} onChange={(event) => setPaymentEditor({ ...paymentEditor, note: event.target.value })} placeholder="Note" />
              <input className={field} aria-label="Payment reference" maxLength={200} value={paymentEditor.reference} onChange={(event) => setPaymentEditor({ ...paymentEditor, reference: event.target.value })} placeholder="Reference / UTR" />
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 14 }}><button type="submit" className={`${button} primary`}>Save changes</button><button type="button" className={button} onClick={() => setPaymentEditor(null)}>Cancel</button></div>
          </form>
        </div>
      )}
      {paymentInvoiceModal && (
        <div
          role="presentation"
          onClick={(event) => { if (event.target === event.currentTarget) setPaymentInvoiceModal(null); }}
          style={{ position: "fixed", inset: 0, zIndex: 320, display: "grid", placeItems: "center", padding: 16, background: "rgba(0,0,0,.76)" }}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="vendor-invoice-modal-title" className="vendor-card" style={{ width: "min(100%, 440px)", display: "grid", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
              <div>
                <span className="vendor-eyebrow">DIGITAL PAYMENT INVOICE</span>
                <h2 id="vendor-invoice-modal-title" style={{ fontSize: 18, margin: "2px 0 0" }}>{paymentInvoiceModal.invoiceNumber}</h2>
              </div>
              <Status value={paymentInvoiceModal.status || "Paid"} />
            </div>
            <div style={{ display: "grid", gap: 6, padding: 12, borderRadius: 10, background: "#0f172a", border: "1px solid #30394c", fontSize: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: "#9ba8ba" }}>Vendor</span><strong>{paymentInvoiceModal.vendorName}</strong></div>
              <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: "#9ba8ba" }}>Date</span><span>{paymentInvoiceModal.date}</span></div>
              <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: "#9ba8ba" }}>Mode</span><span>{String(paymentInvoiceModal.mode || "cash").toUpperCase()}{paymentInvoiceModal.internalClearing ? " · Internal clearing" : ""}</span></div>
              {paymentInvoiceModal.reference && <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: "#9ba8ba" }}>Reference / UTR</span><span>{paymentInvoiceModal.reference}</span></div>}
              {paymentInvoiceModal.note && <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}><span style={{ color: "#9ba8ba" }}>Note</span><span style={{ textAlign: "right" }}>{paymentInvoiceModal.note}</span></div>}
              <div style={{ display: "flex", justifyContent: "space-between", paddingTop: 8, marginTop: 4, borderTop: "1px solid #30394c", fontSize: 15 }}>
                <span style={{ color: "#9ba8ba" }}>Amount Paid</span>
                <strong style={{ color: "#80d6ad", fontFamily: "monospace" }}>{money(paymentInvoiceModal.amount)}</strong>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "space-between" }}>
              <VendorReceiptButton
                vendorName={paymentInvoiceModal.vendorName}
                phone={paymentInvoiceModal.phone}
                className={button}
                receipt={{
                  kind: `Payment Invoice ${paymentInvoiceModal.invoiceNumber}`,
                  date: paymentInvoiceModal.date,
                  amount: paymentInvoiceModal.amount,
                  mode: paymentInvoiceModal.mode,
                  reference: paymentInvoiceModal.reference,
                  note: `${paymentInvoiceModal.status || "Paid"}${paymentInvoiceModal.note ? ` · ${paymentInvoiceModal.note}` : ""}`,
                }}
              />
              <button type="button" className={`${button} primary`} onClick={() => setPaymentInvoiceModal(null)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function VendorRateMaster({
  rates,
  vendors,
  requirements,
  canManage,
  loading,
  migrationBusy,
  setMigrationBusy,
  showNotice,
}) {
  const [rateDrafts, setRateDrafts] = useState({});
  const [mergeDrafts, setMergeDrafts] = useState({});
  const [search, setSearch] = useState("");
  const [vendorFilter, setVendorFilter] = useState("all");
  const [showEmptyVendors, setShowEmptyVendors] = useState(false);
  const [openHistoryId, setOpenHistoryId] = useState("");
  const [openMergeId, setOpenMergeId] = useState("");
  const vendorById = new Map(vendors.map((vendor) => [vendor.id, vendor]));
  const normalizedSearch = search.trim().toLowerCase();

  const allGroups = vendors.map((vendor) => ({
    vendor,
    rates: rates.filter((rate) => rate.vendorId === vendor.id)
      .sort((left, right) => String(left.itemName || "").localeCompare(String(right.itemName || ""))),
  }));
  const orphanRates = rates.filter((rate) => !vendorById.has(rate.vendorId));
  if (orphanRates.length) allGroups.push({ vendor: { id: "__unknown__", name: "Unknown vendor" }, rates: orphanRates });

  const emptyVendors = allGroups.filter((group) => group.rates.length === 0).map((group) => group.vendor);
  const vendorsWithRatesCount = allGroups.filter((group) => group.rates.length > 0).length;

  const groupedRates = allGroups
    .filter(({ vendor }) => vendorFilter === "all" || vendor.id === vendorFilter)
    .map(({ vendor, rates: vendorRateRows }) => {
      const vendorMatches = !normalizedSearch
        || String(vendor.name || "").toLowerCase().includes(normalizedSearch);
      const filteredRows = normalizedSearch && !vendorMatches
        ? vendorRateRows.filter((rate) => String(rate.itemName || "").toLowerCase().includes(normalizedSearch)
          || String(rate.rateUnit || "").toLowerCase().includes(normalizedSearch))
        : vendorRateRows;
      return { vendor, rates: filteredRows, hasAnyRate: vendorRateRows.length > 0 };
    })
    .filter((group) => {
      if (normalizedSearch) return group.rates.length > 0;
      if (vendorFilter !== "all") return true;
      return group.rates.length > 0 || showEmptyVendors;
    });

  const saveRate = async (rate) => {
    const draft = rateDrafts[rate.id] || { rate: String(rate.rate), rateUnit: rate.rateUnit };
    if (!String(draft.rate).trim() || !Number.isFinite(Number(draft.rate)) || Number(draft.rate) <= 0
      || !String(draft.rateUnit || "").trim()) {
      showNotice("Enter a positive rate and its unit.", "error");
      return;
    }
    try {
      const saved = await saveVendorRate({
        db,
        vendorId: rate.vendorId,
        itemName: rate.itemName,
        rate: draft.rate,
        rateUnit: draft.rateUnit,
        updatedBy: auth.currentUser?.uid || "",
        sourceRequirementId: rate.sourceRequirementId || "",
      });
      if (!saved) {
        showNotice("The saved rate was not changed.", "error");
        return;
      }
      setRateDrafts((current) => {
        const next = { ...current };
        delete next[rate.id];
        return next;
      });
      showNotice("Saved vendor rate updated.");
    } catch (error) {
      showNotice(`Could not update saved rate: ${error.message}`, "error");
    }
  };

  const deleteRate = async (rate) => {
    if (!window.confirm(`Delete the saved rate for ${rate.itemName} from ${formatVendorName(vendorById.get(rate.vendorId)?.name || "this vendor")}?`)) return;
    try {
      await removeVendorRate(db, rate);
      showNotice("Saved vendor rate deleted.");
    } catch (error) {
      showNotice(`Could not delete saved rate: ${error.message}`, "error");
    }
  };

  const mergeRate = async (rate) => {
    const targetItemName = String(mergeDrafts[rate.id] || "").trim();
    if (!targetItemName) {
      showNotice("Enter the destination item name before merging.", "error");
      return;
    }
    const target = rates.find((entry) => entry.vendorId === rate.vendorId
      && entry.itemKey === targetItemName.toLowerCase().replace(/\s+/g, " "));
    if (target && !window.confirm(`Merge ${rate.itemName} into ${target.itemName}? The destination's current rate will remain current.`)) return;
    try {
      await mergeVendorRates(db, rate, target || null, targetItemName, auth.currentUser?.uid || "");
      setMergeDrafts((current) => ({ ...current, [rate.id]: "" }));
      setOpenMergeId("");
      showNotice(`Merged saved rate as ${targetItemName}. Historical requirements were not changed.`);
    } catch (error) {
      showNotice(`Could not merge saved rate: ${error.message}`, "error");
    }
  };

  const loadReceivedRates = async () => {
    if (!canManage || migrationBusy) return;
    const candidates = collectReceivedRateCandidates(requirements);
    setMigrationBusy(true);
    let created = 0;
    let skipped = 0;
    try {
      for (const candidate of candidates) {
        const exists = rates.some((rate) => rate.id === vendorRateDocId(candidate.vendorId, candidate.itemName));
        if (exists) {
          skipped += 1;
          continue;
        }
        const saved = await saveVendorRate({
          db,
          ...candidate,
          updatedBy: auth.currentUser?.uid || "",
          onlyIfMissing: true,
        });
        if (saved) created += 1;
        else skipped += 1;
      }
      showNotice(`Received-rate import complete: ${created} added, ${skipped} already saved. Existing requirements and received totals were not changed.`);
    } catch (error) {
      showNotice(`Received-rate import stopped after ${created} rates: ${error.message}`, "error");
    } finally {
      setMigrationBusy(false);
    }
  };

  return (
    <section className="vendor-rates-shell" aria-label="Saved vendor rates">
      <div className="vendor-card" style={{ display: "grid", gap: 12 }}>
        <div className="vendor-rates-header">
          <div>
            <span className="adm-eyebrow">RATE MEMORY</span>
            <h2 className="vendor-section-heading" style={{ margin: 0, fontSize: 19 }}>Saved Rates</h2>
            <div className="vendor-rates-stats">
              <span className="adm-stat-chip"><strong>{rates.length}</strong> saved rates</span>
              <span className="adm-stat-chip"><strong>{vendorsWithRatesCount}</strong> / {vendors.length} vendors</span>
            </div>
          </div>
          {canManage && (
            <button type="button" className="vendor-button primary" onClick={loadReceivedRates}
              disabled={loading || migrationBusy}>
              {migrationBusy ? "Importing…" : "Import from received"}
            </button>
          )}
        </div>

        <p style={{ color: "var(--adm-muted, #a89f99)", fontSize: 11.5, margin: 0 }}>
          Vendor-specific rate memory. Editing or merging a rate updates this master only — past requirements and bills are never altered.
        </p>

        <div className="vendor-rates-toolbar">
          <input
            type="search"
            className="vendor-field vendor-rates-search"
            aria-label="Search saved rates"
            placeholder="Search item or vendor…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <select
            className="vendor-field"
            aria-label="Filter saved rates by vendor"
            value={vendorFilter}
            onChange={(event) => setVendorFilter(event.target.value)}
          >
            <option value="all">All vendors</option>
            {allGroups.map(({ vendor, rates: vRates }) => (
              <option key={vendor.id} value={vendor.id}>
                {formatVendorName(vendor.name)} ({vRates.length})
              </option>
            ))}
          </select>
          {emptyVendors.length > 0 && vendorFilter === "all" && !normalizedSearch && (
            <label className="vendor-rates-toggle">
              <input
                type="checkbox"
                checked={showEmptyVendors}
                onChange={(event) => setShowEmptyVendors(event.target.checked)}
              />
              Show empty ({emptyVendors.length})
            </label>
          )}
        </div>

        {!showEmptyVendors && emptyVendors.length > 0 && vendorFilter === "all" && !normalizedSearch && (
          <div className="vendor-rates-empty-vendors">
            <span>No saved rates yet:</span>
            {emptyVendors.map((vendor) => (
              <span key={vendor.id} className="vendor-rates-empty-chip">{formatVendorName(vendor.name)}</span>
            ))}
          </div>
        )}
      </div>

      {loading && <div role="status" className="vendor-card" style={{ color: "var(--adm-muted, #a89f99)", fontSize: 12 }}>Loading saved rates…</div>}
      {!loading && groupedRates.length === 0 && (
        <div className="vendor-card" style={{ color: "var(--adm-muted, #a89f99)", fontSize: 12.5 }}>
          {normalizedSearch ? `No saved rates match "${search}".` : "No saved rates yet. Click \"Import from received\" to populate from past received stock."}
        </div>
      )}

      {groupedRates.map(({ vendor, rates: vendorRateRows }) => (
        <section key={vendor.id} className="vendor-card vendor-rate-group" aria-label={`Saved rates for ${vendor.name}`}>
          <div className="vendor-rate-group-head">
            <h3>{formatVendorName(vendor.name)}</h3>
            <span className="vendor-rate-count">{vendorRateRows.length} {vendorRateRows.length === 1 ? "item" : "items"}</span>
          </div>
          {!vendorRateRows.length && (
            <div style={{ padding: "12px 16px", color: "var(--adm-muted, #a89f99)", fontSize: 11.5 }}>
              No saved rates for this vendor yet.
            </div>
          )}
          {vendorRateRows.map((rate) => {
            const draft = rateDrafts[rate.id] || { rate: String(rate.rate), rateUnit: rate.rateUnit };
            const isDirty = String(draft.rate) !== String(rate.rate) || String(draft.rateUnit) !== String(rate.rateUnit);
            const targetItemName = mergeDrafts[rate.id] || "";
            const history = Array.isArray(rate.history) ? [...rate.history].reverse() : [];
            const historyOpen = openHistoryId === rate.id;
            const mergeOpen = openMergeId === rate.id;
            return (
              <article key={rate.id} className="vendor-rate-row">
                <div className="vendor-rate-main">
                  <div className="vendor-rate-info">
                    <span className="vendor-rate-name">{rate.itemName}</span>
                    <div className="vendor-rate-meta">
                      <span className="vendor-rate-price-badge">{money(rate.rate)} / {rate.rateUnit}</span>
                      <span>· {rateDateLabel(rate.updatedAt) || "date unavailable"}</span>
                      <button
                        type="button"
                        className="vendor-rate-link-btn"
                        onClick={() => setOpenHistoryId(historyOpen ? "" : rate.id)}
                      >
                        {historyOpen ? "▾" : "▸"} History ({history.length})
                      </button>
                      {canManage && (
                        <button
                          type="button"
                          className="vendor-rate-link-btn"
                          onClick={() => setOpenMergeId(mergeOpen ? "" : rate.id)}
                        >
                          ⇄ Merge
                        </button>
                      )}
                    </div>
                  </div>
                  {canManage && (
                    <>
                      <div className="vendor-rate-inputs">
                        <input
                          className="vendor-field vendor-rate-num"
                          aria-label={`Edit rate for ${rate.itemName}`}
                          type="number"
                          min="0.01"
                          step="0.01"
                          placeholder="₹ Rate"
                          value={draft.rate}
                          onChange={(event) => setRateDrafts((current) => {
                            const latest = current[rate.id] || { rate: String(rate.rate), rateUnit: rate.rateUnit };
                            return { ...current, [rate.id]: { ...latest, rate: event.target.value } };
                          })}
                        />
                        <input
                          className="vendor-field vendor-rate-unit"
                          aria-label={`Edit rate unit for ${rate.itemName}`}
                          maxLength={20}
                          placeholder="Unit"
                          value={draft.rateUnit}
                          onChange={(event) => setRateDrafts((current) => {
                            const latest = current[rate.id] || { rate: String(rate.rate), rateUnit: rate.rateUnit };
                            return { ...current, [rate.id]: { ...latest, rateUnit: event.target.value } };
                          })}
                        />
                      </div>
                      <div className="vendor-rate-actions">
                        <button
                          type="button"
                          className={`vendor-button${isDirty ? " primary" : ""}`}
                          disabled={!isDirty}
                          onClick={() => saveRate(rate)}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          className="vendor-button danger"
                          aria-label={`Delete rate for ${rate.itemName}`}
                          onClick={() => deleteRate(rate)}
                        >
                          Delete
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {historyOpen && (
                  <div className="vendor-rate-subpanel">
                    {history.length
                      ? (
                        <div className="vendor-rate-history-list">
                          {history.map((entry, index) => (
                            <span key={`${entry.at}-${index}`} className="vendor-rate-history-chip">
                              ₹{Number(entry.rate).toLocaleString("en-IN", { maximumFractionDigits: 2 })} / {entry.rateUnit} · {rateDateLabel(entry.at)}
                            </span>
                          ))}
                        </div>
                      )
                      : <span style={{ color: "var(--adm-muted, #a89f99)", fontSize: 11 }}>No previous rate changes recorded.</span>}
                  </div>
                )}

                {canManage && mergeOpen && (
                  <div className="vendor-rate-subpanel">
                    <input
                      className="vendor-field"
                      aria-label={`Merge ${rate.itemName} into item name`}
                      placeholder={`Merge "${rate.itemName}" into item name…`}
                      value={targetItemName}
                      onChange={(event) => setMergeDrafts((current) => ({ ...current, [rate.id]: event.target.value }))}
                    />
                    <button type="button" className="vendor-button primary" style={{ minHeight: 34, padding: "0 12px" }} onClick={() => mergeRate(rate)}>
                      Merge
                    </button>
                    <button type="button" className="vendor-button" style={{ minHeight: 34, padding: "0 10px" }} onClick={() => setOpenMergeId("")}>
                      Cancel
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </section>
      ))}
    </section>
  );
}
