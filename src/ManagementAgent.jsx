import React, { useEffect, useMemo, useState } from "react";
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
} from "firebase/firestore";
import { auth, db } from "./firebase";
import {
  getAccountingCycle,
  getIndiaDateKey,
  saveCycleOperatingExpense,
  saveProfitLossSettingField,
} from "./lib/profitLossData";
import {
  diagnoseErrorLocally,
  flushErrorQueue,
  getQueuedErrorCount,
  sanitizeCorruptLocalStorage,
  trySilentTokenRefresh,
} from "./lib/errorGuard";
import { hardReloadWithFreshCache } from "./recover";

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

const formatShortTime = (ms) => {
  const num = Number(ms);
  if (!Number.isFinite(num) || num <= 0) return "—";
  try {
    return new Date(num).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
};

function groupAppErrors(errors) {
  const map = new Map();
  errors.forEach((entry) => {
    const key = entry.fingerprint || entry.id;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        ...entry,
        ids: [entry.id],
        occurrences: 1,
        latestAt: Number(entry.createdAt) || 0,
      });
      return;
    }
    existing.ids.push(entry.id);
    existing.occurrences += 1;
    if ((Number(entry.createdAt) || 0) > existing.latestAt) {
      existing.latestAt = Number(entry.createdAt) || 0;
    }
    if (entry.status === "open") existing.status = "open";
    if (!existing.aiDiagnosis && entry.aiDiagnosis) existing.aiDiagnosis = entry.aiDiagnosis;
  });
  return [...map.values()].sort((a, b) => {
    if (a.status !== b.status) return a.status === "open" ? -1 : 1;
    return b.latestAt - a.latestAt;
  });
}

function ManagementAgent({ C, isMobile, activeTab, setActiveTab, todaySales = 0, orders = [], bookings = [], lowStockItems = [], onSendOwnerHealthReport, inBilling = false }) {
  const [isOpen, setIsOpen] = useState(false);
  const [panelTab, setPanelTab] = useState("agent");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);
  const [appErrors, setAppErrors] = useState([]);
  const [errorsLoadMessage, setErrorsLoadMessage] = useState("");
  const [diagnosingKey, setDiagnosingKey] = useState("");
  const [healthBusyKey, setHealthBusyKey] = useState("");
  const [healthNotice, setHealthNotice] = useState("");
  const [expandedStackKey, setExpandedStackKey] = useState("");
  const [errorFilter, setErrorFilter] = useState("open");
  const [messages, setMessages] = useState([{
    role: "assistant",
    text: "Namaste! Main app ke existing features navigate kar sakta hoon aur approved target/expense updates kar sakta hoon. Health tab mein live errors & AI Doctor bhi ready hai.",
  }]);

  useEffect(() => {
    const user = auth.currentUser;
    if (!user) return undefined;
    const q = query(collection(db, "appErrors"), orderBy("createdAt", "desc"), limit(50));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setAppErrors(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
      setErrorsLoadMessage("");
    }, (error) => {
      const code = String(error?.code || "");
      setErrorsLoadMessage(code === "permission-denied"
        ? "firestore.rules deploy karein (`firebase deploy --only firestore:rules`) taaki live errors load hon."
        : `Error logs load nahi hue: ${error?.message || "unknown error"}`);
    });
    return unsubscribe;
  }, []);

  const groupedErrors = useMemo(() => groupAppErrors(appErrors), [appErrors]);
  const openErrorGroups = useMemo(
    () => groupedErrors.filter((group) => group.status !== "resolved"),
    [groupedErrors],
  );
  const visibleErrorGroups = useMemo(() => (
    errorFilter === "all"
      ? groupedErrors
      : errorFilter === "resolved"
        ? groupedErrors.filter((group) => group.status === "resolved")
        : openErrorGroups
  ), [errorFilter, groupedErrors, openErrorGroups]);
  const openErrorCount = openErrorGroups.length;
  const queuedCount = isOpen ? getQueuedErrorCount() : 0;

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
    textAlign: "left",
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

  const handleDiagnoseError = async (group) => {
    if (!group || diagnosingKey) return;
    const key = group.fingerprint || group.id;
    setDiagnosingKey(key);
    setHealthNotice("");
    const localDiag = diagnoseErrorLocally(group);
    let diagnosis = {
      severity: localDiag.severity,
      likelyCause: localDiag.likelyCause,
      quickFix: localDiag.quickFix,
      reply: `${localDiag.likelyCause} ${localDiag.quickFix}`,
      source: "local",
    };
    try {
      const user = auth.currentUser;
      if (navigator.onLine && user) {
        const idToken = await user.getIdToken();
        const res = await fetch("/api/management-assistant", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            mode: "diagnose_error",
            message: `Diagnose this app error: ${String(group.message || "").slice(0, 420)}`,
            errorReport: {
              route: group.route,
              source: group.source,
              severity: group.severity,
              message: group.message,
              stack: String(group.stack || "").slice(0, 1200),
              context: String(group.context || "").slice(0, 220),
              occurrences: group.occurrences,
            },
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.diagnosis) {
          diagnosis = {
            severity: data.diagnosis.severity || localDiag.severity,
            likelyCause: data.diagnosis.likelyCause || localDiag.likelyCause,
            quickFix: data.diagnosis.quickFix || localDiag.quickFix,
            reply: data.diagnosis.reply || data.reply || localDiag.quickFix,
            source: "ai",
          };
        }
      }
      await updateDoc(doc(db, "appErrors", group.id), { aiDiagnosis: diagnosis });
      setHealthNotice(diagnosis.source === "ai"
        ? "AI diagnosis save ho gaya."
        : "Offline/instant local diagnosis save ho gaya.");
    } catch {
      setHealthNotice(`Local diagnosis: ${localDiag.likelyCause}`);
    } finally {
      setDiagnosingKey("");
    }
  };

  const handleSetGroupStatus = async (group, nextStatus) => {
    if (!group || healthBusyKey) return;
    const key = group.fingerprint || group.id;
    setHealthBusyKey(key);
    setHealthNotice("");
    try {
      const resolvedBy = String(auth.currentUser?.email || auth.currentUser?.uid || "admin").slice(0, 120);
      await Promise.all(group.ids.map((docId) => updateDoc(doc(db, "appErrors", docId), {
        status: nextStatus,
        resolvedAt: nextStatus === "resolved" ? Date.now() : null,
        resolvedBy: nextStatus === "resolved" ? resolvedBy : "",
      })));
      setHealthNotice(nextStatus === "resolved" ? "Error resolved mark ho gaya." : "Error reopened.");
    } catch (error) {
      setHealthNotice(`Update fail: ${error?.message || "permission error"}`);
    } finally {
      setHealthBusyKey("");
    }
  };

  const handleDeleteGroup = async (group) => {
    if (!group || healthBusyKey) return;
    const key = group.fingerprint || group.id;
    setHealthBusyKey(key);
    setHealthNotice("");
    try {
      await Promise.all(group.ids.map((docId) => deleteDoc(doc(db, "appErrors", docId))));
      setHealthNotice("Error log delete ho gaya.");
    } catch (error) {
      setHealthNotice(`Delete fail: ${error?.message || "permission error"}`);
    } finally {
      setHealthBusyKey("");
    }
  };

  const handleClearResolved = async () => {
    const resolvedDocs = appErrors.filter((entry) => entry.status === "resolved");
    if (!resolvedDocs.length || healthBusyKey) return;
    setHealthBusyKey("clear-resolved");
    setHealthNotice("");
    try {
      await Promise.all(resolvedDocs.map((entry) => deleteDoc(doc(db, "appErrors", entry.id))));
      setHealthNotice(`${resolvedDocs.length} resolved log(s) clear ho gaye.`);
    } catch (error) {
      setHealthNotice(`Clear fail: ${error?.message || "permission error"}`);
    } finally {
      setHealthBusyKey("");
    }
  };

  const handleCopyError = async (group) => {
    const diag = group.aiDiagnosis || diagnoseErrorLocally(group);
    const text = [
      `[Eat & Park Error Report]`,
      `Route: ${group.route} | Source: ${group.source} | Severity: ${group.severity} | Count: ${group.occurrences}`,
      `Message: ${group.message}`,
      diag?.likelyCause ? `Likely Cause: ${diag.likelyCause}` : "",
      diag?.quickFix ? `Quick Fix: ${diag.quickFix}` : "",
      group.stack ? `Stack: ${String(group.stack).slice(0, 800)}` : "",
    ].filter(Boolean).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setHealthNotice("Error report copy ho gaya — developer/chat mein paste kar sakte ho.");
    } catch {
      setHealthNotice("Copy nahi hua — stack trace manually select karein.");
    }
  };

  const handleSelfHealRefreshAuth = async () => {
    setHealthBusyKey("refresh-auth");
    const ok = await trySilentTokenRefresh(() => auth.currentUser);
    const cleaned = sanitizeCorruptLocalStorage();
    setHealthNotice(ok
      ? `Session token refresh hua${cleaned ? ` · ${cleaned} corrupt cache removed` : ""} ✓`
      : "Token refresh abhi cooldown par hai ya user signed out hai.");
    setHealthBusyKey("");
  };

  const handleFlushQueue = async () => {
    setHealthBusyKey("flush-queue");
    const sent = await flushErrorQueue();
    setHealthNotice(sent > 0 ? `${sent} queued error(s) sync ho gaye.` : "Queue khali hai.");
    setHealthBusyKey("");
  };

  return (
    <>
      {isOpen && (
        <section style={panelStyle} role="dialog" aria-modal="false" aria-label="Eat & Park Management Agent">
          <header style={{ padding: "12px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, background: "linear-gradient(135deg,#171920,#22242C)", borderBottom: `1px solid ${C.line}` }}>
            <div>
              <strong style={{ display: "block", color: "#E5C158", fontSize: 14 }}>Eat &amp; Park Agent</strong>
              <span style={{ color: C.gray, fontSize: 10 }}>
                {panelTab === "health" ? "Live Error Guard · Auto-recovery & AI Doctor" : "Business helper · changes need your confirmation"}
              </span>
            </div>
            <button type="button" aria-label="Close management agent" onClick={() => setIsOpen(false)} style={{ width: 34, height: 34, borderRadius: 8, border: "1px solid rgba(255,255,255,.3)", background: "rgba(255,255,255,.06)", color: "#F8FAFC", fontSize: 20, cursor: "pointer" }}>×</button>
          </header>
          <div role="tablist" aria-label="Agent sections" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, padding: "8px 12px", background: C.bg, borderBottom: `1px solid ${C.line}` }}>
            <button
              type="button"
              role="tab"
              aria-selected={panelTab === "agent"}
              onClick={() => setPanelTab("agent")}
              style={{
                minHeight: 32, borderRadius: 8, fontSize: 11, fontWeight: 800, cursor: "pointer",
                border: `1px solid ${panelTab === "agent" ? "#D96B27" : C.line}`,
                background: panelTab === "agent" ? "rgba(217,107,39,.18)" : "transparent",
                color: panelTab === "agent" ? "#FDBA74" : C.gray,
              }}
            >
              ✦ Agent Chat
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={panelTab === "health"}
              onClick={() => setPanelTab("health")}
              style={{
                minHeight: 32, borderRadius: 8, fontSize: 11, fontWeight: 800, cursor: "pointer",
                border: `1px solid ${panelTab === "health" ? "#22C55E" : openErrorCount > 0 ? "rgba(239,68,68,.5)" : C.line}`,
                background: panelTab === "health" ? "rgba(34,197,94,.22)" : openErrorCount > 0 ? "rgba(239,68,68,.16)" : "transparent",
                color: panelTab === "health" ? "#BBF7D0" : openErrorCount > 0 ? "#FECACA" : "#CBD5E1",
              }}
            >
              Health{openErrorCount > 0 ? ` (${openErrorCount})` : " ✓"}
            </button>
          </div>
          {panelTab === "agent" ? (
            <>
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
            </>
          ) : (
            <div style={{ flex: 1, minHeight: 220, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 9 }}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button type="button" disabled={healthBusyKey === "refresh-auth"} onClick={handleSelfHealRefreshAuth} style={{ padding: "6px 9px", borderRadius: 8, border: `1px solid ${C.line}`, background: C.bg, color: C.ink, fontSize: 10, fontWeight: 700, cursor: "pointer" }}>
                  ↻ Refresh Session
                </button>
                <button type="button" onClick={hardReloadWithFreshCache} style={{ padding: "6px 9px", borderRadius: 8, border: `1px solid ${C.line}`, background: C.bg, color: C.ink, fontSize: 10, fontWeight: 700, cursor: "pointer" }}>
                  🧹 Clear Cache
                </button>
                <button type="button" disabled={healthBusyKey === "flush-queue"} onClick={handleFlushQueue} style={{ padding: "6px 9px", borderRadius: 8, border: `1px solid ${C.line}`, background: C.bg, color: C.ink, fontSize: 10, fontWeight: 700, cursor: "pointer" }}>
                  ↑ Sync Queue{queuedCount > 0 ? ` (${queuedCount})` : ""}
                </button>
                {appErrors.some((entry) => entry.status === "resolved") && (
                  <button type="button" disabled={healthBusyKey === "clear-resolved"} onClick={handleClearResolved} style={{ padding: "6px 9px", borderRadius: 8, border: "1px solid rgba(248,113,113,.35)", background: "rgba(127,29,29,.25)", color: "#FCA5A5", fontSize: 10, fontWeight: 700, cursor: "pointer" }}>
                    Clear Resolved
                  </button>
                )}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                {[["open", `Open (${openErrorCount})`], ["resolved", "Resolved"], ["all", `All (${groupedErrors.length})`]].map(([key, label]) => (
                  <button
                    type="button"
                    key={key}
                    onClick={() => setErrorFilter(key)}
                    style={{
                      padding: "4px 8px", borderRadius: 99, fontSize: 10, fontWeight: 800, cursor: "pointer",
                      border: `1px solid ${errorFilter === key ? "#D96B27" : C.line}`,
                      background: errorFilter === key ? "rgba(217,107,39,.18)" : "transparent",
                      color: errorFilter === key ? "#FDBA74" : C.gray,
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {healthNotice && (
                <div role="status" style={{ padding: "7px 10px", borderRadius: 8, background: "rgba(34,197,94,.12)", border: "1px solid rgba(34,197,94,.3)", color: "#86EFAC", fontSize: 11 }}>
                  {healthNotice}
                </div>
              )}
              {errorsLoadMessage && (
                <div role="alert" style={{ padding: "8px 10px", borderRadius: 8, background: "rgba(245,158,11,.12)", border: "1px solid rgba(245,158,11,.35)", color: "#FCD34D", fontSize: 11, lineHeight: 1.4 }}>
                  {errorsLoadMessage}
                </div>
              )}
              {!visibleErrorGroups.length && !errorsLoadMessage && (
                <div style={{ padding: 18, textAlign: "center", color: "#86EFAC", background: "rgba(34,197,94,.06)", border: "1px solid rgba(34,197,94,.2)", borderRadius: 12, fontSize: 12 }}>
                  ✓ {errorFilter === "open" ? "Abhi koi open error nahi hai. App smooth chal raha hai!" : "Is filter mein koi error log nahi mila."}
                </div>
              )}
              {visibleErrorGroups.map((group) => {
                const key = group.fingerprint || group.id;
                const diag = group.aiDiagnosis || {
                  likelyCause: group.likelyCause,
                  quickFix: group.quickFix,
                  source: "local",
                };
                const sevColor = group.severity === "critical" ? "#FCA5A5" : group.severity === "info" ? "#93C5FD" : "#FCD34D";
                const isResolved = group.status === "resolved";
                const showStack = expandedStackKey === key;
                return (
                  <article key={key} style={{ padding: 10, borderRadius: 11, background: C.bg, border: `1px solid ${isResolved ? C.line : group.severity === "critical" ? "rgba(248,113,113,.45)" : "rgba(251,191,36,.3)"}`, fontSize: 11, textAlign: "left" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 5 }}>
                      <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
                        <span style={{ color: sevColor, fontWeight: 900, textTransform: "uppercase", fontSize: 9 }}>{group.severity || "warning"}</span>
                        <span style={{ color: C.gray, fontSize: 9 }}>· {group.route || "/"}</span>
                        <span style={{ color: C.gray, fontSize: 9 }}>· {group.source || "runtime"}</span>
                        {group.occurrences > 1 && <span style={{ color: "#FDBA74", fontWeight: 800, fontSize: 9 }}>×{group.occurrences}</span>}
                        {group.autoHandled && <span style={{ color: "#86EFAC", fontSize: 9, fontWeight: 800 }}>Auto-healed</span>}
                      </div>
                      <span style={{ color: C.gray, fontSize: 9 }}>{formatShortTime(group.latestAt)}</span>
                    </div>
                    <div style={{ color: C.ink, fontWeight: 700, lineHeight: 1.4, wordBreak: "break-word" }}>{group.message}</div>
                    {(diag?.likelyCause || diag?.quickFix) && (
                      <div style={{ marginTop: 6, padding: "6px 8px", borderRadius: 8, background: "rgba(255,255,255,.04)", color: C.gray, lineHeight: 1.4 }}>
                        <strong style={{ color: diag.source === "ai" ? "#E5C158" : "#93C5FD", fontSize: 9 }}>
                          {diag.source === "ai" ? "AI Doctor:" : "Quick Diagnose:"}
                        </strong>{" "}
                        {diag.likelyCause}{diag.quickFix ? ` → ${diag.quickFix}` : ""}
                      </div>
                    )}
                    {showStack && group.stack && (
                      <pre style={{ margin: "6px 0 0", padding: 7, borderRadius: 7, background: "#0B111A", color: "#CBD5E1", fontSize: 9, lineHeight: 1.4, overflowX: "auto", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                        {group.stack}
                      </pre>
                    )}
                    <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 7 }}>
                      <button type="button" disabled={diagnosingKey === key} onClick={() => handleDiagnoseError(group)} style={{ padding: "4px 8px", borderRadius: 7, border: 0, background: "#D96B27", color: "#fff", fontSize: 10, fontWeight: 800, cursor: "pointer" }}>
                        {diagnosingKey === key ? "Analyzing…" : "AI Diagnose"}
                      </button>
                      <button type="button" disabled={healthBusyKey === key} onClick={() => handleSetGroupStatus(group, isResolved ? "open" : "resolved")} style={{ padding: "4px 8px", borderRadius: 7, border: `1px solid ${C.line}`, background: "transparent", color: isResolved ? "#FCD34D" : "#86EFAC", fontSize: 10, fontWeight: 700, cursor: "pointer" }}>
                        {isResolved ? "Reopen" : "Resolve"}
                      </button>
                      <button type="button" onClick={() => handleCopyError(group)} style={{ padding: "4px 8px", borderRadius: 7, border: `1px solid ${C.line}`, background: "transparent", color: C.ink, fontSize: 10, fontWeight: 700, cursor: "pointer" }}>
                        Copy
                      </button>
                      {group.stack && (
                        <button type="button" onClick={() => setExpandedStackKey(showStack ? "" : key)} style={{ padding: "4px 8px", borderRadius: 7, border: `1px solid ${C.line}`, background: "transparent", color: C.gray, fontSize: 10, fontWeight: 700, cursor: "pointer" }}>
                          {showStack ? "Hide Stack" : "Stack"}
                        </button>
                      )}
                      <button type="button" disabled={healthBusyKey === key} onClick={() => handleDeleteGroup(group)} style={{ padding: "4px 8px", borderRadius: 7, border: "1px solid rgba(248,113,113,.3)", background: "transparent", color: "#FCA5A5", fontSize: 10, fontWeight: 700, cursor: "pointer" }}>
                        Del
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
      {!isOpen && (
        <button
          type="button"
          aria-label={openErrorCount > 0 ? `Open Eat & Park Agent (${openErrorCount} open errors)` : "Open Eat & Park Management Agent"}
          title={openErrorCount > 0 ? `Open Eat & Park Agent — ${openErrorCount} error(s)` : "Open Eat & Park Agent"}
          onClick={() => {
            if (openErrorCount > 0) setPanelTab("health");
            setIsOpen(true);
          }}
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
            border: openErrorCount > 0 ? "1.5px solid #FCA5A5" : "1px solid rgba(255,255,255,.32)",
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
          {openErrorCount > 0 && (
            <span aria-hidden="true" style={{ position: "absolute", top: -5, right: -5, minWidth: 16, height: 16, padding: "0 4px", borderRadius: 99, background: "#EF4444", color: "#fff", fontSize: 9, fontWeight: 900, display: "grid", placeItems: "center", boxSizing: "border-box", border: "1.5px solid #111827" }}>
              {openErrorCount > 9 ? "9+" : openErrorCount}
            </span>
          )}
        </button>
      )}
    </>
  );
}

export default ManagementAgent;
