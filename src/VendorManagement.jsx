import { useEffect, useMemo, useState } from "react";
import {
  addDoc, collection, deleteDoc, deleteField, doc, onSnapshot, query, runTransaction,
  updateDoc, where,
} from "firebase/firestore";
import { db, auth } from "./firebase";
import { buildVendorLedger, calculateVendorDue } from "./lib/vendorLedger";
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

function Status({ value }) {
  const status = String(value || "Pending").toLowerCase();
  return <span className="vendor-status" data-status={status}>{value || "Pending"}</span>;
}

export default function VendorManagement({ isMobile, isOwner, waiterName }) {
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
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [ledgerVendorId, setLedgerVendorId] = useState("");
  const [account, setAccount] = useState({ name: "", phone: "", openingDue: "" });
  const [editingVendor, setEditingVendor] = useState("");
  const [requirement, setRequirement] = useState({ vendorId: "", note: "", items: [{ name: "", quantity: "1", unitPrice: "" }] });
  const [requestAmounts, setRequestAmounts] = useState({});
  const [paymentForm, setPaymentForm] = useState({ vendorId: "", amount: "", mode: "cash", date: todayKey(), note: "", reference: "" });
  const [paymentEditor, setPaymentEditor] = useState(null);

  useEffect(() => {
    const handleError = (error) => {
      console.error("Vendor management data load failed:", error);
      setLoadError(error?.message || "Vendor data could not be loaded.");
      setLoading(false);
    };
    const unsubscribers = [
      onSnapshot(collection(db, "vendors"), (snapshot) => {
        setVendors(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))
          .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))));
        setLoading(false);
      }, handleError),
      onSnapshot(query(collection(db, "expenses"), where("mode", "==", "credit")), (snapshot) => {
        setExpenses(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
      }, handleError),
      onSnapshot(collection(db, "vendorRequirements"), (snapshot) => {
        setRequirements(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
      }, handleError),
      onSnapshot(collection(db, "vendorPaymentRequests"), (snapshot) => {
        setPaymentRequests(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
      }, handleError),
      onSnapshot(collection(db, "vendorPayments"), (snapshot) => {
        setPayments(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
      }, handleError),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, []);

  const showNotice = (message, type = "success") => {
    setNotice({ message, type });
    window.setTimeout(() => setNotice(null), 4500);
  };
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
      due: calculateVendorDue({ openingDue: vendor.openingDue, expenses: vendorExpenses, requirements: vendorRequirements, payments: vendorPayments }),
      purchases: purchaseTotal,
      paid: paidTotal,
    };
  }), [vendors, expenses, requirements, payments]);

  const allRequirements = requirements
    .filter((entry) => !vendorId || entry.vendorId === vendorId)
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
    if (!name || !Number.isFinite(openingDue) || openingDue < 0 || openingDue > 100000000 || (account.phone.trim() && !phone)) {
      showNotice("Enter a vendor name, valid phone number, and non-negative opening due.", "error");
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
      const details = { name, phone, openingDue, active: previousVendor ? previousVendor.active !== false : true };
      if (editingVendor) await updateDoc(doc(db, "vendors", editingVendor), details);
      else await addDoc(collection(db, "vendors"), { ...details, createdAt: Date.now() });
      setAccount({ name: "", phone: "", openingDue: "" });
      setEditingVendor("");
      showNotice(editingVendor ? "Vendor account updated." : "Vendor added.");
    } catch (error) {
      showNotice(`Could not save vendor: ${error.message}`, "error");
    } finally { setSaving(false); }
  };

  const editAccount = (vendor) => {
    setEditingVendor(vendor.id);
    setAccount({ name: vendor.name || "", phone: vendor.phone || "", openingDue: String(vendor.openingDue || 0) });
  };

  const toggleAccount = async (vendor) => {
    const action = vendor.active === false ? "enable" : "disable";
    if (!window.confirm(`${action === "enable" ? "Enable" : "Disable"} ${vendor.name}'s vendor login?`)) return;
    try {
      await updateDoc(doc(db, "vendors", vendor.id), { active: vendor.active === false, updatedAt: Date.now() });
      showNotice(`${vendor.name}'s vendor login ${action}d.`);
    } catch (error) { showNotice(`Could not change vendor login: ${error.message}`, "error"); }
  };

  const sendRequirement = async (event) => {
    event.preventDefault();
    if (!requirement.vendorId || !requirement.items.length || requirement.items.some((item) => !item.name.trim()
      || item.name.trim().length > 100 || !Number.isFinite(Number(item.quantity))
      || !(Number(item.quantity) > 0) || !item.unitPrice.trim()
      || !Number.isFinite(Number(item.unitPrice)) || !(Number(item.unitPrice) >= 0))
      || !Number.isFinite(itemTotal) || !(itemTotal > 0) || itemTotal > 100000000) {
      showNotice("Choose a vendor and enter valid stock items, quantities, and prices.", "error");
      return;
    }
    setSaving(true);
    try {
      await addDoc(collection(db, "vendorRequirements"), {
        vendorId: requirement.vendorId,
        items: requirement.items.map((item) => ({
          name: item.name.trim(), quantity: Number(item.quantity), unitPrice: Number(item.unitPrice),
          total: Number(item.quantity) * Number(item.unitPrice),
        })),
        amount: itemTotal,
        note: requirement.note.trim(),
        status: "Pending Vendor Approval",
        date: todayKey(),
        createdAt: nowMillis(),
        createdBy: auth.currentUser?.uid || "",
      });
      setRequirement({ vendorId: "", note: "", items: [{ name: "", quantity: "1", unitPrice: "" }] });
      showNotice("Stock requirement sent to vendor for approval.");
    } catch (error) { showNotice(`Could not send requirement: ${error.message}`, "error"); }
    finally { setSaving(false); }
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

  if (!isOwner) return <div role="alert" className="vendor-card">Vendor management is available to admin and owner accounts.</div>;
  const field = "vendor-field";
  const button = "vendor-button";
  const selectedVendor = (id) => vendors.find((vendor) => vendor.id === id)?.name || "Vendor";

  return (
    <div className="attendance-vendor">
      <header style={{ marginBottom: 18 }}>
        <div className="vendor-eyebrow">Supplier accounts · Shared Reports ledger</div>
        <h1 style={{ margin: "8px 0", fontSize: isMobile ? 28 : 36, letterSpacing: "-0.04em" }}>Vendor management</h1>
        <p style={{ color: "#9ba8ba", fontSize: 13, lineHeight: 1.6, marginBottom: 0 }}>
          Live due = opening balance + legacy credit bills + approved stock − recorded payments. Vendor access uses the existing phone OTP login.
        </p>
      </header>
      {notice && <div role={notice.type === "error" ? "alert" : "status"} style={{ marginBottom: 14, padding: 12, borderRadius: 12, color: notice.type === "error" ? "#ffb4a9" : "#80d6ad", background: notice.type === "error" ? "#451A1A" : "#122c25", border: "1px solid #30394c" }}>{notice.message}</div>}
      {loadError && <div role="alert" className="vendor-card" style={{ color: "#ffb4a9", marginBottom: 14 }}>Could not load vendor ledger: {loadError}</div>}
      {loading && <div role="status" style={{ color: "#9ba8ba", padding: 18 }}>Loading vendor ledger…</div>}
      <nav aria-label="Vendor management sections" style={{ display: "flex", gap: 7, overflowX: "auto", margin: "14px 0", paddingBottom: 4 }}>
        {[["overview", "Accounts"], ["requirements", "Stock requirements"], ["payments", "Payments"], ["ledger", "Passbook"]].map(([id, label]) => (
          <button key={id} type="button" className={`${button} ${sectionTab === id ? "primary" : ""}`} aria-current={sectionTab === id ? "page" : undefined} onClick={() => setSectionTab(id)}>{label}</button>
        ))}
      </nav>

      <section className="vendor-grid" aria-label="Vendor balances" style={{ marginBottom: 14 }}>
        {vendorRows.map((vendor) => (
          <article className="vendor-card" key={vendor.id}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
              <div>
                <div style={{ fontWeight: 850, fontSize: 16 }}>{vendor.name}</div>
                <div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 4 }}>{vendor.phone ? `+91 ${vendor.phone}` : "No login phone"} · {vendor.active === false ? "Login disabled" : "Login enabled"}</div>
              </div>
              <Status value={vendor.active === false ? "Disabled" : "Active"} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginTop: 18 }}>
              {[["CURRENT DUE", vendor.due], ["APPROVED STOCK", vendor.purchases], ["PAYMENTS", vendor.paid]].map(([label, amount]) => (
                <div key={label} style={{ minWidth: 0 }}><div style={{ color: "#8592a7", fontSize: 9, fontWeight: 850 }}>{label}</div><div style={{ fontFamily: "monospace", fontWeight: 850, fontSize: 12, marginTop: 4 }}>{money(amount)}</div></div>
              ))}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 7, marginTop: 14 }}>
              <button type="button" className={button} onClick={() => editAccount(vendor)}>Edit account</button>
              <button type="button" className={`${button} danger`} onClick={() => toggleAccount(vendor)}>{vendor.active === false ? "Enable login" : "Disable login"}</button>
              <button type="button" className={button} onClick={() => { setLedgerVendorId(vendor.id); setVendorId(vendor.id); }}>View ledger</button>
            </div>
          </article>
        ))}
        {!loading && vendorRows.length === 0 && <div className="vendor-card" style={{ color: "#9ba8ba" }}>No vendor accounts yet. Add one below to start tracking balances.</div>}
      </section>

      <div className="vendor-grid" style={{ alignItems: "start" }}>
        {sectionTab === "overview" && (
        <form className="vendor-card" onSubmit={saveAccount}>
          <h2 style={{ fontSize: 16, marginBottom: 14 }}>{editingVendor ? "Edit vendor account" : "Create vendor account"}</h2>
          <div style={{ display: "grid", gap: 10 }}>
            <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Vendor name<input className={field} maxLength={100} value={account.name} onChange={(event) => setAccount({ ...account, name: event.target.value })} required /></label>
            <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Registered phone<input className={field} inputMode="tel" value={account.phone} onChange={(event) => setAccount({ ...account, phone: event.target.value })} placeholder="10-digit number; used for OTP login" /></label>
            <label style={{ display: "grid", gap: 6, color: "#c4ccda", fontSize: 11, fontWeight: 750 }}>Opening due carried from Reports<input className={field} type="number" min="0" step="0.01" value={account.openingDue} onChange={(event) => setAccount({ ...account, openingDue: event.target.value })} /></label>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button type="submit" className={`${button} primary`} disabled={saving}>{saving ? "Saving…" : editingVendor ? "Save account" : "Add vendor"}</button>
            {editingVendor && <button type="button" className={button} onClick={() => { setEditingVendor(""); setAccount({ name: "", phone: "", openingDue: "" }); }}>Cancel</button>}
          </div>
          <p style={{ color: "#8592a7", fontSize: 11, lineHeight: 1.5, margin: "12px 0 0" }}>Vendor sign-in is verified by phone OTP; there is no password or PIN to reset. Update the registered phone or disable the account to control access.</p>
        </form>
        )}
        {sectionTab === "requirements" && (
        <form className="vendor-card" onSubmit={sendRequirement}>
          <h2 style={{ fontSize: 16, marginBottom: 14 }}>Send stock requirement</h2>
          <div style={{ display: "grid", gap: 10 }}>
            <select className={field} value={requirement.vendorId} onChange={(event) => setRequirement({ ...requirement, vendorId: event.target.value })} required>
              <option value="">Choose vendor</option>{activeVendors.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}
            </select>
            {requirement.items.map((item, index) => (
              <div key={index} style={{ display: "grid", gridTemplateColumns: "minmax(100px, 2fr) minmax(65px, 1fr) minmax(75px, 1fr) auto", gap: 6 }}>
                <input className={field} maxLength={100} value={item.name} placeholder="Item" aria-label="Item name" onChange={(event) => setRequirement({ ...requirement, items: requirement.items.map((entry, itemIndex) => itemIndex === index ? { ...entry, name: event.target.value } : entry) })} />
                <input className={field} type="number" min="0.01" step="0.01" value={item.quantity} placeholder="Qty" aria-label="Quantity" onChange={(event) => setRequirement({ ...requirement, items: requirement.items.map((entry, itemIndex) => itemIndex === index ? { ...entry, quantity: event.target.value } : entry) })} />
                <input className={field} type="number" min="0" step="0.01" value={item.unitPrice} placeholder="Unit ₹" aria-label="Unit price" onChange={(event) => setRequirement({ ...requirement, items: requirement.items.map((entry, itemIndex) => itemIndex === index ? { ...entry, unitPrice: event.target.value } : entry) })} />
                <button type="button" className={`${button} danger`} aria-label="Remove item" onClick={() => setRequirement({ ...requirement, items: requirement.items.filter((_, itemIndex) => itemIndex !== index) })}>×</button>
              </div>
            ))}
            <button type="button" className={button} onClick={() => setRequirement({ ...requirement, items: [...requirement.items, { name: "", quantity: "1", unitPrice: "" }] })}>+ Add item</button>
            <textarea className={field} maxLength={500} value={requirement.note} onChange={(event) => setRequirement({ ...requirement, note: event.target.value })} placeholder="Optional note / delivery details" />
          </div>
          <div style={{ color: "#9ba8ba", fontSize: 12, margin: "10px 0" }}>Requirement total: <strong style={{ color: "#f5f7fb" }}>{money(itemTotal)}</strong> · Pending approval does not change due.</div>
          <button type="submit" className={`${button} primary`} disabled={saving || !activeVendors.length}>{saving ? "Sending…" : "Send for vendor approval"}</button>
        </form>
        )}
      </div>

      {sectionTab === "payments" && <section className="vendor-card" style={{ marginTop: 14 }}>
        <h2 style={{ fontSize: 16, marginBottom: 12 }}>Record vendor payment</h2>
        <form onSubmit={recordPayment} className="vendor-grid">
          <select className={field} value={paymentForm.vendorId} onChange={(event) => setPaymentForm({ ...paymentForm, vendorId: event.target.value })} required><option value="">Choose vendor</option>{activeVendors.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name} · due {money(vendor.due)}</option>)}</select>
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
        <h3 style={{ fontSize: 13, color: "#c4ccda", margin: "14px 0 8px" }}>Stock requirements</h3>
        {allRequirements.map((entry) => (
          <article key={entry.id} style={{ padding: "12px 0", borderTop: "1px solid #293448", display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div><strong>{selectedVendor(entry.vendorId)}</strong><div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 4 }}>{(entry.items || []).map((item) => `${item.name} × ${item.quantity} @ ${money(item.unitPrice)}`).join(" · ")} · {entry.date || stampDate(entry.createdAt)}</div>{entry.note && <div style={{ color: "#9ba8ba", fontSize: 11, marginTop: 4 }}>{entry.note}</div>}{entry.vendorRemark && <div style={{ color: "#ffd09b", fontSize: 11, marginTop: 4 }}>Vendor: {entry.vendorRemark}</div>}</div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}><strong>{money(entry.amount)}</strong><Status value={entry.status} /></div>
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
            <div><div style={{ fontWeight: 750, fontSize: 12 }}>{entry.description} <Status value={entry.kind === "payment" ? "Paid" : "Approved"} /></div><div style={{ color: "#8592a7", fontSize: 10, marginTop: 4 }}>{entry.date} · {entry.kind === "payment" ? String(entry.mode || "payment").toUpperCase() : "Stock"}{entry.note ? ` · ${entry.note}` : ""}{entry.reference ? ` · Ref ${entry.reference}` : ""}</div></div>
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
