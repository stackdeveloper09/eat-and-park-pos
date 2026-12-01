import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import {
  onAuthStateChanged,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signOut,
} from "firebase/auth";
import { addDoc, collection, doc, getDoc, getDocs, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { auth, db } from "./firebase";
import { vendorCategory } from "./lib/vendorCategories";
import { normalizeIndianPhone } from "./lib/vendorPhone";
import { buildVendorLedger, calculateVendorDue } from "./lib/vendorLedger";
import "./AttendanceApp.css";
import "./VendorPortal.css";

function currency(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

function StatusBadge({ value }) {
  const status = String(value || "Pending").toLowerCase();
  return <span className="vendor-status" data-status={status}>{value || "Pending"}</span>;
}

function dateKey() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
const nowMillis = () => Date.now();

function errorText(error) {
  const messages = {
    "auth/invalid-phone-number": "Enter a valid Indian mobile number.",
    "auth/invalid-verification-code": "That SMS code is incorrect. Check it and try again.",
    "auth/code-expired": "That SMS code has expired. Request a new code.",
    "auth/too-many-requests": "Too many attempts. Wait a while before trying again.",
    "auth/quota-exceeded": "SMS quota has been reached. Contact the restaurant administrator.",
    "auth/operation-not-allowed": "Phone sign-in is not enabled for this Firebase project.",
    "auth/captcha-check-failed": "Phone verification failed. Check this site's Firebase authorized domain and retry.",
    "auth/unauthorized-domain": "This site is not authorized for Firebase Phone Authentication.",
    "permission-denied": "Could not verify vendor access. Ensure the updated Firestore rules are deployed, then contact the restaurant administrator.",
  };
  return messages[error?.code] || error?.message || "Something went wrong. Please try again.";
}

function sortNewestFirst(left, right) {
  return String(right.date || "").localeCompare(String(left.date || ""))
    || Number(right.createdAt || 0) - Number(left.createdAt || 0);
}

export default function VendorPortal() {
  const vendorRequestRef = useRef(0);
  const ledgerRequestRef = useRef(0);
  const initialLedgerSnapshotsRef = useRef(0);
  const recaptchaRef = useRef(null);
  const [authUser, setAuthUser] = useState(null);
  const [vendor, setVendor] = useState(null);
  const [phone, setPhone] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [confirmationResult, setConfirmationResult] = useState(null);
  const [sendingCode, setSendingCode] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [vendorLoading, setVendorLoading] = useState(true);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [purchases, setPurchases] = useState([]);
  const [payments, setPayments] = useState([]);
  const [requirements, setRequirements] = useState([]);
  const [paymentRequests, setPaymentRequests] = useState([]);
  const [paymentRequestForm, setPaymentRequestForm] = useState({ amount: "", note: "", mode: "cash" });
  const [requirementRemarks, setRequirementRemarks] = useState({});
  const [requestSending, setRequestSending] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [error, setError] = useState("");
  const [ledgerError, setLedgerError] = useState("");
  const [requirementQuotes, setRequirementQuotes] = useState({});
  const [freeRequirements, setFreeRequirements] = useState({});
  const [adminWhatsAppNumber, setAdminWhatsAppNumber] = useState("");
  const [paymentRequestShareUrl, setPaymentRequestShareUrl] = useState("");
  const [paymentRequestNotice, setPaymentRequestNotice] = useState("");

  const loadVendor = useCallback(async (user) => {
    const requestId = ++vendorRequestRef.current;
    setError("");
    setVendor(null);
    setPurchases([]);
    setPayments([]);
    setRequirements([]);
    setPaymentRequests([]);
    setLedgerError("");
    setLedgerLoading(false);
    setVendorLoading(true);
    try {
      const token = await user.getIdTokenResult();
      let accountSnapshot;
      const vendorId = token.claims.vendorId;
      if (typeof vendorId === "string" && token.claims.vendorRole === "vendor") {
        accountSnapshot = await getDoc(doc(db, "vendors", vendorId));
      } else {
        const normalizedPhone = normalizeIndianPhone(user.phoneNumber || token.claims.phone_number);
        if (!normalizedPhone) {
          setError("Sign in with SMS verification using the phone number registered to your vendor account.");
          return;
        }
        const matches = await getDocs(query(
          collection(db, "vendors"),
          where("phone", "==", normalizedPhone),
        ));
        if (matches.empty) {
          setError("This phone number is not registered to a vendor account. Contact the restaurant administrator.");
          return;
        }
        if (matches.size !== 1) {
          setError("This phone number is linked to multiple vendor accounts. Contact the restaurant administrator.");
          return;
        }
        accountSnapshot = matches.docs[0];
      }
      if (requestId !== vendorRequestRef.current) return;
      if (!accountSnapshot.exists()) {
        setError("This phone number is not registered to a vendor account. Contact the restaurant administrator.");
        return;
      }
      if (accountSnapshot.data().active === false || accountSnapshot.data().loginEnabled !== true) {
        setError("Phone login is disabled for this vendor account. Contact the restaurant administrator.");
        return;
      }
      setLedgerLoading(true);
      setVendor({ id: accountSnapshot.id, ...accountSnapshot.data() });
    } catch (loadError) {
      if (requestId === vendorRequestRef.current) setError("Could not load your vendor account: " + errorText(loadError));
    } finally {
      if (requestId === vendorRequestRef.current) setVendorLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      if (user) {
        loadVendor(user);
      } else {
        vendorRequestRef.current += 1;
        setVendor(null);
        setVendorLoading(false);
        setLedgerLoading(false);
        setPurchases([]);
        setPayments([]);
        setRequirements([]);
        setPaymentRequests([]);
        setConfirmationResult(null);
        setSmsCode("");
      }
    });
    return () => {
      unsubscribe();
      vendorRequestRef.current += 1;
    };
  }, [loadVendor]);

  useEffect(() => () => {
    recaptchaRef.current?.clear();
    recaptchaRef.current = null;
  }, []);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [drawerOpen]);

  useEffect(() => {
    if (!vendor?.id) return undefined;
    return onSnapshot(doc(db, "vendors", vendor.id), (snapshot) => {
      if (!snapshot.exists() || snapshot.data().active === false || snapshot.data().loginEnabled !== true) {
        setVendor(null);
        setError("This vendor login is disabled. Contact the restaurant administrator.");
        setLedgerLoading(false);
        return;
      }
      setVendor({ id: snapshot.id, ...snapshot.data() });
    }, (loadError) => {
      setError("Could not refresh vendor account: " + errorText(loadError));
    });
  }, [vendor?.id]);

  useEffect(() => {
    if (!vendor?.id) {
      return undefined;
    }
    return onSnapshot(doc(db, "vendorSettings", "main"), (snapshot) => {
      setAdminWhatsAppNumber(snapshot.exists() ? snapshot.data().adminWhatsAppNumber || "" : "");
    }, (settingsError) => {
      console.error("Could not load vendor settings:", settingsError);
      setLedgerError("Could not load payment-request contact settings: " + errorText(settingsError));
    });
  }, [vendor?.id]);

  useEffect(() => {
    if (!vendor) {
      return undefined;
    }

    const requestId = ++ledgerRequestRef.current;
    initialLedgerSnapshotsRef.current = 0;
    const markLoaded = () => {
      initialLedgerSnapshotsRef.current += 1;
      if (initialLedgerSnapshotsRef.current === 4 && requestId === ledgerRequestRef.current) setLedgerLoading(false);
    };
    const handleError = (loadError) => {
      if (requestId !== ledgerRequestRef.current) return;
      setLedgerError("Could not load your ledger: " + errorText(loadError));
      setLedgerLoading(false);
    };
    const unsubscribers = [
      onSnapshot(query(collection(db, "expenses"), where("vendorId", "==", vendor.id)), (snapshot) => {
        if (requestId !== ledgerRequestRef.current) return;
        setPurchases(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
          .filter((item) => item.mode === "credit").sort(sortNewestFirst));
        markLoaded();
      }, handleError),
      onSnapshot(query(collection(db, "vendorPayments"), where("vendorId", "==", vendor.id)), (snapshot) => {
        if (requestId !== ledgerRequestRef.current) return;
        setPayments(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort(sortNewestFirst));
        markLoaded();
      }, handleError),
      onSnapshot(query(collection(db, "vendorRequirements"), where("vendorId", "==", vendor.id)), (snapshot) => {
        if (requestId !== ledgerRequestRef.current) return;
        setRequirements(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort(sortNewestFirst));
        markLoaded();
      }, handleError),
      onSnapshot(query(collection(db, "vendorPaymentRequests"), where("vendorId", "==", vendor.id)), (snapshot) => {
        if (requestId !== ledgerRequestRef.current) return;
        setPaymentRequests(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort(sortNewestFirst));
        markLoaded();
      }, handleError),
    ];
    return () => {
      ledgerRequestRef.current += 1;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [vendor]);

  const sendSmsCode = async () => {
    if (sendingCode || verifying) return;
    const normalizedPhone = normalizeIndianPhone(phone);
    if (!normalizedPhone) {
      setError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    setError("");
    setSendingCode(true);
    try {
      if (!recaptchaRef.current) {
        recaptchaRef.current = new RecaptchaVerifier(auth, "vendor-phone-recaptcha", {
          size: "invisible",
        });
      }
      const result = await signInWithPhoneNumber(auth, `+91${normalizedPhone}`, recaptchaRef.current);
      setPhone(normalizedPhone);
      setSmsCode("");
      setConfirmationResult(result);
    } catch (sendError) {
      recaptchaRef.current?.clear();
      recaptchaRef.current = null;
      const container = document.getElementById("vendor-phone-recaptcha");
      if (container) container.innerHTML = "";
      setError(errorText(sendError));
    } finally {
      setSendingCode(false);
    }
  };

  const verifySmsCode = async () => {
    if (verifying || !confirmationResult) return;
    if (!/^\d{6}$/.test(smsCode)) {
      setError("Enter the six-digit SMS verification code.");
      return;
    }
    setError("");
    setVerifying(true);
    try {
      await confirmationResult.confirm(smsCode);
      setConfirmationResult(null);
      setSmsCode("");
    } catch (verifyError) {
      setError(errorText(verifyError));
    } finally {
      setVerifying(false);
    }
  };

  const logout = async () => {
    try {
      await signOut(auth);
      setVendor(null);
      setPhone("");
      setSmsCode("");
      setConfirmationResult(null);
      setError("");
    } catch (logoutError) {
      setError("Could not sign out: " + errorText(logoutError));
    }
  };

  const respondToRequirement = async (item, status) => {
    if (item.status !== "Pending Vendor Approval") return;
    const remark = requirementRemarks[item.id] || "";
    let update = {
      status,
      vendorRemark: remark.trim(),
      respondedAt: nowMillis(),
    };
    if (status === "Approved") {
      const quoteItems = requirementQuotes[item.id] || (item.items || []).map((stock) => ({
        ...stock,
        quantity: String(stock.quantity ?? ""),
        unitPrice: stock.unitPrice == null ? "" : String(stock.unitPrice),
        total: stock.total == null ? "" : String(stock.total),
      }));
      if (!quoteItems.length || quoteItems.length > 50) {
        setLedgerError("This stock requirement has no valid item rows.");
        return;
      }
      const quotedItems = [];
      for (const stock of quoteItems) {
        const quantity = Number(stock.quantity);
        const rate = stock.unitPrice === "" ? NaN : Number(stock.unitPrice);
        const enteredTotal = stock.total === "" ? NaN : Number(stock.total);
        if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1000000
          || (!Number.isFinite(rate) && !Number.isFinite(enteredTotal))
          || (Number.isFinite(rate) && rate < 0)
          || (Number.isFinite(enteredTotal) && enteredTotal < 0)) {
          setLedgerError("Enter a valid delivered quantity and either a unit rate or item total for every item.");
          return;
        }
        const total = Number.isFinite(enteredTotal) ? enteredTotal : quantity * rate;
        const unitPrice = Number.isFinite(enteredTotal) ? total / quantity : rate;
        quotedItems.push({
          name: String(stock.name || "").trim(),
          quantity,
          unit: String(stock.unit || "").trim(),
          unitPrice,
          total,
        });
      }
      const amount = quotedItems.reduce((sum, stock) => sum + stock.total, 0);
      if (!Number.isFinite(amount) || amount > 100000000
        || (amount === 0 && freeRequirements[item.id] !== true)) {
        setLedgerError(amount === 0
          ? "Confirm that the entire requirement is free / zero cost before approving."
          : "The total amount is invalid or exceeds the allowed limit.");
        return;
      }
      update = {
        ...update,
        status: "Approved",
        items: quotedItems,
        amount,
        rateByVendor: true,
        pricingSource: "vendor",
        free: amount === 0,
      };
    }
    try {
      await updateDoc(doc(db, "vendorRequirements", item.id), update);
      setRequirementRemarks((current) => ({ ...current, [item.id]: "" }));
      setLedgerError("");
    } catch (actionError) {
      setLedgerError("Could not update stock requirement: " + errorText(actionError));
    }
  };

  const submitPaymentRequest = async (event) => {
    event.preventDefault();
    const amount = Number(paymentRequestForm.amount);
    if (!vendor || !Number.isFinite(amount) || amount <= 0) {
      setLedgerError("Enter a valid payment amount greater than zero.");
      return;
    }
    setRequestSending(true);
    try {
      await addDoc(collection(db, "vendorPaymentRequests"), {
        vendorId: vendor.id,
        amount,
        note: paymentRequestForm.note.trim(),
        mode: paymentRequestForm.mode,
        date: dateKey(),
        status: "Pending",
        createdAt: nowMillis(),
      });
      const message = [
        `Payment request from ${vendor.name}`,
        `Category: ${vendorCategory(vendor)}`,
        `Requested amount: ${currency(amount)}`,
        `Current due: ${currency(totalDue)}`,
        paymentRequestForm.note.trim() ? `Note: ${paymentRequestForm.note.trim()}` : "",
      ].filter(Boolean).join("\n");
      const normalizedAdminPhone = normalizeIndianPhone(adminWhatsAppNumber);
      setPaymentRequestShareUrl(normalizedAdminPhone
        ? `https://wa.me/91${normalizedAdminPhone}?text=${encodeURIComponent(message)}`
        : "");
      setPaymentRequestNotice(normalizedAdminPhone
        ? "Request saved as Pending. Send it to the restaurant on WhatsApp."
        : "Request saved as Pending. The restaurant WhatsApp number is not configured.");
      setPaymentRequestForm({ amount: "", note: "", mode: "cash" });
      setLedgerError("");
    } catch (actionError) {
      setLedgerError("Could not submit payment request: " + errorText(actionError));
    } finally {
      setRequestSending(false);
    }
  };

  const quoteItemsFor = (item) => requirementQuotes[item.id] || (item.items || []).map((stock) => ({
    ...stock,
    quantity: String(stock.quantity ?? ""),
    unitPrice: stock.unitPrice == null ? "" : String(stock.unitPrice),
    total: stock.total == null ? "" : String(stock.total),
  }));
  const updateRequirementQuote = (item, index, field, value) => {
    setRequirementQuotes((current) => {
      const currentItems = current[item.id] || (item.items || []).map((stock) => ({
        ...stock,
        quantity: String(stock.quantity ?? ""),
        unitPrice: stock.unitPrice == null ? "" : String(stock.unitPrice),
        total: stock.total == null ? "" : String(stock.total),
      }));
      const items = currentItems.map((stock, itemIndex) => {
        if (itemIndex !== index) return stock;
        const updated = { ...stock, [field]: value };
        const quantity = Number(updated.quantity);
        if (field === "quantity") {
          if (updated.unitPrice !== "" && Number.isFinite(Number(updated.unitPrice))) {
            updated.total = String(quantity * Number(updated.unitPrice));
          } else if (updated.total !== "" && quantity > 0) {
            updated.unitPrice = String(Number(updated.total) / quantity);
          }
        } else if (field === "unitPrice") {
          updated.total = value === "" || !Number.isFinite(quantity) ? "" : String(quantity * Number(value));
        } else if (field === "total") {
          updated.unitPrice = value === "" || !Number.isFinite(quantity) || quantity <= 0
            ? ""
            : String(Number(value) / quantity);
        }
        return updated;
      });
      return { ...current, [item.id]: items };
    });
  };

  const purchaseTotal = purchases.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const paidTotal = payments.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const approvedRequirements = requirements.filter((item) => item.status === "Approved");
  const approvedStockTotal = approvedRequirements.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const totalDue = calculateVendorDue({ openingDue: vendor?.openingDue, expenses: purchases, requirements, payments });
  const ledger = buildVendorLedger({ openingDue: vendor?.openingDue, expenses: purchases, requirements, payments });
  const pendingStockCount = requirements.filter((item) => item.status === "Pending Vendor Approval").length;
  const pendingPaymentCount = paymentRequests.filter((item) => item.status === "Pending").length;
  const inDateRange = (item) => {
    const date = String(item.date || (item.createdAt ? new Date(item.createdAt).toISOString().slice(0, 10) : ""));
    return (!dateFrom || date >= dateFrom) && (!dateTo || date <= dateTo);
  };
  const requirementCategory = (item) => item.category ? vendorCategory(item) : vendorCategory(vendor);
  const matchesStatus = (status) => statusFilter === "all"
    || (statusFilter === "pending" && String(status || "").toLowerCase().startsWith("pending"))
    || String(status || "").toLowerCase() === statusFilter;
  const filteredRequirements = requirements.filter((item) =>
    matchesStatus(item.status || "Pending Vendor Approval")
    && inDateRange(item));
  const filteredPaymentRequests = paymentRequests.filter((item) =>
    matchesStatus(item.status || "Pending")
    && inDateRange(item));
  const filteredLedger = ledger.filter(inDateRange);
  const scrollToPortalSection = (sectionId) => {
    setDrawerOpen(false);
    document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const adminWhatsAppUrl = normalizeIndianPhone(adminWhatsAppNumber)
    ? `https://wa.me/91${normalizeIndianPhone(adminWhatsAppNumber)}?text=${encodeURIComponent(`Hello, ${vendor?.name || "vendor"} needs assistance with their vendor account.`)}`
    : "";

  return (
    <main className="attendance-app vendor-portal-shell">
      <section className="attendance-login vendor-portal-card">
        <header className="vendor-portal-header">
          <button type="button" className="vendor-portal-icon-button" aria-label="Open vendor navigation"
            aria-expanded={drawerOpen} aria-controls="vendor-portal-drawer" onClick={() => setDrawerOpen(true)}>≡</button>
          <div className="vendor-portal-header-title"><strong>Eat &amp; Park</strong><small>VENDOR PORTAL</small></div>
          <button type="button" className="vendor-portal-logout" onClick={logout} disabled={!authUser}>Logout</button>
        </header>

        {drawerOpen && <>
          <button type="button" className="vendor-portal-drawer-backdrop" aria-label="Close vendor navigation" onClick={() => setDrawerOpen(false)} />
          <nav id="vendor-portal-drawer" className="vendor-portal-drawer" role="dialog" aria-modal="true" aria-label="Vendor portal navigation">
            <div className="vendor-portal-drawer-heading">
              <div><strong>Vendor Portal</strong><small>{vendor?.name || "Account navigation"}</small></div>
              <button type="button" className="attendance-menu-button" aria-label="Close navigation" onClick={() => setDrawerOpen(false)}>×</button>
            </div>
            <button type="button" className="vendor-portal-drawer-item" disabled={!vendor} onClick={() => scrollToPortalSection("vendor-overview")}>
              <span>Overview / Due Summary</span>{vendor && <span>{currency(totalDue)}</span>}
            </button>
            <button type="button" className="vendor-portal-drawer-item" disabled={!vendor} onClick={() => scrollToPortalSection("vendor-stock-requests")}>
              <span>Stock Requests</span>{pendingStockCount > 0 && <b className="vendor-portal-count">{pendingStockCount}</b>}
            </button>
            <button type="button" className="vendor-portal-drawer-item" disabled={!vendor} onClick={() => scrollToPortalSection("vendor-payment-request")}>
              <span>Request Payment</span>{pendingPaymentCount > 0 && <b className="vendor-portal-count">{pendingPaymentCount}</b>}
            </button>
            <button type="button" className="vendor-portal-drawer-item" disabled={!vendor} onClick={() => scrollToPortalSection("vendor-passbook")}>
              <span>Passbook / Ledger</span>
            </button>
            {adminWhatsAppUrl
              ? <a className="vendor-portal-drawer-item" href={adminWhatsAppUrl} target="_blank" rel="noreferrer" onClick={() => setDrawerOpen(false)}>Contact Admin on WhatsApp</a>
              : <button type="button" className="vendor-portal-drawer-item" disabled>Contact Admin on WhatsApp</button>}
            <button type="button" className="vendor-portal-drawer-item vendor-portal-drawer-logout" disabled={!authUser} onClick={logout}>Logout</button>
          </nav>
        </>}

        {error && <div role="alert" className="vendor-portal-alert">{error}</div>}
        {authUser ? (
          vendorLoading ? (
            <div role="status" className="vendor-portal-loading">Checking vendor account…</div>
          ) : vendor ? (
            <>
              <section id="vendor-overview" aria-label="Vendor due summary">
                <div className="vendor-portal-account">
                  <div>
                    <div className="attendance-eyebrow">Supplier account</div>
                    <h1>{vendor.name}</h1>
                    <div className="vendor-portal-muted">Registered phone · +91 {vendor.phone}</div>
                  </div>
                  <span className="vendor-status">{vendorCategory(vendor)}</span>
                </div>
                {ledgerError && <div role="alert" className="vendor-portal-alert">{ledgerError}</div>}
                <div className="vendor-portal-due-hero">
                  <small>Current Due</small>
                  <strong aria-live="polite">{ledgerLoading ? "Loading…" : currency(totalDue)}</strong>
                  <span>{approvedRequirements.length} approved stock order{approvedRequirements.length === 1 ? "" : "s"}</span>
                </div>
                <div className="vendor-portal-summary-grid">
                  <div className="vendor-portal-summary-card">
                    <small>Approved Stock</small>
                    <strong>{ledgerLoading ? "Loading…" : currency(approvedStockTotal)}</strong>
                  </div>
                  <div className="vendor-portal-summary-card">
                    <small>Total Paid</small>
                    <strong>{ledgerLoading ? "Loading…" : currency(paidTotal)}</strong>
                  </div>
                </div>
                <div className="vendor-portal-muted vendor-portal-due-breakdown">
                  Opening due {currency(vendor.openingDue)} + legacy credit {currency(purchaseTotal)} + approved stock {currency(approvedStockTotal)} − payments {currency(paidTotal)}
                </div>
              </section>

              <div className="vendor-portal-status-filters" aria-label="Filter requests by status">
                {[["all", "All"], ["pending", "Pending"], ["approved", "Approved"], ["rejected", "Rejected"]].map(([value, label]) => (
                  <button key={value} type="button" className="vendor-portal-status-filter" aria-pressed={statusFilter === value}
                    onClick={() => setStatusFilter(value)}>{label}</button>
                ))}
              </div>
              <div className="vendor-portal-date-filters">
                <label>From date<input className="vendor-portal-field" aria-label="Filter from date" type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} /></label>
                <label>To date<input className="vendor-portal-field" aria-label="Filter to date" type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></label>
              </div>

              <form id="vendor-payment-request" className="vendor-portal-section vendor-portal-form" onSubmit={submitPaymentRequest}>
                <h2 className="vendor-portal-section-title">Request a small / advance payment</h2>
                <input className="vendor-portal-field" aria-label="Payment request amount" type="number" min="0.01" step="0.01" value={paymentRequestForm.amount}
                  onChange={(event) => setPaymentRequestForm({ ...paymentRequestForm, amount: event.target.value })} placeholder="Amount (₹)" required />
                <select className="vendor-portal-field" aria-label="Requested payment mode" value={paymentRequestForm.mode}
                  onChange={(event) => setPaymentRequestForm({ ...paymentRequestForm, mode: event.target.value })}>
                  <option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option>
                </select>
                <input className="vendor-portal-field" aria-label="Payment request note" value={paymentRequestForm.note}
                  onChange={(event) => setPaymentRequestForm({ ...paymentRequestForm, note: event.target.value })}
                  placeholder="Optional note" maxLength={500} />
                <button type="submit" className="attendance-primary-button" disabled={requestSending || ledgerLoading}>
                  <span>{requestSending ? "Sending…" : "Submit request"}</span><span>→</span>
                </button>
                {paymentRequestNotice && <div role="status" className="vendor-portal-notice">
                  {paymentRequestNotice}
                  <div className="vendor-portal-payment-share">
                    {paymentRequestShareUrl && <a href={paymentRequestShareUrl} target="_blank" rel="noreferrer" className="attendance-primary-button">Send Request on WhatsApp</a>}
                    <button type="button" className="vendor-portal-text-button" onClick={() => { setPaymentRequestNotice(""); setPaymentRequestShareUrl(""); }}>Dismiss</button>
                  </div>
                </div>}
              </form>

              <section id="vendor-stock-requests" className="vendor-portal-section" aria-label="Stock requests">
                <h2 className="vendor-portal-section-title">Stock Requests</h2>
                <div className="vendor-portal-list">
                  {filteredRequirements.map((item) => (
                    <article key={item.id} className="vendor-portal-stock-item">
                      <div className="vendor-portal-stock-heading">
                        <strong className="vendor-portal-stock-description">
                          {(item.items || []).map((stock) => `${stock.name} × ${stock.quantity} ${stock.unit || ""}${stock.unitPrice == null ? "" : ` @ ${currency(stock.unitPrice)}`}`).join(" · ") || item.description || "Stock requirement"}
                        </strong>
                        <StatusBadge value={item.status || "Pending Vendor Approval"} />
                      </div>
                      <div className="vendor-portal-stock-meta">
                        <span className="vendor-status">{requirementCategory(item)}</span>
                        {item.rateByVendor && <span className="vendor-status">Rate by Vendor</span>}
                        <span>{item.date || "Date unavailable"}</span>
                      </div>
                      {item.note && <p className="vendor-portal-muted">{item.note}</p>}
                      <div className="vendor-portal-stock-amount">
                        {item.status === "Pending Vendor Approval" && Number(item.amount) === 0
                          && (item.items || []).every((stock) => stock.unitPrice == null)
                          ? "Vendor to quote"
                          : currency(item.amount)}
                      </div>
                      {item.status === "Pending Vendor Approval" && <>
                        <div className="vendor-portal-quote-grid">
                          {quoteItemsFor(item).map((stock, index) => (
                            <Fragment key={`${item.id}-${index}`}>
                              <strong className="vendor-portal-quote-name">{stock.name} · {stock.unit}</strong>
                              <input className="vendor-portal-field" aria-label={`Delivered quantity for ${stock.name}`} type="number" min="0.01" step="0.01"
                                value={stock.quantity} onChange={(event) => updateRequirementQuote(item, index, "quantity", event.target.value)} placeholder="Qty" />
                              <input className="vendor-portal-field" aria-label={`Unit rate for ${stock.name}`} type="number" min="0" step="0.01"
                                value={stock.unitPrice} onChange={(event) => updateRequirementQuote(item, index, "unitPrice", event.target.value)} placeholder="Rate ₹" />
                              <input className="vendor-portal-field" aria-label={`Item total for ${stock.name}`} type="number" min="0" step="0.01"
                                value={stock.total} onChange={(event) => updateRequirementQuote(item, index, "total", event.target.value)} placeholder="Item total ₹" />
                            </Fragment>
                          ))}
                        </div>
                        <div className="vendor-portal-grand-total">
                          <span>Grand total</span>
                          <strong>{currency(quoteItemsFor(item).reduce((sum, stock) => sum + (Number(stock.total) || 0), 0))}</strong>
                        </div>
                        <label className="vendor-portal-free-check">
                          <input type="checkbox" checked={freeRequirements[item.id] === true} onChange={(event) => setFreeRequirements((current) => ({ ...current, [item.id]: event.target.checked }))} />
                          Mark this requirement free / zero cost
                        </label>
                        <input className="vendor-portal-field" aria-label="Remark on stock requirement" value={requirementRemarks[item.id] || ""}
                          onChange={(event) => setRequirementRemarks({ ...requirementRemarks, [item.id]: event.target.value })}
                          placeholder="Optional remark / price correction" maxLength={500} />
                        <div className="vendor-portal-quote-actions">
                          <button type="button" className="attendance-primary-button" onClick={() => respondToRequirement(item, "Approved")}>
                            <span>Approve &amp; Submit</span><span>✓</span>
                          </button>
                          <button type="button" className="vendor-portal-reject-button" onClick={() => respondToRequirement(item, "Rejected")}>Reject</button>
                        </div>
                      </>}
                      {item.vendorRemark && <div className="vendor-portal-muted vendor-portal-remark">Remark: {item.vendorRemark}</div>}
                    </article>
                  ))}
                  {!ledgerLoading && filteredRequirements.length === 0 && <div className="vendor-portal-empty">No stock requests match these filters.</div>}
                </div>
              </section>

              <section className="vendor-portal-section" aria-label="Payment requests">
                <h2 className="vendor-portal-section-title">Payment Requests</h2>
                <div className="vendor-portal-list">
                  {filteredPaymentRequests.map((item) => (
                    <article key={item.id} className="vendor-portal-payment-row">
                      <div className="vendor-portal-stock-heading">
                        <strong>{currency(item.amount)}</strong><StatusBadge value={item.status} />
                      </div>
                      <div className="vendor-portal-muted">{item.date || "Date unavailable"}{item.note ? ` · ${item.note}` : ""}</div>
                      {item.rejectionReason && <div className="vendor-portal-rejection">{item.rejectionReason}</div>}
                      {item.status === "Approved" && <div className="vendor-portal-paid-amount">Paid {currency(item.approvedAmount)}</div>}
                    </article>
                  ))}
                  {!ledgerLoading && filteredPaymentRequests.length === 0 && <div className="vendor-portal-empty">No payment requests match these filters.</div>}
                </div>
              </section>

              <section id="vendor-passbook" className="vendor-portal-section" aria-label="Passbook and ledger">
                <h2 className="vendor-portal-section-title">Passbook · running balance</h2>
                <div className="vendor-portal-list">
                  {filteredLedger.map((item) => (
                    <article key={`${item.kind}-${item.id}`} className="vendor-portal-ledger-row">
                      <div>
                        <strong className="vendor-portal-ledger-description">{item.description}</strong>
                        <div className="vendor-portal-muted vendor-portal-ledger-meta">
                          {item.date || "Date unavailable"} · {item.kind === "payment" ? String(item.mode || "cash").toUpperCase() : "Stock"}
                          {item.reference ? ` · ${item.reference}` : ""} {item.rateByVendor && <span className="vendor-status">Rate by Vendor</span>}
                        </div>
                      </div>
                      <div className="vendor-portal-ledger-balance">
                        <strong className={item.delta < 0 ? "is-credit" : "is-debit"}>
                          {item.delta < 0 ? "−" : "+"}{currency(Math.abs(item.delta))}
                        </strong>
                        <small>Balance {currency(item.balance)}</small>
                      </div>
                    </article>
                  ))}
                  {!ledgerLoading && filteredLedger.length === 0 && <div className="vendor-portal-empty">No transactions in this date range.</div>}
                </div>
              </section>
            </>
          ) : (
            <div className="vendor-portal-unlinked">
              <p>{error || "This phone is not linked to an active vendor account. Contact the restaurant administrator."}</p>
              <button type="button" onClick={logout} className="attendance-primary-button"><span>Use another phone</span><span>↪</span></button>
            </div>
          )
        ) : (
          <div className="vendor-portal-login">
            <div className="attendance-eyebrow">Supplier account</div>
            <h1>Vendor login</h1>
            <p className="vendor-portal-muted">Verify the phone number registered with the restaurant to view your account ledger.</p>
            <div id="vendor-phone-recaptcha"></div>
            {!confirmationResult ? <>
              <label>Registered phone number
                <input className="vendor-portal-field" type="tel" inputMode="tel" autoComplete="tel" maxLength={16}
                  value={phone} placeholder="+91, 0, or 10-digit number" onChange={(event) => setPhone(event.target.value)} />
              </label>
              <p className="vendor-portal-muted">Firebase will send a one-time SMS verification code to the registered phone.</p>
              <button type="button" className="attendance-primary-button" disabled={sendingCode || !normalizeIndianPhone(phone)} onClick={sendSmsCode}>
                <span>{sendingCode ? "Sending SMS…" : "Send verification code"}</span><span>→</span>
              </button>
            </> : <>
              <p className="vendor-portal-muted">Enter the SMS code sent to +91 {normalizeIndianPhone(phone)}.</p>
              <label>SMS verification code
                <input className="vendor-portal-field" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
                  value={smsCode} placeholder="6-digit code" onChange={(event) => setSmsCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
              </label>
              <button type="button" className="attendance-primary-button" disabled={verifying || !/^\d{6}$/.test(smsCode)} onClick={verifySmsCode}>
                <span>{verifying ? "Verifying…" : "Verify and sign in"}</span><span>→</span>
              </button>
              <button type="button" className="vendor-portal-secondary-button" disabled={verifying} onClick={() => {
                recaptchaRef.current?.clear();
                recaptchaRef.current = null;
                const container = document.getElementById("vendor-phone-recaptcha");
                if (container) container.innerHTML = "";
                setConfirmationResult(null);
                setSmsCode("");
                setError("");
              }}>Change phone number</button>
            </>}
          </div>
        )}

        <div className="attendance-login-footer">
          <a href="/" className="vendor-portal-footer-link">Return to customer ordering</a>
        </div>
      </section>
    </main>
  );
}
