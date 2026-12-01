import { useCallback, useEffect, useRef, useState } from "react";
import {
  onAuthStateChanged,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signOut,
} from "firebase/auth";
import { collection, getDocs, limit, query, where } from "firebase/firestore";
import { auth, db } from "./firebase";
import { normalizeIndianPhone } from "./lib/vendorPhone";
import "./AttendanceApp.css";

function currency(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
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
  const [error, setError] = useState("");
  const [ledgerError, setLedgerError] = useState("");

  const loadVendor = useCallback(async (user) => {
    const requestId = ++vendorRequestRef.current;
    const verifiedPhone = normalizeIndianPhone(user?.phoneNumber);
    setError("");
    setVendor(null);
    setPurchases([]);
    setPayments([]);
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
    if (cooldown <= 0) return undefined;
    const timer = window.setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    if (!vendor) {
      return undefined;
    }

    const requestId = ++ledgerRequestRef.current;
    Promise.all([
      getDocs(query(collection(db, "expenses"), where("vendorId", "==", vendor.id))),
      getDocs(query(collection(db, "vendorPayments"), where("vendorId", "==", vendor.id))),
    ]).then(([expenseSnapshot, paymentSnapshot]) => {
      if (requestId !== ledgerRequestRef.current) return;
      setPurchases(expenseSnapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => item.mode === "credit")
        .sort(sortNewestFirst));
      setPayments(paymentSnapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .sort(sortNewestFirst));
    }).catch((loadError) => {
      if (requestId === ledgerRequestRef.current) setLedgerError("Could not load your ledger: " + errorText(loadError));
    }).finally(() => {
      if (requestId === ledgerRequestRef.current) setLedgerLoading(false);
    });
    return () => { ledgerRequestRef.current += 1; };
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

  const purchaseTotal = purchases.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const paidTotal = payments.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const totalDue = (Number(vendor?.openingDue) || 0) + purchaseTotal - paidTotal;

  return (
    <main className="attendance-app">
      <section className="attendance-login" style={{ width: "min(100%, 520px)" }}>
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
                </div>
                <button type="button" onClick={logout} className="attendance-menu-button" aria-label="Log out">↪</button>
              </div>

              {ledgerError && <div role="alert" style={{ color: "#ffb4a9", background: "#451A1A", border: "1px solid #8e3b36", borderRadius: 12, padding: 12, marginBottom: 14, fontSize: 13 }}>{ledgerError}</div>}
              <div style={{ background: "linear-gradient(145deg, #3A2520, #101827)", border: "1px solid rgba(232,135,98,0.6)", borderRadius: 18, padding: 18, marginBottom: 16 }}>
                <div style={{ color: "#9ba8ba", fontSize: 11, fontWeight: 800, letterSpacing: "0.12em", textTransform: "uppercase" }}>Outstanding balance</div>
                <div aria-live="polite" style={{ color: "#f5f7fb", fontSize: 30, fontWeight: 900, fontFamily: "monospace", marginTop: 6 }}>{ledgerLoading ? "Loading…" : currency(totalDue)}</div>
                <div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 8 }}>Opening {currency(vendor.openingDue)} · Purchases {currency(purchaseTotal)} · Paid {currency(paidTotal)}</div>
              </div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                <h2 style={{ color: "#f5f7fb", fontSize: 16, margin: 0 }}>Credit purchases</h2>
                <span style={{ color: "#9ba8ba", fontSize: 11 }}>{purchases.length} entries</span>
              </div>
              {!ledgerLoading && purchases.length === 0 && <div style={{ color: "#9ba8ba", padding: "16px 0", fontSize: 13 }}>No credit purchases yet.</div>}
              {purchases.map((item) => (
                <div key={item.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, borderTop: "1px solid #293448", padding: "12px 0" }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ color: "#f5f7fb", fontSize: 13, fontWeight: 700 }}>{item.category || "Purchase"}</div>
                    <div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 4 }}>{item.date || "Date unavailable"}{item.note ? " · " + item.note : ""}</div>
                  </div>
                  <strong style={{ color: "#f5f7fb", whiteSpace: "nowrap", fontFamily: "monospace" }}>{currency(item.amount)}</strong>
                </div>
              ))}

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "18px 0 8px" }}>
                <h2 style={{ color: "#f5f7fb", fontSize: 16, margin: 0 }}>Payments</h2>
                <span style={{ color: "#9ba8ba", fontSize: 11 }}>{payments.length} entries</span>
              </div>
              {!ledgerLoading && payments.length === 0 && <div style={{ color: "#9ba8ba", padding: "16px 0", fontSize: 13 }}>No payments recorded yet.</div>}
              {payments.map((item) => (
                <div key={item.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, borderTop: "1px solid #293448", padding: "12px 0" }}>
                  <div>
                    <div style={{ color: "#f5f7fb", fontSize: 13, fontWeight: 700 }}>{item.date || "Date unavailable"} · {String(item.mode || "payment").toUpperCase()}</div>
                    {item.note && <div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 4 }}>{item.note}</div>}
                  </div>
                  <strong style={{ color: "#80d6ad", whiteSpace: "nowrap", fontFamily: "monospace" }}>{currency(item.amount)}</strong>
                </div>
              ))}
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
