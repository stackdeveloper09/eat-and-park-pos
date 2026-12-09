import React, { Component, useEffect, useMemo, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { collection, doc, onSnapshot, runTransaction, setDoc } from "firebase/firestore";
import { auth, db } from "../firebase";
import { isOpenDineIn, OPEN_WINDOW_MS } from "../lib/orderRules";

const palette = {
  dark: "#110C09",
  espresso: "#1C1613",
  orange: "#F97316",
  orangeLight: "#FDBA74",
  text: "#F8EDE5",
  muted: "#B7A394",
  border: "#493326",
  red: "#EF4444",
};

const panelStyle = {
  background: palette.espresso,
  border: `1px solid ${palette.border}`,
  borderRadius: 12,
  color: palette.text,
  padding: 14,
};

const inputStyle = {
  boxSizing: "border-box",
  width: "100%",
  padding: "9px 10px",
  border: `1px solid ${palette.border}`,
  borderRadius: 8,
  background: palette.dark,
  color: "#fff",
};

const buttonStyle = {
  border: `1px solid ${palette.orange}`,
  borderRadius: 8,
  padding: "9px 12px",
  background: palette.dark,
  color: palette.orangeLight,
  fontWeight: 800,
  cursor: "pointer",
};

class FeatureErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error(`${this.props.label || "POS upgrade"} failed:`, error);
  }

  render() {
    if (this.state.failed) {
      return <div role="alert" style={{ ...panelStyle, color: "#FCA5A5" }}>{this.props.label || "This feature"} is unavailable. Existing POS functions are unaffected.</div>;
    }
    return this.props.children;
  }
}

function normalizedName(value) {
  const aliases = {
    "पनीर": "paneer", "पनीर रोल": "paneer roll", "चिकन": "chicken", "रोल": "roll",
    "कोल्ड": "cold", "कॉफी": "coffee", "चाय": "tea", "दो": "do", "एक": "ek",
    "तीन": "teen", "चार": "char", "पाँच": "paanch", "पांच": "paanch", "छह": "cheh",
    "सात": "saat", "आठ": "aath", "नौ": "nau", "दस": "das",
  };
  return String(value || "").toLowerCase()
    .replace(/[०-९]/g, (digit) => String("०१२३४५६७८९".indexOf(digit)))
    .replace(/[.,!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((word) => aliases[word] || word)
    .join(" ");
}

function parseSpokenItems(transcript, menu) {
  const quantityWords = {
    ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, char: 4, chaar: 4, four: 4,
    paanch: 5, panch: 5, five: 5, cheh: 6, six: 6, saat: 7, seven: 7, aath: 8,
    eight: 8, nau: 9, nine: 9, das: 10, ten: 10,
  };
  const sections = [];
  let quantity = 1;
  let words = [];
  const flush = () => {
    if (words.length) sections.push({ quantity, name: words.join(" ") });
    quantity = 1;
    words = [];
  };
  normalizedName(transcript).split(" ").filter(Boolean).forEach((word) => {
    const numericQuantity = Number(word);
    if (Number.isFinite(numericQuantity) && numericQuantity > 0) {
      flush();
      quantity = numericQuantity;
    } else if (Object.prototype.hasOwnProperty.call(quantityWords, word)) {
      flush();
      quantity = quantityWords[word];
    } else {
      words.push(word);
    }
  });
  flush();

  return sections.flatMap((section) => {
    const queryWords = section.name.split(" ").filter(Boolean);
    const match = (menu || [])
      .filter((item) => item.available !== false)
      .map((item) => {
        const name = normalizedName(item.name);
        const exact = name === section.name || name.replace(/\s/g, "") === section.name.replace(/\s/g, "");
        const allWordsMatch = queryWords.length > 0 && queryWords.every((word) => name.split(" ").some((candidate) => candidate.startsWith(word) || word.startsWith(candidate)));
        return { item, score: exact ? 100 : allWordsMatch ? queryWords.length * 10 : 0 };
      })
      .sort((a, b) => b.score - a.score)[0];
    return match && match.score >= 10 ? [{ item: match.item, quantity: section.quantity }] : [];
  });
}

function elapsedLabel(createdAt, now) {
  let timestamp = 0;
  try {
    timestamp = createdAt && typeof createdAt.toMillis === "function" ? createdAt.toMillis() : Number(createdAt || 0);
  } catch (error) {
    console.warn("Could not read table order time:", error);
  }
  const elapsed = Math.max(0, Math.floor((now - timestamp) / 1000));
  const hours = Math.floor(elapsed / 3600);
  const minutes = Math.floor((elapsed % 3600) / 60);
  const seconds = elapsed % 60;
  return hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

function isFreshOpenDineIn(order, now = Date.now()) {
  const createdAt = order.createdAt && typeof order.createdAt.toMillis === "function"
    ? order.createdAt.toMillis()
    : Number(order.createdAt);
  return Number.isFinite(createdAt)
    && now - createdAt < OPEN_WINDOW_MS
    && isOpenDineIn({ ...order, createdAt });
}

function orderItems(order) {
  return (Array.isArray(order.items) ? order.items : []).map((item, index) => ({
    id: `${order.id}-${item.id || item.itemId || index}`,
    name: item.name || item.itemName || item.item || item.title || "Item",
    quantity: Number(item.qty ?? item.quantity ?? item.count ?? 1) || 0,
    price: Number(item.price ?? item.unitPrice) || 0,
  }));
}

function orderTotal(order) {
  const savedTotal = Number(order.finalTotal ?? order.total ?? order.amount);
  if (Number.isFinite(savedTotal)) return savedTotal;
  return orderItems(order).reduce((sum, item) => sum + item.price * item.quantity, 0);
}

function FeatureCard({ children, label }) {
  return <FeatureErrorBoundary label={label}><div style={panelStyle}>{children}</div></FeatureErrorBoundary>;
}

function UpiSetting({ upiId, canConfigure, onSave }) {
  const [value, setValue] = useState(upiId || "");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => { setValue(upiId || ""); }, [upiId]);

  const save = async () => {
    if (!canConfigure) return;
    if (!value.trim()) { setMessage("Enter a UPI ID before saving."); return; }
    setSaving(true);
    setMessage("");
    try {
      await onSave(value.trim());
      setMessage("UPI ID saved.");
    } catch (error) {
      console.error("UPI setting save failed:", error);
      setMessage(`Could not save UPI ID: ${error.message || "permission or network error"}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FeatureCard label="UPI settings">
      <div style={{ fontWeight: 900, color: palette.orangeLight }}>UPI billing account</div>
      {canConfigure ? (
        <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <input aria-label="UPI ID" value={value} onChange={(event) => setValue(event.target.value)} placeholder="merchant@bank" style={{ ...inputStyle, flex: 1, minWidth: 180 }} />
          <button type="button" disabled={saving} onClick={save} style={{ ...buttonStyle, background: palette.orange, color: palette.dark }}>{saving ? "Saving…" : "Save UPI ID"}</button>
        </div>
      ) : <div style={{ marginTop: 6, fontSize: 12, color: palette.muted }}>Configured UPI ID: {upiId || "Not set. Ask an admin to configure it."}</div>}
      {message && <div role="status" style={{ marginTop: 6, fontSize: 11, color: message.includes("Could not") || message.startsWith("Enter") ? "#FCA5A5" : "#86EFAC" }}>{message}</div>}
    </FeatureCard>
  );
}

function BillingPanel({
  menu, cart, setCart, total, billNo, upiId, upiUrl, canConfigure, saveUpiId,
  onAdd, upsellItems, dismissUpsell, speech, onVoice, language, setLanguage,
  setTab, voiceMessage, orderType, selectedTable,
}) {
  const [search, setSearch] = useState("");
  const filteredMenu = useMemo(() => (menu || []).filter((item) =>
    item.available !== false && (!search.trim() || String(item.name || "").toLowerCase().includes(search.trim().toLowerCase()))
  ), [menu, search]);

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <FeatureErrorBoundary label="Admin UPI setting">
        <UpiSetting upiId={upiId} canConfigure={canConfigure} onSave={saveUpiId} />
      </FeatureErrorBoundary>
      <div style={{ ...panelStyle, display: "grid", gap: 9 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <strong style={{ color: palette.orangeLight, fontSize: 17 }}>
            Add items · Billing preview{orderType === "dine_in" && selectedTable ? ` · Dine-In Table ${selectedTable}` : ""}
          </strong>
          <span style={{ fontSize: 11, color: palette.muted }}>Bill-{billNo} · Preview only; existing KOT and billing flows remain unchanged.</span>
        </div>
        <input aria-label="Search menu" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search menu…" style={inputStyle} />
        <div style={{ display: "flex", gap: 7, alignItems: "center", flexWrap: "wrap" }}>
          <select aria-label="Voice language" value={language} onChange={(event) => setLanguage(event.target.value)} style={{ ...inputStyle, width: 120 }}>
            <option value="en-IN">English</option>
            <option value="hi-IN">हिन्दी</option>
          </select>
          <button type="button" onClick={onVoice} style={{ ...buttonStyle, background: speech.listening ? "#7F1D1D" : palette.dark, color: speech.listening ? "#FCA5A5" : palette.orangeLight }}>
            {speech.listening ? "⏹ Stop mic" : "🎙️ Add by voice"}
          </button>
          {speech.message && <span role="status" style={{ flex: "1 1 200px", fontSize: 11, color: speech.error ? "#FCA5A5" : "#86EFAC" }}>{speech.message}</span>}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(145px, 1fr))", gap: 7, maxHeight: 230, overflowY: "auto" }}>
          {filteredMenu.map((item) => {
            const quantity = cart.find((entry) => entry.id === item.id)?.quantity || 0;
            return (
              <button key={item.id} type="button" onClick={() => onAdd(item)} style={{ textAlign: "left", border: `1px solid ${quantity ? palette.orange : palette.border}`, borderRadius: 9, background: palette.dark, color: palette.text, padding: 9, cursor: "pointer" }}>
                <span style={{ display: "block", fontSize: 12, fontWeight: 800 }}>{item.name}</span>
                <span style={{ color: palette.orangeLight, fontSize: 11 }}>₹{Number(item.price) || 0}{quantity ? ` · ${quantity} in cart` : ""}</span>
              </button>
            );
          })}
          {filteredMenu.length === 0 && <div style={{ color: palette.muted, fontSize: 12 }}>No available menu items found.</div>}
        </div>
        {upsellItems.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", background: "#2A1C15", border: `1px solid ${palette.orange}`, borderRadius: 9, padding: 8 }}>
            <strong style={{ color: palette.orangeLight, fontSize: 11 }}>Pairs well with it</strong>
            {upsellItems.map((item) => <button key={item.id} type="button" onClick={() => onAdd(item)} style={{ ...buttonStyle, padding: "5px 8px", fontSize: 10 }}>+ {item.name} · ₹{item.price}</button>)}
            <button type="button" aria-label="Dismiss suggestions" onClick={dismissUpsell} style={{ marginLeft: "auto", border: 0, background: "transparent", color: palette.orangeLight, fontSize: 18, cursor: "pointer" }}>×</button>
          </div>
        )}
        <div style={{ display: "grid", gap: 6 }}>
          {cart.map((item) => (
            <div key={item.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, borderBottom: `1px solid ${palette.border}`, padding: "6px 0" }}>
              <span style={{ flex: 1, fontSize: 12 }}>{item.name} · ₹{item.price}</span>
              <button type="button" onClick={() => setCart((previous) => previous.flatMap((entry) => entry.id !== item.id ? [entry] : entry.quantity > 1 ? [{ ...entry, quantity: entry.quantity - 1 }] : []))} style={buttonStyle}>−</button>
              <b>{item.quantity}</b>
              <button type="button" onClick={() => setCart((previous) => previous.map((entry) => entry.id === item.id ? { ...entry, quantity: entry.quantity + 1 } : entry))} style={buttonStyle}>+</button>
              <b style={{ minWidth: 70, textAlign: "right" }}>₹{(item.price * item.quantity).toFixed(2)}</b>
            </div>
          ))}
          {cart.length === 0 && <div style={{ color: palette.muted, fontSize: 12 }}>Add a menu item to preview its bill.</div>}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: `1px solid ${palette.border}`, paddingTop: 9 }}>
          <strong>Total</strong><strong style={{ color: palette.orangeLight, fontSize: 20 }}>₹{total.toFixed(2)}</strong>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" onClick={() => setTab("bill")} disabled={!cart.length} style={{ ...buttonStyle, background: palette.orange, color: palette.dark, opacity: cart.length ? 1 : 0.5 }}>🧾 Checkout / QR preview</button>
          <button type="button" onClick={() => setTab("tables")} style={buttonStyle}>🪑 Tables</button>
        </div>
      </div>
    </div>
  );
}

function BillPreviewPanel({ total, billNo, upiId, upiUrl, cart, activeOrders = [], selectedTable, onSplit, onAddMore }) {
  const activeItems = activeOrders.flatMap((order) => orderItems(order).map((item) => ({ ...item, orderId: order.id })));
  return (
    <FeatureCard label="Bill preview">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <strong style={{ color: palette.orangeLight, fontSize: 17 }}>
          {selectedTable ? `Table ${selectedTable} · ` : ""}Bill preview · #{billNo}
        </strong>
        <strong style={{ fontSize: 18 }}>₹{total.toFixed(2)}</strong>
      </div>
      {activeOrders.length > 0 && (
        <div style={{ color: palette.muted, fontSize: 11, marginTop: 5 }}>
          Existing active order preview{activeOrders.length > 1 ? ` · ${activeOrders.length} orders` : ""}
        </div>
      )}
      <div style={{ display: "flex", gap: 14, alignItems: "center", marginTop: 12, flexWrap: "wrap" }}>
        {upiUrl ? <QRCodeSVG value={upiUrl} size={132} level="M" bgColor="#fff" fgColor={palette.dark} /> : <div style={{ width: 132, height: 132, display: "grid", placeItems: "center", textAlign: "center", background: "#fff", color: "#666", borderRadius: 8, fontSize: 11 }}>Admin must set the UPI ID first.</div>}
        <div style={{ display: "grid", gap: 5, fontSize: 12 }}>
          <strong style={{ color: palette.orangeLight }}>Scan to pay exactly ₹{total.toFixed(2)}</strong>
          <span style={{ color: palette.muted }}>UPI: {upiId || "Not configured"}</span>
          <span style={{ color: palette.muted }}>Bill-{billNo}</span>
        </div>
      </div>
      <div style={{ display: "grid", gap: 4, marginTop: 12 }}>
        {activeItems.map((item) => <div key={item.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12 }}><span>{item.quantity} × {item.name}{activeOrders.length > 1 ? ` · ${item.orderId}` : ""}</span><span>₹{(item.price * item.quantity).toFixed(2)}</span></div>)}
        {cart.map((item) => <div key={item.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12 }}><span>{item.quantity} × {item.name}{activeOrders.length ? " · added preview" : ""}</span><span>₹{(item.price * item.quantity).toFixed(2)}</span></div>)}
        {!activeItems.length && !cart.length && <div style={{ color: palette.muted, fontSize: 12 }}>No items in this bill preview.</div>}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
        {selectedTable && <button type="button" onClick={onAddMore} style={{ ...buttonStyle, background: palette.orange, color: palette.dark }}>＋ Add more items · Table {selectedTable}</button>}
        {!activeOrders.length && <button type="button" disabled={!cart.length} onClick={onSplit} style={{ ...buttonStyle, opacity: cart.length ? 1 : 0.5 }}>⇄ Split bill</button>}
      </div>
      {activeOrders.length > 0 && <div style={{ color: palette.muted, fontSize: 10, marginTop: 8 }}>Saved orders are read-only here; additional items are a local preview.</div>}
    </FeatureCard>
  );
}

function SplitBillModal({ cart, total, billNo, onClose }) {
  const [mode, setMode] = useState("equal");
  const [count, setCount] = useState(2);
  const [assignments, setAssignments] = useState({});
  const itemShares = Array.from({ length: count }, (_, person) =>
    cart.reduce((sum, item) => sum + item.price * (assignments[item.id]?.[person] || 0), 0)
  );
  const complete = cart.every((item) =>
    Math.abs((assignments[item.id] || []).reduce((sum, quantity) => sum + quantity, 0) - item.quantity) < 0.001
  );
  const amounts = mode === "equal"
    ? (() => {
      const cents = Math.round(total * 100);
      const base = Math.floor(cents / count);
      return Array.from({ length: count }, (_, index) => (base + (index < cents % count ? 1 : 0)) / 100);
    })()
    : (() => {
      const base = itemShares.reduce((sum, value) => sum + value, 0);
      const cents = Math.round(total * 100);
      const parts = itemShares.map((value) => base ? Math.round(cents * value / base) : 0);
      const last = itemShares.map((value) => value > 0).lastIndexOf(true);
      if (last >= 0) parts[last] += cents - parts.reduce((sum, value) => sum + value, 0);
      return parts.map((value) => value / 100);
    })();

  const updateAssignment = (item, person, raw) => {
    const values = Array.from({ length: count }, (_, index) => Number(assignments[item.id]?.[index]) || 0);
    const otherQty = values.reduce((sum, quantity, index) => sum + (index === person ? 0 : quantity), 0);
    values[person] = Math.min(Math.max(0, item.quantity - otherQty), Math.max(0, Number(raw) || 0));
    setAssignments((previous) => ({ ...previous, [item.id]: values }));
  };

  const printShare = (person) => {
    let win;
    try { win = window.open("", "_blank", "width=360,height=560"); }
    catch (error) { alert(`Could not open split receipt: ${error.message || "browser error"}`); return; }
    if (!win) { alert("Allow pop-ups to print split receipts."); return; }
    const lines = mode === "item"
      ? cart.filter((item) => (assignments[item.id]?.[person] || 0) > 0).map((item) =>
        `<div>${item.quantity > 0 ? (assignments[item.id]?.[person] || 0) : 0} × ${String(item.name).replace(/[&<>"]/g, "")} · ₹${(item.price * (assignments[item.id]?.[person] || 0)).toFixed(2)}</div>`
      ).join("")
      : `<div>Shared bill · split ${person + 1} of ${count}</div>`;
    try {
      win.document.write(`<html><head><title>Bill ${billNo} split ${person + 1}</title></head><body style="font:14px Arial;padding:16px"><h2>Eat &amp; Park</h2><p>Bill-${billNo} · Split ${person + 1}/${count}</p>${lines}<h3>Total: ₹${amounts[person].toFixed(2)}</h3><script>window.print();setTimeout(()=>window.close(),500)</script></body></html>`);
      win.document.close();
    } catch (error) {
      console.error("Split receipt render failed:", error);
      alert(`Could not render split receipt: ${error.message || "browser error"}`);
    }
  };

  return (
    <FeatureErrorBoundary label="Split bill">
      <div role="dialog" aria-modal="true" aria-label="Split bill" onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 1400, background: "rgba(0,0,0,0.78)", display: "grid", placeItems: "center", padding: 12 }}>
        <div onClick={(event) => event.stopPropagation()} style={{ ...panelStyle, width: "min(560px, 100%)", maxHeight: "88vh", overflowY: "auto", boxSizing: "border-box" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><strong style={{ color: palette.orangeLight }}>Split bill · ₹{total.toFixed(2)}</strong><button type="button" onClick={onClose} style={buttonStyle}>×</button></div>
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <select value={mode} onChange={(event) => { setMode(event.target.value); setAssignments({}); }} style={inputStyle}><option value="equal">Equal split</option><option value="item">Item-wise split</option></select>
            <select value={count} onChange={(event) => { setCount(Number(event.target.value)); setAssignments({}); }} style={{ ...inputStyle, width: 130 }}>
              {Array.from({ length: 5 }, (_, index) => index + 2).map((value) => <option key={value} value={value}>{value} people</option>)}
            </select>
          </div>
          {mode === "item" && cart.map((item) => (
            <div key={item.id} style={{ padding: "9px 0", borderBottom: `1px solid ${palette.border}` }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}><strong>{item.name} · {item.quantity}</strong><span style={{ color: palette.muted }}>Assigned {(assignments[item.id] || []).reduce((sum, value) => sum + value, 0)} / {item.quantity}</span></div>
              <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(count, 4)}, minmax(0,1fr))`, gap: 6, marginTop: 5 }}>
                {Array.from({ length: count }, (_, person) => <label key={person} style={{ fontSize: 10 }}>Bill {person + 1}<input type="number" min="0" max={item.quantity} step="0.01" value={assignments[item.id]?.[person] || ""} onChange={(event) => updateAssignment(item, person, event.target.value)} style={{ ...inputStyle, marginTop: 3, padding: 6 }} /></label>)}
              </div>
            </div>
          ))}
          {mode === "item" && !complete && <div style={{ color: palette.orangeLight, fontSize: 11, marginTop: 8 }}>Assign every quantity before printing.</div>}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 7, marginTop: 12 }}>
            {amounts.map((amount, person) => <button key={person} type="button" disabled={mode === "item" && !complete} onClick={() => printShare(person)} style={{ ...buttonStyle, opacity: mode === "item" && !complete ? 0.5 : 1 }}>Print bill {person + 1} · ₹{amount.toFixed(2)}</button>)}
          </div>
          <div style={{ color: palette.muted, fontSize: 10, marginTop: 8 }}>Split receipts are previews and do not alter any saved order or payment status.</div>
        </div>
      </div>
    </FeatureErrorBoundary>
  );
}

function TableOperations({ orders, onMove, onSelectTable, selectedTable }) {
  const [now, setNow] = useState(Date.now());
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveMode, setMoveMode] = useState("shift");
  const [fromTable, setFromTable] = useState("");
  const [toTable, setToTable] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [pressedTable, setPressedTable] = useState(null);
  useEffect(() => {
    let timer;
    try { timer = window.setInterval(() => setNow(Date.now()), 1000); }
    catch (error) { console.error("Table timer unavailable:", error); }
    return () => { try { if (timer) window.clearInterval(timer); } catch (error) { console.warn("Table timer cleanup failed:", error); } };
  }, []);

  const activeOrders = (orders || []).filter((order) => isFreshOpenDineIn(order, now));
  const byTable = new Map();
  activeOrders.forEach((order) => {
    const table = Number(order.table);
    if (table >= 1 && table <= 20) byTable.set(table, [...(byTable.get(table) || []), order]);
  });
  const occupied = [...byTable.keys()].sort((a, b) => a - b);
  const targets = Array.from({ length: 20 }, (_, index) => index + 1).filter((table) =>
    table !== Number(fromTable) && (moveMode === "merge" ? byTable.has(table) : !byTable.has(table))
  );

  const confirmMove = async () => {
    setBusy(true);
    setMessage("");
    try {
      await onMove(Number(fromTable), Number(toTable), moveMode);
      setMoveOpen(false);
      setMessage(moveMode === "shift" ? "Table shifted." : "Tables merged.");
    } catch (error) {
      console.error("Table shift/merge failed:", error);
      setMessage(`Table change failed: ${error.message || "permission or network error"}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FeatureErrorBoundary label="Table timer and operations">
      <div style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <strong style={{ color: palette.orangeLight }}>Live tables</strong>
          <button type="button" onClick={() => {
            const source = occupied[0];
            const target = Array.from({ length: 20 }, (_, index) => index + 1).find((table) => !byTable.has(table) && table !== source);
            setFromTable(source ? String(source) : "");
            setToTable(target ? String(target) : "");
            setMoveMode("shift");
            setMoveOpen(true);
          }} style={buttonStyle}>⇄ Shift / Merge</button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(105px,1fr))", gap: 7 }}>
          {Array.from({ length: 20 }, (_, index) => index + 1).map((table) => {
            const tableOrders = byTable.get(table) || [];
            const oldest = tableOrders.reduce((time, order) => {
              const createdAt = order.createdAt && typeof order.createdAt.toMillis === "function"
                ? order.createdAt.toMillis()
                : Number(order.createdAt) || now;
              return Math.min(time, createdAt);
            }, now);
            const overdue = tableOrders.length > 0 && now - oldest > 15 * 60 * 1000;
            return (
              <button
                key={table}
                type="button"
                aria-pressed={selectedTable === table}
                aria-label={`Table ${table}, ${tableOrders.length ? `${tableOrders.length} active order${tableOrders.length === 1 ? "" : "s"}${overdue ? ", pending" : ""}` : "available"}`}
                onClick={() => {
                  if (moveOpen) return;
                  onSelectTable(table, tableOrders);
                }}
                onPointerDown={() => setPressedTable(table)}
                onPointerUp={() => setPressedTable(null)}
                onPointerLeave={() => setPressedTable(null)}
                style={{
                  border: `1px solid ${selectedTable === table ? palette.orange : overdue ? palette.red : palette.border}`,
                  background: overdue ? "#361714" : selectedTable === table ? palette.espresso : palette.dark,
                  color: palette.text,
                  padding: 9,
                  borderRadius: 9,
                  textAlign: "left",
                  font: "inherit",
                  cursor: "pointer",
                  boxShadow: selectedTable === table ? `0 0 0 2px ${palette.orange}55` : "none",
                  transform: pressedTable === table ? "scale(0.97)" : "scale(1)",
                  transition: "transform 100ms ease, border-color 100ms ease, box-shadow 100ms ease",
                }}
              >
                <div style={{ fontWeight: 900 }}>Table {table}</div>
                {tableOrders.length ? <div style={{ color: overdue ? "#FCA5A5" : palette.orangeLight, fontSize: 11, marginTop: 5 }}>⏱ {elapsedLabel(oldest, now)}{overdue ? " · PENDING" : ""}</div> : <div style={{ color: palette.muted, fontSize: 10, marginTop: 5 }}>Available</div>}
                {tableOrders.length > 1 && <div style={{ color: palette.muted, fontSize: 10 }}>{tableOrders.length} active orders</div>}
              </button>
            );
          })}
        </div>
        {message && <div role="status" style={{ color: message.includes("failed") ? "#FCA5A5" : "#86EFAC", fontSize: 11 }}>{message}</div>}
      </div>
      {moveOpen && (
        <div role="dialog" aria-modal="true" aria-label="Shift or merge tables" onClick={() => setMoveOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 1500, background: "rgba(0,0,0,0.78)", display: "grid", placeItems: "center", padding: 12 }}>
          <div onClick={(event) => event.stopPropagation()} style={{ ...panelStyle, width: "min(420px, 100%)", boxSizing: "border-box" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><strong style={{ color: palette.orangeLight }}>Shift / merge tables</strong><button type="button" onClick={() => setMoveOpen(false)} style={buttonStyle}>×</button></div>
            <label style={{ display: "block", marginTop: 10, fontSize: 11 }}>Action<select value={moveMode} onChange={(event) => { setMoveMode(event.target.value); setToTable(""); }} style={{ ...inputStyle, marginTop: 4 }}><option value="shift">Shift to empty table</option><option value="merge">Merge into occupied table</option></select></label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
              <label style={{ fontSize: 11 }}>From<select value={fromTable} onChange={(event) => { setFromTable(event.target.value); setToTable(""); }} style={{ ...inputStyle, marginTop: 4 }}><option value="">Choose</option>{occupied.map((table) => <option key={table} value={table}>Table {table}</option>)}</select></label>
              <label style={{ fontSize: 11 }}>To<select value={toTable} onChange={(event) => setToTable(event.target.value)} style={{ ...inputStyle, marginTop: 4 }}><option value="">Choose</option>{targets.map((table) => <option key={table} value={table}>Table {table}</option>)}</select></label>
            </div>
            <button type="button" disabled={busy || !fromTable || !toTable} onClick={confirmMove} style={{ ...buttonStyle, width: "100%", marginTop: 12, background: palette.orange, color: palette.dark, opacity: busy || !fromTable || !toTable ? 0.5 : 1 }}>{busy ? "Updating…" : moveMode === "shift" ? "Shift table" : "Merge tables"}</button>
          </div>
        </div>
      )}
    </FeatureErrorBoundary>
  );
}

function StaffBillingUpgradesInner({ canConfigure = false }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("menu");
  const [menu, setMenu] = useState([]);
  const [orders, setOrders] = useState([]);
  const [upiId, setUpiId] = useState("");
  const [cart, setCart] = useState([]);
  const [selectedTable, setSelectedTable] = useState(null);
  const [selectedTableOrders, setSelectedTableOrders] = useState([]);
  const [orderType, setOrderType] = useState("");
  const [upsellSource, setUpsellSource] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [language, setLanguage] = useState("en-IN");
  const [speech, setSpeech] = useState({ listening: false, message: "", error: false });
  const [splitOpen, setSplitOpen] = useState(false);
  const recognitionRef = useRef(null);
  const billNo = useMemo(() => `S${Date.now().toString(36).slice(-7).toUpperCase()}`, []);
  const cartTotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const activeOrdersTotal = selectedTableOrders.reduce((sum, order) => sum + orderTotal(order), 0);
  const total = cartTotal + activeOrdersTotal;
  const upiUrl = upiId
    ? `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent("Eat & Park")}&am=${String(Number(total.toFixed(2)))}&cu=INR&tn=${encodeURIComponent(`Bill-${billNo}`)}`
    : "";

  useEffect(() => {
    const unsubscribers = [];
    try {
      unsubscribers.push(onSnapshot(doc(db, "settings", "menu"), (snapshot) => {
        try {
          const data = snapshot.exists() ? snapshot.data() : {};
          setMenu(Array.isArray(data.items) ? data.items : []);
          setLoadError("");
        } catch (error) {
          console.error("Menu data unavailable:", error);
          setLoadError(`Menu unavailable: ${error.message || "invalid data"}`);
        }
      }, (error) => {
        console.error("Menu listener failed:", error);
        setLoadError(`Menu unavailable: ${error.message || "permission or network error"}`);
      }));
      unsubscribers.push(onSnapshot(collection(db, "orders"), (snapshot) => {
        try { setOrders(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))); }
        catch (error) { console.error("Table data unavailable:", error); setLoadError(`Table data unavailable: ${error.message || "invalid data"}`); }
      }, (error) => {
        console.error("Order listener failed:", error);
        setLoadError(`Table data unavailable: ${error.message || "permission or network error"}`);
      }));
      unsubscribers.push(onSnapshot(doc(db, "settings", "appSettings"), (snapshot) => {
        try { setUpiId(snapshot.exists() ? String(snapshot.data().upiId || "") : ""); }
        catch (error) { console.error("UPI setting read failed:", error); setLoadError(`UPI setting unavailable: ${error.message || "invalid data"}`); }
      }, (error) => {
        console.error("UPI setting listener failed:", error);
        setLoadError(`UPI setting unavailable: ${error.message || "permission or network error"}`);
      }));
    } catch (error) {
      console.error("POS upgrade listeners failed:", error);
      setLoadError(`POS upgrade data unavailable: ${error.message || "browser or Firestore error"}`);
    }
    return () => unsubscribers.forEach((unsubscribe) => {
      try { unsubscribe(); } catch (error) { console.warn("POS upgrade listener cleanup failed:", error); }
    });
  }, []);

  useEffect(() => () => {
    try { recognitionRef.current?.stop(); } catch (error) { console.warn("Speech recognition cleanup failed:", error); }
  }, []);

  const saveUpiId = async (value) => {
    try {
      await setDoc(doc(db, "settings", "appSettings"), { upiId: value }, { merge: true });
    } catch (error) {
      console.error("UPI setting write failed:", error);
      throw error;
    }
  };

  const addItem = (item, quantity = 1) => {
    const price = Number(item.price) || 0;
    setCart((previous) => {
      const existing = previous.find((entry) => entry.id === item.id);
      return existing
        ? previous.map((entry) => entry.id === item.id ? { ...entry, quantity: entry.quantity + quantity } : entry)
        : [...previous, { id: item.id, name: item.name, price, quantity }];
    });
    const category = `${item.category || ""} ${item.name || ""}`;
    setUpsellSource(/drink|shake|dessert|fries|snack|side|tea|coffee|soup/i.test(category)
      ? null
      : /thali|paneer|chicken|mutton|fish|biryani|roll|tandoor|curry|pizza|burger/i.test(category) ? item.id : null);
  };

  const upsellItems = useMemo(() => {
    const excluded = new Set(cart.map((item) => item.id));
    return menu.filter((item) => item.available !== false && !excluded.has(item.id)
      && /drink|shake|dessert|fries|snack|side|tea|coffee|soup/i.test(`${item.category || ""} ${item.name || ""}`))
      .slice(0, 3);
  }, [menu, cart, upsellSource]);

  const startVoice = () => {
    try {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRecognition) {
        setSpeech({ listening: false, message: "Web Speech is not supported in this browser.", error: true });
        return;
      }
      if (speech.listening && recognitionRef.current) {
        recognitionRef.current.stop();
        return;
      }
      const recognition = new SpeechRecognition();
      recognition.lang = language;
      recognition.interimResults = false;
      recognition.continuous = false;
      recognition.onresult = (event) => {
        try {
          const transcript = Array.from(event.results).map((result) => result[0].transcript).join(" ");
          const matches = parseSpokenItems(transcript, menu);
          if (!matches.length) {
            setSpeech({ listening: false, message: `No menu match for “${transcript}”.`, error: true });
            return;
          }
          setCart((previous) => {
            let next = [...previous];
            matches.forEach(({ item, quantity }) => {
              const found = next.find((entry) => entry.id === item.id);
              next = found
                ? next.map((entry) => entry.id === item.id ? { ...entry, quantity: entry.quantity + quantity } : entry)
                : [...next, { id: item.id, name: item.name, price: Number(item.price) || 0, quantity }];
            });
            return next;
          });
          setUpsellSource(null);
          setSpeech({ listening: false, message: `Added ${matches.map(({ item, quantity }) => `${quantity}× ${item.name}`).join(", ")}`, error: false });
        } catch (error) {
          console.error("Voice order parsing failed:", error);
          setSpeech({ listening: false, message: `Could not parse voice order: ${error.message || "unknown error"}`, error: true });
        }
      };
      recognition.onerror = (event) => {
        setSpeech({ listening: false, message: `Microphone error: ${event.error || "permission unavailable"}`, error: true });
      };
      recognition.onend = () => setSpeech((previous) => ({ ...previous, listening: false }));
      recognitionRef.current = recognition;
      setSpeech({ listening: true, message: "", error: false });
      recognition.start();
    } catch (error) {
      console.error("Could not start speech recognition:", error);
      setSpeech({ listening: false, message: `Microphone unavailable: ${error.message || "browser error"}`, error: true });
    }
  };

  const moveTables = async (sourceTable, targetTable, mode) => {
    if (!sourceTable || !targetTable || sourceTable === targetTable) throw new Error("Choose two different tables.");
    const active = orders.filter((order) => isFreshOpenDineIn(order));
    const sourceOrders = active.filter((order) => Number(order.table) === sourceTable);
    if (!sourceOrders.length) throw new Error("The source table has no active unpaid orders.");
    const targetOccupied = active.some((order) => Number(order.table) === targetTable);
    if (mode === "shift" && targetOccupied) throw new Error("Choose an empty destination for a shift.");
    if (mode === "merge" && !targetOccupied) throw new Error("Choose an occupied destination for a merge.");
    await runTransaction(db, async (transaction) => {
      const refs = active.map((order) => doc(db, "orders", order.id));
      const snapshots = await Promise.all(refs.map((ref) => transaction.get(ref)));
      const live = snapshots.filter((snapshot) => snapshot.exists()).map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }))
        .filter((order) => order.orderType === "dine_in" && order.status !== "cancelled" && order.status !== "served" && !order.paid);
      const moving = live.filter((order) => Number(order.table) === sourceTable);
      const occupiedNow = live.some((order) => Number(order.table) === targetTable);
      if (!moving.length || (mode === "shift" && occupiedNow) || (mode === "merge" && !occupiedNow)) {
        throw new Error("Table status changed. Refresh and retry.");
      }
      moving.forEach((order) => transaction.update(doc(db, "orders", order.id), { table: targetTable }));
    });
  };

  const selectTable = (table, tableOrders) => {
    setOrderType("dine_in");
    setSelectedTable(table);
    setSelectedTableOrders(tableOrders);
    if (tableOrders.length) setTab("bill");
    else setTab("menu");
  };

  const onSaveUpi = async (value) => saveUpiId(value);
  const formatBillNo = billNo;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} style={{ ...buttonStyle, background: palette.dark, color: palette.orangeLight }}>POS Billing Tools</button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label="POS billing upgrades" onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 1250, background: "rgba(0,0,0,0.78)", display: "grid", placeItems: "center", padding: 12 }}>
          <div onClick={(event) => event.stopPropagation()} style={{ width: "min(920px, 100%)", maxHeight: "92vh", overflowY: "auto", background: palette.dark, border: `1px solid ${palette.border}`, borderRadius: 16, padding: 14, boxSizing: "border-box" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <strong style={{ color: palette.orangeLight, fontSize: 19 }}>Eat &amp; Park · Billing upgrades</strong>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close billing tools" style={buttonStyle}>×</button>
            </div>
            <div style={{ display: "flex", gap: 7, margin: "10px 0", flexWrap: "wrap" }}>
              <button type="button" onClick={() => setTab("menu")} style={{ ...buttonStyle, background: tab === "menu" ? palette.orange : palette.espresso, color: tab === "menu" ? palette.dark : palette.orangeLight }}>Menu &amp; cart</button>
              <button type="button" onClick={() => setTab("bill")} style={{ ...buttonStyle, background: tab === "bill" ? palette.orange : palette.espresso, color: tab === "bill" ? palette.dark : palette.orangeLight }}>Bill preview</button>
              <button type="button" onClick={() => setTab("tables")} style={{ ...buttonStyle, background: tab === "tables" ? palette.orange : palette.espresso, color: tab === "tables" ? palette.dark : palette.orangeLight }}>Tables</button>
            </div>
            {loadError && <div role="alert" style={{ ...panelStyle, color: "#FCA5A5", marginBottom: 8 }}>{loadError}</div>}
            {tab === "tables" ? (
              <FeatureErrorBoundary label="Live tables">
                <TableOperations orders={orders} onMove={moveTables} onSelectTable={selectTable} selectedTable={selectedTable} />
              </FeatureErrorBoundary>
            ) : tab === "bill" ? (
              <FeatureErrorBoundary label="Bill preview">
                <BillPreviewPanel
                  total={total}
                  billNo={formatBillNo}
                  upiId={upiId}
                  upiUrl={upiUrl}
                  cart={cart}
                  activeOrders={selectedTableOrders}
                  selectedTable={selectedTable}
                  onSplit={() => setSplitOpen(true)}
                  onAddMore={() => setTab("menu")}
                />
              </FeatureErrorBoundary>
            ) : (
              <FeatureErrorBoundary label="Menu, upsell, and voice billing">
                <BillingPanel
                  menu={menu} cart={cart} setCart={setCart} total={total} billNo={formatBillNo}
                  upiId={upiId} upiUrl={upiUrl} canConfigure={canConfigure} saveUpiId={onSaveUpi}
                  onAdd={addItem} upsellItems={upsellSource ? upsellItems : []}
                  dismissUpsell={() => setUpsellSource(null)}
                  speech={speech} onVoice={startVoice} language={language} setLanguage={setLanguage}
                  setTab={setTab} voiceMessage={speech.message}
                  orderType={orderType} selectedTable={selectedTable}
                />
              </FeatureErrorBoundary>
            )}
          </div>
        </div>
      )}
      {splitOpen && <SplitBillModal cart={cart} total={total} billNo={formatBillNo} onClose={() => setSplitOpen(false)} />}
    </>
  );
}

export default function StaffBillingUpgrades(props) {
  return (
    <FeatureErrorBoundary label="POS billing upgrades">
      <StaffBillingUpgradesInner {...props} />
    </FeatureErrorBoundary>
  );
}
