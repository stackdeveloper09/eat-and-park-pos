import { getCustomerOrderFeatures } from "./lib/customerOrderSync.js";

export const BILL_CFG = {
  name: "Eat & Park",
  address: "Girja More, Ara - Buxar Main Road, Pakri, Ara",
  phone: "7303267750 / 8271918062",
  gstin: "",
  footer: "Thank you! Visit again",
};

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const amount = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
};
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}[character]));

const asDate = (value) => {
  if (value && typeof value.toDate === "function") return value.toDate();
  if (value && typeof value.seconds === "number") return new Date(value.seconds * 1000);
  if (value instanceof Date) return value;
  const date = value == null ? new Date() : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
};

const formatAmount = (value) => new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
}).format(amount(value));

export function calcBillTotals({
  items = [],
  discount = 0,
  gstPct = 0,
  advanceReceived = 0,
  postTaxDiscount = 0,
  settleDiscount = 0,
  deliveryFee = 0,
} = {}) {
  const subTotal = round2((Array.isArray(items) ? items : []).reduce((sum, item) => (
    sum + amount(item?.price) * amount(item?.qty)
  ), 0));
  const safeDiscount = round2(Math.min(subTotal, amount(discount)));
  const taxable = round2(Math.max(0, subTotal - safeDiscount));
  const rate = amount(gstPct);
  const cgst = round2(taxable * (rate / 2) / 100);
  const sgst = round2(taxable * (rate / 2) / 100);
  const delivery = round2(amount(deliveryFee));
  const taxableTotal = round2(taxable + cgst + sgst);
  const safePostTaxDiscount = round2(Math.min(taxableTotal, amount(postTaxDiscount)));
  const beforeSettle = round2(Math.max(0, taxableTotal - safePostTaxDiscount + delivery));
  const safeSettleDiscount = round2(Math.min(beforeSettle, amount(settleDiscount)));
  const rawTotal = round2(Math.max(0, beforeSettle - safeSettleDiscount));
  const total = Math.round(rawTotal);
  const roundOff = +(total - rawTotal).toFixed(2);
  const advance = round2(Math.min(total, amount(advanceReceived)));
  const balance = round2(Math.max(0, total - advance));

  return {
    subTotal,
    discount: safeDiscount,
    taxable,
    cgst,
    sgst,
    total,
    roundOff,
    advance,
    balance,
    postTaxDiscount: safePostTaxDiscount,
    settleDiscount: safeSettleDiscount,
    deliveryFee: delivery,
  };
}

export function buildBillHTML(order = {}, opts = {}) {
  const items = Array.isArray(opts.items) ? opts.items : (Array.isArray(order.items) ? order.items : []);
  const gstPct = opts.gstPct ?? order.gstRate ?? 0;
  const discount = opts.discount ?? getCustomerOrderFeatures(order).totalDiscount;
  const postTaxDiscount = opts.postTaxDiscount ?? order.cashDiscount ?? 0;
  const settleDiscount = opts.settleDiscount ?? order.settleDiscount ?? 0;
  const deliveryFee = opts.deliveryFee ?? order.deliveryFee ?? 0;
  const initialTotals = calcBillTotals({ items, discount, gstPct, postTaxDiscount, settleDiscount, deliveryFee });
  const received = Object.prototype.hasOwnProperty.call(opts, "advanceReceived")
    ? opts.advanceReceived
    : order.advanceReceived ?? order.amountPaid ?? (order.paid ? initialTotals.total : 0);
  const totals = calcBillTotals({
    items,
    discount,
    gstPct,
    advanceReceived: received,
    postTaxDiscount,
    settleDiscount,
    deliveryFee,
  });
  const date = asDate(opts.createdAt ?? order.createdAt);
  const customer = opts.customer ?? order.customer ?? {};
  const customerName = typeof customer === "string" ? customer : (customer.name || opts.customerName || "");
  const customerPhone = typeof customer === "string" ? (opts.customerPhone || "") : (customer.phone || opts.customerPhone || "");
  const partyName = opts.partyName ?? order.partyName ?? "";
  const partyDue = opts.partyDue ?? order.partyDue ?? null;
  const partyDueRows = partyName ? `<tr><td colspan="2">Party: ${escapeHtml(partyName)}</td></tr>
    <tr><td>Previous Due</td><td class="num">₹${formatAmount(partyDue?.previousDue ?? order.partyPreviousDue ?? 0)}</td></tr>
    <tr><td>This Bill Due</td><td class="num">₹${formatAmount(partyDue?.thisBillDue ?? order.dueAmount ?? totals.balance)}</td></tr>
    <tr><td>Total Due</td><td class="num">₹${formatAmount(partyDue?.totalDue ?? order.partyTotalDue ?? 0)}</td></tr>` : "";
  const customerGstin = opts.customerGstin ?? order.customerGstin ?? "";
  const notes = opts.notes ?? order.notes ?? "";
  const table = opts.table ?? order.table;
  const tableLabel = order.orderType === "parcel" ? "PARCEL" : `TABLE ${table || "—"}`;
  const billNo = opts.billNo ?? order.billNo ?? (String(order.id || "").slice(1, 9).toUpperCase() || "—");
  const paymentMode = String(opts.paymentMode ?? order.payment ?? "cash");
  const paymentLabel = ({ cash: "Cash", upi: "UPI", card: "Card", split: "Split", due: "Due / Part" })[paymentMode.toLowerCase()] || paymentMode;
  const status = totals.balance === 0 && (totals.total > 0 || order.paid)
    ? "PAID" : totals.advance > 0 ? "PARTIAL" : "DUE";
  const rows = items.map((item) => {
    const addons = (item.selectedAddons || []).map((addon) => `<small style="display:block;margin-left:10px">+ ${escapeHtml(addon?.name || "Add-on")}</small>`).join("");
    return `<tr>
    <td>${escapeHtml(item.name)}${item.portion ? ` <small>(${escapeHtml(item.portion)})</small>` : ""}${addons}</td>
    <td class="num">₹${formatAmount(item.price)}</td>
    <td class="num">${formatAmount(item.qty)}</td>
    <td class="num">₹${formatAmount(amount(item.price) * amount(item.qty))}</td>
  </tr>`;
  }).join("");
  const cfg = { ...BILL_CFG, ...(opts.billConfig || {}) };
  const gstin = String(cfg.gstin || "").trim();
  const rawQrSrc = String(opts.qrSrc ?? cfg.qrSrc ?? "").trim();
  const rawQrData = String(opts.qrData ?? cfg.qrData ?? "").trim();
  const rawQrLabel = String(opts.qrLabel ?? cfg.qrLabel ?? "").trim();
  const qrSrc = rawQrSrc || (rawQrData
    ? `https://api.qrserver.com/v1/create-qr-code/?size=420x420&ecc=H&margin=4&data=${encodeURIComponent(rawQrData)}`
    : "");
  const qrBlock = qrSrc
    ? `<div class="qr"><img src="${escapeHtml(qrSrc)}" alt="QR Code">${rawQrLabel ? `<div class="qr-label">${escapeHtml(rawQrLabel)}</div>` : ""}</div>`
    : "";
  const customerRows = customerName || customerPhone
    ? `<tr><td colspan="2">${customerName ? `Customer: ${escapeHtml(customerName)}` : ""}${customerPhone ? `<br>Phone: ${escapeHtml(customerPhone)}` : ""}</td></tr>`
    : "";
  const time = date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  const printedDate = date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

  return `<!doctype html>
<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'"><title>Bill ${escapeHtml(billNo)}</title>
<style>
  *{box-sizing:border-box;color:#000!important}
  @page{size:80mm auto;margin:0}
  html,body{margin:0;padding:0;background:#fff;height:auto}
  body{width:72mm;margin:0 auto;padding:2mm 0 0;font:11px Arial,sans-serif;page-break-before:auto;page-break-after:auto}
  h1{font-size:19px;text-align:center;margin:0 0 3px}
  h2{font-size:14px;text-align:center;letter-spacing:1px;margin:7px 0}
  .center{text-align:center}
  .muted{font-size:9px;line-height:1.35;overflow-wrap:anywhere}
  .gstin{display:block;margin-top:1px;font-size:9px;font-weight:700;line-height:1.3;overflow-wrap:anywhere;word-break:break-word}
  .rule{border-top:1px dashed #000;margin:6px 0}
  .meta,.totals{width:100%;border-collapse:collapse}
  .meta td,.totals td{padding:2px 0;vertical-align:top}
  table.items{width:100%;border-collapse:collapse;font-size:9px}
  .items tr,.totals tr,.qr,.footer{break-inside:avoid;page-break-inside:avoid}
  .items th,.items td{padding:4px 1px;border-bottom:1px dashed #000}
  .items th{text-align:left;border-bottom:1px solid #000}
  .num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
  .totals{font-size:10px}
  .grand td{font-size:14px;font-weight:700;border-top:2px solid #000;border-bottom:2px solid #000;padding:5px 2px}
  .balance td{font-size:12px;font-weight:700;padding-top:4px}
  .badge{display:inline-block;padding:3px 8px;border:1px solid #000;border-radius:10px;font-weight:700}
  .qr{text-align:center;margin:8px auto 4px}
  .qr img{display:block;width:35mm;height:35mm;margin:0 auto;padding:2mm;background:#fff;border:2mm solid #fff;box-sizing:content-box;image-rendering:pixelated}
  .qr-label{font-size:9px;font-weight:700;margin-top:2px}
  .footer{text-align:center;font-size:10px;margin-top:8px;line-height:1.4}
  .cut-space{height:10mm;width:100%}
  @media print{
    html,body{width:72mm;height:auto;margin:0 auto;padding:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .gstin{display:block!important;visibility:visible!important;color:#000!important;overflow-wrap:anywhere;word-break:break-word}
    .qr,.footer,.cut-space{break-inside:avoid;page-break-inside:avoid}
  }
</style></head><body>
<h1>${escapeHtml(cfg.name)}</h1>
<div class="center muted">${escapeHtml(cfg.address)}</div>
${gstin ? `<div class="center gstin">GSTIN: ${escapeHtml(gstin)}</div>` : ""}
<div class="center muted">Phone: ${escapeHtml(cfg.phone)}</div>
<div class="rule"></div>
<h2>TAX INVOICE</h2>
<table class="meta">
  <tr><td>Bill No: ${escapeHtml(billNo)}</td><td class="num">${escapeHtml(tableLabel)}</td></tr>
  <tr><td>Date: ${escapeHtml(printedDate)}</td><td class="num">Time: ${escapeHtml(time)}</td></tr>
  ${customerRows}
  ${partyDueRows}
  ${customerGstin ? `<tr><td colspan="2">Customer GSTIN: ${escapeHtml(customerGstin)}</td></tr>` : ""}
</table>
<div class="rule"></div>
<table class="items">
  <thead><tr><th>Item</th><th class="num">Price</th><th class="num">Qty</th><th class="num">Total</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
<div class="rule"></div>
<table class="totals">
  <tr><td>Sub-Total</td><td class="num">₹${formatAmount(totals.subTotal)}</td></tr>
  ${totals.discount > 0 ? `<tr><td>Discount</td><td class="num">-₹${formatAmount(totals.discount)}</td></tr>` : ""}
  ${Number(gstPct) > 0 ? `<tr><td>CGST @ ${formatAmount(Number(gstPct) / 2)}%</td><td class="num">₹${formatAmount(totals.cgst)}</td></tr><tr><td>SGST @ ${formatAmount(Number(gstPct) / 2)}%</td><td class="num">₹${formatAmount(totals.sgst)}</td></tr>` : ""}
  ${totals.roundOff !== 0 ? `<tr><td>Round Off</td><td class="num">${totals.roundOff > 0 ? "+" : "-"}${formatAmount(Math.abs(totals.roundOff))}</td></tr>` : ""}
  ${totals.postTaxDiscount > 0 ? `<tr><td>Cash Discount</td><td class="num">-₹${formatAmount(totals.postTaxDiscount)}</td></tr>` : ""}
  ${totals.deliveryFee > 0 ? `<tr><td>Delivery</td><td class="num">₹${formatAmount(totals.deliveryFee)}</td></tr>` : ""}
  ${totals.settleDiscount > 0 ? `<tr><td>Round-off / Discount</td><td class="num">-₹${formatAmount(totals.settleDiscount)}</td></tr>` : ""}
  <tr class="grand"><td>TOTAL</td><td class="num">₹${formatAmount(totals.total)}</td></tr>
  ${totals.advance > 0 ? `<tr><td>Advance Received</td><td class="num">-₹${formatAmount(totals.advance)}</td></tr><tr class="balance"><td>Balance To Pay</td><td class="num">₹${formatAmount(totals.balance)}</td></tr>` : ""}
</table>
<div class="rule"></div>
<div class="center">Payment Mode: ${escapeHtml(paymentLabel)} &nbsp; <span class="badge">${status}</span></div>
${notes ? `<div class="muted" style="margin-top:8px">Notes: ${escapeHtml(notes)}</div>` : ""}
${qrBlock}
<div class="footer">${escapeHtml(cfg.footer)}</div>
<div class="cut-space" aria-hidden="true"></div>
</body></html>`;
}

function waitForImages(doc, timeoutMs = 4000) {
  const images = Array.from(doc?.images || []);
  if (images.length === 0) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    const pending = images.filter((img) => !img.complete);
    if (pending.length === 0) {
      finish();
      return;
    }
    let remaining = pending.length;
    const onDone = () => {
      remaining -= 1;
      if (remaining <= 0) finish();
    };
    pending.forEach((img) => {
      img.addEventListener("load", onDone, { once: true });
      img.addEventListener("error", onDone, { once: true });
    });
  });
}

export function printBill(order, opts = {}) {
  if (!order) throw new Error("Cannot print a bill without an order.");
  let iframe;
  try {
    iframe = document.createElement("iframe");
    iframe.title = "Bill print";
    iframe.style.cssText = "position:fixed;left:-9999px;top:0;width:80mm;height:0;border:0;visibility:hidden;pointer-events:none;";
    document.body.appendChild(iframe);
    const printWindow = iframe.contentWindow;
    const cleanup = () => {
      window.setTimeout(() => {
        if (iframe && iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1000);
    };
    printWindow.addEventListener("afterprint", cleanup, { once: true });
    window.setTimeout(cleanup, 90000);
    printWindow.document.open();
    printWindow.document.write(buildBillHTML(order, opts));
    printWindow.document.close();
    waitForImages(printWindow.document).then(() => {
      window.setTimeout(() => {
        try {
          printWindow.focus();
          printWindow.print();
        } catch (error) {
          console.error("Bill print failed:", error);
          window.alert(`Print error: ${error.message}`);
        }
      }, 150);
    });
  } catch (error) {
    if (iframe && iframe.parentNode) iframe.parentNode.removeChild(iframe);
    console.error("Bill print failed:", error);
    window.alert(`Print error: ${error.message}`);
  }
}
