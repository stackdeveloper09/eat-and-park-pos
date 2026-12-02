import { useEffect, useMemo, useState } from "react";
import { doc, updateDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "./firebase";
import * as svc from "./vendorService";

const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const asDate = (d) => {
  if (d?.toDate) return d.toDate();
  if (d instanceof Date) return d;
  return d ? new Date(d) : null;
};
const dayKey = (d) => {
  const date = asDate(d);
  if (!date || Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const todayKey = () => dayKey(new Date());
const activeField = (vendor) => {
  if (Object.prototype.hasOwnProperty.call(vendor, "active")) return "active";
  if (Object.prototype.hasOwnProperty.call(vendor, "isActive")) return "isActive";
  return null;
};
const fmt = (d) => {
  const date = asDate(d);
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })
    : "";
};
const BADGE = {
  approved: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  pending: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  rejected: "border-red-500/30 bg-red-500/10 text-red-300",
};
const TABS = ["Accounts", "Today", "Stock Requirements"];
const DRAWER_TABS = ["Ledger", "Approved Stock", "Today", "Settings"];

function transactionItems(tx) {
  if (Array.isArray(tx.items) && tx.items.length) {
    return tx.items
      .map((item) => {
        if (typeof item === "string") return item;
        const name = item?.name || item?.itemName || "Item";
        const qty = item?.qty ?? item?.quantity;
        return qty == null ? name : `${name} x ${qty}`;
      })
      .join(", ");
  }
  return tx.note || (tx.type === "bill" ? "Approved stock" : "Payment");
}

function itemCount(tx) {
  if (Array.isArray(tx.items)) return tx.items.length;
  const firstLine = (tx.note || "").split(/\r?\n/)[0].trim();
  return firstLine ? firstLine.split(",").filter(Boolean).length : 0;
}

export default function VendorManagement({ isAdmin = true, userName = "Admin", vendorId = null }) {
  const canAdmin = isAdmin && !vendorId;
  const [vendors, setVendors] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [selectedId, setSelectedId] = useState(vendorId);
  const [drawerTab, setDrawerTab] = useState("Ledger");
  const [mainTab, setMainTab] = useState("Accounts");
  const [reportDate, setReportDate] = useState(todayKey);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [showRequirement, setShowRequirement] = useState(false);
  const [expandedTxId, setExpandedTxId] = useState(null);
  const [editingTxId, setEditingTxId] = useState(null);
  const [editAmount, setEditAmount] = useState("");
  const [editNote, setEditNote] = useState("");
  const [accountEditing, setAccountEditing] = useState(false);
  const [accountForm, setAccountForm] = useState({ name: "", phone: "", upi: "" });
  const [requirementForm, setRequirementForm] = useState({ vendorId: "", amount: "", items: "", note: "" });
  const [mode, setMode] = useState(null);

  useEffect(() => {
    if (vendorId) {
      return svc.subscribeVendor(
        vendorId,
        (vendor) => setVendors(vendor ? [vendor] : []),
        (e) => setError(e.message)
      );
    }
    return svc.subscribeVendors(setVendors, (e) => setError(e.message));
  }, [vendorId]);

  useEffect(() => {
    if (vendorId) {
      return svc.subscribeTransactions(
        vendorId,
        setTransactions,
        (e) => setError(e.message)
      );
    }
    if (canAdmin) {
      return svc.subscribeAllTransactions(setTransactions, (e) => setError(e.message));
    }
    return undefined;
  }, [vendorId, canAdmin]);

  useEffect(() => {
    if (!selectedId) return;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [selectedId]);

  const vendor = vendors.find((v) => v.id === selectedId);
  const vendorTransactions = useMemo(
    () => transactions.filter((tx) => tx.vendorId === selectedId),
    [transactions, selectedId]
  );
  const filteredVendors = useMemo(
    () => vendors.filter((v) => `${v.name || ""} ${v.phone || ""}`.toLowerCase().includes(search.toLowerCase())),
    [vendors, search]
  );
  const selectedDayTransactions = useMemo(
    () => transactions.filter((tx) => dayKey(tx.date) === reportDate),
    [transactions, reportDate]
  );
  const approvedDayTransactions = useMemo(
    () => selectedDayTransactions.filter((tx) => tx.status === "approved"),
    [selectedDayTransactions]
  );
  const approvedTotal = approvedDayTransactions
    .filter((tx) => tx.type === "bill")
    .reduce((sum, tx) => sum + Number(tx.amount || 0), 0);
  const paymentTotal = approvedDayTransactions
    .filter((tx) => tx.type === "payment")
    .reduce((sum, tx) => sum + Number(tx.amount || 0), 0);
  const dueTotal = approvedTotal - paymentTotal;

  const run = async (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e.message || "Something went wrong");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const openVendor = (id, tab = "Ledger") => {
    setSelectedId(id);
    setDrawerTab(tab);
    setError("");
  };

  const dayDueFor = (id) => {
    const list = transactions.filter((tx) => tx.vendorId === id && dayKey(tx.date) === reportDate && tx.status === "approved");
    const bills = list.filter((tx) => tx.type === "bill").reduce((sum, tx) => sum + Number(tx.amount || 0), 0);
    const payments = list.filter((tx) => tx.type === "payment").reduce((sum, tx) => sum + Number(tx.amount || 0), 0);
    return bills - payments;
  };

  const toggleActive = async (e, item) => {
    e.stopPropagation();
    const field = activeField(item);
    if (!field) {
      setError("This vendor account has no existing active field.");
      return;
    }
    const active = item[field] !== false;
    if (!window.confirm(`${active ? "Deactivate" : "Activate"} ${item.name}?`)) return;
    await run(() => updateDoc(doc(db, "vendors", item.id), { [field]: !active }));
  };

  const toggleVendorLogin = async () => {
    if (!vendor) return;
    if (vendor.authUid) {
      if (!window.confirm(`Disable phone OTP login for ${vendor.name}?`)) return;
      setLoginBusy(true);
      setError("");
      setNotice("");
      try {
        await httpsCallable(functions, "deleteVendorAccount")({ vendorId: vendor.id });
        setNotice("Phone OTP login disabled.");
      } catch (e) {
        setError(e.message || "Could not disable vendor login");
      } finally {
        setLoginBusy(false);
      }
      return;
    }
    setLoginBusy(true);
    setError("");
    setNotice("");
    try {
      const { data } = await httpsCallable(functions, "createVendorAccount")({ vendorId: vendor.id });
      setNotice(`Phone OTP login enabled for ${data.phoneNumber}.`);
    } catch (e) {
      setError(e.message || "Could not create vendor login");
    } finally {
      setLoginBusy(false);
    }
  };

  const saveAccount = async () => {
    if (!vendor) return;
    if (await run(() => svc.updateVendor(vendor.id, accountForm))) {
      setAccountEditing(false);
      setNotice("Vendor account updated.");
    }
  };

  const deleteVendor = async () => {
    if (!vendor || !window.confirm("Delete vendor and all its transactions?")) return;
    if (await run(async () => {
      if (vendor.authUid) {
        await httpsCallable(functions, "deleteVendorAccount")({ vendorId: vendor.id });
      }
      await svc.deleteVendor(vendor.id, vendor.authUid);
    })) {
      setSelectedId(null);
    }
  };

  const submitRequirement = async () => {
    const targetVendorId = requirementForm.vendorId || selectedId || vendors[0]?.id;
    const details = [requirementForm.items.trim(), requirementForm.note.trim()].filter(Boolean).join("\n");
    if (!targetVendorId) {
      setError("Select a vendor first.");
      return;
    }
    if (await run(() => svc.requestPayment(
      targetVendorId,
      requirementForm.amount,
      details,
      canAdmin ? "admin" : "vendor",
      userName
    ))) {
      setRequirementForm({ vendorId: targetVendorId, amount: "", items: "", note: "" });
      setShowRequirement(false);
      setNotice("Requirement sent.");
    }
  };

  const saveTransactionEdit = async (tx) => {
    if (await run(() => updateDoc(doc(db, "vendor_transactions", tx.id), {
      amount: Math.round(Number(editAmount || 0) * 100) / 100,
      note: editNote,
    }))) {
      setEditingTxId(null);
      setNotice("Transaction updated.");
    }
  };

  const AddVendor = () => {
    const [form, setForm] = useState({ name: "", phone: "", upi: "" });
    const submit = async () => {
      if (await run(() => svc.addVendor(form))) setShowAdd(false);
    };
    return (
      <Modal title="Add Vendor" onClose={() => setShowAdd(false)}>
        <Input label="Name *" value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
        <Input label="Phone" type="tel" value={form.phone} onChange={(v) => setForm({ ...form, phone: v })} />
        <Input label="UPI / Bank details" value={form.upi} onChange={(v) => setForm({ ...form, upi: v })} />
        <Btn onClick={submit} disabled={busy}>{busy ? "Saving..." : "Save Vendor"}</Btn>
      </Modal>
    );
  };

  const TxForm = () => {
    const [amount, setAmount] = useState("");
    const [note, setNote] = useState("");
    const submit = async () => {
      const actions = {
        bill: () => svc.addBill(selectedId, amount, note, userName),
        payment: () => svc.recordPayment(selectedId, amount, note, userName),
        request: () => svc.requestPayment(selectedId, amount, note, canAdmin ? "admin" : "vendor", userName),
      };
      if (await run(actions[mode])) setMode(null);
    };
    const title = { bill: "Add Bill", payment: "Record Payment", request: "Raise Payment Request" }[mode];
    return (
      <Modal title={title} onClose={() => setMode(null)}>
        <Input label="Amount (₹)" type="number" value={amount} onChange={setAmount} />
        <Input label="Note" value={note} onChange={setNote} />
        <Btn onClick={submit} disabled={busy}>{busy ? "Saving..." : "Submit"}</Btn>
      </Modal>
    );
  };

  const TransactionRow = ({ tx, expanded = false }) => (
    <div className="border-b border-slate-800 last:border-0">
      <div className="flex items-center justify-between gap-3 p-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold capitalize text-slate-100">{tx.type}</span>
            <span className={`rounded-full border px-2 py-0.5 text-[11px] ${BADGE[tx.status] || "border-slate-700 text-slate-300"}`}>
              {tx.status || "unknown"}
            </span>
          </div>
          <p className="mt-1 truncate text-xs text-slate-400">{fmt(tx.date)}{tx.note ? ` · ${tx.note}` : ""}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className={`font-semibold ${tx.type === "bill" ? "text-orange-300" : "text-emerald-300"}`}>
            {tx.type === "bill" ? "+" : "−"}{inr(tx.amount)}
          </p>
          {canAdmin && expanded && tx.status === "pending" && (
            <div className="mt-2 flex justify-end gap-1">
              <button disabled={busy} onClick={() => run(() => svc.approveTransaction(tx.id, userName))} className="rounded bg-emerald-600 px-2 py-1 text-[11px] text-white">Approve</button>
              <button disabled={busy} onClick={() => run(() => svc.rejectTransaction(tx.id, userName))} className="rounded bg-red-500/20 px-2 py-1 text-[11px] text-red-200">Reject</button>
            </div>
          )}
        </div>
      </div>
      {expanded && (
        <div className="space-y-2 px-3 pb-3 text-xs text-slate-300">
          <p><span className="text-slate-500">Items:</span> {transactionItems(tx)}</p>
          {tx.billPhotoUrl && <a className="text-orange-300 underline" href={tx.billPhotoUrl} target="_blank" rel="noreferrer">View bill photo</a>}
          {canAdmin && (
            editingTxId === tx.id ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <Input label="Amount (₹)" type="number" value={editAmount} onChange={setEditAmount} />
                <Input label="Items / note" value={editNote} onChange={setEditNote} />
                <div className="flex gap-2 sm:col-span-2">
                  <Btn onClick={() => saveTransactionEdit(tx)} disabled={busy}>Save</Btn>
                  <Btn className="bg-slate-700 hover:bg-slate-600" onClick={() => setEditingTxId(null)}>Cancel</Btn>
                </div>
              </div>
            ) : (
              <button
                onClick={() => {
                  setEditingTxId(tx.id);
                  setEditAmount(String(tx.amount || ""));
                  setEditNote(tx.note || "");
                }}
                className="rounded border border-slate-700 px-2 py-1 text-orange-300"
              >
                Edit
              </button>
            )
          )}
        </div>
      )}
    </div>
  );

  const openCurrentDue = (e, id) => {
    e.stopPropagation();
    openVendor(id, "Ledger");
  };
  const openTodayDue = (e, id) => {
    e.stopPropagation();
    openVendor(id, "Today");
  };

  return (
    <div className="min-h-full bg-[#0b1220] p-3 text-slate-100 sm:p-5">
      <div className="mx-auto max-w-7xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-left text-xl font-bold text-white">{vendorId ? "Vendor Portal" : "Vendor Accounts"}</h1>
            <p className="mt-1 text-left text-xs text-slate-400">Vendor balances and transactions</p>
          </div>
          {canAdmin && <Btn onClick={() => setShowAdd(true)}>+ Add Vendor</Btn>}
        </div>

        <div className="flex gap-2 overflow-x-auto border-b border-slate-800">
          {TABS.map((tab) => (
            <button
              key={tab}
              onClick={() => setMainTab(tab)}
              className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${mainTab === tab ? "border-orange-400 text-orange-300" : "border-transparent text-slate-400 hover:text-white"}`}
            >
              {tab}
            </button>
          ))}
        </div>

        {(error || notice) && (
          <div className={`rounded-lg border px-3 py-2 text-sm ${error ? "border-red-500/30 bg-red-500/10 text-red-200" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"}`}>
            {error || notice}
            {error && <button className="float-right text-white" onClick={() => setError("")}>×</button>}
          </div>
        )}

        {mainTab === "Accounts" && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-left text-base font-semibold">Accounts <span className="ml-1 text-xs font-normal text-slate-500">{vendors.length}</span></h2>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search vendors"
                className="w-full max-w-xs rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-orange-400"
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {filteredVendors.map((item) => {
                const field = activeField(item);
                const active = field ? item[field] !== false : true;
                const todayDue = dayDueFor(item.id);
                return (
                  <article
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => openVendor(item.id)}
                    onKeyDown={(e) => { if (e.key === "Enter") openVendor(item.id); }}
                    className="cursor-pointer rounded-xl border border-slate-800 bg-slate-900 p-3 transition hover:border-orange-500/60 hover:bg-slate-900/80"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate font-semibold text-white">{item.name || "Unnamed vendor"}</h3>
                          <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-orange-200">{item.category || "Vendor"}</span>
                        </div>
                        <p className="mt-1 text-xs text-slate-400">{item.phone || "No phone number"}</p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button
                          onClick={(e) => toggleActive(e, item)}
                          className={`rounded-full border px-2 py-1 text-[10px] ${active ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" : "border-slate-600 bg-slate-800 text-slate-300"}`}
                        >
                          {active ? "Active" : "Inactive"}
                        </button>
                        <button
                          onClick={(e) => { e.stopPropagation(); openVendor(item.id, "Settings"); }}
                          className={`rounded-full border px-2 py-1 text-[10px] ${item.authUid ? "border-orange-500/30 bg-orange-500/10 text-orange-200" : "border-slate-700 bg-slate-800 text-slate-400"}`}
                        >
                          SMS OTP {item.authUid ? "On" : "Off"}
                        </button>
                      </div>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-800 pt-2">
                      <button onClick={(e) => openCurrentDue(e, item.id)} className="text-left">
                        <span className="block text-[10px] text-slate-500">Current Due</span>
                        <span className={`mt-0.5 block text-sm font-semibold ${Number(item.totalDue || 0) > 0 ? "text-orange-300" : "text-emerald-300"}`}>{inr(item.totalDue)}</span>
                      </button>
                      <button onClick={(e) => openTodayDue(e, item.id)} className="text-left">
                        <span className="block text-[10px] text-slate-500">Today's Due</span>
                        <span className={`mt-0.5 block text-sm font-semibold ${todayDue > 0 ? "text-orange-300" : "text-emerald-300"}`}>{inr(todayDue)}</span>
                      </button>
                    </div>
                  </article>
                );
              })}
              {filteredVendors.length === 0 && <p className="rounded-xl border border-slate-800 p-5 text-sm text-slate-500">No vendors found.</p>}
            </div>
          </section>
        )}

        {mainTab === "Today" && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-left text-base font-semibold">Today's Accounts</h2>
              <Input label="Date" type="date" value={reportDate} onChange={setReportDate} />
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <Summary label="Approved amount" value={inr(approvedTotal)} />
              <Summary label="Total payments" value={inr(paymentTotal)} />
              <Summary label="Total due" value={inr(dueTotal)} />
            </div>
            <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
              <div className="grid grid-cols-[1fr_1.5fr_auto_auto] gap-3 border-b border-slate-800 bg-slate-950/60 px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                <span>Vendor</span><span>Approved items</span><span>Amount</span><span>Status</span>
              </div>
              {selectedDayTransactions.map((tx) => {
                const item = vendors.find((v) => v.id === tx.vendorId);
                return (
                  <button
                    key={tx.id}
                    onClick={() => openVendor(tx.vendorId, "Today")}
                    className="grid w-full grid-cols-[1fr_1.5fr_auto_auto] items-center gap-3 border-b border-slate-800 px-3 py-2 text-left text-xs last:border-0 hover:bg-slate-800/60"
                  >
                    <span className="truncate font-medium text-slate-100">{item?.name || "Vendor"}</span>
                    <span className="truncate text-slate-400">{transactionItems(tx)}</span>
                    <span className="whitespace-nowrap text-slate-200">{inr(tx.amount)}</span>
                    <span className={`whitespace-nowrap rounded-full border px-2 py-0.5 ${BADGE[tx.status] || "border-slate-700 text-slate-400"}`}>{tx.status || "unknown"}</span>
                  </button>
                );
              })}
              {selectedDayTransactions.length === 0 && <p className="p-5 text-sm text-slate-500">No transactions for this date.</p>}
            </div>
          </section>
        )}

        {mainTab === "Stock Requirements" && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-left text-base font-semibold">Stock Requirements</h2>
              <Btn onClick={() => setShowRequirement((value) => !value)}>{showRequirement ? "Cancel" : "+ New requirement"}</Btn>
            </div>
            {showRequirement && (
              <div className="grid gap-2 rounded-xl border border-slate-800 bg-slate-900 p-3 sm:grid-cols-2">
                {canAdmin && (
                  <label className="block text-xs text-slate-400">
                    Vendor
                    <select
                      value={requirementForm.vendorId || vendors[0]?.id || ""}
                      onChange={(e) => setRequirementForm({ ...requirementForm, vendorId: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    >
                      {vendors.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </label>
                )}
                <Input label="Amount (₹)" type="number" value={requirementForm.amount} onChange={(value) => setRequirementForm({ ...requirementForm, amount: value })} />
                <Input label="Items (name x qty)" value={requirementForm.items} onChange={(value) => setRequirementForm({ ...requirementForm, items: value })} />
                <Input label="Note" value={requirementForm.note} onChange={(value) => setRequirementForm({ ...requirementForm, note: value })} />
                <div className="sm:col-span-2"><Btn onClick={submitRequirement} disabled={busy}>{busy ? "Sending..." : "Send requirement"}</Btn></div>
              </div>
            )}
            <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
              <div className="grid grid-cols-[1fr_auto_auto_auto_auto_auto] gap-3 border-b border-slate-800 bg-slate-950/60 px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                <span>Vendor</span><span>Date</span><span>Items</span><span>Total</span><span>Status</span><span />
              </div>
              {transactions
                .filter((tx) => tx.type === "bill" || tx.status === "pending")
                .map((tx) => {
                  const item = vendors.find((v) => v.id === tx.vendorId);
                  const expanded = expandedTxId === tx.id;
                  return (
                    <div key={tx.id} className="border-b border-slate-800 last:border-0">
                      <button
                        onClick={() => setExpandedTxId(expanded ? null : tx.id)}
                        className="grid w-full grid-cols-[1fr_auto_auto_auto_auto_auto] items-center gap-3 px-3 py-2 text-left text-xs hover:bg-slate-800/60"
                      >
                        <span className="truncate font-medium">{item?.name || "Vendor"}</span>
                        <span className="whitespace-nowrap text-slate-400">{fmt(tx.date)}</span>
                        <span className="text-slate-300">{itemCount(tx)}</span>
                        <span>{inr(tx.amount)}</span>
                        <span className={`rounded-full border px-2 py-0.5 ${BADGE[tx.status] || "border-slate-700 text-slate-400"}`}>{tx.status || "unknown"}</span>
                        <span className="text-orange-300">{expanded ? "⌃" : "⌄"}</span>
                      </button>
                      {expanded && <TransactionRow tx={tx} expanded />}
                    </div>
                  );
                })}
              {transactions.filter((tx) => tx.type === "bill" || tx.status === "pending").length === 0 && (
                <p className="p-5 text-sm text-slate-500">No stock transactions found.</p>
              )}
            </div>
          </section>
        )}
      </div>

      {selectedId && vendor && (
        <div className="fixed inset-0 z-50 bg-black/65" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelectedId(null); }}>
          <aside className="absolute inset-y-0 right-0 flex w-full max-w-2xl flex-col border-l border-slate-800 bg-[#0b1220] shadow-2xl">
            <header className="flex items-start justify-between gap-3 border-b border-slate-800 px-4 py-3">
              <div className="min-w-0">
                <h2 className="truncate text-lg font-bold text-white">{vendor.name}</h2>
                <p className="text-xs text-slate-400">{vendor.phone || "No phone"}{vendor.category ? ` · ${vendor.category}` : ""}</p>
              </div>
              <button onClick={() => setSelectedId(null)} aria-label="Close drawer" className="rounded-lg border border-slate-700 px-3 py-1 text-lg text-slate-300 hover:bg-slate-800">×</button>
            </header>
            <nav className="flex gap-1 overflow-x-auto border-b border-slate-800 px-3">
              {DRAWER_TABS.map((tab) => (
                <button key={tab} onClick={() => setDrawerTab(tab)} className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-xs font-semibold ${drawerTab === tab ? "border-orange-400 text-orange-300" : "border-transparent text-slate-400 hover:text-white"}`}>
                  {tab}
                </button>
              ))}
            </nav>
            <div className="flex-1 overflow-y-auto p-3 sm:p-4">
              {(error || notice) && <div className={`mb-3 rounded-lg px-3 py-2 text-xs ${error ? "bg-red-500/10 text-red-200" : "bg-emerald-500/10 text-emerald-200"}`}>{error || notice}</div>}
              {drawerTab === "Ledger" && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900 p-3">
                    <div>
                      <p className="text-xs text-slate-500">Current Due</p>
                      <p className={`text-xl font-bold ${Number(vendor.totalDue || 0) > 0 ? "text-orange-300" : "text-emerald-300"}`}>{inr(vendor.totalDue)}</p>
                    </div>
                    {canAdmin && (
                      <div className="flex flex-wrap gap-2">
                        <Btn onClick={() => setMode("bill")}>+ Bill</Btn>
                        <Btn className="bg-emerald-600 hover:bg-emerald-500" onClick={() => setMode("payment")}>Record Payment</Btn>
                      </div>
                    )}
                    {!canAdmin && <Btn className="bg-slate-700 hover:bg-slate-600" onClick={() => setMode("request")}>Request Payment</Btn>}
                  </div>
                  <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
                    {vendorTransactions.map((tx) => <TransactionRow key={tx.id} tx={tx} expanded />)}
                    {vendorTransactions.length === 0 && <p className="p-5 text-sm text-slate-500">No transactions yet.</p>}
                  </div>
                </div>
              )}
              {drawerTab === "Approved Stock" && (
                <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
                  {vendorTransactions.filter((tx) => tx.type === "bill" && tx.status === "approved").map((tx) => (
                    <TransactionRow key={tx.id} tx={tx} expanded />
                  ))}
                  {!vendorTransactions.some((tx) => tx.type === "bill" && tx.status === "approved") && <p className="p-5 text-sm text-slate-500">No approved stock bills.</p>}
                </div>
              )}
              {drawerTab === "Today" && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-sm font-semibold">Vendor transactions</h3>
                    <Input label="Date" type="date" value={reportDate} onChange={setReportDate} />
                  </div>
                  <Summary label="Today's Due" value={inr(dayDueFor(vendor.id))} />
                  <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
                    {vendorTransactions.filter((tx) => dayKey(tx.date) === reportDate).map((tx) => <TransactionRow key={tx.id} tx={tx} expanded />)}
                    {!vendorTransactions.some((tx) => dayKey(tx.date) === reportDate) && <p className="p-5 text-sm text-slate-500">No transactions for this date.</p>}
                  </div>
                </div>
              )}
              {drawerTab === "Settings" && (
                <div className="space-y-3">
                  <section className="rounded-xl border border-slate-800 bg-slate-900 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold">Vendor account</h3>
                        <p className="text-xs text-slate-500">Name, phone and payment details</p>
                      </div>
                      {canAdmin && !accountEditing && <Btn onClick={() => { setAccountForm({ name: vendor.name || "", phone: vendor.phone || "", upi: vendor.upi || "" }); setAccountEditing(true); }}>Edit account</Btn>}
                    </div>
                    {canAdmin && accountEditing ? (
                      <div className="mt-3 space-y-2">
                        <Input label="Name" value={accountForm.name} onChange={(value) => setAccountForm({ ...accountForm, name: value })} />
                        <Input label="Phone" type="tel" value={accountForm.phone} onChange={(value) => setAccountForm({ ...accountForm, phone: value })} />
                        <Input label="UPI / Bank details" value={accountForm.upi} onChange={(value) => setAccountForm({ ...accountForm, upi: value })} />
                        <div className="flex gap-2">
                          <Btn onClick={saveAccount} disabled={busy}>Save</Btn>
                          <Btn className="bg-slate-700 hover:bg-slate-600" onClick={() => setAccountEditing(false)}>Cancel</Btn>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 space-y-1 text-sm text-slate-300">
                        <p>{vendor.name}</p><p>{vendor.phone || "No phone"}</p><p>{vendor.upi || "No UPI / bank details"}</p>
                      </div>
                    )}
                  </section>
                  {canAdmin && (
                    <>
                      <section className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 p-3">
                        <div>
                          <h3 className="text-sm font-semibold">SMS OTP login</h3>
                          <p className="text-xs text-slate-500">{vendor.authUid ? `Enabled · ${vendor.authPhone || vendor.phone || ""}` : "Disabled"}</p>
                        </div>
                        <Btn disabled={loginBusy || (!vendor.authUid && !vendor.phone)} className={vendor.authUid ? "bg-red-600 hover:bg-red-500" : ""} onClick={toggleVendorLogin}>
                          {loginBusy ? "Please wait..." : vendor.authUid ? "Disable login" : "Enable login"}
                        </Btn>
                      </section>
                      <button onClick={deleteVendor} className="rounded-lg border border-red-500/30 px-3 py-2 text-xs text-red-300 hover:bg-red-500/10">Delete vendor and transactions</button>
                    </>
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {showAdd && <AddVendor />}
      {mode && selectedId && <TxForm />}
    </div>
  );
}

function Summary({ label, value }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-bold text-orange-300">{value}</p>
    </div>
  );
}

function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 p-3 sm:items-center" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="w-full max-w-md space-y-3 rounded-xl border border-slate-700 bg-[#101a2b] p-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-white">{title}</h3>
          <button onClick={onClose} className="text-xl text-slate-400 hover:text-white">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Input({ label, value, onChange, type = "text" }) {
  return (
    <label className="block text-xs text-slate-400">
      {label}
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-orange-400"
      />
    </label>
  );
}

function Btn({ children, className = "", ...props }) {
  return (
    <button
      {...props}
      className={`rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-white hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  );
}
