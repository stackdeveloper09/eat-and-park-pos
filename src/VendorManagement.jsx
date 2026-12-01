import { useEffect, useMemo, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "./firebase";
import * as svc from "./vendorService";

const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const fmt = (d) =>
  d?.toDate ? d.toDate().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "";

const BADGE = {
  approved: "bg-green-100 text-green-700",
  pending: "bg-amber-100 text-amber-700",
  rejected: "bg-red-100 text-red-700",
};
const MODE_TITLE = {
  bill: "Add Bill",
  payment: "Record Payment",
  request: "Raise Payment Request",
};

export default function VendorManagement({ isAdmin = true, userName = "Admin", vendorId = null }) {
  const canAdmin = isAdmin && !vendorId;
  const [vendors, setVendors] = useState([]);
  const [selectedId, setSelectedId] = useState(vendorId);
  const [txs, setTxs] = useState([]);
  const [showAdd, setShowAdd] = useState(false);
  const [mode, setMode] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginMessage, setLoginMessage] = useState("");
  const [q, setQ] = useState("");

  useEffect(() => {
    if (vendorId) {
      return svc.subscribeVendor(vendorId, (vendor) => setVendors(vendor ? [vendor] : []), (e) => setErr(e.message));
    }
    return svc.subscribeVendors(setVendors, (e) => setErr(e.message));
  }, [vendorId]);
  useEffect(() => {
    if (!selectedId) return setTxs([]);
    return svc.subscribeTransactions(selectedId, setTxs, (e) => setErr(e.message));
  }, [selectedId]);

  const vendor = vendors.find((v) => v.id === selectedId);
  const list = useMemo(
    () =>
      vendors.filter((v) =>
        `${v.name} ${v.phone}`.toLowerCase().includes(q.toLowerCase())
      ),
    [vendors, q]
  );
  const grandDue = useMemo(() => vendors.reduce((s, v) => s + (v.totalDue || 0), 0), [vendors]);

  const run = async (fn) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
      return true;
    } catch (e) {
      setErr(e.message || "Something went wrong");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const createVendorLogin = async () => {
    setLoginBusy(true);
    setErr("");
    setLoginMessage("");
    try {
      const { data } = await httpsCallable(functions, "createVendorAccount")({ vendorId: selectedId });
      setLoginMessage(`Phone OTP login enabled for ${data.phoneNumber}.`);
    } catch (e) {
      setErr(e.message || "Could not create vendor login");
    } finally {
      setLoginBusy(false);
    }
  };

  const AddVendor = () => {
    const [f, setF] = useState({ name: "", phone: "", upi: "" });
    const submit = async () => {
      if (await run(() => svc.addVendor(f))) setShowAdd(false);
    };
    return (
      <Modal title="Add Vendor" onClose={() => setShowAdd(false)}>
        <Input label="Name *" value={f.name} onChange={(v) => setF({ ...f, name: v })} />
        <Input label="Phone" type="tel" value={f.phone} onChange={(v) => setF({ ...f, phone: v })} />
        <Input label="UPI / Bank details" value={f.upi} onChange={(v) => setF({ ...f, upi: v })} />
        <Btn onClick={submit} disabled={busy}>{busy ? "Saving..." : "Save Vendor"}</Btn>
      </Modal>
    );
  };

  const TxForm = () => {
    const [amount, setAmount] = useState("");
    const [note, setNote] = useState("");
    const submit = async () => {
      const fn = {
        bill: () => svc.addBill(selectedId, amount, note, userName),
        payment: () => svc.recordPayment(selectedId, amount, note, userName),
        request: () =>
          svc.requestPayment(selectedId, amount, note, canAdmin ? "admin" : "vendor", userName),
      }[mode];
      if (await run(fn)) setMode(null);
    };
    return (
      <Modal title={MODE_TITLE[mode]} onClose={() => setMode(null)}>
        <Input label="Amount (₹)" type="number" value={amount} onChange={setAmount} />
        <Input label="Note" value={note} onChange={setNote} />
        <Btn onClick={submit} disabled={busy}>{busy ? "Saving..." : "Submit"}</Btn>
      </Modal>
    );
  };

  if (selectedId) {
    return (
      <div className="space-y-4">
        {!vendorId && (
          <button onClick={() => setSelectedId(null)} className="text-sm text-orange-600 font-medium">
            ← All vendors
          </button>
        )}
        {err && <p className="text-sm text-red-600 bg-red-50 rounded-lg p-2">{err}</p>}
        {!vendor ? (
          <p className="text-gray-500">Loading...</p>
        ) : (
          <>
            <div className="bg-white rounded-2xl shadow p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold">{vendor.name}</h2>
                {vendor.phone && (
                  <a href={`tel:${vendor.phone}`} className="text-sm text-blue-600">
                    📞 {vendor.phone}
                  </a>
                )}
                {vendor.upi && <p className="text-sm text-gray-500">{vendor.upi}</p>}
              </div>
              <div className="text-right">
                <p className="text-xs text-gray-500">Total Due</p>
                <p className={`text-2xl font-bold ${vendor.totalDue > 0 ? "text-red-600" : "text-green-600"}`}>
                  {inr(vendor.totalDue)}
                </p>
              </div>
            </div>

            {canAdmin && (
              <div className="bg-white rounded-2xl shadow p-4">
                <p className="font-semibold">Vendor Login</p>
                {vendor.authUid ? (
                  <p className="text-sm text-green-700">
                    Phone OTP login enabled: {vendor.authPhone || vendor.phone}
                  </p>
                ) : (
                  <>
                    <p className="text-sm text-gray-500">
                      Enable sign-in using the vendor phone number above.
                    </p>
                    <Btn onClick={createVendorLogin} disabled={loginBusy || !vendor.phone}>
                      {loginBusy ? "Creating login..." : "Create Phone OTP Login"}
                    </Btn>
                  </>
                )}
                {loginMessage && <p className="mt-2 text-sm text-green-700">{loginMessage}</p>}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {canAdmin && (
                <>
                  <Btn onClick={() => setMode("bill")}>+ Add Bill</Btn>
                  <Btn onClick={() => setMode("payment")} className="bg-green-600 hover:bg-green-700">
                    ₹ Record Payment
                  </Btn>
                </>
              )}
              <Btn onClick={() => setMode("request")} className="bg-gray-800 hover:bg-gray-900">
                {canAdmin ? "Raise Request" : "Request Payment"}
              </Btn>
              {canAdmin && (
                <button
                  onClick={async () => {
                    if (!window.confirm("Delete vendor and all its transactions?")) return;
                    if (await run(async () => {
                      if (vendor.authUid) {
                        await httpsCallable(functions, "deleteVendorAccount")({ vendorId: selectedId });
                      }
                      await svc.deleteVendor(selectedId, vendor.authUid);
                    })) setSelectedId(null);
                  }}
                  className="px-3 py-2 text-sm text-red-600 rounded-xl border border-red-200"
                >
                  Delete
                </button>
              )}
            </div>

            <div className="bg-white rounded-2xl shadow divide-y">
              <p className="p-3 font-semibold">Ledger</p>
              {txs.length === 0 && <p className="p-4 text-sm text-gray-400">No transactions yet</p>}
              {txs.map((t) => (
                <div key={t.id} className="p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium capitalize">
                      {t.type}{" "}
                      <span className={`ml-1 text-xs px-2 py-0.5 rounded-full ${BADGE[t.status] || ""}`}>
                        {t.status}
                      </span>
                    </p>
                    <p className="text-xs text-gray-500 truncate">
                      {fmt(t.date)} {t.note && `• ${t.note}`} {t.source === "vendor" && "• by vendor"}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className={`font-semibold ${t.type === "bill" ? "text-red-600" : "text-green-600"}`}>
                      {t.type === "bill" ? "+" : "−"}{inr(t.amount)}
                    </p>
                    {canAdmin && t.status === "pending" && (
                      <div className="flex gap-1 mt-1 justify-end">
                        <button
                          disabled={busy}
                          onClick={() => run(() => svc.approveTransaction(t.id, userName))}
                          className="text-xs px-2 py-1 rounded bg-green-600 text-white"
                        >
                          Approve
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => run(() => svc.rejectTransaction(t.id, userName))}
                          className="text-xs px-2 py-1 rounded bg-red-100 text-red-700"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
        {mode && <TxForm />}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Vendors</h2>
          <p className="text-sm text-gray-500">
            Total payable: <b className="text-red-600">{inr(grandDue)}</b>
          </p>
        </div>
        {canAdmin && <Btn onClick={() => setShowAdd(true)}>+ Add Vendor</Btn>}
      </div>
      {err && <p className="text-sm text-red-600 bg-red-50 rounded-lg p-2">{err}</p>}
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search vendor..."
        className="w-full border rounded-xl px-3 py-2 text-sm"
      />
      <div className="bg-white rounded-2xl shadow overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-500 text-left">
            <tr>
              <th className="p-3">Name</th>
              <th className="p-3">Phone</th>
              <th className="p-3 text-right">Total Due</th>
            </tr>
          </thead>
          <tbody>
            {list.map((v) => (
              <tr
                key={v.id}
                onClick={() => setSelectedId(v.id)}
                className="border-t cursor-pointer hover:bg-orange-50"
              >
                <td className="p-3 font-medium">{v.name}</td>
                <td className="p-3 text-gray-500">{v.phone || "-"}</td>
                <td className={`p-3 text-right font-semibold ${v.totalDue > 0 ? "text-red-600" : "text-green-600"}`}>
                  {inr(v.totalDue)}
                </td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr>
                <td colSpan={3} className="p-6 text-center text-gray-400">No vendors found</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {showAdd && <AddVendor />}
    </div>
  );
}

function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-3">
      <div className="bg-white rounded-2xl w-full max-w-md p-4 space-y-3">
        <div className="flex justify-between items-center">
          <h3 className="font-bold">{title}</h3>
          <button onClick={onClose} className="text-gray-400 text-xl leading-none">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}
function Input({ label, value, onChange, type = "text" }) {
  return (
    <label className="block text-sm">
      <span className="text-gray-600">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full border rounded-xl px-3 py-2"
      />
    </label>
  );
}
function Btn({ children, className = "", ...p }) {
  return (
    <button
      {...p}
      className={`px-4 py-2 rounded-xl text-white text-sm font-medium bg-orange-500 hover:bg-orange-600 disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  );
}