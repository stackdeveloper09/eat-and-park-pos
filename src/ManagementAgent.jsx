import React, { useMemo, useState } from "react";
import { auth } from "./firebase";
import {
  getAccountingCycle,
  getIndiaDateKey,
  saveCycleOperatingExpense,
  saveProfitLossSettingField,
} from "./lib/profitLossData";

const QUICK_PROMPTS = ["Aaj ka business status batao", "P&L kholo", "Inventory mein kya check karna chahiye?"];
const ALLOWED_TABS = new Set([
  "tables", "parcel", "bookings", "orders", "kot", "history",
  "dashboard", "expenses", "reports", "audit", "profit-loss", "menu",
  "inventory", "vendors", "import", "stock", "attendance", "customers", "parties",
]);
const EXPENSE_CATEGORIES = new Set([
  "Gas / Coyla",
  "Bijli / Pani",
  "Local Sabzi / Bazar (Cash)",
  "Packing",
  "Repair",
  "Marketing",
  "Anya",
]);

const todayInIndia = () => getIndiaDateKey(Date.now());
const formatRupees = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;

function assistantContext({ activeTab, todaySales, orders, bookings, lowStockItems }) {
  const todayKey = todayInIndia();
  const todayOrders = orders.filter((order) => getIndiaDateKey(Number(order.createdAt) || 0) === todayKey
    && !["cancelled", "deleted", "voided"].includes(String(order.status || "").toLowerCase())
    && order.deleted !== true && order.isDeleted !== true && !order.deletedAt);
  return {
    currentView: activeTab,
    todayGrossSales: Math.round(Number(todaySales) || 0),
    todayOrderCount: todayOrders.length,
    activeOrderCount: orders.filter((order) => !["cancelled", "deleted", "voided"].includes(String(order.status || "").toLowerCase())
      && order.deleted !== true && order.isDeleted !== true && !order.deletedAt).length,
    pendingBookings: bookings.filter((booking) => String(booking.status || "pending").toLowerCase() === "pending").length,
    lowStockItems: lowStockItems.slice(0, 8).map((item) => ({
      name: String(item.name || "Item").slice(0, 60),
      stock: Number(item.stock) || 0,
      minimum: Number(item.min) || 0,
      unit: String(item.unit || "").slice(0, 12),
    })),
  };
}

function describeAction(action) {
  if (action.type === "navigate") return `Open ${action.tab}`;
  if (action.type === "set_daily_target") return `Set the Floor Staff Target to ${formatRupees(action.amount)} per day`;
  if (action.type === "add_operating_expense") {
    return `Add ${formatRupees(action.amount)} for ${action.category} on ${action.date}${action.note ? ` — ${action.note}` : ""}`;
  }
  return "";
}

function validateAction(action) {
  if (!action || typeof action !== "object") return null;
  if (action.type === "navigate" && ALLOWED_TABS.has(action.tab)) return action;
  if (action.type === "set_daily_target") {
    const amount = Number(action.amount);
    if (Number.isFinite(amount) && amount > 0 && amount <= 1000000) {
      return { type: action.type, amount: Math.round(amount) };
    }
  }
  if (action.type === "add_operating_expense") {
    const amount = Number(action.amount);
    const date = String(action.date || "");
    if (Number.isFinite(amount) && amount > 0 && amount <= 500000
      && EXPENSE_CATEGORIES.has(action.category)
      && /^\d{4}-\d{2}-\d{2}$/.test(date)
      && (!action.note || (typeof action.note === "string" && action.note.length <= 100))) {
      return { type: action.type, amount: Math.round(amount), date, category: action.category, note: action.note || "" };
    }
  }
  return null;
}

function ManagementAgent({ C, isMobile, activeTab, setActiveTab, todaySales = 0, orders = [], bookings = [], lowStockItems = [], onSendOwnerHealthReport, inBilling = false }) {
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);
  const [messages, setMessages] = useState([{
    role: "assistant",
    text: "Namaste! Main app ke existing features navigate kar sakta hoon aur approved target/expense updates kar sakta hoon. Har change se pehle confirmation loonga.",
  }]);

  const panelStyle = useMemo(() => ({
    position: "fixed",
    left: isMobile ? 10 : "auto",
    right: isMobile ? "auto" : 18,
    bottom: isMobile ? (inBilling ? 210 : 76) : 18,
    zIndex: 1300,
    width: isMobile ? "min(420px, calc(100vw - 20px))" : 400,
    maxHeight: isMobile ? "min(68dvh, 560px)" : "min(660px, calc(100dvh - 48px))",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    borderRadius: 16,
    border: `1px solid ${C.line}`,
    background: C.card,
    color: C.ink,
    boxShadow: "0 18px 60px rgba(0,0,0,.32)",
  }), [C, isMobile, inBilling]);

  const sendMessage = async (event) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    const priorMessages = messages.slice(-6).map(({ role, text: messageText }) => ({ role, text: messageText }));
    setMessages((current) => [...current, { role: "user", text }]);
    setDraft("");
    setPendingAction(null);
    if (!navigator.onLine) {
      setMessages((current) => [...current, {
        role: "assistant",
        text: "Offline Mode — management assistant internet ke bina available nahi hai.",
      }]);
      return;
    }
    setBusy(true);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in again to use the management assistant.");
      const idToken = await user.getIdToken();
      const result = await fetch("/api/management-assistant", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          message: text,
          history: priorMessages,
          context: assistantContext({ activeTab, todaySales, orders, bookings, lowStockItems }),
        }),
      });
      const responseText = await result.text();
      let response = {};
      try {
        response = JSON.parse(responseText);
      } catch {
        response.detail = responseText.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
      }
      if (!result.ok) {
        const requestError = new Error("Assistant request failed.");
        requestError.errorCode = response.errorCode || `HTTP_${result.status}`;
        requestError.detail = response.detail
          || `HTTP ${result.status}${responseText.trim() ? `: ${responseText.trim().slice(0, 200)}` : " with an empty response body."}`;
        throw requestError;
      }
      const action = validateAction(response.action);
      setMessages((current) => [...current, {
        role: "assistant",
        text: String(response.reply || "Mujhe is request ke liye aur detail chahiye."),
      }]);
      if (action) setPendingAction(action);
    } catch (error) {
      console.error("Management assistant request failed:", error);
      const diagnostic = [error?.errorCode, error?.detail || (!error?.errorCode ? error?.message : "")]
        .filter(Boolean)
        .join(": ")
        .slice(0, 240);
      setMessages((current) => [...current, {
        role: "assistant",
        text: "Assistant abhi jawab nahi de paaya",
        detail: diagnostic || "Check the connection and try again.",
      }]);
    } finally {
      setBusy(false);
    }
  };

  const confirmAction = async () => {
    if (!pendingAction || busy) return;
    const action = pendingAction;
    setBusy(true);
    try {
      if (action.type === "navigate") {
        setActiveTab(action.tab);
        setMessages((current) => [...current, { role: "assistant", text: `Theek hai — ${action.tab} view khol diya.` }]);
        setPendingAction(null);
        setIsOpen(false);
        return;
      }
      if (action.type === "set_daily_target") {
        const result = await saveProfitLossSettingField("manualDailyTarget", action.amount);
        if (result.error) throw result.error;
        setMessages((current) => [...current, { role: "assistant", text: `Floor Staff Target ${formatRupees(action.amount)} per day set ho gaya.` }]);
        setPendingAction(null);
        return;
      }
      if (action.type === "add_operating_expense") {
        const cycle = getAccountingCycle(Date.now());
        if (action.date < cycle.startKey || action.date > todayInIndia()) {
          throw new Error("Expense date current 13th–12th cycle ke andar aur aaj se aage nahi honi chahiye.");
        }
        const expense = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          date: action.date,
          category: action.category,
          amount: action.amount,
          note: action.note,
          createdAt: Date.now(),
        };
        const result = await saveCycleOperatingExpense(cycle.startKey, expense);
        if (result.error) throw result.error;
        setMessages((current) => [...current, { role: "assistant", text: `${formatRupees(action.amount)} ${action.category} expense save ho gaya.` }]);
        setPendingAction(null);
      }
    } catch (error) {
      console.error("Management assistant action failed:", error);
      setMessages((current) => [...current, { role: "assistant", text: `Action complete nahi hua: ${error.message}` }]);
    } finally {
      setBusy(false);
    }
  };

  const sendOwnerHealthReport = async () => {
    if (!onSendOwnerHealthReport || busy) return;
    setBusy(true);
    try {
      const report = await onSendOwnerHealthReport();
      setMessages((current) => [...current, {
        role: "assistant",
        text: `Owner Health Report for ${report.date} saved and opened in WhatsApp.`,
      }]);
    } catch (error) {
      console.error("Owner Health Report failed:", error);
      setMessages((current) => [...current, {
        role: "assistant",
        text: `Owner Health Report could not be sent: ${error.message || "permission or network error"}`,
      }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {isOpen && (
        <section style={panelStyle} role="dialog" aria-modal="false" aria-label="Eat & Park Management Agent">
          <header style={{ padding: "14px 16px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, background: "linear-gradient(135deg,#171920,#22242C)", borderBottom: `1px solid ${C.line}` }}>
            <div>
              <strong style={{ display: "block", color: "#E5C158", fontSize: 14 }}>Eat &amp; Park Agent</strong>
              <span style={{ color: C.gray, fontSize: 10 }}>Business helper · changes need your confirmation</span>
            </div>
            <button type="button" aria-label="Close management agent" onClick={() => setIsOpen(false)} style={{ width: 34, height: 34, borderRadius: 8, border: "1px solid rgba(255,255,255,.3)", background: "rgba(255,255,255,.06)", color: "#F8FAFC", fontSize: 20, cursor: "pointer" }}>×</button>
          </header>
          <div style={{ padding: "8px 12px", background: C.bg, color: C.gray, fontSize: 10, lineHeight: 1.4 }}>
            Selected summaries and your message are sent to Gemini. Customer/staff personal details are not included automatically.
          </div>
          <div aria-live="polite" style={{ flex: 1, minHeight: 150, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 9 }}>
            {messages.map((message, index) => (
              <div key={`${message.role}-${index}`} style={{ alignSelf: message.role === "user" ? "flex-end" : "flex-start", maxWidth: "90%", padding: "9px 11px", borderRadius: 12, background: message.role === "user" ? "#D96B27" : C.bg, color: message.role === "user" ? "#fff" : C.ink, border: message.role === "user" ? "none" : `1px solid ${C.line}`, fontSize: 12, lineHeight: 1.5, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                {message.text}
                {message.detail && <div style={{ marginTop: 4, color: C.ink, fontSize: 10, fontWeight: 700, lineHeight: 1.4 }}>{message.detail}</div>}
              </div>
            ))}
            {busy && <div style={{ color: C.gray, fontSize: 12, padding: 5 }}>Soch raha hoon…</div>}
            {pendingAction && (
              <div style={{ padding: 11, border: "1px solid rgba(212,175,55,.35)", borderRadius: 12, background: C.card }}>
                <strong style={{ display: "block", fontSize: 11, marginBottom: 8 }}>Confirm action</strong>
                <div style={{ color: C.gray, fontSize: 12, lineHeight: 1.5 }}>{describeAction(pendingAction)}</div>
                <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                  <button type="button" disabled={busy} onClick={confirmAction} style={{ minHeight: 34, padding: "7px 12px", border: 0, borderRadius: 8, background: "#D96B27", color: "#fff", fontWeight: 800, cursor: "pointer" }}>Confirm</button>
                  <button type="button" disabled={busy} onClick={() => setPendingAction(null)} style={{ minHeight: 34, padding: "7px 12px", border: `1px solid ${C.line}`, borderRadius: 8, background: "transparent", color: C.ink, fontWeight: 700, cursor: "pointer" }}>Cancel</button>
                </div>
              </div>
            )}
          </div>
          <div style={{ padding: "0 12px 9px", display: "flex", gap: 6, overflowX: "auto" }}>
            {QUICK_PROMPTS.map((prompt) => (
              <button type="button" key={prompt} onClick={() => setDraft(prompt)} style={{ flexShrink: 0, border: `1px solid ${C.line}`, borderRadius: 20, background: C.bg, color: C.ink, padding: "6px 9px", fontSize: 10, cursor: "pointer" }}>{prompt}</button>
            ))}
          </div>
          {onSendOwnerHealthReport && (
            <div style={{ padding: "0 12px 9px" }}>
              <button type="button" disabled={busy} onClick={sendOwnerHealthReport} style={{ width: "100%", minHeight: 38, border: "1px solid #22C55E", borderRadius: 9, background: "#14532D", color: "#DCFCE7", fontWeight: 900, fontSize: 11, cursor: busy ? "wait" : "pointer", opacity: busy ? 0.65 : 1 }}>
                {busy ? "Preparing Owner Health Report…" : "Send Owner Health Report (WhatsApp)"}
              </button>
            </div>
          )}
          <form onSubmit={sendMessage} style={{ display: "flex", gap: 7, padding: "0 12px 12px" }}>
            <input aria-label="Ask the management agent" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={600} placeholder="Hindi ya English mein poochhein…" disabled={busy} style={{ flex: 1, minWidth: 0, minHeight: 42, borderRadius: 9, border: `1px solid ${C.line}`, background: C.bg, color: C.ink, padding: "9px 11px", font: "inherit", fontSize: 12 }} />
            <button type="submit" disabled={busy || !draft.trim()} style={{ minWidth: 54, border: 0, borderRadius: 9, background: "#D96B27", color: "#fff", fontWeight: 900, cursor: busy || !draft.trim() ? "not-allowed" : "pointer", opacity: busy || !draft.trim() ? .6 : 1 }}>Send</button>
          </form>
        </section>
      )}
      {!isOpen && (
        <button
          type="button"
          aria-label="Open Eat & Park Management Agent"
          title="Open Eat & Park Agent"
          onClick={() => setIsOpen(true)}
          style={{
            position: "fixed",
            left: isMobile ? 10 : "auto",
            right: isMobile ? "auto" : 18,
            bottom: isMobile ? (inBilling ? 210 : 74) : 18,
            zIndex: 1100,
            width: isMobile ? 38 : 36,
            height: isMobile ? 38 : 36,
            padding: 0,
            display: "grid",
            placeItems: "center",
            border: "1px solid rgba(255,255,255,.32)",
            borderRadius: "14px 14px 14px 3px",
            background: "linear-gradient(135deg,#D96B27,#B94D19)",
            color: "#fff",
            fontWeight: 900,
            fontSize: 16,
            lineHeight: 1,
            boxShadow: "0 6px 18px rgba(0,0,0,.28)",
            cursor: "pointer",
          }}
        >
          ✦
        </button>
      )}
    </>
  );
}

export default ManagementAgent;
