import { useEffect, useMemo, useRef, useState } from "react";
import {
  addDoc, collection, deleteDoc, deleteField, doc, onSnapshot, query, runTransaction, setDoc,
  updateDoc, where,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, auth, functions } from "./firebase";
import { buildVendorLedger, calculateVendorDue } from "./lib/vendorLedger";
import { collectVendorCategories, vendorCategory, VENDOR_ITEM_TEMPLATES } from "./lib/vendorCategories";
import { normalizeIndianPhone } from "./lib/vendorPhone";
import "./VendorManagement.css";

const todayKey = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const money = (value) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 2,
}).format(Number(value) || 0);
const stampDate = (value) => {
  if (typeof value === "string" && value) return value;
  return value ? new Date(Number(value)).toISOString().slice(0, 10) : todayKey();
};
const nowMillis = () => Date.now();
const whatsappUrl = (phone, message) => {
  const normalizedPhone = normalizeIndianPhone(phone);
  return normalizedPhone ? `https://wa.me/91${normalizedPhone}?text=${encodeURIComponent(message)}` : "";
};

function vendorLoginErrorText(error) {
  const messages = {
    "functions/not-found": "Vendor login Functions are not deployed. Deploy generateVendorLoginCode, setVendorLoginCode, getVendorLoginCode, and loginVendor.",
    "functions/permission-denied": "Only an active Admin, Owner, or Manager can manage vendor login codes.",
    "functions/unauthenticated": "Your staff login has expired. Sign in again and retry.",
    "functions/unavailable": "Could not reach Firebase Functions. Check your connection and retry.",
    "functions/internal": "Vendor login service failed. Confirm VENDOR_LOGIN_SECRET is configured and the vendor callable functions are deployed.",
  };
  return messages[error?.code] || error?.message || "Unexpected error while saving the vendor login code.";
}

function Status({ value }) {
  const status = String(value || "Pending").toLowerCase();
  return <span className="vendor-status" data-status={status}>{value || "Pending"}</span>;
}

export default function VendorManagement({ isMobile, waiterName, canManageVendorLogin = false }) {
  const noticeTimerRef = useRef(null);
  const [vendors, setVendors] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [requirements, setRequirements] = useState([]);
  const [paymentRequests, setPaymentRequests] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState(null);
  const [saving, setSaving] = useState(false);
  const [vendorId, setVendorId] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sectionTab, setSectionTab] = useState("overview");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [requirementCategoryFilter, setRequirementCategoryFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [ledgerVendorId, setLedgerVendorId] = useState("");
  const [accountOpen, setAccountOpen] = useState(false);
  const [account, setAccount] = useState({ name: "", phone: "", openingDue: "", category: "Other", customCategory: "", loginCode: "", loginCodeMode: "one-time" });
  const [editingVendor, setEditingVendor] = useState("");
  const [requirement, setRequirement] = useState({ category: "", vendorId: "", note: "", items: [{ name: "", quantity: "1", unit: "kg", unitPrice: "" }] });
  const [requestAmounts, setRequestAmounts] = useState({});
  const [paymentForm, setPaymentForm] = useState({ vendorId: "", amount: "", mode: "cash", date: todayKey(), note: "", reference: "" });
  const [paymentEditor, setPaymentEditor] = useState(null);
  const [adminWhatsAppNumber, setAdminWhatsAppNumber] = useState("");
  const [savingWhatsApp, setSavingWhatsApp] = useState(false);
  const [loginCodes, setLoginCodes] = useState({});
  const [loginCodeBusyVendorId, setLoginCodeBusyVendorId] = useState("");
  const [pendingShare, setPendingShare] = useState(null);
  const [requirementEditor, setRequirementEditor] = useState(null);

  useEffect(() => {
    const initialSnapshots = new Set();
    const markLoaded = (key) => {
      initialSnapshots.add(key);
      if (initialSnapshots.size === 6) setLoading(false);
    };
    const handleError = (error) => {
      console.error("Vendor management data load failed:", error);
      setLoadError(error?.message || "Vendor data could not be loaded.");
      setLoading(false);
    };
    const unsubscribers = [
      onSnapshot(collection(db, "vendors"), (snapshot) => {
        setVendors(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))
          .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))));
        markLoaded("vendors");
      }, handleError),
      onSnapshot(query(collection(db, "expenses"), where("mode", "==", "credit")), (snapshot) => {
        setExpenses(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        markLoaded("expenses");
      }, handleError),
      onSnapshot(collection(db, "vendorRequirements"), (snapshot) => {
        setRequirements(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        markLoaded("requirements");
      }, handleError),
      onSnapshot(collection(db, "vendorPaymentRequests"), (snapshot) => {
        setPaymentRequests(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        markLoaded("paymentRequests");
      }, handleError),
      onSnapshot(collection(db, "vendorPayments"), (snapshot) => {
        setPayments(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        markLoaded("payments");
      }, handleError),
      onSnapshot(doc(db, "vendorSettings", "main"), (snapshot) => {
        setAdminWhatsAppNumber(snapshot.exists() ? snapshot.data().adminWhatsAppNumber || "" : "");
        markLoaded("settings");
      }, handleError),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, []);

  const showNotice = (message, type = "success") => {
    window.clearTimeout(noticeTimerRef.current);
    setNotice({ message, type });
    if (type !== "error") {
      noticeTimerRef.current = window.setTimeout(() => setNotice(null), 4500);
    }
  };
  useEffect(() => () => window.clearTimeout(noticeTimerRef.current), []);
  const setVendorCode = async (targetVendorId, code, mode) => {
    await httpsCallable(functions, "setVendorLoginCode")({ vendorId: targetVendorId, code, mode });
    setLoginCodes((current) => ({ ...current, [targetVendorId]: code }));
  };
  const generateVendorCode = async (vendor) => {
    setLoginCodeBusyVendorId(vendor.id);
    try {
      const result = await httpsCallable(functions, "generateVendorLoginCode")({
        vendorId: vendor.id,
        mode: vendor.loginCodeMode || "one-time",
      });
      const code = result.data?.code;
      if (!/^\d{6}$/.test(String(code || ""))) {
        throw new Error("The login service returned an invalid code.");
      }
      setLoginCodes((current) => ({ ...current, [vendor.id]: code }));
      showNotice(`Login code generated for ${vendor.name}.`);
    } catch (error) {
      showNotice(`Could not generate vendor login code: ${vendorLoginErrorText(error)}`, "error");
    } finally {
      setLoginCodeBusyVendorId("");
    }
  };
  const revealVendorCode = async (vendor) => {
    try {
      const result = await httpsCallable(functions, "getVendorLoginCode")({ vendorId: vendor.id });
      setLoginCodes((current) => ({ ...current, [vendor.id]: result.data.code }));
    } catch (error) {
      showNotice(`Could not retrieve vendor login code: ${vendorLoginErrorText(error)}`, "error");
    }
  };
  const copyVendorCode = async (vendor) => {
    const code = loginCodes[vendor.id];
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      showNotice("Vendor login code copied.");
    } catch (error) {
      showNotice(`Could not copy login code: ${error.message}`, "error");
    }
  };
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
  const categories = collectVendorCategories(vendors);
  const activeVendors = vendors.filter((vendor) => vendor.active !== false);
  const vendorRows = useMemo(() => vendors.map((vendor) => {
    const vendorExpenses = expenses.filter((entry) => entry.vendorId === vendor.id);
    const vendorRequirements = requirements.filter((entry) => entry.vendorId === vendor.id);
    const vendorPayments = payments.filter((entry) => entry.vendorId === vendor.id);
    const purchaseTotal = vendorExpenses.reduce((sum, entry) => sum + (Number(entry.amount) || 0), 0)
      + vendorRequirements.filter((entry) => String(entry.status).toLowerCase() === "approved")
        .reduce((sum, entry) => sum + (Number(entry.amount) || 0), 0);
    const paidTotal = vendorPayments.reduce((sum, entry) => sum + (Number(entry.amount) || 0), 0);
    return {
      ...vendor,
      category: vendorCategory(vendor),
      due: calculateVendorDue({ openingDue: vendor.openingDue, expenses: vendorExpenses, requirements: vendorRequirements, payments: vendorPayments }),
      purchases: purchaseTotal,
      paid: paidTotal,
    };
  }), [vendors, expenses, requirements, payments]);
  const categorySummary = categories.map((category) => {
    const categoryVendors = vendorRows.filter((vendor) => vendor.category === category);
    return {
      category,
      count: categoryVendors.length,
      due: categoryVendors.reduce((sum, vendor) => sum + vendor.due, 0),
    };
  });
  const filteredVendorRows = vendorRows.filter((vendor) => categoryFilter === "all" || vendor.category === categoryFilter);
  const vendorsForRequirement = activeVendors.filter((vendor) => requirement.category
    && vendorCategory(vendor) === requirement.category);
  const requirementCategory = (entry) => entry.category
    ? vendorCategory(entry)
    : vendorCategory(vendors.find((vendor) => vendor.id === entry.vendorId));

  const allRequirements = requirements
    .filter((entry) => !vendorId || entry.vendorId === vendorId)
    .filter((entry) => requirementCategoryFilter === "all" || requirementCategory(entry) === requirementCategoryFilter)
    .filter((entry) => !statusFilter || statusFilter === "all" || String(entry.status || "Pending Vendor Approval").toLowerCase() === statusFilter.toLowerCase())
    .filter((entry) => {
      const date = stampDate(entry.date || entry.createdAt);
      return (!dateFrom || date >= dateFrom) && (!dateTo || date <= dateTo);
    })
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  const allPaymentRequests = paymentRequests
    .filter((entry) => !vendorId || entry.vendorId === vendorId)
    .filter((entry) => !statusFilter || statusFilter === "all" || String(entry.status || "Pending").toLowerCase() === statusFilter.toLowerCase())
    .filter((entry) => {
      const date = stampDate(entry.date || entry.createdAt);
      return (!dateFrom || date >= dateFrom) && (!dateTo || date <= dateTo);
    })
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  const itemTotal = requirement.items.reduce((sum, item) => {
    return sum + (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0);
  }, 0);
  const ledgerVendor = vendorRows.find((vendor) => vendor.id === ledgerVendorId);
  const ledgerData = ledgerVendor ? buildVendorLedger({
    openingDue: ledgerVendor.openingDue,
    expenses: expenses.filter((entry) => entry.vendorId === ledgerVendor.id),
    requirements: requirements.filter((entry) => entry.vendorId === ledgerVendor.id),
    payments: payments.filter((entry) => entry.vendorId === ledgerVendor.id),
  }).filter((entry) => (!dateFrom || entry.date >= dateFrom) && (!dateTo || entry.date <= dateTo)) : [];
  const filteredPayments = payments
    .filter((payment) => !vendorId || payment.vendorId === vendorId)
    .filter(() => statusFilter === "all" || statusFilter.toLowerCase() === "paid")
    .filter((payment) => (!dateFrom || stampDate(payment.date || payment.createdAt) >= dateFrom)
      && (!dateTo || stampDate(payment.date || payment.createdAt) <= dateTo))
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))
      || Number(b.createdAt || 0) - Number(a.createdAt || 0));

  const saveAccount = async (event) => {
    event.preventDefault();
    const name = account.name.trim();
    const phone = account.phone.trim() ? normalizeIndianPhone(account.phone) : "";
    const openingDue = Number(account.openingDue || 0);
    const category = account.category === "__custom__" ? account.customCategory.trim() : account.category;
    if (!name || !category || category.length > 80 || !Number.isFinite(openingDue) || openingDue < 0 || openingDue > 100000000
      || (account.phone.trim() && !phone)
      || (account.loginCode.trim() && (!phone || !/^\d{4,6}$/.test(account.loginCode.trim())))) {
      showNotice("Enter a vendor name, category, valid phone number, and non-negative opening due.", "error");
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
    let savedVendorId = editingVendor;
    let accountRecordSaved = false;
    try {
      const details = {
        name, phone, category, openingDue,
        active: previousVendor ? previousVendor.active !== false : true,
        loginEnabled: previousVendor?.loginEnabled === true,
      };
      if (editingVendor) await updateDoc(doc(db, "vendors", editingVendor), details);
      else {
        const created = await addDoc(collection(db, "vendors"), { ...details, createdAt: Date.now() });
        savedVendorId = created.id;
      }
      accountRecordSaved = true;
      if (account.loginCode.trim()) {
        await setVendorCode(savedVendorId, account.loginCode.trim(), account.loginCodeMode);
      }
      setAccount({ name: "", phone: "", openingDue: "", category: "Other", customCategory: "", loginCode: "", loginCodeMode: "one-time" });
      setEditingVendor("");
      setAccountOpen(false);
      showNotice(account.loginCode.trim()
        ? `${editingVendor ? "Vendor account updated" : "Vendor added"} and login code saved.`
        : editingVendor ? "Vendor account updated." : "Vendor added.");
    } catch (error) {
      if (accountRecordSaved && !editingVendor) setEditingVendor(savedVendorId);
      showNotice(accountRecordSaved
        ? `Vendor account saved, but the login code was not saved: ${vendorLoginErrorText(error)}`
        : `Could not save vendor: ${vendorLoginErrorText(error)}`, "error");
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
      loginCode: "",
      loginCodeMode: vendor.loginCodeMode || "one-time",
    });
    setAccountOpen(true);
  };

  const toggleAccount = async (vendor) => {
    if (vendor.loginEnabled !== true || !window.confirm(`Disable ${vendor.name}'s vendor login?`)) return;
    try {
      await updateDoc(doc(db, "vendors", vendor.id), {
        loginEnabled: false,
        loginCodeHash: deleteField(),
        loginCodeCiphertext: deleteField(),
        loginCodeIv: deleteField(),
        loginCodeTag: deleteField(),
        loginCodeUsedAt: deleteField(),
        updatedAt: Date.now(),
      });
      setLoginCodes((current) => { const next = { ...current }; delete next[vendor.id]; return next; });
      showNotice(`${vendor.name}'s vendor login disabled.`);
    } catch (error) { showNotice(`Could not change vendor login: ${error.message}`, "error"); }
  };

  const sendRequirement = async (event) => {
    event.preventDefault();
    if (!requirement.category || !requirement.vendorId || !vendorsForRequirement.some((vendor) => vendor.id === requirement.vendorId)
      || !requirement.items.length || requirement.items.some((item) => !item.name.trim()
      || item.name.trim().length > 100 || !Number.isFinite(Number(item.quantity))
      || !(Number(item.quantity) > 0)
      || !item.unit.trim() || item.unit.trim().length > 20
      || (item.unitPrice.trim() && (!Number.isFinite(Number(item.unitPrice)) || !(Number(item.unitPrice) >= 0))))
      || !Number.isFinite(itemTotal) || itemTotal < 0 || itemTotal > 100000000) {
      showNotice("Choose a vendor and enter valid stock items and quantities.", "error");
      return;
    }
    const targetVendor = vendorsForRequirement.find((vendor) => vendor.id === requirement.vendorId);
    setSaving(true);
    try {
      await addDoc(collection(db, "vendorRequirements"), {
        vendorId: requirement.vendorId,
        category: requirement.category,
        items: requirement.items.map((item) => ({
          name: item.name.trim(),
          quantity: Number(item.quantity),
          unit: item.unit.trim(),
          unitPrice: item.unitPrice.trim() ? Number(item.unitPrice) : null,
          total: item.unitPrice.trim() ? Number(item.quantity) * Number(item.unitPrice) : null,
        })),
        amount: itemTotal,
        note: requirement.note.trim(),
        status: "Pending Vendor Approval",
        date: todayKey(),
        createdAt: nowMillis(),
        createdBy: auth.currentUser?.uid || "",
      });
      const message = [
        `Namaste ${targetVendor.name},`,
        "Stock requirement from Eat & Park:",
        `Category: ${requirement.category}`,
        "Items:",
        ...requirement.items.map((item) => `• ${item.name.trim()} — ${item.quantity} ${item.unit.trim()}`),
        requirement.note.trim() ? `Note: ${requirement.note.trim()}` : "",
        `Vendor Portal: ${window.location.origin}/vendor`,
      ].filter(Boolean).join("\n");
      const shareUrl = whatsappUrl(targetVendor.phone, message);
      setPendingShare(shareUrl ? { url: shareUrl, vendorName: targetVendor.name } : null);
      setRequirement({ category: "", vendorId: "", note: "", items: [{ name: "", quantity: "1", unit: "kg", unitPrice: "" }] });
      showNotice(shareUrl
        ? "Stock requirement saved. Send it to the vendor on WhatsApp."
        : "Stock requirement saved. Add a valid vendor phone number to share it on WhatsApp.");
    } catch (error) { showNotice(`Could not send requirement: ${error.message}`, "error"); }
    finally { setSaving(false); }
  };

  const openRequirementEditor = (entry) => {
    setRequirementEditor({
      ...entry,
      free: entry.free === true,
      items: (entry.items || []).map((item) => ({
        ...item,
        quantity: String(item.quantity ?? ""),
        unitPrice: item.unitPrice == null ? "" : String(item.unitPrice),
      })),
    });
  };
  const saveRequirementRates = async (event) => {
    event.preventDefault();
    if (!requirementEditor || requirementEditor.items.length === 0
      || requirementEditor.items.some((item) => !String(item.name || "").trim()
        || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0
        || !String(item.unit || "").trim() || !String(item.unitPrice).trim()
        || !Number.isFinite(Number(item.unitPrice)) || Number(item.unitPrice) < 0)) {
      showNotice("Enter valid items, quantities, units, and non-negative rates.", "error");
      return;
    }
    const items = requirementEditor.items.map((item) => {
      const quantity = Number(item.quantity);
      const unitPrice = Number(item.unitPrice);
      return { ...item, name: String(item.name).trim(), quantity, unit: String(item.unit).trim(), unitPrice, total: quantity * unitPrice };
    });
    const amount = items.reduce((sum, item) => sum + item.total, 0);
    if (!Number.isFinite(amount) || amount > 100000000 || (amount === 0 && requirementEditor.free !== true)) {
      showNotice(amount === 0 ? "Mark this requirement free / zero cost before saving." : "The total amount is invalid.", "error");
      return;
    }
    if (!window.confirm(`Save the updated ${money(amount)} total? Vendor due and Reports will recalculate.`)) return;
    try {
      await updateDoc(doc(db, "vendorRequirements", requirementEditor.id), {
        items,
        amount,
        free: amount === 0,
        rateReviewedAt: Date.now(),
        rateReviewedBy: auth.currentUser?.uid || "",
      });
      setRequirementEditor(null);
      showNotice("Approved requirement updated; vendor due and Reports recalculated.");
    } catch (error) {
      showNotice(`Could not update approved requirement: ${error.message}`, "error");
    }
  };

  const decidePaymentRequest = async (request, approve) => {
    if (!approve) {
      const reason = window.prompt("Optional rejection reason:", "");
      if (reason === null) return;
      if (reason.trim().length > 500) {
        showNotice("Rejection reason must be 500 characters or fewer.", "error");
        return;
      }
      try {
        await updateDoc(doc(db, "vendorPaymentRequests", request.id), {
          status: "Rejected", rejectionReason: reason.trim(), decidedAt: Date.now(),
          decidedBy: auth.currentUser?.uid || "",
        });
        showNotice("Payment request rejected.");
      } catch (error) { showNotice(`Could not reject request: ${error.message}`, "error"); }
      return;
    }
    const input = requestAmounts[request.id] ?? String(request.amount || "");
    const approvedAmount = Number(input);
    if (!Number.isFinite(approvedAmount) || approvedAmount <= 0 || approvedAmount > Number(request.amount)) {
      showNotice("Approved payment must be greater than zero and no more than the requested amount.", "error");
      return;
    }
    const paymentRef = doc(collection(db, "vendorPayments"));
    try {
      await runTransaction(db, async (transaction) => {
        const requestRef = doc(db, "vendorPaymentRequests", request.id);
        const freshRequest = await transaction.get(requestRef);
        if (!freshRequest.exists() || freshRequest.data().status !== "Pending") {
          throw new Error("This payment request has already been processed.");
        }
        transaction.update(requestRef, {
          status: "Approved", approvedAmount, decidedAt: Date.now(),
          decidedBy: auth.currentUser?.uid || "", paymentId: paymentRef.id,
        });
        transaction.set(paymentRef, {
          vendorId: request.vendorId, amount: approvedAmount, mode: request.mode || "cash",
          note: request.note || "Approved vendor advance", date: todayKey(),
          paymentRequestId: request.id, by: waiterName || "Staff", createdAt: Date.now(),
        });
      });
      showNotice(`Payment approved for ${money(approvedAmount)}.`);
    } catch (error) { showNotice(`Could not approve payment: ${error.message}`, "error"); }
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
    setSaving(true);
    try {
      await addDoc(collection(db, "vendorPayments"), {
        ...paymentForm, amount, note: paymentForm.note.trim(),
        by: waiterName || "Staff", createdAt: Date.now(),
      });
      setPaymentForm({ vendorId: "", amount: "", mode: "cash", date: todayKey(), note: "", reference: "" });
      showNotice("Vendor payment recorded; the balance has been recalculated.");
    } catch (error) { showNotice(`Could not record payment: ${error.message}`, "error"); }
    finally { setSaving(false); }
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
      if (paymentEditor.paymentRequestId) {
        await runTransaction(db, async (transaction) => {
          const requestRef = doc(db, "vendorPaymentRequests", paymentEditor.paymentRequestId);
          const requestSnapshot = await transaction.get(requestRef);
          transaction.update(paymentRef, { ...changes, amount, updatedAt: Date.now(), updatedBy: auth.currentUser?.uid || "" });
          if (requestSnapshot.exists() && requestSnapshot.data().status === "Approved"
            && requestSnapshot.data().paymentId === id) {
            transaction.update(requestRef, { approvedAmount: amount });
          }
        });
      } else {
        await updateDoc(paymentRef, { ...changes, amount, updatedAt: Date.now(), updatedBy: auth.currentUser?.uid || "" });
      }
      setPaymentEditor(null);
      showNotice("Payment updated; the vendor balance has been recalculated.");
    } catch (error) { showNotice(`Could not update payment: ${error.message}`, "error"); }
  };

  const removePayment = async (payment) => {
    if (!window.confirm(`Delete this ${money(payment.amount)} payment? The vendor due and Reports balance will increase.`)) return;
    try {
      const paymentRef = doc(db, "vendorPayments", payment.id);
      if (payment.paymentRequestId) {
        await runTransaction(db, async (transaction) => {
          const requestRef = doc(db, "vendorPaymentRequests", payment.paymentRequestId);
          const requestSnapshot = await transaction.get(requestRef);
          if (requestSnapshot.exists() && requestSnapshot.data().status === "Approved"
            && requestSnapshot.data().paymentId === payment.id) {
            transaction.update(requestRef, {
              status: "Pending", approvedAmount: deleteField(), decidedAt: deleteField(),
              decidedBy: deleteField(), paymentId: deleteField(),
            });
          }
          transaction.delete(paymentRef);
        });
      } else {
        await deleteDoc(paymentRef);
      }
      showNotice("Payment deleted; the vendor balance has been recalculated.");
    } catch (error) { showNotice(`Could not delete payment: ${error.message}`, "error"); }
  };

  const field = "vendor-field";
  const button = "vendor-button";
  const selectedVendor = (id) => vendors.find((vendor) => vendor.id === id)?.name || "Vendor";

  return (
    <div className="attendance-vendor">
      <header style={{ marginBottom: 18 }}>
        <div className="vendor-eyebrow">Supplier accounts · Shared Reports ledger</div>
        <h1 style={{ margin: "8px 0", fontSize: isMobile ? 28 : 36, letterSpacing: "-0.04em" }}>Vendor management</h1>
        <p style={{ color: "#9ba8ba", fontSize: 13, lineHeight: 1.6, marginBottom: 0 }}>
          Live due = opening balance + legacy credit bills + approved stock − recorded payments. Vendor access codes are verified securely by Firebase.
        </p>
        <form onSubmit={saveAdminWhatsApp} style={{ display: "flex", flexWrap: "wrap", alignItems: "end", gap: 8, marginTop: 12 }}>
          <label style={{ display: "grid", gap: 5, color: "#9ba8ba", fontSize: 10, fontWeight: 800 }}>
            RESTAURANT WHATSAPP FOR PAYMENT REQUESTS
            <input className={field} inputMode="tel" value={adminWhatsAppNumber} onChange={(event) => setAdminWhatsAppNumber(event.target.value)} placeholder="10-digit number" />
          </label>
          <button type="submit" className={`${button} primary`} disabled={savingWhatsApp}>{savingWhatsApp ? "Saving…" : "Save WhatsApp number"}</button>
        </form>
      </header>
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
      {loading && <div role="status" style={{ color: "#9ba8ba", padding: 18 }}>Loading vendor ledger…</div>}
      <nav aria-label="Vendor management sections" style={{ display: "flex", gap: 7, overflowX: "auto", margin: "14px 0", paddingBottom: 4 }}>
        {[["overview", "Accounts"], ["requirements", "Stock requirements"], ["payments", "Payments"], ["ledger", "Passbook"]].map(([id, label]) => (
          <button key={id} type="button" className={`${button} ${sectionTab === id ? "primary" : ""}`} aria-current={sectionTab === id ? "page" : undefined} onClick={() => setSectionTab(id)}>{label}</button>
        ))}
      </nav>

      {sectionTab === "overview" && <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: 17 }}>Accounts by category</h2>
        <button type="button" className={`${button} primary`} onClick={() => {
          setEditingVendor("");
          setAccount({ name: "", phone: "", openingDue: "", category: "Other", customCategory: "", loginCode: "", loginCodeMode: "one-time" });
          setAccountOpen(true);
        }}>+ Add vendor account</button>
      </div>
      <div aria-label="Filter vendor accounts by category" style={{ display: "flex", gap: 8, overflowX: "auto", marginBottom: 14, paddingBottom: 4 }}>
        {[{ category: "all", count: vendorRows.length, due: vendorRows.reduce((sum, vendor) => sum + vendor.due, 0) }, ...categorySummary].map((summary) => {
          const selected = categoryFilter === summary.category;
          const label = summary.category === "all" ? "All" : summary.category;
          return (
            <button key={summary.category} type="button" className={button} aria-pressed={selected} onClick={() => setCategoryFilter(summary.category)}
              style={{ display: "grid", gap: 3, minWidth: "max-content", borderColor: selected ? "#e88762" : undefined, color: selected ? "#fff" : undefined, background: selected ? "linear-gradient(145deg, #f47b48, #d94f30)" : undefined }}>
              <span>{label} · {summary.count}</span><small style={{ fontSize: 10, opacity: 0.8 }}>Due {money(summary.due)}</small>
            </button>
          );
        })}
      </div>
      <section className="vendor-grid" aria-label="Vendor balances" style={{ marginBottom: 14 }}>
        {filteredVendorRows.map((vendor) => (
          <article className="vendor-card" key={vendor.id}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
              <div>
                <div style={{ fontWeight: 850, fontSize: 16 }}>{vendor.name}</div>
                <div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 4 }}>{vendor.phone ? `+91 ${vendor.phone}` : "No login phone"} · {vendor.loginEnabled === true ? "Login enabled" : "Login not configured"}</div>
              </div>
              <div style={{ display: "grid", justifyItems: "end", gap: 6 }}><span className="vendor-status">{vendor.category}</span><Status value={vendor.active === false ? "Disabled" : "Active"} />{vendor.loginEnabled === true && <span className="vendor-status">{vendor.loginCodeMode === "reusable" ? "Reusable PIN" : "One-time OTP"}</span>}</div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginTop: 18 }}>
              {[["CURRENT DUE", vendor.due], ["APPROVED STOCK", vendor.purchases], ["PAYMENTS", vendor.paid]].map(([label, amount]) => (
                <div key={label} style={{ minWidth: 0 }}><div style={{ color: "#8592a7", fontSize: 9, fontWeight: 850 }}>{label}</div><div style={{ fontFamily: "monospace", fontWeight: 850, fontSize: 12, marginTop: 4 }}>{money(amount)}</div></div>
              ))}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 7, marginTop: 14 }}>
              <button type="button" className={button} onClick={() => editAccount(vendor)}>Edit account</button>
              {canManageVendorLogin ? <>
                <button type="button" className={button} onClick={() => generateVendorCode(vendor)} disabled={!vendor.phone || loginCodeBusyVendorId === vendor.id}>
                  {loginCodeBusyVendorId === vendor.id ? "Generating…" : vendor.loginEnabled === true ? "Regenerate code" : "Generate login code"}
                </button>
                {vendor.loginEnabled === true && <>
                  {vendor.loginCodeMode === "one-time" && vendor.loginCodeUsedAt
                    ? <span className="vendor-status">One-time code used · regenerate</span>
                    : loginCodes[vendor.id]
                    ? <><strong style={{ alignSelf: "center", color: "#ffd09b", fontFamily: "monospace", fontSize: 16, letterSpacing: "0.12em" }}>{loginCodes[vendor.id]}</strong>
                      <button type="button" className={button} onClick={() => copyVendorCode(vendor)}>Copy code</button>
                      <a className={button} style={{ display: "inline-flex", alignItems: "center", textDecoration: "none" }} href={whatsappUrl(vendor.phone, `Vendor login for ${vendor.name}\nPhone: +91${vendor.phone}\nAccess code: ${loginCodes[vendor.id]}\nPortal: ${window.location.origin}/vendor`)} target="_blank" rel="noreferrer">Share login on WhatsApp</a></>
                    : <button type="button" className={button} onClick={() => revealVendorCode(vendor)}>Show active code</button>}
                  <button type="button" className={`${button} danger`} onClick={() => toggleAccount(vendor)}>Disable login</button>
                </>}
              </> : <span className="vendor-status">Login code management: Admin, Owner, or Manager</span>}
              <button type="button" className={button} onClick={() => { setLedgerVendorId(vendor.id); setVendorId(vendor.id); }}>View ledger</button>
            </div>
          </article>
        ))}
        {!loading && filteredVendorRows.length === 0 && <div className="vendor-card" style={{ color: "#9ba8ba" }}>{vendorRows.length ? "No vendors in this category." : "No vendor accounts yet. Add one to start tracking balances."}</div>}
      </section>
      </>}

      <div className="vendor-grid" style={{ alignItems: "start" }}>
        {sectionTab === "requirements" && (
        <form className="vendor-card" onSubmit={sendRequirement}>
          <h2 style={{ fontSize: 16, marginBottom: 14 }}>Send stock requirement</h2>
          <div style={{ display: "grid", gap: 10 }}>
            <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Step 1 · Category
              <select className={field} value={requirement.category} onChange={(event) => {
                const category = event.target.value;
                const unit = (VENDOR_ITEM_TEMPLATES[category] || [])[0]?.unit || "unit";
                setRequirement({ ...requirement, category, vendorId: "", items: [{ name: "", quantity: "1", unit, unitPrice: "" }] });
              }} required>
                <option value="">Choose category</option>{categories.map((category) => <option key={category} value={category}>{category}</option>)}
              </select>
            </label>
            <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Step 2 · Vendor
              <select className={field} value={requirement.vendorId} onChange={(event) => setRequirement({ ...requirement, vendorId: event.target.value })} required disabled={!requirement.category}>
                <option value="">Choose vendor</option>{vendorsForRequirement.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}
              </select>
            </label>
            {requirement.category && <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ color: "#8592a7", fontSize: 10, fontWeight: 800 }}>QUICK ITEMS</span>
              {(VENDOR_ITEM_TEMPLATES[requirement.category] || []).map((template) => (
                <button key={template.name} type="button" className={button} onClick={() => {
                  const newItem = { ...template, quantity: "1", unitPrice: "" };
                  const firstIsBlank = requirement.items.length === 1 && !requirement.items[0].name.trim();
                  setRequirement({ ...requirement, items: firstIsBlank ? [newItem] : [...requirement.items, newItem] });
                }}>{template.name}</button>
              ))}
            </div>}
            <div style={{ overflowX: "auto" }}>
            {requirement.items.map((item, index) => (
              <div key={index} className="vendor-item-row" style={{ display: "grid", gridTemplateColumns: "minmax(100px, 2fr) minmax(65px, 1fr) minmax(75px, 0.8fr) minmax(75px, 1fr) minmax(85px, 1fr) auto", gap: 6, minWidth: isMobile ? 540 : 0, marginBottom: 6 }}>
                <input className={field} maxLength={100} value={item.name} placeholder="Item" aria-label="Item name" onChange={(event) => setRequirement({ ...requirement, items: requirement.items.map((entry, itemIndex) => itemIndex === index ? { ...entry, name: event.target.value } : entry) })} />
                <input className={field} type="number" min="0.01" step="0.01" value={item.quantity} placeholder="Qty" aria-label="Quantity" onChange={(event) => setRequirement({ ...requirement, items: requirement.items.map((entry, itemIndex) => itemIndex === index ? { ...entry, quantity: event.target.value } : entry) })} />
                <input className={field} maxLength={20} value={item.unit} placeholder="Unit" aria-label="Unit" onChange={(event) => setRequirement({ ...requirement, items: requirement.items.map((entry, itemIndex) => itemIndex === index ? { ...entry, unit: event.target.value } : entry) })} />
                <input className={field} type="number" min="0" step="0.01" value={item.unitPrice} placeholder="Unit ₹ optional" aria-label="Unit price (optional; vendor may quote)" onChange={(event) => setRequirement({ ...requirement, items: requirement.items.map((entry, itemIndex) => itemIndex === index ? { ...entry, unitPrice: event.target.value } : entry) })} />
                <div aria-label="Item total" style={{ display: "grid", alignContent: "center", padding: "0 8px", color: "#ffd09b", fontSize: 12, fontWeight: 800, whiteSpace: "nowrap" }}>{money((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0))}</div>
                <button type="button" className={`${button} danger`} aria-label="Remove item" onClick={() => setRequirement({ ...requirement, items: requirement.items.filter((_, itemIndex) => itemIndex !== index) })}>×</button>
              </div>
            ))}
            </div>
            <button type="button" className={button} disabled={requirement.items.length >= 50} onClick={() => setRequirement({ ...requirement, items: [...requirement.items, { name: "", quantity: "1", unit: (VENDOR_ITEM_TEMPLATES[requirement.category] || [])[0]?.unit || "unit", unitPrice: "" }] })}>+ Add item</button>
            <textarea className={field} maxLength={500} value={requirement.note} onChange={(event) => setRequirement({ ...requirement, note: event.target.value })} placeholder="Optional note / delivery details" />
          </div>
          <div style={{ color: "#9ba8ba", fontSize: 12, margin: "10px 0" }}>Requirement total: <strong style={{ color: "#f5f7fb" }}>{requirement.items.some((item) => item.unitPrice.trim()) ? money(itemTotal) : "Vendor to quote"}</strong> · Pending approval does not change due.</div>
          <button type="submit" className={`${button} primary`} disabled={saving || !activeVendors.length}>{saving ? "Sending…" : "Send for vendor approval"}</button>
        </form>
        )}
      </div>

      {sectionTab === "payments" && <section className="vendor-card" style={{ marginTop: 14 }}>
        <h2 style={{ fontSize: 16, marginBottom: 12 }}>Record vendor payment</h2>
        <form onSubmit={recordPayment} className="vendor-grid">
          <select className={field} value={paymentForm.vendorId} onChange={(event) => setPaymentForm({ ...paymentForm, vendorId: event.target.value })} required disabled={loading}>
            <option value="">{loading ? "Loading live vendor balances…" : "Choose vendor"}</option>
            {activeVendors.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name} · due {money(vendor.due)}</option>)}
          </select>
          <input className={field} type="number" min="0.01" step="0.01" value={paymentForm.amount} onChange={(event) => setPaymentForm({ ...paymentForm, amount: event.target.value })} placeholder="Amount (₹)" required />
          <select className={field} value={paymentForm.mode} onChange={(event) => setPaymentForm({ ...paymentForm, mode: event.target.value })}><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option></select>
          <input className={field} type="date" value={paymentForm.date} max={todayKey()} onChange={(event) => setPaymentForm({ ...paymentForm, date: event.target.value })} required />
          <input className={field} maxLength={500} value={paymentForm.note} onChange={(event) => setPaymentForm({ ...paymentForm, note: event.target.value })} placeholder="Payment note" />
          <input className={field} maxLength={200} value={paymentForm.reference} onChange={(event) => setPaymentForm({ ...paymentForm, reference: event.target.value })} placeholder="Reference / UTR" />
          <button type="submit" className={`${button} primary`} disabled={saving}>{saving ? "Saving…" : "Record payment"}</button>
        </form>
      </section>}

      {(sectionTab === "requirements" || sectionTab === "payments") && <section className="vendor-card" style={{ marginTop: 14 }}>
        <h2 style={{ fontSize: 16, marginBottom: 12 }}>{sectionTab === "requirements" ? "Stock requirements" : "Incoming payment requests"}</h2>
        <div className="vendor-grid" style={{ marginBottom: 12 }}>
          <select className={field} value={vendorId} onChange={(event) => setVendorId(event.target.value)}><option value="">All vendors</option>{vendors.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}</select>
          <select className={field} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="Pending Vendor Approval">Pending Vendor Approval</option><option value="Pending">Pending</option><option value="Approved">Approved</option><option value="Rejected">Rejected</option><option value="Paid">Paid</option></select>
          <input className={field} type="date" aria-label="Filter from date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
          <input className={field} type="date" aria-label="Filter to date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
        </div>
        {sectionTab === "requirements" && <>
        <div aria-label="Filter requirements by category" style={{ display: "flex", gap: 7, overflowX: "auto", padding: "0 0 10px" }}>
          {["all", ...categories].map((category) => <button key={category} type="button" className={button} aria-pressed={requirementCategoryFilter === category}
            style={{ minWidth: "max-content", borderColor: requirementCategoryFilter === category ? "#e88762" : undefined, color: requirementCategoryFilter === category ? "#fff" : undefined, background: requirementCategoryFilter === category ? "linear-gradient(145deg, #f47b48, #d94f30)" : undefined }}
            onClick={() => setRequirementCategoryFilter(category)}>{category === "all" ? "All categories" : category}</button>)}
        </div>
        <h3 style={{ fontSize: 13, color: "#c4ccda", margin: "14px 0 8px" }}>Stock requirements</h3>
        {allRequirements.map((entry) => (
          <article key={entry.id} style={{ padding: "12px 0", borderTop: "1px solid #293448", display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div><strong>{selectedVendor(entry.vendorId)}</strong> <span className="vendor-status">{requirementCategory(entry)}</span><div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 4 }}>{(entry.items || []).map((item) => `${item.name} × ${item.quantity} ${item.unit || ""} @ ${item.unitPrice == null ? "Vendor to quote" : money(item.unitPrice)}`).join(" · ")} · {entry.date || stampDate(entry.createdAt)}</div>{entry.note && <div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 4 }}>{entry.note}</div>}{entry.vendorRemark && <div style={{ color: "#ffd09b", fontSize: 11, marginTop: 4 }}>Vendor: {entry.vendorRemark}</div>}{entry.rateByVendor && <span className="vendor-status" style={{ marginTop: 5 }}>Rate by Vendor</span>}</div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <strong>{entry.status === "Pending Vendor Approval" && Number(entry.amount) === 0
                && (entry.items || []).every((item) => item.unitPrice == null) ? "Vendor to quote" : money(entry.amount)}</strong>
              <Status value={entry.status} />
              {entry.status === "Approved" && <button type="button" className={button} onClick={() => openRequirementEditor(entry)}>Edit rates / quantity</button>}
            </div>
          </article>
        ))}
        {!allRequirements.length && <div style={{ color: "#8592a7", fontSize: 12 }}>No stock requirements match the filters.</div>}
        </>}
        {sectionTab === "payments" && <>
        <h3 style={{ fontSize: 13, color: "#c4ccda", margin: "18px 0 8px" }}>Incoming small / advance payment requests</h3>
        {allPaymentRequests.map((entry) => (
          <article key={entry.id} style={{ padding: "12px 0", borderTop: "1px solid #293448", display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div><strong>{selectedVendor(entry.vendorId)}</strong><div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 4 }}>{entry.date || stampDate(entry.createdAt)} · requested {money(entry.amount)}{entry.note ? ` · ${entry.note}` : ""}</div>{entry.rejectionReason && <div style={{ color: "#ffb4a9", fontSize: 11, marginTop: 4 }}>Reason: {entry.rejectionReason}</div>}</div>
            <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
              {entry.status === "Pending" ? <>
                <input className={field} aria-label="Approved payment amount" type="number" min="0.01" max={entry.amount} step="0.01" style={{ width: 120 }} value={requestAmounts[entry.id] ?? entry.amount} onChange={(event) => setRequestAmounts({ ...requestAmounts, [entry.id]: event.target.value })} />
                <button type="button" className={`${button} primary`} onClick={() => decidePaymentRequest(entry, true)}>Approve</button>
                <button type="button" className={`${button} danger`} onClick={() => decidePaymentRequest(entry, false)}>Reject</button>
              </> : <><strong>{entry.status === "Approved" ? money(entry.approvedAmount) : money(entry.amount)}</strong><Status value={entry.status} /></>}
            </div>
          </article>
        ))}
        {!allPaymentRequests.length && <div style={{ color: "#8592a7", fontSize: 12 }}>No payment requests match the filters.</div>}
        </>}
      </section>}

      {sectionTab === "ledger" && <section className="vendor-card" style={{ marginTop: 14 }}>
        <div className="vendor-grid" style={{ alignItems: "center" }}>
          <h2 style={{ fontSize: 16, margin: 0 }}>Vendor passbook</h2>
          <select className={field} aria-label="Passbook vendor" value={ledgerVendorId} onChange={(event) => setLedgerVendorId(event.target.value)}><option value="">Choose vendor</option>{vendorRows.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}</select>
          <input className={field} aria-label="Passbook from date" type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
          <input className={field} aria-label="Passbook to date" type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
          <select className={field} aria-label="Passbook status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="Approved">Approved stock</option><option value="Paid">Paid</option></select>
        </div>
        {ledgerVendor && <div style={{ color: "#9ba8ba", fontSize: 11, margin: "10px 0" }}>Opening due {money(ledgerVendor.openingDue)} · Current due {money(ledgerVendor.due)}</div>}
        {ledgerData.filter((entry) => statusFilter === "all"
          || (statusFilter === "Paid" && entry.kind === "payment")
          || (statusFilter === "Approved" && entry.kind === "purchase")).map((entry) => (
          <div key={`${entry.kind}-${entry.id}`} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, padding: "11px 0", borderTop: "1px solid #293448" }}>
            <div><div style={{ fontWeight: 750, fontSize: 12 }}>{entry.description} <Status value={entry.kind === "payment" ? "Paid" : "Approved"} />{entry.rateByVendor && <span className="vendor-status">Rate by Vendor</span>}</div><div style={{ color: "#8592a7", fontSize: 10, marginTop: 4 }}>{entry.date} · {entry.kind === "payment" ? String(entry.mode || "payment").toUpperCase() : "Stock"}{entry.note ? ` · ${entry.note}` : ""}{entry.reference ? ` · Ref ${entry.reference}` : ""}</div></div>
            <div style={{ textAlign: "right", whiteSpace: "nowrap" }}><div style={{ color: entry.delta < 0 ? "#80d6ad" : "#ffd09b", fontFamily: "monospace", fontWeight: 850 }}>{entry.delta < 0 ? "−" : "+"}{money(Math.abs(entry.delta))}</div><div style={{ color: "#9ba8ba", fontSize: 10 }}>Balance {money(entry.balance)}</div></div>
          </div>
        ))}
        {ledgerVendor && !ledgerData.some((entry) => statusFilter === "all"
          || (statusFilter === "Paid" && entry.kind === "payment")
          || (statusFilter === "Approved" && entry.kind === "purchase")) && <div style={{ color: "#8592a7", padding: "14px 0", fontSize: 12 }}>No transactions match the filters.</div>}
      </section>}

      {sectionTab === "payments" && <section className="vendor-card" style={{ marginTop: 14 }}>
        <h2 style={{ fontSize: 16, marginBottom: 8 }}>Payment history</h2>
        <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 620, textAlign: "left", fontSize: 11 }}>
          <thead><tr style={{ color: "#8592a7" }}>{["Date", "Vendor", "Mode / reference", "Amount", "Actions"].map((heading) => <th key={heading} style={{ padding: "9px 8px", borderBottom: "1px solid #30394c" }}>{heading}</th>)}</tr></thead>
          <tbody>{filteredPayments.map((payment) => (
            <tr key={payment.id} style={{ borderTop: "1px solid #293448" }}>
              <td style={{ padding: "10px 8px", whiteSpace: "nowrap" }}>{payment.date || stampDate(payment.createdAt)}</td>
              <td style={{ padding: "10px 8px", fontWeight: 750 }}>{selectedVendor(payment.vendorId)}</td>
              <td style={{ padding: "10px 8px", color: "#9ba8ba" }}>{String(payment.mode || "cash").toUpperCase()} · {payment.note || "Payment"}{payment.reference ? ` · ${payment.reference}` : ""}</td>
              <td style={{ padding: "10px 8px", color: "#80d6ad", fontFamily: "monospace", whiteSpace: "nowrap" }}>{money(payment.amount)}</td>
              <td style={{ padding: "10px 8px", whiteSpace: "nowrap" }}><button type="button" className={button} onClick={() => setPaymentEditor({ ...payment, date: payment.date || todayKey(), mode: payment.mode || "cash", note: payment.note || "", reference: payment.reference || "" })}>Edit</button>{" "}<button type="button" className={`${button} danger`} onClick={() => removePayment(payment)}>Delete</button></td>
            </tr>
          ))}
          </tbody>
        </table>
        </div>
        {!filteredPayments.length && <div style={{ color: "#8592a7", padding: "12px 0", fontSize: 12 }}>No payments match the filters.</div>}
      </section>}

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
                <input className={field} inputMode="tel" value={account.phone} onChange={(event) => setAccount({ ...account, phone: event.target.value })} placeholder="10-digit number; used with access code" />
              </label>
              <div style={{ display: "grid", gap: 7, padding: 12, border: "1px solid #30394c", borderRadius: 12, background: "#101827" }}>
                <strong style={{ color: "#f5f7fb", fontSize: 12 }}>Login OTP / Access Code</strong>
                {!canManageVendorLogin && <small style={{ color: "#ffb4a9" }}>Only an Admin, Owner, or Manager can manage vendor login codes.</small>}
                <div style={{ display: "grid", gridTemplateColumns: "minmax(120px, 1fr) auto", gap: 7 }}>
                  <input className={field} inputMode="numeric" autoComplete="new-password" maxLength={6} value={account.loginCode} disabled={!canManageVendorLogin} onChange={(event) => setAccount({ ...account, loginCode: event.target.value.replace(/\D/g, "").slice(0, 6) })} placeholder="Custom 4–6 digit PIN" />
                  <button type="button" className={button} disabled={!canManageVendorLogin || !editingVendor || loginCodeBusyVendorId === "account"} onClick={async () => {
                    if (!canManageVendorLogin || !editingVendor) return;
                    setLoginCodeBusyVendorId("account");
                    try {
                      const result = await httpsCallable(functions, "generateVendorLoginCode")({ vendorId: editingVendor, mode: account.loginCodeMode });
                      const code = result.data?.code;
                      if (!/^\d{6}$/.test(String(code || ""))) throw new Error("The login service returned an invalid code.");
                      setAccount((current) => ({ ...current, loginCode: code }));
                      setLoginCodes((current) => ({ ...current, [editingVendor]: code }));
                      showNotice("Login code generated and saved.");
                    } catch (error) {
                      showNotice(`Could not generate vendor login code: ${vendorLoginErrorText(error)}`, "error");
                    } finally {
                      setLoginCodeBusyVendorId("");
                    }
                  }}>{loginCodeBusyVendorId === "account" ? "Generating…" : "Generate 6-digit OTP"}</button>
                </div>
                <select className={field} value={account.loginCodeMode} disabled={!canManageVendorLogin} onChange={(event) => setAccount({ ...account, loginCodeMode: event.target.value })}>
                  <option value="one-time">One-time OTP (valid until used)</option>
                  <option value="reusable">Reusable PIN (until regenerated or disabled)</option>
                </select>
                <small style={{ color: "#9ba8ba", lineHeight: 1.5 }}>
                  {account.loginCode
                    ? "Saving this account will activate the entered code."
                    : editingVendor && vendors.find((vendor) => vendor.id === editingVendor)?.loginEnabled === true
                      ? "Login is enabled. Leave this blank to keep the current code, or enter a new one to regenerate."
                      : "Generate an OTP or enter a 4–6 digit PIN; a valid phone number is required."}
                </small>
              </div>
              <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Opening due carried from Reports
                <input className={field} type="number" min="0" step="0.01" value={account.openingDue} onChange={(event) => setAccount({ ...account, openingDue: event.target.value })} />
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
        <div role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setRequirementEditor(null); }} style={{ position: "fixed", inset: 0, zIndex: 300, display: "grid", placeItems: "center", padding: 16, background: "rgba(0,0,0,.72)" }}>
          <form role="dialog" aria-modal="true" aria-labelledby="vendor-requirement-edit-title" className="vendor-card" onSubmit={saveRequirementRates} style={{ width: "min(100%, 700px)", maxHeight: "90vh", overflowY: "auto" }}>
            <h2 id="vendor-requirement-edit-title" style={{ fontSize: 18 }}>Review approved stock rates</h2>
            <p style={{ color: "#9ba8ba", fontSize: 12 }}>{selectedVendor(requirementEditor.vendorId)} · {requirementEditor.category}</p>
            <div style={{ display: "grid", gap: 8 }}>
              {requirementEditor.items.map((item, index) => (
                <div key={`${requirementEditor.id}-${index}`} style={{ display: "grid", gridTemplateColumns: "minmax(110px, 1.4fr) minmax(70px, .7fr) minmax(70px, .7fr) minmax(85px, .9fr) minmax(90px, .9fr)", gap: 6, alignItems: "center" }}>
                  <input className={field} aria-label={`Requirement item ${index + 1}`} maxLength={100} value={item.name} onChange={(event) => setRequirementEditor({ ...requirementEditor, items: requirementEditor.items.map((row, rowIndex) => rowIndex === index ? { ...row, name: event.target.value } : row) })} />
                  <input className={field} aria-label={`Quantity ${index + 1}`} type="number" min="0.01" step="0.01" value={item.quantity} onChange={(event) => setRequirementEditor({ ...requirementEditor, items: requirementEditor.items.map((row, rowIndex) => rowIndex === index ? { ...row, quantity: event.target.value } : row) })} />
                  <input className={field} aria-label={`Unit ${index + 1}`} maxLength={20} value={item.unit} onChange={(event) => setRequirementEditor({ ...requirementEditor, items: requirementEditor.items.map((row, rowIndex) => rowIndex === index ? { ...row, unit: event.target.value } : row) })} />
                  <input className={field} aria-label={`Unit rate ${index + 1}`} type="number" min="0" step="0.01" value={item.unitPrice} onChange={(event) => setRequirementEditor({ ...requirementEditor, items: requirementEditor.items.map((row, rowIndex) => rowIndex === index ? { ...row, unitPrice: event.target.value } : row) })} />
                  <strong style={{ color: "#ffd09b", fontSize: 11 }}>{money(Number(item.quantity) * Number(item.unitPrice))}</strong>
                </div>
              ))}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", margin: "14px 0", color: "#ffd09b", fontWeight: 850 }}>
              <span>Corrected total</span>
              <span>{money(requirementEditor.items.reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0), 0))}</span>
            </div>
            <label style={{ display: "flex", gap: 7, alignItems: "center", color: "#c4ccda", fontSize: 11, marginBottom: 14 }}>
              <input type="checkbox" checked={requirementEditor.free} onChange={(event) => setRequirementEditor({ ...requirementEditor, free: event.target.checked })} />
              Mark requirement free / zero cost
            </label>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="submit" className={`${button} primary`}>Save rates &amp; recalculate due</button>
              <button type="button" className={button} onClick={() => setRequirementEditor(null)}>Cancel</button>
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
    </div>
  );
}
