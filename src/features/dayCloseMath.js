export function toLocalDateKey(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  let date;
  try {
    date = value && typeof value.toDate === "function" ? value.toDate() : new Date(value);
  } catch {
    return "";
  }
  if (!date || Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function amountOf(record = {}) {
  const value = record.amount ?? record.amountPaid ?? record.paidAmount ?? record.cashAmount ?? record.paymentAmount ?? record.advanceAmount ?? record.value;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
}

function dateOf(record = {}, fallback = "") {
  return record.timestamp ?? record.createdAt ?? record.paidAt ?? record.date ?? record.at ?? fallback;
}

function methodOf(record = {}) {
  return String(record.paymentMethod ?? record.paymentMode ?? record.method ?? record.mode ?? record.paymentType ?? record.payment ?? "").toLowerCase();
}

function historyEntries(record, keys) {
  for (const key of keys) {
    if (Array.isArray(record?.[key]) && record[key].length) return record[key];
  }
  return [];
}

export function salesByPaymentMode(orders, day) {
  const totals = { cash: 0, upi: 0, card: 0, other: 0, all: 0 };
  for (const order of orders || []) {
    const partyEvents = Array.isArray(order.partyPaymentEvents) ? order.partyPaymentEvents : [];
    if (order.status === "cancelled" || !partyEvents.length && order.paid === false && Number(order.amountPaid || order.advanceReceived || 0) <= 0) continue;
    const paymentDate = dateOf(order);
    const paymentRows = partyEvents.length
      ? partyEvents.map((event) => ({ ...event, paymentMethod: event.mode, date: event.createdAt ?? event.date }))
      : historyEntries(order, ["payments", "paymentHistory", "transactions"]);
    if (!paymentRows.length && toLocalDateKey(paymentDate) !== day) continue;
    const transactions = paymentRows.length ? paymentRows : [{
      ...order,
      amount: order.amountPaid ?? order.advanceReceived ?? (order.paid ? order.finalTotal ?? order.total : 0),
      paymentMethod: order.paymentStatus === "due" || order.paymentStatus === "partial"
        ? order.duePaymentMode ?? order.paymentMethod ?? order.paymentMode ?? order.payment
        : order.paymentMethod ?? order.paymentMode ?? order.payment,
      date: paymentDate,
    }];
    for (const transaction of transactions) {
      if (toLocalDateKey(dateOf(transaction, paymentDate)) !== day) continue;
      const amount = amountOf(transaction);
      if (amount <= 0) continue;
      const method = methodOf(transaction);
      const mode = /cash/.test(method) ? "cash"
        : /upi|phonepe|gpay|google.?pay|paytm/.test(method) ? "upi"
          : /card|debit|credit/.test(method) ? "card" : "other";
      if (/split/.test(method) && transaction.paymentSplit) {
        const cash = Math.min(amount, Math.max(0, Number(transaction.paymentSplit.cash) || 0));
        const upi = Math.min(amount - cash, Math.max(0, Number(transaction.paymentSplit.online) || 0));
        const card = Math.min(amount - cash - upi, Math.max(0, Number(transaction.paymentSplit.card) || 0));
        totals.cash += cash;
        totals.upi += upi;
        totals.card += card;
        totals.other += amount - cash - upi - card;
      } else {
        totals[mode] += amount;
      }
      totals.all += amount;
    }
  }
  return totals;
}

export function dayCloseFigures(orders, expenseRows, day) {
  const sales = salesByPaymentMode(orders, day);
  const unpaidDue = (orders || []).reduce((total, order) => {
    if (order.status === "cancelled" || toLocalDateKey(order.createdAt ?? order.timestamp) !== day) return total;
    if (order.paymentStatus !== "due" && order.paymentStatus !== "partial" && !order.partyId) return total;
    const recordedDue = Number(order.amountDue);
    const balance = order.amountDue != null && Number.isFinite(recordedDue)
      ? Math.max(0, recordedDue)
      : Math.max(0, (Number(order.finalTotal ?? order.total) || 0)
        - (Number(order.amountPaid ?? order.advanceReceived) || 0)
        - (Number(order.settlementAmount) || 0));
    return total + balance;
  }, 0);
  const due = unpaidDue + sales.other;
  const totalSales = sales.cash + sales.upi + sales.card + due;
  const expenses = (expenseRows || []).filter((entry) => toLocalDateKey(entry.date) === day);
  const cashKharcha = expenses.reduce((sum, entry) =>
    sum + ((entry.mode || "cash") === "cash" ? amountOf(entry) : 0), 0);
  const upiKharcha = expenses.reduce((sum, entry) =>
    sum + (entry.mode === "upi" ? amountOf(entry) : 0), 0);
  const totalKharcha = expenses.reduce((sum, entry) => sum + amountOf(entry), 0);
  return {
    sales: { ...sales, due, bikri: totalSales },
    cashKharcha,
    upiKharcha,
    totalKharcha,
    netProfit: totalSales - totalKharcha,
    dailyPayroll: expenses.reduce((sum, entry) =>
      sum + (/payroll|salary|wages/.test(`${entry.type || ""} ${entry.category || ""} ${entry.description || ""}`) ? amountOf(entry) : 0), 0),
  };
}

export function cashReconciliation(figures, openingCash, countedCash, cashOut) {
  const opening = Number(openingCash) || 0;
  const systemCash = opening + figures.sales.cash - figures.cashKharcha;
  const parsedCounted = countedCash === "" || countedCash == null ? null : Number(countedCash);
  const counted = parsedCounted != null && Number.isFinite(parsedCounted) ? parsedCounted : null;
  const fark = counted == null ? null : counted - systemCash;
  const remainingCash = (counted > 0 ? counted : systemCash) - (Number(cashOut) || 0);
  return { opening, counted, systemCash, fark, remainingCash };
}
