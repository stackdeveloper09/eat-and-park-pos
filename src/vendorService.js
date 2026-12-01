import { db } from "./firebase";
import {
  collection, doc, onSnapshot, query, where, updateDoc,
  getDocs, writeBatch, runTransaction, increment, Timestamp,
} from "firebase/firestore";

const V = "vendors";
const T = "vendor_transactions";
const num = (n) => Math.round(Number(n || 0) * 100) / 100;
const sign = (type) => (type === "bill" ? 1 : -1);

export const subscribeVendors = (cb, onErr) =>
  onSnapshot(
    collection(db, V),
    (s) =>
      cb(
        s.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (a.name || "").localeCompare(b.name || ""))
      ),
    onErr
  );

export const subscribeVendor = (vendorId, cb, onErr) =>
  onSnapshot(
    doc(db, V, vendorId),
    (s) => cb(s.exists() ? { id: s.id, ...s.data() } : null),
    onErr
  );

export async function addVendor({ name, phone, upi }) {
  if (!name?.trim()) throw new Error("Vendor name is required");
  const ref = doc(collection(db, V));
  await writeBatch(db)
    .set(ref, {
      id: ref.id,
      name: name.trim(),
      phone: (phone || "").trim(),
      upi: (upi || "").trim(),
      totalDue: 0,
      createdAt: Timestamp.now(),
    })
    .commit();
  return ref.id;
}

export const updateVendor = (id, { name, phone, upi }) =>
  updateDoc(doc(db, V, id), { name, phone, upi });

export async function deleteVendor(id, authUid) {
  const snap = await getDocs(query(collection(db, T), where("vendorId", "==", id)));
  const batch = writeBatch(db);
  snap.forEach((d) => batch.delete(d.ref));
  if (authUid) batch.delete(doc(db, "vendor_accounts", authUid));
  batch.delete(doc(db, V, id));
  await batch.commit();
}

export const subscribeTransactions = (vendorId, cb, onErr) =>
  onSnapshot(
    query(collection(db, T), where("vendorId", "==", vendorId)),
    (s) =>
      cb(
        s.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.date?.toMillis?.() || 0) - (a.date?.toMillis?.() || 0))
      ),
    onErr
  );

export const subscribeAllTransactions = (cb, onErr) =>
  onSnapshot(
    collection(db, "vendor_transactions"),
    (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
    onErr
  );

export async function addTransaction({
  vendorId, type, amount, note = "", status = "pending", source = "admin", by = "",
}) {
  const amt = num(amount);
  if (!vendorId || !(amt > 0) || !["bill", "payment"].includes(type))
    throw new Error("Invalid transaction");
  const ref = doc(collection(db, T));
  const batch = writeBatch(db);
  batch.set(ref, {
    id: ref.id, vendorId, type, amount: amt, status,
    date: Timestamp.now(), note, source, by,
  });
  if (status === "approved")
    batch.update(doc(db, V, vendorId), { totalDue: increment(sign(type) * amt) });
  await batch.commit();
  return ref.id;
}

export const addBill = (vendorId, amount, note, by) =>
  addTransaction({ vendorId, type: "bill", amount, note, status: "approved", by });

export const recordPayment = (vendorId, amount, note, by) =>
  addTransaction({ vendorId, type: "payment", amount, note, status: "approved", by });

export const requestPayment = (vendorId, amount, note, source = "vendor", by = "") =>
  addTransaction({ vendorId, type: "payment", amount, note, status: "pending", source, by });

export const approveTransaction = (txId, by = "", amount) =>
  runTransaction(db, async (t) => {
    const ref = doc(db, T, txId);
    const snap = await t.get(ref);
    if (!snap.exists()) throw new Error("Transaction not found");
    const tx = snap.data();
    if (tx.status !== "pending") throw new Error("Already processed");
    const amt = amount != null ? num(amount) : tx.amount;
    t.update(ref, { status: "approved", amount: amt, approvedBy: by, approvedAt: Timestamp.now() });
    t.update(doc(db, V, tx.vendorId), { totalDue: increment(sign(tx.type) * amt) });
  });

export const rejectTransaction = (txId, by = "") =>
  updateDoc(doc(db, T, txId), { status: "rejected", approvedBy: by, approvedAt: Timestamp.now() });