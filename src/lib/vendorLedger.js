function amountOf(entry) {
  const amount = Number(entry?.amount);
  return Number.isFinite(amount) ? amount : 0;
}

function isApproved(status) {
  return String(status || "").toLowerCase() === "approved";
}

function dateOf(entry) {
  if (typeof entry?.date === "string" && entry.date) return entry.date;
  const timestamp = Number(entry?.createdAt) || 0;
  return timestamp ? new Date(timestamp).toISOString().slice(0, 10) : "";
}

export function calculateVendorDue({ openingDue = 0, expenses = [], requirements = [], payments = [] } = {}) {
  const legacyPurchases = expenses
    .filter((entry) => entry.mode === "credit")
    .reduce((sum, entry) => sum + amountOf(entry), 0);
  const approvedRequirements = requirements
    .filter((entry) => isApproved(entry.status))
    .reduce((sum, entry) => sum + amountOf(entry), 0);
  const paid = payments.reduce((sum, entry) => sum + amountOf(entry), 0);
  return (Number(openingDue) || 0) + legacyPurchases + approvedRequirements - paid;
}

export function buildVendorLedger({ openingDue = 0, expenses = [], requirements = [], payments = [] } = {}) {
  const transactions = [
    ...expenses
      .filter((entry) => entry.mode === "credit")
      .map((entry) => ({
        ...entry,
        date: dateOf(entry),
        createdAt: Number(entry.createdAt) || 0,
        kind: "purchase",
        description: entry.category || "Credit purchase",
        delta: amountOf(entry),
      })),
    ...requirements
      .filter((entry) => isApproved(entry.status))
      .map((entry) => ({
        ...entry,
        date: dateOf(entry),
        createdAt: Number(entry.createdAt) || 0,
        kind: "purchase",
        description: (entry.items || []).map((item) => item.name).filter(Boolean).join(", ")
          || entry.description || "Approved stock requirement",
        delta: amountOf(entry),
      })),
    ...payments.map((entry) => ({
      ...entry,
      date: dateOf(entry),
      createdAt: Number(entry.createdAt) || 0,
      kind: "payment",
      description: entry.note || "Vendor payment",
      delta: -amountOf(entry),
    })),
  ].sort((left, right) => left.date.localeCompare(right.date)
    || left.createdAt - right.createdAt
    || String(left.id || "").localeCompare(String(right.id || "")));

  let balance = Number(openingDue) || 0;
  return transactions.map((transaction) => {
    balance += transaction.delta;
    return { ...transaction, balance };
  });
}
