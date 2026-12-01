import { useCallback, useEffect, useRef, useState } from "react";
import {
  onAuthStateChanged,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signOut,
} from "firebase/auth";
import { addDoc, collection, doc, getDocs, limit, onSnapshot, query, updateDoc, where } from "firebase/firestore";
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

function errorText(error) {
  const messages = {
    "auth/operation-not-allowed": "Phone sign-in is disabled in Firebase Authentication.",
    "auth/invalid-phone-number": "Enter a valid Indian mobile number.",
    "auth/too-many-requests": "Too many attempts. Please wait and try again.",
    "auth/quota-exceeded": "SMS quota has been reached. Contact the administrator.",
    "auth/captcha-check-failed": "reCAPTCHA failed. Check this domain in Firebase Authorized domains.",
    "auth/billing-not-enabled": "SMS sign-in requires Firebase billing to be enabled.",
    "auth/invalid-verification-code": "That OTP is incorrect. Check it and try again.",
    "auth/code-expired": "That OTP has expired. Request a new one.",
  };
  return messages[error?.code] || error?.message || "Something went wrong. Please try again.";
}

function sortNewestFirst(left, right) {
  return String(right.date || "").localeCompare(String(left.date || ""))
    || Number(right.createdAt || 0) - Number(left.createdAt || 0);
}

export default function VendorPortal() {
  const recaptchaContainerRef = useRef(null);
  const recaptchaRef = useRef(null);
  const confirmationRef = useRef(null);
  const vendorRequestRef = useRef(0);
  const ledgerRequestRef = useRef(0);
  const initialLedgerSnapshotsRef = useRef(0);
  const [authUser, setAuthUser] = useState(null);
  const [vendor, setVendor] = useState(null);
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState("phone");
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cooldown, setCooldown] = useState(0);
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

  const loadVendor = useCallback(async (user) => {
    const requestId = ++vendorRequestRef.current;
    const verifiedPhone = normalizeIndianPhone(user?.phoneNumber);
    setError("");
    setVendor(null);
    setPurchases([]);
    setPayments([]);
    setRequirements([]);
    setPaymentRequests([]);
    setLedgerError("");
    setLedgerLoading(false);
    if (!verifiedPhone) {
      setVendorLoading(false);
      return;
    }

    setVendorLoading(true);
    try {
      const snapshot = await getDocs(query(
        collection(db, "vendors"),
        where("phone", "==", verifiedPhone),
        limit(3),
      ));
      const activeVendors = snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => item.active !== false);
      if (requestId !== vendorRequestRef.current) return;
      if (activeVendors.length !== 1) {
        setError(activeVendors.length > 1
          ? "This phone is linked to more than one vendor. Ask the restaurant to correct the vendor records."
          : "No active vendor account matches this verified phone. Ask the restaurant to add or update your vendor phone number.");
        return;
      }
      setLedgerLoading(true);
      setVendor(activeVendors[0]);
    } catch (loadError) {
      if (requestId === vendorRequestRef.current) setError("Could not load your vendor account: " + errorText(loadError));
    } finally {
      if (requestId === vendorRequestRef.current) setVendorLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      if (user?.phoneNumber) {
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
      }
    });
    return () => {
      unsubscribe();
      vendorRequestRef.current += 1;
      recaptchaRef.current?.clear();
      recaptchaRef.current = null;
      confirmationRef.current = null;
    };
  }, [loadVendor]);

  useEffect(() => {
    if (!vendor?.id) return undefined;
    return onSnapshot(doc(db, "vendors", vendor.id), (snapshot) => {
      if (!snapshot.exists() || snapshot.data().active === false) {
        setVendor(null);
        setError("This vendor account is disabled. Contact the restaurant administrator.");
        setLedgerLoading(false);
        return;
      }
      setVendor({ id: snapshot.id, ...snapshot.data() });
    }, (loadError) => {
      setError("Could not refresh vendor account: " + errorText(loadError));
    });
  }, [vendor?.id]);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = window.setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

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

  const sendOtp = async () => {
    if (sending || cooldown > 0) return;
    const normalizedPhone = normalizeIndianPhone(phone);
    if (!normalizedPhone) {
      setError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    setError("");
    setSending(true);
    try {
      if (!recaptchaRef.current) {
        recaptchaRef.current = new RecaptchaVerifier(auth, recaptchaContainerRef.current, { size: "invisible" });
      }
      confirmationRef.current = await signInWithPhoneNumber(auth, "+91" + normalizedPhone, recaptchaRef.current);
      setPhone(normalizedPhone);
      setOtp("");
      setStep("otp");
      setCooldown(30);
    } catch (sendError) {
      recaptchaRef.current?.clear();
      recaptchaRef.current = null;
      if (recaptchaContainerRef.current) recaptchaContainerRef.current.innerHTML = "";
      setError(errorText(sendError));
    } finally {
      setSending(false);
    }
  };

  const verifyOtp = async () => {
    if (verifying || !confirmationRef.current) return;
    if (!/^\d{6}$/.test(otp)) {
      setError("Enter the 6-digit OTP sent to your phone.");
      return;
    }
    setError("");
    setVerifying(true);
    try {
      await confirmationRef.current.confirm(otp);
      confirmationRef.current = null;
      setStep("phone");
    } catch (verifyError) {
      setError(errorText(verifyError));
    } finally {
      setVerifying(false);
    }
  };

  const logout = async () => {
    try {
      await signOut(auth);
      confirmationRef.current = null;
      setVendor(null);
      setPhone("");
      setOtp("");
      setStep("phone");
      setError("");
    } catch (logoutError) {
      setError("Could not sign out: " + errorText(logoutError));
    }
  };

  const respondToRequirement = async (item, status) => {
    if (item.status !== "Pending Vendor Approval") return;
    const remark = requirementRemarks[item.id] || "";
    try {
      await updateDoc(doc(db, "vendorRequirements", item.id), {
        status,
        vendorRemark: remark.trim(),
        respondedAt: Date.now(),
      });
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
        createdAt: Date.now(),
      });
      setPaymentRequestForm({ amount: "", note: "", mode: "cash" });
      setLedgerError("");
    } catch (actionError) {
      setLedgerError("Could not submit payment request: " + errorText(actionError));
    } finally {
      setRequestSending(false);
    }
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
        <div ref={recaptchaContainerRef} id="vendor-login-recaptcha" />

        {authUser?.phoneNumber ? (
          vendorLoading ? (
            <div role="status" style={{ color: "#9ba8ba", padding: "18px 0" }}>Checking vendor account…</div>
          ) : vendor ? (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 20 }}>
                <div>
                  <div className="attendance-eyebrow">Account</div>
                  <h2 style={{ margin: "8px 0 4px", color: "#f5f7fb", fontSize: 22 }}>{vendor.name}</h2>
                  <div style={{ color: "#9ba8ba", fontSize: 12 }}>Verified phone · +91 {normalizeIndianPhone(authUser.phoneNumber)}</div>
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
                      <strong style={{ color: "#f5f7fb", fontSize: 13 }}>{(item.items || []).map((stock) => `${stock.name} × ${stock.quantity} ${stock.unit || ""}`).join(" · ") || item.description || "Stock requirement"} <span className="vendor-status">{requirementCategory(item)}</span></strong>
                      <div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 4 }}>{item.date || "Date unavailable"}{item.note ? " · " + item.note : ""}</div>
                    </div>
                    <div style={{ color: "#ffd09b", fontFamily: "monospace", fontWeight: 850 }}>{currency(item.amount)} · {item.status}</div>
                  </div>
                  {item.status === "Pending Vendor Approval" && (
                    <div style={{ display: "grid", gridTemplateColumns: "minmax(150px, 1fr) auto auto", gap: 7, marginTop: 10 }}>
                      <input aria-label="Remark on stock requirement" value={requirementRemarks[item.id] || ""} onChange={(event) => setRequirementRemarks({ ...requirementRemarks, [item.id]: event.target.value })} placeholder="Optional remark / price correction" maxLength={500} />
                      <button type="button" className="attendance-primary-button" onClick={() => respondToRequirement(item, "Approved")}><span>Approve</span><span>✓</span></button>
                      <button type="button" onClick={() => respondToRequirement(item, "Rejected")} style={{ minHeight: 44, border: "1px solid #8e3b36", borderRadius: 12, background: "transparent", color: "#ffb4a9", fontWeight: 800 }}>Reject</button>
                    </div>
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
                    <div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 4 }}>{item.date || "Date unavailable"} · {item.kind === "payment" ? String(item.mode || "cash").toUpperCase() : "Stock"}{item.reference ? " · " + item.reference : ""}</div>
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
              <p style={{ color: "#c4ccda", fontSize: 13, lineHeight: 1.6, margin: 0 }}>This verified number is not linked to one active vendor account. Contact the restaurant to add or correct your vendor phone number.</p>
              <button type="button" onClick={logout} className="attendance-primary-button"><span>Use another phone</span><span>↪</span></button>
            </div>
          )
        ) : step === "phone" ? (
          <div className="attendance-login-form">
            <label>
              Registered mobile number
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ color: "#9ba8ba", fontWeight: 800 }}>+91</span>
                <input type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={10} value={phone} placeholder="10-digit number" onChange={(event) => setPhone(event.target.value.replace(/\D/g, "").slice(0, 10))} />
              </div>
            </label>
            <button type="button" className="attendance-primary-button" disabled={sending || cooldown > 0} onClick={sendOtp}>
              <span>{sending ? "Sending OTP…" : cooldown > 0 ? `Try again in ${cooldown}s` : "Send OTP"}</span><span>→</span>
            </button>
          </div>
        ) : (
          <div className="attendance-login-form">
            <label>
              6-digit verification code
              <input type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} placeholder="••••••" onChange={(event) => setOtp(event.target.value.replace(/\D/g, ""))} />
            </label>
            <button type="button" className="attendance-primary-button" disabled={verifying || otp.length !== 6} onClick={verifyOtp}>
              <span>{verifying ? "Verifying…" : "Verify and continue"}</span><span>→</span>
            </button>
            <button type="button" disabled={sending || cooldown > 0} onClick={sendOtp} style={{ minHeight: 42, border: "1px solid #30394c", borderRadius: 12, background: "transparent", color: "#c4ccda", fontWeight: 750, cursor: "pointer" }}>
              {cooldown > 0 ? `Resend available in ${cooldown}s` : "Resend OTP"}
            </button>
            <button type="button" onClick={() => { confirmationRef.current = null; setOtp(""); setStep("phone"); }} style={{ minHeight: 38, border: 0, background: "transparent", color: "#9ba8ba", cursor: "pointer" }}>Change phone number</button>
          </div>
        )}

        <div className="attendance-login-footer">
          <a href="/" style={{ color: "#9ba8ba", textDecoration: "none" }}>Return to customer ordering</a>
        </div>
      </section>
    </main>
  );
}
