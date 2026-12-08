import { deleteDoc, doc, runTransaction, updateDoc } from "firebase/firestore";
import {
  buildVendorRateData,
  mergeVendorRateData,
  vendorRateDocId,
} from "./vendorRates";

const quoteRateEntries = (items, vendorId) => {
  const entries = new Map();
  (Array.isArray(items) ? items : []).forEach((item) => {
    const itemName = String(item.name || "").trim();
    const rate = item.unitPrice;
    const rateUnit = item.rateUnit || item.unit;
    const entry = {
      itemName,
      rate,
      rateUnit,
      sourceItem: item,
    };
    if (itemName && rateUnit && Number.isFinite(Number(rate)) && Number(rate) > 0) {
      entries.set(vendorRateDocId(vendorId, itemName), entry);
    }
  });
  return [...entries.entries()];
};

export async function saveQuoteAndVendorRates({
  db,
  requirementId,
  requirementUpdate,
  vendorId,
  items,
  updatedBy,
}) {
  const requirementRef = doc(db, "vendorRequirements", requirementId);
  const rateEntries = quoteRateEntries(items, vendorId).map(([id, entry]) => ({
    id,
    ref: doc(db, "vendorRates", id),
    entry,
  }));
  try {
    await runTransaction(db, async (transaction) => {
      const snapshots = await Promise.all(rateEntries.map(({ ref }) => transaction.get(ref)));
      transaction.update(requirementRef, requirementUpdate);
      rateEntries.forEach(({ ref, entry }, index) => {
        const rateData = buildVendorRateData({
          existing: snapshots[index].exists() ? snapshots[index].data() : null,
          vendorId,
          itemName: entry.itemName,
          rate: entry.rate,
          rateUnit: entry.rateUnit,
          updatedAt: Date.now(),
          updatedBy,
          sourceRequirementId: requirementId,
          sourceItem: entry.sourceItem,
        });
        if (rateData) transaction.set(ref, rateData);
      });
    });
    return { ratesSaved: true };
  } catch (error) {
    if (error.code !== "permission-denied" || !rateEntries.length) throw error;
    await updateDoc(requirementRef, requirementUpdate);
    return { ratesSaved: false };
  }
}

export async function saveVendorRate({
  db,
  vendorId,
  itemName,
  rate,
  rateUnit,
  updatedAt = Date.now(),
  updatedBy,
  sourceRequirementId = "",
  sourceItem = null,
  onlyIfMissing = false,
}) {
  const ref = doc(db, "vendorRates", vendorRateDocId(vendorId, itemName));
  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (onlyIfMissing && snapshot.exists()) return false;
    const rateData = buildVendorRateData({
      existing: snapshot.exists() ? snapshot.data() : null,
      vendorId,
      itemName,
      rate,
      rateUnit,
      updatedAt,
      updatedBy,
      sourceRequirementId,
      sourceItem,
    });
    if (!rateData) return false;
    transaction.set(ref, rateData);
    return true;
  });
}

export async function removeVendorRate(db, rate) {
  await deleteDoc(doc(db, "vendorRates", rate.id));
}

export async function mergeVendorRates(db, source, target, targetItemName, updatedBy) {
  const sourceRef = doc(db, "vendorRates", source.id);
  const targetId = vendorRateDocId(source.vendorId, targetItemName);
  if (source.id === targetId) throw new Error("Choose a different destination item name.");
  const targetRef = doc(db, "vendorRates", targetId);
  await runTransaction(db, async (transaction) => {
    const [sourceSnapshot, targetSnapshot] = await Promise.all([
      transaction.get(sourceRef),
      transaction.get(targetRef),
    ]);
    if (!sourceSnapshot.exists()) throw new Error("The source rate no longer exists.");
    const merged = mergeVendorRateData(
      { id: sourceSnapshot.id, ...sourceSnapshot.data() },
      targetSnapshot.exists() ? { id: targetSnapshot.id, ...targetSnapshot.data() } : null,
      targetItemName,
    );
    merged.updatedBy = updatedBy;
    transaction.set(targetRef, merged);
    transaction.delete(sourceRef);
  });
}
