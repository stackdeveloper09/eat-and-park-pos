import { useCallback, useEffect, useRef, useState } from "react";
import {
  onAuthStateChanged,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signOut,
} from "firebase/auth";
import { addDoc, collection, doc, getDoc, getDocs, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { auth, db } from "./firebase";
import { collectVendorCategories, vendorCategory } from "./lib/vendorCategories";
import { normalizeIndianPhone } from "./lib/vendorPhone";
import { buildVendorLedger, calculateVendorDue } from "./lib/vendorLedger";
import "./AttendanceApp.css";

function currency(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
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
  const [requirementCategoryFilter, setRequirementCategoryFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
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
  const inDateRange = (item) => {
    const date = String(item.date || (item.createdAt ? new Date(item.createdAt).toISOString().slice(0, 10) : ""));
    return (!dateFrom || date >= dateFrom) && (!dateTo || date <= dateTo);
  };
  const requirementCategory = (item) => item.category ? vendorCategory(item) : vendorCategory(vendor);
  const filteredRequirements = requirements.filter((item) =>
    (requirementCategoryFilter === "all" || requirementCategory(item) === requirementCategoryFilter)
    &&
    (statusFilter === "all" || String(item.status || "Pending Vendor Approval").toLowerCase() === statusFilter.toLowerCase())
    && inDateRange(item));
  const filteredPaymentRequests = paymentRequests.filter((item) =>
    (statusFilter === "all" || String(item.status || "Pending").toLowerCase() === statusFilter.toLowerCase())
    && inDateRange(item));
  const filteredLedger = ledger.filter(inDateRange).filter((item) =>
    statusFilter === "all"
    || (statusFilter === "Paid" && item.kind === "payment")
    || (statusFilter === "Approved" && item.kind === "purchase"));
  const categories = collectVendorCategories(vendor ? [vendor] : []);

  return (
    <main className="attendance-app">
      <section className="attendance-login" style={{ width: "min(100%, 940px)" }}>
        <div className="attendance-brand">
          <div className="attendance-brand-mark"><span>EP</span></div>
          <div>
            <strong>Eat &amp; Park</strong>
            <small>VENDOR PORTAL</small>
          </div>
        </div>

        <div className="attendance-login-copy">
          <div className="attendance-eyebrow">Supplier account</div>
          <h1>Vendor login</h1>
          <p>Verify the phone number registered with the restaurant to view your account ledger.</p>
        </div>

        {error && <div role="alert" style={{ color: "#ffb4a9", background: "#451A1A", border: "1px solid #8e3b36", borderRadius: 12, padding: 12, marginBottom: 16, fontSize: 13, lineHeight: 1.5 }}>{error}</div>}
        {authUser ? (
          vendorLoading ? (
            <div role="status" style={{ color: "#9ba8ba", padding: "18px 0" }}>Checking vendor account…</div>
          ) : vendor ? (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 20 }}>
                <div>
                  <div className="attendance-eyebrow">Account</div>
                  <h2 style={{ margin: "8px 0 4px", color: "#f5f7fb", fontSize: 22 }}>{vendor.name}</h2>
                  <div style={{ color: "#9ba8ba", fontSize: 12 }}>Registered phone · +91 {vendor.phone}</div>
                  <span className="vendor-status" style={{ marginTop: 8 }}>{vendorCategory(vendor)}</span>
                </div>
                <button type="button" onClick={logout} className="attendance-menu-button" aria-label="Log out">↪</button>
              </div>

              {ledgerError && <div role="alert" style={{ color: "#ffb4a9", background: "#451A1A", border: "1px solid #8e3b36", borderRadius: 12, padding: 12, marginBottom: 14, fontSize: 13 }}>{ledgerError}</div>}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 16 }}>
                {[
                  ["Current due", totalDue],
                  ["Approved stock", approvedStockTotal + purchaseTotal],
                  ["Payments received", paidTotal],
                  ["Approved orders", approvedRequirements.length],
                ].map(([label, amount]) => (
                  <div key={label} style={{ background: "linear-gradient(145deg, #3A2520, #101827)", border: "1px solid rgba(232,135,98,0.35)", borderRadius: 15, padding: 14 }}>
                    <div style={{ color: "#9ba8ba", fontSize: 9, fontWeight: 800, letterSpacing: "0.1em", textTransform: "uppercase" }}>{label}</div>
                    <div aria-live="polite" style={{ color: "#f5f7fb", fontSize: 19, fontWeight: 900, fontFamily: "monospace", marginTop: 6 }}>{ledgerLoading ? "Loading…" : typeof amount === "number" && label !== "Approved orders" ? currency(amount) : amount}</div>
                  </div>
                ))}
              </div>
              <div style={{ color: "#9ba8ba", fontSize: 11, marginBottom: 16 }}>
                Opening due {currency(vendor.openingDue)} + legacy credit {currency(purchaseTotal)} + approved stock {currency(approvedStockTotal)} − payments {currency(paidTotal)}
              </div>

              <form onSubmit={submitPaymentRequest} style={{ background: "#101827", border: "1px solid #30394c", borderRadius: 15, padding: 14, marginBottom: 18 }}>
                <h2 style={{ color: "#f5f7fb", fontSize: 15, margin: "0 0 10px" }}>Request a small / advance payment</h2>
                <div style={{ display: "grid", gridTemplateColumns: "minmax(100px, 1fr) minmax(115px, 1fr) minmax(130px, 2fr) auto", gap: 8 }}>
                  <input aria-label="Payment request amount" type="number" min="0.01" step="0.01" value={paymentRequestForm.amount} onChange={(event) => setPaymentRequestForm({ ...paymentRequestForm, amount: event.target.value })} placeholder="Amount (₹)" required />
                  <select aria-label="Requested payment mode" value={paymentRequestForm.mode} onChange={(event) => setPaymentRequestForm({ ...paymentRequestForm, mode: event.target.value })}><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option></select>
                  <input aria-label="Payment request note" value={paymentRequestForm.note} onChange={(event) => setPaymentRequestForm({ ...paymentRequestForm, note: event.target.value })} placeholder="Optional note" maxLength={500} />
                  <button type="submit" className="attendance-primary-button" disabled={requestSending || ledgerLoading}><span>{requestSending ? "Sending…" : "Submit request"}</span><span>→</span></button>
                </div>
                {paymentRequestNotice && <div role="status" style={{ color: "#80d6ad", fontSize: 12, marginTop: 10 }}>
                  {paymentRequestNotice}
                  {paymentRequestShareUrl && <a href={paymentRequestShareUrl} target="_blank" rel="noreferrer" className="attendance-primary-button" style={{ display: "inline-flex", alignItems: "center", marginLeft: 8, padding: "0 12px", textDecoration: "none" }}>Send Request on WhatsApp</a>}
                  <button type="button" onClick={() => { setPaymentRequestNotice(""); setPaymentRequestShareUrl(""); }} style={{ marginLeft: 8, border: 0, background: "transparent", color: "#9ba8ba" }}>Dismiss</button>
                </div>}
              </form>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: 8, marginBottom: 16 }}>
                <select aria-label="Filter by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} style={{ minHeight: 44, padding: "0 10px", border: "1px solid #30394c", borderRadius: 10, background: "#101827", color: "#f5f7fb" }}>
                  <option value="all">All statuses</option><option value="Pending Vendor Approval">Pending stock approval</option><option value="Pending">Pending payment</option><option value="Approved">Approved stock</option><option value="Rejected">Rejected</option><option value="Paid">Paid</option>
                </select>
                <input aria-label="Filter from date" type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
                <input aria-label="Filter to date" type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
              </div>
              <div aria-label="Filter stock requirements by category" style={{ display: "flex", gap: 7, overflowX: "auto", paddingBottom: 10 }}>
                {["all", ...categories].map((category) => <button key={category} type="button" aria-pressed={requirementCategoryFilter === category}
                  onClick={() => setRequirementCategoryFilter(category)}
                  style={{ minHeight: 36, padding: "0 12px", border: "1px solid", borderColor: requirementCategoryFilter === category ? "#e88762" : "#30394c", borderRadius: 999, background: requirementCategoryFilter === category ? "#d94f30" : "#101827", color: "#f5f7fb", fontSize: 11, fontWeight: 800, whiteSpace: "nowrap" }}>
                  {category === "all" ? "All categories" : category}
                </button>)}
              </div>

              <h2 style={{ color: "#f5f7fb", fontSize: 16, margin: "18px 0 8px" }}>Stock requirements</h2>
              {filteredRequirements.map((item) => (
                <article key={item.id} style={{ borderTop: "1px solid #293448", padding: "12px 0" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                    <div>
                      <strong style={{ color: "#f5f7fb", fontSize: 13 }}>{(item.items || []).map((stock) => `${stock.name} × ${stock.quantity} ${stock.unit || ""}${stock.unitPrice == null ? "" : ` @ ${currency(stock.unitPrice)}`}`).join(" · ") || item.description || "Stock requirement"} <span className="vendor-status">{requirementCategory(item)}</span> {item.rateByVendor && <span className="vendor-status">Rate by Vendor</span>}</strong>
                      <div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 4 }}>{item.date || "Date unavailable"}{item.note ? " · " + item.note : ""}</div>
                    </div>
                    <div style={{ color: "#ffd09b", fontFamily: "monospace", fontWeight: 850 }}>{item.status === "Pending Vendor Approval" && Number(item.amount) === 0
                      && (item.items || []).every((stock) => stock.unitPrice == null) ? "Vendor to quote" : currency(item.amount)} · {item.status}</div>
                  </div>
                  {item.status === "Pending Vendor Approval" && (
                    <>
                      <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
                        {quoteItemsFor(item).map((stock, index) => (
                          <div key={`${item.id}-${index}`} style={{ display: "grid", gridTemplateColumns: "minmax(120px, 1.4fr) minmax(75px, .7fr) minmax(85px, .8fr) minmax(90px, .9fr)", gap: 7, alignItems: "center" }}>
                            <strong style={{ color: "#c4ccda", fontSize: 12 }}>{stock.name} · {stock.unit}</strong>
                            <input aria-label={`Delivered quantity for ${stock.name}`} type="number" min="0.01" step="0.01" value={stock.quantity} onChange={(event) => updateRequirementQuote(item, index, "quantity", event.target.value)} placeholder="Qty" />
                            <input aria-label={`Unit rate for ${stock.name}`} type="number" min="0" step="0.01" value={stock.unitPrice} onChange={(event) => updateRequirementQuote(item, index, "unitPrice", event.target.value)} placeholder="Rate ₹" />
                            <input aria-label={`Item total for ${stock.name}`} type="number" min="0" step="0.01" value={stock.total} onChange={(event) => updateRequirementQuote(item, index, "total", event.target.value)} placeholder="Item total ₹" />
                          </div>
                        ))}
                        <div style={{ display: "flex", justifyContent: "space-between", color: "#ffd09b", fontSize: 12, fontWeight: 800 }}>
                          <span>Grand total</span>
                          <span>{currency(quoteItemsFor(item).reduce((sum, stock) => sum + (Number(stock.total) || 0), 0))}</span>
                        </div>
                        <label style={{ display: "flex", gap: 7, alignItems: "center", color: "#c4ccda", fontSize: 11 }}>
                          <input type="checkbox" checked={freeRequirements[item.id] === true} onChange={(event) => setFreeRequirements((current) => ({ ...current, [item.id]: event.target.checked }))} />
                          Mark this requirement free / zero cost
                        </label>
                        <input aria-label="Remark on stock requirement" value={requirementRemarks[item.id] || ""} onChange={(event) => setRequirementRemarks({ ...requirementRemarks, [item.id]: event.target.value })} placeholder="Optional remark / price correction" maxLength={500} />
                        <div style={{ display: "flex", gap: 8 }}>
                          <button type="button" className="attendance-primary-button" onClick={() => respondToRequirement(item, "Approved")}><span>Approve &amp; Submit</span><span>✓</span></button>
                          <button type="button" onClick={() => respondToRequirement(item, "Rejected")} style={{ minHeight: 44, padding: "0 14px", border: "1px solid #8e3b36", borderRadius: 12, background: "transparent", color: "#ffb4a9", fontWeight: 800 }}>Reject</button>
                        </div>
                      </div>
                    </>
                  )}
                  {item.vendorRemark && <div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 6 }}>Remark: {item.vendorRemark}</div>}
                </article>
              ))}
              {!ledgerLoading && filteredRequirements.length === 0 && <div style={{ color: "#9ba8ba", padding: "8px 0", fontSize: 12 }}>No stock requirements match the selected filters.</div>}

              <h2 style={{ color: "#f5f7fb", fontSize: 16, margin: "18px 0 8px" }}>Payment requests</h2>
              {filteredPaymentRequests.map((item) => (
                <div key={item.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, borderTop: "1px solid #293448", padding: "12px 0" }}>
                  <div><div style={{ color: "#f5f7fb", fontSize: 13, fontWeight: 700 }}>{currency(item.amount)} · {item.status}</div><div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 4 }}>{item.date || "Date unavailable"}{item.note ? " · " + item.note : ""}</div>{item.rejectionReason && <div style={{ color: "#ffb4a9", fontSize: 11, marginTop: 4 }}>{item.rejectionReason}</div>}</div>
                  {item.status === "Approved" && <strong style={{ color: "#80d6ad", whiteSpace: "nowrap" }}>Paid {currency(item.approvedAmount)}</strong>}
                </div>
              ))}
              {!ledgerLoading && filteredPaymentRequests.length === 0 && <div style={{ color: "#9ba8ba", padding: "8px 0", fontSize: 12 }}>No payment requests match the selected filters.</div>}

              <h2 style={{ color: "#f5f7fb", fontSize: 16, margin: "20px 0 8px" }}>Passbook · running balance</h2>
              {filteredLedger.map((item) => (
                <div key={`${item.kind}-${item.id}`} style={{ display: "flex", justifyContent: "space-between", gap: 12, borderTop: "1px solid #293448", padding: "12px 0" }}>
                  <div>
                    <div style={{ color: "#f5f7fb", fontSize: 13, fontWeight: 700 }}>{item.description}</div>
                    <div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 4 }}>{item.date || "Date unavailable"} · {item.kind === "payment" ? String(item.mode || "cash").toUpperCase() : "Stock"}{item.reference ? " · " + item.reference : ""} {item.rateByVendor && <span className="vendor-status">Rate by Vendor</span>}</div>
                  </div>
                  <div style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    <strong style={{ color: item.delta < 0 ? "#80d6ad" : "#ffd09b", fontFamily: "monospace" }}>{item.delta < 0 ? "−" : "+"}{currency(Math.abs(item.delta))}</strong>
                    <div style={{ color: "#9ba8ba", fontSize: 10, marginTop: 4 }}>Balance {currency(item.balance)}</div>
                  </div>
                </div>
              ))}
              {!ledgerLoading && filteredLedger.length === 0 && <div style={{ color: "#9ba8ba", padding: "8px 0", fontSize: 12 }}>No transactions in this date range.</div>}
            </>
          ) : (
            <div style={{ display: "grid", gap: 14 }}>
              <p style={{ color: "#c4ccda", fontSize: 13, lineHeight: 1.6, margin: 0 }}>
                {error || "This phone is not linked to an active vendor account. Contact the restaurant administrator."}
              </p>
              <button type="button" onClick={logout} className="attendance-primary-button"><span>Use another phone</span><span>↪</span></button>
            </div>
          )
        ) : (
          <div className="attendance-login-form">
            <div id="vendor-phone-recaptcha"></div>
            {!confirmationResult ? <>
              <label>
                Registered phone number
                <input type="tel" inputMode="tel" autoComplete="tel" maxLength={16} value={phone} placeholder="+91, 0, or 10-digit number" onChange={(event) => setPhone(event.target.value)} />
              </label>
              <p style={{ color: "#9ba8ba", fontSize: 12, margin: 0 }}>Firebase will send a one-time SMS verification code to the registered phone.</p>
              <button type="button" className="attendance-primary-button" disabled={sendingCode || !normalizeIndianPhone(phone)} onClick={sendSmsCode}>
                <span>{sendingCode ? "Sending SMS…" : "Send verification code"}</span><span>→</span>
              </button>
            </> : <>
              <p style={{ color: "#c4ccda", fontSize: 12, lineHeight: 1.5, margin: 0 }}>
                Enter the SMS code sent to +91 {normalizeIndianPhone(phone)}.
              </p>
              <label>
                SMS verification code
                <input type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={smsCode} placeholder="6-digit code" onChange={(event) => setSmsCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
              </label>
              <button type="button" className="attendance-primary-button" disabled={verifying || !/^\d{6}$/.test(smsCode)} onClick={verifySmsCode}>
                <span>{verifying ? "Verifying…" : "Verify and sign in"}</span><span>→</span>
              </button>
              <button type="button" className="attendance-menu-button" disabled={verifying} onClick={() => {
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
          <a href="/" style={{ color: "#9ba8ba", textDecoration: "none" }}>Return to customer ordering</a>
        </div>
      </section>
    </main>
  );
}
