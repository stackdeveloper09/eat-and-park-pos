import { hardReloadWithFreshCache, isChunkLoadError, tryRecover } from "./recover";
/* eslint-disable */
import React, { lazy, Suspense, useState, useEffect, useMemo, useRef, useContext, createContext, useCallback } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { db, auth, functions } from "./firebase";
import { httpsCallable } from "firebase/functions";
import DailyTargetWidget from "./DailyTargetWidget";
import WhatsAppBillModal from "./components/WhatsAppBillModal";
import SyncStatusBadge from "./components/SyncStatusBadge";
import StaffPasswordChange from "./StaffPasswordChange";
const StaffEventBookingsPanel = lazy(() => import("./features/StaffEventBookingsPanel"));
const StaffPayroll = lazy(() => import("./Staff"));
const ProfitLossView = lazy(() => import("./ProfitLossView"));
const ManagementAgent = lazy(() => import("./ManagementAgent"));
const VendorManagement = lazy(() => import("./VendorManagement"));
const MenuManager = lazy(() => import("./features/MenuManager"));
const MenuBookManager = lazy(() => import("./MenuBookManager"));
const OwnerFinanceTools = lazy(() => import("./features/OwnerFinanceTools"));
const LazyViewFallback = () => <div style={{ padding: 24, textAlign: "center", fontSize: 13, opacity: 0.7 }}>Loading…</div>;
import { DEFAULT_HAPPY_HOUR_OFFER, isHappyHourActive, isHappyHourEligible, normalizeHappyHourOffer } from "./lib/happyHour";
import { resolveStructuredCategory, sortCategoriesByOrder } from "./lib/menuCategories";
import { buildShareReceiptText, formatItemKitchenNotes } from "./lib/posUxHelpers";
import {
  buildSupplierBatchGroups,
  compareVendorRatesForItem,
  computeSuggestedOrderQty,
  resolveCategoryMeta,
} from "./lib/inventoryHelpers";
import { getNotificationPermission, listenForegroundMessages, registerForPushNotifications } from "./utils/fcm";
import { buildOwnerHealthReport, readDailyBreakEvenTarget, readPhysicalCashCount } from "./features/ownerHealthReport";
import { toLocalDateKey } from "./features/dayCloseMath";
import { getTodayIST } from "./lib/staffShifts";
import {
  inventoryStockDocumentId,
  inventoryValue,
  inventoryRowChanged,
  manualStockChange,
  normalizeInventoryName,
  shouldMigrateInventoryBalance,
  stockForInventoryRow,
  stockFromDailyEntry,
} from "./lib/manualInventory";
import { ADMIN_ROLES, normalizeRole } from "./lib/roles";
import { assertEditable, resolveVendorId } from "./lib/guards";
import { partitionBillsByVendor } from "./lib/vendorImport";
import { formatVendorName } from "./lib/vendorDisplay";
import {
  calculateVendorDue,
  calculateVendorExpectedDue,
  calculateVendorReceivedStockTotal,
  getConfirmedVendorPayments,
  getConfirmedVendorPaymentTotal,
} from "./lib/vendorLedger";
import { normalizeIndianPhone } from "./lib/vendorPhone";
import { PAID_STATUSES, OPEN_WINDOW_MS, isOpenParcel, isOpenDineIn, isActiveOrder, paidOrders, paidRevenue, getOrderMetrics, buildPaidPatch, isDeliveryOrder, nextKitchenStatus, isPendingOnlineApproval, getOrderSourceMeta, getTableActiveOrders } from "./lib/orderRules";
import { getCustomerOrderFeatures } from "./lib/customerOrderSync";
import { Chip, StatusBadge, TypeBadge, PrimaryButton, SecondaryButton, IconButton, KpiCard } from "./DesignSystem";
import { paymentBreakdown, orderCollectedBreakdown, partialPayment, splitPayment, roundBillAmount, outstandingDue, collectedAmount, partyCreditSalesMovement, partyLedgerTenderMovement } from "./lib/billing";
import {
  customerDueOrdersByPhone,
  customerDueSettlementPatch,
  isCustomerDueOrder,
  normalizeCustomerPhone,
} from "./lib/customerFeatures";
import {
  DEFAULT_STAMP_REWARD_THRESHOLD,
  normalizeStampRewardThreshold,
  readCachedStampThreshold,
  saveCachedStampThreshold,
} from "./lib/stampRewards";
import { DEFAULT_CUSTOMER_APP_CONFIG, normalizeCustomerAppConfig } from "./lib/customerAppConfig";
import { calcBillTotals, printBill as printReceipt } from "./billPrint";
import {
  applyPartyDueInTransaction,
  calculatePartyDue,
  collectPartyDuePaymentInTransaction,
  createPartyOpeningBalanceEntryInTransaction,
  newPartyLedgerEntryId,
  reversePartyPaymentInTransaction,
  reversePartyOrderDueInTransaction,
} from "./lib/partyLedger";
import { signInWithEmailAndPassword, signOut, onAuthStateChanged, setPersistence, browserLocalPersistence } from "firebase/auth";
import {
  collection, doc, setDoc, onSnapshot, getDoc, updateDoc, addDoc, increment,
  query, where, runTransaction, deleteDoc, getDocs, orderBy, limit, startAfter, writeBatch
} from "firebase/firestore";
let activeBillGstin = "";

const csvCellSafe = (c) => {
  const s = String(c ?? "");
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
};

const exportOrdersCsv = (orders, rangeLabel) => {
  const rows = [["Bill","Date","Type","Table","Waiter","Items","Subtotal","Discount","GST","Total","Payment","Paid"]];
  orders.forEach(o => rows.push([(o.id || "").slice(1,9).toUpperCase(), new Date(o.createdAt).toLocaleString("en-IN"), o.orderType || "", o.table || "", o.waiter || "", (o.items || []).map(it => `${it.qty}x ${it.name}`).join("; "), o.subtotal || 0, getCustomerOrderFeatures(o).totalDiscount || 0, o.gstAmount || 0, o.finalTotal || 0, o.payment || "", o.paid ? "Yes" : "No"]));
  const csv = rows.map(r => r.map(c => `"${String(csvCellSafe(c)).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `orders-${rangeLabel.replace(/\W+/g, "_")}.csv`;
  a.click();
};
// ============ SAFE HELPERS ============
function getErrorMessage(error) {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    return String(error.message);
  }
  return "An unexpected error occurred. Please try again.";
}
function isRefreshNeeded(error) {
  const msg = getErrorMessage(error);
  return msg === "REFRESH_NEEDED" || msg.includes("badal diya");
}
function safeStorageGet(key, fallback = null) {
  try {
    const v = window.localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch {
    return fallback;
  }
}
function safeStorageSet(key, value) {
  try {
    window.localStorage.setItem(key, String(value));
    return true;
  } catch {
    return false;
  }
}
function safeStorageRemove(key) {
  try {
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
// ======================================



// ===========================================================================
// COLORS
// ===========================================================================
const VELOX_DARK = {
  bg: "#0B0F17", card: "#151B26", cardAlt: "#1C2433", ink: "#F8FAFC",
  gray: "#94A3B8", light: "#0B0F17", line: "#293346",
  red: "#c83b32", redLight: "#451A1A", green: "#16845b", greenLight: "#102820",
  amber: "#b76e00", amberLight: "#3A2510", blue: "#3b82f6", blueLight: "#152A4A",
  gold: "#F97316", goldDark: "#EA580C", goldLight: "#392116", goldText: "#F97316",
};
const VELOX_LIGHT = {
  bg: "#F1F5F9", card: "#FFFFFF", cardAlt: "#F8FAFC", ink: "#0F172A",
  gray: "#475569", light: "#F8FAFC", line: "#E2E8F0",
  red: "#B42318", redLight: "#FEE4E2", green: "#16845b", greenLight: "#DCFCE7",
  amber: "#B45309", amberLight: "#FEF3C7", blue: "#2563EB", blueLight: "#DBEAFE",
  gold: "#F97316", goldDark: "#EA580C", goldLight: "#FFF1E8", goldText: "#C2410C",
};
const SHOW_MENU_IMAGES = false;
const PARCEL_DELIVERY_ZONES = ["Self-Pickup", "Girja More", "Chandwa More", "Behea / Jagdishpur Road", "Other"];
// ===========================================================================
// GLOBAL CSS (animations, press states, shimmer)
// ===========================================================================
const GLOBAL_CSS = `
body { background: #0B111A; color: #FFFFFF; margin: 0; }
::-webkit-scrollbar { width: 6px; height: 6px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: #273449; border-radius: 3px; }
::-webkit-scrollbar-thumb:hover { background: #FF5A1F; }
\n
@import url('https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;800&display=swap');
h2 { font-family: 'Playfair Display', Georgia, 'Times New Roman', serif; letter-spacing: 0.2px; }
@keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
@keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
@keyframes slideUp { from { transform: translateY(100%); } to { transform: translateY(0); } }
@keyframes scaleIn { from { transform: scale(0.94); opacity: 0; } to { transform: scale(1); opacity: 1; } }
@keyframes slideInTop { from { transform: translateY(-20px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
@keyframes slideInRight { from { transform: translateX(100%); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
@keyframes pulse { 0%,100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.08); opacity: 0.7; } }
@keyframes pulseRing { 0% { box-shadow: 0 0 0 0 rgba(220,38,38,0.55); } 100% { box-shadow: 0 0 0 14px rgba(220,38,38,0); } }
@keyframes lateBlink { 0%,100% { opacity: 1; } 50% { opacity: 0.6; } }
@keyframes confettiFall { 0% { transform: translateY(0) rotate(0deg); opacity: 1; } 100% { transform: translateY(700px) rotate(720deg); opacity: 0; } }
@keyframes successBounce { 0% { transform: scale(0.4); opacity: 0; } 60% { transform: scale(1.15); opacity: 1; } 100% { transform: scale(1); opacity: 1; } }
@keyframes spinnerRotate { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
button { -webkit-tap-highlight-color: transparent; transition: transform 0.08s ease, opacity 0.08s ease, background 0.15s ease; }
button:active:not(:disabled) { transform: scale(0.96); }
button:disabled { opacity: 0.55; }
input, textarea { transition: border-color 0.15s ease, box-shadow 0.15s ease; }
input:focus, textarea:focus { border-color: #B8860B !important; box-shadow: 0 0 0 3px rgba(184,134,11,0.18); }
::-webkit-scrollbar { width: 8px; height: 8px; }
::-webkit-scrollbar-thumb { background: rgba(0,0,0,0.18); border-radius: 4px; }
::-webkit-scrollbar-track { background: transparent; }
.ep-noscroll { scrollbar-width: none; -ms-overflow-style: none; }
.ep-noscroll::-webkit-scrollbar { display: none; }
/* Order entry uses independent scroll areas for the menu grid and the cart only. */
.ep-billing-root { display: flex; flex-direction: column; height: 100dvh; min-height: 0; overflow: hidden; }
.ep-billing-layout { flex: 1 1 auto; min-height: 0; display: flex; gap: 8px; overflow: hidden; padding: 2px; box-sizing: border-box; }
.ep-billing-menu-column { flex: 1 1 auto; min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 6px; overflow: hidden; }
.ep-menu-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; flex: 1 1 auto; min-height: 0; overflow-y: auto; align-content: start; padding: 0 2px 2px 0; }
.ep-category-chips { display: flex; flex-wrap: nowrap; gap: 6px; overflow-x: auto; overflow-y: hidden; white-space: nowrap; padding-bottom: 2px; flex-shrink: 0; scrollbar-width: thin; }
.ep-category-chips button { flex: 0 0 auto; }
.ep-mobile-tabs, .ep-mobile-cart-bar, .ep-mobile-send-kot { display: none; }
.ep-order-panel { flex: 0 0 432px; min-width: 0; min-height: 0; height: 100%; display: flex; flex-direction: column; overflow: hidden; }
.ep-order-customer { flex: 0 0 38px; display: flex; align-items: center; gap: 6px; padding: 4px 8px; box-sizing: border-box; border-bottom: 1px solid #273449; }
.ep-order-customer input { min-width: 0; flex: 1 1 0; height: 30px; box-sizing: border-box; padding: 5px 8px; font-size: 13px; }
.ep-order-items { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
.ep-order-items-header { position: sticky; top: 0; z-index: 2; }
.ep-order-extras { flex: 0 0 84px; display: grid; grid-template-rows: 24px 24px 26px; gap: 1px; padding: 3px 8px; box-sizing: border-box; border-top: 1px solid #273449; }
.ep-order-extras-row { display: flex; align-items: center; gap: 5px; min-width: 0; }
.ep-order-extras-label { flex: 0 0 34px; color: #8B9BB4; font-size: 10px; font-weight: 900; }
.ep-order-extras-chip { height: 24px; padding: 0 8px; border-radius: 6px; font-size: 12px; font-weight: 700; white-space: nowrap; }
.ep-order-footer { flex: 0 0 44px; display: flex; align-items: center; padding: 2px 8px; box-sizing: border-box; border-top: 1px solid #273449; }
.ep-payment-bar { flex: 0 0 auto; padding: 4px 8px; border-top: 1px solid #273449; background: #0B111A; }
.ep-payment-options { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 5px; min-width: 0; }
.ep-payment-options button { min-width: 0; height: 42px; padding: 5px 4px; font-size: 13px; }
.ep-payment-inputs { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.ep-payment-inputs input { flex: 1 1 0; min-width: 0; width: 0; height: 32px; box-sizing: border-box; padding: 5px 8px; font-size: 12px; }
@media (max-width: 768px) {
  .ep-billing-layout { flex: 1 1 auto; height: 100%; flex-direction: column; overflow: hidden; padding: 8px; box-sizing: border-box; }
  .ep-billing-menu-column { width: 100%; height: 100%; flex: 1 1 auto; }
  .ep-order-panel { width: 100% !important; height: 100% !important; min-height: 0; flex: 1 1 auto; }
  .ep-menu-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .ep-category-chips { max-width: 100%; position: sticky; top: 0; z-index: 5; background: #0B111A; }
  .ep-order-customer { flex: 0 0 44px; height: 44px; }
  .ep-order-customer input { height: 36px; }
  .ep-order-extras { flex: 0 0 84px; }
  .ep-order-footer { flex: 0 0 auto; min-height: 56px; }
  .ep-payment-options { grid-template-columns: repeat(5, minmax(0, 1fr)); }
  .ep-payment-options button { height: 44px; }
  .ep-payment-bar { position: sticky; bottom: 0; z-index: 4; }
  input, textarea, select { font-size: 16px !important; }
  .ep-mobile-tabs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); height: 48px; flex: 0 0 48px; background: #0B111A; border-bottom: 1px solid #273449; }
  .ep-mobile-tabs button { min-width: 0; min-height: 44px; border: 0; border-bottom: 3px solid transparent; background: transparent; color: #8B9BB4; font-size: 12px; font-weight: 800; }
  .ep-mobile-tabs button.is-active { border-bottom-color: #B8860B; color: #D4A72C; }
  .ep-mobile-cart-bar { display: flex; position: fixed; left: 0; right: 0; bottom: 0; min-height: 64px; z-index: 101; align-items: center; gap: 10px; padding: 8px 10px; box-sizing: border-box; background: #151B2B; border-top: 1px solid #273449; box-shadow: 0 -6px 18px rgba(0,0,0,0.28); }
  .ep-mobile-cart-bar button { min-height: 44px; }
  .ep-mobile-send-kot { display: flex; width: 100%; min-height: 44px; align-items: center; justify-content: center; border: 0; border-radius: 8px; background: #B8860B; color: #fff; font-weight: 900; }
  .ep-payment-inputs { flex-wrap: wrap; }
  .ep-payment-inputs input { min-width: 0; }
}
@media (hover: hover) { .ep-card:hover { box-shadow: 0 8px 20px rgba(184,134,11,0.22) !important; border-color: #B8860B !important; transform: translateY(-1px); } }
button:focus-visible, select:focus-visible { outline: 2px solid #B8860B; outline-offset: 2px; }
::selection { background: rgba(184,134,11,0.28); }
.ep-pos-root {
  --staff-page: #0b0f17;
  --staff-card: #131822;
  --staff-subtle: #182030;
  --staff-border: #263042;
  --staff-text: #f8fafc;
  --staff-muted: #94a3b8;
  --staff-input: #0f141e;
  --staff-input-border: #334155;
  --staff-accent: #f97316;
  color: #f8fafc !important;
  background: #0b0f17 !important;
  font-family: "Poppins", Inter, ui-sans-serif, system-ui, sans-serif !important;
  font-size: 15px;
}
.ep-pos-root .ep-billing-layout { flex: 1 1 0; min-height: 0; gap: 12px; background: #0b0f17; }
.ep-pos-root .ep-pos-menu-column { gap: 6px; padding: 8px; border-radius: 14px; background: #131822; }
.ep-pos-root .ep-pos-topbar { min-height: 60px; }
.ep-pos-root .ep-pos-topbar__title strong { font-size: 19px; }
.ep-pos-root .ep-pos-topbar__total { font-variant-numeric: tabular-nums; font-weight: 800; }
.ep-pos-root .ep-pos-filter-row {
  position: sticky;
  top: 0;
  z-index: 6;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 7px;
  padding: 2px 0;
  background: #0b0f17;
}
.ep-pos-root .ep-pos-mode-row { align-items: center; gap: 6px; }
.ep-pos-root .ep-pos-mode-chips .ep-ds-chip { min-height: 35px; padding: 5px 8px; font-size: 13px; }
.ep-pos-root .ep-pos-table-picker { min-height: 35px; height: 35px; }
.ep-pos-root .ep-pos-table-picker select { min-height: 35px; height: 35px; }
.ep-pos-root .ep-pos-menu-tools { flex: 0 0 auto; gap: 5px; }
.ep-pos-root .ep-pos-menu-tools .ep-pos-estimate-button,
.ep-pos-root .ep-pos-menu-tools .ep-pos-fav-button { min-height: 34px; padding: 4px 8px; font-size: 12px; }
.ep-pos-root .ep-pos-menu-grid {
  flex: 1 1 0;
  min-height: 0;
  grid-template-columns: repeat(auto-fill, minmax(136px, 1fr)) !important;
  gap: 8px;
  overflow-y: auto;
}
.ep-pos-root .ep-pos-menu-card {
  position: relative;
  display: flex;
  min-width: 0;
  height: 100px;
  min-height: 96px;
  overflow: hidden;
  border: 1px solid #263042;
  border-radius: 11px;
  background: #131822;
  box-shadow: 0 2px 6px rgba(0,0,0,.18);
  cursor: pointer;
  transition: background .12s ease, border-color .12s ease, transform .12s ease, box-shadow .12s ease;
}
.ep-pos-root .ep-pos-menu-card.is-selected {
  border-color: #f97316;
  background: #182030;
  box-shadow: 0 0 0 1px rgba(249,115,22,.25), 0 2px 6px rgba(0,0,0,.18);
}
.ep-pos-root .ep-pos-menu-card:hover { border-color: #f97316; box-shadow: 0 4px 10px rgba(0,0,0,.3); }
.ep-pos-root .ep-pos-menu-card:active { transform: scale(.985); }
.ep-pos-root .ep-pos-menu-card__content {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 2px;
  width: 100%;
  min-width: 0;
  min-height: 0;
  padding: 5px 6px 4px;
}
.ep-pos-root .ep-pos-menu-card__top-row {
  display: flex;
  flex: 0 0 15px;
  align-items: center;
  justify-content: space-between;
  min-width: 0;
  padding-right: 22px;
}
.ep-pos-root .ep-pos-menu-card__top-row .ep-pos-diet-dot { position: relative; top: auto; left: auto; flex: 0 0 9px; }
.ep-pos-root .ep-pos-menu-card__top-row .ep-pos-favourite {
  position: static;
  flex: 0 0 20px;
  width: 20px;
  height: 18px;
  min-height: 18px !important;
  padding: 0;
  font-size: 12px;
  line-height: 18px;
}
.ep-pos-root .ep-pos-menu-card__name {
  display: -webkit-box;
  flex: 1 1 auto;
  min-height: 2.4rem;
  overflow: hidden;
  padding: 0;
  padding-left: 0;
  padding-right: 0;
  color: #f8fafc;
  font-family: "Plus Jakarta Sans", "Inter", system-ui, sans-serif;
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
  line-height: 1.375;
  text-align: left;
  text-overflow: ellipsis;
  white-space: normal;
  overflow-wrap: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.ep-pos-root .ep-pos-menu-card__bottom { display: flex; align-items: center; justify-content: space-between; gap: 4px; min-width: 0; }
.ep-pos-root .ep-pos-menu-card__price {
  color: #f97316;
  font-family: "Plus Jakarta Sans", "Inter", system-ui, sans-serif;
  font-size: 14px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.ep-pos-root .ep-pos-diet-dot { top: 6px; left: 6px; width: 9px; height: 9px; border-width: 1px; }
.ep-pos-root .ep-pos-menu-card__qty-badge {
  position: absolute;
  top: 3px;
  right: 4px;
  z-index: 3;
  min-width: 20px;
  height: 20px;
  padding: 0 4px;
  border-radius: 10px;
  background: #f97316;
  color: #fff;
  font-size: 11px;
  font-weight: 800;
  line-height: 20px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.ep-pos-root .ep-pos-favourite {
  z-index: 4;
}
.ep-pos-root .ep-pos-collect-pay.is-paid-settle { background: #16845b; color: #fff; box-shadow: 0 5px 14px rgba(22,132,91,.24); }
.ep-pos-root .ep-pos-collect-pay.is-paid-settle:disabled { background: #16845b !important; color: #fff !important; }
.ep-pos-root .ep-pos-place-order.is-paid-settle { background: #16845b; box-shadow: 0 5px 14px rgba(22,132,91,.24); }
.ep-pos-root .ep-pos-menu-card__stepper {
  display: flex;
  width: 76px;
  height: 28px;
  min-height: 28px;
  flex: 0 0 76px;
  align-items: center;
  justify-content: space-between;
  gap: 2px;
  box-sizing: border-box;
  padding: 2px 5px;
  border: 1px solid rgba(249,115,22,.5);
  border-radius: 8px;
  background: #1e2636;
}
.ep-pos-root .ep-pos-menu-card__stepper button { width: 22px; min-width: 22px; min-height: 22px !important; height: 22px; padding: 0; border: 0; background: transparent; color: #fff; font-size: 15px; font-weight: 800; line-height: 1; cursor: pointer; }
.ep-pos-root .ep-pos-menu-card__stepper button:last-child { color: #fb923c; }
.ep-pos-root .ep-pos-menu-card__stepper span { width: 22px; min-width: 22px; min-height: 22px; height: 22px; color: #fff; font-size: 12px !important; font-weight: 900; line-height: 22px; text-align: center; }
.ep-pos-root .ep-pos-stepper { width: 78px; height: 28px; flex: 0 0 78px; }
.ep-pos-root .ep-pos-stepper button { width: 24px; min-width: 24px; min-height: 26px !important; height: 26px; font-size: 15px; }
.ep-pos-root .ep-pos-stepper span,
.ep-pos-root .ep-pos-stepper input { width: 28px; min-height: 26px; height: 26px; font-size: 12px !important; font-weight: 800; font-variant-numeric: tabular-nums; }
.ep-pos-root .ep-pos-mode-row { flex-wrap: wrap; gap: 6px; }
.ep-pos-root .ep-pos-category-card,
.ep-pos-root .ep-pos-estimate-button,
.ep-pos-root .ep-pos-fav-button { min-height: 38px; font-size: 13px; }
.ep-pos-root .ep-pos-diet-chips { flex-wrap: nowrap; gap: 4px; }
.ep-pos-root .ep-pos-diet-chips .ep-ds-chip { min-height: 34px; padding: 4px 7px; font-size: 12px; }
.ep-pos-root .ep-pos-category-card { color: #f8fafc; }
.ep-pos-root .ep-pos-category-card { min-height: 38px; height: 38px; padding: 3px 8px; gap: 5px; font-size: 12px; }
.ep-pos-root .ep-pos-category-card small { display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center; width: auto; min-width: fit-content; height: 17px; padding: 0 8px; border-radius: 999px; box-sizing: border-box; font-size: 9px; }
.ep-pos-root .ep-pos-category-icon { font-size: 14px; }
.ep-pos-root .ep-category-chips.ep-pos-category-row { height: 38px; flex: 0 0 38px; gap: 5px; overflow-x: auto; overflow-y: hidden; scrollbar-width: none; }
.ep-pos-root .ep-category-chips.ep-pos-category-row::-webkit-scrollbar,
.ep-pos-root .ep-pos-favourites::-webkit-scrollbar { display: none; }
.ep-pos-root .ep-pos-search { min-height: 40px; width: 100%; }
.ep-pos-root .ep-pos-search input { min-height: 38px; font-size: 15px; }
.ep-pos-root .ep-pos-favourites { min-height: 40px; height: 40px; flex: 0 0 40px; align-items: center; gap: 5px; padding: 3px 5px; overflow-x: auto; scrollbar-width: none; }
.ep-pos-root .ep-pos-favourites button { min-height: 32px; height: 32px; padding: 3px 8px; font-size: 11px; }
.ep-pos-root .ep-pos-fast-moving { scrollbar-width: none; -ms-overflow-style: none; }
.ep-pos-root .ep-pos-fast-moving::-webkit-scrollbar { display: none; }
.ep-pos-root .ep-pos-order-panel { height: 100%; min-height: 0; flex-basis: 432px; display: flex; flex-direction: column; overflow: hidden; }
.ep-pos-root .ep-pos-order-header,
.ep-pos-root .ep-pos-customer,
.ep-pos-root .ep-pos-address,
.ep-pos-root .ep-pos-order-footer { flex: 0 0 auto; }
.ep-pos-root .ep-pos-order-items { flex: 1 1 45%; min-height: 45%; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; }
.ep-pos-root .ep-pos-order-header strong { font-size: 17px; }
.ep-pos-root .ep-pos-order-header span { font-size: 12px; }
.ep-pos-root .ep-pos-order-header { display: flex; align-items: center; justify-content: space-between; min-height: 30px; height: 30px; padding: 2px 7px; gap: 6px; }
.ep-pos-root .ep-pos-order-header > div:first-child { display: flex; align-items: baseline; gap: 5px; min-width: 0; white-space: nowrap; }
.ep-pos-root .ep-pos-order-header strong { flex: 0 0 auto; font-size: 16px; line-height: 1; }
.ep-pos-root .ep-pos-order-header span { min-width: 0; overflow: hidden; font-size: 10px; line-height: 1; text-overflow: ellipsis; white-space: nowrap; }
.ep-pos-root .ep-pos-order-header span::before { content: "/ "; }
.ep-pos-root .ep-pos-order-header__actions { display: flex; flex: 0 0 auto; align-items: center; gap: 4px; }
.ep-pos-root .ep-pos-order-header__actions button { min-height: 24px; height: 24px; padding: 2px 6px; font-size: 10px; white-space: nowrap; }
.ep-pos-root .ep-pos-customer {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  min-height: 0;
  height: auto;
  padding: 2px 6px;
  position: relative;
  z-index: 5;
  align-items: center;
}
.ep-pos-root .ep-pos-party-picker { position: relative; min-width: 0; width: 100%; }
.ep-pos-root .ep-pos-party-picker__input { padding-right: 42px !important; }
.ep-pos-root .ep-pos-party-due-chip { position: absolute; top: 50%; right: 3px; display: flex; align-items: center; gap: 2px; max-width: 42px; transform: translateY(-50%); border-radius: 8px; padding: 2px 3px; background: #fff0df; color: #a64b0b; font-size: 8px; line-height: 1; white-space: nowrap; }
.ep-pos-root .ep-pos-party-due-chip button { width: 11px; height: 12px; min-height: 12px; padding: 0; border: 0; background: transparent; color: #a64b0b; font-size: 10px; line-height: 1; }
.ep-pos-root .ep-pos-party-dropdown { position: absolute; top: calc(100% + 2px); left: 0; z-index: 30; width: min(300px, calc(100vw - 32px)); max-height: 220px; overflow-y: auto; border: 1px solid #e8dfd3; border-radius: 8px; background: #fff; box-shadow: 0 8px 20px rgba(0,0,0,.2); }
.ep-pos-root .ep-pos-party-dropdown button { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 34px; padding: 6px 9px; border: 0; border-bottom: 1px solid #f1ece5; background: #fff; color: #332f2a; font-size: 11px; text-align: left; }
.ep-pos-root .ep-pos-party-dropdown button:last-child { border-bottom: 0; }
.ep-pos-root .ep-pos-party-dropdown button strong { flex: 0 0 auto; color: #a64b0b; font-variant-numeric: tabular-nums; }
.ep-pos-root .ep-pos-party-new-option { color: #21744a !important; font-weight: 800; }
.ep-pos-root .ep-pos-party-due-row { display: grid; grid-template-columns: minmax(0, 1fr) 80px; gap: 4px; width: 100%; min-height: 32px; }
.ep-pos-root .ep-pos-party-due-row input,
.ep-pos-root .ep-pos-party-due-row select { min-width: 0; width: 100%; height: 32px; min-height: 32px; padding: 2px 6px; font-size: 11px !important; }
.ep-pos-root .ep-pos-party-due-hint { display: flex; align-items: center; justify-content: space-between; min-height: 13px; color: #514638; font-size: 10px; line-height: 13px; }
.ep-pos-root .ep-pos-party-due-hint--error { color: #a33020; }
.ep-pos-root .ep-pos-customer input,
.ep-pos-root .ep-pos-customer select,
.ep-pos-root .ep-pos-customer .ep-pos-address input { width: 100%; min-width: 0; min-height: 28px; height: 28px; padding: 0 5px; color: #332f2a; font-size: 11px; }
.ep-pos-root .ep-pos-customer label { position: static; display: flex; flex-shrink: 0; align-items: center; gap: 3px; min-width: 0; height: auto; font-size: 9px; white-space: nowrap; }
.ep-pos-root .ep-pos-customer label select { flex: 1 1 auto; height: 28px; min-height: 28px; padding: 0 3px; }
.ep-pos-root .ep-pos-customer .ep-pos-address { min-width: 0; }
.ep-pos-root .ep-pos-guest-control { position: static; display: flex; flex-shrink: 0; align-items: center; gap: 3px; min-width: 0; height: auto; color: #5b5146; font-size: 9px; font-weight: 800; white-space: nowrap; }
.ep-pos-root .ep-pos-guest-control > div { display: flex; flex: 1 1 auto; align-items: center; justify-content: space-between; gap: 2px; min-width: 0; min-height: 28px; }
.ep-pos-root .ep-pos-guest-control button { width: 22px; height: 24px; border: 1px solid #e8dfd3; border-radius: 5px; background: #fff8ec; color: #252525; cursor: pointer; font-size: 13px; font-weight: 900; }
.ep-pos-root .ep-pos-guest-control button:disabled { cursor: not-allowed; opacity: .5; }
.ep-pos-root .ep-pos-guest-control input { width: 26px; min-width: 0; height: 24px; min-height: 24px; border: 1px solid #e8dfd3; border-radius: 5px; padding: 0 1px; background: #fff; color: #1f1f1f; font-size: 11px; font-weight: 900; text-align: center; }
.ep-pos-root .ep-pos-guest-control input:disabled { opacity: .7; }
.ep-pos-root .ep-pos-cart-row,
.ep-pos-root .ep-pos-cart-row:not(.no-image) { display: grid; flex: 0 0 auto; min-height: 32px; height: auto; grid-template-columns: minmax(0, 1fr) 68px 76px 22px 24px; grid-template-areas: "info controls price edit remove"; align-items: start; gap: 3px; padding: 4px; overflow: visible; }
.ep-pos-root .ep-pos-cart-row { position: relative; }
.ep-pos-root .ep-pos-cart-image { display: none !important; }
.ep-pos-root .ep-pos-cart-row.no-image .ep-pos-note-input { grid-column: 1 / -1; }
.ep-pos-root .ep-pos-cart-info { grid-area: info; display: flex; align-items: flex-start; min-width: 0; overflow: visible; }
.ep-pos-root .ep-pos-cart-name { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; min-width: 0; overflow: visible; font-size: 11px; white-space: normal; }
.ep-pos-root .ep-pos-cart-title { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.ep-pos-root .ep-pos-new-item { flex: 0 0 auto; padding: 1px 3px; border-radius: 3px; font-size: 8px; line-height: 1; }
.ep-pos-root .ep-pos-note-toggle { flex: 0 0 18px; min-height: 20px; width: 18px; padding: 0; border: 0; background: transparent; color: #a64b0b; font-size: 12px; }
.ep-pos-root .ep-pos-cart-controls { grid-area: controls; min-width: 0; }
.ep-pos-root .ep-pos-cart-controls .ep-pos-stepper { width: 68px; min-height: 26px; height: 26px; flex-basis: 68px; }
.ep-pos-root .ep-pos-cart-controls .ep-pos-stepper button { width: 26px; min-width: 26px; min-height: 26px !important; height: 26px; padding: 0; font-size: 13px; }
.ep-pos-root .ep-pos-cart-controls .ep-pos-stepper input { width: 16px; min-width: 16px; height: 26px !important; min-height: 26px !important; padding: 0; font-size: 11px !important; }
.ep-pos-root .ep-pos-cart-controls .ep-pos-stepper {
  justify-content: space-between;
  border-color: #e5d6c3;
  background: #fff;
}
.ep-pos-root .ep-pos-cart-controls .ep-pos-stepper input {
  color: #1f1f1f !important;
  background: #fff !important;
  font-size: 15px !important;
  font-weight: 800 !important;
}
.ep-pos-root .ep-pos-cart-price { grid-area: price; display: flex; align-items: center; justify-content: flex-end; min-width: 0; overflow: hidden; }
.ep-pos-root .ep-pos-cart-price > strong { color: #332f2a; font-size: 10px; font-weight: 800; overflow: hidden; text-overflow: ellipsis; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.ep-pos-root .ep-pos-cart-edit { grid-area: edit; width: 22px; min-width: 22px; height: 26px; min-height: 26px !important; padding: 0; border: 0; background: transparent; color: #a64b0b; font-size: 12px; }
.ep-pos-root .ep-pos-rate { flex: 0 0 20px; width: 20px; min-height: 24px; padding: 0; border: 0; background: transparent; color: #a64b0b; font-size: 12px; }
.ep-pos-root .ep-pos-remove-item { grid-area: remove; width: 24px; height: 26px; min-height: 26px !important; padding: 0; font-size: 15px; }
.ep-pos-root .ep-pos-note-input { position: static; grid-column: 1 / -1; width: 100%; min-width: 0; height: 26px; min-height: 26px; padding: 2px 5px; border: 1px solid #e8dfd3; border-radius: 4px; background: #fff; font-size: 11px; }
.ep-pos-root .ep-order-extras {
  flex: 0 0 auto;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-template-rows: 40px;
  gap: 5px;
  padding: 2px 0;
  border-color: #eee6dc;
  background: #fff;
}
.ep-pos-root .ep-pos-detail-trigger {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  min-width: 0;
  min-height: 40px;
  padding: 2px 6px;
  border: 1px solid #e8dfd3;
  border-radius: 8px;
  background: #fff;
  color: #332f2a;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.ep-pos-root .ep-pos-detail-trigger strong { max-width: 100%; overflow: hidden; color: #a64b0b; font-size: 10px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
.ep-pos-root .ep-pos-detail-trigger strong span { margin-left: 2px; font-size: 15px; }
.ep-pos-root .ep-pos-advance-control { display: flex; flex-direction: column; justify-content: center; min-width: 0; min-height: 40px; padding: 2px 6px; border: 1px solid #e8dfd3; border-radius: 8px; background: #fff; color: #332f2a; font-size: 10px; font-weight: 700; }
.ep-pos-root .ep-pos-advance-control input { width: 100%; min-width: 0; height: 20px; padding: 0; border: 0; outline: 0; background: transparent; color: #a64b0b; font-size: 11px; font-weight: 800; font-variant-numeric: tabular-nums; }
.ep-pos-root .ep-pos-order-footer { gap: 4px; padding: 4px 8px !important; background: #fff !important; }
.ep-pos-root .ep-pos-payment-summary { display: grid; gap: 3px; }
.ep-pos-root .ep-pos-payment-summary__lines { display: grid; gap: 2px; color: #514638; font-size: 11px; line-height: 1.2; }
.ep-pos-root .ep-pos-payment-summary__lines > div,
.ep-pos-root .ep-pos-payment-summary__total { display: flex; justify-content: space-between; gap: 10px; }
.ep-pos-root .ep-pos-payment-summary__lines > div > span { min-width: 0; overflow-wrap: anywhere; }
.ep-pos-root .ep-pos-payment-summary__lines strong,
.ep-pos-root .ep-pos-payment-summary__total strong,
.ep-pos-root .ep-pos-amount-bar strong { font-variant-numeric: tabular-nums; font-weight: 800; }
.ep-pos-root .ep-pos-payment-summary__total { padding-top: 3px; border-top: 1px solid #eee6dc; color: #332f2a; font-size: 12px; font-weight: 800; }
.ep-pos-root .ep-pos-amount-bar {
  min-height: 44px;
  padding: 0 10px;
  border: 1px solid #edc69f;
  border-radius: 9px;
  background: #fff3e5 !important;
  color: #8f420d;
  font-size: 14px;
}
.ep-pos-root .ep-pos-amount-bar strong { color: #8f420d; font-size: 18px; }
.ep-pos-root .ep-pos-place-order,
.ep-pos-root .ep-pos-collect-pay { min-height: 44px; font-size: 14px; }
.ep-pos-root .ep-pos-collect-pay { width: 100%; margin-top: 2px; padding: 9px 10px; border: 0; border-radius: 9px; background: #f97316; color: #fff; font-weight: 900; cursor: pointer; font-family: inherit; box-shadow: 0 5px 14px rgba(249,115,22,.24); }
.ep-pos-root .ep-pos-validation { display: block; color: #a33020; font-size: 10px; font-weight: 700; }
.ep-pos-root .ep-pos-due-preview,
.ep-pos-root .ep-pos-change { flex: 1 0 auto; color: #514638; font-size: 10px; font-weight: 800; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ep-pos-root .ep-pos-change { color: #26734d; }
.ep-pos-root .ep-pos-place-order:disabled {
  opacity: 1 !important;
  background: #e9e4dc !important;
  color: #514638 !important;
  box-shadow: none !important;
  cursor: not-allowed;
}
.ep-pos-root .ep-pos-collect-pay:disabled { opacity: 1 !important; background: #e9e4dc !important; color: #514638 !important; box-shadow: none !important; }
.ep-pos-root .ep-payment-bar { padding: 7px 10px; border-color: #eee6dc; background: #fff; }
.ep-pos-root .ep-pos-payment-label { color: #332f2a !important; font-size: 14px !important; }
.ep-pos-root .ep-payment-options button { min-height: 44px; border-radius: 9px; font-size: 14px; }
.ep-pos-root .ep-pos-order-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; margin-top: 4px; }
.ep-pos-root .ep-pos-order-actions button { min-width: 0; min-height: 36px; padding: 5px; font-size: 11px; white-space: normal; overflow-wrap: anywhere; }
.ep-pos-root .ep-pos-cancel-order { display: block; margin: 2px auto 0; padding: 4px 8px; border: 0; background: transparent; color: #a33020; font-size: 11px; text-decoration: underline; cursor: pointer; }
.ep-pos-root .ep-payment-inputs { flex-wrap: wrap; margin-bottom: 0; padding: 0; }
.ep-pos-root .ep-payment-inputs input { min-width: 80px; min-height: 34px; border: 1px solid #e8dfd3; border-radius: 7px; background: #fff; color: #332f2a; font-weight: 700; font-variant-numeric: tabular-nums; }
.ep-pos-root .ep-payment-inputs button { min-height: 34px; padding: 4px 7px; border: 1px solid #e8dfd3; border-radius: 7px; background: #fff; color: #332f2a; font-size: 10px; font-weight: 800; cursor: pointer; }
.ep-pos-root .ep-pos-detail-overlay {
  position: fixed;
  inset: 0;
  z-index: 300;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(30, 25, 20, .48);
}
.ep-pos-root .ep-pos-detail-dialog {
  width: min(100%, 420px);
  max-height: 88dvh;
  overflow-y: auto;
  padding: 22px;
  border: 1px solid #e8dfd3;
  border-radius: 18px;
  background: #fff;
  color: #332f2a;
  box-shadow: 0 18px 48px rgba(30, 25, 20, .2);
}
.ep-pos-root .ep-pos-detail-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 16px; }
.ep-pos-root .ep-pos-detail-heading h2 { margin: 0; color: #302c27; font-family: "Poppins", Inter, sans-serif; font-size: 20px; }
.ep-pos-root .ep-pos-detail-close { width: 44px; height: 44px; border: 1px solid #e8dfd3; border-radius: 50%; background: #f8f6f2; color: #514638; font-size: 24px; }
.ep-pos-root .ep-pos-detail-options { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.ep-pos-root .ep-pos-detail-options button,
.ep-pos-root .ep-pos-detail-actions button { min-height: 44px; border: 1px solid #e8dfd3; border-radius: 10px; background: #f7f7f5; color: #332f2a; font-size: 14px; font-weight: 700; }
.ep-pos-root .ep-pos-detail-options button.is-selected,
.ep-pos-root .ep-pos-detail-actions button:last-child { border-color: #e88732; background: #fff0df; color: #a64b0b; }
.ep-pos-root .ep-pos-detail-options button:disabled,
.ep-pos-root .ep-pos-detail-actions button:disabled { opacity: .58; }
.ep-pos-root .ep-pos-detail-field { display: grid; grid-template-columns: 1fr 100px; align-items: center; gap: 12px; margin-top: 12px; color: #514638; font-size: 14px; font-weight: 700; }
.ep-pos-root .ep-pos-detail-field input { width: 100%; min-height: 44px; padding: 0 10px; border: 1px solid #e8dfd3; border-radius: 9px; color: #332f2a; font-size: 16px; }
.ep-pos-root .ep-pos-detail-preview { display: grid; gap: 8px; margin-top: 18px; padding: 14px; border: 1px solid #eee6dc; border-radius: 12px; background: #fffaf3; }
.ep-pos-root .ep-pos-detail-preview > div { display: flex; justify-content: space-between; gap: 10px; color: #514638; font-size: 14px; }
.ep-pos-root .ep-pos-detail-preview strong { color: #332f2a; font-variant-numeric: tabular-nums; }
.ep-pos-root .ep-pos-detail-preview .is-total { padding-top: 8px; border-top: 1px solid #e8dfd3; color: #302c27; font-weight: 700; }
.ep-pos-root .ep-pos-detail-preview .is-total strong { color: #a64b0b; font-size: 17px; }
.ep-pos-root .ep-pos-detail-notice { margin: 12px 0 0; color: #7a5141; font-size: 13px; }
.ep-pos-root .ep-pos-detail-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 16px; }
@media (max-width: 900px) {
  .ep-pos-root .ep-pos-menu-grid { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
}
@media (max-width: 768px) {
  .ep-pos-root .ep-pos-menu-grid { grid-template-columns: repeat(4, minmax(0, 1fr)) !important; }
  .ep-pos-root .ep-pos-order-panel { flex-basis: auto; }
  .ep-pos-root .ep-pos-filter-row { align-items: center; grid-template-columns: minmax(0, 1fr) auto; }
  .ep-pos-root .ep-pos-search { width: 100%; }
  .ep-pos-root .ep-pos-diet-chips { flex-wrap: wrap; }
  .ep-pos-root .ep-pos-diet-chips .ep-ds-chip { min-height: 34px; font-size: 12px; }
  .ep-pos-root .ep-pos-cart-row { grid-template-columns: minmax(0, 1fr) 78px 84px 36px; }
  .ep-pos-root .ep-payment-bar > div { flex-wrap: wrap; }
}
@media (max-width: 600px) {
  .ep-pos-root .ep-pos-menu-grid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 8px; }
  .ep-pos-root .ep-pos-filter-row { grid-template-columns: minmax(0, 1fr); }
  .ep-pos-root .ep-pos-diet-chips { width: 100%; flex-wrap: wrap; }
  .ep-pos-root .ep-pos-menu-card__content { padding-right: 7px; padding-left: 7px; }
  .ep-pos-root .ep-pos-menu-card__price { font-size: 15px; }
  .ep-pos-root .ep-pos-stepper { width: 78px; flex-basis: 78px; }
  .ep-pos-root .ep-pos-stepper button { width: 24px; }
  .ep-pos-root .ep-pos-customer { grid-template-columns: repeat(2, minmax(0, 1fr)); height: auto; min-height: 0; max-height: none; align-items: center; }
  .ep-pos-root .ep-pos-customer label { grid-column: auto; display: grid; grid-template-columns: 52px minmax(0, 1fr); align-items: center; }
  .ep-pos-root .ep-pos-customer label select { min-height: 44px; height: 44px; }
  .ep-pos-root .ep-pos-customer .ep-pos-address { grid-column: 1 / -1; }
  .ep-pos-root .ep-pos-cart-row,
  .ep-pos-root .ep-pos-cart-row:not(.no-image) {
    min-height: 0;
    max-height: none;
    grid-template-columns: minmax(0, 1fr) 78px 84px 22px 24px;
    grid-template-areas: "info info info info info" ". controls price edit remove";
    grid-template-rows: auto auto;
    align-items: center;
    row-gap: 5px;
  }
  .ep-pos-root .ep-pos-cart-name { align-items: flex-start; }
  .ep-pos-root .ep-pos-cart-controls .ep-pos-stepper { width: 78px; flex-basis: 78px; }
  .ep-pos-root .ep-pos-note-input { position: static; grid-column: 1 / -1; width: 100%; }
  .ep-pos-root .ep-pos-detail-overlay { align-items: flex-end; padding: 0; }
  .ep-pos-root .ep-pos-detail-dialog { width: 100%; max-height: 92dvh; padding: 20px 18px calc(20px + env(safe-area-inset-bottom)); border-radius: 20px 20px 0 0; }
  .ep-pos-root .ep-pos-order-footer { max-height: none; overflow: visible; }
  .ep-pos-root .ep-payment-options { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 4px; }
  .ep-pos-root .ep-payment-options button { padding: 4px 2px; font-size: 13px; }
}
@media (min-width: 769px) {
  .ep-pos-root .ep-pos-order-panel { flex-basis: 500px; }
}
.ep-pos-root .ep-pos-order-footer { display: flex !important; flex: 0 0 auto !important; flex-shrink: 0 !important; flex-direction: column !important; align-items: stretch; gap: 4px; max-height: 55dvh; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; }
.ep-pos-root .ep-pos-order-middle { display: flex; flex: 1 1 0%; flex-direction: column; min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; }
.ep-pos-root .ep-pos-order-items { display: flex; flex: 1 0 auto; flex-direction: column; gap: 6px; min-height: 180px; max-height: none; overflow: visible; padding: 4px 4px 8px; }
.ep-pos-root .ep-pos-order-items > .ep-pos-items-heading { flex: 0 0 auto; }
.ep-pos-root .ep-pos-billing-rates { display: grid; flex: 0 0 34px; min-height: 34px; grid-template-columns: repeat(3, minmax(0, 1fr)); grid-template-rows: 34px; gap: 3px; padding: 0; border: 0; }
.ep-pos-root .ep-pos-detail-trigger,
.ep-pos-root .ep-pos-advance-control { min-width: 0; min-height: 34px; height: 34px; overflow: hidden; padding: 2px 5px; }
.ep-pos-root .ep-pos-detail-trigger { min-height: 34px; height: 34px; gap: 0; }
.ep-pos-root .ep-pos-detail-trigger > span,
.ep-pos-root .ep-pos-advance-control > span { max-width: 100%; overflow: hidden; font-size: 9px; line-height: 1; text-overflow: ellipsis; white-space: nowrap; }
.ep-pos-root .ep-pos-detail-trigger strong { max-width: 100%; overflow: hidden; font-size: 9px; line-height: 1; text-overflow: ellipsis; white-space: nowrap; }
.ep-pos-root .ep-pos-advance-control input { min-width: 0; height: 17px; font-size: 10px; line-height: 1; }
.ep-pos-root .ep-pos-order-footer { flex-shrink: 0 !important; gap: 2px; max-height: 55dvh; overflow-x: hidden; overflow-y: auto; padding: 2px 6px calc(env(safe-area-inset-bottom) + 8px) !important; box-sizing: border-box; }
.ep-pos-root .ep-pos-payment-summary { display: grid; gap: 0; width: 100%; min-width: 0; }
.ep-pos-root .ep-pos-payment-summary__lines { display: grid; gap: 0; min-width: 0; color: #514638; font-size: 9px; line-height: 10px; }
.ep-pos-root .ep-pos-summary-pair { display: grid !important; grid-template-columns: repeat(auto-fit, minmax(70px, 1fr)); gap: 1px 3px; min-width: 0; }
.ep-pos-root .ep-pos-summary-pair > span { display: flex; justify-content: space-between; gap: 2px; min-width: 0; overflow: hidden; font-size: 8px; line-height: 10px; white-space: nowrap; }
.ep-pos-root .ep-pos-summary-pair > span strong { min-width: 0; overflow: hidden; font-size: 8px; line-height: 10px; text-overflow: ellipsis; white-space: nowrap; }
.ep-pos-root .ep-pos-payment-summary__total { display: none !important; }
.ep-pos-root .ep-pos-payment-summary__advance { display: flex; justify-content: space-between; gap: 4px; padding: 0; color: #514638; font-size: 9px; line-height: 10px; }
.ep-pos-root .ep-pos-payment-summary__advance strong { color: #332f2a; font-variant-numeric: tabular-nums; }
.ep-pos-root .ep-pos-amount-bar { width: 100%; min-height: 38px; height: 38px; margin: 0; padding: 0 8px; box-sizing: border-box; font-size: 12px; }
.ep-pos-root .ep-pos-amount-bar strong { font-size: 15px; }
.ep-pos-root .ep-pos-payment-controls { display: flex; flex-direction: column; gap: 0; width: 100%; min-width: 0; }
.ep-pos-root .ep-payment-bar { flex: 0 0 32px; height: 32px; padding: 0; border: 0; }
.ep-pos-root .ep-payment-bar > div { display: flex !important; height: 32px; align-items: center; gap: 0 !important; }
.ep-pos-root .ep-pos-payment-label { display: none !important; }
.ep-pos-root .ep-payment-options { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 3px; width: 100%; min-width: 0; }
.ep-pos-root .ep-payment-options button { min-width: 0; min-height: 32px; height: 32px; padding: 1px 2px; font-size: 11px; line-height: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ep-pos-root .ep-payment-inputs { display: flex; flex-wrap: nowrap; align-items: center; width: 100%; min-width: 0; height: 32px; gap: 3px; margin: 0; padding: 0; }
.ep-pos-root .ep-payment-inputs input { flex: 1 1 0; width: auto; min-width: 0; min-height: 32px; height: 32px; padding: 2px 5px; font-size: 11px; }
.ep-pos-root .ep-payment-inputs button { flex: 0 0 auto; min-width: 34px; min-height: 28px; height: 28px; padding: 2px 4px; font-size: 9px; white-space: nowrap; }
.ep-pos-root .ep-pos-cash-inputs { display: grid; grid-template-columns: minmax(120px, 1fr) repeat(4, minmax(28px, auto)) auto; gap: 3px; }
.ep-pos-root .ep-pos-cash-inputs input { min-width: 0; }
.ep-pos-root .ep-pos-cash-inputs .ep-pos-change { position: static; padding: 0 2px; font-size: 9px; }
.ep-pos-root .ep-pos-validation { display: block; font-size: 11px; line-height: 12px; }
.ep-pos-root .ep-pos-cash-feedback { display: flex; align-items: center; min-height: 13px; height: 13px; font-size: 11px; line-height: 13px; }
.ep-pos-root .ep-pos-cash-feedback--error { color: #a33020; }
.ep-pos-root .ep-pos-cash-feedback--settle { color: #9a5c00; }
.ep-pos-root .ep-pos-primary-actions { position: relative; display: flex; flex-direction: column; gap: 0; width: 100%; min-width: 0; }
.ep-pos-root .ep-pos-primary-actions .ep-pos-collect-pay,
.ep-pos-root .ep-pos-primary-actions .ep-pos-place-order { min-height: 42px; height: 42px; margin: 0; padding: 4px 8px; font-size: 13px; }
.ep-pos-root .ep-pos-order-actions { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 3px; margin-top: 0; }
.ep-pos-root .ep-pos-order-actions button { min-width: 0; min-height: 30px; height: 30px; padding: 2px 3px; font-size: 11px; line-height: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ep-pos-root .ep-pos-cancel-order { align-self: center; min-height: 20px; height: 20px; margin: 0; padding: 0 5px; font-size: 10px; line-height: 20px; }
.ep-pos-root .ep-pos-items-heading { display: grid !important; grid-template-columns: minmax(0, 1fr) 68px 76px 22px 24px; align-items: center; gap: 3px; height: 16px; min-height: 16px; padding: 1px 4px !important; font-size: 8px !important; line-height: 12px; }
.ep-pos-root .ep-pos-items-heading > :nth-child(2) { width: auto !important; text-align: center !important; }
.ep-pos-root .ep-pos-items-heading > :nth-child(3) { width: auto !important; text-align: right !important; }
.ep-pos-root .ep-pos-order-header,
.ep-pos-root .ep-pos-customer { flex: 0 0 auto; }
.ep-pos-root .ep-pos-order-header { min-height: 30px; max-height: 30px; }
.ep-pos-root .ep-pos-customer { min-height: 0; max-height: none; height: auto; }
.ep-pos-root .ep-pos-cart-row,
.ep-pos-root .ep-pos-cart-row:not(.no-image) { min-height: 32px; max-height: none; height: auto; }
.ep-pos-root .ep-pos-cart-controls .ep-pos-stepper,
.ep-pos-root .ep-pos-cart-controls .ep-pos-stepper button,
.ep-pos-root .ep-pos-cart-controls .ep-pos-stepper input { min-height: 26px !important; height: 26px !important; }
@media (min-width: 769px) {
  .ep-pos-root .ep-pos-order-panel { flex-basis: 500px; }
}
.ep-shell {
  --staff-page: #F1F5F9;
  --staff-card: #FFFFFF;
  --staff-subtle: #F8FAFC;
  --staff-border: #E2E8F0;
  --staff-text: #0F172A;
  --staff-muted: #475569;
  --staff-input: #FFFFFF;
  --staff-input-border: #CBD5E1;
  --staff-accent: #F97316;
  min-width: 0;
  overflow-x: hidden;
}
.ep-shell[data-command-theme="dark"] {
  --staff-page: #0B0F17;
  --staff-card: #151B26;
  --staff-subtle: #1C2433;
  --staff-border: #293346;
  --staff-text: #F8FAFC;
  --staff-muted: #94A3B8;
  --staff-input: #0F141E;
  --staff-input-border: #334155;
}
.ep-shell .ep-topbar { min-height: 48px; padding: 5px 12px !important; background: #0F172A !important; box-shadow: 0 2px 12px rgba(2,6,23,.32) !important; }
.ep-shell .ep-topbar button { min-height: 32px; }
.ep-shell .ep-tabs { min-height: 40px; padding: 0 8px !important; gap: 3px; background: #111827 !important; }
.ep-shell .ep-tabs button { padding: 8px 10px !important; border-bottom-width: 2px !important; font-size: 11px !important; }
.ep-shell .ep-content { min-width: 0; padding: 8px !important; }
.ep-shell .ep-sidebar { background: var(--staff-card) !important; border-color: var(--staff-border) !important; }
.ep-shell .ep-topbar .ep-pos-order-header__title { flex: 0 1 auto; min-width: max-content; }
.ep-shell .ep-topbar .ep-pos-order-header__title > div:first-child { overflow: visible !important; text-overflow: clip !important; }
.ep-pos-root { background: var(--staff-page) !important; color: var(--staff-text) !important; font-family: Inter, ui-sans-serif, system-ui, sans-serif !important; }
.ep-pos-root .ep-pos-topbar { min-height: 42px; padding: 5px 9px; background: #0F172A; box-shadow: 0 2px 12px rgba(2,6,23,.3); }
.ep-pos-root .ep-pos-topbar__title strong { font-size: 14px; }
.ep-pos-root .ep-billing-layout { gap: 7px; padding: 6px; background: var(--staff-page); }
.ep-pos-root .ep-pos-menu-column { flex: 1 1 68%; min-width: 0; gap: 6px; padding: 7px; border: 1px solid var(--staff-border); border-radius: 12px; background: var(--staff-card); }
.ep-pos-root .ep-pos-order-panel { flex: 0 0 32%; width: 32% !important; min-width: 320px; border-color: var(--staff-border) !important; border-radius: 12px !important; background: var(--staff-card) !important; color: var(--staff-text) !important; }
.ep-pos-root .ep-pos-workspace { display: flex; flex: 1 1 auto; min-height: 0; min-width: 0; gap: 7px; overflow: hidden; }
.ep-pos-root .ep-pos-category-sidebar { display: flex; flex: 0 0 142px; flex-direction: column; min-width: 0; min-height: 0; gap: 6px; overflow: hidden; padding: 6px; border: 1px solid var(--staff-border); border-radius: 10px; background: var(--staff-subtle); }
.ep-pos-root .ep-pos-workspace .ep-pos-diet-chips { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px; }
.ep-pos-root .ep-pos-workspace .ep-pos-diet-chips button { min-width: 0; min-height: 28px; padding: 3px 4px; font-size: 10px; }
.ep-pos-root .ep-pos-category-row { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; gap: 3px; overflow-x: hidden; overflow-y: auto; padding: 0; }
.ep-pos-root .ep-pos-sidebar-tabs { display: grid; flex: 0 0 auto; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px; }
.ep-pos-root .ep-pos-sidebar-tabs button { min-width: 0; min-height: 27px; padding: 3px 4px; border: 1px solid var(--staff-border); border-radius: 7px; background: var(--staff-card); color: var(--staff-muted); font-size: 9px; font-weight: 800; cursor: pointer; }
.ep-pos-root .ep-pos-sidebar-tabs button[aria-pressed="true"] { border-color: #F97316; background: rgba(249,115,22,.14); color: var(--staff-accent); }
.ep-pos-root .ep-pos-sidebar-panel { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; overflow: hidden; }
.ep-pos-root .ep-pos-category-list { flex: 1 1 auto; min-height: 0; }
.ep-pos-root .ep-pos-category-count { box-sizing: border-box; padding: 0 8px; min-width: fit-content; border-radius: 999px; }
.ep-pos-root .ep-pos-sidebar-tables { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; gap: 5px; }
.ep-pos-root .ep-pos-sidebar-cabins { display: grid; flex: 0 0 auto; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px; }
.ep-pos-root .ep-pos-sidebar-cabins button { min-width: 0; min-height: 24px; padding: 2px 3px; overflow: hidden; border: 1px solid var(--staff-border); border-radius: 6px; background: var(--staff-card); color: var(--staff-text); font-size: 8px; font-weight: 800; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.ep-pos-root .ep-pos-sidebar-table-grid { display: grid; flex: 1 1 auto; grid-template-columns: repeat(2, minmax(0, 1fr)); align-content: start; min-height: 0; gap: 4px; overflow-x: hidden; overflow-y: auto; padding: 1px 2px 3px 0; }
.ep-pos-root .ep-pos-sidebar-table-grid .ep-pos-quick-table { position: relative; display: flex; width: 100%; min-width: 0; height: 42px; min-height: 42px; flex: 0 0 auto; flex-direction: column; align-items: flex-start; justify-content: center; gap: 1px; padding: 3px 4px; overflow: hidden; border: 1px solid #285A3D; border-radius: 8px; background: #123523; color: #E7F7EC; text-align: left; cursor: pointer; }
.ep-pos-root .ep-pos-sidebar-table-grid .ep-pos-quick-table.is-occupied { border-color: #9B6A1C; background: #3A2B12; color: #FFF2D6; }
.ep-pos-root .ep-pos-sidebar-table-grid .ep-pos-quick-table.is-active { box-shadow: 0 0 0 2px #F97316; }
.ep-pos-root .ep-pos-sidebar-table-grid .ep-pos-quick-table:disabled { opacity: .58; cursor: not-allowed; }
.ep-pos-root .ep-pos-sidebar-table-grid .ep-pos-quick-table strong { font-size: 9px; }
.ep-pos-root .ep-pos-sidebar-table-grid .ep-pos-quick-table span { color: #C6D5C9; font-size: 7px; }
.ep-pos-root .ep-pos-sidebar-table-grid .ep-pos-quick-table.is-occupied span { color: #F2CC81; }
.ep-pos-root .ep-pos-category-card { justify-content: flex-start; min-height: 28px; height: auto; padding: 4px 6px; border-radius: 6px; font-size: 10px; text-align: left; }
.ep-pos-root .ep-pos-category-card small { margin-left: auto; }
.ep-pos-root .ep-pos-card-size { display: grid; flex: 0 0 auto; gap: 3px; padding-top: 5px; border-top: 1px solid var(--staff-border); color: var(--staff-muted); font-size: 9px; font-weight: 800; }
.ep-pos-root .ep-pos-card-size.pb-16 { padding-bottom: 16px; }
.ep-pos-root .ep-pos-card-size input { width: 100%; height: 15px; accent-color: #F97316; }
.ep-pos-root .ep-pos-menu-main { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; min-height: 0; gap: 5px; overflow: hidden; }
.ep-pos-root .ep-pos-filter-row { position: static; grid-template-columns: minmax(0, 1fr); gap: 4px; padding: 0; background: transparent; }
.ep-pos-root .ep-pos-menu-grid { flex: 1 1 auto; grid-template-columns: repeat(5, minmax(0, 1fr)) !important; gap: 5px; overflow-y: auto; }
.ep-pos-root .ep-pos-menu-card { height: 90px; min-height: 86px; border-width: 1px; border-left: 3px solid #14804A; border-radius: 9px; background: var(--staff-card); box-shadow: none; }
.ep-pos-root .ep-pos-menu-card:has(.ep-pos-diet-dot--non-veg), .ep-pos-root .ep-pos-menu-card:has(.ep-pos-diet-dot--egg) { border-left-color: #B44343; }
.ep-pos-root .ep-pos-menu-card.is-selected { border-color: #F97316; border-left-color: #F97316; background: var(--staff-subtle); box-shadow: 0 0 0 1px rgba(249,115,22,.15); }
.ep-pos-root .ep-pos-menu-card__content { padding: 4px 6px; }
.ep-pos-root .ep-pos-menu-card__name { color: var(--staff-text); font-size: 11px; line-height: 1.2; }
.ep-pos-root .ep-pos-menu-card__price { color: var(--staff-accent); font-size: 12px; }
.ep-pos-root .ep-pos-diet-dot { top: 5px; left: 5px; }
.ep-pos-root .ep-pos-stepper { width: 64px; flex-basis: 64px; height: 23px; }
.ep-pos-root .ep-pos-menu-card__stepper button { width: 20px; min-width: 20px; min-height: 21px !important; height: 21px; }
.ep-pos-root .ep-pos-menu-card__stepper span { width: 22px; min-height: 21px; height: 21px; }
.ep-pos-root .ep-pos-card-size-m .ep-pos-menu-grid { grid-template-columns: repeat(4, minmax(0, 1fr)) !important; }
.ep-pos-root .ep-pos-card-size-m .ep-pos-menu-card { height: 108px; min-height: 104px; }
.ep-pos-root .ep-pos-card-size-l .ep-pos-menu-grid { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
.ep-pos-root .ep-pos-card-size-l .ep-pos-menu-card { height: 112px; min-height: 108px; }
.ep-pos-root .ep-pos-order-header { background: var(--staff-card) !important; color: var(--staff-text) !important; }
.ep-pos-root .ep-pos-order-header strong { color: var(--staff-text) !important; }
.ep-pos-root .ep-pos-items-heading { background: var(--staff-subtle) !important; color: var(--staff-muted) !important; }
.ep-pos-root .ep-pos-cart-row { border-bottom-color: var(--staff-border) !important; }
.ep-pos-root .ep-pos-cart-title { color: var(--staff-text) !important; }
.ep-pos-root .ep-pos-cart-price { color: var(--staff-accent) !important; }
.ep-pos-root .ep-pos-order-footer { background: var(--staff-card) !important; border-color: var(--staff-border) !important; color: var(--staff-text) !important; }
.ep-pos-root .ep-pos-amount-bar { background: #0F172A !important; color: #F8FAFC !important; }
.ep-pos-root .ep-pos-amount-bar strong { color: #F97316 !important; }
.ep-pos-root .ep-pos-payment-controls,
.ep-pos-root .ep-payment-bar { background: #131822 !important; color: #f8fafc !important; border-color: #263042 !important; }
.ep-pos-root .ep-pos-advance-control { border-color: #263042; background: #131822; color: #f8fafc; }
.ep-pos-root .ep-pos-payment-controls .ep-payment-options button { border-color: #263042 !important; background: #1e2636 !important; color: #f8fafc !important; }
.ep-pos-root .ep-pos-payment-controls .ep-payment-options button[aria-pressed="true"] { border-color: #f97316 !important; background: #392116 !important; color: #fb923c !important; }
.ep-pos-root .ep-pos-payment-inputs input,
.ep-pos-root .ep-pos-advance-control input { border-color: #334155 !important; background: #0f141e !important; color: #f8fafc !important; }
.ep-pos-root .ep-pos-collect-pay { color: #fff; }
.ep-pos-root .ep-pos-collect-pay.is-paid-settle { color: #fff; }
.ep-pos-root .ep-pos-detail-overlay { backdrop-filter: blur(6px); background: rgba(0,0,0,.58); }
.ep-pos-root .ep-pos-detail-dialog { border-color: rgba(212,175,55,.25); border-radius: 16px; }
.ep-shell input:not([type="checkbox"]):not([type="radio"]):not([type="range"]),
.ep-shell textarea,
.ep-shell select {
  background-color: var(--staff-input) !important;
  border-color: var(--staff-input-border) !important;
  color: var(--staff-text) !important;
}
.ep-shell input::placeholder,
.ep-shell textarea::placeholder { color: var(--staff-muted) !important; opacity: .85; }
.ep-shell input:focus,
.ep-shell textarea:focus,
.ep-shell select:focus { border-color: var(--staff-accent) !important; box-shadow: 0 0 0 3px rgba(249,115,22,.18) !important; }
.ep-shell .ep-floor__header,
.ep-shell .ep-floor__map,
.ep-shell .ep-floor-table,
.ep-shell .ep-floor-layout-editor { background: var(--staff-card) !important; color: var(--staff-text) !important; border-color: var(--staff-border) !important; }
.ep-shell .ep-floor__map-heading,
.ep-shell .ep-floor__map-heading h3,
.ep-shell .ep-floor-table__top strong { color: var(--staff-text) !important; }
.ep-shell .ep-floor__metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.ep-shell .ep-floor__metrics > * { min-width: 0; min-height: 78px; padding: 10px !important; border: 1px solid var(--staff-border) !important; border-radius: 12px !important; background: var(--staff-card) !important; color: var(--staff-text) !important; }
.ep-shell .ep-floor__table-grid { min-width: 0; }
.ep-shell .ep-floor-table__top { min-width: 0; flex-direction: column; align-items: flex-start; gap: 5px; }
.ep-shell .ep-floor-table__top strong { display: block; width: 100%; max-width: 100%; min-width: 0; overflow: visible; text-overflow: clip; white-space: normal; overflow-wrap: anywhere; }
.ep-shell .ep-floor__chips button,
.ep-shell .ep-floor__status-filters button { border-color: var(--staff-border) !important; }
.ep-pos-root .ep-pos-customer { background: var(--staff-card) !important; color: var(--staff-text) !important; border-color: var(--staff-border) !important; }
.ep-pos-root .ep-pos-customer input,
.ep-pos-root .ep-pos-customer select,
.ep-pos-root .ep-pos-customer .ep-pos-address input,
.ep-pos-root .ep-pos-note-input,
.ep-pos-root .ep-pos-advance-control input,
.ep-pos-root .ep-pos-cash-inputs input,
.ep-pos-root .ep-pos-detail-field input {
  background: var(--staff-input) !important;
  border-color: var(--staff-input-border) !important;
  color: var(--staff-text) !important;
}
.ep-pos-root .ep-pos-customer label,
.ep-pos-root .ep-pos-guest-control,
.ep-pos-root .ep-pos-payment-summary__lines,
.ep-pos-root .ep-pos-payment-summary__advance,
.ep-pos-root .ep-pos-payment-summary__total { color: var(--staff-muted) !important; }
.ep-pos-root .ep-pos-payment-summary__lines strong,
.ep-pos-root .ep-pos-payment-summary__advance strong,
.ep-pos-root .ep-pos-payment-summary__total strong { color: var(--staff-text) !important; }
.ep-pos-root .ep-pos-payment-summary__total { border-color: var(--staff-border) !important; }
.ep-pos-root .ep-pos-mode-chips button,
.ep-pos-root .ep-pos-diet-chips button,
.ep-pos-root .ep-pos-menu-tools button,
.ep-pos-root .ep-pos-order-header__actions button,
.ep-pos-root .ep-payment-options button,
.ep-pos-root .ep-payment-inputs button,
.ep-pos-root .ep-pos-order-actions button {
  border-color: var(--staff-border) !important;
}
.ep-pos-root .ep-pos-detail-dialog,
.ep-pos-root .ep-pos-detail-preview { background: var(--staff-card) !important; color: var(--staff-text) !important; border-color: var(--staff-border) !important; }
.ep-pos-root .ep-pos-detail-heading h2,
.ep-pos-root .ep-pos-detail-field,
.ep-pos-root .ep-pos-detail-preview > div { color: var(--staff-text) !important; }
.ep-shell[data-command-theme="light"] .ep-pos-root .ep-pos-menu-card__price { color: #C2410C !important; }
.ep-shell[data-command-theme="dark"] .ep-pos-root .ep-pos-menu-card__price { color: #F97316 !important; }
.ep-shell[data-command-theme="dark"] .ep-pos-root .ep-pos-diet-chips .ep-ds-chip,
.ep-shell[data-command-theme="dark"] .ep-pos-root .ep-pos-mode-chips .ep-ds-chip,
.ep-shell[data-command-theme="dark"] .ep-pos-root .ep-pos-category-card { background: var(--staff-subtle) !important; color: var(--staff-text) !important; }
.ep-shell[data-command-theme="light"] .ep-pos-root .ep-pos-diet-chips .ep-ds-chip,
.ep-shell[data-command-theme="light"] .ep-pos-root .ep-pos-mode-chips .ep-ds-chip,
.ep-shell[data-command-theme="light"] .ep-pos-root .ep-pos-category-card { background: var(--staff-card) !important; color: var(--staff-text) !important; }
.ep-shell[data-command-theme="dark"] .ep-pos-root .ep-pos-order-header,
.ep-shell[data-command-theme="dark"] .ep-pos-root .ep-pos-order-items { background: var(--staff-card) !important; }
.ep-shell[data-command-theme="light"] .ep-pos-root .ep-pos-order-header,
.ep-shell[data-command-theme="light"] .ep-pos-root .ep-pos-order-items { background: var(--staff-card) !important; }
@media (max-width: 1100px) and (min-width: 769px) {
  .ep-pos-root .ep-pos-menu-grid { grid-template-columns: repeat(4, minmax(0, 1fr)) !important; }
  .ep-pos-root .ep-pos-order-panel { flex-basis: 38%; width: 38% !important; min-width: 300px; }
  .ep-pos-root .ep-pos-category-sidebar { flex-basis: 122px; }
}
@media (max-width: 768px) {
  .ep-shell .ep-tabs { min-height: 38px; }
  .ep-shell .ep-topbar { min-height: 42px; padding: 4px 6px !important; gap: 4px !important; }
  .ep-shell .ep-topbar > div:first-child { gap: 5px !important; }
  .ep-shell .ep-topbar > div:first-child > button { width: 30px !important; height: 30px !important; }
  .ep-shell .ep-topbar .ep-pos-order-header__title { min-width: max-content; }
  .ep-shell .ep-topbar .ep-pos-order-header__title > div:first-child { font-size: 13px !important; }
  .ep-shell .ep-topbar .ep-topbar__actions { gap: 3px !important; }
  .ep-shell .ep-topbar .ep-topbar__actions button { min-height: 29px; padding: 4px 6px !important; font-size: 10px !important; }
  .ep-shell .ep-topbar .ep-topbar__actions button[title="Sound"],
  .ep-shell .ep-topbar .ep-topbar__actions button[title^="View:"] { width: 28px !important; height: 28px !important; padding: 2px !important; }
  .ep-shell .ep-tabs { overflow-x: auto !important; overflow-y: hidden; white-space: nowrap; padding: 0 10px !important; scroll-behavior: smooth; -webkit-overflow-scrolling: touch; }
  .ep-shell .ep-tabs > button { flex: 0 0 auto; white-space: nowrap; }
  .ep-shell .ep-content { overflow-x: hidden; padding: 6px !important; }
  .ep-shell .ep-floor__metrics { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px; }
  .ep-shell .ep-floor__metrics > * { min-height: 64px; padding: 7px !important; font-size: 11px !important; }
  .ep-shell .ep-floor__table-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; }
  .ep-shell .ep-floor-table { min-width: 0; padding: 9px !important; }
  .ep-shell .ep-floor-table__top { gap: 4px; }
  .ep-shell .ep-floor-table__top strong { font-size: 12px; }
  .ep-shell .ep-floor-table__top .ep-ds-badge,
  .ep-shell .ep-floor-table__top > span { flex: 0 0 auto; font-size: 9px !important; }
  .ep-pos-root .ep-billing-layout { padding: 5px; }
  .ep-pos-root .ep-pos-menu-column { width: 100%; flex: 1 1 auto; }
  .ep-pos-root .ep-pos-workspace { flex-direction: column; gap: 5px; }
  .ep-pos-root .ep-pos-category-sidebar { flex: 0 0 auto; gap: 4px; padding: 4px; }
  .ep-pos-root .ep-pos-workspace .ep-pos-diet-chips { display: flex; flex-wrap: nowrap; overflow-x: auto; }
  .ep-pos-root .ep-pos-category-row { flex: 0 0 auto; flex-direction: row; max-height: 34px; overflow-x: auto; overflow-y: hidden; }
  .ep-pos-root .ep-pos-category-card { flex: 0 0 auto; min-height: 28px; height: 28px; }
  .ep-pos-root .ep-pos-card-size { grid-template-columns: auto minmax(80px, 1fr); align-items: center; padding-top: 2px; }
  .ep-pos-root .ep-pos-menu-main { flex: 1 1 0; }
  .ep-pos-root .ep-pos-menu-grid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 6px; }
  .ep-pos-root .ep-pos-menu-card { height: 68px; min-height: 62px; }
  .ep-pos-root .ep-pos-card-size-m .ep-pos-menu-grid { grid-template-columns: repeat(4, minmax(0, 1fr)) !important; }
  .ep-pos-root .ep-pos-card-size-l .ep-pos-menu-grid { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
  .ep-pos-root .ep-pos-order-panel { min-width: 0; width: 100% !important; }
  .ep-pos-root.ep-billing-tab-order .ep-billing-layout,
  .ep-pos-root.ep-billing-tab-payment .ep-billing-layout { flex: 1 1 auto; height: auto; overflow-x: hidden !important; overflow-y: auto !important; }
  .ep-pos-root.ep-billing-tab-order .ep-pos-order-panel,
  .ep-pos-root.ep-billing-tab-payment .ep-pos-order-panel { height: auto !important; min-height: 0; overflow: visible; flex: 0 0 auto; }
  .ep-pos-root.ep-billing-tab-order .ep-pos-order-middle,
  .ep-pos-root.ep-billing-tab-payment .ep-pos-order-middle { flex: 0 0 auto; min-height: 0; max-height: none; overflow: visible !important; }
  .ep-pos-root.ep-billing-tab-order .ep-pos-order-items,
  .ep-pos-root.ep-billing-tab-payment .ep-pos-order-items { flex: 0 0 auto; min-height: 180px; max-height: none; overflow: visible !important; }
  .ep-pos-root.ep-billing-tab-order .ep-pos-order-footer,
  .ep-pos-root.ep-billing-tab-payment .ep-pos-order-footer { flex: 0 0 auto !important; max-height: none; overflow: visible; }
  .ep-pos-root .ep-pos-order-header { min-height: 38px; max-height: none; }
  .ep-pos-root .ep-pos-customer { grid-template-columns: repeat(2, minmax(0, 1fr)); height: auto; max-height: none; }
  .ep-pos-root .ep-pos-items-heading { grid-template-columns: minmax(0, 1fr) 56px 66px 20px 20px; font-size: 9px !important; }
  .ep-pos-root .ep-pos-cart-row,
  .ep-pos-root .ep-pos-cart-row:not(.no-image) { grid-template-columns: minmax(0, 1fr) 62px 72px 20px 20px; grid-template-areas: "info info info info info" ". controls price edit remove"; }
  .ep-pos-root .ep-pos-cart-controls .ep-pos-stepper { width: 62px; flex-basis: 62px; }
  .ep-pos-root .ep-pos-cart-controls .ep-pos-stepper button { width: 19px; min-width: 19px; }
  .ep-pos-root .ep-pos-cart-controls .ep-pos-stepper input { width: 22px; min-width: 22px; }
  .ep-pos-root .ep-pos-cart-price { min-width: 0 !important; font-size: 11px !important; }
  .ep-pos-root .ep-pos-detail-options { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
.ep-shell[data-command-theme="light"] { background: var(--staff-page) !important; color: var(--staff-text) !important; }
.ep-shell[data-command-theme="dark"] { background: var(--staff-page) !important; color: var(--staff-text) !important; }
.ep-shell[data-command-theme="light"] .ep-topbar { background: #0F172A !important; color: #F8FAFC !important; box-shadow: 0 1px 8px rgba(15,23,42,.2) !important; }
.ep-shell[data-command-theme="light"] .ep-topbar button { color: #F8FAFC !important; background: rgba(255,255,255,.12) !important; }
.ep-shell[data-command-theme="light"] .ep-tabs,
.ep-shell[data-command-theme="dark"] .ep-tabs { background: var(--staff-card) !important; border-color: var(--staff-border) !important; }
.ep-shell[data-command-theme="light"] .ep-content,
.ep-shell[data-command-theme="dark"] .ep-content { background: var(--staff-page) !important; }
.ep-shell[data-command-theme="dark"] .ep-topbar { background: #0F172A !important; color: #F8FAFC !important; }
.ep-shell[data-command-theme="dark"] .ep-topbar button { color: #F8FAFC !important; }
.ep-shell[data-command-theme="light"] .ep-pos-root,
.ep-shell[data-command-theme="dark"] .ep-pos-root { background: var(--staff-page) !important; color: var(--staff-text) !important; }
.ep-shell[data-command-theme="light"] .ep-pos-root .ep-pos-menu-column,
.ep-shell[data-command-theme="dark"] .ep-pos-root .ep-pos-menu-column,
.ep-shell[data-command-theme="light"] .ep-pos-root .ep-pos-order-panel,
.ep-shell[data-command-theme="dark"] .ep-pos-root .ep-pos-order-panel { background: var(--staff-card) !important; color: var(--staff-text) !important; }
.ep-shell[data-command-theme="light"] .ep-pos-root .ep-pos-category-sidebar,
.ep-shell[data-command-theme="dark"] .ep-pos-root .ep-pos-category-sidebar,
.ep-shell[data-command-theme="light"] .ep-pos-root .ep-pos-menu-card,
.ep-shell[data-command-theme="dark"] .ep-pos-root .ep-pos-menu-card { background: var(--staff-subtle) !important; }
.ep-shell[data-command-theme="light"] .ep-pos-root .ep-pos-menu-card__name,
.ep-shell[data-command-theme="dark"] .ep-pos-root .ep-pos-menu-card__name,
.ep-shell[data-command-theme="light"] .ep-pos-root .ep-pos-order-header strong,
.ep-shell[data-command-theme="dark"] .ep-pos-root .ep-pos-order-header strong,
.ep-shell[data-command-theme="light"] .ep-pos-root .ep-pos-cart-title,
.ep-shell[data-command-theme="dark"] .ep-pos-root .ep-pos-cart-title { color: var(--staff-text) !important; }
.ep-shell[data-command-theme="dark"] .ep-pos-root .ep-pos-menu-card__price { color: #F97316 !important; }
@media (min-width: 769px) {
  .ep-pos-root .ep-pos-order-panel { display: flex; flex-direction: column; min-height: 0; height: 100%; overflow: hidden; }
  .ep-pos-root .ep-pos-order-header,
  .ep-pos-root .ep-pos-customer { position: static; flex: 0 0 auto; flex-shrink: 0; }
  .ep-pos-root .ep-pos-order-middle { display: flex; flex: 1 1 0%; flex-direction: column; min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; }
  .ep-pos-root .ep-pos-order-items { position: static; flex: 1 0 auto; min-height: 180px; max-height: none; overflow: visible; }
  .ep-pos-root .ep-pos-order-footer { position: static; flex: 0 0 auto; flex-shrink: 0; max-height: 55dvh; margin-top: 8px; overflow-x: hidden; overflow-y: auto; }
}
@media (max-width: 768px) {
  .ep-pos-root .ep-pos-mode-row { display: flex; flex-wrap: nowrap; gap: 4px; min-height: 32px; overflow-x: auto; padding: 1px 0; }
  .ep-pos-root .ep-pos-mode-chips { display: flex; flex: 0 0 auto; gap: 3px; }
  .ep-pos-root .ep-pos-mode-chips .ep-ds-chip { min-height: 29px; padding: 3px 6px; font-size: 10px; white-space: nowrap; }
  .ep-pos-root .ep-pos-menu-tools { flex: 0 0 auto; }
  .ep-pos-root .ep-pos-menu-tools button { min-height: 29px; padding: 3px 6px; font-size: 10px; white-space: nowrap; }
  .ep-pos-root .ep-pos-filter-row { gap: 4px; padding: 0; }
  .ep-pos-root .ep-pos-search { min-height: 32px; height: 32px; }
  .ep-pos-root .ep-pos-search input { min-height: 30px; height: 30px; font-size: 13px !important; }
  .ep-pos-root .ep-pos-workspace { gap: 4px; }
  .ep-pos-root .ep-pos-category-sidebar { gap: 3px; padding: 3px 4px; }
  .ep-pos-root .ep-pos-workspace .ep-pos-diet-chips { gap: 3px; }
  .ep-pos-root .ep-pos-workspace .ep-pos-diet-chips button { min-height: 25px; padding: 2px 6px; font-size: 9px; }
  .ep-pos-root .ep-pos-category-row { max-height: 29px; gap: 3px; }
  .ep-pos-root .ep-pos-category-row.ep-pos-category-list { flex: 1 1 auto; flex-direction: column; max-height: none; overflow-x: hidden; overflow-y: auto; }
  .ep-pos-root .ep-pos-category-list .ep-pos-category-card { flex: 0 0 auto; width: 100%; }
  .ep-pos-root .ep-pos-category-sidebar { max-height: 190px; }
  .ep-pos-root .ep-pos-category-card { min-height: 26px; height: 26px; padding: 2px 6px; font-size: 9px; }
  .ep-pos-root .ep-pos-card-size { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 20px; padding: 1px 2px 0; border-top: 0; font-size: 9px; }
  .ep-pos-root .ep-pos-card-size.pb-16 { padding-bottom: 16px; }
  .ep-pos-root .ep-pos-card-size input { flex: 0 1 92px; width: 92px; height: 14px; margin: 0; }
  .ep-pos-root .ep-pos-menu-main { gap: 3px; }
  .ep-pos-root .ep-pos-menu-grid { gap: 5px; }
  .ep-pos-root .ep-pos-menu-card,
  .ep-pos-root .ep-pos-card-size-m .ep-pos-menu-card,
  .ep-pos-root .ep-pos-card-size-l .ep-pos-menu-card { height: auto; min-height: 92px; max-height: none; overflow: visible; }
  .ep-pos-root .ep-pos-menu-card__content { display: flex; flex-direction: column; justify-content: space-between; height: 100%; min-height: 88px; padding: 4px 6px 5px; overflow: visible; }
  .ep-pos-root .ep-pos-menu-card__name,
  .ep-pos-root .ep-pos-card-size-m .ep-pos-menu-card__name,
  .ep-pos-root .ep-pos-card-size-l .ep-pos-menu-card__name { display: -webkit-box; height: auto; max-height: none; min-height: 2.4rem; overflow: hidden; padding: 0; font-size: 11px; font-weight: 650; line-height: 1.2; text-overflow: ellipsis; white-space: normal; overflow-wrap: anywhere; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
  .ep-pos-root .ep-pos-menu-card__bottom { flex: 0 0 auto; min-height: 22px; }
  .ep-pos-root .ep-pos-menu-card__price { font-size: 11px; }
  .ep-pos-root.ep-billing-tab-order .ep-billing-layout,
  .ep-pos-root.ep-billing-tab-payment .ep-billing-layout { display: flex; flex-direction: column; min-height: 0; overflow-x: hidden !important; overflow-y: auto !important; }
  .ep-pos-root.ep-billing-tab-order .ep-pos-order-panel,
  .ep-pos-root.ep-billing-tab-payment .ep-pos-order-panel { position: static; display: flex; flex: 0 0 auto; flex-direction: column; height: auto !important; min-height: 0; max-height: none; overflow: visible; }
  .ep-pos-root.ep-billing-tab-order .ep-pos-order-header,
  .ep-pos-root.ep-billing-tab-payment .ep-pos-order-header,
  .ep-pos-root.ep-billing-tab-order .ep-pos-customer,
  .ep-pos-root.ep-billing-tab-payment .ep-pos-customer { position: static; flex: 0 0 auto; }
  .ep-pos-root.ep-billing-tab-order .ep-pos-order-middle,
  .ep-pos-root.ep-billing-tab-payment .ep-pos-order-middle { position: static; display: flex; flex: 0 0 auto !important; flex-direction: column; height: auto !important; min-height: 0; max-height: none; overflow: visible !important; }
  .ep-pos-root.ep-billing-tab-order .ep-pos-order-items,
  .ep-pos-root.ep-billing-tab-payment .ep-pos-order-items { position: static; display: flex; flex: 0 0 auto !important; height: auto !important; min-height: 180px; max-height: none; overflow: visible !important; }
  .ep-pos-root.ep-billing-tab-order .ep-pos-order-footer,
  .ep-pos-root.ep-billing-tab-payment .ep-pos-order-footer { position: static; display: flex; flex: 0 0 auto !important; height: auto; max-height: none; margin-top: 12px; padding-top: 10px !important; overflow: visible; border-top: 1px solid var(--staff-border); }
}
.ep-shell[data-command-theme="dark"] .ep-floor__metrics { width: 100%; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.ep-shell[data-command-theme="dark"] .ep-floor__search {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 0 10px;
  border: 1px solid var(--staff-border) !important;
  border-radius: 10px;
  background: var(--staff-card) !important;
  color: var(--staff-muted) !important;
}
.ep-shell[data-command-theme="dark"] .ep-floor__search input { min-width: 0; border: 0 !important; background: transparent !important; color: var(--staff-text) !important; box-shadow: none !important; }
.ep-shell[data-command-theme="dark"] .ep-floor__chips .ep-ds-chip[aria-pressed="false"] { border-color: var(--staff-border) !important; background: var(--staff-card) !important; color: #E2E8F0 !important; }
.ep-shell[data-command-theme="dark"] .ep-floor__heading > .ep-floor__edit-layout,
.ep-shell[data-command-theme="dark"] .ep-floor__layout-actions button,
.ep-shell[data-command-theme="dark"] .ep-floor__layout-actions .ep-floor__auto-layout {
  border: 1px solid var(--staff-border) !important;
  border-radius: 9px;
  background: var(--staff-card) !important;
  color: #E2E8F0 !important;
}
.ep-shell[data-command-theme="dark"] .ep-floor__metrics .ep-ds-kpi-card__label { color: var(--staff-muted) !important; }
.ep-shell[data-command-theme="dark"] .ep-floor__metrics .ep-ds-kpi-card__value,
.ep-shell[data-command-theme="dark"] .ep-floor__metrics .ep-ds-kpi-card__icon { color: var(--staff-text) !important; }
.ep-shell[data-command-theme="dark"] .ep-parcel__title,
.ep-shell[data-command-theme="dark"] .ep-orders__title h2 { color: #F8FAFC !important; }
.ep-shell[data-command-theme="dark"] .ep-parcel__due {
  border: 1px solid var(--staff-border) !important;
  background: var(--staff-card) !important;
  color: var(--staff-text) !important;
}
.ep-shell[data-command-theme="dark"] .ep-parcel__due .ep-ds-kpi-card__label { color: var(--staff-muted) !important; }
.ep-shell[data-command-theme="dark"] .ep-parcel__due .ep-ds-kpi-card__value { color: var(--staff-text) !important; }
.ep-shell[data-command-theme="dark"] .ep-parcel__empty {
  border: 1px solid var(--staff-border) !important;
  border-radius: 12px;
  background: var(--staff-card) !important;
  color: var(--staff-muted) !important;
}
.ep-shell[data-command-theme="dark"] .ep-orders__title > p,
.ep-shell[data-command-theme="dark"] .ep-orders__title > span { color: var(--staff-muted) !important; }
.ep-shell[data-command-theme="dark"] .ep-orders__search,
.ep-shell[data-command-theme="dark"] .ep-orders__date-control > label {
  border: 1px solid var(--staff-border) !important;
  border-radius: 10px;
  background: var(--staff-card) !important;
  color: var(--staff-muted) !important;
}
.ep-shell[data-command-theme="dark"] .ep-orders__search input,
.ep-shell[data-command-theme="dark"] .ep-orders__date-control input {
  background: transparent !important;
  color: var(--staff-text) !important;
  color-scheme: dark;
}
.ep-shell[data-command-theme="dark"] .ep-orders__type-filters .ep-ds-chip[aria-pressed="false"],
.ep-shell[data-command-theme="dark"] .ep-orders__status-filters .ep-ds-chip[aria-pressed="false"] {
  border-color: var(--staff-border) !important;
  background: var(--staff-card) !important;
  color: #E2E8F0 !important;
}
.ep-shell[data-command-theme="dark"] .ep-orders__export {
  border-color: var(--staff-border) !important;
  background: var(--staff-card) !important;
  color: #E2E8F0 !important;
}
.ep-shell[data-command-theme="dark"] .ep-orders__metric {
  border: 1px solid var(--staff-border) !important;
  background: var(--staff-card) !important;
  color: var(--staff-text) !important;
}
.ep-shell[data-command-theme="dark"] .ep-orders__metric .ep-ds-kpi-card__label,
.ep-shell[data-command-theme="dark"] .ep-orders__metric .ep-ds-kpi-card__trend { color: var(--staff-muted) !important; }
.ep-shell[data-command-theme="dark"] .ep-orders__metric .ep-ds-kpi-card__value,
.ep-shell[data-command-theme="dark"] .ep-orders__metric .ep-ds-kpi-card__icon { color: var(--staff-text) !important; }
.ep-shell[data-command-theme="dark"] .ep-orders__table-wrap {
  border: 1px solid var(--staff-border) !important;
  background: var(--staff-card) !important;
}
.ep-shell[data-command-theme="dark"] .ep-orders__table { background: var(--staff-card) !important; color: var(--staff-text) !important; }
.ep-shell[data-command-theme="dark"] .ep-orders__table thead,
.ep-shell[data-command-theme="dark"] .ep-orders__table thead tr { background: var(--staff-subtle) !important; }
.ep-shell[data-command-theme="dark"] .ep-orders__table th { border-color: var(--staff-border) !important; background: var(--staff-subtle) !important; color: var(--staff-muted) !important; }
.ep-shell[data-command-theme="dark"] .ep-orders__table tbody tr { border-color: var(--staff-border) !important; background: var(--staff-card) !important; color: var(--staff-text) !important; }
.ep-shell[data-command-theme="dark"] .ep-orders__table tbody tr:hover { background: var(--staff-subtle) !important; }
.ep-shell[data-command-theme="dark"] .ep-orders__table td { border-color: var(--staff-border) !important; color: var(--staff-text) !important; }
.ep-shell[data-command-theme="dark"] .ep-orders__table .ep-orders__id,
.ep-shell[data-command-theme="dark"] .ep-orders__table .ep-orders__customer strong,
.ep-shell[data-command-theme="dark"] .ep-orders__table .ep-orders__amount { color: var(--staff-text) !important; }
.ep-shell[data-command-theme="dark"] .ep-orders__expanded-summary,
.ep-shell[data-command-theme="dark"] .ep-orders__empty { color: var(--staff-muted) !important; }
.ep-pos-root .ep-pos-customer { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.ep-pos-root .ep-pos-customer > input,
.ep-pos-root .ep-pos-customer > label select,
.ep-pos-root .ep-pos-customer > .ep-pos-address input {
  box-sizing: border-box;
  min-height: 36px;
  height: 36px;
  padding: 4px 10px;
  border-radius: 9px;
  font-size: 12px !important;
}
.ep-pos-root .ep-pos-customer > label { width: 100%; gap: 5px; font-size: 10px; }
.ep-pos-root .ep-pos-customer > label select { flex: 1 1 0; min-width: 0; }
.ep-pos-root .ep-pos-customer > .ep-pos-address { grid-column: 1 / -1; }
.ep-pos-root .ep-pos-guest-control { justify-content: space-between; gap: 4px; min-height: 36px; font-size: 10px; }
.ep-pos-root .ep-pos-guest-control > div { flex: 0 0 auto; gap: 3px; min-height: 36px; }
.ep-pos-root .ep-pos-guest-control button { flex: 0 0 28px; width: 28px; height: 28px; min-height: 28px; padding: 0; font-size: 12px; }
.ep-pos-root .ep-pos-guest-control input { box-sizing: border-box; flex: 0 0 48px; width: 48px; min-width: 48px; height: 28px; min-height: 28px; padding: 4px; font-size: 12px; }
.ep-pos-root .ep-pos-diet-chips .ep-ds-chip[aria-pressed="true"] { border-color: #F97316 !important; background: #F97316 !important; color: #FFFFFF !important; box-shadow: 0 2px 6px rgba(249,115,22,.24); }
.ep-pos-root .ep-pos-items-heading {
  position: sticky !important;
  top: 0;
  z-index: 10;
  grid-template-columns: minmax(0, 1fr) 104px 76px 22px 24px !important;
  background: var(--staff-subtle) !important;
  box-shadow: 0 1px 0 var(--staff-border);
}
.ep-pos-root .ep-pos-cart-row { grid-template-columns: minmax(0, 1fr) 104px 76px 22px 24px !important; }
.ep-pos-root .ep-pos-cart-controls > div { flex-basis: 104px !important; width: 104px !important; }
.ep-pos-root .ep-pos-cart-controls input {
  box-sizing: border-box !important;
  width: 54px !important;
  min-width: 54px !important;
  padding: 0 4px !important;
  text-align: center !important;
  font-variant-numeric: tabular-nums !important;
}
@media (max-width: 768px) {
  .ep-pos-root .ep-pos-items-heading { grid-template-columns: minmax(0, 1fr) 104px 66px 20px 20px !important; }
  .ep-pos-root .ep-pos-cart-row,
  .ep-pos-root .ep-pos-cart-row:not(.no-image) { grid-template-columns: minmax(0, 1fr) 104px 72px 20px 20px !important; }
}
.ep-sidebar-drawer {
  box-sizing: border-box;
  width: min(82vw, 320px) !important;
  max-width: 320px !important;
  height: 100dvh !important;
  min-height: 0;
  gap: 0 !important;
  padding: 14px 0 calc(10px + env(safe-area-inset-bottom)) !important;
  overflow: hidden !important;
  border-right: 1px solid #1C1613;
  background: #110C09 !important;
  color: #F5F1E8 !important;
}
.ep-sidebar-drawer__head { flex: 0 0 auto; margin: 0 !important; padding: 0 14px 12px; border-bottom: 1px solid #1C1613; }
.ep-sidebar-drawer__brand-icon { display: grid; flex: 0 0 36px; width: 36px; height: 36px; place-items: center; border: 1px solid rgba(249,115,22,.35); border-radius: 10px; background: #1C1613; color: #F97316; }
.ep-sidebar-drawer__brand-name { color: #F8FAFC; font-size: 14px; font-weight: 800; }
.ep-sidebar-drawer__brand-subtitle { color: #A8A29E; font-size: 11px; }
.ep-sidebar-drawer__close { display: grid; flex: 0 0 36px; place-items: center; width: 36px; height: 36px; padding: 0; border: 1px solid #2A221D; border-radius: 10px; background: #1C1613; color: #F5F1E8; cursor: pointer; }
.ep-sidebar-drawer__close svg { width: 18px; height: 18px; }
.ep-sidebar-drawer__profile { display: flex; flex: 0 0 auto; align-items: center; gap: 9px; min-width: 0; margin: 10px 14px 2px; padding: 8px 10px; border: 1px solid #2A221D; border-radius: 10px; background: #1C1613; }
.ep-sidebar-drawer__avatar { display: grid; flex: 0 0 30px; width: 30px; height: 30px; place-items: center; border-radius: 50%; background: #F97316; color: #fff; font-size: 13px; font-weight: 900; }
.ep-sidebar-drawer__profile-name { min-width: 0; overflow: hidden; color: #F8FAFC; font-size: 13px; font-weight: 800; text-overflow: ellipsis; white-space: nowrap; }
.ep-sidebar-drawer__profile-role { flex: 0 0 auto; margin-left: auto; color: #A8A29E; font-size: 10px; font-weight: 700; text-transform: capitalize; }
.ep-sidebar-drawer__nav { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; gap: 3px; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; padding: 10px 12px calc(24px + env(safe-area-inset-bottom)); }
.ep-sidebar-drawer__nav-item {
  flex: 0 0 auto;
  width: 100%;
  min-height: 40px;
  padding: 10px 12px !important;
  border: 1px solid transparent !important;
  border-radius: 9px !important;
  background: transparent !important;
  color: #D6CEC7 !important;
  font-size: 13px !important;
}
.ep-sidebar-drawer__nav-item:hover { border-color: #2A221D !important; background: #1C1613 !important; }
.ep-sidebar-drawer__nav-item.is-active,
.ep-sidebar-drawer__nav-item.is-active:hover { border-color: #F97316 !important; background: #F97316 !important; color: #fff !important; }
.ep-sidebar-nav-icon { display: block; flex: 0 0 18px; width: 18px; height: 18px; }
.ep-sidebar-drawer__footer { flex: 0 0 auto; margin: 0 !important; padding: 8px 12px 4px !important; border-top: 1px solid #1C1613 !important; }
.ep-sidebar-drawer__footer-action { min-height: 40px; padding: 9px 10px !important; color: #D6CEC7 !important; font-size: 13px !important; }
.ep-sidebar-drawer__footer-action > span:first-child { display: flex; align-items: center; gap: 12px; }
.ep-sidebar-drawer__footer-action:hover { background: #1C1613 !important; color: #F8FAFC !important; }
.ep-sidebar-drawer__version { flex: 0 0 auto; margin-top: 4px !important; padding: 8px 12px calc(8px + env(safe-area-inset-bottom)) !important; color: #78716C !important; font-size: 10px; }
@media (min-width: 1024px) {
  .ep-pos-root.ep-billing-root { height: 100dvh; min-height: 0; overflow: hidden; }
  .ep-pos-root .ep-pos-topbar { flex: 0 0 42px; min-height: 42px; max-height: 42px; }
  .ep-pos-root .ep-pos-running-orders { flex: 0 0 auto; }
  .ep-pos-root .ep-billing-layout {
    display: grid !important;
    flex: 1 1 0;
    min-width: 0;
    min-height: 0;
    grid-template-columns: 200px minmax(0, 1fr) 360px;
    grid-template-rows: 38px 36px auto auto auto minmax(0, 1fr);
    gap: 10px;
    overflow: hidden;
    padding: 8px;
    align-content: start;
  }
  .ep-pos-root .ep-pos-menu-column,
  .ep-pos-root .ep-pos-workspace,
  .ep-pos-root .ep-pos-menu-main { display: contents !important; }
  .ep-pos-root .ep-pos-category-sidebar {
    display: flex;
    grid-column: 1;
    grid-row: 1 / -1;
    width: 200px;
    min-width: 0;
    min-height: 0;
    flex: none;
    gap: 7px;
    overflow: hidden;
    padding: 8px;
    border: 1px solid var(--staff-border);
    border-radius: 12px;
    background: var(--staff-card);
  }
  .ep-pos-root .ep-pos-workspace .ep-pos-diet-chips {
    display: grid;
    flex: 0 0 auto;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px;
  }
  .ep-pos-root .ep-pos-workspace .ep-pos-diet-chips button {
    min-width: 0;
    min-height: 29px;
    padding: 4px 5px;
    font-size: 10px;
  }
  .ep-pos-root .ep-pos-category-row {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
    gap: 4px;
    overflow-x: hidden;
    overflow-y: auto;
    padding: 0 2px 6px 0;
  }
  .ep-pos-root .ep-pos-category-card {
    display: flex;
    flex: 0 0 auto;
    width: 100%;
    min-height: 32px;
    justify-content: flex-start;
    padding: 5px 7px;
    text-align: left;
  }
  .ep-pos-root .ep-pos-category-card small { margin-left: auto; }
  .ep-pos-root .ep-pos-card-size {
    display: grid;
    flex: 0 0 auto;
    grid-template-columns: auto minmax(60px, 1fr);
    align-items: center;
    gap: 7px;
    margin: 0;
    padding: 9px 0 0;
    border-top: 1px solid var(--staff-border);
    color: var(--staff-muted);
    font-size: 10px;
    font-weight: 800;
  }
  .ep-pos-root .ep-pos-card-size input { width: 100%; height: 16px; accent-color: #F97316; }
  .ep-pos-root .ep-pos-table-strip {
    position: relative;
    z-index: 20;
    display: flex !important;
    grid-column: 2;
    grid-row: 1;
    align-items: center;
    gap: 6px;
    min-width: 0;
    height: 44px;
    overflow: visible;
  }
  .ep-pos-root .ep-pos-table-strip__items {
    display: flex;
    flex: 1 1 auto;
    align-items: stretch;
    gap: 5px;
    min-width: 0;
    height: 44px;
    overflow-x: auto;
    overflow-y: hidden;
    padding: 1px 2px 4px;
    scrollbar-width: thin;
  }
  .ep-pos-root .ep-pos-quick-table {
    position: relative;
    display: flex;
    flex: 0 0 68px;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 1px;
    min-width: 68px;
    height: 33px;
    min-height: 33px;
    padding: 3px 6px;
    overflow: hidden;
    border: 1px solid #285A3D;
    border-radius: 8px;
    background: #123523;
    color: #E7F7EC;
    text-align: left;
    cursor: pointer;
  }
  .ep-pos-root .ep-pos-quick-table.is-occupied { border-color: #9B6A1C; background: #3A2B12; color: #FFF2D6; }
  .ep-pos-root .ep-pos-quick-table.is-parcel { border-color: var(--staff-border); background: var(--staff-subtle); color: var(--staff-text); }
  .ep-pos-root .ep-pos-quick-table.is-active { box-shadow: 0 0 0 2px #F97316; }
  .ep-pos-root .ep-pos-quick-table:disabled { opacity: .58; cursor: not-allowed; }
  .ep-pos-root .ep-pos-quick-table strong { max-width: 100%; overflow: hidden; font-size: 10px; line-height: 12px; text-overflow: ellipsis; white-space: nowrap; }
  .ep-pos-root .ep-pos-quick-table span { max-width: 100%; overflow: hidden; color: #C6D5C9; font-size: 8px; line-height: 10px; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .ep-pos-root .ep-pos-quick-table.is-occupied span { color: #F2CC81; }
  .ep-pos-root .ep-pos-quick-table small { position: absolute; top: 2px; right: 3px; color: #E5C158; font-size: 6px; font-weight: 900; line-height: 7px; }
  .ep-pos-root .ep-pos-table-picker-toggle {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 5px;
    height: 32px;
    padding: 0 9px;
    border: 1px solid var(--staff-border);
    border-radius: 8px;
    background: var(--staff-subtle);
    color: var(--staff-text);
    font-size: 10px;
    font-weight: 800;
    white-space: nowrap;
    cursor: pointer;
  }
  .ep-pos-root .ep-pos-table-picker-popover {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 100;
    width: min(510px, calc(100vw - 250px));
    max-height: min(70vh, 590px);
    overflow-y: auto;
    padding: 12px;
    border: 1px solid var(--staff-border);
    border-radius: 14px;
    background: var(--staff-card);
    color: var(--staff-text);
    box-shadow: 0 18px 48px rgba(0, 0, 0, .35);
  }
  .ep-pos-root .ep-pos-table-picker-popover__heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 9px;
    color: var(--staff-text);
    font-size: 12px;
  }
  .ep-pos-root .ep-pos-table-picker-popover__heading button {
    display: grid;
    width: 28px;
    height: 28px;
    place-items: center;
    border: 1px solid var(--staff-border);
    border-radius: 7px;
    background: var(--staff-subtle);
    color: var(--staff-text);
    font-size: 18px;
    cursor: pointer;
  }
  .ep-pos-root .ep-pos-table-picker-popover__grid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 7px;
  }
  .ep-pos-root .ep-pos-table-picker-popover__grid .ep-pos-quick-table { width: 100%; }
  .ep-pos-root .ep-pos-table-picker-popover__cabins {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
    padding-top: 9px;
    border-top: 1px solid var(--staff-border);
  }
  .ep-pos-root .ep-pos-table-picker-popover__cabins button {
    min-height: 30px;
    padding: 4px 8px;
    border: 1px solid rgba(212, 175, 55, .4);
    border-radius: 8px;
    background: var(--staff-subtle);
    color: var(--staff-text);
    font-size: 10px;
    font-weight: 800;
    cursor: pointer;
  }
  .ep-pos-root .ep-pos-table-picker-popover__cabins button[aria-pressed="true"] { border-color: #F97316; color: #F97316; }
  .ep-pos-root .ep-pos-mode-row { display: none !important; }
  .ep-pos-root .ep-pos-desktop-control-bar {
    display: flex !important;
    grid-column: 2;
    grid-row: 2;
    align-items: center;
    gap: 5px;
    min-width: 0;
    min-height: 34px;
    flex-wrap: nowrap;
    overflow: hidden;
  }
  .ep-pos-root .ep-pos-desktop-control-bar .ep-pos-mode-chips { display: flex; flex: 0 0 auto; gap: 2px; }
  .ep-pos-root .ep-pos-desktop-control-bar .ep-pos-mode-chips .ep-ds-chip { min-height: 30px; padding: 3px 5px; font-size: 9px; white-space: nowrap; }
  .ep-pos-root .ep-pos-desktop-search { display: flex; flex: 1 1 110px; min-width: 78px; height: 30px; min-height: 30px; }
  .ep-pos-root .ep-pos-desktop-search input { min-height: 28px; height: 28px; font-size: 10px !important; }
  .ep-pos-root .ep-pos-desktop-quick-pill {
    flex: 0 0 auto;
    min-height: 29px;
    padding: 3px 6px;
    border: 1px solid var(--staff-border);
    border-radius: 7px;
    background: var(--staff-subtle);
    color: var(--staff-text);
    font-size: 9px;
    font-weight: 800;
    white-space: nowrap;
    cursor: pointer;
  }
  .ep-pos-root .ep-pos-desktop-quick-pill.is-active { border-color: #F97316; color: #F97316; }
  .ep-pos-root .ep-pos-desktop-quick-pill:disabled { opacity: .48; cursor: not-allowed; }
  .ep-pos-root .ep-pos-table-picker { display: none !important; }
  .ep-pos-root .ep-pos-menu-tools { display: none !important; }
  .ep-pos-root .ep-pos-filter-row { display: none !important; }
  .ep-pos-root .ep-pos-fast-moving {
    grid-column: 2;
    grid-row: 3;
    min-height: 30px;
    max-height: 32px;
    padding: 1px 0 !important;
  }
  .ep-pos-root .ep-pos-fast-moving strong { font-size: 10px !important; }
  .ep-pos-root .ep-pos-fast-moving button { min-height: 27px; padding: 3px 7px !important; font-size: 9px !important; }
  .ep-pos-root .ep-pos-often-together { grid-column: 2; grid-row: 4; height: 30px !important; min-height: 30px !important; max-height: 30px !important; flex-basis: 30px !important; }
  .ep-pos-root .ep-pos-often-together strong { font-size: 9px !important; }
  .ep-pos-root .ep-pos-often-together button { height: 25px !important; padding: 0 7px !important; font-size: 9px !important; }
  .ep-pos-root .ep-pos-favourites {
    grid-column: 2;
    grid-row: 5;
    display: flex;
    flex: 0 0 auto;
    gap: 5px;
    height: auto;
    min-height: 28px;
    max-height: 32px;
    overflow-x: auto;
    overflow-y: hidden;
  }
  .ep-pos-root .ep-pos-favourites button { flex: 0 0 auto; min-height: 26px; padding: 3px 7px; font-size: 9px; }
  .ep-pos-root .ep-pos-menu-grid {
    grid-column: 2;
    grid-row: 6;
    display: grid;
    flex: none;
    align-content: start;
    grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
    gap: 7px;
    min-width: 0;
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    padding: 0 3px 3px 0;
  }
  .ep-pos-root .ep-pos-menu-card {
    height: 90px;
    min-height: 86px;
    border-width: 1px;
    border-left-width: 3px;
    border-radius: 9px;
  }
  .ep-pos-root .ep-pos-menu-card__image { display: none !important; }
  .ep-pos-root .ep-pos-menu-card__content {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    justify-content: space-between;
    width: 100%;
    height: 100%;
    min-width: 0;
    padding: 4px 7px 5px 9px;
  }
  .ep-pos-root .ep-pos-menu-card__name {
    display: -webkit-box;
    max-height: none;
    overflow: hidden;
    font-size: 12px;
    line-height: 1.2;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }
  .ep-pos-root .ep-pos-menu-card__bottom { display: flex; flex: 0 0 auto; align-items: center; justify-content: space-between; gap: 3px; min-height: 22px; }
  .ep-pos-root .ep-pos-menu-card__price { font-size: 11px; font-variant-numeric: tabular-nums; }
  .ep-pos-root .ep-pos-menu-card__stepper button { width: 19px; min-width: 19px; min-height: 20px !important; height: 20px; }
  .ep-pos-root .ep-pos-menu-card__stepper span { width: 20px; min-height: 20px; height: 20px; }
  .ep-pos-root .ep-pos-menu-card__quick-add {
    display: grid !important;
    flex: 0 0 24px;
    width: 24px;
    height: 22px;
    min-height: 22px;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: #F97316;
    color: #fff;
    font-size: 17px;
    font-weight: 800;
    line-height: 1;
    cursor: pointer;
  }
  .ep-pos-root .ep-pos-card-size-m .ep-pos-menu-grid { grid-template-columns: repeat(4, minmax(0, 1fr)) !important; }
  .ep-pos-root .ep-pos-card-size-m .ep-pos-menu-card { height: 98px; min-height: 94px; }
  .ep-pos-root .ep-pos-card-size-l .ep-pos-menu-grid { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
  .ep-pos-root .ep-pos-card-size-l .ep-pos-menu-card { height: 106px; min-height: 102px; }
  .ep-pos-root .ep-pos-order-panel {
    grid-column: 3;
    grid-row: 1 / -1;
    display: flex !important;
    flex: none;
    flex-direction: column;
    width: 100% !important;
    min-width: 0;
    min-height: 0;
    height: 100% !important;
    overflow: hidden;
    border-radius: 12px !important;
  }
  .ep-pos-root .ep-pos-order-header,
  .ep-pos-root .ep-pos-customer { flex: 0 0 auto; flex-shrink: 0; }
  .ep-pos-root .ep-pos-order-header { min-height: 34px; max-height: none; }
  .ep-pos-root .ep-pos-customer { height: auto; max-height: none; }
  .ep-pos-root .ep-pos-order-middle {
    display: flex;
    flex: 1 1 0%;
    flex-direction: column;
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .ep-pos-root .ep-pos-order-items {
    display: flex;
    flex: 1 0 auto;
    min-height: 180px;
    max-height: none;
    overflow: visible;
  }
  .ep-pos-root .ep-pos-order-footer {
    display: flex !important;
    flex: 0 0 auto !important;
    flex-shrink: 0 !important;
    flex-direction: column !important;
    gap: 4px;
    max-height: 54%;
    overflow-x: hidden;
    overflow-y: auto;
    padding: 8px 10px !important;
    border-top: 1px solid var(--staff-border);
  }
  .ep-pos-root .ep-pos-billing-rates { order: 1; }
  .ep-pos-root .ep-pos-payment-summary { display: contents !important; }
  .ep-pos-root .ep-pos-payment-summary__lines { order: 2; }
  .ep-pos-root .ep-pos-payment-controls { order: 3; }
  .ep-pos-root .ep-pos-desktop-tender {
    display: flex !important;
    flex: 0 0 auto;
    align-items: center;
    gap: 5px;
    order: 4;
    min-height: 29px;
    overflow-x: auto;
    padding: 2px 0;
    white-space: nowrap;
  }
  .ep-pos-root .ep-pos-desktop-tender > span { flex: 0 0 auto; color: var(--staff-muted); font-size: 9px; font-weight: 800; }
  .ep-pos-root .ep-pos-desktop-tender button {
    flex: 0 0 auto;
    min-height: 25px;
    padding: 3px 7px;
    border: 1px solid var(--staff-border);
    border-radius: 7px;
    background: var(--staff-subtle);
    color: var(--staff-text);
    font-size: 9px;
    font-weight: 800;
    cursor: pointer;
  }
  .ep-pos-root .ep-pos-desktop-tender button[aria-pressed="true"] { border-color: #F97316; background: #F97316; color: #fff; }
  .ep-pos-root .ep-pos-desktop-tender > strong { color: #22C55E; font-size: 9px; font-weight: 900; }
  .ep-pos-root .ep-pos-amount-bar { order: 5; background: #0F172A !important; color: #F8FAFC !important; }
  .ep-pos-root .ep-pos-amount-bar strong { color: #F97316 !important; }
  .ep-pos-root .ep-pos-primary-actions { order: 6; }
  .ep-pos-root .ep-pos-shortcut-ribbon {
    display: flex !important;
    flex: 0 0 30px;
    align-items: center;
    gap: 22px;
    min-height: 30px;
    padding: 0 14px;
    border-top: 1px solid #293346;
    background: #0F172A;
    color: #CBD5E1;
    font-size: 10px;
  }
  .ep-pos-root .ep-pos-shortcut-ribbon span { display: flex; align-items: center; gap: 5px; white-space: nowrap; }
  .ep-pos-root .ep-pos-shortcut-ribbon kbd { padding: 2px 5px; border: 1px solid #475569; border-radius: 4px; background: #1E293B; color: #F8FAFC; font: inherit; font-weight: 800; }
}
@media (min-width: 1280px) {
  .ep-pos-root .ep-billing-layout { grid-template-columns: 220px minmax(0, 1fr) 400px; }
  .ep-pos-root .ep-pos-category-sidebar { width: 220px; }
  .ep-pos-root .ep-pos-menu-grid { grid-template-columns: repeat(5, minmax(0, 1fr)) !important; }
}
.ep-shell .ep-topbar { min-width: 0; min-height: 48px; padding: 5px 8px !important; gap: 8px !important; }
.ep-shell .ep-topbar > div:first-child { flex: 1 1 auto; min-width: 0; gap: 8px !important; }
.ep-shell .ep-topbar .ep-pos-order-header__title { flex: 1 1 auto; min-width: 0 !important; }
.ep-shell .ep-topbar .ep-pos-order-header__title > div:first-child { max-width: 100%; }
.ep-shell .ep-topbar__actions { flex: 0 0 auto; gap: 5px !important; }
.ep-shell .ep-topbar__actions button { min-height: 32px; padding: 6px 9px !important; font-size: 11px !important; }
.ep-shell .ep-tabs.ep-nav-groups {
  display: grid !important;
  flex: 0 0 auto;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  align-items: stretch;
  gap: 3px;
  min-width: 0;
  min-height: 52px;
  padding: 4px 8px 0 !important;
  overflow: hidden;
  border: 0 !important;
  border-bottom: 1px solid var(--staff-border) !important;
  background: var(--staff-card) !important;
}
.ep-shell .ep-tabs .ep-nav-group {
  display: flex;
  min-width: 0;
  min-height: 46px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 4px 3px 6px !important;
  border: 0 !important;
  border-bottom: 3px solid transparent !important;
  border-radius: 8px 8px 0 0;
  background: transparent !important;
  color: var(--staff-muted) !important;
  font-size: 11px !important;
  font-weight: 750 !important;
  line-height: 1.1;
  text-align: center;
  cursor: pointer;
}
.ep-shell .ep-tabs .ep-nav-group .ep-sidebar-nav-icon { flex: 0 0 17px; width: 17px; height: 17px; color: currentColor; }
.ep-shell .ep-tabs .ep-nav-group.is-active { border-bottom-color: #F97316 !important; background: rgba(249,115,22,.1) !important; color: #F97316 !important; }
.ep-subtabs {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 7px;
  min-width: 0;
  min-height: 42px;
  padding: 5px 12px;
  overflow-x: auto;
  overflow-y: hidden;
  border-bottom: 1px solid var(--staff-border);
  background: var(--staff-card);
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}
.ep-subtabs::-webkit-scrollbar { display: none; }
.ep-subtab {
  flex: 0 0 auto;
  min-width: 0;
  min-height: 30px;
  padding: 6px 12px;
  border: 1px solid var(--staff-border);
  border-radius: 999px;
  background: var(--staff-subtle);
  color: var(--staff-muted);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}
.ep-subtab.is-active { border-color: #F97316; background: #F97316; color: #fff; }
.ep-shell .ep-sidebar-drawer { border-color: var(--staff-border) !important; background: var(--staff-card) !important; color: var(--staff-text) !important; }
.ep-shell .ep-sidebar-drawer__head { border-color: var(--staff-border); }
.ep-shell .ep-sidebar-drawer__brand-icon { border-color: var(--staff-border); background: var(--staff-subtle); }
.ep-shell .ep-sidebar-drawer__brand-name { color: var(--staff-text) !important; }
.ep-shell .ep-sidebar-drawer__brand-subtitle,
.ep-shell .ep-sidebar-drawer__profile-role,
.ep-shell .ep-sidebar-drawer__version { color: var(--staff-muted) !important; }
.ep-shell .ep-sidebar-drawer__close,
.ep-shell .ep-sidebar-drawer__profile { border-color: var(--staff-border); background: var(--staff-subtle); }
.ep-shell .ep-sidebar-drawer__profile-name { color: var(--staff-text) !important; }
.ep-shell .ep-sidebar-drawer__nav { display: flex; flex: 1 1 auto; min-height: 0; flex-direction: column; gap: 12px; overflow-x: hidden; overflow-y: auto; padding: 10px 12px 20px; }
.ep-sidebar-drawer__group { min-width: 0; }
.ep-sidebar-drawer__group-title { margin: 0 0 6px; padding: 0 2px; color: var(--staff-muted); font-size: 11px; font-weight: 700; letter-spacing: .09em; line-height: 1.3; text-transform: uppercase; }
.ep-sidebar-drawer__group-items { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
.ep-shell .ep-sidebar-drawer__nav-item {
  display: flex;
  width: auto;
  min-width: 0;
  min-height: 36px;
  align-items: center;
  gap: 7px;
  padding: 7px 8px !important;
  border: 1px solid var(--staff-border) !important;
  border-radius: 8px !important;
  background: var(--staff-subtle) !important;
  color: var(--staff-text) !important;
  font-size: 11px !important;
  font-weight: 650;
  line-height: 1.15;
  text-align: left;
}
.ep-sidebar-drawer__nav-item .ep-sidebar-nav-icon { flex: 0 0 16px; width: 16px; height: 16px; color: var(--staff-muted); }
.ep-shell .ep-sidebar-drawer__nav-item > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.ep-shell .ep-sidebar-drawer__nav-item.is-active,
.ep-shell .ep-sidebar-drawer__nav-item.is-active:hover { border-color: #F97316 !important; background: #F97316 !important; color: #fff !important; }
.ep-shell .ep-sidebar-drawer__nav-item.is-active .ep-sidebar-nav-icon { color: #fff; }
.ep-shell .ep-sidebar-drawer__footer { border-color: var(--staff-border) !important; }
.ep-shell .ep-sidebar-drawer__footer-action {
  display: flex;
  width: 100%;
  min-width: 0;
  min-height: 36px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px !important;
  border: 1px solid transparent !important;
  border-radius: 8px !important;
  background: transparent !important;
  color: var(--staff-text) !important;
  font-size: 11px !important;
  text-align: left;
}
.ep-shell .ep-sidebar-drawer__footer-action > span:first-child { display: flex; align-items: center; gap: 8px; }
.ep-shell .ep-sidebar-drawer__footer-action strong { color: var(--staff-muted); font-size: 10px; }
.ep-shell .ep-sidebar-drawer__footer-action:hover { border-color: var(--staff-border) !important; background: var(--staff-subtle) !important; color: var(--staff-text) !important; }
@media (max-width: 768px) {
  .ep-shell .ep-topbar { min-height: 44px; padding: 4px 6px !important; gap: 5px !important; }
  .ep-shell .ep-topbar > div:first-child { gap: 6px !important; }
  .ep-shell .ep-topbar > div:first-child > button { width: 32px !important; height: 32px !important; min-height: 32px !important; }
  .ep-shell .ep-topbar__actions { gap: 4px !important; }
  .ep-shell .ep-topbar__actions button { min-height: 30px; padding: 5px 7px !important; font-size: 10px !important; }
  .ep-shell .ep-tabs.ep-nav-groups { min-height: 49px; padding: 3px 5px 0 !important; gap: 1px; }
  .ep-shell .ep-tabs .ep-nav-group { min-height: 44px; gap: 2px; padding: 3px 1px 5px !important; font-size: 9px !important; }
  .ep-shell .ep-tabs .ep-nav-group .ep-sidebar-nav-icon { flex-basis: 15px; width: 15px; height: 15px; }
  .ep-subtabs { min-height: 39px; gap: 5px; padding: 4px 7px; }
  .ep-subtab { min-height: 29px; padding: 6px 10px; font-size: 10px; }
}
@media (max-width: 430px) {
  .ep-shell .ep-topbar .ep-pos-order-header__title > div:first-child { font-size: 13px !important; }
  .ep-shell .ep-topbar__actions { gap: 3px !important; }
  .ep-shell .ep-topbar__actions button { padding: 4px 6px !important; font-size: 9px !important; }
  .ep-shell .ep-tabs.ep-nav-groups { padding-right: 3px !important; padding-left: 3px !important; }
  .ep-shell .ep-tabs .ep-nav-group { font-size: 8px !important; }
  .ep-subtabs { gap: 4px; padding-right: 5px; padding-left: 5px; }
  .ep-subtab { flex: 1 1 0; padding-right: 5px; padding-left: 5px; overflow: hidden; text-overflow: ellipsis; }
}
.ep-pos-root .ep-pos-menu-card__name,
.ep-pos-root .ep-pos-card-size-s .ep-pos-menu-card__name {
  min-height: 2.4rem;
  color: #f8fafc !important;
  font-family: "Plus Jakarta Sans", "Inter", system-ui, sans-serif !important;
  font-size: 13.5px !important;
  font-weight: 600 !important;
  letter-spacing: -0.01em;
  line-height: 1.375 !important;
  -webkit-line-clamp: 2 !important;
}
.ep-pos-root .ep-pos-card-size-m .ep-pos-menu-card__name {
  min-height: 2.4rem;
  color: #f8fafc !important;
  font-family: "Plus Jakarta Sans", "Inter", system-ui, sans-serif !important;
  font-size: 15px !important;
  font-weight: 600 !important;
  letter-spacing: -0.01em;
  line-height: 1.375 !important;
  -webkit-line-clamp: 2 !important;
}
.ep-pos-root .ep-pos-card-size-s .ep-pos-menu-card { height: auto; min-height: 100px; overflow: visible; }
.ep-pos-root .ep-pos-card-size-m .ep-pos-menu-card { height: auto; min-height: 108px; overflow: visible; }
.ep-pos-root .ep-pos-card-size-s .ep-pos-menu-card__content,
.ep-pos-root .ep-pos-card-size-m .ep-pos-menu-card__content { min-height: 100px; padding: 5px 7px 8px; box-sizing: border-box; }
.ep-pos-root .ep-pos-menu-card__bottom { min-height: 28px; }
.ep-pos-root .ep-pos-menu-card .ep-pos-menu-card__stepper {
  display: flex;
  width: 76px;
  height: 28px;
  min-height: 28px;
  flex: 0 0 76px;
  align-items: center;
  justify-content: space-between;
  gap: 2px;
  box-sizing: border-box;
  padding: 2px 4px;
  overflow: visible;
  border: 1px solid rgba(249,115,22,.5);
  border-radius: 8px;
  background: #1e2636;
}
.ep-pos-root .ep-pos-menu-card .ep-pos-menu-card__stepper button {
  width: 19px;
  min-width: 19px;
  height: 22px;
  min-height: 22px !important;
  padding: 0;
  border: 0;
  background: transparent;
  color: #fff;
  font-size: 15px;
  font-weight: 800;
  line-height: 1;
}
.ep-pos-root .ep-pos-menu-card .ep-pos-menu-card__stepper button:last-child { color: #fb923c; }
.ep-pos-root .ep-pos-menu-card .ep-pos-menu-card__stepper span {
  width: 16px;
  min-width: 16px;
  height: 22px;
  min-height: 22px;
  color: #fff;
  font-size: 12px !important;
  font-weight: 900;
  line-height: 22px;
  text-align: center;
}
.ep-pos-root .ep-pos-search {
  box-sizing: border-box;
  min-height: 40px;
  padding: 0 11px;
  border: 1px solid rgba(100,116,139,.7) !important;
  border-radius: 12px;
  background: #131926 !important;
  color: #94a3b8 !important;
  box-shadow: none !important;
}
.ep-pos-root .ep-pos-search > span {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0 !important;
  border-radius: 0 !important;
  background: transparent !important;
  color: #94a3b8 !important;
  box-shadow: none !important;
}
.ep-pos-root .ep-pos-search input {
  min-width: 0;
  border: 0 !important;
  outline: 0;
  background: transparent !important;
  color: #f8fafc !important;
  box-shadow: none !important;
}
.ep-pos-root .ep-pos-search input::placeholder { color: #94a3b8 !important; }
.ep-pos-root .ep-pos-search button { border: 0 !important; background: transparent !important; color: #94a3b8 !important; }
.ep-pos-root .ep-pos-fast-moving-chip,
.ep-pos-root .ep-pos-often-together-chip {
  border: 1px solid rgba(51,65,85,.6) !important;
  border-radius: 999px !important;
  background: #161d2b !important;
  color: #e2e8f0 !important;
  padding: 4px 12px !important;
  font-size: 12px !important;
}
.ep-pos-root .ep-pos-fast-moving-chip:hover,
.ep-pos-root .ep-pos-often-together-chip:hover { background: #1e293b !important; }
.ep-pos-root .ep-pos-often-together-chip { height: 27px !important; padding: 0 12px !important; font-size: 11px !important; }
.ep-pos-root .ep-pos-sidebar-panel .ep-pos-category-card,
.ep-shell[data-command-theme] .ep-pos-root .ep-pos-sidebar-panel .ep-pos-category-card {
  border: 1px solid transparent !important;
  border-radius: 8px !important;
  background: transparent !important;
  color: #cbd5e1 !important;
}
.ep-pos-root .ep-pos-sidebar-panel .ep-pos-category-card:hover,
.ep-shell[data-command-theme] .ep-pos-root .ep-pos-sidebar-panel .ep-pos-category-card:hover {
  border-color: transparent !important;
  background: #161d2b !important;
  color: #f8fafc !important;
}
.ep-pos-root .ep-pos-sidebar-panel .ep-pos-category-card[aria-pressed="true"],
.ep-shell[data-command-theme] .ep-pos-root .ep-pos-sidebar-panel .ep-pos-category-card[aria-pressed="true"] {
  border-color: rgba(249,115,22,.4) !important;
  background: rgba(249,115,22,.15) !important;
  color: #fdba74 !important;
}
.ep-pos-root .ep-pos-category-count {
  min-width: fit-content !important;
  height: auto !important;
  padding: 2px 8px !important;
  border: 0 !important;
  border-radius: 999px !important;
  background: rgba(30,41,59,.9) !important;
  color: #cbd5e1 !important;
  font-size: 11px !important;
  line-height: 1.25 !important;
}
.ep-pos-root .ep-pos-sidebar-panel .ep-pos-category-card[aria-pressed="true"] .ep-pos-category-count {
  background: rgba(30,41,59,.9) !important;
  color: #cbd5e1 !important;
}
.ep-pos-root .ep-pos-card-size.pb-16 { margin-bottom: 24px; }
.ep-pos-root .ep-pos-sidebar-table-grid .ep-pos-quick-table { min-height: 46px; height: 46px; }
.ep-pos-root .ep-pos-order-header__actions button {
  border: 1px solid rgba(51,65,85,.7) !important;
  border-radius: 8px !important;
  background: #161d2b !important;
  color: #f1f5f9 !important;
}
.ep-pos-root .ep-pos-guest-control button,
.ep-pos-root .ep-pos-guest-control input {
  border-color: rgba(51,65,85,.7) !important;
  border-radius: 7px !important;
  background: #161d2b !important;
  color: #f8fafc !important;
}
.ep-pos-root .ep-pos-guest-control button { font-weight: 800; }
.ep-pos-root .ep-order-extras {
  grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
  grid-template-rows: minmax(44px, auto) !important;
  gap: 6px !important;
  padding: 2px 0 !important;
  border-color: transparent !important;
  background: transparent !important;
}
.ep-pos-root .ep-pos-detail-trigger,
.ep-pos-root .ep-pos-advance-control {
  box-sizing: border-box;
  min-height: 44px !important;
  border: 1px solid rgba(51,65,85,.7) !important;
  border-radius: 9px !important;
  background: #161d2b !important;
  color: #f1f5f9 !important;
}
.ep-pos-root .ep-pos-detail-trigger strong { color: #fb923c !important; }
.ep-pos-root .ep-pos-advance-control__label {
  color: #94a3b8 !important;
  font-size: 10px !important;
  line-height: 12px !important;
  text-overflow: clip !important;
}
.ep-pos-root .ep-pos-advance-control input { color: #f8fafc !important; }
.ep-pos-root .ep-pos-payment-summary__lines.mt-2 { margin-top: 8px !important; }
.ep-pos-root .ep-pos-cart-controls > div {
  border-color: #334155 !important;
  border-radius: 8px !important;
  background: #161d2b !important;
}
.ep-pos-root .ep-pos-cart-controls > div button {
  border: 0 !important;
  background: transparent !important;
  color: #e2e8f0 !important;
}
.ep-pos-root .ep-pos-cart-controls > div input {
  border: 0 !important;
  background: transparent !important;
  color: #fff !important;
  font-weight: 800 !important;
}
.ep-pos-root .ep-pos-quick-table.is-occupied span { color: #fbbf24; }
.ep-pos-root .ep-pos-table-strip .ep-pos-quick-table {
  box-sizing: border-box;
  height: 42px !important;
  min-height: 42px !important;
  padding: 4px 5px !important;
}
.ep-pos-root .ep-pos-table-strip .ep-pos-quick-table strong { font-size: 10px !important; line-height: 12px !important; }
.ep-pos-root .ep-pos-table-strip .ep-pos-quick-table span {
  color: #cbd5e1 !important;
  font-size: 9px !important;
  line-height: 11px !important;
}
.ep-pos-root .ep-pos-table-strip .ep-pos-quick-table.is-occupied span { color: #fbbf24 !important; }
.ep-pos-root .ep-pos-menu-card__name,
.ep-pos-root .ep-pos-card-size-s .ep-pos-menu-card__name,
.ep-pos-root .ep-pos-card-size-m .ep-pos-menu-card__name,
.ep-pos-root .ep-pos-card-size-l .ep-pos-menu-card__name {
  display: -webkit-box !important;
  min-height: 2.4rem !important;
  max-height: 2.75rem !important;
  overflow: hidden !important;
  color: #f8fafc !important;
  font-family: "Plus Jakarta Sans", "Inter", system-ui, sans-serif !important;
  font-weight: 600 !important;
  letter-spacing: -0.01em !important;
  line-height: 1.375 !important;
  text-overflow: ellipsis !important;
  white-space: normal !important;
  overflow-wrap: anywhere !important;
  -webkit-box-orient: vertical !important;
  -webkit-line-clamp: 2 !important;
}
.ep-pos-root .ep-pos-card-size-s .ep-pos-menu-card__name { font-size: 13.5px !important; }
.ep-pos-root .ep-pos-card-size-m .ep-pos-menu-card__name { font-size: 15px !important; }
.ep-pos-root .ep-pos-menu-card.has-image { overflow: hidden !important; }
.ep-pos-root .ep-pos-menu-card.has-image .ep-pos-menu-card__image {
  position: relative;
  flex: 0 0 58px;
  width: 58px;
  align-self: stretch;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 8px 0 0 8px;
  background: #1e2636;
  color: #94a3b8;
  font-size: 20px;
}
.ep-pos-root .ep-pos-menu-card.has-image .ep-pos-menu-card__image img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.ep-pos-root .ep-pos-menu-card.has-image .ep-pos-menu-card__content {
  flex: 1 1 0;
  min-width: 0;
}
.ep-pos-root .ep-pos-favourite {
  border: 0 !important;
  border-radius: 6px !important;
  background: transparent !important;
  color: #64748b !important;
  box-shadow: none !important;
}
.ep-pos-root .ep-pos-favourite:hover { background: rgba(30,41,59,.8) !important; color: #cbd5e1 !important; }
.ep-pos-root .ep-pos-favourite.is-pinned { background: transparent !important; color: #fbbf24 !important; }
`;

// ===========================================================================
// UTILS
// ===========================================================================
const uid = (p) => p + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 6);
const inr = (n) => { const v = Number(n); return "₹" + (isFinite(v) ? v : 0).toLocaleString("en-IN"); };
const timeAgo = (ts) => {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return s + "s";
  const m = Math.floor(s / 60);
  if (m < 60) return m + "m";
  const h = Math.floor(m / 60);
  if (h < 24) return h + "h";
  return Math.floor(h / 24) + "d";
};
const TABLE_COUNT = 20;
;
const DEFAULT_TABLES = Array.from({ length: TABLE_COUNT }, (_, index) => ({
  id: index + 1,
  name: `Table ${index + 1}`,
  floor: null,
}));
const getOrderGuests = (order) => {
  if (Number.isFinite(Number(order?.guests)) && Number(order?.guests) > 0) return Number(order.guests);
  if (Number.isFinite(Number(order?.guestCount)) && Number(order?.guestCount) > 0) return Number(order.guestCount);
  if (Number.isFinite(Number(order?.guestsCount)) && Number(order?.guestsCount) > 0) return Number(order.guestsCount);
  if (Array.isArray(order?.guests) && order.guests.length > 0) return order.guests.length;
  return null;
};
const isWalkInStr = (s) => /^walk-?in$/i.test(String(s || "").trim());
const custLabel = (o) => {
  const c = (o && o.customer) || {};
  const n = c.name && !isWalkInStr(c.name) ? String(c.name).trim() : "";
  const p = c.phone && !isWalkInStr(c.phone) ? String(c.phone).trim() : "";
  return [n, p].filter(Boolean).join(" · ");
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const STATUS = {
  new: { label: "New", color: "red", emoji: "🆕" },
  preparing: { label: "Cooking", color: "amber", emoji: "👨‍🍳" },
  ready: { label: "Ready", color: "green", emoji: "✅" },
  served: { label: "Served", color: "gray", emoji: "🍽️" },
  out_for_delivery: { label: "Out for Delivery", color: "blue", emoji: "🛵" },
  cancelled: { label: "Cancelled", color: "red", emoji: "❌" },
};
const STATUS_FLOW = ["new", "preparing", "ready", "out_for_delivery", "served"];
const orderStatusLabel = (status) => STATUS[status]?.label || String(status || "");
const orderPaymentLabel = (order) => order.paid || PAID_STATUSES.includes(order.paymentStatus)
  ? "Paid"
  : order.paymentStatus === "partial" ? "Partial"
    : order.paymentStatus === "due" ? "Due" : "Unpaid";
const getOrderMetricsForUI = (orders) => {
  const list = Array.isArray(orders) ? orders : [];
  return {
    ...getOrderMetrics(list),
    revenue: list.reduce((total, order) => total + collectedAmount(order), 0),
    unpaidOrders: list.filter(order =>
      !order.paid &&
      !PAID_STATUSES.includes(order.paymentStatus) &&
      order.status !== "cancelled"
    ),
  };
};
function OrderStatusBadge({ C, status }) {
  const statusInfo = STATUS[status];
  const color = statusInfo ? C[statusInfo.color] || C.gray : C.gray;
  const background = statusInfo ? C[statusInfo.color + "Light"] || C.light : C.light;
  return (
    <span className="ep-ds-status-badge" style={{ color, backgroundColor: background }}>
      {statusInfo?.label || String(status || "")}
    </span>
  );
}

const RESTAURANT = {
  name: "Eat & Park",
  address: "Girja More, Ara - Buxar Main Road, Pakri, Ara",
  phones: ["7303267750", "8271918062"],
  gstin: "",
  upi: "7303267750-5@ybl",
};

const FRESH_MS = 30 * 60 * 1000;
const toMillis = (v) => {
  if (!v) return 0;
  if (typeof v === "number") return v;
  if (v.toMillis) return v.toMillis();
  if (v.seconds) return v.seconds * 1000;
  return 0;
};

function getRangeBounds(range, customDate) {
  const now = Date.now();
  if (range === "today") { const d = new Date(); d.setHours(0,0,0,0); return { start: d.getTime(), end: now }; }
  if (range === "yesterday") { const s = new Date(); s.setDate(s.getDate()-1); s.setHours(0,0,0,0); const e = new Date(); e.setHours(0,0,0,0); return { start: s.getTime(), end: e.getTime() }; }
  if (range === "7days") { const d = new Date(); d.setDate(d.getDate()-6); d.setHours(0,0,0,0); return { start: d.getTime(), end: now }; }
  if (range === "30days") { const d = new Date(); d.setDate(d.getDate()-29); d.setHours(0,0,0,0); return { start: d.getTime(), end: now }; }
  if (range === "month") { const d = new Date(); d.setDate(1); d.setHours(0,0,0,0); return { start: d.getTime(), end: now }; }
  if (range === "custom" && customDate) { const start = new Date(customDate + "T00:00:00").getTime(); return { start, end: start + 86400000 }; }
  const d = new Date(); d.setHours(0,0,0,0); return { start: d.getTime(), end: now };
}

// ===========================================================================
// HOOKS
// ===========================================================================
function useHaptic() {
  return useCallback((ms = 10) => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }, []);
}
function useDebounce(value, delay = 150) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}
function useOnline() {
  const [online, setOnline] = useState(typeof navigator !== "undefined" ? navigator.onLine : true);
  useEffect(() => {
    const up = () => setOnline(true), down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);
  return online;
}
const isBrowserOffline = () => typeof navigator !== "undefined" && !navigator.onLine;

// ===========================================================================
// TOAST SYSTEM
// ===========================================================================
const ToastCtx = createContext(null);
const useToast = () => useContext(ToastCtx)?.toast || (() => {});

function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const toast = useCallback((msg, type = "info", opts = {}) => {
    const id = Math.random().toString(36).slice(2);
    setToasts(t => [...t, { id, msg, type, ...opts }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), opts.duration || 2800);
  }, []);
  return (
    <ToastCtx.Provider value={{ toast }}>
      {children}
      <div style={{ position: "fixed", top: 70, left: "50%", transform: "translateX(-50%)", zIndex: 9999, display: "flex", flexDirection: "column", gap: 8, pointerEvents: "none", width: "calc(100% - 32px)", maxWidth: 420 }}>
        {toasts.map(t => {
          const bg = t.type === "success" ? "#16A34A" : t.type === "error" ? "#DC2626" : t.type === "warning" ? "#F59E0B" : "#111827";
          const icon = t.type === "success" ? "✅" : t.type === "error" ? "⚠️" : t.type === "warning" ? "⏱️" : "ℹ️";
          return (
            <div key={t.id} style={{ background: bg, color: "#fff", padding: "12px 18px", borderRadius: 12, fontWeight: 700, fontSize: 13, boxShadow: "0 10px 32px rgba(0,0,0,0.22)", display: "flex", alignItems: "center", gap: 10, animation: "slideInTop 0.22s ease-out", pointerEvents: "auto" }}>
              <span style={{ fontSize: 16 }}>{icon}</span>
              <span style={{ flex: 1 }}>{t.msg}</span>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}

// ===========================================================================
// PREMIUM COMPONENTS
// ===========================================================================
function Skeleton({ w, h = 20, r = 8, style }) {
  return (
    <div style={{
      width: w || "100%", height: h, borderRadius: r,
      background: "linear-gradient(90deg, rgba(0,0,0,0.06) 25%, rgba(0,0,0,0.12) 50%, rgba(0,0,0,0.06) 75%)",
      backgroundSize: "200% 100%", animation: "shimmer 1.4s infinite",
      ...style,
    }} />
  );
}

function AnimatedNumber({ value, duration = 600, format = true }) {
  const [display, setDisplay] = useState(0);
  const prevRef = useRef(0);
  useEffect(() => {
    const from = prevRef.current;
    const to = Number(value) || 0;
    const start = Date.now();
    let raf;
    const tick = () => {
      const p = Math.min(1, (Date.now() - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(Math.round(from + (to - from) * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
      else prevRef.current = to;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <>{format ? inr(display) : display}</>;
}

function Confetti({ show, duration = 1500 }) {
  const [items] = useState(() => Array.from({ length: 40 }, (_, i) => ({
    id: i,
    left: Math.random() * 100,
    delay: Math.random() * 0.3,
    dur: 1 + Math.random() * 0.8,
    color: ["#DC2626", "#16A34A", "#F59E0B", "#2563EB", "#EC4899", "#8B5CF6"][i % 6],
    size: 6 + Math.random() * 8,
  })));
  if (!show) return null;
  return (
    <div style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 9999, overflow: "hidden" }}>
      {items.map(p => (
        <div key={p.id} style={{
          position: "absolute", left: p.left + "%", top: -20,
          width: p.size, height: p.size,
          background: p.color, borderRadius: "50%",
          animation: `confettiFall ${p.dur}s ease-out ${p.delay}s forwards`,
        }} />
      ))}
    </div>
  );
}

function ModalShell({ C, open, onClose, isMobile, title, icon, children, maxWidth = 400 }) {
  if (!open) return null;
  return (
    <div onClick={onClose} style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)",
      backdropFilter: "blur(6px)", WebkitBackdropFilter: "blur(6px)",
      zIndex: 500, display: "flex",
      alignItems: isMobile ? "flex-end" : "center",
      justifyContent: "center", padding: isMobile ? 0 : 16,
      animation: "fadeIn 0.15s ease-out",
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: C.card, borderRadius: isMobile ? "20px 20px 0 0" : 16,
        padding: 24, width: "100%", maxWidth: isMobile ? "100%" : maxWidth,
        maxHeight: isMobile ? "92dvh" : "88dvh", overflowY: "auto",
        animation: isMobile ? "slideUp 0.25s cubic-bezier(0.16, 1, 0.3, 1)" : "scaleIn 0.18s ease-out",
        boxShadow: "0 -8px 40px rgba(0,0,0,0.25)",
      }}>
        {isMobile && (
          <div style={{ width: 40, height: 4, background: C.line, borderRadius: 2, margin: "0 auto 16px" }} />
        )}
        {(title || icon) && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
            {icon && <div style={{ fontSize: 28 }}>{icon}</div>}
            {title && <div style={{ fontSize: 20, fontWeight: 800, color: C.ink }}>{title}</div>}
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

function ConnectionBadge() {
  const online = useOnline();
  if (online) return null;
  return (
    <div style={{
      position: "fixed", top: 0, left: 0, right: 0,
      background: "#F97316", color: "#fff", padding: "10px 16px",
      fontWeight: 800, fontSize: 12, textAlign: "center",
      boxShadow: "0 8px 24px rgba(0,0,0,0.24)",
      zIndex: 9999,
    }}>
      Offline Mode — Orders local save ho rahe hain, net aane par sync honge
    </div>
  );
}

function Spinner({ size = 16, color = "#fff" }) {
  return (
    <span style={{
      display: "inline-block", width: size, height: size,
      border: `2px solid ${color}55`, borderTopColor: color,
      borderRadius: "50%", animation: "spinnerRotate 0.7s linear infinite",
      verticalAlign: "middle",
    }} />
  );
}

// ===========================================================================
// SPLASH SCREEN
// ===========================================================================
function SplashScreen({ C }) {
  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: C.bg, fontFamily: "system-ui, sans-serif", flexDirection: "column", gap: 20 }}>
      <div style={{ width: 100, height: 100, background: `linear-gradient(135deg, ${C.gold} 0%, ${C.goldDark} 100%)`, borderRadius: 24, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 52, boxShadow: `0 20px 60px ${C.gold}55`, animation: "successBounce 0.6s ease-out" }}>🍽️</div>
      <div style={{ fontWeight: 900, fontSize: 22, color: C.ink, letterSpacing: "-0.02em" }}>Eat & Park Restaurant</div>
      <div style={{ fontWeight: 600, fontSize: 12, color: C.gray, textTransform: "uppercase", letterSpacing: 2 }}>Staff POS</div>
      <div style={{ display: "flex", gap: 6, marginTop: 12 }}>
        {[0, 1, 2].map(i => (
          <div key={i} style={{ width: 8, height: 8, borderRadius: "50%", background: C.red, animation: "pulse 1s infinite", animationDelay: `${i * 0.15}s` }} />
        ))}
      </div>
    </div>
  );
}


// ===========================================================================
// 📋 ESTIMATE PANEL v4 — full rule table (sabzi/starter/roti/rice/biryani/dal/snacks...), persistent items
// ===========================================================================
//LOGIC-START
// 👉 Apne hisaab se numbers yahan badal sakte ho.
// per = [Kam, Normal, Zyada] per log.
// pieces:true => per = per log piece, plate = ek plate me default piece (naam me "(4pc)" ho to wahi)
//               extra = 2+ item hon to per log total piece itna badhta hai ((item ginti - 1) x extra)
// pieces nahi => per = per log plate/unit
const EST_LEVELS = [
  { id: "kam", label: "Kam", i: 0 },
  { id: "normal", label: "Normal", i: 1 },
  { id: "zyada", label: "Zyada", i: 2 },
];
const EST_RULES = {
  pc:      { label: "sabzi/dry",     pieces: true, per: [2, 3, 4],       extra: 1,   plate: 8 },
  starter: { label: "starter/kabab", pieces: true, per: [1.5, 2, 3],     extra: 0.5, plate: 6 },
  momo:    { label: "momos/spring roll", pieces: true, per: [3, 4, 6],   extra: 2,   plate: 8 },
  roti:    { label: "roti/naan",     per: [2, 2, 3],         unit: "roti" },
  rice:    { label: "rice/pulao",    per: [0.33, 0.4, 0.5],  unit: "plate" },
  biryani: { label: "biryani",       per: [0.5, 0.6, 0.75],  unit: "plate" },
  dal:     { label: "dal",           per: [0.25, 0.33, 0.4], unit: "plate" },
  noodle:  { label: "noodles/pasta", per: [0.4, 0.5, 0.7],   unit: "plate" },
  fries:   { label: "fries",         per: [0.3, 0.5, 0.6],   unit: "plate" },
  pizza:   { label: "pizza",         per: [0.35, 0.4, 0.5],  unit: "pizza" },
  snack:   { label: "roll/burger",   per: [0.75, 1, 1.25],   unit: "pc" },
  soup:    { label: "soup",          per: [0.75, 1, 1],      unit: "bowl" },
  dessert: { label: "dessert",       per: [0.75, 1, 1.25],   unit: "pc" },
  side:    { label: "raita/salad",   per: [0.25, 0.3, 0.4],  unit: "plate" },
  papad:   { label: "papad",         per: [1, 1, 1.5],       unit: "pc" },
  thali:   { label: "thali/combo",   per: [1, 1, 1],         unit: "plate" },
  drink:   { label: "drink/shake",   per: [0.75, 1, 1],      unit: "pc" },
  water:   { label: "water",         per: [0.2, 0.2, 0.2],   unit: "litre bottle" },
};

function estKind(m) {
  const n = String(m.name || "").toLowerCase();
  const t = n + " " + String(m.category || "").toLowerCase();
  if (/thali|combo/.test(n)) return "thali";
  if (/roti|naan|paratha|parotta|parantha|kulcha|phulka|chapati/.test(n)) return "roti";
  if (/biryani|biriyani/.test(n)) return "biryani";
  if (/\brice\b|pulao|pulav/.test(n)) return "rice";
  if (/\bdal\b|daal|dhal/.test(n)) return "dal";
  if (/\bwater\b|mineral|bisleri/.test(n)) return "water";
  if (/pizza/.test(n)) return "pizza";
  if (/momo|dumpling|dim ?sum|spring roll/.test(n)) return "momo";
  if (/roll|burger|sandwich|wrap|maggi/.test(n)) return "snack";
  if (/soup|shorba/.test(n)) return "soup";
  if (/shake|lassi|juice|mojito|coffee|\btea\b|chai|cold drink|coke|pepsi|sprite|thums|soda|lemonade|mocktail|smoothie|buttermilk|chaas|sharbat/.test(n)) return "drink";
  if (/ice ?cream|kulfi|falooda|brownie|halwa|jalebi|gulab|rasgulla|rasmalai|kheer|sundae|dessert|sweet(?! corn)|cake|pastry|rabri/.test(n)) return "dessert";
  if (/noodle|chowmein|chow mein|chaumin|hakka|pasta|macaroni/.test(n)) return "noodle";
  if (/fries|wedges|finger chips/.test(n)) return "fries";
  if (/raita|salad|chutney|achar|pickle/.test(n)) return "side";
  if (/papad/.test(n)) return "papad";
  if (/tikka|kabab|kebab|seekh|tandoori|tangdi|reshmi|malai chaap|lollipop|\b65\b|crispy|nugget|wings|afghani|achari|hariyali|bbq|barbeque|pakora|pakoda|cutlet|tikki|\bfry\b/.test(n)
      && !/masala|gravy|kadai|kadhai|handi|korma|curry|makhani|butter|lababdar|bhuna|rogan|do pyaza/.test(n)) return "starter";
  if (/paneer|mushroom|chicken|mutton|fish|egg|manchurian|chilly|chilli|kadai|kadhai|masala|curry|soya|chaap|veg|gobi|aloo|sabzi|handi|korma|butter|dum|bhurji|kofta|palak|matar|tadka|lababdar|bhuna|rogan|starter|main|gravy|dry|chinese/.test(t)) return "pc";
  return "other";
}
function estPcPerPlate(name, def) {
  const mm = String(name || "").match(/(\d+)\s*(pc|pcs|piece|pieces)\b/i);
  return mm && Number(mm[1]) > 0 ? Number(mm[1]) : def;
}
const estFmt = (n) => String(Math.round(n * 100) / 100);
const estCeil = (x) => Math.max(1, Math.ceil(x - 0.05));
function estTag(m) {
  const r = EST_RULES[estKind(m)];
  if (!r) return "manual qty";
  return r.label + (r.pieces ? " · " + estPcPerPlate(m.name, r.plate) + " pc" : "");
}
function estLegend(lv) {
  const g = (k) => estFmt(EST_RULES[k].per[lv.i]);
  return "Per log: sabzi " + g("pc") + " pc · starter " + g("starter") + " pc · roti " + g("roti") + " · rice " + g("rice") + " · biryani " + g("biryani") + " · dal " + g("dal") + " plate";
}

// items: [{id,name,price,qty}], menuById: {id: menuItem}, pax: number, lv: EST_LEVELS entry
// return: { [id]: { qty, note } }  (sirf wahi items jinka rule hai)
function estCompute(items, menuById, pax, lv) {
  const groups = {};
  items.forEach((i) => {
    const k = estKind(menuById[i.id] || i);
    if (EST_RULES[k]) (groups[k] = groups[k] || []).push(i);
  });
  const out = {};
  Object.keys(groups).forEach((k) => {
    const r = EST_RULES[k], arr = groups[k], n = arr.length;
    if (r.pieces) {
      const pool = r.per[lv.i] + r.extra * (n - 1); // per log total piece (is type ki sab dish mila ke)
      const share = pool / n;                         // per log, is dish ke piece
      arr.forEach((it) => {
        const per = estPcPerPlate(it.name, r.plate);
        const pieces = share * pax;
        const qty = estCeil(pieces / per);
        out[it.id] = { qty, note: pax + " log x " + estFmt(share) + " pc = " + Math.round(pieces) + " pc / " + per + " pc plate = " + qty + " plate" };
      });
    } else {
      const each = r.per[lv.i];
      const total = (pax * each) / n;
      arr.forEach((it) => {
        const qty = estCeil(total);
        out[it.id] = { qty, note: pax + " log x " + estFmt(each) + " " + r.unit + (n > 1 ? " / " + n + " item" : "") + " = " + qty };
      });
    }
  });
  return out;
}
//LOGIC-END

function EstStepper({ C, q, onChange, size = 32 }) {
  const b = { width: size, height: size, border: "none", fontSize: 17, fontWeight: 900, cursor: "pointer", padding: 0, fontFamily: "inherit" };
  return (
    <div style={{ display: "flex", alignItems: "center", border: "1.5px solid " + C.gold, borderRadius: 10, overflow: "hidden", flexShrink: 0, background: C.card }}>
      <button onClick={() => onChange(q - 1)} style={{ ...b, background: C.cardAlt, color: C.ink }}>−</button>
      <span style={{ minWidth: 30, textAlign: "center", fontWeight: 900, fontSize: 14, color: C.ink, fontFamily: "monospace" }}>{q}</span>
      <button onClick={() => onChange(q + 1)} style={{ ...b, background: C.gold, color: "#fff" }}>+</button>
    </div>
  );
}

function EstimatePanel({ C, menu, orders, isMobile, items, setItems, persons, setPersons, onClose, onMoveToCart }) {
  const haptic = useHaptic();
  const toast = useToast();
  const [search, setSearch] = React.useState("");
  const dSearch = useDebounce(search, 150);
  const [catFilter, setCatFilter] = React.useState("All");
  const [showSel, setShowSel] = React.useState(false);
  const [level, setLevel] = React.useState(() => { try { return localStorage.getItem("staff_estimate_level") || "normal"; } catch (e) { return "normal"; } });

  // === PARTY MODE ===
  const [partyBookings, setPartyBookings] = React.useState(() => {
    try { return JSON.parse(localStorage.getItem("party_bookings_v1") || "[]"); } catch (e) { return []; }
  });
  React.useEffect(() => {
    try { localStorage.setItem("party_bookings_v1", JSON.stringify(partyBookings)); } catch (e) {}
  }, [partyBookings]);


  const lv = EST_LEVELS.find((l) => l.id === level) || EST_LEVELS[1];
  const pax = Math.max(1, Number(persons) || 1);
  const total = items.reduce((s, i) => s + i.price * i.qty, 0);
  const count = items.reduce((s, i) => s + i.qty, 0);
  const qtyOf = (id) => { const it = items.find((p) => p.id === id); return it ? it.qty : 0; };

  const menuById = React.useMemo(() => { const o = {}; menu.forEach((m) => { o[m.id] = m; }); return o; }, [menu]);
  const sug = React.useMemo(() => estCompute(items, menuById, pax, lv), [items, menuById, pax, lv]);

  const pickLevel = (id) => { haptic(6); setLevel(id); try { localStorage.setItem("staff_estimate_level", id); } catch (e) {} };

  const setQty = (m, q) => {
    haptic(6);
    const parsed = (q === "" || q === "." || q === "-") ? 0 : parseFloat(q);
    const finalQty = isNaN(parsed) ? 0 : Math.round(parsed * 100) / 100;
    setItems((prev) => {
      if (finalQty <= 0) return prev.filter((p) => p.id !== m.id);
      if (prev.some((p) => p.id === m.id)) return prev.map((p) => (p.id === m.id ? { ...p, qty: finalQty } : p));
      return [...prev, { id: m.id, name: m.name, price: Number(m.price) || 0, qty: finalQty }];
    });
  };
  const removeId = (id) => setItems((prev) => prev.filter((p) => p.id !== id));
  const clearAll = () => {
    if (!items.length) return;
    if (window.confirm("Estimate ke saare items hata dein?")) { setItems([]); setShowSel(false); }
  };
  const applyAuto = () => {
    if (!items.length) { toast("Pehle items add karo, phir Auto qty dabao", "warning"); return; }
    const n = Object.keys(sug).length;
    if (!n) { toast("In items ke liye auto rule nahi hai, qty khud badlo", "warning"); return; }
    haptic(12);
    setItems((prev) => prev.map((p) => (sug[p.id] ? { ...p, qty: sug[p.id].qty } : p)));
    setShowSel(true);
    toast("✅ " + n + " items ki qty " + pax + " log ke hisaab se set ho gayi", "success");
  };
  const setPax = (v) => {
    if (v === "") { setPersons(""); return; }
    const n = Math.max(1, Math.min(999, parseInt(v, 10) || 1));
    setPersons(n);
  };

  const categories = React.useMemo(
    () => ["All", ...Array.from(new Set(menu.map((m) => m.category).filter(Boolean)))],
    [menu]
  );

  const popular = React.useMemo(() => {
    const cnt = {};
    (orders || []).forEach((o) => {
      if (o.status === "cancelled") return;
      (o.items || []).forEach((it) => { cnt[it.itemId] = (cnt[it.itemId] || 0) + (Number(it.qty) || 0); });
    });
    const seen = new Set();
    return menu
      .filter((m) => m.available !== false && cnt[m.id])
      .sort((a, b) => cnt[b.id] - cnt[a.id])
      .filter((m) => { const k = String(m.name || "").trim().toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, 8);
  }, [orders, menu]);

  const filtered = React.useMemo(() => {
    const s = dSearch.trim().toLowerCase();
    return menu.filter((m) =>
      m.available !== false &&
      (catFilter === "All" || m.category === catFilter) &&
      (!s || String(m.name || "").toLowerCase().includes(s))
    );
  }, [menu, dSearch, catFilter]);

  const chip = (active) => ({
    padding: "7px 14px", borderRadius: 20, border: "1px solid " + (active ? C.gold : C.line),
    background: active ? C.gold : C.card, color: active ? "#fff" : C.gray,
    fontWeight: 700, fontSize: 12, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0, fontFamily: "inherit",
  });
  const sb = { width: 36, height: 36, border: "none", fontSize: 18, fontWeight: 900, cursor: "pointer", padding: 0, fontFamily: "inherit" };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.55)", backdropFilter: "blur(4px)", zIndex: 9999, display: "flex", alignItems: isMobile ? "flex-end" : "center", justifyContent: "center", padding: isMobile ? 0 : 16 }} onClick={onClose}>
      <div className="ep-modal" onClick={(e) => e.stopPropagation()} style={{ textAlign: "left", background: C.card, color: C.ink, borderRadius: isMobile ? "20px 20px 0 0" : 16, width: "100%", maxWidth: isMobile ? "100%" : 620, height: isMobile ? "94dvh" : "88dvh", display: "flex", flexDirection: "column", overflow: "hidden", animation: isMobile ? "slideUp .25s ease-out" : "scaleIn .18s ease-out", boxShadow: "0 -8px 40px rgba(0,0,0,.25)" }}>

        {/* HEADER */}
        <div style={{ padding: "14px 16px 10px", borderBottom: "1px solid " + C.line, flexShrink: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div style={{ fontSize: 19, fontWeight: 900, color: "#F8FAFC", background: "#151B2B", borderRadius: 7, padding: "4px 8px" }}>📋 Estimate</div>
                          </div>
            <button onClick={onClose} style={{ background: C.cardAlt, border: "none", borderRadius: "50%", width: 34, height: 34, fontSize: 15, cursor: "pointer", color: C.ink }}>✕</button>
          </div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: C.cardAlt, borderRadius: 12, padding: "8px 12px", marginBottom: 8 }}>
            <span style={{ fontWeight: 800, fontSize: 13 }}>👥 Kitne log?</span>
            <div style={{ display: "flex", alignItems: "center", border: "1.5px solid " + C.gold, borderRadius: 10, overflow: "hidden", background: C.card }}>
              <button onClick={() => setPax(pax - 1)} style={{ ...sb, background: C.cardAlt, color: C.ink }}>−</button>
              <input type="number" inputMode="numeric" min="1" value={persons} onChange={(e) => setPax(e.target.value)} onFocus={(e) => e.target.select()} style={{ width: 62, height: 36, border: "none", textAlign: "center", fontSize: 16, fontWeight: 900, fontFamily: "monospace", background: C.card, color: C.ink, outline: "none", boxSizing: "border-box" }} />
              <button onClick={() => setPax(pax + 1)} style={{ ...sb, background: C.gold, color: "#fff" }}>+</button>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {EST_LEVELS.map((l) => (
              <button key={l.id} onClick={() => pickLevel(l.id)} style={{ padding: "7px 12px", borderRadius: 20, border: "1.5px solid " + (level === l.id ? C.gold : C.line), background: level === l.id ? C.goldLight : C.card, color: level === l.id ? C.goldText : C.gray, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>{l.label}</button>
            ))}
            <button onClick={applyAuto} style={{ marginLeft: "auto", padding: "8px 14px", borderRadius: 10, border: "none", background: "linear-gradient(135deg, " + C.gold + " 0%, " + C.goldDark + " 100%)", color: "#fff", fontWeight: 900, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>⚡ Auto qty</button>
          </div>
          <div style={{ fontSize: 10, color: C.gray, fontWeight: 700, marginTop: 6, lineHeight: 1.4 }}>
            {estLegend(lv)}
          </div>
        </div>

        {/* SCROLL AREA */}
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "12px 16px" }}>
          <input placeholder="🔍 Item search..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: "100%", padding: "11px 14px", borderRadius: 10, border: "1.5px solid " + C.line, fontSize: 14, boxSizing: "border-box", background: C.card, color: C.ink, outline: "none", marginBottom: 10 }} />

          {!search.trim() && catFilter === "All" && popular.length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: C.gray, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>🔥 Zyada bikne wale (tap = +1)</div>
              <div className="ep-noscroll" style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 4 }}>
                {popular.map((m) => {
                  const q = qtyOf(m.id);
                  return (
                    <button key={m.id} onClick={() => setQty(m, q + 1)} style={{ padding: "8px 12px", borderRadius: 20, border: "1.5px solid " + C.gold, background: q ? C.gold : C.goldLight, color: q ? "#fff" : C.goldText, fontWeight: 800, fontSize: 12, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0, fontFamily: "inherit" }}>{m.name}{q ? " ×" + q : ""}</button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="ep-noscroll" style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 8 }}>
            {categories.map((c) => (
              <button key={c} onClick={() => setCatFilter(c)} style={chip(catFilter === c)}>{c}</button>
            ))}
          </div>

          <div style={{ border: "1px solid #30394c", borderRadius: 12, overflow: "hidden", background: "#151B2B" }}>
            {filtered.map((m) => {
              const q = qtyOf(m.id);
              return (
                <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderBottom: "1px solid #30394c", background: q > 0 ? "#252B3A" : "#151B2B" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#F8FAFC", lineHeight: 1.25 }}>{m.name}</div>
                    <div style={{ fontSize: 12, fontWeight: 800, color: "#E5C158", fontFamily: "monospace", marginTop: 2 }}>{inr(m.price)}<span style={{ marginLeft: 8, fontSize: 10, color: "#CBD5E1", fontWeight: 700, fontFamily: "system-ui, sans-serif" }}>{estTag(m)}</span></div>
                  </div>
                  {q > 0
                    ? <EstStepper C={C} q={q} onChange={(v) => setQty(m, v)} />
                    : <button onClick={() => setQty(m, 1)} style={{ padding: "8px 16px", borderRadius: 10, border: "1.5px solid " + C.gold, background: "transparent", color: C.goldText, fontWeight: 800, fontSize: 13, cursor: "pointer", fontFamily: "inherit", flexShrink: 0 }}>+ Add</button>}
                </div>
              );
            })}
            {filtered.length === 0 && <div style={{ padding: 24, textAlign: "center", color: "#CBD5E1", fontSize: 13 }}>Koi item nahi mila</div>}
          </div>
        </div>

        {/* FOOTER */}
        <div style={{ borderTop: "2px solid " + C.line, background: C.card, padding: "10px 16px 14px", flexShrink: 0 }}>
          {showSel && items.length > 0 && (
            <div style={{ maxHeight: isMobile ? 150 : 190, overflowY: "auto", marginBottom: 8, border: "1px solid " + C.line, borderRadius: 10 }}>
              {items.map((i) => {
                const s = sug[i.id];
                return (
                  <div key={i.id} style={{ padding: "7px 10px", borderBottom: "1px dashed " + C.line }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ flex: 1, fontSize: 12, fontWeight: 700, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{i.name}</span>
                      <EstStepper C={C} q={i.qty} onChange={(v) => setQty(i, v)} size={26} />
                      <span style={{ width: 60, textAlign: "right", fontSize: 12, fontWeight: 900, fontFamily: "monospace" }}>{inr(i.price * i.qty)}</span>
                      <button onClick={() => removeId(i.id)} style={{ border: "none", background: "transparent", color: C.red, fontSize: 15, cursor: "pointer", padding: 2 }}>✕</button>
                    </div>
                    {s && (
                      <div style={{ fontSize: 10, color: C.gray, fontWeight: 700, marginTop: 3 }}>
                        {s.note}
                        {s.qty !== i.qty && <button onClick={() => setQty(i, s.qty)} style={{ marginLeft: 6, border: "1px solid " + C.gold, background: "transparent", color: C.goldText, borderRadius: 8, fontSize: 10, fontWeight: 800, padding: "1px 7px", cursor: "pointer", fontFamily: "inherit" }}>→ {s.qty} karo</button>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, gap: 8 }}>
            <button onClick={() => setShowSel((v) => !v)} disabled={!items.length} style={{ border: "none", background: "transparent", color: C.goldText, fontWeight: 800, fontSize: 12, cursor: items.length ? "pointer" : "default", padding: 0, fontFamily: "inherit" }}>
              {items.length} item ({count} qty) {items.length ? (showSel ? "▼" : "▲") : ""}
            </button>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 20, fontWeight: 900, color: C.goldText, fontFamily: "monospace", lineHeight: 1.1 }}>{inr(total)}</div>
              <div style={{ fontSize: 11, color: C.gray, fontWeight: 700 }}>Per person {inr(Math.round(total / pax))}</div>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={clearAll} disabled={!items.length} style={{ padding: "13px 16px", border: "1.5px solid " + (items.length ? C.red : C.line), borderRadius: 12, background: "transparent", color: items.length ? C.red : C.gray, fontWeight: 800, fontSize: 13, cursor: items.length ? "pointer" : "not-allowed", fontFamily: "inherit" }}>Clear</button>
            <button disabled={!items.length} onClick={() => onMoveToCart(items)} style={{ flex: 1, padding: 13, border: "none", borderRadius: 12, background: items.length ? "linear-gradient(135deg, " + C.green + " 0%, #15803D 100%)" : C.line, color: items.length ? "#fff" : C.gray, fontSize: 15, fontWeight: 900, cursor: items.length ? "pointer" : "not-allowed", fontFamily: "inherit" }}>✅ Cart me bhejo</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ===========================================================================
// MAIN APP
// ===========================================================================
const NAV_GROUPS = [
  {
    id: "pos-floor",
    label: "POS & Floor",
    icon: "tables",
    defaultTab: "tables",
    tabs: [
      { id: "tables", label: "Tables", primary: true },
      { id: "parcel", label: "Parcel", primary: true },
      { id: "estimate", label: "Estimate", primary: true, action: "estimate" },
      { id: "bookings", label: "Bookings", primary: true },
    ],
  },
  {
    id: "orders",
    label: "Orders",
    icon: "orders",
    defaultTab: "orders",
    tabs: [
      { id: "orders", label: "Orders", primary: true },
      { id: "kot", label: "Kitchen", primary: true },
      { id: "history", label: "History", primary: true },
    ],
  },
  {
    id: "finance",
    label: "Finance",
    icon: "dashboard",
    defaultTab: "dashboard",
    tabs: [
      { id: "dashboard", label: "Dashboard", primary: true },
      { id: "expenses", label: "Kharcha", primary: true },
      { id: "reports", label: "Reports", primary: true },
      { id: "day-close", label: "Day Close", primary: true },
      { id: "profit-loss", label: "Profit & Loss" },
    ],
  },
  {
    id: "inventory",
    label: "Inventory",
    icon: "stock",
    defaultTab: "menu",
    tabs: [
      { id: "menu", label: "Menu", primary: true },
      { id: "inventory", label: "Saman", primary: true },
      { id: "vendors", label: "Vendors", primary: true },
      { id: "import", label: "Import", primary: true },
      { id: "stock", label: "Stock" },
    ],
  },
  {
    id: "people",
    label: "People",
    icon: "attendance",
    defaultTab: "attendance",
    tabs: [
      { id: "attendance", label: "Staff & Payroll", primary: true },
      { id: "customers", label: "Customers", primary: true },
      { id: "parties", label: "Parties" },
    ],
  },
];

function StaffAppInner() {
  const toast = useToast();
  const haptic = useHaptic();

  const [user, setUser] = useState(null);
  const [staffData, setStaffData] = useState(null);
  const passwordChangeRequired = staffData?.mustChangePassword === true;
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const staffLoginInFlightRef = useRef(false);
  const [orders, setOrders] = useState([]);
  const [dueOrders, setDueOrders] = useState([]);
  const [menu, setMenu] = useState([]);
  const [menuBookManagerOpen, setMenuBookManagerOpen] = useState(false);
  const [commandTheme, setCommandTheme] = useState(() => safeStorageGet("staff_command_theme", "light") === "dark" ? "dark" : "light");
  const [parcelMarkupEnabled, setParcelMarkupEnabled] = useState(true);
  const [parcelMarkupPercent, setParcelMarkupPercent] = useState(10);
  const [showMenuImages, setShowMenuImages] = useState(true);
  const [customerAppConfig, setCustomerAppConfig] = useState(DEFAULT_CUSTOMER_APP_CONFIG);
  const [pushState, setPushState] = useState(() => getNotificationPermission());
  const [pushBusy, setPushBusy] = useState(false);
  const [cabinPricing, setCabinPricing] = useState({ enabled: false, cabinTables: [1, 2, 3, 4], adjustmentDirection: "increase", adjustmentType: "percent", value: 10 });
  const [billGstin, setBillGstin] = useState("");
  const [tableLayout, setTableLayout] = useState(null);
  const [activeTab, setActiveTab] = useState("tables");
  const [lastVisitedNavTab, setLastVisitedNavTab] = useState({});
  const [selectedTable, setSelectedTable] = useState(null);
  const [cart, setCart] = useState({});
  const [waiterName, setWaiterName] = useState("");
   const [legacyUI, setLegacyUI] = useState(false);
  const [lang, setLang] = useState(() => safeStorageGet("staff_lang", "en"));
  const [searchTable, setSearchTable] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [feedbackOrder, setFeedbackOrder] = useState(null);
  const [tableMerge, setTableMerge] = useState(null);
  const [tableMove, setTableMove] = useState(null);
  const [splitBillOrder, setSplitBillOrder] = useState(null);
  const [billOrder, setBillOrder] = useState(null);
  const [addMoreMode, setAddMoreMode] = useState(false);
  const [ordersFilter, setOrdersFilter] = useState("all");
  const [ordersRange, setOrdersRange] = useState(null);
  const [detailOrderId, setDetailOrderId] = useState(null);
  const [detailOrderOverride, setDetailOrderOverride] = useState(null);
  const [statusMenuOrderId, setStatusMenuOrderId] = useState(null);
  const [confetti, setConfetti] = useState(false);
  const [whatsAppBillOrder, setWhatsAppBillOrder] = useState(null);
  const [showEstimate, setShowEstimate] = useState(false);
  const [estItems, setEstItems] = useState(() => { try { return JSON.parse(localStorage.getItem("staff_estimate_items") || "[]"); } catch (e) { return []; } });
  const [estPersons, setEstPersons] = useState(() => Number(safeStorageGet("staff_estimate_persons", "0")) || 2);
  useEffect(() => {
    try { localStorage.setItem("staff_estimate_items", JSON.stringify(estItems)); localStorage.setItem("staff_estimate_persons", String(estPersons)); } catch (e) {}
  }, [estItems, estPersons]);
  const [estimatePending, setEstimatePending] = useState(false);
  const [muted, setMuted] = useState(() => safeStorageGet("staff_mute", "0") === "1");
  useEffect(() => {
    if (activeTab !== "orders" && activeTab !== "parcel") {
      setDetailOrderId(null);
      setDetailOrderOverride(null);
      setStatusMenuOrderId(null);
    }
  }, [activeTab]);
  const prevNewIdsRef = useRef(null);
  const [lowCount, setLowCount] = useState(0);
  const [lowItems, setLowItems] = useState([]);
  const [happyHourOffer, setHappyHourOffer] = useState(DEFAULT_HAPPY_HOUR_OFFER);
  // 🔔 Waiter calls listener (unified patch)
  const [calls, setCalls] = useState([]);
  const [loyaltyUsers, setLoyaltyUsers] = useState([]);
  const [bookings, setBookings] = useState([]);
  const prevCallsRef = useRef(0);
  useEffect(() => {
    if (!user || passwordChangeRequired) return;
    const unsub = onSnapshot(
      query(collection(db, "calls"), where("status", "==", "active")),
      (snap) => {
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        setCalls(list);
        if (list.length > prevCallsRef.current) {
          try { if (localStorage.getItem("staff_mute") !== "1") new Audio("https://assets.mixkit.co/active_storage/sfx/951/951-preview.mp3").play().catch(() => {}); } catch (e) {}
        }
        prevCallsRef.current = list.length;
      },
      () => {}
    );
    return () => unsub();
  }, [passwordChangeRequired, user]);
  useEffect(() => {
    if (!user || passwordChangeRequired) return;
    const unsub = onSnapshot(
      collection(db, "loyaltyUsers"),
      (snap) => setLoyaltyUsers(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      () => {}
    );
    return () => unsub();
  }, [passwordChangeRequired, user]);
  useEffect(() => {
    if (!user || passwordChangeRequired) return;
    const unsub = onSnapshot(
      collection(db, "bookings"),
      (snap) => setBookings(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      () => {}
    );
    return () => unsub();
  }, [passwordChangeRequired, user]);
  const resolveCall = async (id) => {
    try { await updateDoc(doc(db, "calls", id), { status: "resolved", resolvedAt: Date.now() }); }
    catch (e) { setCalls(prev => prev.filter(c => c.id !== id)); }
  };
  useEffect(() => {
    if (!user || passwordChangeRequired) return;
    let invItems = [], invStock = {};
    const calc = () => {
      const low = invItems.filter((it) => Number(it.min) > 0 && invStock[it.id] !== undefined && Number(invStock[it.id]) <= Number(it.min));
      setLowCount(low.length);
      setLowItems(low.map((it) => ({ ...it, stock: invStock[it.id] })).sort((a, b) => a.name.localeCompare(b.name)));
    };
    const u1 = onSnapshot(doc(db, "inventory", "items"), (s) => { invItems = s.exists() && Array.isArray(s.data().list) ? s.data().list : []; calc(); }, () => {});
    const u2 = onSnapshot(doc(db, "inventory", "state"), (s) => { invStock = s.exists() ? (s.data().stock || {}) : {}; calc(); }, () => {});
    return () => { u1(); u2(); };
  }, [passwordChangeRequired, user]);
  useEffect(() => {
    if (!user || passwordChangeRequired) {
      setHappyHourOffer(DEFAULT_HAPPY_HOUR_OFFER);
      return undefined;
    }
    return onSnapshot(doc(db, "settings", "happyHour"), snapshot => {
      setHappyHourOffer(normalizeHappyHourOffer(snapshot.exists() ? snapshot.data() : null));
    }, error => {
      console.error("Happy Hour settings listener:", error);
      toast(`Happy Hour settings load nahi hue: ${getErrorMessage(error)}`, "error");
    });
  }, [passwordChangeRequired, toast, user]);
  const [viewMode, setViewMode] = useState(() => safeStorageGet("staff_view_mode", "auto"));
  const [autoMobile, setAutoMobile] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 768px)").matches);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const handler = (e) => setAutoMobile(e.matches);
    if (mq.addEventListener) mq.addEventListener("change", handler);
    else mq.addListener(handler);
    return () => { if (mq.removeEventListener) mq.removeEventListener("change", handler); else mq.removeListener(handler); };
  }, []);

  useEffect(() => { try { localStorage.setItem("staff_view_mode", viewMode); } catch (_) {} }, [viewMode]);
  useEffect(() => { safeStorageSet("staff_command_theme", commandTheme); }, [commandTheme]);

  const isMobile = viewMode === "mobile" || (viewMode === "auto" && autoMobile);
  const cycleViewMode = () => { haptic(15); setViewMode(m => m === "auto" ? "mobile" : m === "mobile" ? "desktop" : "auto"); };

  const C = commandTheme === "dark" ? VELOX_DARK : VELOX_LIGHT;
  const isOwner = ADMIN_ROLES.includes(normalizeRole(staffData?.role));
  const roleKey = normalizeRole(staffData?.role);
  const canManageMenu = ["admin", "owner", "manager"].includes(roleKey);
  const canManagePartyDue = ["admin", "owner", "manager", "cashier"].includes(roleKey);
  const preferredRoleTab = roleKey === "chef"
    ? "kot"
    : roleKey === "cashier"
      ? "history"
      : "tables";
  const roleAllowedTabs = roleKey === "chef"
    ? new Set(["kot", "orders"])
    : roleKey === "cashier"
      ? new Set(["tables", "parcel", "orders", "history", "parties"])
      : roleKey === "waiter"
        ? new Set(["tables", "parcel", "orders", "history"])
        : roleKey === "delivery"
          ? new Set(["parcel", "orders"])
          : roleKey === "staff"
                  ? new Set(["tables", "parcel", "orders", "history"])
            : null;
  const isNavItemVisible = item => item.action === "estimate"
    || (item.id !== "attendance" || isOwner)
          && (item.id !== "menu" || canManageMenu)
          && (item.id === "vendors" || !roleAllowedTabs || roleAllowedTabs.has(item.id));
  const visibleNavGroups = NAV_GROUPS.map(group => ({
    ...group,
    visibleTabs: group.tabs.filter(isNavItemVisible),
  })).filter(group => group.visibleTabs.length > 0);

  useEffect(() => {
    if (!staffData) return;
    setActiveTab((current) => {
      if (roleAllowedTabs && current !== "vendors" && !roleAllowedTabs.has(current)) return preferredRoleTab;
      return current;
    });
  }, [staffData, roleKey]);
  useEffect(() => {
    const group = NAV_GROUPS.find(navGroup => navGroup.tabs.some(item => item.id === activeTab && !item.action));
    if (group) {
      setLastVisitedNavTab(previous => previous[group.id] === activeTab ? previous : { ...previous, [group.id]: activeTab });
    }
  }, [activeTab]);

  useEffect(() => { document.body.style.background = C.bg; }, [C.bg]);

  // Auth
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (staffLoginInFlightRef.current) return;
      if (u && !u.isAnonymous) {
        try {
          await u.getIdToken();
          const s = await getDoc(doc(db, "staff", u.uid));
          if (s.exists() && s.data().active !== false) {
            if (s.data().role === "delivery") {
              window.location.replace("/delivery");
              return;
            }
            setUser(u);
            setStaffData(s.data());
            setWaiterName(s.data().name || "Staff");
            httpsCallable(functions, "recordStaffAttendance")({ action: "login" })
              .catch((error) => console.error("Staff login attendance record failed:", error));
          } else {
            console.warn("⚠️ staff account inactive or missing");
            await signOut(auth);
            setUser(null);
            setStaffData(null);
          }
        } catch (e) {
          console.error("Auth check error:", e);
          await signOut(auth);
          setUser(null);
          setStaffData(null);
        }
      } else {
        setUser(null);
        setStaffData(null);
      }
      setLoading(false);
    });
    return () => unsub();
  }, []);
  const saveShowMenuImages = async (enabled) => {
    const next = Boolean(enabled);
    await setDoc(doc(db, "settings", "menu"), { showMenuImages: next }, { merge: true });
    setShowMenuImages(next);
  };
  const saveCustomerAppConfig = async (nextConfig) => {
    const normalized = normalizeCustomerAppConfig(nextConfig);
    await setDoc(doc(db, "settings", "menu"), { customerAppConfig: normalized }, { merge: true });
    setCustomerAppConfig(normalized);
  };
  const saveParcelPricing = async (enabled, percent) => {
    const parsedPercent = Number(percent);
    if (!Number.isFinite(parsedPercent) || parsedPercent < 0 || parsedPercent > 100) {
      throw new Error("Markup must be between 0 and 100.");
    }
    const nextEnabled = Boolean(enabled);
    await setDoc(doc(db, "settings", "menu"), {
      parcelMarkupEnabled: nextEnabled,
      parcelMarkupPercent: parsedPercent,
    }, { merge: true });
    setParcelMarkupEnabled(nextEnabled);
    setParcelMarkupPercent(parsedPercent);
  };
  const saveCabinPricing = async (pricing) => {
    const value = Number(pricing?.value);
    const cabinTables = Array.isArray(pricing?.cabinTables) ? [...new Set(pricing.cabinTables.map(Number).filter(table => Number.isInteger(table) && table >= 1 && table <= 20))] : [];
    if (cabinTables.length !== 4) throw new Error("Select exactly four valid cabin tables.");
    if (!Number.isFinite(value) || value < 0 || (pricing.adjustmentType === "percent" && value > 100)) {
      throw new Error(pricing.adjustmentType === "percent" ? "Cabin percentage must be between 0 and 100." : "Enter a valid non-negative cabin amount.");
    }
    const next = {
      enabled: pricing.enabled === true,
      cabinTables,
      adjustmentDirection: pricing.adjustmentDirection === "decrease" ? "decrease" : "increase",
      adjustmentType: pricing.adjustmentType === "flat" ? "flat" : "percent",
      value,
    };
    await setDoc(doc(db, "settings", "menu"), { cabinPricing: next }, { merge: true });
    setCabinPricing(next);
  };
  const saveBillGstin = async gstNumber => {
    const normalizedGstin = String(gstNumber || "").trim().toUpperCase().slice(0, 15);
    await setDoc(doc(db, "settings", "billSettings"), {
      gstNumber: normalizedGstin,
      updatedAt: Date.now(),
      updatedBy: auth.currentUser?.uid || "",
    }, { merge: true });
    activeBillGstin = normalizedGstin;
    setBillGstin(normalizedGstin);
  };
  const removeBillGstin = async () => {
    await setDoc(doc(db, "settings", "billSettings"), {
      gstNumber: "",
      updatedAt: Date.now(),
      updatedBy: auth.currentUser?.uid || "",
    }, { merge: true });
    activeBillGstin = "";
    setBillGstin("");
  };
  // Data
  useEffect(() => {
    if (!user || passwordChangeRequired) return;
    const startToday = new Date(); startToday.setHours(0,0,0,0);
    // 🔍 DEBUG: Auth state log karo

			console.log("🔐 AUTH STATE:", user ? `Logged in as ${user.uid}` : "NOT LOGGED IN");


		const unsubMenu = onSnapshot(doc(db, "settings", "menu"), (snap) => {
  const menuSettings = snap.exists() ? snap.data() : {};
  setParcelMarkupEnabled(typeof menuSettings.parcelMarkupEnabled === "boolean" ? menuSettings.parcelMarkupEnabled : true);
  setShowMenuImages(typeof menuSettings.showMenuImages === "boolean" ? menuSettings.showMenuImages : true);
  setCustomerAppConfig(normalizeCustomerAppConfig(menuSettings.customerAppConfig));
  const configuredMarkup = Number(menuSettings.parcelMarkupPercent);
  setParcelMarkupPercent(menuSettings.parcelMarkupPercent != null && menuSettings.parcelMarkupPercent !== ""
    && Number.isFinite(configuredMarkup) ? Math.min(100, Math.max(0, configuredMarkup)) : 10);
  const savedCabinPricing = menuSettings.cabinPricing && typeof menuSettings.cabinPricing === "object" ? menuSettings.cabinPricing : {};
  const cabinValue = Number(savedCabinPricing.value);
  const savedCabinTables = Array.isArray(savedCabinPricing.cabinTables)
    ? [...new Set(savedCabinPricing.cabinTables.map(Number).filter(tableNumber => Number.isInteger(tableNumber) && tableNumber >= 1 && tableNumber <= 20))].slice(0, 4)
    : [1, 2, 3, 4];
  setCabinPricing({
    enabled: savedCabinPricing.enabled === true,
    cabinTables: savedCabinTables.length === 4 ? savedCabinTables : [1, 2, 3, 4],
    adjustmentDirection: savedCabinPricing.adjustmentDirection === "decrease" ? "decrease" : "increase",
    adjustmentType: savedCabinPricing.adjustmentType === "flat" ? "flat" : "percent",
    value: Number.isFinite(cabinValue) && cabinValue >= 0 ? cabinValue : 10,
  });
  if (snap.exists() && Array.isArray(menuSettings.items) && menuSettings.items.length > 0) {
    // 🚀 FIX: 3900 items se crash hone se bachane ke liye sirf 150 items load karo
    setMenu(menuSettings.items);
  } else {
    console.warn("⚠️ Menu khali hai. Customer app se pehli baar khulne pe seed hoga.");
    setMenu([]);
  }
}, (err) => { console.error("menu listener:", err); });
    const unsubTableLayout = onSnapshot(doc(db, "settings", "tableLayout"), (snap) => {
      setTableLayout(snap.exists() ? snap.data() : null);
    }, (err) => {
      console.error("table layout listener:", err);
      toast(`Table layout load nahi hua: ${getErrorMessage(err)}`, "error");
    });
    const unsubBillSettings = onSnapshot(doc(db, "settings", "billSettings"), snap => {
      const gstNumber = snap.exists() ? String(snap.data().gstNumber || "").trim().toUpperCase().slice(0, 15) : "";
      activeBillGstin = gstNumber;
      setBillGstin(gstNumber);
    }, error => {
      console.error("Bill settings listener:", error);
      toast(`Bill GST settings load nahi hue: ${getErrorMessage(error)}`, "error");
    });
    const startRange = new Date(); startRange.setDate(startRange.getDate() - 30); startRange.setHours(0,0,0,0);
    const unsubOrders = onSnapshot(query(collection(db, "orders"), where("createdAt", ">=", startRange.getTime())), (snap) => {
      const newOrders = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setOrders(newOrders);
    }, (err) => {
      console.error("🚨 ORDERS LISTENER ERROR:", err.code, err.message);
      if (err.code === "permission-denied") {
        toast("Orders load nahi ho rahe — staff document check karein", "error", { duration: 6000 });
      }
    });
    const unsubDue = onSnapshot(
      query(collection(db, "orders"), where("paymentStatus", "in", ["due", "partial"])),
      (snap) => setDueOrders(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      (err) => {
        if (err.code === "permission-denied") {
          console.warn("🚨 DUE ORDERS ERROR: permission-denied");
        }
      }
    );
    return () => { unsubMenu(); unsubTableLayout(); unsubBillSettings(); unsubOrders(); unsubDue(); };
  }, [passwordChangeRequired, user]);

  useEffect(() => {
    if (!passwordChangeRequired && user && "Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
  }, [passwordChangeRequired, user]);

  const playSound = () => { if (safeStorageGet("staff_mute", "0") === "1") return; try { const a = new Audio("https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3"); a.volume = 0.6; a.play().catch(() => {}); } catch (e) {} };
  const handleEnablePush = async () => {
    if (!user?.uid || pushBusy) return;
    setPushBusy(true);
    try {
      const roleForPush = isOwner ? "admin" : "staff";
      const result = await registerForPushNotifications(user.uid, roleForPush);
      setPushState(result.status);
      toast(result.message, result.ok ? "success" : result.status === "denied" ? "error" : "info", { duration: 4000 });
    } finally {
      setPushBusy(false);
    }
  };
  useEffect(() => {
    if (!user || passwordChangeRequired) return undefined;
    return listenForegroundMessages((payload) => {
      const title = payload?.notification?.title || payload?.data?.title || "New Alert";
      const body = payload?.notification?.body || payload?.data?.body || "";
      playSound();
      toast(body ? `${title} — ${body}` : title, "info", { duration: 5000 });
    });
  }, [passwordChangeRequired, user]);
  const clickSound = () => { try { const a = new Audio("data:audio/wav;base64,UklGRnoGAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQoGAACBhYqFbF1fdJivrJBhNjVgodDbq2EcBj+a2/LDciUFLIHO8tiJNwgZaLvt559NEAxQp+PwtmMcBjiR1/LMeSwFJHfH8N2QQAoUXrTp66hVFApGn+DyvmwhBSuBzvLZiTYIG2m98OScTgwOUarm7blmGgU7k9n1unEiBC13yO/eizEIHWq+8+OWT");
    a.volume = 0.15; a.play().catch(() => {}); } catch (e) {} };

  const newCount = orders.filter(o => o.status === "new" && Math.max(toMillis(o.createdAt), toMillis(o.lastKotAt)) > Date.now() - FRESH_MS).length;
  const parcelCount = orders.filter(isOpenParcel).length;
  /*P13*/ const prevReadyRef = useRef(null);
  useEffect(() => {
    if (true) return; // [KOT-READONLY] ready toast off
    const ready = orders.filter((o) => o.status === "ready" && !o.paid && Date.now() - toMillis(o.createdAt) < OPEN_WINDOW_MS).map((o) => o.id);
    if (prevReadyRef.current === null) { prevReadyRef.current = ready; return; }
    const prev = new Set(prevReadyRef.current);
    const fresh = orders.filter((o) => ready.includes(o.id) && !prev.has(o.id));
    if (fresh.length) {
      fresh.forEach((o) => toast((o.orderType === "parcel" ? "Parcel" : "Table " + o.table) + " READY - serve karo", "success", { duration: 5000 }));
      haptic(40);
    }
    prevReadyRef.current = ready;
  }, [orders]);

  useEffect(() => {
    const now = Date.now();
    const currentMap = new Map();
    orders.forEach(o => {
      if (o.status === "cancelled" || o.paid) return;
      currentMap.set(o.id, {
        kotCount: Array.isArray(o.kots) ? o.kots.length : 1,
        lastKotAt: toMillis(o.lastKotAt),
        status: o.status,
      });
    });

    if (prevNewIdsRef.current === null) {
      prevNewIdsRef.current = currentMap;
      return;
    }

    const prevMap = prevNewIdsRef.current instanceof Map ? prevNewIdsRef.current : new Map();
    const newOrders = [];
    const addedKotOrders = [];

    orders.forEach(o => {
      if (o.status === "cancelled" || o.paid) return;
      const cur = currentMap.get(o.id);
      const prev = prevMap.get(o.id);
      if (!prev) {
        if (o.status === "new" && toMillis(o.createdAt) > now - FRESH_MS) {
          newOrders.push(o);
        }
      } else if (cur && (cur.kotCount > prev.kotCount || cur.lastKotAt > prev.lastKotAt)) {
        addedKotOrders.push({ order: o, kotNumber: cur.kotCount });
      }
    });

    if (newOrders.length > 0 || addedKotOrders.length > 0) {
      playSound();
    }

    newOrders.forEach(o => {
      const place = o.orderType === "parcel" ? "Parcel" : "Table " + o.table;
      const vipLabel = o.customer?.isVip ? " 👑 VIP Elite" : "";
      const syncF = getCustomerOrderFeatures(o);
      const extraBits = [
        syncF.totalDiscount > 0 ? `Disc -₹${syncF.totalDiscount}` : "",
        syncF.claimedReward ? `🎁 ${syncF.claimedReward}` : "",
        syncF.customerTip > 0 ? `Tip ₹${syncF.customerTip}` : "",
      ].filter(Boolean).join(" · ");
      toast(`🛎️ New Order${vipLabel} — ${place} · ${inr(o.finalTotal || 0)}${extraBits ? ` (${extraBits})` : ""}`, "info", { duration: 7000 });
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          new Notification("New Order" + vipLabel, { body: place + " - " + inr(o.finalTotal || 0) + (extraBits ? ` · ${extraBits}` : "") });
        } catch (e) {}
      }
    });

    addedKotOrders.forEach(({ order: o, kotNumber }) => {
      const place = o.orderType === "parcel" ? "Parcel" : "Table " + o.table;
      const cust = o.customer?.name ? ` (${o.customer.name})` : "";
      const body = `${place}${cust} ne doosra order / naye items add kiye! KOT #${kotNumber} · Bill ${inr(o.finalTotal || 0)}`;
      toast(`🔔 ${body}`, "warning", { duration: 7500 });
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          new Notification(`Running Order Updated (KOT #${kotNumber})`, { body });
        } catch (e) {}
      }
    });

    prevNewIdsRef.current = currentMap;
  }, [orders]);

  useEffect(() => {
    document.title = (newCount ? "(" + newCount + ") " : "") + "Eat & Park Staff";
    if (!user || newCount === 0) return;
    const iv = null; // [KOT-READONLY] beep off
    return () => clearInterval(iv);
  }, [newCount, user]);

  // Esc closes modals
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") {
        if (selectedTable) setSelectedTable(null);
        else if (feedbackOrder) setFeedbackOrder(null);
        else if (tableMerge) setTableMerge(null);
        else if (splitBillOrder) setSplitBillOrder(null);
        else if (whatsAppBillOrder) setWhatsAppBillOrder(null);
        else if (sidebarOpen) setSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedTable, feedbackOrder, tableMerge, splitBillOrder, whatsAppBillOrder, sidebarOpen]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError("");
    staffLoginInFlightRef.current = true;
    try {
      await setPersistence(auth, browserLocalPersistence);
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      await cred.user.getIdToken(true);
      let s;
      try {
        s = await getDoc(doc(db, "staff", cred.user.uid));
      } catch (fsErr) {
        if (fsErr?.code === "permission-denied") {
          await cred.user.getIdToken(true);
          await new Promise((resolve) => setTimeout(resolve, 250));
          s = await getDoc(doc(db, "staff", cred.user.uid));
        } else {
          throw fsErr;
        }
      }
      if (!s.exists() || s.data().active === false) {
        await signOut(auth);
        setLoginError("Ye account staff ka nahi hai ya band hai");
      } else {
        const profile = s.data();
        if (profile.role === "delivery") {
          window.location.replace("/delivery");
          return;
        }
        setUser(cred.user);
        setStaffData(profile);
        setWaiterName(profile.name || "Staff");
        setLoading(false);
        httpsCallable(functions, "recordStaffAttendance")({ action: "login" })
          .catch((error) => console.error("Staff login attendance record failed:", error));
        toast("Welcome back!", "success");
      }
    } catch (err) {
      let detail = "";
      if (err?.code === "permission-denied" && auth.currentUser) {
        try {
          const token = await auth.currentUser.getIdToken(true);
          const projectId = db?.app?.options?.projectId || "";
          const resp = await fetch(
            `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/staff/${auth.currentUser.uid}`,
            { headers: { Authorization: `Bearer ${token}` } },
          );
          const bodyText = await resp.text();
          let reason = bodyText;
          try {
            const parsed = JSON.parse(bodyText);
            reason = parsed?.error?.message || parsed?.error?.status || bodyText;
          } catch (_) {}
          detail = resp.ok
            ? ` (REST 200 OK on ${projectId}; SDK WebChannel blocked)`
            : ` (${projectId} HTTP ${resp.status}: ${String(reason).slice(0, 140)})`;
        } catch (probeErr) {
          detail = ` (probe failed: ${probeErr?.message || "unknown"})`;
        }
      }
      const msg = ["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"].includes(err.code) ? "Email ya password galat hai"
        : err.code === "auth/too-many-requests" ? "Bahut zyada try ho gaye, thodi der baad try karo"
        : err.code === "auth/network-request-failed" ? "Internet check karo"
        : err.code === "permission-denied"
          ? `Missing or insufficient permissions (Firestore staff/${auth.currentUser?.uid || "uid"} read blocked)${detail}`
        : err.message;
      setLoginError(msg);
    } finally {
      staffLoginInFlightRef.current = false;
    }
  };

  const handleLogout = async () => {
    try {
      Object.keys(localStorage).filter(k => k.startsWith("staff_draft_")).forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
    } catch (e) {}
    if (user) {
      try {
        await httpsCallable(functions, "recordStaffAttendance")({ action: "logout" });
      } catch (error) {
        console.error("Staff logout attendance record failed:", error);
      }
    }
    setCart({}); setSelectedTable(null); setBillOrder(null); setAddMoreMode(false);
    setEstItems([]); try { localStorage.removeItem("staff_estimate_items"); } catch (e) {}
    await signOut(auth); setUser(null); setStaffData(null);
  };

  const sendOwnerHealthReport = async () => {
    const popup = window.open("about:blank", "_blank");
    if (!popup) throw new Error("WhatsApp could not be opened; allow pop-ups and try again.");
    popup.opener = null;
    popup.document.body.textContent = "Preparing the Owner Health Report…";
    try {
      const date = toLocalDateKey(Date.now());
      const previousDate = new Date(`${date}T00:00:00`);
      previousDate.setDate(previousDate.getDate() - 1);
      const previousDateKey = toLocalDateKey(previousDate);
      const [ordersSnapshot, expensesSnapshot, auditSnapshot, closeSnapshot, previousCloseSnapshot] = await Promise.all([
        getDocs(collection(db, "orders")),
        getDocs(collection(db, "expenses")),
        getDocs(collection(db, "auditLogs")),
        getDoc(doc(db, "dayClose", date)),
        getDoc(doc(db, "dayClose", previousDateKey)),
      ]);
      const closeRecord = closeSnapshot.exists() ? closeSnapshot.data() : {};
      const previousClose = previousCloseSnapshot.exists() ? previousCloseSnapshot.data() : {};
      const report = buildOwnerHealthReport({
        date,
        orders: ordersSnapshot.docs.map(entry => ({ id: entry.id, ...entry.data() })),
        expenses: expensesSnapshot.docs.map(entry => ({ id: entry.id, ...entry.data() })),
        auditRows: auditSnapshot.docs.map(entry => ({ id: entry.id, ...entry.data() })),
        breakEvenTarget: readDailyBreakEvenTarget(),
        openingCash: closeRecord.openingCash ?? previousClose.remainingCash ?? 0,
        countedCash: closeRecord.countedCash ?? readPhysicalCashCount(date),
        cashOut: closeRecord.cashOut ?? 0,
        lowStockCount: lowItems.length,
        generatedBy: auth.currentUser?.uid || "",
      });
      await setDoc(doc(db, "dailyHealthReports", date), report);
      popup.location.replace(`https://wa.me/?text=${encodeURIComponent(report.message)}`);
      return report;
    } catch (error) {
      popup.close();
      throw error;
    }
  };

  if (loading) return <SplashScreen C={C} />;

  if (!user) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: C.bg, fontFamily: "system-ui, sans-serif", padding: 16 }}>
        <div style={{ background: C.card, borderRadius: 20, padding: isMobile ? 24 : 36, width: "100%", maxWidth: 400, boxShadow: "0 20px 60px rgba(0,0,0,0.5)", border: `1px solid ${C.line}` }}>
          <div style={{ textAlign: "center", marginBottom: 28 }}>
            <div style={{ width: 70, height: 70, margin: "0 auto 12px", background: C.gold, borderRadius: 18, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 32, color: "#fff" }}>🍽️</div>
            <div style={{ fontSize: 24, fontWeight: 800, color: C.ink }}>Eat & Park Restaurant</div>
            <div style={{ fontSize: 13, color: C.gray, marginTop: 4 }}>Restaurant Command</div>
          </div>
          <form onSubmit={handleLogin}>
            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 11, fontWeight: 800, color: C.gray, display: "block", marginBottom: 8, textTransform: "uppercase" }}>Staff Email</label>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="admin@veloxpos.in" style={{ width: "100%", padding: "14px 16px", border: `1px solid ${C.line}`, borderRadius: 12, fontSize: 15, background: C.bg, color: C.ink, boxSizing: "border-box", outline: "none" }} required />
            </div>
            <div style={{ marginBottom: 24 }}>
              <label style={{ fontSize: 11, fontWeight: 800, color: C.gray, display: "block", marginBottom: 8, textTransform: "uppercase" }}>PIN</label>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••" style={{ width: "100%", padding: "14px 16px", border: `1px solid ${C.line}`, borderRadius: 12, fontSize: 24, background: C.bg, color: C.ink, boxSizing: "border-box", outline: "none", textAlign: "center", letterSpacing: 8 }} required />
            </div>
            {loginError && <div style={{ background: C.redLight, color: C.red, padding: "12px 14px", borderRadius: 10, fontSize: 13, fontWeight: 700, marginBottom: 18, textAlign: "center" }}>{loginError}</div>}
            <button type="submit" style={{ width: "100%", padding: "16px", border: "none", borderRadius: 12, background: C.gold, color: "#fff", fontWeight: 800, fontSize: 16, cursor: "pointer" }}>Start Shift</button>
          </form>
        </div>
      </div>
    );
  }

  if (passwordChangeRequired) {
    return (
      <StaffPasswordChange
        onComplete={() => setStaffData((current) => current ? { ...current, mustChangePassword: false } : current)}
      />
    );
  }

  const allOrderMetrics = getOrderMetricsForUI(orders);
  const unpaidOrderCount = allOrderMetrics.unpaidOrders.length;
  const startOfToday = new Date(); startOfToday.setHours(0,0,0,0);
  const todayRevenue = getOrderMetricsForUI(orders.filter(o => o.createdAt >= startOfToday.getTime())).revenue;
  const activeNavGroup = visibleNavGroups.find(group => group.visibleTabs.some(item => item.id === activeTab)) || visibleNavGroups[0];
  const activeNavGroupTab = activeNavGroup?.visibleTabs.find(item => item.id === activeTab && !item.action);
  const activeNavSecondaryTabs = activeNavGroup
    ? activeNavGroup.visibleTabs.filter(item => item.primary)
    : [];
  const contextualNavTabs = activeNavGroupTab && !activeNavGroupTab.primary
    ? [...activeNavSecondaryTabs.filter(item => item.id !== activeNavGroupTab.id).slice(0, 3), activeNavGroupTab]
    : activeNavSecondaryTabs.slice(0, 5);
  const navTabLabel = item => {
    if (item.id === "parcel" && parcelCount) return `${item.label} (${parcelCount})`;
    if ((item.id === "orders" || item.id === "kot") && newCount) return `${item.label} (${newCount})`;
    if (item.id === "estimate" && estItems.length) return `${item.label} (${estItems.length})`;
    if (item.id === "inventory" && lowCount) return `${item.label} (${lowCount})`;
    return item.label;
  };
  const selectNavItem = (item, closeDrawer = false) => {
    haptic();
    if (item.action === "estimate") {
      setShowEstimate(true);
    } else {
      setActiveTab(item.id);
      setSelectedTable(null);
      setOrdersRange(null);
    }
    if (closeDrawer) setSidebarOpen(false);
  };
  const selectNavGroup = group => {
    const target = group.visibleTabs.find(item => !item.action && item.id === lastVisitedNavTab[group.id])
      || group.visibleTabs.find(item => !item.action && item.id === group.defaultTab)
      || group.visibleTabs.find(item => !item.action);
    if (target) selectNavItem(target);
  };

  return (
    <div className="ep-shell" data-command-theme={commandTheme} style={{ minHeight: "100dvh", background: C.bg, fontFamily: "system-ui, sans-serif", display: "flex", flexDirection: "row", color: C.ink }}>
      
      {!isMobile && !legacyUI && (
        <div className="ep-sidebar" style={{ width: 260, background: C.card, borderRight: `1px solid ${C.line}`, display: "flex", flexDirection: "column", flexShrink: 0 }}>
          <div style={{ padding: "24px 20px", display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ width: 40, height: 40, background: C.gold, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, color: "#fff" }}>🍽️</div>
            <div><div style={{ fontWeight: 800, fontSize: 15 }}>Eat & Park POS</div><div style={{ fontSize: 11, color: C.gray }}>Staff Panel</div></div>
          </div>
          <div style={{ flex: 1, padding: "0 12px", display: "flex", flexDirection: "column", gap: 4, overflowY: "auto" }}>
            {[
              { id: "tables", label: "Tables", icon: "🛋️" },
              { id: "orders", label: "Orders", icon: "🏷️" },
              { id: "kot", label: "Kitchen Display", icon: "🔥" },
              { id: "dashboard", label: "Reports", icon: "📊" },
              { id: "history", label: "Bills", icon: "🧾" },
              { id: "parties", label: "Parties", icon: "👥" },
              { id: "vendors", label: "Vendors", icon: "🏪" },
              { id: "menu", label: "Menu", icon: "🍽️" },
              { id: "customers", label: "Customers", icon: "🎂" },
              { id: "inventory", label: "Stock", icon: "📦" }
            ].filter(tab => (tab.id !== "menu" || canManageMenu) && (tab.id === "vendors" || !roleAllowedTabs || roleAllowedTabs.has(tab.id))).map(tab => (
              <button key={tab.id} onClick={() => { haptic(); setActiveTab(tab.id); }} 
                style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", border: "none", borderRadius: 10, cursor: "pointer", fontFamily: "inherit", textAlign: "left", background: activeTab === tab.id ? C.gold : "transparent", color: activeTab === tab.id ? "#fff" : C.gray, fontWeight: 700, fontSize: 14, transition: "all 0.2s" }}>
                <span style={{ position: "relative", display: "inline-flex", fontSize: 18 }}>
                  {tab.icon}
                  {tab.id === "inventory" && lowCount > 0 && <span aria-label={`${lowCount} low-stock items`} style={{ position: "absolute", top: -5, right: -9, minWidth: 15, height: 15, padding: "0 2px", borderRadius: 9, background: C.red, color: "#fff", fontSize: 9, fontWeight: 900, lineHeight: "15px", textAlign: "center" }}>{lowCount > 99 ? "99+" : lowCount}</span>}
                </span>{tab.label}
              </button>
            ))}
          </div>
          <div style={{ padding: 20, borderTop: `1px solid ${C.line}` }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
              <div style={{ width: 32, height: 32, borderRadius: "50%", background: C.cardAlt, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14 }}>👤</div>
              <div><div style={{ fontWeight: 700, fontSize: 13, color: C.ink }}>{staffData?.name || "Staff"}</div><div style={{ fontSize: 10, color: C.gray, textTransform: "uppercase" }}>{staffData?.role || "waiter"}</div></div>
            </div>
            <button onClick={() => setLegacyUI(true)} style={{ width: "100%", padding: 8, background: "transparent", border: `1px solid ${C.line}`, color: C.gold, borderRadius: 8, fontWeight: 700, cursor: "pointer", fontSize: 12, marginBottom: 8 }}>Switch to Legacy UI</button>
            <button onClick={handleLogout} style={{ width: "100%", padding: 8, background: "transparent", border: `1px solid ${C.line}`, color: C.red, borderRadius: 8, fontWeight: 700, cursor: "pointer", fontSize: 12 }}>Logout</button>
          </div>
        </div>
      )}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>

      <style>{GLOBAL_CSS}</style>
      <Confetti show={confetti} />

      {/* TOP BAR */}
      <div className="ep-topbar" style={{ display: "flex", background: `linear-gradient(135deg, ${C.gold} 0%, ${C.goldDark} 100%)`, color: "#fff", padding: isMobile ? "10px 10px" : "14px 20px", justifyContent: "space-between", alignItems: "center", boxShadow: "0 4px 16px rgba(184,134,11,0.30)", position: "sticky", top: 0, zIndex: 50, gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 8 : 14, minWidth: 0, flex: 1 }}>
          <button type="button" aria-label="Open navigation menu" aria-expanded={sidebarOpen} aria-controls="staff-navigation-drawer" onClick={() => { haptic(); setSidebarOpen(true); }} style={{ background: "rgba(255,255,255,0.18)", border: "none", color: "#fff", width: isMobile ? 34 : 38, height: isMobile ? 34 : 38, borderRadius: 8, fontSize: 22, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>≡</button>
          {!isMobile && <div style={{ width: 42, height: 42, background: "rgba(255,255,255,0.2)", borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22 }}>🍽️</div>}
          <div className="ep-pos-order-header__title" style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: isMobile ? 14 : 16, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>Eat & Park</div>
            {!isMobile && <div style={{ fontSize: 11, opacity: 0.9, marginTop: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{staffData?.name || "Staff"} - {staffData?.role || "waiter"}</div>}
          </div>
        </div>
        <div className="ep-topbar__actions" style={{ display: "flex", gap: isMobile ? 4 : 8, alignItems: "center", flexShrink: 0 }}>
          <SyncStatusBadge compact={isMobile} />
          {user?.uid && pushState !== "unsupported" && (
            <button
              type="button"
              disabled={pushBusy}
              onClick={() => void handleEnablePush()}
              aria-label={pushState === "granted" ? "Notifications Active" : pushState === "denied" ? "Permission Blocked" : "Enable Notifications"}
              title={pushState === "granted" ? "Notifications Active" : pushState === "denied" ? "Permission Blocked — enable in browser settings" : "Enable background push notifications"}
              style={{
                background: pushState === "granted" ? "rgba(22,163,74,0.35)" : pushState === "denied" ? "rgba(220,38,38,0.35)" : "rgba(255,255,255,0.14)",
                border: `1px solid ${pushState === "granted" ? "rgba(134,239,172,0.55)" : pushState === "denied" ? "rgba(252,165,165,0.55)" : "rgba(255,255,255,.22)"}`,
                color: "#fff",
                padding: "6px 9px",
                borderRadius: 8,
                fontWeight: 800,
                fontSize: 11,
                cursor: pushBusy ? "wait" : "pointer",
                whiteSpace: "nowrap",
              }}
            >
              {pushBusy ? "…" : pushState === "granted" ? (isMobile ? "🔔 ON" : "🔔 Notifications Active") : pushState === "denied" ? (isMobile ? "🔕 Blocked" : "🔕 Permission Blocked") : (isMobile ? "🔔 Alerts" : "🔔 Enable Notifications")}
            </button>
          )}
          {isOwner && <button onClick={() => setActiveTab("expenses")} style={{ background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,.18)", color: "#fff", padding: "6px 9px", borderRadius: 8, fontWeight: 800, fontSize: 11, cursor: "pointer", whiteSpace: "nowrap" }}>+ Kharcha</button>}
          <button type="button" aria-label={`Switch to ${commandTheme === "dark" ? "light" : "dark"} theme`} aria-pressed={commandTheme === "light"} onClick={() => setCommandTheme(current => current === "dark" ? "light" : "dark")} style={{ background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,.18)", color: "#fff", padding: "6px 9px", borderRadius: 8, fontWeight: 800, fontSize: 11, cursor: "pointer", whiteSpace: "nowrap" }}>{commandTheme === "dark" ? "☀ Light" : "☾ Dark"}</button>
          <button onClick={handleLogout} style={{ background: "rgba(255,255,255,0.18)", border: "none", color: "#fff", padding: isMobile ? "9px 10px" : "9px 16px", borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: "pointer" }}>Logout</button>
        </div>
      </div>

      {/* TABS */}
      <nav className="ep-tabs ep-nav-groups" aria-label="Staff tool categories">
        {visibleNavGroups.map(group => (
          <button key={group.id} type="button" className={`ep-nav-group${activeNavGroup?.id === group.id ? " is-active" : ""}`} aria-current={activeNavGroup?.id === group.id ? "page" : undefined} onClick={() => selectNavGroup(group)}>
            <SidebarNavIcon name={group.icon} />
            <span>{group.label}</span>
          </button>
        ))}
      </nav>
      {activeNavGroup && (
        <nav className="ep-subtabs" aria-label={`${activeNavGroup.label} tools`}>
          {contextualNavTabs.map(item => (
            <button
              key={item.id}
              type="button"
              className={`ep-subtab${(item.action === "estimate" ? showEstimate : activeTab === item.id) ? " is-active" : ""}`}
              aria-current={item.action !== "estimate" && activeTab === item.id ? "page" : undefined}
              aria-pressed={item.action === "estimate" ? showEstimate : undefined}
              onClick={() => selectNavItem(item)}
            >{navTabLabel(item)}</button>
          ))}
        </nav>
      )}
      {/* CONTENT */}
      <div className="ep-content" style={{ flex: 1, overflow: "auto", padding: isMobile ? 10 : 16, paddingBottom: isMobile ? 96 : 80 }}>
        
{estimatePending && Object.keys(cart).length > 0 && !selectedTable && (activeTab === "tables" || activeTab === "parcel") && (
  <div style={{ background: C.greenLight, border: "2px solid " + C.green, borderRadius: 12, padding: "10px 14px", marginBottom: 12, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
    <div style={{ flex: 1, minWidth: 180, fontWeight: 800, fontSize: 13, color: C.ink }}>📋 Estimate ke {Object.keys(cart).length} items cart me hain. Ab khali table ya Parcel par tap karo.</div>
    <button onClick={() => { setSelectedTable("parcel"); setBillOrder(null); setAddMoreMode(false); setEstimatePending(false); }} style={{ padding: "8px 14px", border: "none", borderRadius: 8, background: C.red, color: "#fff", fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>🛍️ Parcel</button>
    <button onClick={() => { setCart({}); setEstimatePending(false); }} style={{ padding: "8px 14px", border: "1.5px solid " + C.gray, borderRadius: 8, background: "transparent", color: C.gray, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Hatao</button>
  </div>
)}
{calls.length > 0 && (
  <div style={{ background: C.amberLight, borderBottom: `2px solid ${C.amber}`, padding: "10px 16px", display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
    <span style={{ fontWeight: 800, fontSize: 13, color: C.amber }}>🔔 Waiter Called ({calls.length}):</span>
    {calls.map(c => (
      <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 6, background: C.card, borderRadius: 20, padding: "4px 6px 4px 12px", border: `1px solid ${C.line}` }}>
        <span style={{ fontWeight: 800, fontSize: 12, color: C.ink }}>
          Table {c.table}
          {c.reason ? <span style={{ fontWeight: 600, color: C.gray }}> · {c.reason}</span> : null}
        </span>
        <button onClick={() => resolveCall(c.id)} style={{ background: C.green, color: "#fff", border: "none", borderRadius: 14, padding: "4px 10px", fontWeight: 800, fontSize: 11, cursor: "pointer", fontFamily: "inherit" }}>✓ Done</button>
      </div>
    ))}
  </div>
)}

<OnlineOrderApprovalBar
  C={C}
  isMobile={isMobile}
  orders={orders}
  setOrders={setOrders}
  tableOptions={Array.isArray(tableLayout?.tables) && tableLayout.tables.length ? tableLayout.tables : DEFAULT_TABLES}
  waiterName={waiterName}
  toast={toast}
/>

{activeTab === "tables" && (
  <>
          {roleAllowedTabs == null && (
            <DailyTargetWidget
              C={C}
              isMobile={isMobile}
              orders={orders}
              todayRevenue={todayRevenue}
              onOpen={() => { haptic(); setActiveTab("profit-loss"); }}
            />
          )}
          <TablesView C={C} isMobile={isMobile} orders={orders}
            isOwner={isOwner} tableLayout={tableLayout}
            cabinTables={cabinPricing?.cabinTables || []}
            onSaveLayout={async (layout) => {
              const nextLayout = { ...layout, updatedAt: Date.now(), updatedBy: auth.currentUser?.uid || "" };
              await setDoc(doc(db, "settings", "tableLayout"), nextLayout, { merge: true });
              setTableLayout(nextLayout);
            }}
            onGuestChange={async (order, guests) => {
              if (!order?.id || !Number.isInteger(guests) || guests < 1) return;
              if (isBrowserOffline()) { toast("Guest count changes need an internet connection.", "warning"); return; }
              await updateDoc(doc(db, "orders", order.id), { guests });
              setOrders(previous => previous.map(item => item.id === order.id ? { ...item, guests } : item));
            }}
            onTableClick={(t) => { haptic(); setSelectedTable(t); setCart((p) => (estimatePending ? p : {})); setEstimatePending(false); setBillOrder(null); setAddMoreMode(false); }}
            onEditBill={(order) => { haptic(); setBillOrder(order); setSelectedTable(order.table); setCart({}); setAddMoreMode(false); }}
            onAddMore={(order) => { haptic(); setBillOrder(order); setSelectedTable(order.table); setCart({}); setAddMoreMode(true); }}
            onMerge={(order) => setTableMerge(order)}
            onSplit={(order) => setSplitBillOrder(order)}
            onMove={(order) => setTableMove(order)}
            onFeedback={(order) => setFeedbackOrder(order)}
            search={searchTable} setSearch={setSearchTable}
            todayRevenue={todayRevenue}
            tableOptions={Array.isArray(tableLayout?.tables) && tableLayout.tables.length ? tableLayout.tables : DEFAULT_TABLES} />
  </>
        )}
        
{activeTab === "bookings" && (
  <Suspense fallback={<LazyViewFallback />}>
  <StaffEventBookingsPanel
    db={db}
    bookings={bookings || []}
    isOwner={isOwner}
    isMobile={isMobile}
    C={C}
    toast={toast}
  />
  </Suspense>
)}

{(activeTab === "orders" || activeTab === "parcel") && (
          <OrdersView C={C} isMobile={isMobile} orders={orders} menu={menu} waiterName={waiterName} isOwner={isOwner} isAdmin={roleKey === "admin"} canManagePartyDue={canManagePartyDue}
            detailOrderOverride={detailOrderOverride}
            onOrderUpdated={setDetailOrderOverride}
            visible={activeTab === "orders"} detailOrderId={detailOrderId} statusMenuOrderId={statusMenuOrderId}
            onOpenOrder={(order, openStatusMenu = false) => { setDetailOrderId(order.id); setStatusMenuOrderId(openStatusMenu ? order.id : null); }}
            onCloseOrder={() => { setDetailOrderId(null); setDetailOrderOverride(null); setStatusMenuOrderId(null); }}
            onAddMore={(order) => { setBillOrder(order); setSelectedTable(order.orderType === "parcel" ? "parcel" : order.table || "parcel"); setCart({}); setAddMoreMode(true); }}
            onEditBill={(order) => { setBillOrder(order); setSelectedTable(order.orderType === "parcel" ? "parcel" : order.table || "parcel"); setCart({}); setAddMoreMode(false); }}
            filter={ordersFilter} setFilter={setOrdersFilter} rangeStart={ordersRange?.start} rangeEnd={ordersRange?.end} setOrdersRange={setOrdersRange} setOrders={setOrders} onPaidSuccess={() => { setConfetti(true); setTimeout(() => setConfetti(false), 1800); }} />
        )}
        {activeTab === "parcel" && (
          <ParcelView C={C} isMobile={isMobile} orders={orders}
            onOpenOrder={(order, openStatusMenu = false) => { setDetailOrderId(order.id); setStatusMenuOrderId(openStatusMenu ? order.id : null); }}
            onNew={() => { haptic(); setSelectedTable("parcel"); setCart((p) => (estimatePending ? p : {})); setEstimatePending(false); setBillOrder(null); setAddMoreMode(false); }}
            onBill={(order) => { haptic(); setBillOrder(order); setSelectedTable("parcel"); setCart({}); setAddMoreMode(false); }}
            onAdd={(order) => { haptic(); setBillOrder(order); setSelectedTable("parcel"); setCart({}); setAddMoreMode(true); }} />
        )}
        {activeTab === "kot" && <KOTView C={C} isMobile={isMobile} orders={orders} setOrders={setOrders} readOnly={true} />}
{activeTab === "inventory" && <InventoryPanel C={C} isMobile={isMobile} isOwner={isOwner} waiterName={waiterName} />}
        {activeTab === "stock" && <StockPanel C={C} isMobile={isMobile} menu={menu} />}
        {activeTab === "history" && <HistoryView C={C} isMobile={isMobile} isOwner={isOwner} onRepeatOrder={(order) => {
          const items = Array.isArray(order?.items) ? order.items : [];
          if (!items.length) { toast("Is order me koi items nahi hain", "warning"); return; }
          const nextCart = {};
          items.forEach((it) => {
            const qty = Number(it?.qty) || 0;
            const itemId = it?.itemId || it?.id;
            if (!itemId || qty <= 0) return;
            const key = makeBillingLineKey(
              itemId,
              it.portion || "",
              Array.isArray(it.selectedAddons) ? it.selectedAddons : [],
              formatItemKitchenNotes(it),
            );
            nextCart[key] = (Number(nextCart[key]) || 0) + qty;
          });
          if (Object.keys(nextCart).length === 0) { toast("Repeat karne ke liye valid items nahi mile", "warning"); return; }
          setBillOrder(null);
          setAddMoreMode(false);
          setEstimatePending(false);
          setCart(nextCart);
          setSelectedTable(order.orderType === "parcel" ? "parcel" : order.table || "parcel");
          toast(`✅ ${items.length} item${items.length === 1 ? "" : "s"} naye cart me add ho gaye`, "success");
        }} />}
        {activeTab === "expenses" && <ExpensesView C={C} isMobile={isMobile} isOwner={isOwner} waiterName={waiterName} />}
        {activeTab === "reports" && <ReportsView C={C} isMobile={isMobile} isOwner={isOwner} waiterName={waiterName} menu={menu} dueOrders={dueOrders} lowStockItems={lowItems} onOpenOrder={order => { setDetailOrderOverride(order); setActiveTab("orders"); setDetailOrderId(order.id); setStatusMenuOrderId(null); }} />}
        {activeTab === "day-close" && <ReportsView C={C} isMobile={isMobile} isOwner={isOwner} waiterName={waiterName} menu={menu} dueOrders={dueOrders} lowStockItems={lowItems} dayCloseOnly onOpenOrder={order => { setDetailOrderOverride(order); setActiveTab("orders"); setDetailOrderId(order.id); setStatusMenuOrderId(null); }} />}
        {activeTab === "profit-loss" && <Suspense fallback={<LazyViewFallback />}><ProfitLossView C={C} isMobile={isMobile} orders={orders} onOpenSaman={() => setActiveTab("stock")} /></Suspense>}
        {activeTab === "vendors" && <Suspense fallback={<LazyViewFallback />}><VendorManagement isMobile={isMobile} waiterName={waiterName} canManageVendorAccess={["admin", "owner", "manager"].includes(roleKey)} canManageVendorRates={["admin", "owner"].includes(roleKey)} /></Suspense>}
        {activeTab === "menu" && canManageMenu && (
          <>
            <button type="button" onClick={() => setMenuBookManagerOpen(true)} style={{ minHeight: 44, marginBottom: 12, padding: "11px 16px", border: "1px solid rgba(249,115,22,.55)", borderRadius: 10, background: "#1C1613", color: "#F6C96B", fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}>📖 Menu Book Manager</button>
            <Suspense fallback={<LazyViewFallback />}><MenuManager C={C} isMobile={isMobile} menu={menu} onMenuUpdate={setMenu} parcelMarkupEnabled={parcelMarkupEnabled} parcelMarkupPercent={parcelMarkupPercent} onSaveParcelPricing={saveParcelPricing} cabinPricing={cabinPricing} onSaveCabinPricing={saveCabinPricing} showMenuImages={showMenuImages} onSaveShowMenuImages={saveShowMenuImages} customerAppConfig={customerAppConfig} onSaveCustomerAppConfig={saveCustomerAppConfig} /></Suspense>
            {menuBookManagerOpen && <Suspense fallback={<LazyViewFallback />}><MenuBookManager onClose={() => setMenuBookManagerOpen(false)} /></Suspense>}
          </>
        )}
        {activeTab === "parties" && canManagePartyDue && <PartiesView C={C} isMobile={isMobile} waiterName={waiterName} roleKey={roleKey} dueOrders={dueOrders} />}
        {activeTab === "attendance" && <AttendanceView C={C} isMobile={isMobile} isOwner={isOwner} />}
        {activeTab === "import" && <ImportView C={C} isMobile={isMobile} isOwner={isOwner} waiterName={waiterName} onDone={() => {}} />}
        {activeTab === "customers" && <CustomersView C={C} isMobile={isMobile} isOwner={isOwner} waiterName={waiterName} orders={orders} dueOrders={dueOrders} loyaltyUsers={loyaltyUsers} onRepeatOrder={(order) => {
          const items = Array.isArray(order?.items) ? order.items : [];
          if (!items.length) { toast("Is order me koi items nahi hain", "warning"); return; }
          const nextCart = {};
          items.forEach((item) => {
            const qty = Number(item?.qty) || 0;
            const itemId = item?.itemId || item?.id;
            if (!itemId || qty <= 0) return;
            const key = makeBillingLineKey(
              itemId,
              item.portion || "",
              Array.isArray(item.selectedAddons) ? item.selectedAddons : [],
              formatItemKitchenNotes(item),
            );
            nextCart[key] = (Number(nextCart[key]) || 0) + qty;
          });
          if (Object.keys(nextCart).length === 0) { toast("Repeat karne ke liye valid items nahi mile", "warning"); return; }
          setBillOrder(null);
          setAddMoreMode(false);
          setEstimatePending(false);
          setCart(nextCart);
          setSelectedTable(order.orderType === "parcel" ? "parcel" : order.table || "parcel");
          toast("Latest customer order cart me add ho gaya", "success");
        }} />}
        {activeTab === "dashboard" && (
          <>
            <BillGstSettings C={C} isMobile={isMobile} gstNumber={billGstin} onSave={saveBillGstin} onDelete={removeBillGstin} />
            <DashboardView C={C} isMobile={isMobile} orders={orders} dueOrders={dueOrders} menu={menu} lowItems={lowItems}
              onStatusClick={(status, bounds) => { setOrdersFilter(status); setOrdersRange(bounds || null); setActiveTab("orders"); }}
              onInventoryClick={() => setActiveTab("inventory")}
              onOrderClick={(order) => {
                if (order.orderType === "dine_in" && order.table) { setBillOrder(order); setSelectedTable(Number(order.table)); setCart({}); setAddMoreMode(false); }
                else { setBillOrder(order); setSelectedTable("parcel"); setCart({}); setAddMoreMode(false); }
              }} />
          </>
        )}
      </div>

      {/* SIDEBAR */}
      {sidebarOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 200, display: "flex", animation: "fadeIn 0.15s ease-out" }} onClick={() => setSidebarOpen(false)}>
          <nav id="staff-navigation-drawer" className="ep-sidebar-drawer" role="dialog" aria-modal="true" aria-label="All Tools" onClick={e => e.stopPropagation()} style={{ width: isMobile ? "82%" : 280, maxWidth: isMobile ? 320 : undefined, background: C.card, height: isMobile ? "100dvh" : "100%", padding: 20, display: "flex", flexDirection: "column", gap: 6, boxShadow: "4px 0 24px rgba(0,0,0,0.15)", overflowY: "auto", animation: "slideInRight 0.25s cubic-bezier(0.16, 1, 0.3, 1)" }}>
            <div className="ep-sidebar-drawer__head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div className="ep-sidebar-drawer__brand-icon"><SidebarNavIcon name="restaurant" /></div>
                <div><div className="ep-sidebar-drawer__brand-name">Eat & Park Restaurant</div><div className="ep-sidebar-drawer__brand-subtitle">Staff Panel</div></div>
              </div>
              <button type="button" className="ep-sidebar-drawer__close" aria-label="Close navigation" onClick={() => setSidebarOpen(false)}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
              </button>
            </div>
            <div className="ep-sidebar-drawer__profile">
              <span className="ep-sidebar-drawer__avatar">{(staffData?.name || "Staff").trim().charAt(0).toUpperCase()}</span>
              <span className="ep-sidebar-drawer__profile-name">{staffData?.name || "Staff"}</span>
              <span className="ep-sidebar-drawer__profile-role">{staffData?.role || "waiter"}</span>
            </div>
            <div className="ep-sidebar-drawer__nav">
              {visibleNavGroups.map(group => (
                <section key={group.id} className="ep-sidebar-drawer__group">
                  <h3 className="ep-sidebar-drawer__group-title">{group.label}</h3>
                  <div className="ep-sidebar-drawer__group-items">
                    {group.visibleTabs.map(item => (
                      <button
                        key={item.id}
                        type="button"
                        className={`ep-sidebar-drawer__nav-item${(item.action === "estimate" ? showEstimate : activeTab === item.id) ? " is-active" : ""}`}
                        aria-current={item.action !== "estimate" && activeTab === item.id ? "page" : undefined}
                        onClick={() => selectNavItem(item, true)}
                      >
                        <span style={{ position: "relative", display: "inline-flex", flex: "0 0 18px" }}>
                          <SidebarNavIcon name={item.id === "estimate" ? "estimate" : item.id} />
                          {item.id === "inventory" && lowCount > 0 && <span aria-label={`${lowCount} low-stock items`} style={{ position: "absolute", top: -5, right: -8, minWidth: 14, height: 14, padding: "0 2px", borderRadius: 9, background: "#DC2626", color: "#fff", fontSize: 8, fontWeight: 900, lineHeight: "14px", textAlign: "center" }}>{lowCount > 99 ? "99+" : lowCount}</span>}
                        </span>
                        <span>{navTabLabel(item)}</span>
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
            <div className="ep-sidebar-drawer__footer" style={{ borderTop: `1px solid ${C.line}`, marginTop: 16, paddingTop: 16 }}>
              {legacyUI && <button className="ep-sidebar-drawer__footer-action" onClick={() => setLegacyUI(false)}><span><SidebarNavIcon name="restaurant" /><span>Switch to New UI</span></span></button>}
              <button className="ep-sidebar-drawer__footer-action" aria-pressed={!muted} onClick={() => { const next = !muted; setMuted(next); try { localStorage.setItem("staff_mute", next ? "1" : "0"); } catch (_) {} }}>
                <span><SidebarNavIcon name="sound" /><span>Sound</span></span><strong>{muted ? "Off" : "On"}</strong>
              </button>
              <button className="ep-sidebar-drawer__footer-action" onClick={() => { haptic(); setViewMode(m => m === "auto" ? "mobile" : m === "mobile" ? "desktop" : "auto"); }} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", border: "none", background: "transparent", color: C.ink, fontWeight: 700, fontSize: 14, borderRadius: 10, cursor: "pointer", width: "100%", textAlign: "left", fontFamily: "inherit" }}>
                <span><SidebarNavIcon name="viewMode" /><span>View Mode</span></span>
                <span style={{ fontSize: 11, color: C.gray, fontWeight: 800, textTransform: "capitalize" }}>{viewMode}</span>
              </button>
              <button className="ep-sidebar-drawer__footer-action" onClick={() => { const n = lang === "en" ? "hi" : "en"; setLang(n); try { localStorage.setItem("staff_lang", n); } catch (_) {} }} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", border: "none", background: "transparent", color: C.ink, fontWeight: 700, fontSize: 14, borderRadius: 10, cursor: "pointer", width: "100%", textAlign: "left", fontFamily: "inherit" }}>
                <span><SidebarNavIcon name="language" /><span>Language</span></span>
                <span style={{ fontSize: 11, color: C.gray, fontWeight: 800 }}>{lang === "en" ? "English" : "हिंदी"}</span>
              </button>
              <a href="/" className="ep-sidebar-drawer__footer-action" style={{ display: "flex", alignItems: "center", gap: 14, padding: "12px 16px", color: C.blue, fontWeight: 700, fontSize: 14, textDecoration: "none", borderRadius: 10 }}>
                <SidebarNavIcon name="customerApp" /><span>Customer App</span>
              </a>
            </div>
            <div className="ep-sidebar-drawer__version" style={{ marginTop: "auto", fontSize: 10, color: C.gray, textAlign: "center", paddingTop: 20 }}>Eat & Park POS v2.0 Premium</div>
          </nav>
          <div style={{ flex: 1, background: "rgba(0,0,0,0.5)", backdropFilter: "blur(4px)" }} />
        </div>
      )}

      {showEstimate && (
        <EstimatePanel
          C={C}
          menu={menu}
          orders={orders}
          isMobile={isMobile}
          items={estItems}
          setItems={setEstItems}
          persons={estPersons}
          setPersons={setEstPersons}
          onClose={() => setShowEstimate(false)}
          onMoveToCart={(est) => {
            setCart((prev) => {
              const next = { ...prev };
              est.forEach((e) => { next[e.id] = e.qty; });
              return next;
            });
            setShowEstimate(false);
            toast(`✅ ${est.length} items cart me hain - ab table ya Parcel chuno`, "success");
            setEstimatePending(true);
            if (!selectedTable) setActiveTab("tables");
          }}
        />
      )}
      {feedbackOrder && <FeedbackModal C={C} isMobile={isMobile} order={feedbackOrder} onClose={() => setFeedbackOrder(null)} />}
      {tableMerge && <TableMergeModal C={C} isMobile={isMobile} primaryOrder={tableMerge} allOrders={orders} onClose={() => setTableMerge(null)} />}
      {splitBillOrder && <SplitBillModal C={C} isMobile={isMobile} order={splitBillOrder} onClose={() => setSplitBillOrder(null)} />}
      {tableMove && <TableMoveModal C={C} isMobile={isMobile} order={tableMove} allOrders={orders}
        tableOptions={Array.isArray(tableLayout?.tables) && tableLayout.tables.length ? tableLayout.tables : DEFAULT_TABLES}
        onClose={() => setTableMove(null)} />}
      <ConnectionBadge />
      {user && ["admin", "owner"].includes(roleKey) && (
        <Suspense fallback={null}>
        <ManagementAgent
          C={C}
          isMobile={isMobile}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          todaySales={todayRevenue}
          orders={orders}
          bookings={bookings || []}
          lowStockItems={lowItems || []}
          onSendOwnerHealthReport={sendOwnerHealthReport}
          inBilling={!!selectedTable}
        />
        </Suspense>
      )}

      {selectedTable && (
        <BillingView C={C} isMobile={isMobile} table={selectedTable} menu={menu} orders={orders} setOrders={setOrders} cart={cart} setCart={setCart} waiterName={waiterName} existingOrder={billOrder} addMoreMode={addMoreMode} isOwner={isOwner} canManagePartyDue={canManagePartyDue} partiesAvailable={canManagePartyDue} parcelMarkupEnabled={parcelMarkupEnabled} parcelMarkupPercent={parcelMarkupPercent} cabinPricing={cabinPricing} happyHourOffer={happyHourOffer} showMenuImages={showMenuImages}
          tableOptions={Array.isArray(tableLayout?.tables) && tableLayout.tables.length ? tableLayout.tables : DEFAULT_TABLES}
          onGuestChange={async (order, guests) => {
            if (!order?.id || !Number.isInteger(guests) || guests < 1) return;
            if (isBrowserOffline()) { toast("Guest count changes need an internet connection.", "warning"); return; }
            await updateDoc(doc(db, "orders", order.id), { guests });
            setOrders(previous => previous.map(item => item.id === order.id ? { ...item, guests } : item));
          }}
          onShowEstimate={() => setShowEstimate(true)}
          onQuickKharcha={roleAllowedTabs == null || roleAllowedTabs.has("expenses") ? () => { setSelectedTable(null); setActiveTab("expenses"); } : undefined}
          onBack={() => { setSelectedTable(null); setCart({}); setEstimatePending(false); setBillOrder(null); setAddMoreMode(false); }}
          onSwitchAdd={() => { setCart({}); setAddMoreMode(true); }} onSplit={(o) => setSplitBillOrder(o)} onPaidSuccess={() => { haptic(60); setConfetti(true); setTimeout(() => setConfetti(false), 1800); }} onOfferWhatsAppBill={setWhatsAppBillOrder} />
      )}
      {whatsAppBillOrder && (
        <WhatsAppBillModal
          C={C}
          isMobile={isMobile}
          order={whatsAppBillOrder}
          onClose={() => setWhatsAppBillOrder(null)}
        />
      )}
     </div> </div>

  );
}

// ===========================================================================
// TABLES VIEW
// ===========================================================================
// ===========================================================================
// PARCEL VIEW (chalu parcel orders ek jagah)
// ===========================================================================
function ParcelView({ C, isMobile, orders, onNew, onBill, onAdd, onOpenOrder }) {
  const [tick, setTick] = useState(0);
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  useEffect(() => {
    const iv = setInterval(() => { if (!document.hidden) setTick(x => x + 1); }, 30000);
    return () => clearInterval(iv);
  }, []);
  const { list, total } = useMemo(() => {
    const open = orders.filter(isOpenParcel).sort((a, b) => b.createdAt - a.createdAt);
    return { list: open, total: open.reduce((s, o) => s + (Number(o.finalTotal) || 0), 0) };
  }, [orders, tick]);
  return (
    <section className="ep-parcel">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 className="ep-parcel__title">Parcel ({list.length})</h2>
        </div>
        <div className="ep-parcel__header-actions">
          <KpiCard className="ep-parcel__due" label="Baaki payment" value={inr(total)} />
          <PrimaryButton onClick={onNew}>+ New Parcel</PrimaryButton>
        </div>
      </div>
      <div className="ep-parcel__grid">
        {list.map(o => {
          const expanded = expandedIds.has(o.id);
          const items = o.items || [];
          const displayItems = expanded ? items : items.slice(0, 4);
          const status = o.status === "served" ? "completed" : o.status;
          const type = isDeliveryOrder(o) ? "delivery" : "take-away";
          const parcelCustomerName = o.customer?.name && !isWalkInStr(o.customer.name) ? String(o.customer.name).trim() : "";
          const parcelCustomerPhone = o.customer?.phone && !isWalkInStr(o.customer.phone) ? String(o.customer.phone).trim() : "";
          return (
            <article key={o.id} className="ep-parcel__card" role="group" tabIndex={0}
              onClick={() => onOpenOrder(o)}
              onKeyDown={event => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onOpenOrder(o); } }}>
              <div className="ep-parcel__top">
                <div>
                  <strong className="ep-parcel__id">#{o.id?.slice(1, 9).toUpperCase()}</strong>
                  <div className="ep-parcel__created">{timeAgo(o.createdAt)} ago · {o.waiter || "Staff"}</div>
                </div>
                <button type="button" className="ep-parcel__status-button" onClick={event => {
                  event.stopPropagation();
                  onOpenOrder(o, true);
                }} aria-label={`Change status for order ${o.id}`}><StatusBadge status={status} /></button>
              </div>
              <div className="ep-parcel__customer">
                <div className="ep-parcel__customer-name">{parcelCustomerName || parcelCustomerPhone || "Walk-in"}</div>
                {parcelCustomerName && parcelCustomerPhone && <div className="ep-parcel__muted">{parcelCustomerPhone}</div>}
                <div className="ep-parcel__address">{o.customer?.exactAddress || o.customer?.address || "Address nahi diya"}</div>
                <TypeBadge type={type} />
                {o.customer?.address?.includes("Lat:") && (
                  <button type="button" className="ep-parcel__map-link" onClick={event => {
                    event.stopPropagation();
                    const match = o.customer.address.match(/Lat:\s*([\d.-]+),\s*Lng:\s*([\d.-]+)/);
                    if (match) window.open(`https://www.google.com/maps/search/?api=1&query=${match[1]},${match[2]}`, "_blank", "noopener,noreferrer");
                  }}>Open location in Maps</button>
                )}
              </div>
              <div className={`ep-parcel__items${expanded ? " is-expanded" : ""}`}>
                {displayItems.map((it, i) => (
                  <div key={i} className="ep-parcel__item">
                    <span>{it.qty}x {it.name}{it.portion ? ` (${it.portion})` : ""}</span>
                    <span>{inr(it.price * it.qty)}</span>
                  </div>
                ))}
                {items.length > 4 && (
                  <button type="button" className="ep-parcel__more" onClick={event => {
                    event.stopPropagation();
                    setExpandedIds(previous => {
                      const next = new Set(previous);
                      if (next.has(o.id)) next.delete(o.id); else next.add(o.id);
                      return next;
                    });
                  }}>{expanded ? "Show fewer items" : `+${items.length - 4} more items`}</button>
                )}
              </div>
              <div className="ep-parcel__total">
                <span>Total</span>
                <strong>{inr(o.finalTotal || 0)}</strong>
              </div>
              <div className="ep-parcel__actions" onClick={event => event.stopPropagation()}>
                <PrimaryButton onClick={() => onBill(o)}>Bill / Paid</PrimaryButton>
                <SecondaryButton onClick={() => onAdd(o)}>+ Add Items</SecondaryButton>
                <div className="ep-parcel__quick-actions">
                  <SecondaryButton aria-label="Print KOT" title="Print KOT" onClick={() => printKOT(o)}>KOT</SecondaryButton>
                  <SecondaryButton aria-label="Send bill on WhatsApp" title="WhatsApp" onClick={() => whatsappBill(o)}>WA</SecondaryButton>
                </div>
              </div>
            </article>
          );
        })}
        {list.length === 0 && <div className="ep-parcel__empty">Koi chalu parcel nahi</div>}
      </div>
    </section>
  );
}

function SidebarNavIcon({ name }) {
  const paths = {
    parcel: <><path d="M5 8h14l1 12H4L5 8Z" /><path d="M9 8a3 3 0 0 1 6 0" /></>,
    tables: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M9 4v16M15 4v16" /></>,
    orders: <><path d="M7 3h10l3 3v15H4V3h3Z" /><path d="M8 11h8M8 15h8M8 7h3" /></>,
    estimate: <><path d="M7 3h10l3 3v15H4V3h3Z" /><path d="M8 11h8M8 15h5M8 7h3" /></>,
    kot: <><path d="M4 13h16a8 8 0 0 1-16 0Z" /><path d="M7 8c0-1 1-1 1-2m4 2c0-1 1-1 1-2m4 2c0-1 1-1 1-2" /></>,
    dashboard: <><rect x="3" y="3" width="8" height="8" rx="1" /><rect x="13" y="3" width="8" height="5" rx="1" /><rect x="13" y="10" width="8" height="11" rx="1" /><rect x="3" y="13" width="8" height="8" rx="1" /></>,
    history: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2M4 5v4h4" /></>,
    parties: <><circle cx="9" cy="8" r="3" /><path d="M3 20v-1a6 6 0 0 1 12 0v1M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5v1" /></>,
    stock: <><path d="m3 7 9-4 9 4-9 4-9-4Z" /><path d="M3 7v10l9 4 9-4V7M12 11v10" /></>,
    bookings: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18M8 14h3m-3 3h3" /></>,
    inventory: <><path d="M6 3h12v18H6z" /><path d="M9 3V2h6v1M9 8h6m-6 4h6m-6 4h4" /></>,
    audit: <><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5M9 12h7m-7 4h7" /></>,
    expenses: <><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M3 9h18m-5 5h2M7 5V3h10v2" /></>,
    reports: <><path d="M4 20V4m0 16h17" /><path d="m7 15 4-4 3 2 6-7" /></>,
    vendors: <><path d="M3 10h18l-2-6H5l-2 6Z" /><path d="M5 10v10h14V10M9 20v-6h6v6" /></>,
    menu: <><path d="M4 3v8m3-8v8M4 7h3m-1 4v10M14 3v18m0-18c4 3 4 8 0 10" /></>,
    attendance: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
    import: <><path d="M12 3v12m-5-5 5 5 5-5" /><path d="M4 17v4h16v-4" /></>,
    customers: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
    viewMode: <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8m-4-4v4" /></>,
    language: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18m0-18a15 15 0 0 0 0 18" /></>,
    customerApp: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
    sound: <><path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="M15 9a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12" /></>,
    restaurant: <><circle cx="12" cy="12" r="8" /><path d="M5 5v6m3-6v6M5 8h3m-1 3v8m9-14v13m0-13c3 2 3 6 0 8" /></>,
  };
  return <svg className="ep-sidebar-nav-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name] || paths.customers}</svg>;
}

function TableQrPrintModal({ tables, cabinTables, onClose }) {
  const [baseUrl, setBaseUrl] = useState(() => window.location.origin);
  const [selectedTables, setSelectedTables] = useState(() => tables.map(table => table.table));
  const [cardsPerPage, setCardsPerPage] = useState(4);
  const [printTableIds, setPrintTableIds] = useState(null);
  const [downloadError, setDownloadError] = useState("");
  const cardRefs = useRef(new Map());
  const printTimer = useRef(null);
  const allSelected = selectedTables.length === tables.length;
  const printTables = printTableIds
    ? tables.filter(table => printTableIds.includes(table.table))
    : tables;
  const isThermal = cardsPerPage === "thermal";
  const pageSize = isThermal ? 1 : cardsPerPage;
  const qrPages = [];
  for (let index = 0; index < printTables.length; index += pageSize) {
    qrPages.push(printTables.slice(index, index + pageSize));
  }
  const tableUrl = (tableNumber) => {
    const origin = baseUrl.trim().replace(/\/+$/, "") || window.location.origin;
    return `${origin}/?table=${encodeURIComponent(tableNumber)}`;
  };
  const printThermalCards = (tableIds) => {
    const targets = tables.filter(table => tableIds.includes(table.table));
    if (!targets.length) return;
    let iframe;
    try {
      const pagesHtml = targets.map((table) => {
        const canvas = cardRefs.current.get(table.table)?.querySelector("canvas");
        if (!canvas) throw new Error(`QR code for Table ${table.table} is not ready yet.`);
        const qrDataUrl = canvas.toDataURL("image/png");
        const isCabin = cabinTables.includes(Number(table.table));
        return `<section class="page">
          <div class="brand">EAT &amp; PARK RESTAURANT</div>
          <div class="table-row"><span class="table-no">TABLE ${esc(table.table)}</span>${isCabin ? `<span class="cabin">CABIN</span>` : ""}</div>
          <div class="qr-box"><img src="${qrDataUrl}" alt="Table ${esc(table.table)} QR" /></div>
          <div class="cta">Scan to order</div>
        </section>`;
      }).join("");
      const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'"><title>Thermal Table QRs</title>
<style>
  *{box-sizing:border-box;color:#000!important}
  @page{size:80mm 110mm;margin:0}
  html,body{margin:0;padding:0;background:#fff;font-family:Arial,sans-serif}
  .page{width:72mm;height:110mm;margin:0 auto;padding:6mm 0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;background:#fff;break-inside:avoid;page-break-inside:avoid;break-after:page;page-break-after:always}
  .page:last-child{break-after:auto;page-break-after:auto}
  .brand{font-size:13pt;font-weight:900;letter-spacing:.04em;margin-bottom:3mm}
  .table-row{display:flex;align-items:center;justify-content:center;gap:2.5mm;margin-bottom:4mm}
  .table-no{font-size:18pt;font-weight:900;border:2px solid #000;padding:1mm 4mm}
  .cabin{font-size:9pt;font-weight:900;background:#000;color:#fff!important;padding:1.2mm 2.5mm;letter-spacing:.05em}
  .qr-box{padding:2mm;background:#fff;border:2px solid #000;line-height:0}
  .qr-box img{display:block;width:55mm;height:55mm;background:#fff;image-rendering:pixelated}
  .cta{font-size:12pt;font-weight:900;margin-top:4mm}
</style></head><body>${pagesHtml}</body></html>`;
      iframe = document.createElement("iframe");
      iframe.title = "Thermal Table QR print";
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
      printWindow.document.write(html);
      printWindow.document.close();
      const images = Array.from(printWindow.document.images || []);
      const pending = images.filter(img => !img.complete);
      const runPrint = () => {
        window.setTimeout(() => {
          try {
            printWindow.focus();
            printWindow.print();
          } catch (error) {
            setDownloadError(`Thermal print failed: ${error.message || "browser error"}`);
          }
        }, 150);
      };
      if (!pending.length) {
        runPrint();
      } else {
        let done = false;
        let remaining = pending.length;
        const finish = () => {
          if (done) return;
          done = true;
          window.clearTimeout(fallbackTimer);
          runPrint();
        };
        const fallbackTimer = window.setTimeout(finish, 4000);
        const onImgDone = () => {
          remaining -= 1;
          if (remaining <= 0) finish();
        };
        pending.forEach(img => {
          img.addEventListener("load", onImgDone, { once: true });
          img.addEventListener("error", onImgDone, { once: true });
        });
      }
      setDownloadError("");
    } catch (error) {
      if (iframe && iframe.parentNode) iframe.parentNode.removeChild(iframe);
      setDownloadError(`Thermal print failed: ${error.message || "browser error"}`);
    }
  };
  const printCards = (tableIds) => {
    if (!tableIds.length) return;
    if (isThermal) {
      printThermalCards(tableIds);
      return;
    }
    if (printTimer.current) window.clearTimeout(printTimer.current);
    setPrintTableIds(tableIds);
    printTimer.current = window.setTimeout(() => window.print(), 100);
  };
  const downloadPng = (table) => {
    try {
      const canvas = cardRefs.current.get(table.table)?.querySelector("canvas");
      if (!canvas) throw new Error("QR code is not ready yet.");
      const link = document.createElement("a");
      link.href = canvas.toDataURL("image/png");
      link.download = `eat-and-park-table-${table.table}-qr.png`;
      link.click();
      setDownloadError("");
    } catch (error) {
      console.error("Table QR image download failed:", error);
      setDownloadError(`Could not download Table ${table.table} QR: ${error.message || "browser error"}`);
    }
  };

  useEffect(() => {
    const afterPrint = () => setPrintTableIds(null);
    window.addEventListener("afterprint", afterPrint);
    return () => {
      window.removeEventListener("afterprint", afterPrint);
      if (printTimer.current) window.clearTimeout(printTimer.current);
    };
  }, []);

  return (
    <div className="ep-table-qr-modal">
      <style>{`
        .ep-table-qr-modal__backdrop { position: fixed; inset: 0; z-index: 5000; display: grid; place-items: center; padding: 18px; background: rgba(15, 23, 42, .72); }
        .ep-table-qr-modal__panel { width: min(1120px, 100%); max-height: 92vh; overflow: auto; padding: 20px; border: 1px solid #e5e7eb; border-radius: 16px; background: #f8fafc; color: #111827; box-shadow: 0 24px 70px rgba(0,0,0,.3); }
        .ep-table-qr-modal__controls { display: grid; gap: 12px; margin-bottom: 16px; }
        .ep-table-qr-modal__toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .ep-table-qr-modal__button { min-height: 38px; padding: 8px 13px; border: 1px solid #d1d5db; border-radius: 8px; background: #fff; color: #1f2937; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
        .ep-table-qr-modal__button--primary { border-color: #c2410c; background: #c2410c; color: #fff; }
        .ep-table-qr-modal__button:disabled { cursor: not-allowed; opacity: .5; }
        .ep-table-qr-modal__input { min-width: 240px; min-height: 38px; flex: 1 1 240px; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 8px; background: white; color: #111827; font: inherit; }
        .ep-table-qr-print-root { display: grid; gap: 16px; }
        .ep-table-qr-page { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
        .ep-table-qr-card { position: relative; display: flex; min-width: 0; min-height: 360px; flex-direction: column; align-items: center; justify-content: center; box-sizing: border-box; padding: 14px; border: 2px dashed #d1d5db; border-radius: 12px; background: #fff; color: #111827; text-align: center; }
        .ep-table-qr-card__selection { position: absolute; top: 10px; left: 10px; display: flex; align-items: center; gap: 5px; color: #374151; font-size: 11px; font-weight: 700; }
        .ep-table-qr-card__brand { display: flex; align-items: center; justify-content: center; gap: 8px; color: #9a3412; font-size: 14px; font-weight: 900; letter-spacing: .06em; }
        .ep-table-qr-card__brand img { width: 26px; height: 26px; border-radius: 6px; }
        .ep-table-qr-card__tagline { margin: 2px 0 9px; color: #6b7280; font-size: 10px; }
        .ep-table-qr-card__badge { display: inline-flex; align-items: center; gap: 6px; margin-bottom: 7px; padding: 5px 14px; border: 1px solid #fed7aa; border-radius: 999px; background: #fff7ed; color: #7c2d12; font-size: 17px; font-weight: 900; letter-spacing: .04em; }
        .ep-table-qr-card__cabin { border-radius: 999px; background: #7c2d12; color: #fff; padding: 2px 6px; font-size: 8px; letter-spacing: .05em; }
        .ep-table-qr-card__canvas { display: block; width: 180px; height: 180px; max-width: 100%; }
        .ep-table-qr-card__cta { margin-top: 7px; color: #9a3412; font-size: 13px; font-weight: 900; }
        .ep-table-qr-card__hindi { margin-top: 3px; color: #4b5563; font-size: 10px; }
        .ep-table-qr-card__actions { display: flex; gap: 6px; margin-top: 10px; flex-wrap: wrap; justify-content: center; }
        .ep-table-qr-card__actions .ep-table-qr-modal__button { min-height: 30px; padding: 5px 8px; font-size: 10px; }
        @media (max-width: 720px) { .ep-table-qr-page { grid-template-columns: 1fr; } .ep-table-qr-card { min-height: 330px; } .ep-table-qr-modal__panel { padding: 14px; } }
        @media print {
          @page { size: A4 portrait; margin: 7mm; }
          html, body, #root { width: auto !important; height: auto !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; background: #fff !important; }
          body * { visibility: hidden !important; }
          .ep-table-qr-modal { position: static !important; display: block !important; width: auto !important; min-height: 0 !important; background: #fff !important; }
          .ep-table-qr-modal__backdrop { position: static !important; display: block !important; padding: 0 !important; background: #fff !important; }
          .ep-table-qr-modal__panel { width: auto !important; max-width: none !important; max-height: none !important; overflow: visible !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important; background: #fff !important; box-shadow: none !important; }
          .ep-table-qr-modal__controls, .ep-table-qr-card__selection, .ep-table-qr-card__actions { display: none !important; }
          .ep-table-qr-print-root, .ep-table-qr-print-root * { visibility: visible !important; }
          .ep-table-qr-print-root { display: block !important; position: relative !important; width: 100% !important; margin: 0 !important; padding: 0 !important; }
          .ep-table-qr-page { display: grid !important; grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 4mm !important; width: 196mm !important; height: 283mm !important; margin: 0 auto !important; padding: 0 !important; box-sizing: border-box !important; break-after: page; page-break-after: always; }
          .ep-table-qr-page:last-child { break-after: auto; page-break-after: auto; }
          .ep-table-qr-page--four { grid-template-rows: repeat(2, minmax(0, 1fr)) !important; }
          .ep-table-qr-page--six { grid-template-rows: repeat(3, minmax(0, 1fr)) !important; }
          .ep-table-qr-card { min-height: 0 !important; height: auto !important; padding: 4mm !important; border: 1.5px dashed #9ca3af !important; border-radius: 2mm !important; box-shadow: none !important; break-inside: avoid !important; page-break-inside: avoid !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .ep-table-qr-card__brand { font-size: 11pt !important; }
          .ep-table-qr-card__brand img { width: 8mm !important; height: 8mm !important; }
          .ep-table-qr-card__tagline { margin-bottom: 2mm !important; }
          .ep-table-qr-card__badge { margin-bottom: 1mm !important; padding: 1mm 4mm !important; font-size: 14pt !important; }
          .ep-table-qr-card__canvas { width: 58mm !important; height: 58mm !important; }
          .ep-table-qr-page--six .ep-table-qr-card__canvas { width: 36mm !important; height: 36mm !important; }
          .ep-table-qr-card__cta { margin-top: 1mm !important; font-size: 9pt !important; }
          .ep-table-qr-card__hindi { margin-top: 1mm !important; font-size: 7pt !important; }
        }
        .ep-table-qr-modal__backdrop { padding: 10px; }
        .ep-table-qr-modal__panel { width: min(1120px, 100%); box-sizing: border-box; border-color: #2A221D; background: #14110F; color: #F5F1E8; }
        .ep-table-qr-modal__toolbar { min-width: 0; }
        .ep-table-qr-modal__toolbar--header { align-items: flex-start; }
        .ep-table-qr-modal__title { color: #F8FAFC !important; }
        .ep-table-qr-modal__subtitle { color: #A8A29E !important; }
        .ep-table-qr-modal__close { display: grid; flex: 0 0 36px; place-items: center; width: 36px; height: 36px; min-height: 36px; padding: 0; border-color: #3A3029; border-radius: 10px; background: #1C1613; color: #F5F1E8; }
        .ep-table-qr-modal__close svg { width: 18px; height: 18px; }
        .ep-table-qr-modal__toolbar--fields { display: grid; grid-template-columns: minmax(0, 1fr) minmax(180px, .7fr); align-items: end; gap: 12px; }
        .ep-table-qr-modal__field { display: flex !important; flex-direction: column; align-items: stretch !important; gap: 6px !important; width: 100%; min-width: 0; color: #F5F1E8 !important; }
        .ep-table-qr-modal__input { display: block; box-sizing: border-box; width: 100%; min-width: 0 !important; max-width: 100%; min-height: 40px; flex: 0 1 auto !important; background: #0F0E0D !important; border-color: #3A3029 !important; color: #F8FAFC !important; }
        .ep-table-qr-modal__layout-select { box-sizing: border-box; width: 100%; min-height: 40px; border-color: #3A3029 !important; background: #1C1613 !important; color: #F8FAFC !important; }
        .ep-table-qr-modal__selection-controls { align-items: stretch; flex-direction: column; gap: 8px; }
        .ep-table-qr-modal__selection-label { color: #F5F1E8 !important; }
        .ep-table-qr-modal__selection-hint { color: #A8A29E !important; }
        .ep-table-qr-modal__button--primary.ep-table-qr-modal__print-button { width: 100%; min-height: 46px; margin-top: 4px; border-color: #F97316; background: #F97316; color: #fff; }
        .ep-table-qr-card { background: #fff !important; color: #111827 !important; }
        .ep-table-qr-card__selection { position: static; align-self: stretch; justify-content: flex-start; box-sizing: border-box; width: 100%; margin: 0 0 12px; padding: 0 2px; }
        .ep-table-qr-card__brand { max-width: 100%; flex-wrap: wrap; gap: 8px; text-align: center; }
        @media (max-width: 720px) {
          .ep-table-qr-modal__panel { max-height: calc(100dvh - 20px); padding: 14px; }
          .ep-table-qr-modal__toolbar--fields { grid-template-columns: minmax(0, 1fr); }
          .ep-table-qr-modal__selection-controls { width: 100%; }
          .ep-table-qr-card { min-height: 320px; padding: 12px; }
          .ep-table-qr-card__brand { font-size: 12px; }
        }
      `}</style>
      <div className="ep-table-qr-modal__backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
        <section className="ep-table-qr-modal__panel" role="dialog" aria-modal="true" aria-labelledby="table-qr-title">
          <div className="ep-table-qr-modal__controls">
            <div className="ep-table-qr-modal__toolbar ep-table-qr-modal__toolbar--header" style={{ justifyContent: "space-between" }}>
              <div>
                <h2 id="table-qr-title" className="ep-table-qr-modal__title" style={{ margin: 0, color: "#F8FAFC", fontSize: 20 }}>Print Table QRs</h2>
                <div className="ep-table-qr-modal__subtitle" style={{ marginTop: 3, color: "#A8A29E", fontSize: 12 }}>Preview, download, or print scannable ordering cards.</div>
              </div>
              <button type="button" className="ep-table-qr-modal__button ep-table-qr-modal__close" aria-label="Close Print Table QRs" onClick={onClose}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
              </button>
            </div>
            <div className="ep-table-qr-modal__toolbar ep-table-qr-modal__toolbar--fields">
              <label className="ep-table-qr-modal__field" style={{ display: "flex", flex: "1 1 300px", alignItems: "center", gap: 8, color: "#F5F1E8", fontSize: 12, fontWeight: 700 }}>
                Ordering site
                <input className="ep-table-qr-modal__input" type="url" value={baseUrl} onChange={event => setBaseUrl(event.target.value)} aria-label="Ordering site base URL" />
              </label>
              <label className="ep-table-qr-modal__field" style={{ display: "flex", alignItems: "center", gap: 8, color: "#F5F1E8", fontSize: 12, fontWeight: 700 }}>
                A4 layout
                <select className="ep-table-qr-modal__button ep-table-qr-modal__layout-select" value={cardsPerPage} onChange={event => setCardsPerPage(event.target.value === "thermal" ? "thermal" : Number(event.target.value))}>
                  <option value={4}>4 per A4 (Standee size)</option>
                  <option value={6}>6 per A4 (Sticker size)</option>
                  <option value="thermal">Thermal 80mm (TVS 3150)</option>
                </select>
              </label>
            </div>
            <div className="ep-table-qr-modal__toolbar ep-table-qr-modal__selection-controls">
              <label className="ep-table-qr-modal__selection-label" style={{ display: "flex", alignItems: "center", gap: 7, color: "#F5F1E8", fontSize: 13, fontWeight: 800 }}>
                <input type="checkbox" checked={allSelected} onChange={event => setSelectedTables(event.target.checked ? tables.map(table => table.table) : [])} />
                All Tables ({tables.length})
              </label>
              <span className="ep-table-qr-modal__selection-hint" style={{ color: "#A8A29E", fontSize: 12 }}>Or select specific tables using the checkboxes on each card.</span>
              <button type="button" className="ep-table-qr-modal__button ep-table-qr-modal__button--primary ep-table-qr-modal__print-button" disabled={!selectedTables.length} onClick={() => printCards(selectedTables)}>
                Print Selected QRs ({selectedTables.length})
              </button>
            </div>
            {downloadError && <div role="alert" style={{ color: "#b91c1c", fontSize: 12 }}>{downloadError}</div>}
          </div>
          <div className="ep-table-qr-print-root">
            {qrPages.map((page, pageIndex) => (
              <div className={`ep-table-qr-page ep-table-qr-page--${isThermal ? "thermal" : cardsPerPage === 4 ? "four" : "six"}`} key={pageIndex}>
                {page.map(table => (
                  <article
                    className="ep-table-qr-card"
                    key={table.table}
                    ref={node => {
                      if (node) cardRefs.current.set(table.table, node);
                      else cardRefs.current.delete(table.table);
                    }}
                  >
                    <label className="ep-table-qr-card__selection">
                      <input type="checkbox" checked={selectedTables.includes(table.table)} onChange={event => setSelectedTables(previous => event.target.checked
                        ? [...previous, table.table]
                        : previous.filter(id => id !== table.table))} />
                      Select
                    </label>
                    <div className="ep-table-qr-card__brand">
                      <img src="/icons/customer-512.png" alt="" />
                      <span>EAT &amp; PARK RESTAURANT</span>
                    </div>
                    <div className="ep-table-qr-card__tagline">Your Second Kitchen</div>
                    <div className="ep-table-qr-card__badge">
                      TABLE {table.table}
                      {cabinTables.includes(Number(table.table)) && <span className="ep-table-qr-card__cabin">CABIN</span>}
                    </div>
                    <QRCodeCanvas className="ep-table-qr-card__canvas" value={tableUrl(table.table)} size={600} level="H" includeMargin />
                    <div className="ep-table-qr-card__cta">Scan to View Menu &amp; Order</div>
                    <div className="ep-table-qr-card__hindi">मेनू देखने और ऑर्डर करने के लिए स्कैन करें</div>
                    <div className="ep-table-qr-card__actions">
                      <button type="button" className="ep-table-qr-modal__button" onClick={() => printCards([table.table])}>Print Single Card</button>
                      <button type="button" className="ep-table-qr-modal__button" onClick={() => downloadPng(table)}>Download PNG</button>
                    </div>
                  </article>
                ))}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function TablesView({ C, isMobile, orders, onTableClick, onEditBill, onAddMore, onMerge, onSplit, onMove, onFeedback, search, setSearch, todayRevenue, isOwner, tableLayout, tableOptions, onSaveLayout, onGuestChange, cabinTables = [] }) {
  const toast = useToast();
  const [tick, setTick] = useState(0);
  const debouncedSearch = useDebounce(search);
  const [selectedTable, setSelectedTable] = useState(null);
  const [selectedFloor, setSelectedFloor] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [editingLayout, setEditingLayout] = useState(false);
  const [draftTables, setDraftTables] = useState([]);
  const [draftFloors, setDraftFloors] = useState([]);
  const [newFloor, setNewFloor] = useState("");
  const [layoutError, setLayoutError] = useState("");
  const [savingLayout, setSavingLayout] = useState(false);
  const [showTableQrModal, setShowTableQrModal] = useState(false);
  useEffect(() => {
    const iv = setInterval(() => { if (!document.hidden) setTick((x) => x + 1); }, 30000);
    return () => clearInterval(iv);
  }, []);

  const metrics = useMemo(() => getOrderMetrics(orders), [orders, tick]);
  const dineInMetrics = useMemo(() => getOrderMetrics(orders.filter(isOpenDineIn)), [orders, tick]);
  const tableData = useMemo(() => {
    const map = new Map(tableOptions.map(config => [Number(config.id), {
      ...config,
      table: Number(config.id),
      order: null,
      orders: [],
      floor: config.floor || null,
    }]).filter(([id]) => Number.isFinite(id) && id > 0));
    [...orders]
      .filter(isOpenDineIn)
      .sort((a, b) => toMillis(a.createdAt) - toMillis(b.createdAt))
      .forEach(order => {
        const table = Number(order.table);
        if (map.has(table)) {
          const config = map.get(table);
          const nextOrders = [...config.orders, order];
          map.set(table, {
            ...config,
            order: config.order || order,
            orders: nextOrders,
            floor: config.floor || order.floor || null,
          });
        }
      });
    return Array.from(map.values()).map(table => {
      const ageMin = table.order ? metrics.durationMinutes(table.order) : 0;
      const heatColor = !table.order ? C.line
        : ageMin < 15 ? "#10B981"
        : ageMin < 30 ? "#F59E0B"
        : ageMin < 45 ? "#F97316"
        : "#EF4444";
      return {
        ...table,
        status: table.order ? "occupied" : "available",
        ageMin,
        heatColor,
      };
    });
  }, [orders, metrics, C.line, tableOptions]);

  const floorOptions = [...new Set([
    ...(Array.isArray(tableLayout?.floors) ? tableLayout.floors : []),
    ...tableData
    .map(table => table.floor)
    .filter(floor => floor !== null && floor !== undefined && String(floor).trim() !== "")
    .map(String),
  ].filter(floor => String(floor).trim() !== "").map(String))];
  const statusCounts = tableData.reduce((counts, table) => {
    counts[table.status] = (counts[table.status] || 0) + 1;
    return counts;
  }, { available: 0, occupied: 0 });
  const filteredTables = tableData.filter(table => {
    const matchesSearch = !debouncedSearch.trim() || String(table.table).includes(debouncedSearch.trim()) || String(table.name || "").toLowerCase().includes(debouncedSearch.trim().toLowerCase());
    const matchesFloor = selectedFloor === "all" || String(table.floor) === selectedFloor;
    const matchesStatus = statusFilter === "all" || table.status === statusFilter;
    return matchesSearch && matchesFloor && matchesStatus;
  });
  const currentTable = tableData.find(table => table.table === selectedTable) || null;
  const currentOrder = currentTable?.order || null;

  useEffect(() => {
    if (!filteredTables.length) {
      if (selectedTable !== null) setSelectedTable(null);
      return;
    }
    if (!filteredTables.some(table => table.table === selectedTable)) {
      const nextTable = filteredTables.find(table => table.order) || filteredTables[0];
      setSelectedTable(nextTable.table);
    }
  }, [filteredTables, selectedTable]);

  const guests = getOrderGuests(currentOrder);
  const seats = currentOrder?.seats ?? currentOrder?.seatCount ?? currentTable?.seats;
  const customerName = currentOrder ? custLabel(currentOrder) : "";
  const customerPhone = currentOrder?.customer?.phone || currentOrder?.phone || "";
  const items = currentOrder?.items || [];
  const itemSubtotal = items.reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.qty) || 0), 0);
  const subtotal = Number(currentOrder?.subtotal) || itemSubtotal;
  const tax = Number(currentOrder?.gstAmount) || 0;
  const total = Number(currentOrder?.finalTotal) || subtotal + tax;
  const seatedAt = currentOrder ? toMillis(currentOrder.createdAt) : 0;
  const seatedTime = seatedAt ? new Date(seatedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "—";

  const beginLayoutEdit = (autoArrange = false) => {
    const floors = floorOptions.length ? [...floorOptions] : ["Ground Floor"];
    setDraftFloors(floors);
    setDraftTables(tableData.map(table => ({
      id: table.table,
      name: table.name || `Table ${table.table}`,
      seats: table.seats ?? "",
      shape: table.shape === "rectangle" ? "rectangle" : "round",
      floor: table.floor || floors[0],
    })).sort((a, b) => autoArrange ? a.id - b.id : 0));
    setLayoutError("");
    setEditingLayout(true);
  };
  const addLayoutTable = () => {
    const id = Math.max(0, ...draftTables.map(table => Number(table.id) || 0)) + 1;
    setDraftTables(previous => [...previous, { id, name: `Table ${id}`, seats: 4, shape: "round", floor: draftFloors[0] || "Ground Floor" }]);
  };
  const moveLayoutTable = (index, direction) => {
    setDraftTables(previous => {
      const next = [...previous];
      const target = index + direction;
      if (target < 0 || target >= next.length) return previous;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };
  const renameLayoutFloor = (oldName, nextName) => {
    setDraftFloors(previous => previous.map(floor => floor === oldName ? nextName : floor));
    setDraftTables(previous => previous.map(table => table.floor === oldName ? { ...table, floor: nextName } : table));
  };
  const saveLayout = async () => {
    if (savingLayout) return;
    const floors = draftFloors.map(floor => String(floor).trim()).filter(Boolean);
    if (!floors.length || !draftTables.length) {
      setLayoutError("At least one floor and one table are required.");
      return;
    }
    if (new Set(floors.map(floor => floor.toLowerCase())).size !== floors.length) {
      setLayoutError("Floor names must be unique.");
      return;
    }
    const normalized = draftTables.map(table => {
      const seats = Number(table.seats);
      return {
        id: Number(table.id),
        name: String(table.name || "").trim() || `Table ${table.id}`,
        ...(Number.isInteger(seats) && seats > 0 ? { seats } : {}),
        shape: table.shape === "rectangle" ? "rectangle" : "round",
        floor: floors.includes(String(table.floor).trim()) ? String(table.floor).trim() : floors[0],
      };
    });
    if (normalized.some(table => !Number.isInteger(table.id) || table.id < 1) ||
      new Set(normalized.map(table => table.id)).size !== normalized.length ||
      draftTables.some(table => String(table.seats).trim() && (!Number.isInteger(Number(table.seats)) || Number(table.seats) < 1))) {
      setLayoutError("Table IDs must be unique and seat counts must be positive whole numbers.");
      return;
    }
    setSavingLayout(true);
    setLayoutError("");
    try {
      await onSaveLayout({ floors, tables: normalized });
      setEditingLayout(false);
      setSelectedFloor("all");
      toast("Table layout saved", "success");
    } catch (error) {
      setLayoutError(getErrorMessage(error));
      toast(`Layout save nahi hua: ${getErrorMessage(error)}`, "error");
    } finally {
      setSavingLayout(false);
    }
  };
  const deleteLayoutTable = (table) => {
    const hasUnpaidOrder = orders.some(order =>
      order.orderType === "dine_in" &&
      Number(order.table) === Number(table.id) &&
      !order.paid &&
      !PAID_STATUSES.some(status => String(status).toLowerCase() === String(order.paymentStatus || "").toLowerCase()) &&
      order.status !== "cancelled"
    );
    if (hasUnpaidOrder) {
      setLayoutError(`${table.name} cannot be removed while it has an unpaid order.`);
      return;
    }
    if (draftTables.length <= 1) {
      setLayoutError("At least one table must remain in the layout.");
      return;
    }
    if (!window.confirm(`Remove ${table.name} from the layout?`)) return;
    setDraftTables(previous => previous.filter(item => item.id !== table.id));
    setLayoutError("");
  };
  const openTable = (table) => {
    setSelectedTable(table.table);
    if (table.order) onEditBill(table.order);
    else onTableClick(table.table);
  };
  const adjustGuests = (delta) => {
    if (!currentOrder) return;
    const next = Math.max(1, (guests || 1) + delta);
    onGuestChange(currentOrder, next).catch(error => toast(`Guests update nahi hue: ${getErrorMessage(error)}`, "error"));
  };

  return (
    <section className="ep-floor">
      <header className="ep-floor__header">
        <div className="ep-floor__heading">
          <div>
            <p className="ep-floor__eyebrow">Restaurant layout</p>
            <h2>Floor Management</h2>
          </div>
          {isOwner && <button type="button" className="ep-floor__edit-layout" onClick={() => setShowTableQrModal(true)}>Print Table QRs</button>}
          <PrimaryButton onClick={() => onTableClick("parcel")}>🛍️ Parcel</PrimaryButton>
        </div>
        <label className="ep-floor__search">
          <span aria-hidden="true">⌕</span>
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search table..." aria-label="Search table" />
        </label>
      </header>

      {floorOptions.length > 0 && (
        <nav className="ep-floor__chips" aria-label="Floors">
          <Chip active={selectedFloor === "all"} onClick={() => setSelectedFloor("all")}>All Floors</Chip>
          {floorOptions.map(floor => (
            <Chip key={floor} active={selectedFloor === floor} onClick={() => setSelectedFloor(floor)}>{floor}</Chip>
          ))}
        </nav>
      )}

      <nav className="ep-floor__chips ep-floor__status-filters" aria-label="Table status">
        <Chip active={statusFilter === "all"} onClick={() => setStatusFilter("all")}>All ({tableData.length})</Chip>
        {["available", "occupied"].map(status => (
          <Chip key={status} active={statusFilter === status} onClick={() => setStatusFilter(status)}>
            <span className={`ep-floor__status-dot ep-floor__status-dot--${status}`} />
            {status[0].toUpperCase() + status.slice(1)} ({statusCounts[status]})
          </Chip>
        ))}
      </nav>

      <div className={isOwner ? "ep-floor__metrics" : "ep-floor__metrics ep-floor__metrics--staff"}>
        {isOwner && <KpiCard label="Revenue today" value={<AnimatedNumber value={todayRevenue} />} icon="₹" />}
        <KpiCard label="Unpaid dine-in orders" value={<AnimatedNumber value={dineInMetrics.activeCount} format={false} />} icon="⌁" />
        <KpiCard label="Occupied tables" value={`${statusCounts.occupied}/${tableData.length}`} icon="▦" />
      </div>

      <div className="ep-floor__layout">
        <section className="ep-floor__map" aria-label="Floor table map">
          <div className="ep-floor__map-heading">
            <div>
              <h3>{selectedFloor === "all" ? "Dining Area" : selectedFloor}</h3>
              <p>{filteredTables.length} tables · Select a table to view details</p>
            </div>
            <div className="ep-floor__layout-actions">
              {isOwner && !editingLayout ? (
                <>
                  <button type="button" className="ep-floor__auto-layout" onClick={() => beginLayoutEdit(true)}>Auto layout</button>
                  <button type="button" className="ep-floor__edit-layout" onClick={() => beginLayoutEdit(false)}>Edit layout</button>
                </>
              ) : floorOptions.length === 0 && <span className="ep-floor__auto-layout">Auto layout</span>}
            </div>
          </div>
          {editingLayout && isOwner && (
            <div className="ep-floor-layout-editor">
              <div className="ep-floor-layout-editor__heading">
                <strong>Edit restaurant layout</strong>
                <span>Changes are saved to this restaurant's table layout.</span>
              </div>
              <div className="ep-floor-layout-editor__floors">
                {draftFloors.map((floor, index) => (
                  <label key={index}>
                    <span>Floor {index + 1}</span>
                    <input value={floor} maxLength={40} onChange={event => renameLayoutFloor(floor, event.target.value)} aria-label={`Floor ${index + 1} name`} />
                  </label>
                ))}
                <div className="ep-floor-layout-editor__add-floor">
                  <input value={newFloor} maxLength={40} onChange={event => setNewFloor(event.target.value)} placeholder="New floor name" aria-label="New floor name" />
                  <button type="button" onClick={() => {
                    const name = newFloor.trim();
                    if (name && !draftFloors.some(floor => floor.toLowerCase() === name.toLowerCase())) {
                      setDraftFloors(previous => [...previous, name]);
                      setNewFloor("");
                    }
                  }}>Add floor</button>
                </div>
              </div>
              <div className="ep-floor-layout-editor__table-list">
                {draftTables.map((table, index) => (
                  <div className="ep-floor-layout-editor__table" key={table.id}>
                    <label><span>Name</span><input value={table.name} maxLength={40} onChange={event => setDraftTables(previous => previous.map(item => item.id === table.id ? { ...item, name: event.target.value } : item))} /></label>
                    <label><span>Seats</span><input type="number" min="1" step="1" value={table.seats} onChange={event => setDraftTables(previous => previous.map(item => item.id === table.id ? { ...item, seats: event.target.value } : item))} /></label>
                    <label><span>Shape</span><select value={table.shape} onChange={event => setDraftTables(previous => previous.map(item => item.id === table.id ? { ...item, shape: event.target.value } : item))}><option value="round">Round</option><option value="rectangle">Rectangle</option></select></label>
                    <label><span>Floor</span><select value={table.floor} onChange={event => setDraftTables(previous => previous.map(item => item.id === table.id ? { ...item, floor: event.target.value } : item))}>{draftFloors.map(floor => <option key={floor} value={floor}>{floor}</option>)}</select></label>
                    <div className="ep-floor-layout-editor__order">
                      <button type="button" aria-label={`Move ${table.name} up`} disabled={index === 0} onClick={() => moveLayoutTable(index, -1)}>↑</button>
                      <button type="button" aria-label={`Move ${table.name} down`} disabled={index === draftTables.length - 1} onClick={() => moveLayoutTable(index, 1)}>↓</button>
                      <button type="button" className="is-remove" onClick={() => deleteLayoutTable(table)}>Remove</button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="ep-floor-layout-editor__footer">
                <button type="button" onClick={addLayoutTable}>+ Add table</button>
                <span role="alert">{layoutError}</span>
                <div>
                  <button type="button" onClick={() => { setEditingLayout(false); setLayoutError(""); }}>Cancel</button>
                  <button type="button" className="is-save" disabled={savingLayout} onClick={saveLayout}>{savingLayout ? "Saving..." : "Save layout"}</button>
                </div>
              </div>
            </div>
          )}
          <div className="ep-floor__table-grid">
            {filteredTables.map(table => {
              const tableGuests = getOrderGuests(table.order);
              const tableSeats = table.order?.seats ?? table.order?.seatCount ?? table.seats;
              return (
                <article
                  key={table.table}
                  role="group"
                  tabIndex={0}
                  aria-label={`${table.name || `Table ${table.table}`}, ${table.status}`}
                  className={`ep-floor-table ep-floor-table--${table.status}${table.shape === "round" ? " is-round" : ""}${selectedTable === table.table ? " is-selected" : ""}${editingLayout ? " is-layout-editing" : ""}`}
                  onClick={event => {
                    if (!editingLayout && !event.target.closest("button")) openTable(table);
                  }}
                  onKeyDown={event => {
                    if (!editingLayout && event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                      event.preventDefault();
                      openTable(table);
                    }
                  }}
                >
                  <div className="ep-floor-table__select">
                    <div className="ep-floor-table__top">
                      <strong>{table.name || `Table ${table.table}`}</strong>
                      <StatusBadge status={table.status} kind="table" />
                    </div>
                    {tableSeats != null && <span className="ep-floor-table__seats">{tableSeats} seats</span>}
                    {table.order ? (
                      <span className="ep-floor-table__occupancy">
                        <i className="ep-floor__heat-dot" style={{ backgroundColor: table.heatColor }} />
                        {[tableGuests != null ? `${tableGuests} guests` : "", `${table.ageMin}m`].filter(Boolean).join(" · ")}
                      </span>
                    ) : <span className="ep-floor-table__occupancy">Available now</span>}
                  </div>
                  {table.order && !editingLayout ? (
                    <div className="ep-floor-table__actions">
                      <IconButton className="ep-floor-kot-button" title="Print KOT" aria-label="Print KOT" onClick={event => { event.stopPropagation(); printKOT(table.order); }}>KOT</IconButton>
                      <button type="button" className="ep-floor-action" onClick={event => { event.stopPropagation(); printBill(table.order); }}>Bill</button>
                    </div>
                  ) : null}
                </article>
              );
            })}
            {filteredTables.length === 0 && <p className="ep-floor__empty">No tables match these filters.</p>}
          </div>
        </section>

        <aside className="ep-floor__detail">
          {currentTable ? (
            <>
              <div className="ep-floor__detail-heading">
                <div>
                  <p className="ep-floor__eyebrow">Selected table</p>
                  <h3>{currentTable.name || `Table ${currentTable.table}`}</h3>
                </div>
                <StatusBadge status={currentTable.status} kind="table" />
              </div>
              <dl className="ep-floor__facts">
                {currentOrder && (
                  <div className="ep-floor__guest-control">
                    <dt>Guests</dt>
                    <dd>
                      <button type="button" aria-label="Decrease guests" disabled={(guests || 1) <= 1} onClick={() => adjustGuests(-1)}>−</button>
                      <strong>{guests || 1}</strong>
                      <button type="button" aria-label="Increase guests" onClick={() => adjustGuests(1)}>+</button>
                    </dd>
                  </div>
                )}
                {seats != null && <div><dt>Seats</dt><dd>{seats}</dd></div>}
                <div><dt>Waiter</dt><dd>{currentOrder?.waiter || "—"}</dd></div>
                <div><dt>Seated since</dt><dd>{currentOrder ? seatedTime : "—"}</dd></div>
                <div><dt>Duration</dt><dd>{currentOrder ? `${metrics.durationMinutes(currentOrder)}m` : "—"}</dd></div>
                <div><dt>Order ID</dt><dd>{currentOrder?.id ? `#${currentOrder.id.slice(1, 9).toUpperCase()}` : "—"}</dd></div>
              </dl>
              {currentOrder && (customerName || customerPhone) && (
                <div className="ep-floor__customer">
                  <span>Customer</span>
                  <strong>{customerName || "Walk-in"}</strong>
                  {customerPhone && <span>{customerPhone}</span>}
                </div>
              )}

              <div className="ep-floor__order">
                <h4>Current Order</h4>
                {currentOrder ? (
                  <>
                    <div className="ep-floor__items">
                      {items.length > 0 ? items.map((item, index) => {
                        const quantity = Number(item.qty) || 0;
                        const price = (Number(item.price) || 0) * quantity;
                        return (
                          <div className="ep-floor__item" key={`${item.name || "item"}-${index}`}>
                            <span><strong>{item.name || "Item"}</strong><small>Qty {quantity}</small></span>
                            <strong>{inr(price)}</strong>
                          </div>
                        );
                      }) : <p className="ep-floor__no-items">No items in this order.</p>}
                    </div>
                    <div className="ep-floor__total-row"><span>Sub Total</span><strong>{inr(subtotal)}</strong></div>
                    <div className="ep-floor__total-row"><span>Tax</span><strong>{inr(tax)}</strong></div>
                    <div className="ep-floor__amount"><span>Amount to be Paid</span><strong>{inr(total)}</strong></div>
                  </>
                ) : <p className="ep-floor__no-items">No active order for this table.</p>}
              </div>

                <div className="ep-floor__detail-actions">
                  <PrimaryButton onClick={() => currentOrder ? onEditBill(currentOrder) : onTableClick(currentTable.table)}>
                    {currentOrder ? "Open Order" : "New Order"}
                  </PrimaryButton>
                  {currentOrder && (
                    <>
                      <SecondaryButton onClick={() => onAddMore(currentOrder)}>Add Items</SecondaryButton>
                      <SecondaryButton onClick={() => printKOT(currentOrder)}>KOT</SecondaryButton>
                      <SecondaryButton onClick={() => printBill(currentOrder)}>Bill</SecondaryButton>
                      <SecondaryButton onClick={() => whatsappBill(currentOrder)}>WhatsApp</SecondaryButton>
                      <SecondaryButton onClick={() => onMove(currentOrder)}>Move</SecondaryButton>
                      <SecondaryButton onClick={() => onSplit(currentOrder)}>Split</SecondaryButton>
                      {onMerge && <SecondaryButton onClick={() => onMerge(currentOrder)}>Merge</SecondaryButton>}
                    </>
                  )}
              </div>
            </>
          ) : (
            <div className="ep-floor__detail-empty">Select a table to see its details.</div>
          )}
        </aside>
      </div>
      {showTableQrModal && <TableQrPrintModal tables={tableData} cabinTables={cabinTables} onClose={() => setShowTableQrModal(false)} />}
    </section>
  );
}

function OrderDetailDrawer({ C, isMobile, order, isOwner, isAdmin = false, menu = [], openStatusOnOpen, onClose, onAdvance, onCancel, onPay, onAddMore, onEditBill, onEditPayment, onSaveDetails, onSaveAdminOrder, onUpdateDelivery }) {
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deliverySaving, setDeliverySaving] = useState(false);
  const [riderDraft, setRiderDraft] = useState(String(order.riderName || ""));
  const [draft, setDraft] = useState({ name: "", phone: "", payment: "cash" });
  const [adminEditing, setAdminEditing] = useState(false);
  const [adminDraft, setAdminDraft] = useState({ items: [], discountPct: 0, payment: "cash", dueName: "", duePhone: "" });
  const cancelled = order.status === "cancelled";
  const paid = order.paid || PAID_STATUSES.includes(order.paymentStatus);
  const editable = !paid && !cancelled;
  const type = order.orderType === "parcel"
    ? isDeliveryOrder(order) ? "delivery" : "take-away"
    : "dine-in";
  const nextStatus = nextKitchenStatus(order);
  const statusOptions = [{ value: order.status, label: orderStatusLabel(order.status) }];
  if (nextStatus) statusOptions.push({ value: nextStatus, label: orderStatusLabel(nextStatus) });
  if (isOwner && editable) statusOptions.push({ value: "cancelled", label: "Cancelled" });
  const createdAt = toMillis(order.createdAt);
  const customerName = order.customer?.name && !isWalkInStr(order.customer.name) ? String(order.customer.name).trim() : "";
  const rawCustomerPhone = String(order.customer?.phone || order.phone || order.duePhone || "").trim();
  const customerPhone = isWalkInStr(rawCustomerPhone) ? "" : rawCustomerPhone;

  useEffect(() => {
    setDraft({
      name: order.customer?.name && !isWalkInStr(order.customer.name) ? String(order.customer.name) : "",
      phone: String(order.customer?.phone || order.phone || order.duePhone || ""),
      payment: (order.paymentStatus === "due" || order.paymentStatus === "partial") && !order.paid
        ? "due"
        : String(order.payment || "cash"),
    });
    const itemSubtotal = (order.items || []).reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.qty) || 0), 0);
    setAdminDraft({
      items: (order.items || []).map(item => ({ ...item })),
      discountPct: Number(order.billDiscountPct ?? order.discount ?? (itemSubtotal > 0 ? (Number(order.billDiscount) || 0) * 100 / itemSubtotal : 0)) || 0,
      payment: (order.paymentStatus === "due" || order.paymentStatus === "partial") && !order.paid
        ? "due"
        : String(order.payment || "cash"),
      dueName: String(order.dueName || order.customer?.name || ""),
      duePhone: String(order.duePhone || order.customer?.phone || order.phone || ""),
    });
    setAdminEditing(false);
    setStatusMenuOpen(Boolean(openStatusOnOpen));
    setRiderDraft(String(order.riderName || ""));
  }, [order.id, order.customer?.name, order.customer?.phone, order.payment, openStatusOnOpen]);
  const saveDeliveryPatch = async patch => {
    if (!onUpdateDelivery || deliverySaving) return;
    setDeliverySaving(true);
    try { await onUpdateDelivery(order, patch); }
    finally { setDeliverySaving(false); }
  };

  const save = async () => {
    if (!editable || saving) return;
    setSaving(true);
    try {
      await onSaveDetails(order, draft);
    } finally {
      setSaving(false);
    }
  };
  const saveAdmin = async () => {
    if (!isAdmin || cancelled || saving || !onSaveAdminOrder) return;
    setSaving(true);
    try {
      if (await onSaveAdminOrder(order, adminDraft)) setAdminEditing(false);
    } finally {
      setSaving(false);
    }
  };
  const updateAdminItem = (index, patch) => setAdminDraft(current => ({
    ...current,
    items: current.items.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item),
  }));
  const addAdminItem = itemId => {
    const item = menu.find(entry => String(entry.id) === String(itemId));
    if (!item) return;
    setAdminDraft(current => ({
      ...current,
      items: [...current.items, {
        itemId: item.id,
        name: item.name,
        category: item.category || "Anya",
        price: Number(item.price) || 0,
        qty: 1,
      }],
    }));
  };

  const itemSubtotal = (order.items || []).reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.qty) || 0), 0);
  const subtotal = Number(order.subtotal) || itemSubtotal;
  const tax = Number(order.gstAmount) || 0;
  const syncFeatures = getCustomerOrderFeatures(order);
  const cashDiscount = Number(order.cashDiscount) || 0;
  const discount = syncFeatures.totalDiscount + cashDiscount;
  const discountLabel = discount > 0
    ? `${inr(discount)}${syncFeatures.discountReason ? ` (${syncFeatures.discountReason})` : ""}`
    : inr(0);
  const statusName = orderStatusLabel(order.status);

  return (
    <div className={`ep-order-drawer-overlay${isMobile ? " is-mobile" : ""}`} onClick={onClose}>
      <section className="ep-order-drawer" role="dialog" aria-modal="true" aria-label="Order details" onClick={event => event.stopPropagation()}>
        <header className="ep-order-drawer__header">
          <div>
            <div className="ep-order-drawer__eyebrow">ORDER DETAILS</div>
            <h2>#{order.id?.slice(1, 9).toUpperCase()}</h2>
            <div className="ep-order-drawer__badges">
              <TypeBadge type={type} />
              <span>{order.orderType === "parcel" ? "Take away / delivery" : `Table ${order.table || "—"}`}</span>
            </div>
          </div>
          <button type="button" className="ep-order-drawer__close" aria-label="Close order details" onClick={onClose}>×</button>
        </header>
        <div className="ep-order-drawer__body">
          <div className="ep-order-drawer__meta">
            <div><span>Time</span><strong>{createdAt ? new Date(createdAt).toLocaleString("en-IN") : "—"}</strong></div>
            <div><span>Customer</span><strong>{customerName || customerPhone || "Walk-in"}</strong></div>
            <div><span>Phone</span><strong>{customerPhone || "—"}</strong></div>
            <div><span>Created by</span><strong>{order.waiter || "—"}</strong></div>
          </div>

          <div className="ep-order-drawer__status-row">
            <strong>Status</strong>
            <div className="ep-order-drawer__status-control">
              <button type="button" className="ep-order-drawer__status-trigger" disabled={!editable}
                aria-expanded={statusMenuOpen} onClick={() => setStatusMenuOpen(open => !open)}>
                <OrderStatusBadge C={C} status={order.status} /> <span aria-hidden="true">⌄</span>
              </button>
              {statusMenuOpen && (
                <div className="ep-order-drawer__status-menu">
                  {statusOptions.map(option => (
                    <button type="button" key={option.value} disabled={option.value === order.status}
                      onClick={() => {
                        setStatusMenuOpen(false);
                        if (option.value === "cancelled") onCancel(order);
                        else if (option.value !== order.status) onAdvance(order);
                      }}>{option.label}</button>
                  ))}
                </div>
              )}
            </div>
            <span className="ep-order-drawer__status-label">{statusName}</span>
          </div>

          {order.orderType === "parcel" && (
            <div className="ep-order-drawer__section">
              <h3>Parcel delivery</h3>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginBottom: 9 }}>
                <strong style={{ color: C.gray, fontSize: 11 }}>Zone</strong>
                {PARCEL_DELIVERY_ZONES.map(zone => (
                  <button key={zone} type="button" disabled={deliverySaving || order.status === "cancelled"} onClick={() => saveDeliveryPatch({ deliveryZone: zone })} style={{ padding: "5px 8px", border: `1px solid ${(order.deliveryZone === zone || (zone === "Other" && order.deliveryZone && !PARCEL_DELIVERY_ZONES.includes(order.deliveryZone))) ? C.gold : C.line}`, borderRadius: 14, background: C.cardAlt, color: C.ink, fontSize: 10, fontWeight: 800, cursor: "pointer" }}>{zone}</button>
                ))}
                {order.deliveryZone && !PARCEL_DELIVERY_ZONES.includes(order.deliveryZone) && <span style={{ color: C.gray, fontSize: 10 }}>{order.deliveryZone}</span>}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginBottom: 9 }}>
                <strong style={{ color: C.gray, fontSize: 11 }}>Delivery status</strong>
                {["Preparing", "Out for Delivery", "Delivered"].map(status => (
                  <button key={status} type="button" disabled={deliverySaving || order.status === "cancelled"} aria-pressed={(order.deliveryStatus || "Preparing") === status} onClick={() => saveDeliveryPatch({ deliveryStatus: status })} style={{ padding: "5px 8px", border: `1px solid ${(order.deliveryStatus || "Preparing") === status ? C.blue : C.line}`, borderRadius: 14, background: C.cardAlt, color: C.ink, fontSize: 10, fontWeight: 800, cursor: "pointer" }}>{status}</button>
                ))}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <input aria-label="Rider name" value={riderDraft} maxLength={60} onChange={event => setRiderDraft(event.target.value)} placeholder="Rider name (optional)" style={{ flex: 1, minWidth: 0 }} />
                <SecondaryButton disabled={deliverySaving || order.status === "cancelled" || riderDraft === String(order.riderName || "")} onClick={() => saveDeliveryPatch({ riderName: riderDraft.trim() })}>{deliverySaving ? "Saving…" : "Save rider"}</SecondaryButton>
              </div>
              {(order.paymentStatus === "due" || order.paymentStatus === "partial") && !order.paid && <div style={{ color: C.amber, fontSize: 11, fontWeight: 800, marginTop: 8 }}>Pending parcel collection · {inr(outstandingDue(order))}</div>}
            </div>
          )}

          <div className="ep-order-drawer__section">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <h3>Items ({adminEditing ? adminDraft.items.length : (order.items || []).length})</h3>
              {isAdmin && !cancelled && (paid || order.status === "served") && !adminEditing && <SecondaryButton onClick={() => setAdminEditing(true)}>Edit Order (Admin)</SecondaryButton>}
            </div>
            {adminEditing ? (
              <>
                {adminDraft.items.map((item, index) => (
                  <div className="ep-order-drawer__item" key={`${item.itemId || item.name}-${index}`}>
                    <span style={{ flex: 1 }}>{item.name}</span>
                    <label style={{ display: "flex", alignItems: "center", gap: 5 }}>
                      Qty
                      <input aria-label={`Quantity for ${item.name}`} type="number" min="0" step="1" value={item.qty} onChange={event => updateAdminItem(index, { qty: event.target.value })} style={{ width: 64 }} />
                    </label>
                    <span>{inr((Number(item.price) || 0) * (Number(item.qty) || 0))}</span>
                    <button type="button" aria-label={`Remove ${item.name}`} onClick={() => setAdminDraft(current => ({ ...current, items: current.items.filter((_, itemIndex) => itemIndex !== index) }))}>×</button>
                  </div>
                ))}
                <label style={{ display: "grid", gap: 5, marginTop: 10 }}>
                  Add item
                  <select value="" onChange={event => { addAdminItem(event.target.value); event.target.value = ""; }}>
                    <option value="">Choose menu item</option>
                    {menu.filter(item => item.available !== false).map(item => <option key={item.id} value={item.id}>{item.name} · {inr(item.price || 0)}</option>)}
                  </select>
                </label>
                <label style={{ display: "grid", gap: 5, marginTop: 10 }}>
                  Discount (%)
                  <input aria-label="Order discount percentage" type="number" min="0" max="100" step="0.01" value={adminDraft.discountPct} onChange={event => setAdminDraft(current => ({ ...current, discountPct: event.target.value }))} />
                </label>
              </>
            ) : (order.items || []).map((item, index) => (
              <div className="ep-order-drawer__item" key={`${item.name}-${index}`}>
                <span>{item.qty} × {item.name}</span>
                <span>{inr((Number(item.price) || 0) * (Number(item.qty) || 0))}</span>
              </div>
            ))}
          </div>

          {syncFeatures.summaryChips.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10, padding: "8px 10px", borderRadius: 10, background: "rgba(37, 99, 235, 0.1)", border: "1px solid rgba(59, 130, 246, 0.28)" }}>
              <span style={{ width: "100%", fontSize: 10, fontWeight: 800, letterSpacing: 0.4, textTransform: "uppercase", color: "#60A5FA" }}>Customer App Features</span>
              {syncFeatures.summaryChips.map((chipItem, idx) => (
                <span key={idx} style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 999, background: "rgba(255,255,255,0.08)", color: C.ink, border: `1px solid ${C.line}` }}>
                  {chipItem.label}
                </span>
              ))}
            </div>
          )}

          <div className="ep-order-drawer__totals">
            <div><span>Subtotal</span><strong>{inr(subtotal)}</strong></div>
            <div><span>Tax</span><strong>{inr(tax)}</strong></div>
            <div><span>Discount</span><strong>−{discountLabel}</strong></div>
            <div className="is-total"><span>Final total</span><strong>{inr(order.finalTotal || 0)}</strong></div>
          </div>
          <div className="ep-order-drawer__payment">
            <span>Payment mode</span>
            <strong>{String(order.payment || (order.paymentStatus === "due" || order.paymentStatus === "partial" ? "due" : paid ? "paid" : "pending")).toUpperCase()}</strong>
            <span className={`ep-order-drawer__payment-state${paid ? " is-paid" : cancelled ? " is-cancelled" : ""}`}>{paid ? "PAID" : cancelled ? "CANCELLED" : order.paymentStatus === "partial" ? "PARTIAL" : order.paymentStatus === "due" ? "DUE" : "PENDING"}</span>
          </div>

          <div className="ep-order-drawer__section">
            <h3>Customer & payment</h3>
            {adminEditing ? (
              <div className="ep-order-drawer__edit-grid">
                <label>Name<input value={adminDraft.dueName} maxLength={80} onChange={event => setAdminDraft(current => ({ ...current, dueName: event.target.value }))} placeholder="Customer / party name" /></label>
                <label>Phone<input value={adminDraft.duePhone} maxLength={20} onChange={event => setAdminDraft(current => ({ ...current, duePhone: event.target.value }))} placeholder="Phone number" /></label>
                <label>Payment mode
                  <select value={adminDraft.payment} onChange={event => setAdminDraft(current => ({ ...current, payment: event.target.value }))}>
                    <option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="due">Due</option>
                    {adminDraft.payment === "split" && <option value="split">Split (preserve existing)</option>}
                  </select>
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  <SecondaryButton disabled={saving} onClick={() => setAdminEditing(false)}>Cancel</SecondaryButton>
                  <PrimaryButton disabled={saving} onClick={saveAdmin}>{saving ? "Saving…" : "Save Admin Edit"}</PrimaryButton>
                </div>
              </div>
            ) : editable ? (
              <div className="ep-order-drawer__edit-grid">
                <label>Name<input value={draft.name} maxLength={80} onChange={event => setDraft(value => ({ ...value, name: event.target.value }))} placeholder="Customer name" /></label>
                <label>Phone<input value={draft.phone} maxLength={20} onChange={event => setDraft(value => ({ ...value, phone: event.target.value }))} placeholder="Phone number" /></label>
                <label>Payment mode
                  <select value={draft.payment} onChange={event => setDraft(value => ({ ...value, payment: event.target.value }))}>
                    {draft.payment === "due" && <option value="due">Due</option>}
                    <option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option>
                  </select>
                </label>
                <SecondaryButton className="ep-order-drawer__save" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save details"}</SecondaryButton>
              </div>
            ) : (
              <p className="ep-order-drawer__readonly">{customerName || customerPhone || "Walk-in"}{customerName && customerPhone ? ` · ${customerPhone}` : ""} · {String(order.payment || (order.paymentStatus === "due" || order.paymentStatus === "partial" ? "due" : paid ? "paid" : "pending")).toUpperCase()}</p>
            )}
          </div>
        </div>
        <footer className="ep-order-drawer__actions">
          {!cancelled && (
            <PrimaryButton onClick={() => { onClose(); if (paid) printBill(order); else onEditBill(order); }}>Bill / Paid</PrimaryButton>
          )}
          {!cancelled && paid && isOwner && <SecondaryButton onClick={() => onEditPayment(order)}>Edit Payment</SecondaryButton>}
          {!cancelled && !paid && <SecondaryButton onClick={() => onPay(order)}>Paid</SecondaryButton>}
          {!cancelled && isActiveOrder(order) && <SecondaryButton onClick={() => { onClose(); onAddMore(order); }}>+ Add Items</SecondaryButton>}
          {!cancelled && <SecondaryButton onClick={() => printKOT(order)}>KOT</SecondaryButton>}
          {!cancelled && <SecondaryButton onClick={() => whatsappBill(order)}>WhatsApp</SecondaryButton>}
          {!cancelled && <SecondaryButton className="ep-order-drawer__cancel" onClick={() => onCancel(order)}>Cancel</SecondaryButton>}
        </footer>
      </section>
    </div>
  );
}

// ===========================================================================
// ORDERS VIEW (with optimistic update + toast)
// ===========================================================================
function OrdersView({ C, isMobile, orders, menu, waiterName, isOwner, isAdmin = false, canManagePartyDue = false, filter, setFilter, rangeStart, rangeEnd, setOrdersRange, setOrders, onPaidSuccess, onAddMore, onEditBill, onOrderUpdated, visible = true, detailOrderId, detailOrderOverride, statusMenuOrderId, onOpenOrder, onCloseOrder }) {
  const toast = useToast();
  const haptic = useHaptic();
  const defaultStart = useMemo(() => { const d = new Date(); d.setHours(0,0,0,0); return d.getTime(); }, []);
  const [openId, setOpenId] = useState(null);
  const [typeFilter, setTypeFilter] = useState("all");
  const [searchText, setSearchText] = useState("");
  const debouncedSearchText = useDebounce(searchText);
  const [page, setPage] = useState(1);
  const payLockRef = useRef(false);
  const [payFor, setPayFor] = useState(null);
  const [splitCash, setSplitCash] = useState("");
  const [cancellingId, setCancellingId] = useState(null);
  const [paymentEditFor, setPaymentEditFor] = useState(null);
  const [paymentEditDraft, setPaymentEditDraft] = useState({ mode: "cash", cash: 0, upi: 0, card: 0, partyId: "" });
  const [paymentEditParties, setPaymentEditParties] = useState([]);
  const [paymentEditSaving, setPaymentEditSaving] = useState(false);
  const start = rangeStart ?? defaultStart;
  const end = rangeEnd ?? Date.now();
  const rangeAll = orders.filter(o => {
    const createdAt = toMillis(o.createdAt);
    if (createdAt < start || createdAt >= end) return false;
    if (filter === "cancelled") return o.status === "cancelled";
    return o.status !== "cancelled";
  });
  const rangeMetrics = getOrderMetricsForUI(rangeAll);
  const statusFiltered =
    filter === "all" ? rangeAll
    : filter === "unpaid" ? rangeMetrics.unpaidOrders
    : filter === "active" ? rangeMetrics.activeOrders
    : filter === "paid" ? rangeAll.filter(o => o.paid)
    : filter === "served" ? rangeAll.filter(o => o.status === "served")
    : filter === "cancelled" ? rangeAll
    : rangeAll.filter(o => o.status === filter);
  const searchNeedle = debouncedSearchText.trim().toLowerCase();
  const filtered = statusFiltered.filter(order => {
    const isParcel = order.orderType === "parcel";
    const matchesType = typeFilter === "all"
      || (typeFilter === "dine_in" && order.orderType === "dine_in")
      || (typeFilter === "takeaway" && isParcel && !isDeliveryOrder(order))
      || (typeFilter === "delivery" && isDeliveryOrder(order))
      || (typeFilter === "table" && order.orderType === "dine_in" && Boolean(order.table));
    if (!matchesType) return false;
    if (!searchNeedle) return true;
    const searchData = [
      order.id,
      custLabel(order),
      order.customer?.phone || order.phone || order.duePhone,
      order.waiter,
      order.table,
      ...(order.items || []).map(item => item.name),
    ].join(" ").toLowerCase();
    return searchData.includes(searchNeedle);
  });
  const metricOrders = orders.filter(order => {
    const createdAt = toMillis(order.createdAt);
    return createdAt >= start && createdAt < end;
  });
  const metrics = getOrderMetricsForUI(metricOrders);
  const totalOrders = metricOrders.filter(order => order.status !== "cancelled").length;
  const completedOrders = metrics.paidCount;
  const dateValue = (() => {
    const date = new Date(start);
    const pad = value => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  })();
  const todayDate = new Date();
  todayDate.setHours(0, 0, 0, 0);
  const isToday = start === todayDate.getTime();
  const rangeLabel = isToday ? "Today" : new Date(start).toLocaleDateString("en-IN");
  const pageSize = 11;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const visibleOrders = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const firstPageNumber = Math.max(1, Math.min(currentPage - 2, totalPages - 4));
  const pageNumbers = Array.from({ length: Math.min(5, totalPages) }, (_, index) => firstPageNumber + index);
  const detailOrder = orders.find(order => order.id === detailOrderId)
    || (detailOrderOverride?.id === detailOrderId ? detailOrderOverride : null);
  useEffect(() => { setPage(1); }, [filter, typeFilter, searchText, rangeStart, rangeEnd]);
  const openOrderScreen = (order) => {
    haptic();
    if (order.status === "cancelled" || (!order.paid && PAID_STATUSES.includes(order.paymentStatus)) || !onEditBill) {
      onOpenOrder(order);
      return;
    }
    onEditBill(order);
  };

  const advanceOrder = async (order) => {
    const next = nextKitchenStatus(order);
    if (!next) return;
    if (isBrowserOffline()) { toast("Order status changes need an internet connection.", "warning"); return; }
    haptic(12);
    setOrders(prev => prev.map(o => o.id === order.id ? { ...o, status: next } : o));
    try {
      await updateDoc(doc(db, "orders", order.id), {
        status: next,
        ...(next === "served" ? { servedAt: Date.now() } : {}),
      });
      toast("Order → " + STATUS[next].label, "success");
    }
    catch (e) {
      setOrders(prev => prev.map(o => o.id === order.id ? { ...o, status: order.status } : o));
      toast(e.message, "error");
    }
  };

  const updateDeliveryDetails = async (order, patch) => {
    if (order.status === "cancelled") return;
    if (isBrowserOffline()) { toast("Parcel updates need an internet connection.", "warning"); return; }
    const updatedAt = Date.now();
    try {
      await updateDoc(doc(db, "orders", order.id), { ...patch, deliveryUpdatedAt: updatedAt, deliveryUpdatedBy: auth.currentUser?.uid || "" });
      const updatedOrder = { ...order, ...patch, deliveryUpdatedAt: updatedAt };
      setOrders(previous => previous.map(item => item.id === order.id ? updatedOrder : item));
      onOrderUpdated?.(updatedOrder);
      toast("Parcel details updated", "success");
    } catch (error) {
      toast(`Parcel details update nahi hue: ${getErrorMessage(error)}`, "error");
    }
  };

  const voidOrder = async (o) => {
    if (!isOwner) { toast("Sirf owner delete kar sakta hai", "warning"); return; }
    if (isBrowserOffline()) { toast("Order deletion needs an internet connection.", "warning"); return; }
    const label = o.orderType === "parcel" ? "Parcel" : "Table " + o.table;
    if (!window.confirm(label + " - " + inr(o.finalTotal || 0) + (o.paid ? " (PAID)" : "") + "\nDelete karein? Revenue se hat jayega.")) return;
    const reason = window.prompt("Cancel karne ka reason? (zaroori)", "");
    if (reason === null) return;
    if (!reason.trim()) { toast("Reason likhna zaroori hai", "warning"); return; }
    setCancellingId(o.id);
    try {
      const createdAt = Date.now();
      const reversalEntryId = newPartyLedgerEntryId(db);
      await runTransaction(db, async tx => {
        const orderRef = doc(db, "orders", o.id);
        const orderSnap = await tx.get(orderRef);
        if (!orderSnap.exists()) throw new Error("Order ab maujood nahi hai");
        const liveOrder = orderSnap.data();
        const reversal = await reversePartyOrderDueInTransaction(tx, {
          db,
          order: liveOrder,
          orderId: o.id,
          billNo: liveOrder.billNo || o.id.slice(1, 9).toUpperCase(),
          createdBy: auth.currentUser?.uid || "",
          createdAt,
          reversalEntryId,
        });
        tx.update(orderRef, {
          status: "cancelled",
          cancelledAt: createdAt,
          cancelledBy: waiterName || "Staff",
          cancelledReason: reason.trim(),
          voidedWasPaid: !!o.paid,
          ...(reversal.reversed > 0 ? { partyDueReversedAmount: reversal.reversed, dueAmount: 0, amountDue: 0 } : {}),
        });
      });
      logAudit("void_order", { orderId: o.id, total: o.finalTotal || 0, wasPaid: !!o.paid, reason: reason.trim() });
      toast("Order delete ho gaya", "success");
    } catch (e) { toast(e.message, "error"); }
    finally { setCancellingId(null); }
  };

  const restoreOrder = async (o) => {
    if (!isOwner) { toast("Sirf owner restore kar sakta hai", "warning"); return; }
    if (isBrowserOffline()) { toast("Order restore needs an internet connection.", "warning"); return; }
    if (!window.confirm("Is cancelled order ko restore karein?")) return;
    try {
      const restoredAt = Date.now();
      const restoreDue = Number(o.partyDueReversedAmount) || 0;
      if (restoreDue > 0 && o.partyId) {
        const dueEntryId = newPartyLedgerEntryId(db);
        const reversalEntryId = newPartyLedgerEntryId(db);
        await runTransaction(db, async tx => {
          const orderRef = doc(db, "orders", o.id);
          const orderSnap = await tx.get(orderRef);
          if (!orderSnap.exists()) throw new Error("Order ab maujood nahi hai");
          const liveOrder = orderSnap.data();
          const partyDue = await applyPartyDueInTransaction(tx, {
            db,
            liveOrder,
            orderId: o.id,
            partyId: liveOrder.partyId,
            dueAmount: restoreDue,
            billNo: liveOrder.billNo || o.id.slice(1, 9).toUpperCase(),
            createdBy: auth.currentUser?.uid || "",
            createdAt: restoredAt,
            reversalEntryId,
            dueEntryId,
          });
          tx.update(orderRef, {
            status: o.voidedWasPaid ? "served" : "new",
            cancelledAt: null,
            cancelledBy: null,
            cancelledReason: null,
            voidedWasPaid: null,
            restoredAt,
            restoredBy: waiterName || "Staff",
            dueAmount: restoreDue,
            amountDue: restoreDue,
            paymentStatus: Number(liveOrder.amountPaid || 0) > 0 ? "partial" : "due",
            paid: false,
            partyDueLedgerId: partyDue.partyDueLedgerId,
            partyPreviousDue: partyDue.previousDue,
            partyTotalDue: partyDue.totalDue,
            partyDueReversedAmount: 0,
          });
        });
      } else {
        await updateDoc(doc(db, "orders", o.id), {
          status: o.voidedWasPaid ? "served" : "new",
          cancelledAt: null, cancelledBy: null, cancelledReason: null, voidedWasPaid: null,
          restoredAt, restoredBy: waiterName || "Staff",
        });
      }
      logAudit("restore_order", { orderId: o.id, wasPaid: !!o.voidedWasPaid });
      toast("Order restore ho gaya", "success");
    } catch (e) { toast(e.message, "error"); }
  };

  const undoPaid = async (o) => {
    if (!isOwner) { toast("Sirf owner undo kar sakta hai", "warning"); return; }
    if (isBrowserOffline()) { toast("Payment changes need an internet connection.", "warning"); return; }
    if (!window.confirm("Is order ka payment undo karein? (paid -> pending)")) return;
    try {
      await updateDoc(doc(db, "orders", o.id), {
        paid: false, paymentStatus: "pending",
        paidAt: null, paidBy: null, payment: "cash",
        undonePaidAt: Date.now(), undonePaidBy: waiterName || "Staff",
      });
      logAudit("undo_paid", { orderId: o.id, total: o.finalTotal || 0 });
      toast("Payment undo ho gaya", "success");
    } catch (e) { toast(e.message, "error"); }
  };

  const markPaidWith = async (order, mode, paymentSplit = null) => {
    if (order.partyId) {
      if (!canManagePartyDue) {
        toast("Party bill settle karne ke liye cashier ya manager se bolo", "warning");
        return;
      }
      if (onEditBill) {
        onEditBill(order);
        toast("Party bill ko billing panel se settle karo", "info");
        return;
      }
    }
    if (isBrowserOffline()) { toast("Payment changes need an internet connection.", "warning"); return; }
    if (payLockRef.current) return;
    payLockRef.current = true;
    haptic(30);
    const patch = { ...buildPaidPatch(order, mode, waiterName), ...(paymentSplit ? { paymentSplit } : { paymentSplit: null }) };
    // status "served" ka rule: buildPaidPatch (orderRules.js) - orders tab
    setOrders(prev => prev.map(o => o.id === order.id ? { ...o, ...patch } : o));
    try {
      await updateDoc(doc(db, "orders", order.id), patch);
      logAudit("paid", { orderId: order.id, total: order.finalTotal || 0, mode }); toast("Payment received!", "success");
      if (onPaidSuccess) onPaidSuccess();
    } catch (e) {
      setOrders(prev => prev.map(o => o.id === order.id ? order : o));
      toast(e.message, "error");
    } finally {
      payLockRef.current = false;
    }
  };

  const saveOrderDetails = async (order, draft) => {
    if (order.paid || PAID_STATUSES.includes(order.paymentStatus) || order.status === "cancelled") {
      toast("Paid/cancelled order details edit nahi ho sakte", "warning");
      return;
    }
    if (!["cash", "upi", "card", "due"].includes(draft.payment)) {
      toast("Payment mode valid nahi hai", "warning");
      return;
    }
    if (isBrowserOffline()) { toast("Order edits need an internet connection.", "warning"); return; }
    const patch = {
      "customer.name": String(draft.name || "").trim(),
      "customer.phone": String(draft.phone || "").trim(),
    };
    if (draft.payment !== String(order.payment || (order.paymentStatus === "due" ? "due" : "cash"))) patch.payment = draft.payment;
    try {
      await updateDoc(doc(db, "orders", order.id), patch);
      toast("Order details updated", "success");
    } catch (e) {
      toast(e.message, "error");
    }
  };

  const saveAdminOrder = async (order, draft) => {
    const editableAdminOrder = order.paid || PAID_STATUSES.includes(order.paymentStatus) || order.status === "served";
    if (!isAdmin || !editableAdminOrder || order.status === "cancelled") {
      toast("Admin edits are available only for served or paid orders", "warning");
      return;
    }
    if (isBrowserOffline()) { toast("Admin order edits need an internet connection.", "warning"); return; }
    const submittedItems = (draft.items || []).map(item => ({ ...item, qty: Number(item.qty) }));
    if (submittedItems.some(item => !Number.isFinite(item.qty) || item.qty < 0 || !Number.isFinite(Number(item.price)) || Number(item.price) < 0)) {
      toast("Item quantity and price must be valid non-negative amounts", "warning");
      return;
    }
    const items = submittedItems.filter(item => item.qty > 0);
    if (!items.length) {
      toast("At least one item with a valid quantity and price is required", "warning");
      return;
    }
    const discountPct = Number(draft.discountPct);
    if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct > 100) {
      toast("Discount must be between 0 and 100 percent", "warning");
      return;
    }
    const existingBreakdown = paymentBreakdown(order);
    const existingTenders = [existingBreakdown.cash, existingBreakdown.upi, existingBreakdown.card].filter(amount => Number(amount) > 0).length;
    const hasExistingSplit = String(order.paymentMethod || order.payment || "").toLowerCase() === "split"
      || Boolean(order.paymentSplit)
      || existingTenders > 1;
    const mode = ["cash", "upi", "card", "due"].includes(draft.payment)
      || (draft.payment === "split" && hasExistingSplit) ? draft.payment : "";
    if (!mode) {
      toast("Payment mode valid nahi hai", "warning");
      return;
    }
    if (mode === "due" && (!String(draft.dueName || "").trim() || String(draft.duePhone || "").replace(/\D/g, "").length < 10)) {
      toast("Due ke liye customer/party name aur valid phone zaroori hai", "warning");
      return;
    }
    const subtotal = calcBillTotals({ items }).subTotal;
    const billDiscount = Math.round(subtotal * discountPct / 100);
    const gstRate = Number(order.gstRate) || 0;
    const cashDiscount = Number(order.cashDiscount) || 0;
    const settleDiscount = Number(order.settleDiscount) || 0;
    const totals = calcBillTotals({
      items,
      discount: billDiscount,
      gstPct: gstRate,
      postTaxDiscount: cashDiscount,
      settleDiscount,
      deliveryFee: Number(order.deliveryFee) || 0,
    });
    const paid = mode !== "due";
    const now = Date.now();
    const reversalEntryId = newPartyLedgerEntryId(db);
    const dueEntryId = newPartyLedgerEntryId(db);
    const auditRef = doc(collection(db, "auditLogs"));
    let partyFields = {};
    try {
      await runTransaction(db, async tx => {
        const orderRef = doc(db, "orders", order.id);
        const orderSnap = await tx.get(orderRef);
        if (!orderSnap.exists()) throw new Error("Order no longer exists");
        const liveOrder = orderSnap.data();
        if (liveOrder.status === "cancelled") throw new Error("Cancelled orders cannot be edited");
        if (!(liveOrder.paid || PAID_STATUSES.includes(liveOrder.paymentStatus) || liveOrder.status === "served")) {
          throw new Error("Admin edits are available only for served or paid orders");
        }
        if (mode === "split" && !(
          String(liveOrder.paymentMethod || liveOrder.payment || "").toLowerCase() === "split"
          || liveOrder.paymentSplit
          || [paymentBreakdown(liveOrder).cash, paymentBreakdown(liveOrder).upi, paymentBreakdown(liveOrder).card].filter(amount => Number(amount) > 0).length > 1
        )) {
          throw new Error("Split can only be preserved for an order that already used Split");
        }
        const orderVersion = value => JSON.stringify({
          items: value.items || [],
          finalTotal: Number(value.finalTotal) || 0,
          paid: Boolean(value.paid),
          paymentStatus: String(value.paymentStatus || ""),
          payment: String(value.payment || ""),
          paymentSplit: value.paymentSplit || null,
          duePaymentSplit: value.duePaymentSplit || null,
          amountPaid: Number(value.amountPaid) || 0,
          dueAmount: Number(value.dueAmount) || 0,
          paidAt: toMillis(value.paidAt),
          status: String(value.status || ""),
        });
        if (orderVersion(liveOrder) !== orderVersion(order)) {
          throw new Error("Order changed after it was opened. Reopen it before saving edits.");
        }
        if (mode === "due" && liveOrder.partyId) {
          const dueResult = await applyPartyDueInTransaction(tx, {
            db,
            liveOrder,
            orderId: order.id,
            partyId: liveOrder.partyId,
            dueAmount: totals.total,
            billNo: liveOrder.billNo || order.id.slice(1, 9).toUpperCase(),
            createdBy: auth.currentUser?.uid || "",
            createdAt: now,
            reversalEntryId,
            dueEntryId,
          });
          partyFields = {
            partyDueLedgerId: dueResult.partyDueLedgerId,
            partyPreviousDue: dueResult.previousDue,
            partyTotalDue: dueResult.totalDue,
          };
        } else if (mode !== "due" && liveOrder.partyId && Number(liveOrder.dueAmount) > 0) {
          await reversePartyOrderDueInTransaction(tx, {
            db,
            order: liveOrder,
            orderId: order.id,
            billNo: liveOrder.billNo || order.id.slice(1, 9).toUpperCase(),
            createdBy: auth.currentUser?.uid || "",
            createdAt: now,
            reversalEntryId,
          });
          partyFields = { partyDueLedgerId: null, dueAmount: null };
        }
        tx.update(orderRef, {
          ...(mode === "due" ? {
            "customer.name": String(draft.dueName || "").trim(),
            "customer.phone": String(draft.duePhone || "").replace(/\D/g, ""),
          } : {}),
          items,
          subtotal,
          billDiscountPct: discountPct,
          billDiscount,
          gstRate,
          gstAmount: totals.cgst + totals.sgst,
          finalTotal: totals.total,
          cashDiscount: totals.postTaxDiscount,
          settleDiscount: totals.settleDiscount,
          payment: mode,
          paymentMethod: mode,
          paymentBreakdown: mode === "due"
            ? { cash: 0, upi: 0, card: 0, split: 0 }
            : mode === "split"
              ? paymentBreakdown(liveOrder)
              : { cash: mode === "cash" ? totals.total : 0, upi: mode === "upi" ? totals.total : 0, card: mode === "card" ? totals.total : 0, split: 0 },
          paymentSplit: mode === "split" ? liveOrder.paymentSplit || null : null,
          paid,
          paymentStatus: paid ? "paid" : "due",
          amountPaid: paid ? totals.total : 0,
          advanceReceived: paid ? totals.total : 0,
          amountDue: paid ? 0 : totals.total,
          dueAmount: paid ? 0 : totals.total,
          dueName: paid ? "" : String(draft.dueName || "").trim(),
          duePhone: paid ? "" : String(draft.duePhone || "").replace(/\D/g, ""),
          paidAt: paid ? liveOrder.paidAt || now : null,
          paidBy: paid ? liveOrder.paidBy || auth.currentUser?.uid || "" : null,
          cashReceived: mode === "cash" ? totals.total : mode === "split" ? liveOrder.cashReceived ?? null : null,
          updatedAt: now,
          ...partyFields,
        });
        tx.set(auditRef, {
          action: "admin_order_edited",
          orderId: order.id,
          amount: totals.total,
          fromPayment: String(liveOrder.paymentMethod || liveOrder.payment || ""),
          toPayment: mode,
          staffName: waiterName || "Admin",
          reason: "Items, discount, or payment edited by admin",
          by: auth.currentUser?.uid || "",
          at: now,
        });
      });
      const updated = {
        ...order,
        ...(mode === "due" ? {
          customer: {
            ...(order.customer || {}),
            name: String(draft.dueName || "").trim(),
            phone: String(draft.duePhone || "").replace(/\D/g, ""),
          },
        } : {}),
        items,
        subtotal,
        billDiscountPct: discountPct,
        billDiscount,
        gstRate,
        gstAmount: totals.cgst + totals.sgst,
        finalTotal: totals.total,
        cashDiscount: totals.postTaxDiscount,
        settleDiscount: totals.settleDiscount,
        payment: mode,
        paymentMethod: mode,
        paymentBreakdown: mode === "due"
          ? { cash: 0, upi: 0, card: 0, split: 0 }
          : mode === "split"
            ? paymentBreakdown(order)
            : { cash: mode === "cash" ? totals.total : 0, upi: mode === "upi" ? totals.total : 0, card: mode === "card" ? totals.total : 0, split: 0 },
        paymentSplit: mode === "split" ? order.paymentSplit || null : null,
        paid,
        paymentStatus: paid ? "paid" : "due",
        amountPaid: paid ? totals.total : 0,
        advanceReceived: paid ? totals.total : 0,
        amountDue: paid ? 0 : totals.total,
        dueAmount: paid ? 0 : totals.total,
        dueName: paid ? "" : String(draft.dueName || "").trim(),
        duePhone: paid ? "" : String(draft.duePhone || "").replace(/\D/g, ""),
        paidAt: paid ? order.paidAt || now : null,
        paidBy: paid ? order.paidBy || auth.currentUser?.uid || "" : null,
        cashReceived: mode === "cash" ? totals.total : mode === "split" ? order.cashReceived ?? null : null,
        updatedAt: now,
        ...partyFields,
      };
      setOrders(previous => previous.some(item => item.id === order.id)
        ? previous.map(item => item.id === order.id ? updated : item)
        : [...previous, updated]);
      onOrderUpdated?.(updated);
      toast("Order updated by Admin", "success");
      return true;
    } catch (error) {
      toast(getErrorMessage(error), "error");
      return false;
    }
  };

  const openPaymentEditor = async order => {
    if (!isOwner || !(order.paid || PAID_STATUSES.includes(order.paymentStatus)) || order.status === "cancelled") return;
    const breakdown = paymentBreakdown(order);
    const tenderCount = [breakdown.cash, breakdown.upi, breakdown.card].filter(amount => Number(amount) > 0).length;
    const currentMode = String(order.paymentMethod || order.payment || "cash").toLowerCase();
    const mode = currentMode === "due" ? "due" : currentMode === "split" || tenderCount > 1 ? "split" : currentMode;
    setPaymentEditDraft({
      mode: ["cash", "upi", "card", "split", "due"].includes(mode) ? mode : "cash",
      cash: Number(breakdown.cash) || 0,
      upi: Number(breakdown.upi) || 0,
      card: Number(breakdown.card) || 0,
      partyId: String(order.partyId || ""),
    });
    setPaymentEditParties([]);
    setPaymentEditFor(order);
    if (mode === "due") {
      try {
        const snapshot = await getDocs(collection(db, "parties"));
        setPaymentEditParties(snapshot.docs.map(partyDoc => ({ id: partyDoc.id, ...partyDoc.data() })));
      } catch (error) {
        toast(`Could not load parties: ${getErrorMessage(error)}`, "error");
      }
    }
  };

  const changePaymentEditMode = async mode => {
    if (mode !== "due") {
      setPaymentEditDraft(draft => ({ ...draft, mode }));
      return;
    }
    try {
      const snapshot = await getDocs(collection(db, "parties"));
      setPaymentEditParties(snapshot.docs.map(partyDoc => ({ id: partyDoc.id, ...partyDoc.data() })));
      setPaymentEditDraft(draft => ({ ...draft, mode: "due", partyId: draft.partyId || String(paymentEditFor?.partyId || "") }));
    } catch (error) {
      toast(`Could not load parties: ${getErrorMessage(error)}`, "error");
    }
  };

  const savePaidOrderPayment = async () => {
    const order = paymentEditFor;
    if (!isOwner || !order || paymentEditSaving) return;
    if (isBrowserOffline()) { toast("Payment edits need an internet connection.", "warning"); return; }
    const total = Math.max(0, Number(order.finalTotal) || 0);
    const mode = paymentEditDraft.mode;
    const tenders = mode === "split" ? {
      cash: Number(paymentEditDraft.cash) || 0,
      online: Number(paymentEditDraft.upi) || 0,
      card: Number(paymentEditDraft.card) || 0,
    } : {
      cash: mode === "cash" ? total : 0,
      online: mode === "upi" ? total : 0,
      card: mode === "card" ? total : 0,
    };
    const tenderTotal = tenders.cash + tenders.online + tenders.card;
    if (mode === "split" && (
      [tenders.cash, tenders.online, tenders.card].some(amount => !Number.isFinite(amount) || amount < 0)
      || Math.round(tenderTotal * 100) !== Math.round(total * 100)
    )) {
      toast("Split amounts must equal the bill total", "warning");
      return;
    }
    if (mode === "due" && !paymentEditDraft.partyId) {
      toast("Select a party for Party Due", "warning");
      return;
    }
    setPaymentEditSaving(true);
    try {
      const now = Date.now();
      const reversalEntryId = newPartyLedgerEntryId(db);
      const dueEntryId = newPartyLedgerEntryId(db);
      const auditRef = doc(collection(db, "auditLogs"));
      let updatedPartyFields = {};
      await runTransaction(db, async tx => {
        const orderRef = doc(db, "orders", order.id);
        const orderSnap = await tx.get(orderRef);
        if (!orderSnap.exists()) throw new Error("Order no longer exists");
        const liveOrder = orderSnap.data();
        if (!(liveOrder.paid || PAID_STATUSES.includes(liveOrder.paymentStatus)) || liveOrder.status === "cancelled") {
          throw new Error("Only an active paid order can have its payment edited");
        }
        const liveTotal = Math.max(0, Number(liveOrder.finalTotal) || 0);
        if (Math.round(liveTotal * 100) !== Math.round(total * 100)) {
          throw new Error("The bill total changed. Reopen payment editing and try again.");
        }
        let partyFields = {};
        let paymentStatus = "paid";
        let paid = true;
        if (mode === "due") {
          const party = paymentEditParties.find(item => item.id === paymentEditDraft.partyId);
          const dueResult = await applyPartyDueInTransaction(tx, {
            db,
            liveOrder,
            orderId: order.id,
            partyId: paymentEditDraft.partyId,
            dueAmount: total,
            billNo: liveOrder.billNo || order.id.slice(1, 9).toUpperCase(),
            createdBy: auth.currentUser?.uid || "",
            createdAt: now,
            reversalEntryId,
            dueEntryId,
          });
          paymentStatus = "due";
          paid = false;
          partyFields = {
            partyId: paymentEditDraft.partyId,
            partyName: party?.name || liveOrder.partyName || "",
            partyDueLedgerId: dueResult.partyDueLedgerId,
            partyPreviousDue: dueResult.previousDue,
            partyTotalDue: dueResult.totalDue,
            dueAmount: total,
            amountDue: total,
            amountPaid: 0,
            advanceReceived: 0,
            paidAt: null,
            paidBy: null,
            settledFromDue: true,
            duePaymentMode: null,
            duePaymentSplit: null,
          };
        } else if (liveOrder.partyId && Number(liveOrder.dueAmount) > 0) {
          await reversePartyOrderDueInTransaction(tx, {
            db,
            order: liveOrder,
            orderId: order.id,
            billNo: liveOrder.billNo || order.id.slice(1, 9).toUpperCase(),
            createdBy: auth.currentUser?.uid || "",
            createdAt: now,
            reversalEntryId,
          });
          partyFields = {
            dueAmount: null,
            amountDue: 0,
            settledFromDue: false,
            duePaymentMode: null,
            duePaymentSplit: null,
          };
        } else if (liveOrder.settledFromDue) {
          partyFields = {
            dueAmount: null,
            amountDue: 0,
            settledFromDue: false,
            duePaymentMode: null,
            duePaymentSplit: null,
          };
        }
        updatedPartyFields = partyFields;
        const paymentBreakdownValue = mode === "due"
          ? { cash: 0, upi: 0, card: 0, split: 0 }
          : { cash: tenders.cash, upi: tenders.online, card: tenders.card, split: 0 };
        tx.update(orderRef, {
          payment: mode,
          paymentMethod: mode,
          paymentBreakdown: paymentBreakdownValue,
          paymentSplit: mode === "split" ? tenders : null,
          paid,
          paymentStatus,
          amountPaid: mode === "due" ? 0 : total,
          amountDue: mode === "due" ? total : 0,
          cashReceived: mode === "cash" ? total : null,
          updatedAt: now,
          ...partyFields,
        });
        tx.set(auditRef, {
          action: "payment_edit",
          orderId: order.id,
          amount: total,
          fromPayment: String(liveOrder.paymentMethod || liveOrder.payment || ""),
          toPayment: mode,
          staffName: waiterName || "Staff",
          reason: "Payment updated by authorized staff",
          by: auth.currentUser?.uid || "",
          at: now,
        });
      });
      setOrders(prev => prev.map(item => item.id === order.id ? {
        ...item,
        payment: mode,
        paymentMethod: mode,
        paymentBreakdown: mode === "due" ? { cash: 0, upi: 0, card: 0, split: 0 } : { cash: tenders.cash, upi: tenders.online, card: tenders.card, split: 0 },
        paymentSplit: mode === "split" ? tenders : null,
        paid: mode !== "due",
        paymentStatus: mode === "due" ? "due" : "paid",
        amountPaid: mode === "due" ? 0 : total,
        amountDue: mode === "due" ? total : 0,
        cashReceived: mode === "cash" ? total : null,
        updatedAt: now,
        ...updatedPartyFields,
      } : item));
      setPaymentEditFor(null);
      toast("Payment updated", "success");
    } catch (error) {
      toast(getErrorMessage(error), "error");
    } finally {
      setPaymentEditSaving(false);
    }
  };

  const filterLabel = filter === "cancelled" ? "Cancelled" : filter.charAt(0).toUpperCase() + filter.slice(1);
  const exportCsv = () => exportOrdersCsv(filtered, rangeLabel);

  return (
    <>
    <section className="ep-orders" style={{ display: visible ? undefined : "none" }}>
      <header className="ep-orders__header">
        <div className="ep-orders__title">
          <p>ORDER MANAGEMENT</p>
          <h2>All Orders</h2>
          <span>{filterLabel} · {filtered.length} orders</span>
        </div>
        <div className="ep-orders__controls">
          <label className="ep-orders__search">
            <span aria-hidden="true">⌕</span>
            <input value={searchText} onChange={event => setSearchText(event.target.value)} placeholder="Search orders..." aria-label="Search orders" />
          </label>
          <div className="ep-orders__date-control">
            <label>
              <span aria-hidden="true">📅</span>
              <input aria-label="Filter by date" type="date" value={dateValue} onChange={event => {
                if (!event.target.value) return;
                const selectedDate = new Date(`${event.target.value}T00:00:00`);
                const selectedStart = selectedDate.getTime();
                setOrdersRange({ start: selectedStart, end: selectedStart + 86400000 });
              }} />
            </label>
            <Chip active={isToday} onClick={() => setOrdersRange(null)}>Today</Chip>
          </div>
          <SecondaryButton className="ep-orders__export" onClick={exportCsv}>↓ Export</SecondaryButton>
        </div>
        </header>
      <nav className="ep-orders__type-filters" aria-label="Order type">
        {[["all", "All"], ["dine_in", "Dine In"], ["takeaway", "Take Away"], ["delivery", "Delivery"], ["table", "Table"]].map(([value, label]) => (
          <Chip key={value} active={typeFilter === value} onClick={() => { haptic(); setTypeFilter(value); }}>{label}</Chip>
        ))}
      </nav>
      <nav className="ep-orders__status-filters" aria-label="Order status">
        <span>Status</span>
        {["all", "unpaid", "active", ...STATUS_FLOW, "paid", "cancelled"].map(value => {
          const label = value === "all" ? "All" : value === "unpaid" ? "Unpaid" : value === "active" ? "Active" : value === "paid" ? "Paid" : value === "cancelled" ? "Cancelled" : STATUS[value]?.label || value;
          return <Chip key={value} active={filter === value} onClick={() => { haptic(); setFilter(value); }}>{label}</Chip>;
        })}
      </nav>
      <div className="ep-orders__metrics">
        <KpiCard className="ep-orders__metric" label="Total Orders" value={<AnimatedNumber value={totalOrders} format={false} />} icon="📋" />
        <KpiCard className="ep-orders__metric" label="Unpaid" value={<AnimatedNumber value={metrics.unpaidOrders.length} format={false} />} icon="⏳" />
        <KpiCard className="ep-orders__metric" label="Paid" value={<AnimatedNumber value={completedOrders} format={false} />} icon="✅" />
        <KpiCard className="ep-orders__metric" label="Revenue" value={<AnimatedNumber value={metrics.revenue} />} icon="₹" />
      </div>
      <div className="ep-orders__table-wrap">
        <table className="ep-orders__table">
          <thead>
            <tr>
              <th>Order ID</th><th>Customer</th><th>Type</th><th>Items</th><th>Time</th><th>Payment</th><th>Amount</th><th>Status</th><th>Action</th>
            </tr>
          </thead>
          <tbody>
            {visibleOrders.map(order => {
              const isParcel = order.orderType === "parcel";
              const orderType = !isParcel ? "dine-in" : isDeliveryOrder(order) ? "delivery" : "take-away";
              const paymentLabel = orderPaymentLabel(order);
              const paymentTone = paymentLabel === "Paid"
                ? { background: "#effaf1", color: "#16803a", borderColor: "#b8e3c2" }
                : paymentLabel === "Due"
                  ? { background: C.amberLight, color: C.amber, borderColor: C.amber }
                  : {};
              const rowCustomerName = order.customer?.name && !isWalkInStr(order.customer.name) ? String(order.customer.name).trim() : "";
              const rowPhone = String(order.customer?.phone || order.phone || order.duePhone || "").trim();
              const name = rowCustomerName || (isWalkInStr(rowPhone) ? "" : rowPhone) || "Walk-in";
              const createdAt = toMillis(order.createdAt);
              const displayAmount = (order.paymentStatus === "due" || order.paymentStatus === "partial") && !order.paid
                ? outstandingDue(order)
                : Number(order.finalTotal) || 0;
              return (
                <React.Fragment key={order.id}>
                  <tr className="ep-orders__row" tabIndex={0} onClick={() => openOrderScreen(order)}
                    onKeyDown={event => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openOrderScreen(order); } }}>
                    <td><strong className="ep-orders__id">#{order.id?.slice(1, 9).toUpperCase()}</strong></td>
                    <td>
                      <div className="ep-orders__customer">
                        <span>{name.trim().charAt(0).toUpperCase() || "G"}</span>
                        <strong>{name}</strong>
                      </div>
                    </td>
                    <td>
                      <TypeBadge type={orderType} />
                      {isParcel && <small style={{ display: "block", maxWidth: 140, marginTop: 4, color: C.gray, fontSize: 9 }}>
                        {order.deliveryZone || "Zone not set"} · {order.deliveryStatus || "Preparing"}
                        {order.riderName ? ` · ${order.riderName}` : ""}
                      </small>}
                    </td>
                    <td>{(order.items || []).length}</td>
                    <td>{createdAt ? new Date(createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "—"}</td>
                    <td>
                      <span className={`ep-orders__payment${paymentLabel === "Paid" ? " is-paid" : ""}`} style={paymentTone}>{paymentLabel}</span>
                      {order.payment && <small style={{ marginLeft: 5, color: C.gray, fontSize: 9, fontWeight: 700 }}>{order.payment.toUpperCase()}</small>}
                    </td>
                    <td>
                      <strong className="ep-orders__amount">{inr(displayAmount)}</strong>
                      {(order.paymentStatus === "due" || order.paymentStatus === "partial") && !order.paid && <small style={{ display: "block", color: C.amber, fontSize: 9 }}>cash due</small>}
                    </td>
                    <td><button type="button" className="ep-orders__status-button" onClick={event => { event.stopPropagation(); onOpenOrder(order, true); }} aria-label={`Change status for order ${order.id}`}><OrderStatusBadge C={C} status={order.status} /></button></td>
                    <td>
                      <div className="ep-orders__row-actions" onClick={event => event.stopPropagation()}>
                        <IconButton title="View order" aria-label={`View order ${order.id}`} onClick={event => { event.stopPropagation(); openOrderScreen(order); }}>👁</IconButton>
                        <IconButton title="Print KOT" aria-label={`Print KOT for ${order.id}`} disabled={order.status === "cancelled"} onClick={event => { event.stopPropagation(); printKOT(order); }}>🖨</IconButton>
                      </div>
                    </td>
                  </tr>
                  {openId === order.id && (
                    <tr className="ep-orders__expanded-row">
                      <td colSpan={9}>
                        <div className="ep-orders__expanded-summary">
                          <span><strong>Waiter:</strong> {order.waiter || "—"}</span>
                          <span><strong>Duration:</strong> {rangeMetrics.durationMinutes(order)}m</span>
                          <span><strong>Customer:</strong> {custLabel(order) || "Walk-in"}</span>
                          {order.orderType === "parcel" && <span><strong>Zone:</strong> {order.deliveryZone || "—"} · <strong>Delivery:</strong> {order.deliveryStatus || "Preparing"}{order.riderName ? ` · Rider ${order.riderName}` : ""}</span>}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
            {filtered.length === 0 && <tr><td className="ep-orders__empty" colSpan={9}>No orders match these filters.</td></tr>}
          </tbody>
        </table>
      </div>
      <footer className="ep-orders__pagination" style={{ position: "relative", zIndex: 10, pointerEvents: "auto" }}>
        <span>Showing {filtered.length ? (currentPage - 1) * pageSize + 1 : 0} to {Math.min(currentPage * pageSize, filtered.length)} of {filtered.length} orders</span>
        <div>
          <button type="button" disabled={currentPage === 1} onClick={() => setPage(p => Math.max(1, Math.min(p, totalPages) - 1))}>Previous</button>
          {pageNumbers.map(pageNumber => <button key={pageNumber} type="button" className={currentPage === pageNumber ? "is-current" : ""} onClick={() => setPage(() => pageNumber)}>{pageNumber}</button>)}
          <button type="button" disabled={currentPage === totalPages} onClick={() => setPage(p => Math.min(totalPages, Math.min(p, totalPages) + 1))}>Next</button>
        </div>
      </footer>
      <div className="ep-orders__details">
        {visibleOrders.map(o => {
          const st = STATUS[o.status] || STATUS.new;
          const stColor = C[st.color] || C.gray;
          const stBg = C[st.color + "Light"] || C.light;
          const isCancelled = o.status === "cancelled";
          const isOpen = openId === o.id;
          if (!isOpen) return null;
          return (
            <div key={o.id} className="ep-order-card" style={{ background: isCancelled ? C.redLight : C.card, border: "1px solid " + (isCancelled ? C.red : C.line), borderRadius: 12, padding: isMobile ? 12 : 16, boxShadow: "0 2px 8px rgba(0,0,0,0.04)", animation: "fadeIn 0.25s", opacity: isCancelled ? 0.9 : 1 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, gap: 8 }}>
                <div style={{ fontWeight: 800, fontSize: isMobile ? 14 : 15, color: C.ink }}>{o.orderType === "parcel" ? "Parcel" : "Table " + o.table}</div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ background: stBg, color: stColor, padding: "4px 10px", borderRadius: 20, fontSize: 11, fontWeight: 800, whiteSpace: "nowrap" }}>{st.label}</span>
                  <button onClick={() => setOpenId(null)} aria-label="Close order details" style={{ border: "1px solid " + C.line, background: C.cardAlt, color: C.gray, borderRadius: 8, padding: "3px 9px", fontSize: 11, fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}>▲</button>
                </div>
              </div>
              <div style={{ fontSize: 12, color: C.gray, marginBottom: 10, display: "flex", gap: 12, flexWrap: "wrap" }}>
<span>#{o.id?.slice(1, 5).toUpperCase()}</span>
<span>{rangeMetrics.durationMinutes(o)}m ago</span>
{o.waiter && <span>{o.waiter}</span>}
{custLabel(o) && (
  <span style={{ color: C.ink, fontWeight: 800 }}>👤 {custLabel(o)}</span>
)}
              </div>
              {isCancelled && (
                <div style={{ background: C.amberLight, color: C.amber, padding: "8px 10px", borderRadius: 6, fontSize: 11, fontWeight: 700, marginBottom: 10 }}>
                  Cancelled by {o.cancelledBy || "?"} - {o.cancelledReason || "-"}{o.voidedWasPaid ? " (was PAID)" : ""}
                </div>
              )}
              <div style={{ fontSize: isMobile ? 12 : 13, color: C.ink, lineHeight: 1.6, marginBottom: 10 }}>
                {(o.items || []).map((it, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "2px 0", gap: 8 }}><span>{it.qty}x {it.name}</span><span style={{ color: C.gray, fontFamily: "monospace", flexShrink: 0 }}>{inr(it.price * it.qty)}</span></div>)}
              </div>
              <div style={{ borderTop: "1px solid " + C.line, paddingTop: 10, marginBottom: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 12, color: C.gray, fontWeight: 600 }}>Total</span>
                <span style={{ fontSize: isMobile ? 16 : 18, fontWeight: 900, color: C.goldText, fontFamily: "monospace" }}>{inr(o.finalTotal || 0)}</span>
              </div>
              {o.paid && <div style={{ background: C.greenLight, color: C.green, padding: "6px 10px", borderRadius: 6, fontSize: 11, fontWeight: 800, marginBottom: 10, textAlign: "center" }}>PAID {o.payment ? "(" + o.payment.toUpperCase() + ")" : ""}</div>}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                {isCancelled && isOwner && (
                  <button onClick={() => restoreOrder(o)} style={{ padding: "9px", border: "none", borderRadius: 8, background: C.green, color: "#fff", fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit", gridColumn: "span 2" }}>Restore Order</button>
                )}
                {!isCancelled && o.status !== "served" && (
                  o.status === "out_for_delivery" ? (
                    <div style={{ flex: 1, padding: "9px", border: "1px dashed " + C.blue, borderRadius: 8, textAlign: "center", fontWeight: 800, fontSize: 12, color: C.blue }}>With Rider</div>
                  ) : o.status === "ready" && o.orderType === "parcel" && isDeliveryOrder(o) ? (
                    <div style={{ flex: 1, padding: "9px", border: "1px dashed " + C.blue, borderRadius: 8, textAlign: "center", fontWeight: 800, fontSize: 12, color: C.blue }}>Rider Pending</div>
                  ) : (
                    <button onClick={() => advanceOrder(o)} style={{ padding: "9px", border: "none", borderRadius: 8, background: stColor, color: "#fff", fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>
                      {o.status === "new" ? "Start" : o.status === "preparing" ? "Ready" : "Serve"}
                    </button>
                  )
                )}
                {!isCancelled && !o.paid && <button onClick={() => setPayFor(o)} style={{ padding: "9px", border: "1.5px solid " + C.green, borderRadius: 8, background: "transparent", color: C.green, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Paid</button>}
                {!isCancelled && (o.paid || PAID_STATUSES.includes(o.paymentStatus)) && isOwner && <button onClick={() => openPaymentEditor(o)} style={{ padding: "9px", border: "1.5px solid " + C.blue, borderRadius: 8, background: "transparent", color: C.blue, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Edit Payment</button>}
                {!isCancelled && o.paid && isOwner && <button onClick={() => undoPaid(o)} style={{ padding: "9px", border: "1.5px solid " + C.amber, borderRadius: 8, background: "transparent", color: C.amber, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Undo Paid</button>}
                {!isCancelled && !o.paid && <button onClick={() => onAddMore && onAddMore(o)} style={{ padding: "9px", border: "none", borderRadius: 8, background: C.green, color: "#fff", fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>+ Add Items</button>}
                {!isCancelled && !o.paid && <button onClick={() => onEditBill && onEditBill(o)} style={{ padding: "9px", border: "none", borderRadius: 8, background: C.red, color: "#fff", fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Edit Bill</button>}
                {!isCancelled && <button onClick={() => printKOT(o)} style={{ padding: "9px", border: "1.5px solid " + C.blue, borderRadius: 8, background: "transparent", color: C.blue, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>KOT</button>}
                {!isCancelled && <button onClick={() => printBill(o)} style={{ padding: "9px", border: "1.5px solid " + C.red, borderRadius: 8, background: "transparent", color: C.red, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Bill</button>}
                {!isCancelled && <button onClick={() => whatsappBill(o)} style={{ padding: "9px", border: "1.5px solid " + C.green, borderRadius: 8, background: "transparent", color: C.green, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>WhatsApp</button>}
                {!isCancelled && (
                  <button onClick={() => voidOrder(o)} disabled={cancellingId === o.id} style={{ padding: "9px", border: "1.5px solid " + C.gray, borderRadius: 8, background: "transparent", color: C.gray, fontWeight: 800, fontSize: 12, cursor: cancellingId === o.id ? "not-allowed" : "pointer", fontFamily: "inherit", gridColumn: "span 2" }}>{cancellingId === o.id ? "Deleting..." : "Delete Order"}</button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
    {payFor && (
      <ModalShell C={C} open onClose={() => { setPayFor(null); setSplitCash(""); }} isMobile={isMobile} title="Payment mode" icon="💰" maxWidth={340}>
        <div style={{ fontSize: 13, color: C.gray, marginBottom: 14 }}>{payFor.orderType === "parcel" ? "Parcel" : "Table " + payFor.table} - {inr(payFor.finalTotal || 0)}</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
          {[["cash", "Cash", C.green], ["upi", "UPI", C.blue], ["card", "Card", C.amber]].map(([m, l, c]) => (
            <button key={m} onClick={() => { const o = payFor; setPayFor(null); markPaidWith(o, m); }} style={{ padding: "14px 4px", border: "none", borderRadius: 10, background: c, color: "#fff", fontWeight: 800, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}>{l}</button>
          ))}
        </div>
        <div style={{ marginTop: 10, padding: 10, border: `1px solid ${C.line}`, borderRadius: 10, background: C.cardAlt }}>
          <div style={{ fontSize: 11, color: C.gray, fontWeight: 800, marginBottom: 8 }}>CASH + ONLINE SPLIT</div>
          <div style={{ display: "flex", gap: 8 }}>
            <label style={{ flex: 1, fontSize: 10, color: C.gray, fontWeight: 800 }}>Cash
              <input aria-label="Split cash amount" type="number" min={0} max={Number(payFor.finalTotal) || 0} value={splitCash} onChange={(e) => setSplitCash(e.target.value)} placeholder="₹" style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 4, padding: "9px 8px", border: `1px solid ${C.line}`, borderRadius: 7, background: C.card, color: C.ink, fontWeight: 800 }} />
            </label>
            <div style={{ flex: 1, fontSize: 10, color: C.gray, fontWeight: 800 }}>Online / UPI
              <div style={{ marginTop: 4, padding: "10px 8px", border: `1px solid ${C.line}`, borderRadius: 7, background: C.card, color: C.ink, fontWeight: 900, fontFamily: "monospace" }}>
                {inr(splitPayment(payFor.finalTotal, splitCash).online)}
              </div>
            </div>
          </div>
          <button onClick={() => {
            const o = payFor;
            const breakdown = splitPayment(o.finalTotal, splitCash);
            if (breakdown.cash <= 0 || breakdown.online <= 0) { toast("Cash aur online dono amount bharo", "warning"); return; }
            setPayFor(null); setSplitCash(""); markPaidWith(o, "split", breakdown);
          }} disabled={!Number.isFinite(Number(splitCash)) || Number(splitCash) <= 0 || Number(splitCash) >= Number(payFor.finalTotal)} style={{ width: "100%", marginTop: 8, padding: 11, border: "none", borderRadius: 8, background: C.gold, color: "#fff", fontWeight: 900, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>
            Confirm Split Payment
          </button>
        </div>
      </ModalShell>
    )}
    {paymentEditFor && (
      <ModalShell C={C} open onClose={() => { if (!paymentEditSaving) setPaymentEditFor(null); }} isMobile={isMobile} title="Edit paid order payment" icon="💳" maxWidth={420}>
        <div style={{ fontSize: 13, color: C.gray, marginBottom: 12 }}>
          Order #{paymentEditFor.id?.slice(1, 9).toUpperCase()} · Total {inr(paymentEditFor.finalTotal || 0)}
        </div>
        <label style={{ display: "grid", gap: 5, marginBottom: 12, color: C.gray, fontSize: 12, fontWeight: 700 }}>
          Payment method
          <select value={paymentEditDraft.mode} onChange={event => changePaymentEditMode(event.target.value)} style={{ width: "100%", padding: 10, borderRadius: 8, border: `1px solid ${C.line}`, background: C.cardAlt, color: C.ink, font: "inherit" }}>
            <option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="split">Split</option><option value="due">Party Due</option>
          </select>
        </label>
        {paymentEditDraft.mode === "split" && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginBottom: 12 }}>
            {[["cash", "Cash"], ["upi", "UPI"], ["card", "Card"]].map(([key, label]) => (
              <label key={key} style={{ display: "grid", gap: 4, color: C.gray, fontSize: 11, fontWeight: 700 }}>
                {label}
                <input type="number" min="0" step="0.01" value={paymentEditDraft[key]} onChange={event => setPaymentEditDraft(draft => ({ ...draft, [key]: event.target.value }))} style={{ width: "100%", boxSizing: "border-box", padding: 8, borderRadius: 7, border: `1px solid ${C.line}`, background: C.cardAlt, color: C.ink, font: "inherit" }} />
              </label>
            ))}
            <div style={{ gridColumn: "1 / -1", color: C.gray, fontSize: 11 }}>
              Split total: {inr((Number(paymentEditDraft.cash) || 0) + (Number(paymentEditDraft.upi) || 0) + (Number(paymentEditDraft.card) || 0))}
            </div>
          </div>
        )}
        {paymentEditDraft.mode === "due" && (
          <>
            <label style={{ display: "grid", gap: 5, marginBottom: 8, color: C.gray, fontSize: 12, fontWeight: 700 }}>
              Party
              <select value={paymentEditDraft.partyId} onChange={event => setPaymentEditDraft(draft => ({ ...draft, partyId: event.target.value }))} style={{ width: "100%", padding: 10, borderRadius: 8, border: `1px solid ${C.line}`, background: C.cardAlt, color: C.ink, font: "inherit" }}>
                <option value="">Select party</option>
                {paymentEditParties.map(party => <option key={party.id} value={party.id}>{party.name || party.id}</option>)}
              </select>
            </label>
            <p style={{ margin: "0 0 12px", color: C.amber, fontSize: 11 }}>This will reopen the full bill total as Party Due.</p>
          </>
        )}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <SecondaryButton disabled={paymentEditSaving} onClick={() => setPaymentEditFor(null)}>Cancel</SecondaryButton>
          <PrimaryButton disabled={paymentEditSaving} onClick={savePaidOrderPayment}>{paymentEditSaving ? "Saving…" : "Save payment"}</PrimaryButton>
        </div>
      </ModalShell>
    )}
    {detailOrder && <OrderDetailDrawer
      C={C} isMobile={isMobile} order={detailOrder} isOwner={isOwner} isAdmin={isAdmin} menu={menu} openStatusOnOpen={statusMenuOrderId === detailOrder.id}
      onClose={onCloseOrder} onAdvance={advanceOrder} onCancel={voidOrder}
      onPay={order => setPayFor(order)}
      onAddMore={order => onAddMore && onAddMore(order)}
      onEditBill={order => onEditBill && onEditBill(order)}
      onEditPayment={openPaymentEditor}
      onSaveDetails={saveOrderDetails}
      onSaveAdminOrder={saveAdminOrder}
      onUpdateDelivery={updateDeliveryDetails}
    />}
    </>
  );
}

// ===========================================================================
// KITCHEN VIEW (with aging bar)
// ===========================================================================
/*P5*/ function kotDisplayItems(o) {
  const kots = o.kots || [];
  const last = kots[kots.length - 1];
  if (kots.length < 2 || !last) return o.items || [];
  const fresh = (last.items || []).map((i) => ({ ...i }));
  const gone = (last.removedItems || []).map((i) => ({ ...i, _cancel: true }));
  const prev = kots.slice(0, -1).flatMap((k) => k.items || []).map((i) => ({ ...i, _old: true }));
  return [...fresh, ...gone, ...prev];
}
function OnlineOrderApprovalBar({ C, isMobile, orders, setOrders, tableOptions = DEFAULT_TABLES, waiterName, toast }) {
  const [tableChoices, setTableChoices] = useState({});
  const [busyOrderId, setBusyOrderId] = useState("");
  const [conflictConfirm, setConflictConfirm] = useState(null);
  const pendingOrders = useMemo(() => (orders || []).filter(
    (order) => isPendingOnlineApproval(order) && Date.now() - (Number(order.createdAt) || 0) < OPEN_WINDOW_MS,
  ).sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0)), [orders]);

  if (pendingOrders.length === 0) return null;

  const normalizedTables = (Array.isArray(tableOptions) && tableOptions.length ? tableOptions : DEFAULT_TABLES)
    .map((entry) => (typeof entry === "object" && entry !== null ? Number(entry.id ?? entry.table ?? entry.number) : Number(entry)))
    .filter((num) => Number.isFinite(num) && num >= 1);
  const uniqueTables = [...new Set(normalizedTables)].sort((a, b) => a - b);

  const selectedValueFor = (order) => {
    if (tableChoices[order.id] != null) return tableChoices[order.id];
    if (order.orderType === "parcel" || !order.table || Number(order.table) === 0) return "parcel";
    return String(order.table);
  };

  const formatShortOrderId = (order) => `#${String(order?.id || "").slice(1, 5).toUpperCase()}`;
  const freeTablesFor = (excludeOrderId) =>
    uniqueTables.filter((num) => getTableActiveOrders(orders, num, excludeOrderId).length === 0);

  const performAcceptOrder = async (order, choice) => {
    if (busyOrderId) return;
    if (isBrowserOffline()) {
      toast("Order accept karne ke liye internet chahiye.", "warning");
      return;
    }
    const isParcel = choice === "parcel";
    const assignedTable = isParcel ? 0 : Number(choice);
    const patch = {
      approvalStatus: "approved",
      approvedAt: Date.now(),
      approvedBy: waiterName || "Admin",
      orderType: isParcel ? "parcel" : "dine_in",
      table: assignedTable,
      updatedAt: Date.now(),
    };
    setBusyOrderId(order.id);
    try {
      await updateDoc(doc(db, "orders", order.id), patch);
      setOrders((prev) => prev.map((item) => item.id === order.id ? { ...item, ...patch } : item));
      setConflictConfirm(null);
      toast(`✅ Order ${formatShortOrderId(order)} accepted → ${isParcel ? "Parcel" : `Table ${assignedTable}`}`, "success");
    } catch (err) {
      toast(`❌ Order accept nahi hua: ${err.message}`, "error");
    } finally {
      setBusyOrderId("");
    }
  };

  const acceptOrder = async (order) => {
    if (busyOrderId) return;
    const choice = selectedValueFor(order);
    if (choice !== "parcel") {
      const assignedTable = Number(choice);
      const existingOrders = getTableActiveOrders(orders, assignedTable, order.id);
      if (existingOrders.length > 0) {
        setConflictConfirm({
          order,
          table: assignedTable,
          existingOrders,
        });
        return;
      }
    }
    await performAcceptOrder(order, choice);
  };

  const rejectOrder = async (order) => {
    if (busyOrderId) return;
    if (!window.confirm(`Reject online order #${String(order.id || "").slice(1, 5).toUpperCase()}?`)) return;
    if (isBrowserOffline()) {
      toast("Order reject karne ke liye internet chahiye.", "warning");
      return;
    }
    const patch = {
      status: "cancelled",
      approvalStatus: "rejected",
      cancelledAt: Date.now(),
      cancelledBy: "staff",
      updatedAt: Date.now(),
    };
    setBusyOrderId(order.id);
    try {
      await updateDoc(doc(db, "orders", order.id), patch);
      setOrders((prev) => prev.map((item) => item.id === order.id ? { ...item, ...patch } : item));
      toast(`Order #${String(order.id || "").slice(1, 5).toUpperCase()} rejected`, "warning");
    } catch (err) {
      toast(`❌ Order reject nahi hua: ${err.message}`, "error");
    } finally {
      setBusyOrderId("");
    }
  };

  return (
    <section
      aria-label="Pending online app orders"
      style={{
        background: "linear-gradient(135deg, rgba(249,115,22,0.18), rgba(234,88,12,0.10))",
        borderBottom: "2px solid #F97316",
        padding: isMobile ? "10px 12px" : "12px 18px",
        display: "grid",
        gap: 8,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <strong style={{ color: "#FDBA74", fontSize: 13 }}>
          🛎️ Pending Online Orders ({pendingOrders.length}) — Accept karke Table assign karein
        </strong>
        <span style={{ fontSize: 11, color: C.gray || "#CBD5E1" }}>
          Accept hone ke baad hi Kitchen Display (KOT) mein jayega &amp; customer cancel nahi kar payega.
        </span>
      </div>
      <div style={{ display: "grid", gap: 8 }}>
        {pendingOrders.map((order) => {
          const choice = selectedValueFor(order);
          const phone = String(order.customer?.phone || "").replace(/\D/g, "").slice(-10);
          const itemText = (order.items || []).slice(0, 4).map((it) => `${it.qty || 1}× ${it.name}`).join(", ")
            + ((order.items || []).length > 4 ? ` +${order.items.length - 4} more` : "");
          const busyThis = busyOrderId === order.id;
          const selectedTableConflicts = choice !== "parcel"
            ? getTableActiveOrders(orders, Number(choice), order.id)
            : [];
          const hasTableConflict = selectedTableConflicts.length > 0;
          const conflictTotal = selectedTableConflicts.reduce((sum, entry) => sum + (Number(entry.finalTotal) || 0), 0);
          return (
            <div
              key={order.id}
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: "10px 12px",
                borderRadius: 12,
                background: C.card || "#181310",
                border: hasTableConflict ? "1.5px solid #EF4444" : "1px solid rgba(249,115,22,0.45)",
              }}
            >
              <div style={{ minWidth: 200, flex: 1 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <strong style={{ color: C.ink || "#fff", fontSize: 13 }}>
                    #{String(order.id || "").slice(1, 5).toUpperCase()} · {order.customer?.name || "Guest"}
                  </strong>
                  {phone.length === 10 && (
                    <a href={`tel:${phone}`} style={{ color: "#FDBA74", fontSize: 11.5, fontWeight: 700, textDecoration: "none" }}>
                      📞 {phone}
                    </a>
                  )}
                  {(() => {
                    const src = getOrderSourceMeta(order);
                    if (!src) return null;
                    const bg = src.tone === "green" ? "rgba(34,197,94,0.2)" : src.tone === "blue" ? "rgba(59,130,246,0.22)" : "rgba(249,115,22,0.2)";
                    const fg = src.tone === "green" ? "#86EFAC" : src.tone === "blue" ? "#93C5FD" : "#FDBA74";
                    return (
                      <span style={{ fontSize: 10.5, fontWeight: 800, padding: "2px 8px", borderRadius: 999, background: bg, color: fg }}>
                        {src.emoji} {src.label}
                      </span>
                    );
                  })()}
                  <span style={{ fontSize: 10.5, fontWeight: 800, padding: "2px 8px", borderRadius: 999, background: "rgba(249,115,22,0.2)", color: "#FDBA74" }}>
                    Requested: {order.orderType === "parcel" ? "Parcel" : `Table ${order.table || 1}`}
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 800, color: "#86EFAC" }}>
                    ₹{Number(order.finalTotal || 0).toLocaleString("en-IN")} · {String(order.payment || "cash").toUpperCase()}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: C.gray || "#CBD5E1", marginTop: 3 }}>{itemText}</div>
                {hasTableConflict && (
                  <div
                    role="alert"
                    style={{
                      marginTop: 6,
                      padding: "6px 9px",
                      borderRadius: 8,
                      background: "rgba(239,68,68,0.16)",
                      border: "1px solid rgba(239,68,68,0.45)",
                      color: "#FECACA",
                      fontSize: 11.5,
                      fontWeight: 700,
                      lineHeight: 1.4,
                    }}
                  >
                    ⚠️ Table {choice} pe pehle se order chal raha hai ({selectedTableConflicts.map((entry) => `${formatShortOrderId(entry)} ${entry.customer?.name || "Guest"}`).join(", ")} · ₹{conflictTotal.toLocaleString("en-IN")}). Alag khali table chunein ya Re-approve karein.
                  </div>
                )}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                <select
                  aria-label={`Assign table for order ${String(order.id || "").slice(1, 5).toUpperCase()}`}
                  value={choice}
                  onChange={(event) => setTableChoices((prev) => ({ ...prev, [order.id]: event.target.value }))}
                  style={{
                    minHeight: 36,
                    padding: "6px 10px",
                    borderRadius: 8,
                    border: hasTableConflict ? "1.5px solid #EF4444" : `1px solid ${C.line || "#334155"}`,
                    background: C.bg || "#0F172A",
                    color: C.ink || "#fff",
                    fontSize: 12,
                    fontWeight: 700,
                    fontFamily: "inherit",
                  }}
                >
                  <option value="parcel">🛍️ Parcel / Takeaway</option>
                  {uniqueTables.map((num) => {
                    const activeOnTable = getTableActiveOrders(orders, num, order.id);
                    if (activeOnTable.length > 0) {
                      const activeAmt = activeOnTable.reduce((sum, entry) => sum + (Number(entry.finalTotal) || 0), 0);
                      return (
                        <option key={num} value={String(num)}>
                          🔴 Table {num} (Busy · ₹{activeAmt.toLocaleString("en-IN")})
                        </option>
                      );
                    }
                    return <option key={num} value={String(num)}>🟢 Table {num} (Free)</option>;
                  })}
                </select>
                <button
                  type="button"
                  disabled={busyOrderId !== ""}
                  onClick={() => void acceptOrder(order)}
                  style={{
                    minHeight: 36,
                    padding: "6px 12px",
                    border: 0,
                    borderRadius: 8,
                    background: hasTableConflict ? "#D97706" : "#16A34A",
                    color: "#fff",
                    fontWeight: 800,
                    fontSize: 12,
                    cursor: busyOrderId !== "" ? "wait" : "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  {busyThis ? "Saving…" : hasTableConflict ? "⚠️ Busy — Re-approve" : "✓ Accept & Assign"}
                </button>
                <button
                  type="button"
                  disabled={busyOrderId !== ""}
                  onClick={() => void rejectOrder(order)}
                  style={{
                    minHeight: 36,
                    padding: "6px 11px",
                    border: "1px solid #EF4444",
                    borderRadius: 8,
                    background: "rgba(239,68,68,0.14)",
                    color: "#FCA5A5",
                    fontWeight: 800,
                    fontSize: 12,
                    cursor: busyOrderId !== "" ? "wait" : "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  ✕ Reject
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {conflictConfirm && (() => {
        const freeTables = freeTablesFor(conflictConfirm.order.id);
        return (
          <div
            role="presentation"
            onClick={() => busyOrderId === "" && setConflictConfirm(null)}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 1400,
              background: "rgba(0,0,0,0.72)",
              display: "grid",
              placeItems: "center",
              padding: 16,
            }}
          >
            <section
              role="alertdialog"
              aria-modal="true"
              aria-label="Table already has an active order"
              onClick={(event) => event.stopPropagation()}
              style={{
                width: "min(440px, 100%)",
                background: C.card || "#181310",
                border: "2px solid #EF4444",
                borderRadius: 16,
                padding: 18,
                color: C.ink || "#fff",
                display: "grid",
                gap: 12,
                textAlign: "left",
                boxShadow: "0 24px 60px rgba(0,0,0,0.5)",
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: 17, color: "#FCA5A5" }}>
                  ⚠️ Table {conflictConfirm.table} pe pehle se order chal raha hai!
                </h3>
                <p style={{ margin: "6px 0 0", fontSize: 12.5, color: C.gray || "#CBD5E1", lineHeight: 1.45 }}>
                  Agar QR move hua tha to ye order alag customer ka ho sakta hai. Kripya check karke khali table chunein ya Re-approve karein.
                </p>
              </div>
              <div style={{ padding: 10, borderRadius: 10, background: "rgba(239,68,68,0.12)", border: "1px solid rgba(239,68,68,0.35)", fontSize: 12 }}>
                <strong style={{ display: "block", color: "#FECACA", marginBottom: 4 }}>
                  Pehle se chal raha order (Table {conflictConfirm.table}):
                </strong>
                {conflictConfirm.existingOrders.map((existing) => (
                  <div key={existing.id} style={{ color: C.ink || "#fff", marginTop: 3 }}>
                    <strong>{formatShortOrderId(existing)}</strong> · {existing.customer?.name || "Guest"} · ₹{Number(existing.finalTotal || 0).toLocaleString("en-IN")} · {(existing.items || []).reduce((s, it) => s + (Number(it.qty) || 1), 0)} items
                  </div>
                ))}
              </div>
              <div style={{ padding: 10, borderRadius: 10, background: "rgba(249,115,22,0.12)", border: "1px solid rgba(249,115,22,0.35)", fontSize: 12 }}>
                <strong style={{ display: "block", color: "#FDBA74", marginBottom: 3 }}>
                  Naya order jo approve ho raha hai:
                </strong>
                <div>
                  <strong>{formatShortOrderId(conflictConfirm.order)}</strong> · {conflictConfirm.order.customer?.name || "Guest"} · ₹{Number(conflictConfirm.order.finalTotal || 0).toLocaleString("en-IN")} · {(conflictConfirm.order.items || []).reduce((s, it) => s + (Number(it.qty) || 1), 0)} items
                </div>
              </div>
              {freeTables.length > 0 && (
                <label style={{ display: "grid", gap: 5, fontSize: 11.5, color: "#86EFAC", fontWeight: 700 }}>
                  🟢 Khali table pe bhejna ho to yahan se chuno:
                  <select
                    defaultValue=""
                    onChange={(event) => {
                      const nextVal = event.target.value;
                      if (!nextVal) return;
                      setTableChoices((prev) => ({ ...prev, [conflictConfirm.order.id]: nextVal }));
                      setConflictConfirm(null);
                      toast(`Table ${nextVal} select ho gaya — ab ✓ Accept & Assign dabayein`, "info");
                    }}
                    style={{
                      minHeight: 38,
                      padding: "6px 10px",
                      borderRadius: 8,
                      border: "1px solid rgba(34,197,94,0.45)",
                      background: C.bg || "#0F172A",
                      color: C.ink || "#fff",
                      fontSize: 12,
                      fontWeight: 700,
                      fontFamily: "inherit",
                    }}
                  >
                    <option value="">-- Khali table chunein --</option>
                    {freeTables.map((num) => (
                      <option key={num} value={String(num)}>🟢 Table {num} (Free)</option>
                    ))}
                  </select>
                </label>
              )}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end", marginTop: 4 }}>
                <button
                  type="button"
                  disabled={busyOrderId !== ""}
                  onClick={() => setConflictConfirm(null)}
                  style={{ minHeight: 38, padding: "8px 14px", borderRadius: 8, border: `1px solid ${C.line || "#475569"}`, background: "transparent", color: C.ink || "#fff", fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busyOrderId !== ""}
                  onClick={() => void performAcceptOrder(conflictConfirm.order, String(conflictConfirm.table))}
                  style={{ minHeight: 38, padding: "8px 14px", borderRadius: 8, border: 0, background: "#D97706", color: "#fff", fontWeight: 800, fontSize: 12, cursor: busyOrderId !== "" ? "wait" : "pointer", fontFamily: "inherit" }}
                >
                  {busyOrderId === conflictConfirm.order.id ? "Approving..." : `⚠️ Haan, Table ${conflictConfirm.table} pe Re-approve`}
                </button>
              </div>
            </section>
          </div>
        );
      })()}
    </section>
  );
}

function KOTView({ C, isMobile, orders, setOrders, readOnly = false }) {
  const toast = useToast();
  const haptic = useHaptic();
  // FEATURE-KITCHEN-AUTO
  const prevKotIds = useRef(null);
  useEffect(() => {
    if (readOnly) return;
    const activeKots = orders.filter(o => (o.status === "new" || o.status === "preparing") && !isPendingOnlineApproval(o) && Date.now() - (o.createdAt || 0) < OPEN_WINDOW_MS);
    const ids = activeKots.map(o => o.id).sort().join(",");
    if (prevKotIds.current === null) { prevKotIds.current = ids; return; }
    if (prevKotIds.current !== ids) {
      const prev = new Set((prevKotIds.current || "").split(",").filter(Boolean));
      const fresh = activeKots.filter(o => !prev.has(o.id));
      if (fresh.length > 0) {
        try {
          const a = new Audio("https://assets.mixkit.co/active_storage/sfx/951/951-preview.mp3");
          a.volume = 0.8;
          a.play().catch(() => {});
          setTimeout(() => a.play().catch(() => {}), 400);
          setTimeout(() => a.play().catch(() => {}), 800);
        } catch (e) {}
        if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
        fresh.forEach(o => { setTimeout(() => { try { printKOT(o); } catch(e) {} }, 500); });
      }
    }
    prevKotIds.current = ids;
  }, [orders, readOnly]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const iv = setInterval(() => { if (!document.hidden) setTick(x => x + 1); }, 15000);
    return () => clearInterval(iv);
  }, []);
  // FIX: Sirf 12 ghante ke andar ke orders dikhao
  const kotOrders = useMemo(() => {
    const TWELVE_HOURS = 12 * 60 * 60 * 1000;
    const now = Date.now();
    return orders.filter(o => {
      if (o.status !== "new" && o.status !== "preparing") return false;
      if (isPendingOnlineApproval(o)) return false;
      return now - (o.createdAt || 0) < TWELVE_HOURS;
    });
  }, [orders, tick]);
  const advanceOrder = async (order) => {
    if (order.orderType === "parcel" && order.status === "ready") {
      toast("Parcel order delivery boy handle karega", "warning");
      return;
    }
    if (isBrowserOffline()) { toast("Order status changes need an internet connection.", "warning"); return; }
    const idx = STATUS_FLOW.indexOf(order.status);
    if (idx < 0 || idx >= STATUS_FLOW.length - 1) return;
    const next = STATUS_FLOW[idx + 1];
    haptic(12);
    setOrders(prev => prev.map(o => o.id === order.id ? { ...o, status: next } : o));
    try { await updateDoc(doc(db, "orders", order.id), { status: next }); toast(STATUS[next].label, "success"); }
    catch (e) { setOrders(prev => prev.map(o => o.id === order.id ? { ...o, status: order.status } : o)); toast(e.message, "error"); }
  };
  return (
    <div>
      <h2 style={{ margin: "0 0 16px", fontSize: isMobile ? 18 : 22, fontWeight: 800, color: C.ink }}>Kitchen ({kotOrders.length})</h2>
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fill, minmax(300px, 1fr))", gap: 12 }}>
        {kotOrders.map(o => {
          const isNew = o.status === "new";
          const mins = Math.floor((Date.now() - (o.lastKotAt || o.createdAt)) / 60000);
          const late = mins >= 15;
          const aging = Math.min(100, (mins / 20) * 100);
          return (
            <div key={o.id} className="ep-card" style={{ background: isNew ? C.redLight : C.amberLight, border: `2px solid ${late ? C.red : isNew ? C.red : C.amber}`, borderRadius: 12, padding: isMobile ? 12 : 16, animation: late ? "lateBlink 1.2s infinite" : "none", overflow: "hidden", position: "relative" }}>
              <div style={{ height: 4, background: C.line, borderRadius: 2, marginBottom: 12, overflow: "hidden" }}>
                <div style={{ width: `${aging}%`, height: "100%", background: mins < 10 ? C.green : mins < 15 ? C.amber : C.red, transition: "width 0.5s" }} />
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <div style={{ fontWeight: 800, fontSize: isMobile ? 15 : 17, color: C.ink }}>{o.orderType === "parcel" ? "Parcel" : `Table ${o.table}`}</div>
                <span style={{ fontSize: 12, color: late ? C.red : C.gray, fontWeight: 800 }}>{mins}m</span>
              </div>
              {kotDisplayItems(o).map((it, i) => (
                <div key={i} style={{ opacity: it._old ? 0.45 : 1, textDecoration: it._cancel ? "line-through" : "none", fontSize: isMobile ? 13 : 15, fontWeight: 700, padding: "6px 0", borderBottom: `1px dashed ${C.line}`, color: C.ink }}>
                  <div>{it.qty}x {it.name}{it.portion ? <span style={{ color: C.gray, fontWeight: 500 }}> ({it.portion})</span> : ""}</div>
                  {(it.selectedAddons || []).map((addon, addonIndex) => <div key={`${addon?.name || "addon"}-${addonIndex}`} style={{ marginLeft: 14, color: C.gray, fontSize: 11, fontWeight: 600 }}>+ {addon?.name || "Add-on"}</div>)}
                  {formatItemKitchenNotes(it) && <div style={{ marginLeft: 14, color: C.red, fontSize: 11, fontWeight: 900 }}>Kitchen: {formatItemKitchenNotes(it)}</div>}
                </div>
              ))}
              {!readOnly && (
                <div style={{ display: "flex", gap: 6, marginTop: 12 }}>
                  <button onClick={() => advanceOrder(o)} style={{ flex: 1, padding: "10px", border: "none", borderRadius: 8, background: isNew ? C.red : C.amber, color: "#fff", fontWeight: 800, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>{isNew ? "Start Cooking" : "Mark Ready"}</button>
                  <button onClick={() => printKOT(o)} style={{ padding: "10px 14px", border: `1.5px solid ${C.line}`, borderRadius: 8, background: "transparent", color: C.ink, fontWeight: 700, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>Print</button>
                </div>
              )}
              {readOnly && (
                <div style={{ marginTop: 12, padding: "10px", textAlign: "center", background: C.cardAlt || C.light, borderRadius: 8, color: C.gray, fontSize: 12, fontWeight: 700, fontStyle: "italic" }}>
                  👁️ View only — kitchen work waiter handles
                </div>
              )}
            </div>
          );
        })}
        {kotOrders.length === 0 && <div style={{ gridColumn: "1 / -1", textAlign: "center", padding: 60, color: C.gray }}><div style={{ fontSize: 48, marginBottom: 8 }}>😌</div><div style={{ fontSize: 14, fontWeight: 700 }}>Kitchen khaali hai</div></div>}
      </div>
    </div>
  );
}

// ===========================================================================
// DASHBOARD VIEW (with animated numbers)
// ===========================================================================
function BillGstSettings({ C, isMobile, gstNumber, onSave, onDelete }) {
  const [draft, setDraft] = useState(gstNumber || "");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);

  useEffect(() => {
    setDraft(gstNumber || "");
  }, [gstNumber]);

  const save = async () => {
    if (!draft.trim() || saving) return;
    setSaving(true);
    setStatus(null);
    try {
      await onSave(draft);
      setStatus({ type: "success", text: "GSTIN saved and synced across devices." });
    } catch (error) {
      setStatus({ type: "error", text: `Could not save GSTIN: ${getErrorMessage(error)}` });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (saving || !gstNumber) return;
    setSaving(true);
    setStatus(null);
    try {
      await onDelete();
      setDraft("");
      setStatus({ type: "success", text: "GSTIN removed. It will no longer print on bills." });
    } catch (error) {
      setStatus({ type: "error", text: `Could not remove GSTIN: ${getErrorMessage(error)}` });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="bill-gst-settings-title" style={{ maxWidth: 720, margin: "0 0 16px", padding: isMobile ? 13 : 16, border: `1px solid ${C.line}`, borderRadius: 12, background: C.card, color: C.ink, boxShadow: "0 2px 8px rgba(15,23,42,.05)" }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 10 }}>
        <div>
          <h2 id="bill-gst-settings-title" style={{ margin: 0, fontSize: 15, fontWeight: 850, color: C.ink }}>Bill GST Settings</h2>
          <p style={{ margin: "3px 0 0", color: C.gray, fontSize: 11 }}>GSTIN appears below the restaurant address on printed bills.</p>
        </div>
        <span style={{ flex: "0 0 auto", padding: "4px 8px", borderRadius: 999, background: gstNumber ? C.greenLight : C.cardAlt, color: gstNumber ? C.green : C.gray, fontSize: 10, fontWeight: 800 }}>
          {gstNumber ? "ACTIVE" : "NOT SET"}
        </span>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <label htmlFor="bill-gstin-input" style={{ flex: "1 1 240px", minWidth: 0 }}>
          <span style={{ display: "block", marginBottom: 4, color: C.gray, fontSize: 10, fontWeight: 800, letterSpacing: ".04em", textTransform: "uppercase" }}>GST Number (GSTIN)</span>
          <input
            id="bill-gstin-input"
            type="text"
            value={draft}
            maxLength={15}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            placeholder="e.g. 10ABCDE1234F1Z5"
            aria-describedby="bill-gstin-status"
            onChange={event => { setDraft(event.target.value.toUpperCase().slice(0, 15)); setStatus(null); }}
            style={{ boxSizing: "border-box", width: "100%", minWidth: 0, height: 38, padding: "8px 10px", border: `1px solid ${C.line}`, borderRadius: 8, background: C.bg, color: C.ink, fontSize: 13, fontWeight: 750, letterSpacing: ".04em", textTransform: "uppercase" }}
          />
        </label>
        <div style={{ display: "flex", flex: "0 0 auto", alignSelf: "flex-end", gap: 7 }}>
          <button type="button" onClick={save} disabled={saving || !draft.trim() || draft.trim().toUpperCase() === gstNumber} style={{ minHeight: 38, padding: "7px 12px", border: "none", borderRadius: 8, background: C.gold, color: "#fff", fontSize: 11, fontWeight: 850, cursor: saving || !draft.trim() || draft.trim().toUpperCase() === gstNumber ? "not-allowed" : "pointer", opacity: saving || !draft.trim() || draft.trim().toUpperCase() === gstNumber ? .55 : 1 }}>
            {saving ? "Saving…" : gstNumber ? "Update" : "Save"}
          </button>
          <button type="button" onClick={remove} disabled={saving || !gstNumber} style={{ minHeight: 38, padding: "7px 11px", border: `1px solid ${C.red}`, borderRadius: 8, background: "transparent", color: C.red, fontSize: 11, fontWeight: 800, cursor: saving || !gstNumber ? "not-allowed" : "pointer", opacity: saving || !gstNumber ? .5 : 1 }}>
            Remove
          </button>
        </div>
      </div>
      <div style={{ marginTop: 9, color: C.gray, fontSize: 11 }}>
        Active GSTIN: <strong style={{ color: gstNumber ? C.ink : C.gray, letterSpacing: ".04em" }}>{gstNumber || "None — GSTIN will not print"}</strong>
      </div>
      <div id="bill-gstin-status" role={status?.type === "error" ? "alert" : "status"} aria-live="polite" style={{ minHeight: 16, marginTop: 4, color: status?.type === "error" ? C.red : C.green, fontSize: 11, fontWeight: 700 }}>
        {status?.text || ""}
      </div>
    </section>
  );
}

function DashboardView({ C, isMobile, orders, dueOrders, menu, lowItems = [], onStatusClick, onOrderClick, onInventoryClick }) {
  const todayStr = invDateKey();
  const [range, setRange] = useState("today");
  const [customDate, setCustomDate] = useState(todayStr);
  const haptic = useHaptic();

  const filtered = useMemo(() => {
    if (range === "today") { const s = new Date(); s.setHours(0,0,0,0); return orders.filter(o => o.createdAt >= s.getTime()); }
    if (range === "yesterday") { const s = new Date(); s.setDate(s.getDate()-1); s.setHours(0,0,0,0); const e = new Date(); e.setHours(0,0,0,0); return orders.filter(o => o.createdAt >= s.getTime() && o.createdAt < e.getTime()); }
    if (range === "7days") { const s = new Date(); s.setDate(s.getDate()-6); s.setHours(0,0,0,0); return orders.filter(o => o.createdAt >= s.getTime()); }
    if (range === "30days") { const s = new Date(); s.setDate(s.getDate()-29); s.setHours(0,0,0,0); return orders.filter(o => o.createdAt >= s.getTime()); }
    if (range === "month") { const s = new Date(); s.setDate(1); s.setHours(0,0,0,0); return orders.filter(o => o.createdAt >= s.getTime()); }
    if (range === "custom" && customDate) { const s = new Date(customDate + "T00:00:00").getTime(); const e = s + 86400000; return orders.filter(o => o.createdAt >= s && o.createdAt < e); }
    return orders;
  }, [orders, range, customDate]);

  const metrics = getOrderMetricsForUI(filtered);
  const todayRevenue = metrics.revenue;
  const todayTotal = filtered.filter(o => o.status !== "cancelled").length;
  const paidCount = metrics.paidCount;
  const unpaidCount = metrics.unpaidOrders.length;
  const avgOrder = paidCount ? Math.round(getOrderMetrics(filtered).revenue / paidCount) : 0;
  const statusCounts = { new: 0, preparing: 0, ready: 0, out_for_delivery: 0, served: 0 };
  filtered.forEach(o => { if (statusCounts[o.status] !== undefined) statusCounts[o.status]++; });
  const recentOrders = [...filtered].filter(o => o.status !== "cancelled").sort((a, b) => b.createdAt - a.createdAt).slice(0, 20);
  const hourCounts = Array.from({ length: 24 }, () => 0);
  filtered.forEach(o => { if (o.status !== "cancelled") hourCounts[new Date(o.createdAt).getHours()]++; });
  const rangeLabel = { today: "Today", yesterday: "Yesterday", "7days": "Last 7 Days", "30days": "Last 30 Days", month: "This Month", custom: `Date: ${customDate}` }[range] || "Today";

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: isMobile ? 18 : 22, fontWeight: 800, color: C.ink }}>Dashboard</h2>
          <div style={{ fontSize: 12, color: C.gray, marginTop: 2, fontWeight: 700 }}>{rangeLabel} - {todayTotal} orders</div>
        </div>
        <input type="date" value={customDate} onChange={e => { setCustomDate(e.target.value); setRange("custom"); }} style={{ padding: "8px 12px", border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 13, background: C.card, color: C.ink, fontWeight: 700, outline: "none" }} />
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 20, flexWrap: "wrap" }}>
        {[{ id: "today", label: "Today" }, { id: "yesterday", label: "Yesterday" }, { id: "7days", label: "7 Days" }, { id: "30days", label: "30 Days" }, { id: "month", label: "Month" }].map(r => (
          <button key={r.id} onClick={() => { haptic(); setRange(r.id); }} style={{ padding: isMobile ? "6px 10px" : "7px 14px", borderRadius: 20, border: `1px solid ${range === r.id ? C.gold : C.line}`, background: range === r.id ? C.gold : C.card, color: range === r.id ? "#fff" : C.gray, fontWeight: 700, fontSize: isMobile ? 11 : 12, cursor: "pointer", fontFamily: "inherit" }}>{r.label}</button>
        ))}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(auto-fit, minmax(180px, 1fr))", gap: isMobile ? 10 : 14, marginBottom: 24 }}>
        {[
          { label: "Revenue", val: todayRevenue, color: C.green, icon: "💰", click: null, fmt: true },
          { label: "Orders", val: todayTotal, color: C.red, icon: "📋", click: () => onStatusClick("all", getRangeBounds(range, customDate)), fmt: false },
          { label: "Paid", val: paidCount, color: C.green, icon: "✅", click: () => onStatusClick("paid", getRangeBounds(range, customDate)), fmt: false },
          { label: "Unpaid", val: unpaidCount, color: C.amber, icon: "⏳", click: () => onStatusClick("unpaid", getRangeBounds(range, customDate)), fmt: false },
          { label: "Avg", val: avgOrder, color: C.blue, icon: "📈", click: null, fmt: true },
        ].map((s, i) => (
          <div key={i} onClick={s.click || undefined} className="ep-stat-card" style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 14, padding: isMobile ? 12 : 20, boxShadow: "0 2px 8px rgba(0,0,0,0.04)", cursor: s.click ? "pointer" : "default", transition: "all 0.2s" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 8 }}>
              <div style={{ fontSize: 10, fontWeight: 800, color: C.gray, textTransform: "uppercase", letterSpacing: 0.5 }}>{s.label}</div>
              <span style={{ fontSize: isMobile ? 18 : 26 }}>{s.icon}</span>
            </div>
            <div style={{ fontSize: isMobile ? 15 : 26, fontWeight: 900, color: s.color, fontFamily: "monospace", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}><AnimatedNumber value={s.val} format={s.fmt} /></div>
            {s.click && <div style={{ fontSize: 9, color: C.gray, marginTop: 6, fontWeight: 700 }}>Tap</div>}
          </div>
        ))}
      </div>
      <div className="ep-card" style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 14, padding: isMobile ? 14 : 20, marginBottom: 24 }}>
        <div style={{ fontSize: isMobile ? 13 : 15, fontWeight: 800, color: C.ink, marginBottom: 16 }}>Order Status</div>
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(4, 1fr)", gap: isMobile ? 8 : 12 }}>
          {STATUS_FLOW.map(s => {
            const st = STATUS[s];
            const color = C[st.color] || C.gray;
            const count = statusCounts[s];
            return (
              <button key={s} onClick={() => onStatusClick(s, getRangeBounds(range, customDate))} disabled={count === 0} style={{ background: C[st.color + "Light"] || C.light, border: `2px solid ${count > 0 ? color : "transparent"}`, borderRadius: 12, padding: isMobile ? 10 : 16, textAlign: "center", cursor: count > 0 ? "pointer" : "default", opacity: count > 0 ? 1 : 0.6, fontFamily: "inherit" }}>
                <div style={{ fontSize: isMobile ? 20 : 28, marginBottom: 6 }}>{st.emoji}</div>
                <div style={{ fontSize: isMobile ? 18 : 24, fontWeight: 900, color }}><AnimatedNumber value={count} format={false} /></div>
                <div style={{ fontSize: isMobile ? 9 : 11, color: C.gray, fontWeight: 700, textTransform: "uppercase", marginTop: 4 }}>{st.label}</div>
              </button>
            );
          })}
        </div>
      </div>
      {lowItems.length > 0 && (
        <div style={{ background: C.redLight, border: `1px solid ${C.red}`, borderRadius: 14, padding: isMobile ? 14 : 20, marginBottom: 24 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10 }}>
            <div style={{ fontSize: isMobile ? 13 : 15, fontWeight: 800, color: C.ink }}>Low Stock Alert</div>
            <button onClick={onInventoryClick} style={{ border: "none", borderRadius: 8, background: C.red, color: "#fff", padding: "7px 10px", fontSize: 11, fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}>{lowItems.length} items</button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }}>
            {lowItems.slice(0, 6).map((it) => (
              <div key={it.id} style={{ background: C.card, borderRadius: 9, padding: "9px 10px", display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12, fontWeight: 700, color: C.ink }}>
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.name}</span>
                <span style={{ color: C.red, fontFamily: "monospace", flexShrink: 0 }}>{it.stock} / {it.min} {it.unit || ""}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="ep-card" style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 14, padding: isMobile ? 14 : 20, marginBottom: 24 }}>
        <div style={{ fontSize: isMobile ? 13 : 15, fontWeight: 800, color: C.ink, marginBottom: 16 }}>Orders by Hour - {rangeLabel}</div>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 120 }}>
          {Array.from({ length: 24 }, (_, h) => {
            const count = hourCounts[h];
            const maxCount = Math.max(1, ...hourCounts);
            const height = (count / maxCount) * 100;
            return (
              <div key={h} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                <div style={{ width: "100%", height: 100, display: "flex", alignItems: "flex-end" }}>
                  <div title={`${h}:00 - ${count}`} style={{ width: "100%", height: `${height}%`, minHeight: count > 0 ? 4 : 0, background: `linear-gradient(180deg, ${C.gold} 0%, ${C.goldDark} 100%)`, borderRadius: 3, transition: "all 0.4s" }} />
                </div>
                {h % 4 === 0 && <div style={{ fontSize: 9, color: C.gray, fontWeight: 700 }}>{h}</div>}
              </div>
            );
          })}
        </div>
      </div>
      <ReportsExtra C={C} isMobile={isMobile} orders={filtered} rangeLabel={rangeLabel} rangeBounds={getRangeBounds(range, customDate)} />
      <DueLedger C={C} isMobile={isMobile} orders={dueOrders || orders} />
      <div className="ep-card" style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 14, padding: isMobile ? 14 : 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <div style={{ fontSize: isMobile ? 13 : 15, fontWeight: 800, color: C.ink }}>Orders - {rangeLabel}</div>
          <div style={{ fontSize: 11, color: C.gray, fontWeight: 700 }}>{filtered.length} total</div>
        </div>
        {recentOrders.length === 0 && <div style={{ textAlign: "center", padding: 40, color: C.gray }}><div style={{ fontSize: 36, marginBottom: 8 }}>😌</div><div style={{ fontSize: 13, fontWeight: 700 }}>Koi order nahi</div></div>}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {recentOrders.map(o => {
            const st = STATUS[o.status] || STATUS.new;
            const color = C[st.color] || C.gray;
            const bg = C[st.color + "Light"] || C.light;
            return (
              <button key={o.id} onClick={() => onOrderClick(o)} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: isMobile ? "10px 12px" : "12px 16px", background: C.cardAlt, border: `1px solid ${C.line}`, borderRadius: 10, cursor: "pointer", fontFamily: "inherit", textAlign: "left", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: isMobile ? 20 : 24 }}>{o.orderType === "parcel" ? "🛍️" : "🍽️"}</div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 3, flexWrap: "wrap" }}>
                      <span style={{ fontWeight: 800, fontSize: isMobile ? 13 : 14, color: C.ink }}>{o.orderType === "parcel" ? "Parcel" : `Table ${o.table}`}</span>
                      <span style={{ background: bg, color, padding: "2px 8px", borderRadius: 10, fontSize: 10, fontWeight: 800 }}>{st.label}</span>
                      {o.paid && <span style={{ background: C.greenLight, color: C.green, padding: "2px 8px", borderRadius: 10, fontSize: 10, fontWeight: 800 }}>PAID</span>}
                    </div>
                    <div style={{ fontSize: 11, color: C.gray, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>#{o.id.slice(1,5).toUpperCase()} - {metrics.durationMinutes(o)}m ago - {(o.items || []).length} items</div>
                  </div>
                </div>
                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <div style={{ fontSize: isMobile ? 14 : 16, fontWeight: 900, color: C.goldText, fontFamily: "monospace" }}>{inr(o.finalTotal || 0)}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ===========================================================================
// PRINT FUNCTIONS
// ===========================================================================
function printKOT(order) {
  // CSP-SAFE-PRINTKOT
  try {
    const itemsHtml = (order.items || []).map(it => {
      const addonsHtml = (it.selectedAddons || []).map(addon => `<div style="margin-left:14px;font-size:11px;font-weight:600">+ ${esc(addon?.name || "Add-on")}</div>`).join("");
      const kitchenNote = formatItemKitchenNotes(it);
      return `<tr><td style="text-align:left;font-size:14px">${it.qty} x ${esc(it.name)}${it.portion ? ` (${esc(it.portion)})` : ""}${addonsHtml}${kitchenNote ? `<div style="margin-left:14px;font-size:12px;font-weight:900;margin-top:2px">KITCHEN: ${esc(kitchenNote)}</div>` : ""}</td></tr>`;
    }).join("");
    const now = new Date().toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
    const iframe = document.createElement("iframe");
    iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    document.body.appendChild(iframe);
    const w = iframe.contentWindow;
    const cleanup = () => { setTimeout(() => { try { if (iframe.parentNode) document.body.removeChild(iframe); } catch (e) {} }, 1000); };
    try { w.addEventListener("afterprint", cleanup); } catch (e) {}
    setTimeout(cleanup, 90000);
    w.document.open();
    const kotTitle = order.isAddonKot ? "ADD-ON KOT" : "KOT";
    w.document.write(`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'"><title>${kotTitle}</title><style>@page{margin:0}*{color:#000!important}body{font-family:Arial,sans-serif;width:280px;margin:0 auto;padding:10px}h2,h3{text-align:center;margin:4px 0;font-weight:900}h2{font-size:26px}h3{font-size:18px}.c{text-align:center;font-size:12px;font-weight:700}.big{font-size:16px;font-weight:800}</style></head><body><h2>${kotTitle}</h2><h3>${order.orderType === "parcel" ? "PARCEL" : "TABLE " + esc(order.table)}</h3><div class="c">${now}</div><div class="c">#${esc(String(order.id || "").slice(1,9).toUpperCase())}</div>${custLabel(order) ? `<div class="c" style="font-size:14px;font-weight:900">${esc(custLabel(order))}</div>` : ""}${order.waiter ? `<div class="c">Waiter: ${esc(order.waiter)}</div>` : ""}<div style="border-top:2px solid #000;margin:10px 0"></div><table style="width:100%"><tbody>${itemsHtml}</tbody></table><div style="border-top:2px solid #000;margin:10px 0"></div><div class="c big">Total Items: ${(order.items || []).reduce((s, it) => s + it.qty, 0)}</div><div class="c" style="margin-top:14px;font-size:11px">- Kitchen Copy -</div></body></html>`);
    w.document.close();
    setTimeout(() => { try { w.focus(); w.print(); } catch (e) { alert("Print error: " + e.message); } }, 300);
  } catch (e) { alert("Print error: " + e.message); }
}

function printHtml(title, bodyHtml, opts = {}) {
  try {
    const css = opts.css || "@page{margin:0}*{color:#000!important}body{font-family:Arial,sans-serif;width:290px;margin:0 auto;padding:10px;font-weight:700}h2{text-align:center;font-size:22px;margin:4px 0}.c{text-align:center;font-size:11px}.line{border-top:2px dashed #000;margin:8px 0}table{width:100%;border-collapse:collapse;font-size:13px}td{padding:3px 2px}";
    const iframe = document.createElement("iframe");
    iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    document.body.appendChild(iframe);
    const w = iframe.contentWindow;
    const cleanup = () => { setTimeout(() => { try { if (iframe.parentNode) document.body.removeChild(iframe); } catch (e) {} }, 5000); };
    try { w.addEventListener("afterprint", cleanup); } catch (e) {}
    setTimeout(cleanup, 90000);
    w.document.open();
    w.document.write(`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'"><title>${title}</title><style>${css}</style></head><body>${bodyHtml}</body></html>`);
    w.document.close();
    setTimeout(() => { try { w.focus(); w.print(); } catch (e) {} }, opts.delay || 400);
  } catch (e) { alert("Print error: " + e.message); }
}

const upiUri = (total, billNo) => `upi://pay?pa=${RESTAURANT.upi}&pn=${encodeURIComponent(RESTAURANT.name)}&am=${total}&cu=INR&tn=${encodeURIComponent("Bill " + billNo)}`;

const openUpiApp = (total, billNo) => {
  const url = upiUri(total, billNo);
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
  if (!isMobile) {
    const qr = "https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=" + encodeURIComponent(url);
    const w = window.open("", "_blank");
    if (w) { w.document.write('<h2>Scan & Pay Rs ' + total + '</h2><img src="' + qr + '"/>'); w.document.close(); }
    else alert("UPI ID: " + RESTAURANT.upi);
    return;
  }
  window.location.href = url;
};

function printBill(order, options = {}) {
  return printReceipt(order, {
    ...options,
    billConfig: {
      ...(options.billConfig || {}),
      gstin: activeBillGstin,
    },
  });
}

function whatsappBill(order) {
  if (!order || !Array.isArray(order.items) || order.items.length === 0) { alert("Bill me item nahi hai"); return; }
  let phone = String(order.customer?.phone || order.duePhone || "").replace(/\D/g, "");
  if (phone.length < 10) phone = (window.prompt("Customer WhatsApp number (10 digit)?", "") || "").replace(/\D/g, "");
  if (phone.length < 10) return;
  const digits10 = phone.length === 12 && phone.startsWith("91")
    ? phone.slice(2)
    : phone.length === 11 && phone.startsWith("0")
      ? phone.slice(1)
      : phone.slice(-10);
  if (/^[6-9]\d{9}$/.test(digits10)) {
    const rawName = String(order.customer?.name || order.dueName || "").trim();
    const cleanName = rawName && !/^walk[-\s]*in$/i.test(rawName) ? rawName.slice(0, 80) : "";
    const subForDb = order.subtotal || (order.items || []).reduce((s, it) => s + it.price * it.qty, 0);
    const totalForDb = Number(order.finalTotal ?? subForDb) || 0;
    const now = Date.now();
    const safeBillNo = String(order.id || "").slice(1, 9).toUpperCase() || "ORDER";
    const customerRef = doc(db, "customers", digits10);
    getDoc(customerRef)
      .then((snap) => setDoc(customerRef, {
        phone: digits10,
        ...(cleanName ? { name: cleanName } : {}),
        ...(!snap.exists() ? { createdAt: now } : {}),
        source: "whatsapp_bill",
        lastBillNo: safeBillNo,
        lastOrderAmount: totalForDb,
        lastOrderAt: now,
        updatedAt: now,
      }, { merge: true }))
      .catch((err) => console.warn("Could not save WhatsApp bill customer:", err));
    if (order.id) {
      updateDoc(doc(db, "orders", order.id), {
        "customer.phone": digits10,
        ...(cleanName ? { "customer.name": cleanName } : {}),
        updatedAt: now,
      }).catch((err) => console.warn("Could not attach WhatsApp phone to order:", err));
    }
  }
  const waPhone = digits10.length === 10 ? "91" + digits10 : phone;
  const lines = (order.items || []).flatMap(it => [
    `${it.qty} x ${it.name}${it.portion ? ` (${it.portion})` : ""} - Rs ${it.price * it.qty}`,
    ...(it.selectedAddons || []).map(addon => `   + ${addon?.name || "Add-on"}`),
  ]).join("\n");
  const sub = order.subtotal || (order.items || []).reduce((s, it) => s + it.price * it.qty, 0);
  const total = order.finalTotal || sub;
  const msg = `*${RESTAURANT.name}*\nBill #${order.id.slice(1,9).toUpperCase()}\n\n${lines}\n\n*Total: Rs ${total}*\n\nThank you! Visit again`;
  window.open(`https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}`, "_blank");
}

function printSplitBills(order, selected) {
  const items = order.items || [];
  const a = items.filter((_, i) => selected[i]);
  const b = items.filter((_, i) => !selected[i]);
  const fullSub = items.reduce((s, it) => s + it.price * it.qty, 0) || 1;
  const aSub = a.reduce((s, it) => s + it.price * it.qty, 0);
  const share = (value, isFirst) => {
    const total = Math.round((Number(value) || 0) * 100) / 100;
    const first = Math.round(total * (aSub / fullSub) * 100) / 100;
    return isFirst ? first : Math.round((total - first) * 100) / 100;
  };
  const make = (list, isFirst) => {
    const sub = list.reduce((s, it) => s + it.price * it.qty, 0);
    const discount = share(order.billDiscount, isFirst);
    const cashDiscount = share(order.cashDiscount, isFirst);
    const deliveryFee = share(order.deliveryFee, isFirst);
    const advanceReceived = share(order.advanceReceived ?? order.amountPaid, isFirst);
    const totals = calcBillTotals({
      items: list,
      discount,
      gstPct: order.gstRate || 0,
      postTaxDiscount: cashDiscount,
      deliveryFee,
      advanceReceived,
    });
    return {
      ...order,
      items: list,
      subtotal: totals.subTotal,
      deliveryFee,
      gstAmount: totals.cgst + totals.sgst,
      billDiscount: discount,
      cashDiscount,
      finalTotal: totals.total,
      advanceReceived: totals.advance,
    };
  };
  if (a.length) printBill(make(a, true));
  if (b.length) setTimeout(() => printBill(make(b, false)), 3500);
}

// ===========================================================================
// MODALS (using ModalShell - bottom sheet on mobile + blur)
// ===========================================================================
function FeedbackModal({ C, isMobile, order, onClose }) {
  const toast = useToast();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!rating) { toast("Pehle rating do", "warning"); return; }
    if (isBrowserOffline()) { toast("Feedback submission needs an internet connection.", "warning"); return; }
    setSaving(true);
    try {
      await addDoc(collection(db, "feedback"), { orderId: order.id, table: order.table, rating, comment, waiter: order.waiter || "Staff", createdAt: Date.now() });
      toast("Feedback saved!", "success");
      onClose();
    } catch (e) { toast(e.message, "error"); } finally { setSaving(false); }
  };
  return (
    <ModalShell C={C} open onClose={onClose} isMobile={isMobile} title="Customer Feedback" icon="⭐" maxWidth={380}>
      <div style={{ textAlign: "center" }}>
        <div style={{ fontSize: 12, color: C.gray, marginBottom: 20 }}>Table {order.table} - #{order.id.slice(1,5).toUpperCase()}</div>
        <div style={{ display: "flex", justifyContent: "center", gap: 8, marginBottom: 16 }}>
          {[1,2,3,4,5].map(n => (
            <button key={n} onClick={() => setRating(n)} style={{ background: "transparent", border: "none", fontSize: 36, cursor: "pointer", filter: rating >= n ? "none" : "grayscale(1) opacity(0.4)", transform: rating >= n ? "scale(1.1)" : "scale(1)", transition: "all 0.15s" }}>⭐</button>
          ))}
        </div>
        <textarea value={comment} onChange={e => setComment(e.target.value)} placeholder="Comment (optional)..." rows={2} style={{ width: "100%", padding: 10, border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 13, boxSizing: "border-box", marginBottom: 16, background: C.card, color: C.ink, resize: "none", outline: "none" }} />
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 12, borderRadius: 8, border: `1px solid ${C.line}`, background: "transparent", color: C.ink, fontWeight: 700, cursor: "pointer" }}>Skip</button>
          <button onClick={submit} disabled={saving || !rating} style={{ flex: 1, padding: 12, borderRadius: 8, border: "none", background: C.red, color: "#fff", fontWeight: 800, cursor: saving || !rating ? "not-allowed" : "pointer" }}>{saving ? <Spinner /> : "Submit"}</button>
        </div>
      </div>
    </ModalShell>
  );
}

function TableMergeModal({ C, isMobile, primaryOrder, allOrders, onClose }) {
  const toast = useToast();
  const [selectedId, setSelectedId] = useState("");
  const [busy, setBusy] = useState(false);
  const otherOrders = allOrders.filter(o => o.id !== primaryOrder.id && isOpenDineIn(o));
  const merge = async () => {
    if (!selectedId || busy) return;
    if (isBrowserOffline()) { toast("Merging tables needs an internet connection.", "warning"); return; }
    setBusy(true);
    try {
      const other = allOrders.find(o => o.id === selectedId);
      if (!other) { setBusy(false); return; }
      /*P6*/ await runTransaction(db, async (tx) => {
        const pRef = doc(db, "orders", primaryOrder.id), oRef = doc(db, "orders", other.id);
        const [pS, oS] = await Promise.all([tx.get(pRef), tx.get(oRef)]);
        if (!pS.exists() || !oS.exists()) throw new Error("Order ab maujood nahi hai");
        const p = pS.data(), q = oS.data();
        if (p.paid || q.paid || p.status === "cancelled" || q.status === "cancelled") throw new Error("Paid/cancelled order merge nahi ho sakta");
        if ((p.partyId && Number(p.dueAmount) > 0) || (q.partyId && Number(q.dueAmount) > 0)) {
          throw new Error("Party due wale bills ko merge se pehle settle karo.");
        }
        tx.update(pRef, {
          items: [...(p.items || []), ...(q.items || [])],
          kots: [...(p.kots || []), ...(q.kots || [])],
          subtotal: (Number(p.subtotal) || 0) + (Number(q.subtotal) || 0),
          billDiscount: (Number(p.billDiscount) || 0) + (Number(q.billDiscount) || 0),
          gstAmount: (Number(p.gstAmount) || 0) + (Number(q.gstAmount) || 0),
          finalTotal: (Number(p.finalTotal) || 0) + (Number(q.finalTotal) || 0),
          mergedFrom: [...(p.mergedFrom || []), q.table],
        });
        tx.update(oRef, { status: "cancelled", cancelledAt: Date.now(), cancelledBy: "merge", cancelledReason: "Merged into " + primaryOrder.table, mergedInto: primaryOrder.id });
      });
      logAudit("tables_merged", { orderId: primaryOrder.id, table: primaryOrder.table, merged: other.table, total: primaryOrder.finalTotal || 0 }); toast("Merged successfully", "success");
      onClose();
    } catch (e) { toast(e.message, "error"); setBusy(false); }
  };
  return (
    <ModalShell C={C} open onClose={onClose} isMobile={isMobile} title="Merge Table" icon="🔗">
      <div style={{ fontSize: 12, color: C.gray, marginBottom: 16 }}>Is order (Table {primaryOrder.table}) me dusra table merge karo</div>
      {otherOrders.length === 0 && <div style={{ padding: 20, textAlign: "center", color: C.gray }}>Koi aur running order nahi</div>}
      {otherOrders.map(o => (
        <button key={o.id} onClick={() => setSelectedId(o.id)} style={{ display: "flex", justifyContent: "space-between", width: "100%", padding: 12, marginBottom: 8, border: `2px solid ${selectedId === o.id ? C.gold : C.line}`, borderRadius: 8, background: selectedId === o.id ? C.redLight : "transparent", cursor: "pointer", fontFamily: "inherit" }}>
          <span style={{ fontWeight: 700, color: C.ink }}>Table {o.table}</span>
          <span style={{ color: C.gray }}>{inr(o.finalTotal || 0)}</span>
        </button>
      ))}
      <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
        <button onClick={onClose} style={{ flex: 1, padding: 12, borderRadius: 8, border: `1px solid ${C.line}`, background: "transparent", color: C.ink, fontWeight: 700, cursor: "pointer" }}>Cancel</button>
        <button onClick={merge} disabled={!selectedId || busy} style={{ flex: 1, padding: 12, borderRadius: 8, border: "none", background: C.red, color: "#fff", fontWeight: 800, cursor: !selectedId || busy ? "not-allowed" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>{busy ? <Spinner /> : "Merge"}</button>
      </div>
    </ModalShell>
  );
}

function TableMoveModal({ C, isMobile, order, allOrders, tableOptions, onClose }) {
  const toast = useToast();
  const [to, setTo] = useState(null);
  const [busy, setBusy] = useState(false);
  const occupied = new Set(allOrders.filter(isOpenDineIn).map(o => Number(o.table)));
  const free = tableOptions.filter(table => !occupied.has(Number(table.id)));
  const move = async () => {
    if (!to || busy) return;
    if (isBrowserOffline()) { toast("Moving a table order needs an internet connection.", "warning"); return; }
    setBusy(true);
    try {
      if (allOrders.some((o) => o.id !== order.id && isOpenDineIn(o) && Number(o.table) === Number(to))) throw new Error("Table " + to + " ab khali nahi hai");
      await runTransaction(db, async (tx) => {
        const ref = doc(db, "orders", order.id);
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new Error("Order ab maujood nahi hai");
        const d = snap.data();
        if (d.paid || d.status === "cancelled") throw new Error("Paid/cancelled order move nahi ho sakta");
        tx.update(ref, { table: to, movedFrom: order.table, movedAt: Date.now() });
      });
      logAudit("table_moved", { orderId: order.id, from: order.table, to });
      toast(`Table ${order.table} → ${to}`, "success");
      onClose();
    } catch (e) { toast(e.message, "error"); setBusy(false); }
  };
  return (
    <ModalShell C={C} open onClose={onClose} isMobile={isMobile} title="Move Table" icon="🔀" maxWidth={380}>
      <div style={{ fontSize: 12, color: C.gray, marginBottom: 14 }}>Table {order.table} ka order kis khali table par bhejna hai?</div>
      {free.length === 0 && <div style={{ padding: 20, textAlign: "center", color: C.gray }}>Koi table khali nahi</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
        {free.filter(table => Number(table.id) !== Number(order.table)).map(table => (
          <button key={table.id} onClick={() => setTo(Number(table.id))} style={{ padding: "14px 6px", borderRadius: 10, border: `2px solid ${to === Number(table.id) ? C.gold : C.line}`, background: to === Number(table.id) ? C.redLight : "transparent", color: to === Number(table.id) ? C.gold : C.ink, fontWeight: 900, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>{table.name || `Table ${table.id}`}</button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
        <button onClick={onClose} style={{ flex: 1, padding: 12, borderRadius: 8, border: `1px solid ${C.line}`, background: "transparent", color: C.ink, fontWeight: 700, cursor: "pointer" }}>Cancel</button>
        <button onClick={move} disabled={!to || busy} style={{ flex: 1, padding: 12, borderRadius: 8, border: "none", background: C.red, color: "#fff", fontWeight: 800, cursor: !to || busy ? "not-allowed" : "pointer" }}>{busy ? <Spinner /> : "Move"}</button>
      </div>
    </ModalShell>
  );
}

function SplitBillModal({ C, isMobile, order, onClose }) {
  const toast = useToast();
  const items = order.items || [];
  const [split1, setSplit1] = useState({});
  const toggleItem = (idx) => setSplit1(prev => ({ ...prev, [idx]: !prev[idx] }));
  const rawSub1 = items.reduce((s, it, i) => s + (split1[i] ? it.price * it.qty : 0), 0);
  const rawFull = items.reduce((s, it) => s + it.price * it.qty, 0) || 1;
  const grand = Number(order.finalTotal) || rawFull;
  const total1 = Math.round(grand * rawSub1 / rawFull);
  const total2 = grand - total1;
  return (
    <ModalShell C={C} open onClose={onClose} isMobile={isMobile} title="Split Bill" icon="✂️" maxWidth={450}>
      <div style={{ fontSize: 12, color: C.gray, marginBottom: 16 }}>Jo items pehle bande ko dena hai unpe tick karo</div>
      {items.map((it, i) => (
        <button key={i} onClick={() => toggleItem(i)} style={{ display: "flex", justifyContent: "space-between", width: "100%", padding: 10, marginBottom: 6, border: `2px solid ${split1[i] ? C.blue : C.line}`, borderRadius: 8, background: split1[i] ? C.blueLight : "transparent", cursor: "pointer", fontFamily: "inherit", gap: 8 }}>
          <span style={{ fontWeight: 700, color: C.ink, textAlign: "left" }}>{split1[i] ? "[x]" : "[ ]"} {it.qty}x {it.name}</span>
          <span style={{ color: C.red, fontWeight: 800, flexShrink: 0 }}>{inr(it.price * it.qty)}</span>
        </button>
      ))}
      <div style={{ background: C.cardAlt, padding: 12, borderRadius: 8, marginTop: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", padding: 4, fontSize: 13 }}><span style={{ color: C.gray }}>Person 1</span><b style={{ color: C.blue }}>{inr(total1)}</b></div>
        <div style={{ display: "flex", justifyContent: "space-between", padding: 4, fontSize: 13 }}><span style={{ color: C.gray }}>Person 2</span><b style={{ color: C.red }}>{inr(total2)}</b></div>
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
        <button onClick={onClose} style={{ flex: 1, padding: 12, borderRadius: 8, border: `1px solid ${C.line}`, background: "transparent", color: C.ink, fontWeight: 700, cursor: "pointer" }}>Close</button>
        <button onClick={() => {
          const sel = Object.values(split1).filter(Boolean).length;
          if (sel === 0) { toast("Kam se kam 1 item tick karo", "warning"); return; }
          if (sel === items.length) { toast("Dono taraf item chahiye (kuch untick karo)", "warning"); return; }
          printSplitBills(order, split1); onClose();
        }} style={{ flex: 1, padding: 12, borderRadius: 8, border: "none", background: C.blue, color: "#fff", fontWeight: 800, cursor: "pointer" }}>Print Both</button>
      </div>
    </ModalShell>
  );
}

// ===========================================================================
// BILLING VIEW (with debounce + autosave + sticky bar + confetti)
// ===========================================================================
/*P7*/ function addedTotals(live, added) {
  const d = Math.round(added * (Number(live.billDiscountPct) || 0) / 100);
  const g = Math.round((added - d) * (Number(live.gstRate) || 0) / 100);
  return { finalTotal: (Number(live.finalTotal) || 0) + added - d + g, billDiscount: (Number(live.billDiscount) || 0) + d, gstAmount: (Number(live.gstAmount) || 0) + g };
}
function listen(makeQuery, onData, label) {
  let unsub = () => {}, dead = false, timer = null, delay = 1000;
  const start = () => {
    unsub = onSnapshot(makeQuery(),
      (snap) => { delay = 1000; onData(snap); },
      (err) => {
        console.error("🚨 " + label, err.code, err.message);
        if (dead) return;
        timer = setTimeout(start, delay);
        delay = Math.min(delay * 2, 15000);
      });
  };
  start();
  return () => { dead = true; clearTimeout(timer); unsub(); };
}

// [PATCH half-qty] qty input: local text, valid number (>0) par hi cart me commit
function QtyInput({ value, onCommit, style }) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(String(value)); }, [value]);
  return (
    <input
      type="text"
      inputMode="decimal"
      value={text}
      style={style}
      onFocus={(e) => { focused.current = true; e.target.select(); }}
      onChange={(e) => {
        const t = e.target.value.replace(",", ".");
        if (!/^\d*\.?\d{0,2}$/.test(t)) return;
        setText(t);
        const n = parseFloat(t);
        if (!isNaN(n) && n > 0) onCommit(n);
      }}
      onBlur={() => {
        focused.current = false;
        const n = parseFloat(text);
        if (isNaN(n) || n <= 0) setText(String(value));
        else { onCommit(n); setText(String(n)); }
      }}
    />
  );
}

function getMenuDietType(item) {
  const declaredTypes = [item.type, item.diet, item.dietType, item.foodType, item.vegType]
    .map(value => String(value || "").trim().toLowerCase())
    .filter(Boolean);
  const declared = declaredTypes.join(" ");
  const nameAndCategory = `${item.name || ""} ${item.category || ""}`;
  if (declaredTypes.some(value => value === "egg" || value === "eggs")
    || /\b(egg|eggs|anda|omelette|omlette|bhurji)\b/i.test(nameAndCategory)) return "egg";
  if (item.isVeg === true || item.veg === true) return "veg";
  if (item.isVeg === false || item.veg === false || /non[\s-]?veg/.test(declared)) return "non-veg";
  if (/\begg\b|\banda\b/.test(declared)) return "egg";
  if (/\bveg(etarian)?\b/.test(declared)) return "veg";
  const name = nameAndCategory.toLowerCase();
  if (/\b(chicken|mutton|lamb|fish|prawn|shrimp|seafood|meat|keema|beef|pork)\b/.test(name)) return "non-veg";
  if (/\begg\b|\banda\b/.test(name)) return "egg";
  return "veg";
}

function getMenuCategoryIcon(category) {
  const name = String(category || "").toLowerCase();
  if (name === "all") return "🍽️";
  if (/chef'?s?\s*special/.test(name)) return "⭐";
  if (/momo/.test(name)) return "🥟";
  if (/tandoor/.test(name)) return "🔥";
  if (/roll/.test(name)) return "🌯";
  if (/soup/.test(name)) return "🥣";
  if (/pasta|noodle/.test(name)) return "🍜";
  if (/burger|sandwich/.test(name)) return "🍔";
  if (/pizza/.test(name)) return "🍕";
  if (/chinese starter/.test(name)) return "🥢";
  if (/paneer/.test(name)) return "🧀";
  if (/chicken starter/.test(name)) return "🍗";
  if (/chicken main|indian main/.test(name)) return "🍛";
  if (/sabji|dal/.test(name)) return "🥘";
  if (/raita|salad/.test(name)) return "🥗";
  if (/drink|beverage|juice|shake|tea|coffee|dessert|sweet|ice.?cream/.test(name)) return "🥤";
  if (/starter|snack|appet/.test(name)) return "🍟";
  if (/rice|biryani/.test(name)) return "🍚";
  if (/bread|roti|naan/.test(name)) return "🫓";
  return "🍲";
}

function applyParcelRate(price, orderType, enabled, percent) {
  const basePrice = Number(price || 0);
  const orderMode = String(orderType || "").trim().toLowerCase();
  const markupPercent = Number(percent);
  if (!["parcel", "takeaway", "take away"].includes(orderMode) || !enabled || !(markupPercent > 0)) return basePrice;
  return Math.round(basePrice * (1 + markupPercent / 100));
}

function applyCabinRate(price, cabinPricing = {}) {
  const basePrice = Number(price || 0);
  const value = Number(cabinPricing.value) || 0;
  if (!(value > 0)) return basePrice;
  const adjustment = cabinPricing.adjustmentType === "flat" ? value : basePrice * value / 100;
  const adjusted = cabinPricing.adjustmentDirection === "decrease" ? basePrice - adjustment : basePrice + adjustment;
  return Math.max(0, Math.round(adjusted / 5) * 5);
}

function cabinRateLabel(cabinPricing = {}) {
  const direction = cabinPricing.adjustmentDirection === "decrease" ? "−" : "+";
  return cabinPricing.adjustmentType === "flat"
    ? `Cabin Rate (${direction}₹${Number(cabinPricing.value) || 0})`
    : `Cabin Rate (${direction}${Number(cabinPricing.value) || 0}%)`;
}

function upsellComplementGroup(item) {
  const text = `${item?.category || ""} ${item?.name || ""}`.toLowerCase();
  if (/drink|beverage|coffee|tea|juice|shake|lassi|soda|पेय|चाय/.test(text)) return "drinks";
  if (/bread|roti|naan|kulcha|paratha|chapati|भटूरा|रोटी/.test(text)) return "breads";
  if (/side|raita|salad|papad|pickle|starter|fries|soup|accompaniment|रायता|सलाद/.test(text)) return "sides";
  return "";
}

function upsellDefaultPortion(item) {
  const variants = item?.variants && typeof item.variants === "object" ? Object.keys(item.variants) : [];
  return item?.portion || variants[0] || "";
}

function upsellBasePrice(item) {
  const portion = upsellDefaultPortion(item);
  const variantPrice = Number(item?.variants?.[portion]);
  return portion && Number.isFinite(variantPrice)
    ? variantPrice
    : Number(item?.basePrice ?? item?.price) || 0;
}

const SETTLE_MAX_RS = 50;
const SETTLE_MAX_PCT = 5;
const BILLING_KITCHEN_NOTE_PRESETS = ["Less Spicy", "Extra Spicy", "No Onion/Garlic", "Less Oil", "Pack Separate"];
const BILLING_CUSTOM_KEY_PREFIX = "__eatpark_line__:";

function makeBillingLineKey(itemId, portion = "", selectedAddons = [], kitchenNote = "") {
  const addons = (Array.isArray(selectedAddons) ? selectedAddons : [])
    .map(addon => ({ name: String(addon?.name || ""), price: Number(addon?.price) || 0 }))
    .filter(addon => addon.name)
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!portion && addons.length === 0 && !kitchenNote) return String(itemId || "");
  return BILLING_CUSTOM_KEY_PREFIX + encodeURIComponent(JSON.stringify({
    itemId: String(itemId || ""),
    portion: String(portion || ""),
    selectedAddons: addons,
    kitchenNote: String(kitchenNote || ""),
  }));
}

function readBillingLineKey(key) {
  const value = String(key || "");
  if (!value.startsWith(BILLING_CUSTOM_KEY_PREFIX)) return { itemId: value, portion: "", selectedAddons: [], kitchenNote: "" };
  try {
    const parsed = JSON.parse(decodeURIComponent(value.slice(BILLING_CUSTOM_KEY_PREFIX.length)));
    return {
      itemId: String(parsed.itemId || ""),
      portion: String(parsed.portion || ""),
      selectedAddons: Array.isArray(parsed.selectedAddons) ? parsed.selectedAddons.filter(addon => addon && typeof addon === "object") : [],
      kitchenNote: String(parsed.kitchenNote || ""),
    };
  } catch (error) {
    console.error("Could not decode billing cart item:", error);
    return { itemId: value, portion: "", selectedAddons: [], kitchenNote: "" };
  }
}

function getOrderLineKey(item) {
  return makeBillingLineKey(item?.itemId || item?.id, item?.portion || "", item?.selectedAddons || [], item?.kitchenNote || "");
}

function BillingView({ C, isMobile, table, menu, orders, setOrders, cart, setCart, waiterName, existingOrder, addMoreMode, onBack, onQuickKharcha, isOwner, canManagePartyDue = false, partiesAvailable = false, onPaidSuccess, onOfferWhatsAppBill, onSwitchAdd, onSplit, onShowEstimate, tableOptions, onGuestChange, parcelMarkupEnabled = true, parcelMarkupPercent = 10, cabinPricing, happyHourOffer = DEFAULT_HAPPY_HOUR_OFFER, showMenuImages = true }) {
  const toast = useToast();
  const haptic = useHaptic();
  const [search, setSearch] = useState("");
  const searchInputRef = useRef(null);
  const debouncedSearch = useDebounce(search, 150);
  const [category, setCategory] = useState("All");
  const [dietFilter, setDietFilter] = useState("all");
  const [menuCardSize, setMenuCardSize] = useState("s");
  const [sidebarTab, setSidebarTab] = useState("categories");
  const [desktopTablePickerOpen, setDesktopTablePickerOpen] = useState(false);
  const [desktopTender, setDesktopTender] = useState(null);
  const [showDesktopFastMoving, setShowDesktopFastMoving] = useState(true);
  const [mobileBillingTab, setMobileBillingTab] = useState("menu");
  const [orderMode, setOrderMode] = useState(() => table === "parcel" ? (existingOrder && isDeliveryOrder(existingOrder) ? "delivery" : "takeaway") : "dine_in");
  const [deliveryZone, setDeliveryZone] = useState(PARCEL_DELIVERY_ZONES.includes(existingOrder?.deliveryZone) ? existingOrder.deliveryZone : existingOrder?.deliveryZone ? "Other" : "");
  const [deliveryZoneOther, setDeliveryZoneOther] = useState(existingOrder?.deliveryZone && !PARCEL_DELIVERY_ZONES.includes(existingOrder.deliveryZone) ? existingOrder.deliveryZone : "");
  const [deliveryStatus, setDeliveryStatus] = useState(existingOrder?.deliveryStatus || "Preparing");
  const [riderName, setRiderName] = useState(existingOrder?.riderName || "");
  const [customerProfile, setCustomerProfile] = useState(null);
  const [customerHistoryOrders, setCustomerHistoryOrders] = useState([]);
  const [custName, setCustName] = useState("");
  const [custPhone, setCustPhone] = useState("");
  const custNameRef = useRef(custName);
  useEffect(() => { custNameRef.current = custName; }, [custName]);
  const customerPhone = normalizeCustomerPhone(custPhone);
  useEffect(() => {
    let active = true;
    if (!customerPhone) {
      setCustomerProfile(null);
      setCustomerHistoryOrders([]);
      return () => { active = false; };
    }
    setCustomerProfile(null);
    setCustomerHistoryOrders([]);
    const loadCustomer = async () => {
      try {
        const [profileSnapshot, historySnapshot] = await Promise.all([
          getDoc(doc(db, "customers", customerPhone)),
          getDocs(query(collection(db, "orders"), where("customer.phone", "==", customerPhone), limit(100))),
        ]);
        if (!active) return;
        const profile = profileSnapshot.exists() ? profileSnapshot.data() : null;
        setCustomerProfile(profile);
        setCustomerHistoryOrders(historySnapshot.docs.map(entry => ({ id: entry.id, ...entry.data() })));
        if (profile?.name && !custNameRef.current.trim()) setCustName(String(profile.name));
      } catch (error) {
        if (active) toast(`Customer details load nahi hue: ${getErrorMessage(error)}`, "error");
      }
    };
    loadCustomer();
    return () => { active = false; };
  }, [customerPhone]);
  const customerRecognition = useMemo(() => {
    if (!customerPhone) return null;
    const matchedOrders = new Map();
    [...orders, ...customerHistoryOrders].forEach(order => {
      if (normalizeCustomerPhone(order.customer?.phone || order.duePhone || order.phone) === customerPhone) {
        matchedOrders.set(order.id, order);
      }
    });
    const visits = [...matchedOrders.values()].filter(order => (
      order.status !== "cancelled" && (order.paid || order.paymentStatus === "paid")
    ));
    const spend = visits.reduce((sum, order) => sum + (Number(order.finalTotal) || 0), 0);
    const visitCount = visits.length || Number(customerProfile?.totalOrders) || 0;
    const totalSpend = visits.length ? spend : Number(customerProfile?.totalSpent) || 0;
    const dishCounts = new Map();
    visits.forEach(order => (order.items || []).forEach(item => {
      const name = String(item.name || "").trim();
      if (name) dishCounts.set(name, (dishCounts.get(name) || 0) + (Number(item.qty) || 0));
    }));
    const favoriteDish = [...dishCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
    const celebrationDays = [daysToBirthday(customerProfile?.dob), daysToBirthday(customerProfile?.anniversary)]
      .filter(days => days !== null && days <= 7);
    return {
      found: Boolean(customerProfile || matchedOrders.size),
      visitCount,
      avgSpend: visitCount ? totalSpend / visitCount : 0,
      favoriteDish,
      celebration: celebrationDays.length > 0,
    };
  }, [customerPhone, customerProfile, customerHistoryOrders, orders]);
  const [tableNumber, setTableNumber] = useState(() => table === "parcel" ? (Number(existingOrder?.table) || 1) : Number(table));
  const cabinRateApplies = orderMode === "dine_in"
    && cabinPricing?.enabled === true
    && Array.isArray(cabinPricing.cabinTables)
    && cabinPricing.cabinTables.some(cabinTable => Number(cabinTable) === Number(tableNumber));
  const activeCabinLabel = cabinRateApplies ? cabinRateLabel(cabinPricing) : "";
  const activeMenuPrice = price => cabinRateApplies
    ? applyCabinRate(price, cabinPricing)
    : applyParcelRate(price, orderMode, parcelMarkupEnabled, parcelMarkupPercent);
  const [selectedWaiter, setSelectedWaiter] = useState(() => existingOrder?.waiter || waiterName || "Staff");
  const [guestCount, setGuestCount] = useState(() => getOrderGuests(existingOrder) || 1);
  const [guestInput, setGuestInput] = useState(String(getOrderGuests(existingOrder) || 1));
  const [itemNotes, setItemNotes] = useState({});
  const [noteOpenId, setNoteOpenId] = useState(null);
  const [customizing, setCustomizing] = useState(null);
  const activeTable = orderMode === "dine_in" ? tableNumber : "parcel";
  const orderModeDisabled = Boolean(existingOrder || addMoreMode);
  const guestEditDisabled = Boolean(existingOrder && (
    existingOrder.paid ||
    PAID_STATUSES.some(status => String(status).toLowerCase() === String(existingOrder.paymentStatus || "").toLowerCase()) ||
    existingOrder.status === "cancelled"
  ));
  const visibleTableOptions = tableOptions.some(option => Number(option.id) === tableNumber)
    ? tableOptions
    : [...tableOptions, { id: tableNumber, name: `Table ${tableNumber}` }];
  const quickCabinTables = [
    { label: "Cabin 1 · T1", tableNo: 1 },
    { label: "Cabin 2 · T3", tableNo: 3 },
    { label: "Cabin 3 · T4", tableNo: 4 },
    { label: "Cabin 4 · T5", tableNo: 5 },
  ];
  const selectDesktopTable = tableNo => {
    if (orderModeDisabled) return;
    setTableNumber(tableNo);
    setOrderMode("dine_in");
    setDesktopTablePickerOpen(false);
  };
  const renderDesktopTableTile = (tile, showTotals = false, compactStrip = false) => {
    const active = orderMode === "dine_in" && tableNumber === tile.tableNo;
    const occupied = tile.runningOrders.length > 0 || tile.cartOccupied;
    return (
      <button
        key={`desktop-table-${tile.tableNo}`}
        type="button"
        className={`ep-pos-quick-table${occupied ? " is-occupied" : ""}${active ? " is-active" : ""}${tile.cabinIndex >= 0 ? " is-cabin" : ""}`}
        aria-label={`${tile.cabinIndex >= 0 ? `Cabin ${tile.cabinIndex + 1}, ` : ""}${tile.label}${occupied ? `, occupied, ${inr(tile.total)}` : `, available, ${inr(0)}`}`}
        aria-pressed={active}
        disabled={orderModeDisabled}
        title={`${tile.label}${tile.cabinIndex >= 0 ? ` · Cabin ${tile.cabinIndex + 1}` : ""}${occupied ? ` · ${inr(tile.total)}` : ` · Available · ${inr(0)}`}`}
        onClick={() => selectDesktopTable(tile.tableNo)}
      >
        {tile.cabinIndex >= 0 && <small>CABIN</small>}
        <strong>T{tile.tableNo}</strong>
        <span>{compactStrip ? (occupied ? inr(tile.total) : "Avail") : showTotals ? (occupied ? "Occupied" : "Available") : `${occupied ? "Occupied" : "Available"} · ${inr(tile.total)}`}</span>
        {showTotals && !compactStrip && <span>{inr(tile.total)}</span>}
      </button>
    );
  };
  const waiterOptions = useMemo(() => Array.from(new Set([
    waiterName,
    existingOrder?.waiter,
    ...orders.map(order => order.waiter),
  ].map(name => String(name || "").trim()).filter(Boolean))), [waiterName, existingOrder?.waiter, orders]);
  const orderModeLabel = orderMode === "dine_in" ? `Dine In · Table ${tableNumber}`
    : orderMode === "delivery" ? "Delivery" : "Take Away";
  useEffect(() => {
    const initialMode = table === "parcel" ? (existingOrder && isDeliveryOrder(existingOrder) ? "delivery" : "takeaway") : "dine_in";
    setOrderMode(initialMode);
    const savedZone = String(existingOrder?.deliveryZone || "");
    setDeliveryZone(PARCEL_DELIVERY_ZONES.includes(savedZone) ? savedZone : savedZone ? "Other" : (initialMode === "delivery" ? "" : "Self-Pickup"));
    setDeliveryZoneOther(PARCEL_DELIVERY_ZONES.includes(savedZone) ? "" : savedZone);
    setDeliveryStatus(existingOrder?.deliveryStatus || "Preparing");
    setRiderName(existingOrder?.riderName || "");
    setTableNumber(table === "parcel" ? (Number(existingOrder?.table) || 1) : Number(table));
    setSelectedWaiter(existingOrder?.waiter || waiterName || "Staff");
    setGuestCount(getOrderGuests(existingOrder) || 1);
    setGuestInput(String(getOrderGuests(existingOrder) || 1));
  }, [table, existingOrder?.id, existingOrder?.fulfillmentMode, existingOrder?.customer?.address, existingOrder?.deliveryZone, existingOrder?.deliveryStatus, existingOrder?.riderName, existingOrder?.waiter, waiterName]);
  useEffect(() => {
    const nextNotes = {};
    (existingOrder?.items || []).forEach(item => {
      if (item.note) nextNotes[getOrderLineKey(item)] = item.note;
    });
    setItemNotes(nextNotes);
    setNoteOpenId(null);
  }, [existingOrder?.id]);
  const [showFav, setShowFav] = useState(false);
  const [pinnedIds, setPinnedIds] = useState([]);
  useEffect(() => {
    const unsub = onSnapshot(doc(db, "settings", "favourites"), (s) => setPinnedIds(s.exists() && Array.isArray(s.data().ids) ? s.data().ids : []), () => {});
    return () => unsub();
  }, []);
  const togglePin = async (id) => {
    if (!isOwner) { toast("Favourite sirf owner pin kar sakta hai", "warning"); return; }
    const prev = pinnedIds;
    const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
    haptic(8);
    setPinnedIds(next);
    try { await setDoc(doc(db, "settings", "favourites"), { ids: next, updatedAt: Date.now() }); }
    catch (e) { setPinnedIds(prev); toast(e.message, "error"); }
  };
  const [placing, setPlacing] = useState(false);
  const [runningOrders, setRunningOrders] = useState([]);
  const [discount, setDiscount] = useState(0);
  const [discountReason, setDiscountReason] = useState("");
  const [discountReasonDraft, setDiscountReasonDraft] = useState("");
  const [happyHourNow, setHappyHourNow] = useState(Date.now());
  const [happyHourApplied, setHappyHourApplied] = useState(false);
  const [billingDetail, setBillingDetail] = useState(null);
  const [discountDraft, setDiscountDraft] = useState("0");
  const [gstDraft, setGstDraft] = useState("0");
  const [cashDiscount, setCashDiscount] = useState(0);
  const [gstRate, setGstRate] = useState(5);
  const [payMode, setPayMode] = useState("cash");
  const [splitCash, setSplitCash] = useState("");
  const [partialOnline, setPartialOnline] = useState("");
  const [cashReceived, setCashReceived] = useState("");
  const [advanceReceived, setAdvanceReceived] = useState("0");
  const [collectOpen, setCollectOpen] = useState(false);
  const [collectMode, setCollectMode] = useState("cash");
  const [dueCustomerName, setDueCustomerName] = useState("");
  const [dueCustomerPhone, setDueCustomerPhone] = useState("");
  const [custAddress, setCustAddress] = useState("");
  const [parties, setParties] = useState([]);
  const [partyId, setPartyId] = useState("");
  const [partyDropdownOpen, setPartyDropdownOpen] = useState(false);
  const [creatingParty, setCreatingParty] = useState(false);
  const [paidNow, setPaidNow] = useState("0");
  const [paidNowMode, setPaidNowMode] = useState("cash");
  useEffect(() => {
    const timer = setInterval(() => setHappyHourNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const debouncedPartyQuery = useDebounce(custName, 150);
  const selectedParty = parties.find(party => party.id === partyId) || null;
  const filteredParties = useMemo(() => {
    const queryText = debouncedPartyQuery.trim().toLocaleLowerCase();
    return [...parties]
      .filter(party => !queryText
        || String(party.name || "").toLocaleLowerCase().includes(queryText)
        || String(party.phone || "").toLocaleLowerCase().includes(queryText))
      .sort((a, b) => {
        const dueDifference = Number(b.dueBalance || 0) - Number(a.dueBalance || 0);
        if (dueDifference) return dueDifference;
        return Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0);
      });
  }, [parties, debouncedPartyQuery]);
  const exactPartyMatch = filteredParties.some(party =>
    String(party.name || "").trim().toLocaleLowerCase() === debouncedPartyQuery.trim().toLocaleLowerCase()
    || (party.phone && String(party.phone).trim() === debouncedPartyQuery.trim())
  );
  useEffect(() => {
    if (!partiesAvailable) return undefined;
    const unsubscribe = onSnapshot(collection(db, "parties"), snapshot => {
      setParties(snapshot.docs.map(partyDoc => ({ id: partyDoc.id, ...partyDoc.data() })));
    }, error => toast(`Parties load nahi hue: ${getErrorMessage(error)}`, "error"));
    return () => unsubscribe();
  }, [partiesAvailable]);
  const selectParty = party => {
    setPartyId(party.id);
    setCustName(party.name || "");
    setCustPhone(party.phone || "");
    setPartyDropdownOpen(false);
  };
  const createParty = async () => {
    const name = custName.trim();
    if (!canManagePartyDue) { toast("Party create karne ki permission nahi hai", "warning"); return; }
    if (!name) { toast("Party ka naam likho", "warning"); return; }
    const duplicate = parties.find(party => String(party.name || "").trim().toLocaleLowerCase() === name.toLocaleLowerCase());
    if (duplicate) {
      selectParty(duplicate);
      toast(`Is naam ki party pehle se hai: ${duplicate.name}. Existing party select ki.`, "warning");
      return;
    }
    setCreatingParty(true);
    try {
      const now = Date.now();
      const phone = custPhone.trim();
      const created = await addDoc(collection(db, "parties"), {
        name,
        ...(phone ? { phone } : {}),
        dueBalance: 0,
        createdAt: now,
        updatedAt: now,
        updatedBy: auth.currentUser?.uid || "",
      });
      selectParty({ id: created.id, name, phone, dueBalance: 0, createdAt: now, updatedAt: now });
      toast("Party ban gayi", "success");
    } catch (error) {
      toast(`Party create nahi hui: ${getErrorMessage(error)}`, "error");
    } finally {
      setCreatingParty(false);
    }
  };
  const changeGuestCount = (value) => {
    const next = Math.max(1, Math.floor(Number(value) || 1));
    setGuestCount(next);
    setGuestInput(String(next));
    if (existingOrder && !guestEditDisabled && onGuestChange) {
      onGuestChange(existingOrder, next).catch(error => toast(`Guests update nahi hue: ${getErrorMessage(error)}`, "error"));
    }
  };
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPrice, setNewPrice] = useState("");
  const [newCat, setNewCat] = useState("");
  const [savingMenu, setSavingMenu] = useState(false);
  const saveMenuItem = async () => {
    const name = newName.trim();
    const price = Number(newPrice);
    const cat = newCat.trim();
    if (!name) { toast("Item ka naam likho", "warning"); return; }
    if (!(price > 0)) { toast("Sahi rate likho", "warning"); return; }
    if (!cat) { toast("Category chuno ya likho", "warning"); return; }
    if (menu.some((m) => String(m.name || "").trim().toLowerCase() === name.toLowerCase() && m.category === cat)) { toast("Ye item is category me pehle se hai", "warning"); return; }
    setSavingMenu(true);
    try {
      const item = { id: uid("m"), name, price, category: cat, available: true, portion: "" };
      await runTransaction(db, async (tx) => {
        const ref = doc(db, "settings", "menu");
        const snap = await tx.get(ref);
        const items = snap.exists() && Array.isArray(snap.data().items) ? snap.data().items : [];
        if (snap.exists()) tx.update(ref, { items: [...items, item] });
        else tx.set(ref, { items: [item] });
      });
      logAudit("menu_item_added", { name, price, category: cat });
      toast("Menu me jud gaya: " + name, "success");
      setNewName(""); setNewPrice(""); setNewCat("");
      setAddMenuOpen(false);
    } catch (e) { toast(e.message, "error"); } finally { setSavingMenu(false); }
  };
  const [cancelOpen, setCancelOpen] = useState(false);
  const [rates, setRates] = useState({});
  const editRate = (id, cur, name) => {
    if (!isOwner) { toast("Rate sirf owner badal sakta hai", "warning"); return; }
    const v = window.prompt((name || "Item") + " ka naya rate (Rs)?", String(cur));
    if (v === null) return;
    const n = Number(v);
    if (v.trim() === "" || !(n >= 0)) { toast("Sahi rate likho", "warning"); return; }
    haptic(8);
    setRates((prev) => ({ ...prev, [id]: n }));
    logAudit("rate_changed", { table: table === "parcel" ? "" : table, reason: (name || "Item") + ": " + cur + " -> " + n });
  };
  const [cancelReason, setCancelReason] = useState("");
  const printAppliedBill = (applied, paymentMode, received = applied.totals.advance, paid = false, settleDiscount = 0, finalTotal = applied.finalTotal, partyDue = null) => {
    const printedOrder = {
      ...existingOrder,
      items: applied.finalItems,
      subtotal: applied.sub,
      billDiscount: applied.discAmt,
      cashDiscount: applied.cashDiscount,
      gstRate,
      gstAmount: applied.gstAmt,
      finalTotal,
      settleDiscount,
      advanceReceived: received,
      payment: paymentMode === "due" ? existingOrder.payment || "cash" : paymentMode,
      partyId: partyId || existingOrder?.partyId || "",
      partyName: selectedParty?.name || custName.trim() || existingOrder?.partyName || "",
      partyDue,
      paid,
    };
    printBill(printedOrder, {
      items: applied.finalItems,
      discount: applied.discAmt,
      gstPct: gstRate,
      postTaxDiscount: applied.cashDiscount,
      settleDiscount,
      advanceReceived: received,
      paymentMode,
      table: existingOrder.table,
      customer: { name: custName, phone: custPhone },
      partyDue: partyDue || (partyId || existingOrder?.partyId ? {
        previousDue: existingOrder?.partyPreviousDue ?? Math.max(0, Number(selectedParty?.dueBalance || 0) - Number(existingOrder?.dueAmount || 0)),
        thisBillDue: existingOrder?.dueAmount || 0,
        totalDue: existingOrder?.partyTotalDue ?? selectedParty?.dueBalance ?? 0,
      } : null),
      billNo: existingOrder.id.slice(1, 9).toUpperCase(),
      createdAt: existingOrder.createdAt,
    });
  };
  const handlePrintBill = async () => {
    if (!existingOrder || placing) return;
    if (existingOrder.paid) { printBill(existingOrder); return; }
    if (advanceInvalid) { toast("Advance total se zyada hai ya valid number nahi hai", "warning"); return; }
    if (isBrowserOffline()) { toast("Saving bill changes needs an internet connection.", "warning"); return; }
    setPlacing(true);
    try {
      const applied = await applyCartChanges();
      printAppliedBill(applied, payMode);
      toast("Bill saved & printing", "success");
      onBack();
    } catch (e) { toast(e.message, "error"); } finally { setPlacing(false); }
  };
  const cancelOrder = async () => {
    if (!existingOrder || placing) return;
    if (isBrowserOffline()) { toast("Cancelling an order needs an internet connection.", "warning"); return; }
    setPlacing(true);
    try {
      const createdAt = Date.now();
      const reversalEntryId = newPartyLedgerEntryId(db);
      await runTransaction(db, async tx => {
        const orderRef = doc(db, "orders", existingOrder.id);
        const orderSnap = await tx.get(orderRef);
        if (!orderSnap.exists()) throw new Error("Order ab maujood nahi hai");
        const liveOrder = orderSnap.data();
        const reversal = await reversePartyOrderDueInTransaction(tx, {
          db,
          order: liveOrder,
          orderId: existingOrder.id,
          billNo: liveOrder.billNo || existingOrder.id.slice(1, 9).toUpperCase(),
          createdBy: auth.currentUser?.uid || "",
          createdAt,
          reversalEntryId,
        });
        tx.update(orderRef, {
          status: "cancelled",
          cancelledAt: createdAt,
          cancelledBy: waiterName || "Staff",
          cancelledReason: cancelReason || "",
          ...(reversal.reversed > 0 ? { partyDueReversedAmount: reversal.reversed, dueAmount: 0, amountDue: 0 } : {}),
        });
      });
      logAudit("cancel_order", { orderId: existingOrder.id, table: existingOrder.table || "", total: existingOrder.finalTotal || 0, reason: cancelReason || "" });
      toast("Order cancelled", "success");
      setCancelOpen(false);
      onBack();
    } catch (e) { toast(e.message, "error"); } finally { setPlacing(false); }
  };
  const syncBillPricingLive = async (nextDiscPct, nextDiscReason, nextGstRate, nextCashDisc = cashDiscount) => {
    if (!existingOrder || existingOrder.paid || existingOrder.status === "cancelled") return;
    try {
      const safePct = Math.min(100, Math.max(0, Number(nextDiscPct) || 0));
      const safeGst = Math.max(0, Number(nextGstRate) || 0);
      const safeCash = Math.max(0, Number(nextCashDisc) || 0);
      const discAmount = Math.round((grossSub * safePct) / 100);
      const liveTotals = calcBillTotals({
        items: billItems,
        discount: discAmount,
        gstPct: safeGst,
        advanceReceived: billAdvance,
        postTaxDiscount: safeCash,
        settleDiscount,
      });
      const liveGstAmt = Math.round((liveTotals.cgst + liveTotals.sgst) * 100) / 100;
      await updateDoc(doc(db, "orders", existingOrder.id), {
        subtotal: grossSub,
        billDiscountPct: safePct,
        billDiscount: discAmount,
        discountReason: safePct > 0 ? String(nextDiscReason || "") : "",
        gstRate: safeGst,
        gstAmount: liveGstAmt,
        cashDiscount: safeCash,
        finalTotal: liveTotals.total,
        amountDue: liveTotals.balance,
        billEditedAt: Date.now(),
      });
      toast(`✅ Customer app par live update ho gaya · Total ${inr(liveTotals.total)}`, "success", { duration: 3500 });
    } catch (err) {
      console.error("Live bill sync failed:", err);
      toast(`Live sync fail: ${err?.message || "Try again"}`, "error");
    }
  };

  const lockRef = useRef(false);

  // existingOrder ka signature - items/kots/total badalne par cart re-seed ho
  const orderSig = existingOrder
    ? existingOrder.id + "|" + (existingOrder.items || []).length + "|" + (existingOrder.kots || []).length + "|" + (existingOrder.finalTotal || 0) + "|" + (existingOrder.advanceReceived ?? existingOrder.amountPaid ?? 0)
    : "none";
  const lastSeededSigRef = useRef(null);
  useEffect(() => {
    if (!existingOrder) { lastSeededSigRef.current = null; return; }
    const syncF = getCustomerOrderFeatures(existingOrder);
    setDiscount(syncF.effectiveDiscountPct || 0);
    setDiscountReason(existingOrder.discountReason || syncF.discountReason || "");
    setGstRate(syncF.gstRate || 0);
    setCashDiscount(existingOrder.cashDiscount || 0);
    setCashReceived("");
    setAdvanceReceived(String(existingOrder.advanceReceived ?? existingOrder.amountPaid ?? 0));
    if (addMoreMode) {
      setCart({});
      return;
    }
    const hasOutstandingPayment = existingOrder.paymentStatus === "due" || existingOrder.paymentStatus === "partial";
    setPayMode(hasOutstandingPayment ? "due" : existingOrder.payment || "cash");
    setDueCustomerName(String(existingOrder.dueName || existingOrder.customer?.name || ""));
    setDueCustomerPhone(String(existingOrder.duePhone || existingOrder.customer?.phone || existingOrder.phone || ""));
    setSplitCash(hasOutstandingPayment ? "0" : String(existingOrder.paymentSplit?.cash ?? existingOrder.finalTotal ?? 0));
    setPartialOnline(hasOutstandingPayment ? "0" : String(existingOrder.paymentSplit?.online ?? 0));
    if (lastSeededSigRef.current === orderSig) return;
    lastSeededSigRef.current = orderSig;
    const initialCart = {};
    (existingOrder.items || []).forEach(it => {
      const lineKey = getOrderLineKey(it);
      initialCart[lineKey] = (initialCart[lineKey] || 0) + it.qty;
    });
    setCart(initialCart);
  }, [existingOrder?.id, orderSig, addMoreMode]);

  // Order ka customer bill me load karo (warna save par Walk-in se overwrite hota tha)
  useEffect(() => {
    if (!existingOrder) {
      setPartyId("");
      setCustName("");
      setCustPhone("");
      setPaidNow("0");
      return;
    }
    const c = existingOrder.customer || {};
    const wi = (s) => /^walk-?in$/i.test(String(s || "").trim());
    setCustName(wi(c.name) ? "" : (c.name || ""));
    setCustPhone(wi(c.phone) ? "" : (c.phone || ""));
    setCustAddress(c.address || "");
    setPartyId(existingOrder.partyId || "");
    setPaidNow("0");
  }, [existingOrder?.id]);

  // Autosave cart to localStorage
  useEffect(() => {
    if (!existingOrder && !addMoreMode && Object.keys(cart).length > 0) {
      try { localStorage.setItem(`staff_draft_${table}`, JSON.stringify(cart)); } catch (e) {}
    }
  }, [cart, table, existingOrder, addMoreMode]);

  // Restore draft on open (only if new order) - runs once per table open
  const draftRestoredRef = useRef(false);
  /*P1*/ useEffect(() => {
    if (existingOrder || addMoreMode || !draftRestoredRef.current) return;
    try { if (Object.keys(cart).length === 0) localStorage.removeItem("staff_draft_" + table); } catch (e) {}
  }, [cart, table, existingOrder, addMoreMode]);
  useEffect(() => {
    if (draftRestoredRef.current) return;
    if (!existingOrder && !addMoreMode) {
      try {
        const draft = safeStorageGet(`staff_draft_${table}`);
        if (draft && Object.keys(cart).length === 0) {
          const parsed = JSON.parse(draft);
          if (parsed && Object.keys(parsed).length > 0) {
            setCart(parsed);
            toast("Draft restored", "info");
          }
        }
      } catch (e) {}
    }
    draftRestoredRef.current = true;
  }, [existingOrder, addMoreMode, table]);

  const existingItems = existingOrder?.items || [];
  const existingSubtotal = existingItems.reduce((s, it) => s + (it.price * it.qty), 0);

  const favItems = useMemo(() => {
    const cnt = {};
    orders.forEach((o) => { if (o.status === "cancelled") return; (o.items || []).forEach((it) => { cnt[it.itemId] = (cnt[it.itemId] || 0) + (Number(it.qty) || 0); }); });
    const seenFav = new Set();
    return menu.filter((m) => m.available !== false && (cnt[m.id] || pinnedIds.includes(m.id) || m.favorite === true)).sort((a, b) => { const fa = a.favorite === true ? 0 : 1, fb = b.favorite === true ? 0 : 1; if (fa !== fb) return fa - fb; const pa = pinnedIds.indexOf(a.id), pb = pinnedIds.indexOf(b.id); if (pa >= 0 || pb >= 0) return pa < 0 ? 1 : pb < 0 ? -1 : pa - pb; return (cnt[b.id] || 0) - (cnt[a.id] || 0); }).filter((m) => { const k = String(m.name || "").trim().toLowerCase(); if (seenFav.has(k)) return false; seenFav.add(k); return true; }).slice(0, 12 + pinnedIds.length + menu.filter((m) => m.favorite === true).length);
  }, [orders, menu, pinnedIds]);
  const fastMovingItems = useMemo(() => {
    const counts = {};
    orders.forEach(order => {
      if (order.status === "cancelled") return;
      (order.items || []).forEach(item => { counts[item.itemId] = (counts[item.itemId] || 0) + (Number(item.qty) || 0); });
    });
    const favorites = menu.filter(item => item.available !== false && item.favorite === true);
    const source = favorites.length
      ? favorites.sort((a, b) => (counts[b.id] || 0) - (counts[a.id] || 0))
      : menu.filter(item => item.available !== false).sort((a, b) => (counts[b.id] || 0) - (counts[a.id] || 0));
    return source.slice(0, 8);
  }, [menu, orders]);
  const upsellLearning = useMemo(() => {
    const itemIdByName = new Map(menu.map(item => [String(item.name || "").trim().toLowerCase(), String(item.id || "")]));
    const coOccurrence = new Map();
    const popularity = new Map();
    orders.forEach(order => {
      const status = String(order.status || "").toLowerCase();
      if (["cancelled", "deleted", "voided"].includes(status) || order.deleted === true || order.isDeleted === true || order.deletedAt) return;
      const orderedIds = new Set();
      (Array.isArray(order.items) ? order.items : []).forEach(item => {
        const name = String(item.name || item.item || item.title || "").trim().toLowerCase();
        const itemId = String(item.itemId || item.id || itemIdByName.get(name) || "").trim();
        if (!itemId) return;
        orderedIds.add(itemId);
        const quantity = Number(item.qty ?? item.quantity ?? item.count);
        popularity.set(itemId, (popularity.get(itemId) || 0) + (Number.isFinite(quantity) && quantity > 0 ? quantity : 1));
      });
      orderedIds.forEach(itemId => {
        let related = coOccurrence.get(itemId);
        if (!related) {
          related = new Map();
          coOccurrence.set(itemId, related);
        }
        orderedIds.forEach(otherId => {
          if (otherId !== itemId) related.set(otherId, (related.get(otherId) || 0) + 1);
        });
      });
    });
    return { coOccurrence, popularity };
  }, [menu, orders]);
  const categories = useMemo(
    () => ["All", ...sortCategoriesByOrder(menu.map(m => resolveStructuredCategory(m)).filter(Boolean))],
    [menu],
  );
  const categoryCounts = useMemo(() => menu.reduce((counts, item) => {
    if (item.available === false) return counts;
    counts.All = (counts.All || 0) + 1;
    const cat = resolveStructuredCategory(item);
    if (cat) counts[cat] = (counts[cat] || 0) + 1;
    return counts;
  }, { All: 0 }), [menu]);
  const filtered = useMemo(() => menu.filter(m => {
    const resolvedCat = resolveStructuredCategory(m);
    return (
      m.available !== false &&
      (category === "All" || resolvedCat === category) &&
      (dietFilter === "all" || getMenuDietType(m) === dietFilter) &&
      (!debouncedSearch.trim() || (
        String(m.name || "").toLowerCase().includes(debouncedSearch.toLowerCase())
        || String(m.category || "").toLowerCase().includes(debouncedSearch.toLowerCase())
        || String(resolvedCat || "").toLowerCase().includes(debouncedSearch.toLowerCase())
      ))
    );
  }), [menu, category, dietFilter, debouncedSearch]);

  const resolveItem = (lineId) => {
    const line = readBillingLineKey(lineId);
    const menuItem = menu.find(item => item.id === line.itemId);
    const existing = existingItems.find(item => getOrderLineKey(item) === lineId)
      || existingItems.find(item => item.itemId === line.itemId && lineId === line.itemId);
    if (existing && !addMoreMode) {
      const savedPrice = Number(existing.price) || 0;
      const rateOverride = Number(rates[lineId]);
      return {
        ...existing,
        basePrice: Number.isFinite(Number(existing.basePrice)) ? Number(existing.basePrice) : savedPrice,
        price: Number.isFinite(rateOverride) && Object.prototype.hasOwnProperty.call(rates, lineId) ? rateOverride : savedPrice,
      };
    }
    const source = menuItem || existing;
    if (!source) return null;
    const portion = line.portion || existing?.portion || source.portion || "";
    const selectedAddons = line.selectedAddons.length ? line.selectedAddons : (existing?.selectedAddons || []);
    const variantPrice = Number(source.variants?.[portion]);
    const dishBasePrice = portion && Number.isFinite(variantPrice)
      ? variantPrice
      : Number(source.basePrice ?? source.price) || 0;
    const addonPrice = selectedAddons.reduce((sum, addon) => sum + (Number(addon.price) || 0), 0);
    const configuredBasePrice = dishBasePrice + addonPrice;
    const rateOverride = Number(rates[lineId]);
    const basePrice = Object.prototype.hasOwnProperty.call(rates, lineId) && Number.isFinite(rateOverride)
      ? rateOverride
      : configuredBasePrice;
    return {
      ...source,
      itemId: line.itemId,
      portion,
      selectedAddons,
      kitchenNote: line.kitchenNote || existing?.kitchenNote || "",
      basePrice,
      price: activeMenuPrice(basePrice),
    };
  };
  /*P2*/ const cartItems = Object.entries(cart).filter(([lineId, qty]) => {
    const line = readBillingLineKey(lineId);
    return qty > 0 && (menu.some(item => item.id === line.itemId) || existingItems.some(item => item.itemId === line.itemId));
  });
  const happyHourActive = isHappyHourActive(happyHourOffer.enabled, happyHourNow);
  const happyHourEligible = isHappyHourEligible(
    happyHourOffer,
    cartItems.map(([lineId]) => resolveItem(lineId)?.category || ""),
  );
  useEffect(() => {
    if (!happyHourApplied || (happyHourActive && happyHourEligible)) return;
    setHappyHourApplied(false);
    setDiscount(0);
    setDiscountReason("");
    toast("Happy Hour offer is no longer active or eligible and was removed.", "info");
  }, [happyHourActive, happyHourEligible, happyHourApplied, toast]);
  const suggestedUpsellItems = useMemo(() => {
    if (!cartItems.length) return [];
    const cartItemIds = new Set(Object.entries(cart)
      .filter(([, quantity]) => Number(quantity) > 0)
      .map(([lineId]) => readBillingLineKey(lineId).itemId));
    const candidates = menu.filter(item => item.available !== false && !cartItemIds.has(String(item.id)));
    const scores = candidates.map(item => ({
      item,
      score: [...cartItemIds].reduce((sum, itemId) => sum + (upsellLearning.coOccurrence.get(itemId)?.get(String(item.id)) || 0), 0),
    })).sort((a, b) => b.score - a.score || String(a.item.name || "").localeCompare(String(b.item.name || "")));
    const strongMatches = scores.filter(entry => entry.score >= 2).slice(0, 4);
    const cartGroups = new Set([...cartItemIds]
      .map(itemId => menu.find(item => String(item.id) === itemId))
      .filter(Boolean)
      .map(upsellComplementGroup)
      .filter(Boolean));
    const learnedMatches = strongMatches.length
      ? strongMatches.map(entry => entry.item)
      : candidates
      .filter(item => {
        const group = upsellComplementGroup(item);
        return group && !cartGroups.has(group) && (upsellLearning.popularity.get(String(item.id)) || 0) > 0;
      })
      .sort((a, b) => (upsellLearning.popularity.get(String(b.id)) || 0) - (upsellLearning.popularity.get(String(a.id)) || 0))
      .slice(0, 4);
    const preferredNames = ["tandoori butter roti", "mineral water", "cold drink", "raita"];
    const preferred = preferredNames
      .map(name => candidates.find(item => String(item.name || "").trim().toLowerCase() === name))
      .filter(Boolean);
    return [...preferred, ...learnedMatches.filter(item => !preferred.includes(item))].slice(0, 4);
  }, [cart, cartItems.length, menu, upsellLearning]);
  const buildOrderItem = (lineId, qty, kotNumber) => {
    const line = readBillingLineKey(lineId);
    const item = resolveItem(lineId);
    if (!item) return null;
    const savedLine = existingItems.find(existing => getOrderLineKey(existing) === lineId);
    const note = itemNotes[lineId] ?? itemNotes[line.itemId] ?? item.note ?? "";
    const kitchenNote = formatItemKitchenNotes({
      kitchenNote: line.kitchenNote || item.kitchenNote || "",
      note,
    });
    return {
      itemId: line.itemId,
      name: item.name,
      category: item.category || "Anya",
      portion: item.portion || "",
      ...(!savedLine || addMoreMode || Object.prototype.hasOwnProperty.call(savedLine, "basePrice")
        ? { basePrice: Number.isFinite(Number(item.basePrice)) ? Number(item.basePrice) : Number(item.price) || 0 }
        : {}),
      price: Number(item.price) || 0,
      qty: Number(qty) || 0,
      kotNumber,
      ...(Array.isArray(item.selectedAddons) && item.selectedAddons.length ? { selectedAddons: item.selectedAddons } : {}),
      ...(kitchenNote ? { kitchenNote } : {}),
      ...(note ? { note } : {}),
    };
  };
  // NOTE: cart me sirf CURRENT edit ki qty hoti hai (addMoreMode me sirf naye items).
  // Isliye subtotal = sum(cart qty x price). Purani qty yahan add NAHI karni.
  const billItems = cartItems.map(([id, qty]) => {
    const item = resolveItem(id);
    return { price: Number(item?.price) || 0, qty: Number(qty) || 0 };
  });
  const cartSubtotal = calcBillTotals({ items: billItems }).subTotal;
  const grossSub = cartSubtotal;
  const discAmt = Math.round(grossSub * discount / 100);
  const billAdvance = !addMoreMode ? advanceReceived : 0;
  const baseBillTotals = calcBillTotals({
    items: billItems,
    discount: discAmt,
    gstPct: gstRate,
    advanceReceived: billAdvance,
    postTaxDiscount: cashDiscount,
  });
  const baseTotalAmount = baseBillTotals.total;
  const baseBalanceDue = baseBillTotals.balance;
  const enteredCash = cashReceived.trim() === "" ? baseBalanceDue : Number(cashReceived);
  const cashShortfall = Math.round((baseBalanceDue - enteredCash + Number.EPSILON) * 100) / 100;
  const settleCap = Math.min(SETTLE_MAX_RS, baseBalanceDue * SETTLE_MAX_PCT / 100) * (isOwner ? 3 : 1);
  const settleDiscount = existingOrder && payMode === "cash" && cashReceived.trim() !== ""
    && Number.isFinite(enteredCash) && enteredCash > 0 && enteredCash < baseBalanceDue
    && cashShortfall <= settleCap
    ? cashShortfall
    : 0;
  const billTotals = calcBillTotals({
    items: billItems,
    discount: discAmt,
    gstPct: gstRate,
    advanceReceived: billAdvance,
    postTaxDiscount: cashDiscount,
    settleDiscount,
  });
  const gstAmt = Math.round((billTotals.cgst + billTotals.sgst) * 100) / 100;
  const totalAmount = billTotals.total;
  const balanceDue = billTotals.balance;
  const amountToBePaid = addMoreMode ? grossSub : balanceDue;
  const desktopTableTiles = useMemo(() => Array.from({ length: 20 }, (_, index) => {
    const tableNo = index + 1;
    const runningOrders = orders.filter(order => Number(order.table) === tableNo && isOpenDineIn(order));
    const cabinIndex = Array.isArray(cabinPricing?.cabinTables)
      ? cabinPricing.cabinTables.findIndex(cabinTable => Number(cabinTable) === tableNo)
      : -1;
    const tableOption = tableOptions.find(option => Number(option.id) === tableNo);
    const orderTotal = runningOrders
      .filter(order => addMoreMode || !existingOrder?.id || order.id !== existingOrder.id)
      .reduce((sum, order) => sum + (Number(order.finalTotal) || Number(order.total) || Number(order.subtotal) || 0), 0);
    const isCurrentCartTable = orderMode === "dine_in" && tableNo === Number(tableNumber);
    const cartTotal = isCurrentCartTable ? (addMoreMode ? grossSub : totalAmount) : 0;
    return {
      tableNo,
      label: tableOption?.name || `Table ${tableNo}`,
      cabinIndex,
      runningOrders,
      cartTotal,
      cartOccupied: isCurrentCartTable && cartItems.length > 0,
      total: orderTotal + cartTotal,
    };
  }), [orders, tableOptions, cabinPricing?.cabinTables, orderMode, tableNumber, existingOrder?.id, addMoreMode, grossSub, totalAmount, cartItems.length]);
  const desktopTenderBase = addMoreMode ? grossSub : balanceDue;
  const advanceInvalid = !addMoreMode && String(advanceReceived).trim() !== ""
    && (!Number.isFinite(Number(advanceReceived)) || Number(advanceReceived) < 0 || Number(advanceReceived) > baseTotalAmount);
  const cashInvalid = existingOrder && payMode === "cash" && baseBalanceDue > 0
    && cashReceived.trim() !== ""
    && (!Number.isFinite(enteredCash) || enteredCash <= 0 || (enteredCash < baseBalanceDue && settleDiscount === 0));
  const showBillTotal = addMoreMode || discAmt > 0 || gstRate > 0 || billTotals.advance > 0 || cashDiscount > 0 || settleDiscount > 0;
  const discountPreviewRate = Math.min(100, Math.max(0, Number(discountDraft) || 0));
  const discountPreviewAmount = Math.round(grossSub * discountPreviewRate / 100);
  const gstPreviewTotals = calcBillTotals({
    items: billItems,
    discount: discountPreviewAmount,
    gstPct: Number(gstDraft) || 0,
    advanceReceived: billAdvance,
    postTaxDiscount: cashDiscount,
  });
  const gstPreviewTaxable = gstPreviewTotals.taxable;
  const gstPreviewAmount = gstPreviewTotals.cgst + gstPreviewTotals.sgst;
  const gstPreviewTotal = gstPreviewTotals.total;
  const rawSplitAmounts = splitPayment(balanceDue, splitCash === "" ? balanceDue : splitCash);
  const splitAmounts = {
    cash: roundBillAmount(rawSplitAmounts.cash),
    online: roundBillAmount(balanceDue - roundBillAmount(rawSplitAmounts.cash)),
  };
  const collectSplitInvalid = collectMode === "split" && (
    String(splitCash).trim() === ""
    || !Number.isFinite(Number(splitCash))
    || Number(splitCash) < 0
    || Number(splitCash) > amountToBePaid
    || String(partialOnline).trim() === ""
    || !Number.isFinite(Number(partialOnline))
    || Number(partialOnline) < 0
    || Number(partialOnline) > amountToBePaid
    || Math.abs((Number(splitCash) || 0) + (Number(partialOnline) || 0) - amountToBePaid) > 0.01
  );
  const partialAmounts = partialPayment(balanceDue, splitCash, partialOnline);
  const cashBalance = Number.isFinite(enteredCash) && enteredCash > baseBalanceDue ? enteredCash - baseBalanceDue : null;
  const parsedPaidNow = paidNow.trim() === "" ? 0 : Number(paidNow);
  const partyDueAmount = Math.round(Math.max(0, balanceDue - (Number.isFinite(parsedPaidNow) ? parsedPaidNow : 0)) * 100) / 100;
  const partyPaidNowInvalid = payMode === "due" && canManagePartyDue
    && (!Number.isFinite(parsedPaidNow) || parsedPaidNow < 0 || parsedPaidNow > balanceDue);
  const cashSuggestions = [
    { label: "Exact", amount: baseBalanceDue },
    { label: "+100", amount: Math.ceil(baseBalanceDue / 100) * 100 },
    { label: "+500", amount: Math.ceil(baseBalanceDue / 500) * 500 },
    { label: "+1000", amount: Math.ceil(baseBalanceDue / 1000) * 1000 },
  ].filter((option, index, options) => options.findIndex(item => item.amount === option.amount) === index);

  useEffect(() => {
    if (!billingDetail) return undefined;
    const handleKeyDown = event => {
      if (event.key === "Escape") setBillingDetail(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [billingDetail]);

  useEffect(() => {
    const running = orderMode === "dine_in"
      ? orders.filter(o => Number(o.table) === Number(activeTable) && isOpenDineIn(o))
      : [];
    setRunningOrders(running);
  }, [orders, orderMode, activeTable]);

  const setQty = (id, q) => {
    haptic(5);
    // String se decimal support karne ke liye safely parse karo
    const parsed = q === "" || q === "." ? 0 : parseFloat(q);
    const finalQty = isNaN(parsed) ? 0 : Math.round(parsed * 100) / 100;
    setCart(prev => { 
      const next = { ...prev }; 
      if (finalQty <= 0) delete next[id]; 
      else next[id] = finalQty; 
      return next; 
    });
  };

  const addMenuItem = (item) => {
    const variants = item.variants && typeof item.variants === "object" ? Object.keys(item.variants) : [];
    if (variants.length || (Array.isArray(item.addons) && item.addons.length)) {
      setCustomizing({
        itemId: item.id,
        cartId: null,
        portion: item.portion || variants[0] || "",
        selectedAddons: [],
        selectedKitchenNotes: [],
        kitchenFreeText: "",
      });
      return;
    }
    const lineId = makeBillingLineKey(item.id, item.portion || "", [], "");
    setQty(lineId, (cart[lineId] || 0) + 1);
  };

  const addUpsellSuggestion = item => {
    const lineId = makeBillingLineKey(item.id, upsellDefaultPortion(item), [], "");
    setQty(lineId, (Number(cart[lineId]) || 0) + 1);
  };

  const changeMenuQuantity = (item, delta) => {
    const matches = Object.entries(cart)
      .filter(([lineId]) => readBillingLineKey(lineId).itemId === item.id)
      .sort(([a], [b]) => a.localeCompare(b));
    if (delta > 0) {
      addMenuItem(item);
      return;
    }
    if (matches.length) {
      const [lineId, quantity] = matches[matches.length - 1];
      setQty(lineId, quantity - 1);
    }
  };

  const customizeCartItem = (lineId) => {
    const line = readBillingLineKey(lineId);
    const item = resolveItem(lineId);
    if (!item) return;
    const kitchenNote = formatItemKitchenNotes({
      kitchenNote: line.kitchenNote || item.kitchenNote || "",
      note: itemNotes[lineId] ?? itemNotes[line.itemId] ?? item.note ?? "",
    });
    const noteParts = kitchenNote.split(/\s*·\s*/).map(value => value.trim()).filter(Boolean);
    const selectedKitchenNotes = BILLING_KITCHEN_NOTE_PRESETS.filter(value => noteParts.some(part => part.toLowerCase() === value.toLowerCase()));
    setCustomizing({
      itemId: line.itemId,
      cartId: lineId,
      portion: line.portion || item.portion || "",
      selectedAddons: line.selectedAddons.length ? line.selectedAddons : (item.selectedAddons || []),
      selectedKitchenNotes,
      kitchenFreeText: noteParts.filter(value => !selectedKitchenNotes.some(preset => preset.toLowerCase() === value.toLowerCase())).join(" · "),
    });
  };

  const applyCustomization = () => {
    if (!customizing) return;
    const item = menu.find(entry => entry.id === customizing.itemId) || resolveItem(customizing.cartId);
    if (!item) return;
    const portion = customizing.portion || "";
    const configuredAddons = Array.isArray(item.addons) ? item.addons : [];
    const priorAddons = Array.isArray(customizing.selectedAddons) ? customizing.selectedAddons : [];
    const addonChoices = [...configuredAddons];
    priorAddons.forEach(addon => {
      if (!addonChoices.some(choice => choice.name === addon.name)) addonChoices.push(addon);
    });
    const selectedAddons = addonChoices
      .filter(addon => priorAddons.some(selected => selected.name === addon.name))
      .map(addon => ({ name: String(addon.name || ""), price: Number(addon.price) || 0 }));
    const kitchenNote = formatItemKitchenNotes({
      selectedKitchenNotes: customizing.selectedKitchenNotes || [],
      kitchenNote: String(customizing.kitchenFreeText || "").trim(),
    });
    const nextKey = makeBillingLineKey(customizing.itemId, portion, selectedAddons, kitchenNote);
    setCart(previous => {
      const next = { ...previous };
      const priorQuantity = customizing.cartId ? Number(next[customizing.cartId]) || 0 : 0;
      if (customizing.cartId) delete next[customizing.cartId];
      next[nextKey] = (Number(next[nextKey]) || 0) + (customizing.cartId ? priorQuantity : 1);
      return next;
    });
    if (customizing.cartId && itemNotes[customizing.cartId]) {
      setItemNotes(previous => {
        const next = { ...previous };
        delete next[customizing.cartId];
        return next;
      });
    }
    if (!kitchenNote && customizing.itemId && itemNotes[customizing.itemId]) {
      setItemNotes(previous => {
        const next = { ...previous };
        delete next[customizing.itemId];
        return next;
      });
    }
    setCustomizing(null);
  };

  const applyCartChanges = async ({ partySettlement = null } = {}) => {
    if (!existingOrder) throw new Error("No existing order to update");
    const existing = existingOrder.items || [];
    const oldQty = {}, oldFirst = {};
    existing.forEach(it => {
      const lineId = getOrderLineKey(it);
      oldQty[lineId] = (oldQty[lineId] || 0) + it.qty;
      if (!oldFirst[lineId]) oldFirst[lineId] = it;
    });
    const nextKotNo = Math.max(1, ...(existingOrder.kots || []).map(k => k.kotNumber || 1)) + 1;

    const finalItems = [];
    const newKotItems = [];
    Object.entries(cart).forEach(([id, qty]) => {
      const q = Number(qty) || 0;
      if (q <= 0) return;
      const ex = oldFirst[id];
      const prev = oldQty[id] || 0;
      const nextItem = buildOrderItem(id, q, ex?.kotNumber || nextKotNo);
      if (!nextItem) return;
      finalItems.push(nextItem);
      if (q > prev) newKotItems.push({ ...nextItem, qty: q - prev, kotNumber: nextKotNo });
    });
    if (finalItems.length === 0) throw new Error("Bill me kam se kam 1 item hona chahiye");

    const removedItems = Object.keys(oldQty)
      .filter(id => (Number(cart[id]) || 0) < oldQty[id])
      .map(id => ({ ...oldFirst[id], qty: oldQty[id] - (Number(cart[id]) || 0) }));

    const sub = calcBillTotals({ items: finalItems }).subTotal;
    const d = Math.round((sub * discount) / 100);
    const totals = calcBillTotals({
      items: finalItems,
      discount: d,
      gstPct: gstRate,
      advanceReceived,
      postTaxDiscount: cashDiscount,
    });
    const g = Math.round((totals.cgst + totals.sgst) * 100) / 100;
    const finalTotal = totals.total;
    const partyPaymentTotals = partySettlement
      ? calcBillTotals({
        items: finalItems,
        discount: d,
        gstPct: gstRate,
        advanceReceived: totals.advance + partySettlement.paidNow,
        postTaxDiscount: cashDiscount,
        settleDiscount: partySettlement.settleDiscount || 0,
      })
      : totals;
    const paymentStatus = partyPaymentTotals.balance === 0
      ? "paid"
      : partyPaymentTotals.advance > 0 ? "partial" : payMode === "due" ? "due" : existingOrder.paymentStatus || "pending";
    const paymentMode = payMode === "due" ? existingOrder.payment || "cash" : payMode;

    /*P9*/ if (removedItems.length) {
      let why = "";
      if (!isOwner) {
        why = (window.prompt("Item hata rahe ho - reason likho (zaroori):", "") || "").trim();
        if (!why) throw new Error("Item hatane ka reason zaroori hai");
      }
      logAudit("items_removed", { orderId: existingOrder.id, table: existingOrder.table || "", reason: why, items: removedItems.map(i => i.qty + "x " + i.name).join(", ") });
    }

    const extra = {};
    if (newKotItems.length || removedItems.length) {
      const baseKots = existingOrder.kots?.length ? existingOrder.kots : [{ id: uid("kot"), kotNumber: 1, items: existing, createdAt: existingOrder.createdAt, status: existingOrder.status }];
      const editKot = { id: uid("kot"), kotNumber: nextKotNo, items: newKotItems, removedItems, createdAt: Date.now(), status: "new", isRunning: true, isEdit: true };
      extra.kots = [...baseKots, editKot];
      if (newKotItems.length) { extra.status = "new"; extra.lastKotAt = Date.now(); }
    }
    let partyDueResult = null;
    const partyReversalEntryId = partySettlement ? newPartyLedgerEntryId(db) : "";
    const partyDueEntryId = partySettlement ? newPartyLedgerEntryId(db) : "";
    await runTransaction(db, async (tx) => {
      const oref = doc(db, "orders", existingOrder.id);
      const osnap = await tx.get(oref);
      assertEditable(osnap.exists() ? osnap.data() : null, existingOrder, isOwner);
      const liveOrder = osnap.data();
      const now = Date.now();
      let partyFields = {};
      if (partySettlement) {
        const collectedNow = partySettlement.paidNow;
        const newTenders = partySettlement.tenders || {
          cash: partySettlement.mode === "cash" ? collectedNow : 0,
          online: partySettlement.mode === "upi" ? collectedNow : 0,
          card: partySettlement.mode === "card" ? collectedNow : 0,
        };
        const paymentEntries = [
          { amount: Number(newTenders.cash) || 0, mode: "cash" },
          { amount: Number(newTenders.online) || 0, mode: "upi" },
          { amount: Number(newTenders.card) || 0, mode: "card" },
        ].filter(payment => payment.amount > 0);
        partyDueResult = await applyPartyDueInTransaction(tx, {
          db,
          liveOrder,
          orderId: existingOrder.id,
          partyId: partySettlement.partyId,
          dueAmount: partySettlement.dueAmount,
          billNo: existingOrder.billNo || existingOrder.id.slice(1, 9).toUpperCase(),
          createdBy: auth.currentUser?.uid || "",
          createdAt: now,
          reversalEntryId: partyReversalEntryId,
          dueEntryId: partyDueEntryId,
          payments: paymentEntries,
        });
        const priorPaid = Math.max(0, Number(liveOrder.amountPaid ?? liveOrder.advanceReceived) || 0);
        const previousSplit = liveOrder.duePaymentSplit || (
          liveOrder.paymentStatus === "due" || liveOrder.paymentStatus === "partial"
            ? liveOrder.paymentSplit
            : null
        );
        const previousMode = String(liveOrder.duePaymentMode || liveOrder.payment || "cash").toLowerCase();
        const previousTenders = previousSplit ? {
          cash: Number(previousSplit.cash) || 0,
          online: Number(previousSplit.online) || 0,
          card: Number(previousSplit.card) || 0,
        } : {
          cash: previousMode === "cash" ? priorPaid : 0,
          online: previousMode === "upi" ? priorPaid : 0,
          card: previousMode === "card" ? priorPaid : 0,
        };
        const extraAdvance = Math.max(0, totals.advance - priorPaid);
        const extraMode = previousMode === "upi" ? "online" : previousMode;
        const receivedByMode = {
          cash: previousTenders.cash + (extraMode === "cash" ? extraAdvance : 0) + (Number(newTenders.cash) || 0),
          online: previousTenders.online + (extraMode === "online" ? extraAdvance : 0) + (Number(newTenders.online) || 0),
          card: previousTenders.card + (extraMode === "card" ? extraAdvance : 0) + (Number(newTenders.card) || 0),
        };
        const paymentEvents = Array.isArray(liveOrder.partyPaymentEvents) ? [...liveOrder.partyPaymentEvents] : [];
        if (extraAdvance > 0) paymentEvents.push({ amount: extraAdvance, mode: previousMode === "upi" ? "upi" : previousMode === "card" ? "card" : "cash", createdAt: now });
        if (Number(newTenders.cash) > 0) paymentEvents.push({ amount: Number(newTenders.cash), mode: "cash", createdAt: now });
        if (Number(newTenders.online) > 0) paymentEvents.push({ amount: Number(newTenders.online), mode: "upi", createdAt: now });
        if (Number(newTenders.card) > 0) paymentEvents.push({ amount: Number(newTenders.card), mode: "card", createdAt: now });
        const paidFields = partySettlement.dueAmount === 0
          ? buildPaidPatch(liveOrder, liveOrder.payment || partySettlement.mode, waiterName)
          : {};
        partyFields = {
          partyId: partySettlement.partyId,
          partyName: selectedParty?.name || custName.trim(),
          partyDueLedgerId: partyDueResult.partyDueLedgerId,
          partyPreviousDue: partyDueResult.previousDue,
          partyTotalDue: partyDueResult.totalDue,
          paidNow: collectedNow,
          dueAmount: partySettlement.dueAmount,
          amountPaid: priorPaid + extraAdvance,
          advanceReceived: priorPaid + extraAdvance,
          settlementAmount: (Number(liveOrder.settlementAmount) || 0) + collectedNow,
          settlementPaymentMode: partySettlement.mode,
          settledFromDue: true,
          duePaymentMode: partySettlement.mode,
          duePaymentSplit: receivedByMode,
          dueAt: now,
          partyPaymentEvents: paymentEvents,
          status: partyPaymentTotals.balance > 0 ? "served" : liveOrder.status,
          ...paidFields,
        };
      }
      tx.update(oref, {
        items: finalItems,
        subtotal: sub,
        billDiscountPct: discount,
        billDiscount: d,
        discountReason: discount > 0 ? discountReason : "",
        gstRate,
        gstAmount: g,
        finalTotal: partyPaymentTotals.total,
        payment: paymentMode,
        cashDiscount: Number(cashDiscount || 0),
        ...(partySettlement ? { settleDiscount: partySettlement.settleDiscount || 0 } : {}),
        advanceReceived: partyPaymentTotals.advance,
        amountPaid: partyPaymentTotals.advance,
        amountDue: partySettlement ? partySettlement.dueAmount : totals.balance,
        paymentStatus: partySettlement
          ? partySettlement.dueAmount > 0 ? (partyPaymentTotals.advance > 0 ? "partial" : "due") : "paid"
          : paymentStatus,
        paid: partySettlement ? partySettlement.dueAmount === 0 : totals.balance === 0,
        paymentSplit: partySettlement ? null : payMode === "due" ? existingOrder.paymentSplit || null : payMode === "split" ? {
          cash: Math.min(finalTotal, totals.advance + splitAmounts.cash),
          online: splitAmounts.online,
        } : null,
        ...(!partySettlement && payMode !== "due" ? {
          cashAmount: payMode === "split" ? Math.min(finalTotal, totals.advance + splitAmounts.cash) : null,
          upiAmount: payMode === "split" ? splitAmounts.online : null,
        } : {}),
        customer: { ...(liveOrder.customer || {}), name: custName || "Walk-in", phone: custPhone || "", address: custAddress || "" },
        ...(orderMode !== "dine_in" ? {
          deliveryZone: deliveryZone === "Other" ? deliveryZoneOther.trim() || "Other" : deliveryZone || (orderMode === "takeaway" ? "Self-Pickup" : ""),
          deliveryStatus,
          riderName: riderName.trim(),
        } : {}),
        partyId: partyId || "",
        partyName: partyId ? (selectedParty?.name || custName.trim()) : "",
        waiter: selectedWaiter || liveOrder.waiter || "",
        billEditedAt: now,
        ...partyFields,
        ...extra,
      });
    });
    logAudit("order_edited", {
      orderId: existingOrder.id,
      table: existingOrder.table || "",
      beforeItems: existing,
      afterItems: finalItems,
      beforeFinalTotal: Number(existingOrder.finalTotal) || 0,
      afterFinalTotal: partyPaymentTotals.total,
      beforeDiscount: Number(existingOrder.billDiscountPct ?? existingOrder.discount ?? 0) || 0,
      afterDiscount: Number(discount) || 0,
      beforePaymentMode: existingOrder.payment || "",
      afterPaymentMode: paymentMode,
      beforePaymentStatus: existingOrder.paymentStatus || "",
      afterPaymentStatus: partyPaymentTotals.balance === 0 ? "paid" : paymentStatus,
      exactDiff: {
        itemsChanged: JSON.stringify(existing) !== JSON.stringify(finalItems),
        finalTotalChanged: (Number(existingOrder.finalTotal) || 0) !== partyPaymentTotals.total,
        discountChanged: (Number(existingOrder.billDiscountPct ?? existingOrder.discount ?? 0) || 0) !== (Number(discount) || 0),
        paymentModeChanged: (existingOrder.payment || "") !== paymentMode,
      },
    });
    if (partySettlement) {
      logAudit("party_due_recorded", {
        orderId: existingOrder.id,
        partyId: partySettlement.partyId,
        amount: partySettlement.dueAmount,
        paidNow: partySettlement.paidNow,
        balance: partyDueResult?.totalDue || 0,
      });
      if (partySettlement.paidNow > 0) {
        logAudit("party_payment_received", {
          orderId: existingOrder.id,
          partyId: partySettlement.partyId,
          amount: partySettlement.paidNow,
          mode: partySettlement.mode,
        });
      }
    }
    if (newKotItems.length) printKOT({ ...existingOrder, items: newKotItems, kots: [] });
    /*P8*/ if (removedItems.length) printKOT({ ...existingOrder, items: removedItems.map((i) => ({ ...i, name: "CANCEL >> " + i.name })), kots: [] });
    return {
      finalItems,
      sub,
      discAmt: d,
      gstAmt: g,
      cashDiscount: Number(cashDiscount || 0),
      finalTotal: partyPaymentTotals.total,
      totals: partySettlement ? partyPaymentTotals : totals,
      preSettlementTotals: totals,
      partyDue: partyDueResult,
    };
  };

  const handlePlaceOrder = async (requestedMode) => {
    const mode = ["cash", "upi", "card", "due", "split"].includes(requestedMode) ? requestedMode : payMode;
    if (cartItems.length === 0 || lockRef.current) return;
    if (advanceInvalid) { toast("Advance total se zyada hai ya valid number nahi hai", "warning"); return; }
    if (mode === "due" && canManagePartyDue && !partyId) {
      setPartyDropdownOpen(true);
      toast("Due save karne se pehle party chuno", "warning");
      return;
    }
    if (mode === "due" && canManagePartyDue && partyPaidNowInvalid) {
      toast("Paid now bill balance se zyada ya invalid hai", "warning");
      return;
    }
    if (!existingOrder && !addMoreMode && activeTable !== "parcel") {
      const busy = orders.some(o => isOpenDineIn(o) && Number(o.table) === Number(activeTable));
      if (busy) { toast("Table " + activeTable + " par order chalu hai - 'Add to Running' use karo", "warning"); return; }
    }
    if (isBrowserOffline() && (existingOrder || (mode === "due" && canManagePartyDue))) {
      toast("Editing, settling, or adding to an existing order needs an internet connection.", "warning");
      return;
    }
    lockRef.current = true;
    if (existingOrder && addMoreMode) {
      setPlacing(true);
      try {
        const base = existingOrder;
        const baseKots = base.kots?.length ? base.kots : [{ id: uid("kot"), kotNumber: 1, items: base.items || [], createdAt: base.createdAt, status: base.status }];
        const nextNo = Math.max(1, ...baseKots.map(k => k.kotNumber || 1)) + 1;
        const newItems = cartItems.map(([id, qty]) => buildOrderItem(id, qty, nextNo)).filter(Boolean);
        const addedTotal = Math.round(newItems.reduce((s, it) => s + it.price * it.qty, 0));
        const runKot = { id: uid("kot"), kotNumber: nextNo, items: newItems, createdAt: Date.now(), status: "new", isRunning: true };
        await runTransaction(db, async (tx) => {
          const oref = doc(db, "orders", base.id);
          const osnap = await tx.get(oref);
          if (!osnap.exists()) throw new Error("Order ab maujood nahi hai");
          const live = osnap.data();
          if (live.paid) throw new Error("Order paid ho chuka hai - items add nahi ho sakte");
          if (live.status === "cancelled") throw new Error("Order cancelled hai");
          const hasOutstandingDue = live.paymentStatus === "partial" || live.paymentStatus === "due";
          const addedNetTotal = addedTotals(live, addedTotal).finalTotal - (Number(live.finalTotal) || 0);
          const liveKots = live.kots && live.kots.length ? live.kots : baseKots;
          const mergedItems = [...(live.items || [])].map(it => ({ ...it }));
          newItems.forEach(newItem => {
            const existing = mergedItems.find(i => getOrderLineKey(i) === getOrderLineKey(newItem)
              && Number(i.price) === Number(newItem.price)
              && Number(i.basePrice) === Number(newItem.basePrice));
            if (existing) existing.qty += newItem.qty;
            else mergedItems.push(newItem);
          });
          tx.update(oref, {
            kots: [...liveKots, runKot],
            items: mergedItems,
            status: "new",
            ...addedTotals(live, addedTotal),
            ...(hasOutstandingDue ? {
              amountDue: (Number(live.amountDue ?? live.dueAmount) || 0) + addedNetTotal,
              dueAmount: (Number(live.dueAmount ?? live.amountDue) || 0) + addedNetTotal,
            } : {}),
            subtotal: (Number(live.subtotal) || 0) + addedTotal,
            paid: false,
            paymentStatus: hasOutstandingDue ? live.paymentStatus : "pending",
            lastKotAt: Date.now(),
          });
        });
        printKOT({ ...base, items: newItems, kots: [runKot], isAddonKot: true });
        haptic(30);
        toast(`KOT #${nextNo} added & printing`, "success");
        setCart({});
        onBack();
      } catch (e) {
        if (e.message === "REFRESH_NEEDED" || e.message.includes("badal diya")) {
          toast("Order update ho gaya tha, please wapas table par click karein.", "warning");
          onBack();
        } else {
          toast(e.message, "error");
        }
      } finally { lockRef.current = false; setPlacing(false); }
      return;
    }
    setPlacing(true);
    try {
      const items = cartItems.map(([id, qty]) => buildOrderItem(id, qty, 1)).filter(Boolean);
      const orderId = uid("o");
      const sub = billTotals.subTotal;
      const d = Math.round((sub * discount) / 100);
      const g = Math.round((billTotals.cgst + billTotals.sgst) * 100) / 100;
      const finalTotal = billTotals.total;
      const isDineIn = orderMode === "dine_in";
      const newPartyDue = mode === "due" && canManagePartyDue
        ? calculatePartyDue(billTotals.balance, parsedPaidNow)
        : null;
      const newPartyTotals = newPartyDue
        ? calcBillTotals({
          items,
          discount: d,
          gstPct: gstRate,
          postTaxDiscount: cashDiscount,
          advanceReceived: billTotals.advance + newPartyDue.paidNow,
        })
        : billTotals;
      let partyDueResult = null;
      const orderCreatedAt = Date.now();
      const order = {
        id: orderId,
        table: isDineIn ? activeTable : "",
        orderType: isDineIn ? "dine_in" : "parcel",
        ...(cabinRateApplies ? {
          cabinPricingApplied: true,
          cabinPricingLabel: activeCabinLabel,
          cabinPricingSnapshot: { ...cabinPricing, table: Number(tableNumber) },
        } : {}),
        ...(isDineIn ? { guests: guestCount } : {}),
        ...(isDineIn ? {} : { fulfillmentMode: orderMode }),
        ...(isDineIn ? {} : {
          deliveryZone: deliveryZone === "Other" ? deliveryZoneOther.trim() || "Other" : deliveryZone || (orderMode === "takeaway" ? "Self-Pickup" : ""),
          deliveryStatus,
          riderName: riderName.trim(),
        }),
        customer: {
          name: custName || "Walk-in",
          phone: custPhone || "",
          address: orderMode === "takeaway" ? "TAKEAWAY (At Table)" : orderMode === "delivery" ? custAddress : "",
        },
        ...(partyId ? { partyId, partyName: selectedParty?.name || custName.trim() } : {}),
        cashDiscount: Number(cashDiscount || 0),
        paymentSplit: mode === "split" ? {
          cash: Math.min(finalTotal, newPartyTotals.advance + splitAmounts.cash),
          online: splitAmounts.online,
        } : null,
        ...(mode === "split" ? {
          cashAmount: Math.min(finalTotal, newPartyTotals.advance + splitAmounts.cash),
          upiAmount: splitAmounts.online,
        } : {}),
        items,
        waiter: selectedWaiter || waiterName || "Staff",
        kots: [{ id: uid("kot"), kotNumber: 1, items, createdAt: Date.now(), status: "new", isRunning: false }],
        status: "new",
        paid: newPartyDue ? newPartyDue.dueAmount === 0 : billTotals.balance === 0,
        subtotal: sub,
        billDiscountPct: discount,
        billDiscount: d,
        discountReason: discount > 0 ? discountReason : "",
        gstRate,
        gstAmount: g,
        finalTotal,
        advanceReceived: newPartyTotals.advance,
        amountPaid: newPartyTotals.advance,
        amountDue: newPartyDue ? newPartyDue.dueAmount : billTotals.balance,
        paymentStatus: newPartyDue
          ? newPartyDue.dueAmount === 0 ? "paid" : newPartyTotals.advance > 0 ? "partial" : "due"
          : billTotals.balance === 0 ? "paid" : billTotals.advance > 0 ? "partial" : "pending",
        payment: newPartyDue ? paidNowMode : mode,
        ...(newPartyDue ? {
          dueAmount: newPartyDue.dueAmount,
          paidNow: newPartyDue.paidNow,
          duePaymentMode: paidNowMode,
          dueAt: Date.now(),
          partyPaymentEvents: newPartyTotals.advance > 0
            ? [{ amount: newPartyTotals.advance, mode: paidNowMode, createdAt: orderCreatedAt }]
            : [],
          duePaymentSplit: {
            cash: paidNowMode === "cash" ? newPartyTotals.advance : 0,
            online: paidNowMode === "upi" ? newPartyTotals.advance : 0,
            card: paidNowMode === "card" ? newPartyTotals.advance : 0,
          },
          settledFromDue: newPartyDue.dueAmount === 0,
        } : {}),
        createdAt: orderCreatedAt,
        createdBy: auth.currentUser?.uid,
      };
      const newPartyReversalEntryId = newPartyDue ? newPartyLedgerEntryId(db) : "";
      const newPartyDueEntryId = newPartyDue ? newPartyLedgerEntryId(db) : "";
      if (isBrowserOffline()) {
        void setDoc(doc(db, "orders", orderId), order).catch(error => {
          console.error("Offline order sync failed:", error);
          toast(`Order sync failed: ${error.message || "permission or network error"}`, "error");
        });
      } else {
        await runTransaction(db, async (tx) => {
          const ref = doc(db, "orders", orderId);
          const snap = await tx.get(ref);
          if (!snap.exists()) {
            if (newPartyDue) {
              partyDueResult = await applyPartyDueInTransaction(tx, {
                db,
                liveOrder: {},
                orderId,
                partyId,
                dueAmount: newPartyDue.dueAmount,
                billNo: orderId.slice(1, 9).toUpperCase(),
                createdBy: auth.currentUser?.uid || "",
                createdAt: order.createdAt,
                reversalEntryId: newPartyReversalEntryId,
                dueEntryId: newPartyDueEntryId,
                payments: newPartyTotals.advance > 0
                  ? [{ amount: newPartyTotals.advance, mode: paidNowMode }]
                  : [],
              });
              order.partyDueLedgerId = partyDueResult.partyDueLedgerId;
              order.partyPreviousDue = partyDueResult.previousDue;
              order.partyTotalDue = partyDueResult.totalDue;
            }
            tx.set(ref, order);
          } else {
            throw new Error("Ye order pehle se hai, dobara create nahi hoga.");
          }
        });
      }
      if (setOrders) setOrders(prev => prev.some(x => x.id === order.id) ? prev : [...prev, order]);
      printKOT(order);
      if (!newPartyDue && billTotals.balance === 0) {
        printBill(order);
        logAudit("paid", { orderId, total: finalTotal, mode });
        if (onPaidSuccess) onPaidSuccess();
        if (onOfferWhatsAppBill) onOfferWhatsAppBill(order);
      }
      if (newPartyDue) {
        printBill(order, {
          partyDue: {
            previousDue: partyDueResult?.previousDue || 0,
            thisBillDue: newPartyDue.dueAmount,
            totalDue: partyDueResult?.totalDue || newPartyDue.dueAmount,
          },
        });
        logAudit("party_due_recorded", {
          orderId,
          partyId,
          amount: newPartyDue.dueAmount,
          paidNow: newPartyDue.paidNow,
          balance: partyDueResult?.totalDue || newPartyDue.dueAmount,
        });
        if (newPartyTotals.advance > 0) {
          logAudit("party_payment_received", {
            orderId,
            partyId,
            amount: newPartyTotals.advance,
            mode: paidNowMode,
          });
        }
      }
      try { localStorage.removeItem(`staff_draft_${table}`); } catch (e) {}
      haptic(30);
      toast("Order placed! KOT printing", "success");
      onBack();
    } catch (e) {
        if (e.message === "REFRESH_NEEDED" || e.message.includes("badal diya")) {
          toast("Order update ho gaya tha, please wapas table par click karein.", "warning");
          onBack();
        } else {
          toast(e.message, "error");
        }
      } finally { lockRef.current = false; setPlacing(false); }
  };

  const handleSaveBill = async () => {
    if (existingOrder && existingOrder.paid) { toast("Order paid ho chuka hai - edit nahi ho sakta", "warning"); return; }
    if (!existingOrder || addMoreMode || placing) return;
    if (advanceInvalid) { toast("Advance total se zyada hai ya valid number nahi hai", "warning"); return; }
    if (isBrowserOffline()) { toast("Saving bill changes needs an internet connection.", "warning"); return; }
    if (payMode === "due" && canManagePartyDue) {
      await handlePaidPrint();
      return;
    }
    setPlacing(true);
    try { await applyCartChanges(); toast("Bill saved", "success"); onBack(); }
    catch (e) { toast(e.message, "error"); } finally { setPlacing(false); }
  };

  const handlePaidPrint = async (mode = payMode) => {
    if (!existingOrder || addMoreMode || placing) return;
    if (existingOrder.paid && balanceDue === 0) {
      printBill(existingOrder);
      if (onPaidSuccess) onPaidSuccess();
      onBack();
      return;
    }
    if (existingOrder.partyId && !canManagePartyDue) {
      toast("Party bill settle karne ke liye cashier ya manager se bolo", "warning");
      return;
    }
    if (advanceInvalid) { toast("Advance total se zyada hai ya valid number nahi hai", "warning"); return; }
    if (mode === "due" && canManagePartyDue && !partyId) {
      setPartyDropdownOpen(true);
      toast("Due save karne se pehle party chuno", "warning");
      return;
    }
    if (mode === "due" && canManagePartyDue && partyPaidNowInvalid) {
      toast("Paid now bill balance se zyada ya invalid hai", "warning");
      return;
    }
    if (mode === "cash" && cashInvalid) {
      toast(`Cash received ${inr(baseBalanceDue)} se kam nahi ho sakta`, "warning");
      return;
    }
    if (isBrowserOffline()) { toast("Settling or editing an existing bill needs an internet connection.", "warning"); return; }
    if (lockRef.current) return;
    lockRef.current = true;
    setPlacing(true);
    try {
      if (mode === "due" && canManagePartyDue) {
        const dueBreakdown = calculatePartyDue(balanceDue, parsedPaidNow);
        const applied = await applyCartChanges({
          partySettlement: {
            partyId,
            paidNow: dueBreakdown.paidNow,
            dueAmount: dueBreakdown.dueAmount,
            mode: paidNowMode,
          },
        });
        const partyDue = {
          previousDue: applied.partyDue?.previousDue || 0,
          thisBillDue: dueBreakdown.dueAmount,
          totalDue: applied.partyDue?.totalDue || dueBreakdown.dueAmount,
        };
        printAppliedBill(
          applied,
          paidNowMode,
          applied.totals.advance,
          dueBreakdown.dueAmount === 0,
          0,
          applied.finalTotal,
          partyDue,
        );
        if (dueBreakdown.dueAmount === 0 && onPaidSuccess) onPaidSuccess();
        toast(dueBreakdown.dueAmount > 0 ? "Party due save ho gaya" : "Payment received! Bill printing", "success");
        onBack();
        return;
      }
      if (mode === "due") {
        if (cartItems.length === 0) { toast("Bill me kam se kam 1 item hona chahiye", "warning"); setPlacing(false); return; }
        const applied = await applyCartChanges();
        const received = partialPayment(applied.totals.balance, splitCash, partialOnline);
        const totalPaid = calcBillTotals({
          items: applied.finalItems,
          discount: applied.discAmt,
          gstPct: gstRate,
          postTaxDiscount: applied.cashDiscount,
          advanceReceived: applied.totals.advance + received.received,
        });
        const previousPaid = Number(existingOrder.amountPaid ?? existingOrder.advanceReceived) || 0;
        const previousSplit = existingOrder.duePaymentSplit
          || ((existingOrder.paymentStatus === "due" || existingOrder.paymentStatus === "partial") ? existingOrder.paymentSplit : null);
        const previousTenders = previousSplit ? {
          cash: Number(previousSplit.cash) || 0,
          online: Number(previousSplit.online) || 0,
          card: Number(previousSplit.card) || 0,
        } : {
          cash: existingOrder.payment === "cash" ? previousPaid : 0,
          online: existingOrder.payment === "upi" ? previousPaid : 0,
          card: existingOrder.payment === "card" ? previousPaid : 0,
        };
        const extraAdvance = Math.max(0, applied.totals.advance - previousPaid);
        const previousMode = String(existingOrder.payment || "cash").toLowerCase();
        const duePaymentSplit = {
          cash: previousTenders.cash + (previousMode === "cash" ? extraAdvance : 0) + received.cash,
          online: previousTenders.online + (previousMode === "upi" ? extraAdvance : 0) + received.online,
          card: previousTenders.card + (previousMode === "card" ? extraAdvance : 0),
        };
        const partialMode = received.cash > 0 && received.online > 0
          ? "split" : received.cash > 0 ? "cash" : received.online > 0 ? "upi" : previousMode;
        const newSettlementAmount = extraAdvance + received.received;

        if (totalPaid.balance === 0) {
          const paidPatch = buildPaidPatch(existingOrder, existingOrder.payment || "cash", waiterName);
          await runTransaction(db, async tx => {
            const orderRef = doc(db, "orders", existingOrder.id);
            const orderSnap = await tx.get(orderRef);
            if (!orderSnap.exists()) throw new Error("Bill ab maujood nahi hai.");
            const live = orderSnap.data();
            if (live.paid || live.paymentStatus === "paid") throw new Error("Yeh bill pehle hi paid ho chuka hai.");
            const originalPaid = Math.max(0, Number(live.amountPaid ?? live.advanceReceived) || 0);
            tx.update(orderRef, {
              ...paidPatch,
              payment: live.payment || existingOrder.payment || "cash",
              paymentStatus: "paid",
              advanceReceived: Number(live.advanceReceived ?? originalPaid),
              amountPaid: originalPaid,
              amountDue: 0,
              dueAmount: 0,
              duePaymentSplit,
              settledFromDue: true,
              settlementAmount: (Number(live.settlementAmount) || 0) + newSettlementAmount,
              settlementPaymentMode: partialMode,
            });
          });
          printAppliedBill(applied, partialMode, totalPaid.advance, true);
          logAudit("paid", { orderId: existingOrder.id, total: applied.finalTotal, mode: partialMode });
          if (onPaidSuccess) onPaidSuccess();
          if (onOfferWhatsAppBill) {
            onOfferWhatsAppBill({
              ...existingOrder,
              orderType: orderMode === "dine_in" ? "dine_in" : "parcel",
              fulfillmentMode: orderMode !== "dine_in" ? orderMode : existingOrder.fulfillmentMode,
              items: applied.finalItems,
              subtotal: applied.sub,
              billDiscount: applied.discAmt,
              cashDiscount: applied.cashDiscount,
              gstAmount: applied.gstAmt,
              finalTotal: applied.finalTotal,
              payment: partialMode,
              customer: {
                ...(existingOrder.customer || {}),
                name: custName || existingOrder.customer?.name || "",
                phone: custPhone || existingOrder.customer?.phone || existingOrder.duePhone || "",
              },
            });
          }
          toast("Payment received! Bill printing", "success");
        } else {
          const dn = dueCustomerName.trim();
          const dp = dueCustomerPhone.replace(/\D/g, "");
          if (!dn) { toast("Due ke liye naam likhna zaroori hai", "warning"); setPlacing(false); return; }
          if (dp.length < 10) { toast("Sahi 10 digit phone zaroori hai", "warning"); setPlacing(false); return; }
          await runTransaction(db, async tx => {
            const orderRef = doc(db, "orders", existingOrder.id);
            const orderSnap = await tx.get(orderRef);
            if (!orderSnap.exists()) throw new Error("Bill ab maujood nahi hai.");
            const live = orderSnap.data();
            if (live.paid || live.paymentStatus === "paid") throw new Error("Yeh bill pehle hi paid ho chuka hai.");
            const originalPaid = Math.max(0, Number(live.amountPaid ?? live.advanceReceived) || 0);
            tx.update(orderRef, {
              payment: live.payment || existingOrder.payment || "cash",
              duePaymentMode: live.duePaymentMode || live.payment || existingOrder.payment || "cash",
              duePaymentSplit,
              amountPaid: originalPaid,
              amountDue: totalPaid.balance,
              dueAmount: totalPaid.balance,
              advanceReceived: Number(live.advanceReceived ?? originalPaid),
              paid: false,
              paymentStatus: originalPaid + (Number(live.settlementAmount) || 0) + newSettlementAmount > 0 ? "partial" : "due",
              status: "served",
              dueName: dn.trim(),
              duePhone: dp,
              customer: { ...(live.customer || {}), name: dn.trim(), phone: dp },
              dueAt: live.dueAt || Date.now(),
              settlementAmount: (Number(live.settlementAmount) || 0) + newSettlementAmount,
              ...(newSettlementAmount > 0 ? { settlementPaymentMode: partialMode } : {}),
            });
          });
          printAppliedBill(applied, received.received > 0 ? partialMode : "due", totalPaid.advance);
          logAudit("due_created", { orderId: existingOrder.id, total: applied.finalTotal, amountPaid: totalPaid.advance, amountDue: totalPaid.balance, name: dn.trim() });
          toast("Due me save ho gaya", "success");
        }
        onBack();
        return;
      }
      const settlementPartyId = partyId || existingOrder.partyId || "";
      const settlementAmount = balanceDue;
      const settlementTenders = mode === "cash"
        ? { cash: settlementAmount, online: 0, card: 0 }
        : mode === "upi"
          ? { cash: 0, online: settlementAmount, card: 0 }
          : mode === "card"
            ? { cash: 0, online: 0, card: settlementAmount }
            : { cash: splitAmounts.cash, online: splitAmounts.online, card: 0 };
      const applied = await applyCartChanges(settlementPartyId ? {
        partySettlement: {
          partyId: settlementPartyId,
          paidNow: settlementAmount,
          dueAmount: 0,
          mode,
          settleDiscount,
          tenders: settlementTenders,
        },
      } : {});
      const finalTotals = calcBillTotals({
        items: applied.finalItems,
        discount: applied.discAmt,
        gstPct: gstRate,
        postTaxDiscount: applied.cashDiscount,
        settleDiscount,
        advanceReceived: applied.totals.advance,
      });
      const receivedCash = cashReceived.trim() === "" ? applied.preSettlementTotals.balance : Number(cashReceived);
      const priorPaid = Math.min(
        applied.preSettlementTotals.advance,
        Math.max(0, Number(existingOrder.amountPaid ?? existingOrder.advanceReceived) || 0),
      );
      const priorTenders = paymentBreakdown({
        ...existingOrder,
        paymentStatus: priorPaid > 0 ? "partial" : "due",
        amountPaid: priorPaid,
        finalTotal: priorPaid,
        duePaymentMode: existingOrder.duePaymentMode || existingOrder.payment || "cash",
        duePaymentSplit: existingOrder.duePaymentSplit || existingOrder.paymentSplit,
      });
      const actualTenders = mode === "cash"
        ? { cash: receivedCash, online: 0, card: 0 }
        : mode === "upi"
          ? { cash: 0, online: applied.preSettlementTotals.balance, card: 0 }
          : mode === "card"
            ? { cash: 0, online: 0, card: applied.preSettlementTotals.balance }
            : { cash: splitAmounts.cash, online: splitAmounts.online, card: 0 };
      const settledTenders = {
        cash: priorTenders.cash + actualTenders.cash,
        online: priorTenders.upi + actualTenders.online,
        card: priorTenders.card + actualTenders.card,
      };
      const paidPatch = buildPaidPatch(existingOrder, mode, waiterName);
      // status "served" ka rule: buildPaidPatch (orderRules.js) - billing
      await updateDoc(doc(db, "orders", existingOrder.id), {
        ...paidPatch,
        finalTotal: finalTotals.total,
        settleDiscount,
        ...(settleDiscount > 0 ? { cashReceived: settledTenders.cash } : {}),
        advanceReceived: finalTotals.total,
        amountPaid: finalTotals.total,
        amountDue: 0,
        paymentStatus: "paid",
        paymentSplit: settleDiscount > 0 || mode === "split" ? settledTenders : null,
        cashAmount: mode === "split" ? settledTenders.cash : null,
        upiAmount: mode === "split" ? settledTenders.online : null,
      });
      printAppliedBill(
        applied,
        mode,
        finalTotals.total,
        true,
        settleDiscount,
        finalTotals.total,
        applied.partyDue ? {
          previousDue: applied.partyDue.previousDue,
          thisBillDue: 0,
          totalDue: applied.partyDue.totalDue,
        } : null,
      );
      haptic(80);
      if (settleDiscount > 0) {
        logAudit("settle_discount", {
          type: "settle_discount",
          orderId: existingOrder.id,
          amount: settleDiscount,
          staffUid: auth.currentUser?.uid || "",
          cashReceived: receivedCash,
          balance: applied.preSettlementTotals.balance,
        });
      }
      logAudit("paid", { orderId: existingOrder.id, total: finalTotals.total, mode }); toast("Payment received! Bill printing", "success");
      if (onPaidSuccess) onPaidSuccess();
      if (onOfferWhatsAppBill) {
        onOfferWhatsAppBill({
          ...existingOrder,
          orderType: orderMode === "dine_in" ? "dine_in" : "parcel",
          fulfillmentMode: orderMode !== "dine_in" ? orderMode : existingOrder.fulfillmentMode,
          items: applied.finalItems,
          subtotal: applied.sub,
          billDiscount: applied.discAmt,
          cashDiscount: applied.cashDiscount,
          settleDiscount,
          gstAmount: applied.gstAmt,
          finalTotal: finalTotals.total,
          payment: mode,
          customer: {
            ...(existingOrder.customer || {}),
            name: custName || existingOrder.customer?.name || "",
            phone: custPhone || existingOrder.customer?.phone || existingOrder.duePhone || "",
          },
        });
      }
      onBack();
    } catch (e) {
        if (e.message === "REFRESH_NEEDED" || e.message.includes("badal diya")) {
          toast("Order update ho gaya tha, please wapas table par click karein.", "warning");
          onBack();
        } else {
          toast(e.message, "error");
        }
      } finally { lockRef.current = false; setPlacing(false); }
  };

  useEffect(() => {
    if (!existingOrder || addMoreMode || existingOrder.paid) return undefined;
    const handleBillingShortcut = (event) => {
      if (event.key === "Escape") {
        setCashReceived("");
        return;
      }
      if (event.key === "Enter" && (cancelOpen || addMenuOpen || ["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(event.target?.tagName) || event.target?.isContentEditable)) return;
      if (event.key === "Enter" && !placing && !billingDetail) {
        event.preventDefault();
        handlePaidPrint();
      }
    };
    window.addEventListener("keydown", handleBillingShortcut);
    return () => window.removeEventListener("keydown", handleBillingShortcut);
  }, [existingOrder?.id, existingOrder?.paid, addMoreMode, placing, billingDetail, handlePaidPrint, cancelOpen, addMenuOpen]);

  useEffect(() => {
    const handleDesktopCommandShortcut = event => {
      if (!window.matchMedia("(min-width: 1024px)").matches || event.repeat) return;
      const target = event.target;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName) || target?.isContentEditable) return;
      const key = event.key.toLowerCase();
      if ((key === "/" && !event.ctrlKey && !event.metaKey) || ((event.ctrlKey || event.metaKey) && key === "k")) {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (cancelOpen || addMenuOpen || billingDetail || customizing) return;
      if (event.key === "F2") {
        event.preventDefault();
        const kotItems = cartItems.map(([id, quantity]) => {
          const item = resolveItem(id);
          return item ? { ...item, qty: Number(quantity) || 1 } : null;
        }).filter(Boolean);
        const kotOrder = kotItems.length ? {
          ...(existingOrder || {}),
          id: existingOrder?.id || uid("draft"),
          orderType: orderMode === "dine_in" ? "dine_in" : "parcel",
          table: tableNumber,
          waiter: selectedWaiter,
          createdAt: existingOrder?.createdAt || Date.now(),
          items: kotItems,
        } : existingOrder;
        if (!kotOrder?.items?.length) {
          toast("Add items before printing KOT", "warning");
          return;
        }
        printKOT(kotOrder);
      } else if (event.key === "F4") {
        event.preventDefault();
        onQuickKharcha?.();
      } else if (event.key === "F12") {
        event.preventDefault();
        if (existingOrder && !addMoreMode) {
          if (!existingOrder.paid && !placing && !advanceInvalid && !cashInvalid && !partyPaidNowInvalid && !(payMode === "due" && canManagePartyDue && !partyId)) handlePaidPrint();
        } else if (cartItems.length > 0 && !placing && !advanceInvalid && !partyPaidNowInvalid && !(payMode === "due" && canManagePartyDue && !partyId)) {
          handlePlaceOrder();
        }
      }
    };
    window.addEventListener("keydown", handleDesktopCommandShortcut);
    return () => window.removeEventListener("keydown", handleDesktopCommandShortcut);
  }, [
    addMenuOpen, addMoreMode, advanceInvalid, billingDetail, canManagePartyDue, cancelOpen,
    cartItems, cashInvalid, customizing, existingOrder, handlePaidPrint, handlePlaceOrder,
    onQuickKharcha, partyId, partyPaidNowInvalid, payMode, placing, selectedWaiter,
    tableNumber, toast, orderMode,
  ]);

  const addRunningItems = async (orderId) => {
    if (cartItems.length === 0 || placing) return;
    if (isBrowserOffline()) { toast("Adding items to a running order needs an internet connection.", "warning"); return; }
    setPlacing(true);
    try {
      const baseOrder = orders.find(o => o.id === orderId);
      if (!baseOrder) return;
      const baseKots = baseOrder.kots?.length ? baseOrder.kots : [{ id: uid("kot"), kotNumber: 1, items: baseOrder.items || [], createdAt: baseOrder.createdAt, status: baseOrder.status }];
      const nextNo = Math.max(1, ...baseKots.map(k => k.kotNumber || 1)) + 1;
      const newItems = cartItems.map(([id, qty]) => buildOrderItem(id, qty, nextNo)).filter(Boolean);
      const addedTotal = Math.round(newItems.reduce((s, it) => s + it.price * it.qty, 0));
      const runKot = { id: uid("kot"), kotNumber: nextNo, items: newItems, createdAt: Date.now(), status: "new", isRunning: true };
      await runTransaction(db, async (tx) => { // live-total txn (running)
        const oref = doc(db, "orders", orderId);
        const osnap = await tx.get(oref);
        if (!osnap.exists()) throw new Error("Order ab maujood nahi hai");
        const live = osnap.data();
        if (live.paid) throw new Error("Order paid ho chuka hai - items add nahi ho sakte");
        if (live.status === "cancelled") throw new Error("Order cancelled hai");
        const hasOutstandingDue = live.paymentStatus === "partial" || live.paymentStatus === "due";
        const addedNetTotal = addedTotals(live, addedTotal).finalTotal - (Number(live.finalTotal) || 0);
        const liveKots = live.kots && live.kots.length ? live.kots : baseKots;
        tx.update(oref, { kots: [...liveKots, runKot], items: (() => {
              const merged = [...(live.items || [])];
              newItems.forEach(newItem => {
                const existing = merged.find(i => getOrderLineKey(i) === getOrderLineKey(newItem)
                  && Number(i.price) === Number(newItem.price)
                  && Number(i.basePrice) === Number(newItem.basePrice));
                if (existing) existing.qty += newItem.qty;
                else merged.push(newItem);
              });
              return merged;
            })(), status: "new", ...addedTotals(live, addedTotal), ...(hasOutstandingDue ? {
              amountDue: (Number(live.amountDue ?? live.dueAmount) || 0) + addedNetTotal,
              dueAmount: (Number(live.dueAmount ?? live.amountDue) || 0) + addedNetTotal,
            } : {}), subtotal: (Number(live.subtotal) || 0) + addedTotal, paid: false, paymentStatus: hasOutstandingDue ? live.paymentStatus : "pending", lastKotAt: Date.now() });
      });
      printKOT({ ...baseOrder, items: newItems, kots: [runKot], isAddonKot: true });
      toast(`KOT #${nextNo} added`, "success");
      onBack();
    } catch (e) {
        if (e.message === "REFRESH_NEEDED" || e.message.includes("badal diya")) {
          toast("Order update ho gaya tha, please wapas table par click karein.", "warning");
          onBack();
        } else {
          toast(e.message, "error");
        }
      } finally { lockRef.current = false; setPlacing(false); }
  };

  const customizingItem = customizing
    ? menu.find(item => item.id === customizing.itemId) || resolveItem(customizing.cartId)
    : null;
  const customizationVariants = customizingItem?.variants && typeof customizingItem.variants === "object"
    ? Object.entries(customizingItem.variants)
    : [];
  const customizationAddons = (() => {
    if (!customizingItem) return [];
    const configured = Array.isArray(customizingItem.addons) ? customizingItem.addons : [];
    const previous = Array.isArray(customizing?.selectedAddons) ? customizing.selectedAddons : [];
    return [...configured, ...previous.filter(addon => !configured.some(option => option.name === addon.name))];
  })();
  const customizationBasePrice = customizationVariants.length
    ? Number(customizingItem?.variants?.[customizing?.portion]) || 0
    : Number(customizingItem?.price) || 0;
  const customizationAddonTotal = (customizing?.selectedAddons || []).reduce((sum, addon) => sum + (Number(addon.price) || 0), 0);
  const buttonStyle = { border: `1px solid ${C.line}`, borderRadius: 8, padding: "8px 12px", background: C.cardAlt, color: C.ink, fontSize: 12, fontWeight: 800, cursor: "pointer" };
  const chooseCollectMode = mode => {
    setCollectMode(mode);
    setPayMode(mode);
    if (mode === "cash") setCashReceived("");
    if (mode === "split") {
      const initialCash = Math.round(amountToBePaid * 50) / 100;
      setSplitCash(String(initialCash));
      setPartialOnline(String(Math.max(0, amountToBePaid - initialCash)));
    }
    if (mode === "due") {
      setSplitCash("0");
      setPartialOnline("0");
      if (!partyId && canManagePartyDue) setPartyDropdownOpen(true);
    }
  };
  const openCollect = () => {
    setCollectMode(["cash", "upi", "card", "due", "split"].includes(payMode) ? payMode : "cash");
    if (payMode === "split") {
      setSplitCash(String(splitAmounts.cash));
      setPartialOnline(String(splitAmounts.online));
    }
    setDueCustomerName(String(existingOrder?.dueName || selectedParty?.name || custName || ""));
    setDueCustomerPhone(String(existingOrder?.duePhone || selectedParty?.phone || custPhone || ""));
    setCollectOpen(true);
  };
  const confirmCollect = () => {
    if (collectSplitInvalid) {
      toast("Cash amount total bill se zyada ya invalid hai", "warning");
      return;
    }
    if (collectMode === "due") {
      if (!dueCustomerName.trim() || dueCustomerPhone.replace(/\D/g, "").length < 10) {
        toast("Due ke liye customer/party name aur valid phone zaroori hai", "warning");
        return;
      }
      if (canManagePartyDue && !partyId) {
        setPartyDropdownOpen(true);
        toast("Due save karne se pehle party chuno", "warning");
        return;
      }
      setCustName(dueCustomerName.trim());
      setCustPhone(dueCustomerPhone.replace(/\D/g, ""));
    }
    setCollectOpen(false);
    if (existingOrder) handlePaidPrint(collectMode);
    else handlePlaceOrder(collectMode);
  };

  return (
    <div className={`ep-billing-root ep-pos-root ep-billing-tab-${mobileBillingTab}`} style={{ position: "fixed", inset: 0, background: C.bg, zIndex: 100, display: "flex", flexDirection: "column", animation: "fadeIn 0.2s" }}>
      <div className="ep-pos-topbar">
        <button type="button" className="ep-pos-back" onClick={onBack} aria-label="Back">←</button>
        <div className="ep-pos-topbar__title">
          <strong>{existingOrder ? `Order #${existingOrder.id.slice(1, 9).toUpperCase()}` : "New Order"}</strong>
          <span>{new Date(toMillis(existingOrder?.createdAt) || Date.now()).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
        </div>
        <SyncStatusBadge compact={typeof window !== "undefined" && window.innerWidth <= 768} />
        <div className="ep-pos-topbar__total">{cartItems.length > 0 ? inr(addMoreMode ? grossSub : totalAmount) : "—"}</div>
      </div>

      {customizing && customizingItem && (
        <div role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setCustomizing(null); }} style={{ position: "fixed", inset: 0, zIndex: 1200, display: "grid", placeItems: "center", padding: 12, background: "rgba(0,0,0,.72)" }}>
          <section role="dialog" aria-modal="true" aria-labelledby="billing-customize-title" style={{ width: "min(480px, 100%)", maxHeight: "90vh", overflowY: "auto", boxSizing: "border-box", padding: 16, borderRadius: 14, border: "1px solid #E5E7EB", background: "#FFFFFF", color: "#111827", boxShadow: "0 18px 50px rgba(0,0,0,.4)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <h2 id="billing-customize-title" style={{ margin: 0, fontSize: 18, fontWeight: 800, color: "#111827" }}>{customizingItem.name} · Customize</h2>
              <button type="button" aria-label="Close customization" onClick={() => setCustomizing(null)} style={{ border: "1px solid #D1D5DB", borderRadius: 8, background: "#F3F4F6", color: "#111827", padding: "4px 10px", fontSize: 16, fontWeight: 800, cursor: "pointer" }}>×</button>
            </div>
            {customizationVariants.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <strong style={{ display: "block", marginBottom: 7, fontSize: 12, color: "#1F2937" }}>Choose portion</strong>
                <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
                  {customizationVariants.map(([portion, price]) => (
                    <button key={portion} type="button" aria-pressed={customizing.portion === portion} onClick={() => {
                      if (!customizing.cartId && customizationAddons.length === 0) {
                        const kitchenNote = formatItemKitchenNotes({
                          selectedKitchenNotes: customizing.selectedKitchenNotes || [],
                          kitchenNote: String(customizing.kitchenFreeText || "").trim(),
                        });
                        const lineId = makeBillingLineKey(customizing.itemId, portion, customizing.selectedAddons || [], kitchenNote);
                        setQty(lineId, (cart[lineId] || 0) + 1);
                        setCustomizing(null);
                      } else {
                        setCustomizing(previous => ({ ...previous, portion }));
                      }
                    }} style={{ border: `1px solid ${customizing.portion === portion ? "#C2410C" : "#D1D5DB"}`, borderRadius: 20, padding: "8px 11px", background: customizing.portion === portion ? "#C2410C" : "#F3F4F6", color: customizing.portion === portion ? "#FFFFFF" : "#111827", fontSize: 12, fontWeight: 800, cursor: "pointer" }}>{portion} · {inr(activeMenuPrice(price))}{!customizing.cartId && customizationAddons.length === 0 ? " · Add" : ""}</button>
                  ))}
                </div>
              </div>
            )}
            {customizationAddons.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <strong style={{ display: "block", marginBottom: 7, fontSize: 12, color: "#1F2937" }}>Optional add-ons</strong>
                <div style={{ display: "grid", gap: 5 }}>
                  {customizationAddons.map((addon, index) => {
                    const checked = (customizing.selectedAddons || []).some(selected => selected.name === addon.name);
                    return (
                      <label key={`${addon.name}-${index}`} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 9px", borderRadius: 8, border: "1px solid #E5E7EB", background: "#F9FAFB", color: "#111827", fontSize: 12, cursor: "pointer" }}>
                        <input type="checkbox" checked={checked} onChange={event => {
                          const isChecked = event.currentTarget.checked;
                          setCustomizing(previous => ({
                            ...previous,
                            selectedAddons: isChecked
                              ? [...previous.selectedAddons, { name: addon.name, price: Number(addon.price) || 0 }]
                              : previous.selectedAddons.filter(selected => selected.name !== addon.name),
                          }));
                        }} />
                        <span style={{ flex: 1, color: "#111827" }}>{addon.name}</span><strong style={{ color: "#111827" }}>+{inr(addon.price)}</strong>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
            <div style={{ marginTop: 14 }}>
              <strong style={{ display: "block", marginBottom: 7, fontSize: 12, color: "#1F2937" }}>Kitchen notes (KOT only)</strong>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {BILLING_KITCHEN_NOTE_PRESETS.map(note => {
                  const selected = (customizing.selectedKitchenNotes || []).includes(note);
                  return <button key={note} type="button" aria-pressed={selected} onClick={() => setCustomizing(previous => ({
                    ...previous,
                    selectedKitchenNotes: selected
                      ? previous.selectedKitchenNotes.filter(value => value !== note)
                      : [...previous.selectedKitchenNotes, note],
                  }))} style={{ border: `1px solid ${selected ? "#C2410C" : "#D1D5DB"}`, borderRadius: 16, padding: "6px 10px", background: selected ? "#C2410C" : "#F3F4F6", color: selected ? "#FFFFFF" : "#111827", fontSize: 11, fontWeight: 800, cursor: "pointer" }}>{note}</button>;
                })}
              </div>
              <textarea value={customizing.kitchenFreeText} maxLength={100} onChange={event => setCustomizing(previous => ({ ...previous, kitchenFreeText: event.target.value }))} placeholder="Optional short kitchen note" rows={2} style={{ width: "100%", boxSizing: "border-box", marginTop: 8, padding: 9, borderRadius: 8, border: "1px solid #D1D5DB", background: "#FFFFFF", color: "#111827", font: "inherit", fontSize: 12 }} />
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 14 }}>
              <strong style={{ color: "#B45309" }}>Unit price · {inr(activeMenuPrice(customizationBasePrice + customizationAddonTotal))}</strong>
              <button type="button" disabled={customizationVariants.length > 0 && !customizing.portion} onClick={applyCustomization} style={{ border: "1px solid #C2410C", borderRadius: 8, padding: "9px 14px", background: "#C2410C", color: "#FFFFFF", font: "inherit", fontSize: 12, fontWeight: 800, cursor: "pointer" }}>{customizing.cartId ? "Update item" : "Add to order"}</button>
            </div>
          </section>
        </div>
      )}

      {orderMode === "dine_in" && runningOrders.length > 0 && !existingOrder && (
        <div className="ep-pos-running">
          <div>Table {activeTable} has {runningOrders.length} running order(s)</div>
          <button onClick={() => addRunningItems(runningOrders[0].id)} disabled={cartItems.length === 0} style={{ background: cartItems.length === 0 ? C.line : C.blue, color: "#fff", border: "none", padding: "4px 8px", borderRadius: 6, fontWeight: 800, fontSize: 10, cursor: cartItems.length === 0 ? "not-allowed" : "pointer", fontFamily: "inherit", flexShrink: 0 }}>Add to Running</button>
        </div>
      )}

      {isMobile && (
        <nav className="ep-mobile-tabs" aria-label="Billing sections">
          {[["menu", "Menu"], ["order", `Order (${cartItems.length})`], ["payment", "Payment"]].map(([id, label]) => (
            <button key={id} type="button" className={mobileBillingTab === id ? "is-active" : ""} aria-current={mobileBillingTab === id ? "page" : undefined} onClick={() => setMobileBillingTab(id)}>{label}</button>
          ))}
        </nav>
      )}

      {/* Menu and order columns fill the space below the orange header; each column owns its own scroll area. */}
      <div className="ep-billing-layout ep-pos-layout" style={{ flexDirection: isMobile ? "column" : "row", overflow: "hidden", padding: isMobile ? 8 : 6, paddingBottom: isMobile && mobileBillingTab === "menu" ? 72 : isMobile ? 8 : 6 }}>
        <div className="ep-billing-menu-column ep-pos-menu-column" style={{ display: isMobile && mobileBillingTab !== "menu" ? "none" : "flex", height: isMobile ? "100%" : "100%", flex: isMobile ? "1 1 auto" : "1 1 auto" }}>
          <div className="ep-pos-table-strip" style={{ display: "none" }} aria-label="Quick table selection">
            <div className="ep-pos-table-strip__items">
              {desktopTableTiles.map(tile => renderDesktopTableTile(tile, false, true))}
              <button
                type="button"
                className={`ep-pos-quick-table is-parcel${orderMode === "takeaway" ? " is-active" : ""}`}
                aria-pressed={orderMode === "takeaway"}
                disabled={orderModeDisabled}
                onClick={() => { if (!orderModeDisabled) setOrderMode("takeaway"); }}
              >
                <strong>Parcel</strong>
                <span>Take Away</span>
              </button>
            </div>
            <button type="button" className="ep-pos-table-picker-toggle" aria-expanded={desktopTablePickerOpen} onClick={() => setDesktopTablePickerOpen(value => !value)}>
              All 20 <span aria-hidden="true">{desktopTablePickerOpen ? "▴" : "▾"}</span>
            </button>
            {desktopTablePickerOpen && (
              <div className="ep-pos-table-picker-popover" role="dialog" aria-label="Choose a table">
                <div className="ep-pos-table-picker-popover__heading">
                  <strong>Tables & Cabins</strong>
                  <button type="button" aria-label="Close table picker" onClick={() => setDesktopTablePickerOpen(false)}>×</button>
                </div>
                <div className="ep-pos-table-picker-popover__grid">
                  {desktopTableTiles.map(tile => renderDesktopTableTile(tile))}
                </div>
                {desktopTableTiles.some(tile => tile.cabinIndex >= 0) && (
                  <div className="ep-pos-table-picker-popover__cabins" aria-label="Cabin tables">
                    {desktopTableTiles.filter(tile => tile.cabinIndex >= 0).map(tile => (
                      <button key={`desktop-cabin-${tile.tableNo}`} type="button" aria-pressed={orderMode === "dine_in" && tableNumber === tile.tableNo} disabled={orderModeDisabled} onClick={() => selectDesktopTable(tile.tableNo)}>
                        Cabin {tile.cabinIndex + 1} · Table {tile.tableNo}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="ep-pos-desktop-control-bar" style={{ display: "none" }}>
            <div className="ep-pos-mode-chips" aria-label="Order type">
              <Chip active={orderMode === "dine_in"} disabled={orderModeDisabled} onClick={() => setOrderMode("dine_in")}>Dine In</Chip>
              <Chip active={orderMode === "takeaway"} disabled={orderModeDisabled} onClick={() => setOrderMode("takeaway")}>Take Away{parcelMarkupEnabled && Number(parcelMarkupPercent) > 0 ? ` (+${Number(parcelMarkupPercent)}%)` : ""}</Chip>
              <Chip active={orderMode === "delivery"} disabled={orderModeDisabled} onClick={() => setOrderMode("delivery")}>Delivery</Chip>
            </div>
            <label className="ep-pos-search ep-pos-desktop-search">
              <span aria-hidden="true">⌕</span>
              <input ref={!isMobile ? searchInputRef : undefined} placeholder="Search dishes..." value={search} onChange={event => setSearch(event.target.value)} aria-label="Search dishes" />
              {search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")}>×</button>}
            </label>
            <button type="button" className={`ep-pos-desktop-quick-pill${showFav ? " is-active" : ""}`} disabled={favItems.length === 0} onClick={() => { haptic(); setShowFav(value => { const next = !value; try { localStorage.setItem("staff_fav_open", next ? "1" : "0"); } catch (error) {} return next; }); }}>
              Favourites{favItems.length ? ` ${favItems.length}` : ""}
            </button>
            <button type="button" className={`ep-pos-desktop-quick-pill${showDesktopFastMoving ? " is-active" : ""}`} disabled={fastMovingItems.length === 0} onClick={() => setShowDesktopFastMoving(value => !value)}>
              Fast Moving
            </button>
          </div>
          {!(isMobile && mobileBillingTab === "payment") && (
            <div className="ep-pos-mode-row">
              <div className="ep-pos-mode-chips" aria-label="Order type">
                <Chip active={orderMode === "dine_in"} disabled={orderModeDisabled} onClick={() => setOrderMode("dine_in")}>🍽️ Dine In</Chip>
                <Chip active={orderMode === "takeaway"} disabled={orderModeDisabled} onClick={() => setOrderMode("takeaway")}>🛍️ Take Away</Chip>
                <Chip active={orderMode === "delivery"} disabled={orderModeDisabled} onClick={() => setOrderMode("delivery")}>🛵 Delivery</Chip>
              </div>
              {orderMode === "dine_in" && (
                <label className="ep-pos-table-picker">
                  <span>Table</span>
                  <select value={tableNumber} disabled={orderModeDisabled} onChange={event => setTableNumber(Number(event.target.value))} aria-label="Table number">
                    {visibleTableOptions.map(option => <option key={option.id} value={Number(option.id)}>{option.name || `Table ${option.id}`}</option>)}
                  </select>
                </label>
              )}
              {parcelMarkupEnabled && Number(parcelMarkupPercent) > 0 && (
                <span style={{ flex: "0 0 auto", padding: "4px 7px", border: `1px solid ${C.line}`, borderRadius: 12, color: C.gray, fontSize: 10, fontWeight: 700, whiteSpace: "nowrap" }}>
                  Take Away (+{Number(parcelMarkupPercent)}%)
                </span>
              )}
              {cabinRateApplies && (
                <span style={{ flex: "0 0 auto", padding: "4px 7px", border: `1px solid ${C.gold}`, borderRadius: 12, color: C.gold, fontSize: 10, fontWeight: 800, whiteSpace: "nowrap" }}>
                  {activeCabinLabel}
                </span>
              )}
              <div className="ep-pos-menu-tools">
                <SecondaryButton className="ep-pos-estimate-button" onClick={onShowEstimate}>📋 Estimate</SecondaryButton>
                {favItems.length > 0 && !search.trim() && (
                  <button className={`ep-pos-fav-button${showFav ? " is-active" : ""}`} onClick={() => { haptic(); setShowFav((v) => { const n = !v; try { localStorage.setItem("staff_fav_open", n ? "1" : "0"); } catch (e) {} return n; }); }}>⭐ Favourites ({favItems.length}) {showFav ? "▲" : "▼"}</button>
                )}
              </div>
            </div>
          )}
          {!(isMobile && mobileBillingTab === "payment") && fastMovingItems.length > 0 && (isMobile || showDesktopFastMoving) && (
            <div className="ep-pos-fast-moving" style={{ display: "flex", alignItems: "center", gap: 7, overflowX: "auto", padding: "5px 0", width: "100%", flex: "0 0 auto" }} aria-label="Fast Moving dishes">
              <strong style={{ color: C.gold, fontSize: 11, whiteSpace: "nowrap" }}>⚡ Fast Moving</strong>
              {fastMovingItems.map(item => (
                <button key={`fast-${item.id}`} type="button" className="ep-pos-fast-moving-chip" onClick={() => addMenuItem(item)} style={{ flex: "0 0 auto", border: `1px solid ${C.line}`, borderRadius: 18, padding: "6px 10px", background: C.card, color: C.ink, fontSize: 11, fontWeight: 800, cursor: "pointer", whiteSpace: "nowrap" }}>
                  {item.favorite ? "⭐ " : ""}{item.name} · {inr(activeMenuPrice(item.price))}
                </button>
              ))}
            </div>
          )}
          {!(isMobile && mobileBillingTab === "payment") && showFav && favItems.length > 0 && !search.trim() && (
            <div className="ep-pos-favourites">
              {favItems.map(m => (
                <button key={"fav" + m.id} onClick={() => addMenuItem(m)}>{pinnedIds.includes(m.id) ? "📌" : "⭐"} {m.name}{Object.entries(cart).some(([lineId, qty]) => readBillingLineKey(lineId).itemId === m.id && Number(qty) > 0) ? ` ×${Object.entries(cart).reduce((sum, [lineId, qty]) => sum + (readBillingLineKey(lineId).itemId === m.id ? Number(qty) || 0 : 0), 0)}` : ""}</button>
              ))}
            </div>
          )}
          {isMobile && mobileBillingTab === "payment" ? null : (
            <>
              <div className={`ep-pos-workspace ep-pos-card-size-${menuCardSize}`}>
                <aside className="ep-pos-category-sidebar" aria-label="Menu filters and categories">
                  <div className="ep-pos-diet-chips" aria-label="Dietary filter">
                    {[["all", "All"], ["veg", "Veg"], ["non-veg", "Non Veg"], ["egg", "Egg"]].map(([value, label]) => (
                      <Chip key={value} active={dietFilter === value} onClick={() => setDietFilter(value)}>{label}</Chip>
                    ))}
                  </div>
                  <div className="ep-pos-sidebar-tabs" role="tablist" aria-label="Menu sidebar">
                    {[["categories", "Categories"], ["tables", "Tables"]].map(([id, label]) => (
                      <button key={id} type="button" role="tab" aria-selected={sidebarTab === id} aria-pressed={sidebarTab === id} onClick={() => setSidebarTab(id)}>{label}</button>
                    ))}
                  </div>
                  {sidebarTab === "categories" ? (
                    <div className="ep-pos-sidebar-panel" role="tabpanel" aria-label="Categories">
                      <div className="ep-pos-category-row ep-pos-category-list">
                        {categories.map(c => (
                          <Chip key={c} active={category === c} className="ep-pos-category-card" onClick={() => { haptic(); setCategory(c); }}>
                            <span className="ep-pos-category-icon">{getMenuCategoryIcon(c)}</span>
                            <span>{c}</span>
                            <small className="ep-pos-category-count px-2 min-w-fit rounded-full">{categoryCounts[c] || 0}</small>
                          </Chip>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="ep-pos-sidebar-panel ep-pos-sidebar-tables" role="tabpanel" aria-label="Tables">
                      <div className="ep-pos-sidebar-cabins" aria-label="Quick cabin tables">
                        {quickCabinTables.map(({ label, tableNo }) => (
                          <button key={label} type="button" aria-pressed={orderMode === "dine_in" && tableNumber === tableNo} disabled={orderModeDisabled} onClick={() => selectDesktopTable(tableNo)}>{label}</button>
                        ))}
                      </div>
                      <div className="ep-pos-sidebar-table-grid" aria-label="All tables">
                        {desktopTableTiles.map(tile => renderDesktopTableTile(tile, true))}
                      </div>
                    </div>
                  )}
                  <label className="ep-pos-card-size pb-16">
                    <span>Card size · {menuCardSize.toUpperCase()}</span>
                    <input type="range" min="1" max="3" step="1" value={menuCardSize === "s" ? 1 : menuCardSize === "m" ? 2 : 3} aria-label="Menu card size" onChange={event => setMenuCardSize(event.target.value === "1" ? "s" : event.target.value === "2" ? "m" : "l")} />
                  </label>
                </aside>
                <section className="ep-pos-menu-main" aria-label="Menu items">
                  <div className="ep-pos-filter-row">
                    <label className="ep-pos-search">
                      <span aria-hidden="true">⌕</span>
                      <input ref={isMobile ? searchInputRef : undefined} placeholder="Search dishes..." value={search} onChange={event => setSearch(event.target.value)} aria-label="Search dishes" />
                      {search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")}>×</button>}
                    </label>
                  </div>
                  <div className="ep-menu-grid ep-pos-menu-grid">
                {filtered.map(m => {
                  const q = Object.entries(cart).reduce((sum, [lineId, quantity]) => sum + (readBillingLineKey(lineId).itemId === m.id ? Number(quantity) || 0 : 0), 0);
                  const dietType = getMenuDietType(m);
                  const menuImageSrc = m.image || m.imageUrl;
                  return (
                    <article key={m.id} role="button" tabIndex={0} aria-label={`Add ${m.name} to order`} className={`ep-pos-menu-card${q > 0 ? " is-selected" : ""}${showMenuImages ? " has-image" : ""}`} onClick={() => addMenuItem(m)} onKeyDown={event => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); addMenuItem(m); } }}>
                      {showMenuImages && (
                        <div className="ep-pos-menu-card__image">
                          <span aria-hidden="true">🍽️</span>
                          {menuImageSrc && <img src={menuImageSrc} alt={m.name} loading="lazy" onError={event => { event.currentTarget.style.display = "none"; }} />}
                        </div>
                      )}
                      {q > 0 && <span className="ep-pos-menu-card__qty-badge" aria-label={`Quantity ${q}`}>{q}</span>}
                      <div className="ep-pos-menu-card__content">
                        <div className="ep-pos-menu-card__top-row">
                          <i className={`ep-pos-diet-dot ep-pos-diet-dot--${dietType}`} aria-label={dietType} title={dietType} />
                          {isOwner && <button type="button" className={`ep-pos-favourite${pinnedIds.includes(m.id) ? " is-pinned" : ""}`} title="Favourite pin" aria-label={`Pin ${m.name}`} onClick={event => { event.stopPropagation(); togglePin(m.id); }}>{pinnedIds.includes(m.id) ? "★" : "☆"}</button>}
                        </div>
                        <span className="ep-pos-menu-card__name line-clamp-2 leading-snug min-h-[2.4rem]">{m.name}</span>
                        <div className="ep-pos-menu-card__bottom">
                          <strong className="ep-pos-menu-card__price">{inr(activeMenuPrice(m.price))}</strong>
                          {q > 0 && (
                            <div className="ep-pos-stepper ep-pos-menu-card__stepper" aria-label={`Quantity for ${m.name}`}>
                              <button type="button" onClick={event => { event.stopPropagation(); changeMenuQuantity(m, -1); }} aria-label={`Decrease ${m.name}`}>−</button>
                              <span>{q}</span>
                              <button type="button" onClick={event => { event.stopPropagation(); changeMenuQuantity(m, 1); }} aria-label={`Increase ${m.name}`}>+</button>
                            </div>
                          )}
                          {q <= 0 && (
                            <button type="button" className="ep-pos-menu-card__quick-add" style={{ display: "none" }} aria-label={`Add ${m.name}`} onClick={event => { event.stopPropagation(); addMenuItem(m); }}>+</button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
                {filtered.length === 0 && <div className="ep-pos-empty-menu"><span>🍽️</span><strong>{menu.length === 0 ? "Menu load ho raha hai..." : "Koi matching item nahi"}</strong></div>}
                  </div>
                </section>
              </div>
            </>
          )}
        </div>

        {/* Header, scrollable middle (customer + items), and fixed billing footer form the three panel regions. */}
        <div className="ep-order-panel ep-card ep-pos-order-panel flex flex-col h-full min-h-0 overflow-hidden" style={{ display: isMobile && mobileBillingTab === "menu" ? "none" : "flex", flexDirection: "column", background: C.card, border: `1px solid ${C.line}`, borderRadius: 16, boxShadow: "0 12px 32px rgba(0,0,0,0.16)", width: isMobile ? "100%" : 500, minHeight: 0, height: "100%", overflow: isMobile ? "visible" : "hidden" }}>
          <div className="ep-pos-order-header shrink-0" style={{ flexShrink: 0 }}>
            <div style={{ minWidth: 0 }}>
              <strong>{addMoreMode ? "Add items" : existingOrder ? `Order #${existingOrder.id.slice(1, 9).toUpperCase()}` : "New Order"}</strong>
              <span>{orderModeLabel} · {cartItems.length} {cartItems.length === 1 ? "item" : "items"}</span>
              {(cabinRateApplies || existingOrder?.cabinPricingApplied) && (
                <small style={{ display: "inline-flex", alignSelf: "flex-start", marginTop: 4, padding: "3px 7px", borderRadius: 999, border: `1px solid ${C.gold}`, color: C.gold, fontSize: 10, fontWeight: 800 }}>
                  {cabinRateApplies ? activeCabinLabel : existingOrder.cabinPricingLabel || cabinRateLabel(existingOrder.cabinPricingSnapshot || {})}
                </small>
              )}
            </div>
            <div className="ep-pos-order-header__actions">
              {!existingOrder && cartItems.length > 0 && <button type="button" onClick={() => { if (window.confirm("Poora cart khaali karein?")) { setCart({}); try { localStorage.removeItem("staff_draft_" + table); } catch (e) {} } }}>Clear</button>}
              {isOwner && <button type="button" onClick={() => setAddMenuOpen(true)}>+ Menu</button>}
            </div>
          </div>
          <div className="ep-pos-order-middle flex-1 min-h-0 overflow-y-auto" style={{ display: "flex", flex: isMobile ? "0 0 auto" : "1 1 0%", flexDirection: "column", minHeight: 0, overflowX: "hidden", overflowY: isMobile ? "visible" : "auto", overscrollBehavior: "contain" }}>
          {existingOrder && (() => {
            const syncF = getCustomerOrderFeatures(existingOrder);
            if (!syncF.summaryChips.length) return null;
            return (
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 4, padding: "6px 8px", background: "#EEF4FF", borderBottom: "1px solid #BFDBFE", flexShrink: 0 }}>
                {syncF.summaryChips.map((chipItem, idx) => (
                  <span key={idx} style={{ fontSize: 10, fontWeight: 800, padding: "2px 7px", borderRadius: 999, background: "#FFFFFF", color: "#1E3A8A", border: "1px solid #BFDBFE", whiteSpace: "nowrap" }}>
                    {chipItem.label}
                  </span>
                ))}
                {(syncF.effectiveDiscountPct > 0 || syncF.gstRate > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (syncF.effectiveDiscountPct > 0) setDiscount(syncF.effectiveDiscountPct);
                      if (syncF.discountReason) setDiscountReason(syncF.discountReason);
                      if (syncF.gstRate > 0) setGstRate(syncF.gstRate);
                      toast("Customer discount & GST synced!", "success", { duration: 2500 });
                    }}
                    style={{ marginLeft: "auto", fontSize: 10, fontWeight: 800, padding: "2px 8px", borderRadius: 999, background: "#16A34A", color: "#FFFFFF", border: "none", cursor: "pointer", whiteSpace: "nowrap" }}
                  >
                    ↻ Sync
                  </button>
                )}
              </div>
            );
          })()}
          <div className="ep-order-customer ep-pos-customer shrink-0" style={{ flexShrink: 0 }}>
            {partiesAvailable ? (
              <div className="ep-pos-party-picker">
                <input
                  className="ep-pos-party-picker__input"
                  aria-label="Customer name"
                  aria-expanded={partyDropdownOpen}
                  aria-controls="ep-pos-party-options"
                  placeholder="Customer name"
                  value={custName}
                  onFocus={() => setPartyDropdownOpen(true)}
                  onBlur={() => window.setTimeout(() => setPartyDropdownOpen(false), 150)}
                  onChange={event => {
                    setCustName(event.target.value);
                    if (partyId && event.target.value !== selectedParty?.name) setPartyId("");
                    setPartyDropdownOpen(true);
                  }}
                />
                {selectedParty && (
                  <span className="ep-pos-party-due-chip">
                    Due {inr(selectedParty.dueBalance || 0)}
                    <button type="button" aria-label="Remove selected party" title="Remove party" onMouseDown={event => event.preventDefault()} onClick={() => setPartyId("")}>×</button>
                  </span>
                )}
                {partyDropdownOpen && (
                  <div className="ep-pos-party-dropdown" id="ep-pos-party-options" role="listbox">
                    {filteredParties.map(party => (
                      <button key={party.id} type="button" role="option" aria-selected={partyId === party.id} onMouseDown={event => event.preventDefault()} onClick={() => selectParty(party)}>
                        <span>{party.name}{party.phone ? ` · ${party.phone}` : ""}</span>
                        {Number(party.dueBalance) > 0 && <strong>Due {inr(party.dueBalance)}</strong>}
                      </button>
                    ))}
                    {debouncedPartyQuery.trim() && !exactPartyMatch && (
                      <button type="button" className="ep-pos-party-new-option" onMouseDown={event => event.preventDefault()} onClick={createParty} disabled={creatingParty}>
                        {creatingParty ? "Creating..." : `+ Naya party banao: '${debouncedPartyQuery.trim()}'`}
                      </button>
                    )}
                    {debouncedPartyQuery.trim() && exactPartyMatch && <div style={{ padding: 8, color: "#a64b0b", fontSize: 10 }}>Same naam/phone wali party mil gayi—duplicate se bachne ke liye select karein.</div>}
                    {filteredParties.length === 0 && !debouncedPartyQuery.trim() && <div style={{ padding: 9, color: "#73685d", fontSize: 11 }}>Koi party nahi mili</div>}
                  </div>
                )}
              </div>
            ) : (
              <input aria-label="Customer name" placeholder="Customer name" value={custName} onChange={e => setCustName(e.target.value)} />
            )}
            <input aria-label="Customer phone number" placeholder="Phone number" value={custPhone} onChange={e => setCustPhone(e.target.value)} type="tel" inputMode="tel" maxLength={20} />
            {customerRecognition?.found && (
              <div style={{ gridColumn: "1 / -1", padding: "6px 9px", borderRadius: 8, background: "rgba(245,158,11,.12)", border: "1px solid rgba(245,158,11,.35)", color: "#b7791f", fontSize: 10, fontWeight: 800 }}>
                ★ Regular ({customerRecognition.visitCount} Visits · Avg {inr(customerRecognition.avgSpend)})
                {customerProfile?.isVip ? " · VIP" : ""}
                {customerRecognition.favoriteDish ? ` · Most ordered: ${customerRecognition.favoriteDish}` : ""}
                {customerRecognition.celebration && (
                  <button type="button" onClick={() => { setHappyHourApplied(false); setDiscount(10); setDiscountReason("Celebration Treat"); toast("10% Celebration Treat applied", "success"); }} style={{ marginLeft: 8, padding: "4px 7px", border: 0, borderRadius: 6, background: "#b7791f", color: "#fff", fontSize: 10, fontWeight: 900, cursor: "pointer" }}>
                    Apply 10% Celebration Treat
                  </button>
                )}
              </div>
            )}
            <label>
              <span>Waiter</span>
              <select aria-label="Waiter" value={selectedWaiter} onChange={event => setSelectedWaiter(event.target.value)}>
                {!waiterOptions.includes(selectedWaiter) && selectedWaiter && <option value={selectedWaiter}>{selectedWaiter}</option>}
                {waiterOptions.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
            {orderMode === "delivery" && <div className="ep-pos-address"><input aria-label="Delivery address" placeholder="Delivery address" value={custAddress} onChange={e => setCustAddress(e.target.value)} /></div>}
            {orderMode === "delivery" && (
              <div style={{ gridColumn: "1 / -1", display: "grid", gap: 6, padding: "6px 0" }}>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 5 }}>
                  <strong style={{ color: C.gray, fontSize: 10 }}>Delivery zone</strong>
                  {PARCEL_DELIVERY_ZONES.map(zone => (
                    <button key={zone} type="button" aria-pressed={deliveryZone === zone} onClick={() => setDeliveryZone(zone)} style={{ padding: "4px 7px", border: `1px solid ${deliveryZone === zone ? C.gold : C.line}`, borderRadius: 12, background: deliveryZone === zone ? C.goldLight : C.cardAlt, color: deliveryZone === zone ? C.goldText : C.gray, fontSize: 9, fontWeight: 800, cursor: "pointer" }}>{zone}</button>
                  ))}
                </div>
                {deliveryZone === "Other" && <input aria-label="Other delivery zone" placeholder="Enter delivery zone" value={deliveryZoneOther} onChange={event => setDeliveryZoneOther(event.target.value)} />}
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 5 }}>
                  <strong style={{ color: C.gray, fontSize: 10 }}>Delivery status</strong>
                  {["Preparing", "Out for Delivery", "Delivered"].map(status => (
                    <button key={status} type="button" aria-pressed={deliveryStatus === status} onClick={() => setDeliveryStatus(status)} style={{ padding: "4px 7px", border: `1px solid ${deliveryStatus === status ? C.blue : C.line}`, borderRadius: 12, background: deliveryStatus === status ? C.blueLight : C.cardAlt, color: deliveryStatus === status ? C.blue : C.gray, fontSize: 9, fontWeight: 800, cursor: "pointer" }}>{status}</button>
                  ))}
                  <input aria-label="Rider name" placeholder="Rider name (optional)" value={riderName} onChange={event => setRiderName(event.target.value)} style={{ flex: "1 1 100px", minWidth: 100 }} />
                </div>
              </div>
            )}
            {orderMode === "dine_in" && (
              <div className="ep-pos-guest-control">
                <span>Guests</span>
                <div>
                  <button type="button" aria-label="Decrease guests" disabled={guestCount <= 1 || guestEditDisabled} onClick={() => changeGuestCount(guestCount - 1)}>−</button>
                  <input aria-label="Guest count" type="number" min="1" step="1" value={guestInput} disabled={guestEditDisabled} onChange={event => setGuestInput(event.target.value)} onBlur={() => {
                    if (!Number.isInteger(Number(guestInput)) || Number(guestInput) < 1) setGuestInput(String(guestCount));
                    else changeGuestCount(guestInput);
                  }} />
                  <button type="button" aria-label="Increase guests" disabled={guestEditDisabled} onClick={() => changeGuestCount(guestCount + 1)}>+</button>
                </div>
              </div>
            )}
          </div>
          <div className="ep-order-items ep-pos-order-items min-h-[180px]" style={{ display: "flex", flex: "1 0 auto", flexDirection: "column", gap: 4, minHeight: 180, overflow: "visible" }}>
            {cartItems.length === 0 && <div className="ep-pos-empty-cart"><span>🧾</span><strong>Menu se item tap karo</strong><small>Selected dishes yahan dikhenge</small></div>}
            {cartItems.length > 0 && (
              <div className="ep-order-items-header ep-pos-items-heading" style={{ display: "flex", alignItems: "center", gap: 6, padding: "3px 8px", background: C.cardAlt, borderBottom: "1px solid " + C.line, fontSize: 10, fontWeight: 800, color: "#4b5563", letterSpacing: 0.5, textTransform: "uppercase" }}>
                <span>Item</span>
                <span>Qty</span>
                <span>Amount</span>
                <span aria-hidden="true" />
                <span aria-hidden="true" />
              </div>
            )}
            {happyHourActive && (
              <div role="status" style={{ flex: "0 0 auto", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", margin: "4px 3px", padding: "7px 9px", border: "1px solid rgba(217,107,39,.4)", borderRadius: 9, background: "rgba(217,107,39,.1)" }}>
                <strong style={{ color: "#B94D19", fontSize: 11 }}>☀ Happy Hour Active · 12 PM–4 PM</strong>
                <button type="button" disabled={!happyHourEligible || !cartItems.length} onClick={() => {
                  const percent = Number(happyHourOffer.percent) || 10;
                  setDiscount(percent);
                  setDiscountReason(`Happy Hour ${percent}% Off`);
                  setDiscountReasonDraft(`Happy Hour ${percent}% Off`);
                  setHappyHourApplied(true);
                  toast(`Happy Hour ${percent}% discount applied`, "success");
                }} style={{ padding: "5px 8px", border: "none", borderRadius: 7, background: happyHourEligible && cartItems.length ? "#B94D19" : C.line, color: "#fff", fontSize: 10, fontWeight: 900, cursor: happyHourEligible && cartItems.length ? "pointer" : "not-allowed" }}>
                  {happyHourEligible ? `Apply ${Number(happyHourOffer.percent) || 10}% Off` : "Add a selected category"}
                </button>
              </div>
            )}
            {cartItems.map(([id, q]) => {
              const m = resolveItem(id);
              if (!m) return null;
              const existingQty = existingItems.filter(e => getOrderLineKey(e) === id).reduce((s, e) => s + e.qty, 0);
              const isNew = !!existingOrder && !addMoreMode && existingQty === 0;
              const legacyNote = itemNotes[id] ?? itemNotes[readBillingLineKey(id).itemId] ?? "";
              const cartDetailSummary = [
                (m.selectedAddons || []).map(addon => addon.name).filter(Boolean).join(", "),
                m.kitchenNote ? `Kitchen: ${m.kitchenNote}` : "",
              ].filter(Boolean).join(" · ");
              return (
                <div key={id} className={`ep-pos-cart-row${isNew ? " is-new" : ""}${SHOW_MENU_IMAGES ? "" : " no-image"}`} style={{ display: "flex", flex: "0 0 auto", alignItems: "center", gap: 6, minHeight: 30, height: "auto", padding: "3px 6px", overflow: "visible", boxSizing: "border-box" }}>
                  {SHOW_MENU_IMAGES && (
                    <div className="ep-pos-cart-image">
                      <span aria-hidden="true">🍽️</span>
                      {m.image && <img src={m.image} alt="" loading="lazy" onError={event => { event.currentTarget.style.display = "none"; }} />}
                    </div>
                  )}
                  <div className="ep-pos-cart-info" style={{ display: "flex", flex: "1 1 0", flexDirection: "column", alignItems: "stretch", gap: 1, minWidth: 0, overflow: "hidden" }}>
                    <div className="ep-pos-cart-name" style={{ display: "flex", flexWrap: "nowrap", alignItems: "center", gap: 4, minWidth: 0, overflow: "hidden", whiteSpace: "nowrap" }}>
                      <span className="ep-pos-cart-title" title={`${m.name}${m.portion ? ` (${m.portion})` : ""}`} style={{ flex: "1 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 12, fontWeight: 600, color: "#111827", textAlign: "left" }}>{m.name}{m.portion ? " (" + m.portion + ")" : ""}</span>
                      {isNew && <span className="ep-pos-new-item">NEW</span>}
                      <button type="button" className="ep-pos-note-toggle" aria-label={`Customize ${m.name}`} title="Customize portion, add-ons & kitchen note" onClick={() => customizeCartItem(id)} style={{ flex: "0 0 20px", width: 20, minWidth: 20, height: 20, minHeight: 20, padding: 0, fontSize: 13, lineHeight: 1 }}>⚙️</button>
                      <button type="button" className="ep-pos-note-toggle" aria-label={`${legacyNote ? "Edit" : "Add"} preparation note for ${m.name}`} title={legacyNote || "Add preparation note"} onClick={() => setNoteOpenId(noteOpenId === id ? null : id)} style={{ flex: "0 0 20px", width: 20, minWidth: 20, height: 20, minHeight: 20, padding: 0, fontSize: 12, lineHeight: 1 }}>✎</button>
                    </div>
                    {cartDetailSummary && <div title={cartDetailSummary} style={{ minWidth: 0, overflow: "hidden", color: m.kitchenNote ? "#b91c1c" : "#4b5563", fontSize: 10, fontWeight: m.kitchenNote ? 700 : 500, lineHeight: "12px", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cartDetailSummary}</div>}
                    {noteOpenId === id && <input className="ep-pos-note-input" aria-label={`Note for ${m.name}`} placeholder="Add preparation note..." value={legacyNote} onChange={event => setItemNotes(previous => ({ ...previous, [id]: event.target.value }))} style={{ width: "100%", minWidth: 0, height: 24, minHeight: 24, padding: "2px 5px", boxSizing: "border-box", color: "#111827" }} />}
                  </div>
                  <div className="ep-pos-cart-controls" style={{ flex: "0 0 auto", minWidth: 0 }}>
                    <div style={{ display: "flex", flex: "0 0 72px", alignItems: "center", justifyContent: "space-between", gap: 1, width: 72, height: 24, minHeight: 24, border: `1px solid ${C.line}`, borderRadius: 6, background: C.card }}>
                      <button type="button" onClick={() => setQty(id, q - 1)} aria-label={`Decrease ${m.name}`} style={{ width: 22, minWidth: 22, height: 22, minHeight: 22, padding: 0, border: 0, background: "transparent", color: "#ffffff", fontSize: 12, fontWeight: 600, lineHeight: 1 }}>−</button>
                      <QtyInput value={q} onCommit={value => setQty(id, value)} style={{ flex: "1 1 auto", width: 24, minWidth: 24, height: 22, minHeight: 22, padding: 0, textAlign: "center", fontWeight: 600, fontSize: 12, color: "#ffffff", border: "none", background: "transparent", outline: "none", fontFamily: "monospace" }} />
                      <button type="button" onClick={() => setQty(id, q + 1)} aria-label={`Increase ${m.name}`} style={{ width: 22, minWidth: 22, height: 22, minHeight: 22, padding: 0, border: 0, background: "transparent", color: "#ffffff", fontSize: 12, fontWeight: 600, lineHeight: 1 }}>+</button>
                    </div>
                  </div>
                  <button type="button" className="ep-pos-cart-price" aria-label={`Edit price for ${m.name}`} title={`Base unit price ${inr(rates[id] ?? m.basePrice ?? m.price)}`} onClick={() => editRate(id, rates[id] ?? m.basePrice ?? m.price, m.name)} style={{ flex: "0 0 auto", minWidth: 52, padding: "2px 0", border: 0, background: "transparent", color: "#111827", fontSize: 12, fontWeight: 700, textAlign: "right", whiteSpace: "nowrap", cursor: "pointer" }}>
                    {inr(m.price * (Number(q) || 0))}
                  </button>
                  <button type="button" aria-label={`Remove ${m.name}`} onClick={() => setQty(id, 0)} style={{ flex: "0 0 22px", width: 22, minWidth: 22, height: 22, minHeight: 22, padding: 0, border: 0, borderRadius: 5, background: "transparent", color: C.red, fontSize: 18, lineHeight: 1 }}>×</button>
                </div>
              );
            })}
            {cartItems.length > 0 && suggestedUpsellItems.length > 0 && (
              <div className="ep-pos-often-together" aria-label="One-tap add-ons" style={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: 6, overflowX: "auto", padding: "5px 3px", whiteSpace: "nowrap" }}>
                <strong style={{ flex: "0 0 auto", color: C.gold, fontSize: 10 }}>+ Add:</strong>
                {suggestedUpsellItems.map(item => (
                  <button key={`upsell-${item.id}`} type="button" className="ep-pos-often-together-chip" onClick={() => addUpsellSuggestion(item)} style={{ height: 27, flex: "0 0 auto", padding: "0 9px", border: `1px solid ${C.line}`, borderRadius: 16, background: C.card, color: C.ink, fontSize: 10, fontWeight: 800, cursor: "pointer", whiteSpace: "nowrap" }}>
                    + {item.name} · {inr(activeMenuPrice(upsellBasePrice(item)))}
                  </button>
                ))}
              </div>
            )}
          </div>
          </div>
          {/* Summary and payment actions stay fixed below the independently scrolling middle region. */}
          <div className="ep-order-footer ep-pos-order-footer shrink-0" style={{ flex: "0 0 auto", flexShrink: 0, flexDirection: "column", alignItems: "stretch", padding: "2px 8px", background: C.light, borderTop: `1px solid ${C.line}`, boxShadow: "0 -6px 14px rgba(0,0,0,0.16)" }}>
            {!addMoreMode && (
              <div className="ep-order-extras ep-pos-billing-rates">
                <button type="button" className="ep-order-extras-row ep-pos-detail-trigger" onClick={() => { setDiscountDraft(String(discount || 0)); setDiscountReasonDraft(discountReason || ""); setBillingDetail("discount"); }}>
                  <span>Discount</span>
                  <strong>{discount ? `${discount}% · -${inr(discAmt)}` : "None"} <span aria-hidden="true">›</span></strong>
                </button>
                <button type="button" className="ep-order-extras-row ep-pos-detail-trigger" onClick={() => { setGstDraft(String(gstRate || 0)); setBillingDetail("gst"); }}>
                  <span>GST</span>
                  <strong>{gstRate ? `${gstRate}% · +${inr(gstAmt)}` : "No GST"} <span aria-hidden="true">›</span></strong>
                </button>
                {!addMoreMode && (
                  <label className="ep-pos-advance-control">
                    <span className="ep-pos-advance-control__label">Advance</span>
                    <input
                      aria-label="Advance"
                      type="number"
                      min={0}
                      max={totalAmount}
                      step="0.01"
                      value={advanceReceived}
                      onChange={event => setAdvanceReceived(event.target.value)}
                      onBlur={() => {
                        const parsed = Number(advanceReceived);
                        setAdvanceReceived(String(Number.isFinite(parsed) ? Math.min(totalAmount, Math.max(0, parsed)) : 0));
                      }}
                    />
                  </label>
                )}
              </div>
            )}
            <div className="ep-pos-payment-summary">
              {showBillTotal && <div className="ep-pos-payment-summary__lines mt-2">
                <div className="ep-pos-summary-pair">
                  <span>Subtotal <strong>{inr(billTotals.subTotal)}</strong></span>
                  {discAmt > 0 && <span>Discount <strong>−{inr(discAmt)}</strong></span>}
                  {gstRate > 0 && <>
                    <span>CGST <strong>{inr(billTotals.cgst)}</strong></span>
                    <span>SGST <strong>{inr(billTotals.sgst)}</strong></span>
                  </>}
                  {cashDiscount > 0 && <span>Cash disc. <strong>−{inr(cashDiscount)}</strong></span>}
                  {!addMoreMode && billTotals.advance > 0 && <span>Advance Received <strong>−{inr(billTotals.advance)}</strong></span>}
                  {settleDiscount > 0 && <span>Settle discount <strong>−{inr(settleDiscount)}</strong></span>}
                </div>
                {addMoreMode && <div><span>Running / New items</span><strong>{inr(existingSubtotal)} / {inr(cartSubtotal)}</strong></div>}
              </div>}
              <div className="ep-pos-amount-bar"><span>Amount to be paid</span><strong>{inr(amountToBePaid)}</strong></div>
            </div>
            {!addMoreMode && (!existingOrder?.paid || balanceDue > 0) && (
              <div className="ep-pos-payment-controls">
                <div className="ep-payment-bar">
                  <button type="button" onClick={openCollect} disabled={placing || addMoreMode} style={{ width: "100%", minHeight: 46, border: "none", borderRadius: 10, background: `linear-gradient(135deg, ${C.gold} 0%, ${C.goldDark} 100%)`, color: "#fff", fontWeight: 900, fontSize: 16, cursor: placing || addMoreMode ? "not-allowed" : "pointer", fontFamily: "inherit" }}>
                    Collect {inr(amountToBePaid)}
                  </button>
                </div>
              </div>
            )}
            {amountToBePaid > 0 && (
              <div className="ep-pos-desktop-tender" style={{ display: "none" }} aria-label="Quick cash tender">
                <span>Cash tender</span>
                {[["Exact", desktopTenderBase], ["₹500", 500], ["₹1000", 1000], ["₹2000", 2000]].map(([label, amount]) => (
                  <button key={label} type="button" aria-pressed={desktopTender === Number(amount)} onClick={() => setDesktopTender(Number(amount))}>{label}</button>
                ))}
                {desktopTender !== null && desktopTender > desktopTenderBase && (
                  <strong aria-live="polite">Return Change: {inr(desktopTender - desktopTenderBase)}</strong>
                )}
              </div>
            )}
            {(!existingOrder || addMoreMode) && (
              <div className="ep-pos-primary-actions">
                <PrimaryButton className={`ep-pos-place-order${!addMoreMode && cartItems.length > 0 && billTotals.balance === 0 ? " is-paid-settle" : ""}`} onClick={() => handlePlaceOrder()} disabled={cartItems.length === 0 || placing || advanceInvalid || partyPaidNowInvalid || (payMode === "due" && canManagePartyDue && !partyId)}>
                  {placing ? <><Spinner /> {addMoreMode ? "Adding..." : "Placing..."}</> : addMoreMode ? "Add to Running KOT" : cartItems.length > 0 && billTotals.balance === 0 ? "Settle & Print Bill (PAID)" : payMode === "due" && canManagePartyDue ? `Save ${inr(partyDueAmount)} due & print` : "Place an Order"}
                </PrimaryButton>
              </div>
            )}
            {existingOrder && !addMoreMode && (
              <div className="ep-pos-primary-actions">
                {existingOrder.paid && <div style={{ padding: 8, borderRadius: 6, background: C.greenLight, color: C.green, fontWeight: 900, fontSize: 12, textAlign: "center", border: "1px solid " + C.green, marginBottom: 6 }}>PAID</div>}
                {advanceInvalid && <small className="ep-pos-validation">Advance total se zyada hai ya valid number nahi hai.</small>}
                {balanceDue === 0 && <button className="ep-pos-collect-pay is-paid-settle" onClick={handlePaidPrint} disabled={placing}>{placing ? <Spinner /> : "Print Bill (Paid)"}</button>}
                <div className="ep-pos-order-actions">
                  <button title="Save changes" aria-label="Save changes" onClick={handleSaveBill} disabled={placing || !!existingOrder.paid}>💾 Save</button>
                  <button title="Print KOT" aria-label="Print KOT" onClick={() => printKOT(existingOrder)} disabled={placing}>🧾 KOT</button>
                  <button title="Print invoice" aria-label="Print invoice" onClick={handlePrintBill} disabled={placing}>🖨 Bill</button>
                  {onSplit && !existingOrder.paid && (
                    <button
                      onClick={() => onSplit(existingOrder)}
                      disabled={placing || (existingOrder.items || []).length <= 1}
                      title={(existingOrder.items || []).length <= 1 ? "Add another item to split this bill" : "Split bill"}
                      aria-label="Split bill"
                    >✂ Split</button>
                  )}
                  {!existingOrder.paid && onSwitchAdd && (
                    <button onClick={onSwitchAdd} disabled={placing} title="Add items" aria-label="Add items">+ Items</button>
                  )}
                </div>
                {isOwner && !existingOrder.paid && (
                  <button className="ep-pos-cancel-order" onClick={() => setCancelOpen(true)}>Cancel order</button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="ep-pos-shortcut-ribbon" style={{ display: "none" }} aria-label="Keyboard shortcuts">
        <span><kbd>/</kbd> Search</span>
        <span><kbd>F2</kbd> Print KOT</span>
        {onQuickKharcha && <span><kbd>F4</kbd> Quick Kharcha</span>}
        <span><kbd>F12</kbd> Place / Settle Order</span>
      </div>

      {billingDetail && (
        <div className="ep-pos-detail-overlay" onClick={() => setBillingDetail(null)}>
          <section className="ep-pos-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="ep-pos-detail-title" onClick={event => event.stopPropagation()}>
            <div className="ep-pos-detail-heading">
              <h2 id="ep-pos-detail-title">{billingDetail === "discount" ? "Discount" : "GST"}</h2>
              <button type="button" className="ep-pos-detail-close" aria-label="Close" onClick={() => setBillingDetail(null)}>×</button>
            </div>
            {billingDetail === "discount" ? (
              <>
                <div className="ep-pos-detail-options" aria-label="Discount percentage">
                  {[0, 5, 10, 20].map(value => (
                    <button key={value} type="button" disabled={!isOwner} className={discountDraft === String(value) ? "is-selected" : ""} onClick={() => setDiscountDraft(String(value))}>{value}%</button>
                  ))}
                </div>
                <label className="ep-pos-detail-field">
                  <span>Custom %</span>
                  <input type="number" min={0} max={100} disabled={!isOwner} value={discountDraft} onChange={event => setDiscountDraft(event.target.value)} />
                </label>
                <label className="ep-pos-detail-field ep-pos-cash-discount-field">
                  <span>Cash discount</span>
                  <input aria-label="Cash discount" type="number" min={0} max={grossSub - discAmt + gstAmt} value={cashDiscount || ""} onChange={e => setCashDiscount(Math.min(grossSub - discAmt + gstAmt, Math.max(0, Number(e.target.value) || 0)))} placeholder="₹" />
                </label>
                {discountPreviewRate > 0 && (
                  <div style={{ margin: "10px 0" }}>
                    <strong style={{ display: "block", marginBottom: 7, color: C.ink, fontSize: 12 }}>Discount reason</strong>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {["Regular", "Owner Comp", "Complaint", "Staff Meal", "Other"].map(reason => (
                        <button key={reason} type="button" aria-pressed={discountReasonDraft === reason} onClick={() => setDiscountReasonDraft(reason)} style={{ border: `1px solid ${discountReasonDraft === reason ? C.gold : C.line}`, borderRadius: 16, padding: "6px 9px", background: discountReasonDraft === reason ? C.gold : C.card, color: discountReasonDraft === reason ? "#fff" : C.ink, fontSize: 11, fontWeight: 800, cursor: "pointer" }}>{reason}</button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="ep-pos-detail-preview">
                  <div><span>Subtotal</span><strong>{inr(grossSub)}</strong></div>
                  <div><span>Discount amount</span><strong>-{inr(discountPreviewAmount)}</strong></div>
                  <div className="is-total"><span>Discount ke baad</span><strong>{inr(Math.max(0, grossSub - discountPreviewAmount))}</strong></div>
                </div>
                {!isOwner && <p className="ep-pos-detail-notice">Discount sirf owner de sakta hai.</p>}
                <div className="ep-pos-detail-actions">
                  <button type="button" disabled={!isOwner} onClick={() => { setHappyHourApplied(false); setDiscount(0); setDiscountReason(""); setDiscountReasonDraft(""); setBillingDetail(null); syncBillPricingLive(0, "", gstRate); }}>Remove</button>
                  <button type="button" disabled={!isOwner || (discountPreviewRate > 0 && !discountReasonDraft)} onClick={() => { setHappyHourApplied(false); setDiscount(discountPreviewRate); setDiscountReason(discountPreviewRate > 0 ? discountReasonDraft : ""); setBillingDetail(null); syncBillPricingLive(discountPreviewRate, discountPreviewRate > 0 ? discountReasonDraft : "", gstRate); }}>Apply</button>
                </div>
              </>
            ) : (
              <>
                <div className="ep-pos-detail-options" aria-label="GST rate">
                  {[0, 5, 12, 18].map(value => (
                    <button key={value} type="button" className={gstDraft === String(value) ? "is-selected" : ""} onClick={() => setGstDraft(String(value))}>{value === 0 ? "No GST" : `${value}%`}</button>
                  ))}
                </div>
                <div className="ep-pos-detail-preview">
                  <div><span>Taxable amount</span><strong>{inr(gstPreviewTaxable)}</strong></div>
                  <div><span>GST amount</span><strong>+{inr(gstPreviewAmount)}</strong></div>
                  <div className="is-total"><span>Final total</span><strong>{inr(gstPreviewTotal)}</strong></div>
                </div>
                <div className="ep-pos-detail-actions">
                  <button type="button" onClick={() => { setGstRate(0); setBillingDetail(null); syncBillPricingLive(discount, discountReason, 0); }}>Remove</button>
                  <button type="button" onClick={() => { const nextGst = Number(gstDraft) || 0; setGstRate(nextGst); setBillingDetail(null); syncBillPricingLive(discount, discountReason, nextGst); }}>Apply</button>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      <ModalShell C={C} open={cancelOpen} onClose={() => setCancelOpen(false)} isMobile={isMobile} title="Order cancel karein?" icon="🗑️" maxWidth={360}>
        <input value={cancelReason} onChange={e => setCancelReason(e.target.value)} placeholder="Reason (optional)" style={{ width: "100%", boxSizing: "border-box", padding: 10, border: "1px solid " + C.line, borderRadius: 8, background: C.card, color: C.ink, marginBottom: 14 }} />
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => setCancelOpen(false)} style={{ flex: 1, padding: 12, borderRadius: 8, border: "1px solid " + C.line, background: "transparent", color: C.ink, fontWeight: 700, cursor: "pointer" }}>Nahi</button>
          <button onClick={cancelOrder} disabled={placing} style={{ flex: 1, padding: 12, borderRadius: 8, border: "none", background: C.red, color: "#fff", fontWeight: 800, cursor: "pointer" }}>Haan, Cancel</button>
        </div>
      </ModalShell>

      <ModalShell C={C} open={addMenuOpen} onClose={() => setAddMenuOpen(false)} isMobile={isMobile} title="Naya menu item" icon="🍽️" maxWidth={400}>
        <div style={{ fontSize: 11, fontWeight: 800, color: C.gray, marginBottom: 4 }}>ITEM KA NAAM</div>
        <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Jaise: Paneer Tikka" style={{ width: "100%", boxSizing: "border-box", padding: 11, border: "1px solid " + C.line, borderRadius: 8, fontSize: 14, background: C.card, color: C.ink, marginBottom: 12, outline: "none" }} />
        <div style={{ fontSize: 11, fontWeight: 800, color: C.gray, marginBottom: 4 }}>RATE (₹)</div>
        <input type="number" inputMode="decimal" min="0" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} placeholder="200" style={{ width: "100%", boxSizing: "border-box", padding: 11, border: "1px solid " + C.line, borderRadius: 8, fontSize: 14, background: C.card, color: C.ink, marginBottom: 12, outline: "none" }} />
        <div style={{ fontSize: 11, fontWeight: 800, color: C.gray, marginBottom: 6 }}>CATEGORY</div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8, maxHeight: 120, overflowY: "auto" }}>
          {Array.from(new Set(menu.map((m) => m.category).filter(Boolean))).map((c) => (
            <button key={c} onClick={() => setNewCat(c)} style={{ padding: "6px 12px", borderRadius: 20, border: "1px solid " + (newCat === c ? C.gold : C.line), background: newCat === c ? C.gold : C.card, color: newCat === c ? "#fff" : C.gray, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>{c}</button>
          ))}
        </div>
        <input value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="Ya nayi category likho" style={{ width: "100%", boxSizing: "border-box", padding: 11, border: "1px solid " + C.line, borderRadius: 8, fontSize: 14, background: C.card, color: C.ink, marginBottom: 16, outline: "none" }} />
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => setAddMenuOpen(false)} style={{ flex: 1, padding: 12, borderRadius: 8, border: "1px solid " + C.line, background: "transparent", color: C.ink, fontWeight: 700, cursor: "pointer" }}>Cancel</button>
          <button onClick={saveMenuItem} disabled={savingMenu} style={{ flex: 1, padding: 12, borderRadius: 8, border: "none", background: C.green, color: "#fff", fontWeight: 800, cursor: savingMenu ? "not-allowed" : "pointer" }}>{savingMenu ? <Spinner /> : "Save"}</button>
        </div>
      </ModalShell>

      <ModalShell C={C} open={collectOpen} onClose={() => setCollectOpen(false)} isMobile={isMobile} title="Collect Payment" icon="💳" maxWidth={440}>
        <div style={{ color: C.gray, fontSize: 13, textAlign: "center", marginBottom: 14 }}>Payable amount <strong style={{ color: C.ink, fontSize: 20 }}>{inr(amountToBePaid)}</strong></div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          {[
            ["cash", "Cash", C.green],
            ["upi", "UPI", C.blue],
            ["due", "Due", C.amber],
            ["card", "Card", C.gold],
            ["split", "Split (Cash + UPI)", C.gold],
          ].map(([mode, label, color]) => (
            <button key={mode} type="button" aria-pressed={collectMode === mode} onClick={() => chooseCollectMode(mode)} style={{ minHeight: 62, border: `2px solid ${collectMode === mode ? color : C.line}`, borderRadius: 12, background: collectMode === mode ? C.cardAlt : C.card, color: collectMode === mode ? color : C.ink, fontWeight: 900, fontSize: mode === "split" ? 13 : 17, cursor: "pointer", fontFamily: "inherit" }}>{label}</button>
          ))}
        </div>
        {collectMode === "split" && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 14 }}>
            <label style={{ display: "grid", gap: 5, color: C.gray, fontSize: 12, fontWeight: 800 }}>
              Cash ₹
              <input aria-label="Cash amount" type="number" min="0" max={amountToBePaid} step="0.01" value={splitCash} onChange={event => {
                const nextCash = event.target.value;
                setSplitCash(nextCash);
                setPartialOnline(String(roundBillAmount(Math.max(0, amountToBePaid - roundBillAmount(Number(nextCash) || 0)))));
              }} style={{ width: "100%", boxSizing: "border-box", padding: 10, border: `1px solid ${C.line}`, borderRadius: 8, background: C.cardAlt, color: C.ink }} />
            </label>
            <label style={{ display: "grid", gap: 5, color: C.gray, fontSize: 12, fontWeight: 800 }}>
              UPI ₹
              <input aria-label="UPI amount" type="number" min="0" max={amountToBePaid} step="0.01" value={partialOnline} onChange={event => {
                const nextUpi = event.target.value;
                setPartialOnline(nextUpi);
                setSplitCash(String(roundBillAmount(amountToBePaid - roundBillAmount(Number(nextUpi) || 0))));
              }} style={{ width: "100%", boxSizing: "border-box", padding: 10, border: `1px solid ${C.line}`, borderRadius: 8, background: C.cardAlt, color: C.ink }} />
            </label>
            <div style={{ gridColumn: "1 / -1", color: collectSplitInvalid ? C.red : C.green, fontSize: 12, fontWeight: 800, textAlign: "right" }}>
              Cash + UPI = {inr((Number(splitCash) || 0) + (Number(partialOnline) || 0))}
            </div>
          </div>
        )}
        {collectMode === "due" && (
          <div style={{ display: "grid", gap: 9, marginTop: 14 }}>
            <div style={{ color: C.amber, fontSize: 12, fontWeight: 800 }}>Party / Credit Sale details</div>
            <input aria-label="Due customer or party name" value={dueCustomerName} onChange={event => { setDueCustomerName(event.target.value); setCustName(event.target.value); }} placeholder="Customer / party name" maxLength={80} style={{ width: "100%", boxSizing: "border-box", padding: 11, border: `1px solid ${C.line}`, borderRadius: 8, background: C.cardAlt, color: C.ink }} />
            <input aria-label="Due customer phone" value={dueCustomerPhone} onChange={event => { setDueCustomerPhone(event.target.value); setCustPhone(event.target.value); }} placeholder="Phone number" inputMode="tel" maxLength={20} style={{ width: "100%", boxSizing: "border-box", padding: 11, border: `1px solid ${C.line}`, borderRadius: 8, background: C.cardAlt, color: C.ink }} />
            {canManagePartyDue && (
              <select aria-label="Credit party" value={partyId} onChange={event => {
                const party = filteredParties.find(item => item.id === event.target.value);
                if (party) {
                  selectParty(party);
                  setDueCustomerName(String(party.name || ""));
                  setDueCustomerPhone(String(party.phone || ""));
                }
                else setPartyId("");
              }} style={{ width: "100%", boxSizing: "border-box", padding: 11, border: `1px solid ${C.line}`, borderRadius: 8, background: C.cardAlt, color: C.ink }}>
                <option value="">Select party</option>
                {filteredParties.map(party => <option key={party.id} value={party.id}>{party.name || party.id}{party.phone ? ` · ${party.phone}` : ""}</option>)}
              </select>
            )}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <SecondaryButton onClick={() => setCollectOpen(false)}>Cancel</SecondaryButton>
          <PrimaryButton disabled={placing || collectSplitInvalid} onClick={confirmCollect}>{placing ? "Processing…" : `Confirm ${collectMode.toUpperCase()} · ${inr(amountToBePaid)}`}</PrimaryButton>
        </div>
      </ModalShell>

      {/* STICKY MOBILE CART BAR */}
      {isMobile && mobileBillingTab === "menu" && cartItems.length > 0 && !(existingOrder && addMoreMode) && (
        <div className="ep-mobile-cart-bar">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 10, color: C.gray, fontWeight: 800, textTransform: "uppercase" }}>{cartItems.length} items</div>
            <div style={{ fontSize: 20, fontWeight: 900, color: C.goldText, fontFamily: "monospace" }}>{inr(existingOrder && !addMoreMode ? balanceDue : totalAmount)}</div>
          </div>
          <button type="button" onClick={() => setMobileBillingTab("order")} style={{ minWidth: 118, padding: "10px 14px", border: "none", borderRadius: 8, background: `linear-gradient(135deg, ${C.gold} 0%, ${C.goldDark} 100%)`, color: "#fff", fontWeight: 900, fontSize: 13, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>View Order</button>
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// AUDIT LOG
// ===========================================================================
const logAudit = async (action, details = {}) => {
  try { await addDoc(collection(db, "auditLogs"), { action, ...details, by: auth.currentUser?.uid || "", at: Date.now() }); } catch (e) {}
};

// ===========================================================================
// REPORTS / DUE / STOCK (unchanged from previous premium version)
// ===========================================================================
function ReportsExtra({ C, isMobile, orders, rangeLabel, rangeBounds }) {
  const toast = useToast();
  const [partyLedgerEntries, setPartyLedgerEntries] = useState([]);
  useEffect(() => {
    let active = true;
    getDocs(query(
      collection(db, "partyLedger"),
      where("createdAt", ">=", rangeBounds.start),
      where("createdAt", "<", rangeBounds.end),
    )).then(snapshot => {
      if (active) setPartyLedgerEntries(snapshot.docs.map(entry => entry.data()));
    }).catch(error => {
      if (active) toast(`Party ledger report load nahi hui: ${getErrorMessage(error)}`, "error");
    });
    return () => { active = false; };
  }, [rangeBounds.start, rangeBounds.end]);
  const valid = orders.filter(o => o.status !== "cancelled");
  const paidOrders = valid.filter(o => o.paid);
  const collectedOrders = valid.filter(o => collectedAmount(o) > 0);
  const itemMap = {};
  paidOrders.forEach(o => (o.items || []).forEach(it => {
    const k = it.name + (it.portion ? ` (${it.portion})` : "");
    if (!itemMap[k]) itemMap[k] = { qty: 0, amt: 0 };
    itemMap[k].qty += it.qty;
    itemMap[k].amt += it.price * it.qty;
  }));
  const topItems = Object.entries(itemMap).sort((a, b) => b[1].qty - a[1].qty).slice(0, 10);
  const maxQty = topItems.length ? topItems[0][1].qty : 1;
  const pay = { cash: 0, upi: 0, card: 0, split: 0 };
  collectedOrders.forEach(o => {
    const breakdown = paymentBreakdown(o);
    Object.keys(pay).forEach((mode) => { pay[mode] += breakdown[mode]; });
  });
  const creditSales = partyLedgerEntries.reduce((total, entry) => total + partyCreditSalesMovement(entry), 0);
  const partyPayments = partyLedgerEntries.reduce((total, entry) => {
    const amount = partyLedgerTenderMovement(entry);
    if (!amount) return total;
    const mode = entry.mode === "upi" ? "upi" : entry.mode === "card" ? "card" : entry.mode === "cash" ? "cash" : "split";
    pay[mode] += amount;
    return total + amount;
  }, 0);
  const dueTotal = valid.filter(o => (o.paymentStatus === "due" || o.paymentStatus === "partial") && !o.paid).reduce((s, o) => s + outstandingDue(o), 0);
  const collected = collectedOrders.reduce((s, o) => s + collectedAmount(o), partyPayments);
  const settleDiscount = collectedOrders.reduce((s, o) => s + (Number(o.settleDiscount) || 0), 0);
  const cancelled = orders.length - valid.length;

  const exportCsv = () => exportOrdersCsv(orders, rangeLabel);

  const closeDay = () => {
    const row = (k, v) => `<tr><td>${k}</td><td style="text-align:right">${v}</td></tr>`;
    printHtml("Day Close", `<h2>${RESTAURANT.name}</h2><div class="c">DAY CLOSING - ${rangeLabel}</div><div class="c">${new Date().toLocaleString("en-IN")}</div><div class="line"></div><table>${row("Total orders", orders.length)}${row("Cancelled", cancelled)}${row("Paid orders", paidOrders.length)}</table><div class="line"></div><table>${row("Cash", inr(pay.cash))}${row("UPI", inr(pay.upi))}${row("Card", inr(pay.card))}${row("Split (unallocated)", inr(pay.split))}${row("Credit sales", inr(creditSales))}${row("Settle discount", inr(settleDiscount))}${row("<b>Total collected</b>", "<b>" + inr(collected) + "</b>")}${row("Due pending", inr(dueTotal))}</table><div class="line"></div><div class="c">- End of report -</div>`);
  };

  const box = { background: C.card, border: `1px solid ${C.line}`, borderRadius: 14, padding: isMobile ? 14 : 20, marginBottom: 24 };
  return (
    <>
      <div style={box}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
          <div style={{ fontSize: isMobile ? 13 : 15, fontWeight: 800, color: C.ink }}>Payment Split - {rangeLabel}</div>
          <div style={{ display: "flex", gap: 6 }}>
            <button onClick={exportCsv} style={{ padding: "7px 12px", borderRadius: 8, border: `1.5px solid ${C.blue}`, background: "transparent", color: C.blue, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>CSV</button>
            <button onClick={closeDay} style={{ padding: "7px 12px", borderRadius: 8, border: "none", background: C.red, color: "#fff", fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Close Day</button>
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(auto-fit, minmax(110px, 1fr))", gap: 10 }}>
          {[["Cash", pay.cash, C.green], ["UPI", pay.upi, C.blue], ["Card", pay.card, C.amber], ["Split (unallocated)", pay.split, C.gray], ["Credit sales", creditSales, C.red], ["Settle discount", settleDiscount, C.amber], ["Due", dueTotal, C.red]].map(([l, v, c]) => (
            <div key={l} style={{ background: C.cardAlt, borderRadius: 10, padding: isMobile ? 10 : 12 }}>
              <div style={{ fontSize: 10, color: C.gray, fontWeight: 800 }}>{l}</div>
              <div style={{ fontSize: isMobile ? 15 : 18, fontWeight: 900, color: c, fontFamily: "monospace", marginTop: 4 }}>{inr(v)}</div>
            </div>
          ))}
        </div>
      </div>
      <div style={box}>
        <div style={{ fontSize: isMobile ? 13 : 15, fontWeight: 800, color: C.ink, marginBottom: 14 }}>Top Selling - {rangeLabel}</div>
        {topItems.length === 0 && <div style={{ textAlign: "center", padding: 16, color: C.gray, fontSize: 13 }}>Koi paid sale nahi</div>}
        {topItems.map(([name, d], i) => (
          <div key={name} style={{ marginBottom: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3, gap: 8 }}>
              <span style={{ fontSize: isMobile ? 12 : 13, fontWeight: 700, color: C.ink, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>#{i+1} {name}</span>
              <span style={{ fontSize: isMobile ? 11 : 12, fontWeight: 800, color: C.gray, fontFamily: "monospace", flexShrink: 0 }}>{d.qty} sold</span>
            </div>
            <div style={{ background: C.line, height: 6, borderRadius: 3, overflow: "hidden" }}>
              <div style={{ width: `${(d.qty / maxQty) * 100}%`, height: "100%", background: C.red, borderRadius: 3, transition: "width 0.5s" }} />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function DueLedger({ C, isMobile, orders }) {
  const toast = useToast();
  const dues = orders.filter(o => (o.paymentStatus === "due" || o.paymentStatus === "partial")
    && o.status !== "cancelled" && !o.paid && !o.partyId);
  const total = dues.reduce((s, o) => s + outstandingDue(o), 0);
  const editDue = async (o) => {
    if (isBrowserOffline()) { toast("Editing due details needs an internet connection.", "warning"); return; }
    const n = window.prompt("Customer ka naam?", o.dueName && o.dueName !== "Unknown" ? o.dueName : "");
    if (n === null) return;
    if (!n.trim()) { toast("Naam zaroori hai", "warning"); return; }
    const p = (window.prompt("Phone (10 digit)?", o.duePhone || "") || "").replace(/\D/g, "");
    if (p.length < 10) { toast("Sahi 10 digit phone zaroori hai", "warning"); return; }
    try {
      await updateDoc(doc(db, "orders", o.id), { dueName: n.trim(), duePhone: p });
      logAudit("due_edited", { orderId: o.id, total: outstandingDue(o) });
      toast("Due update ho gaya", "success");
    } catch (e) { toast(e.message, "error"); }
  };
  const settle = async (o, mode) => {
    if (isBrowserOffline()) { toast("Settling due needs an internet connection.", "warning"); return; }
    try {
      const paidAt = Date.now();
      await runTransaction(db, async tx => {
        const orderRef = doc(db, "orders", o.id);
        const orderSnap = await tx.get(orderRef);
        if (!orderSnap.exists()) throw new Error("Bill ab maujood nahi hai.");
        const live = orderSnap.data();
        if (live.partyId) throw new Error("Party ka due Parties screen se settle karein.");
        if (live.paid || !["due", "partial"].includes(live.paymentStatus)) {
          throw new Error("Yeh due pehle hi settle ho chuka hai.");
        }
        const amount = outstandingDue(live);
        if (amount <= 0) throw new Error("Is bill ka due balance zero hai.");
        const originalPaid = Math.max(0, Number(live.amountPaid ?? live.advanceReceived) || 0);
        const priorTenders = live.duePaymentSplit || live.paymentSplit || {
          cash: String(live.duePaymentMode || live.payment || "").toLowerCase() === "cash" ? originalPaid : 0,
          online: String(live.duePaymentMode || live.payment || "").toLowerCase() === "upi" ? originalPaid : 0,
          card: String(live.duePaymentMode || live.payment || "").toLowerCase() === "card" ? originalPaid : 0,
        };
        tx.update(orderRef, {
          paid: true,
          paymentStatus: "paid",
          paidAt,
          paidBy: auth.currentUser?.uid || "",
          settledFromDue: true,
          settlementPaymentMode: mode,
          settlementAmount: (Number(live.settlementAmount) || 0) + amount,
          amountDue: 0,
          dueAmount: 0,
          duePaymentSplit: {
            cash: (Number(priorTenders.cash) || 0) + (mode === "cash" ? amount : 0),
            online: (Number(priorTenders.online) || 0) + (mode === "upi" ? amount : 0),
            card: (Number(priorTenders.card) || 0) + (mode === "card" ? amount : 0),
          },
        });
      });
      logAudit("due_settled", { orderId: o.id, total: outstandingDue(o), mode });
      toast(`Due settled (${mode})`, "success");
    } catch (e) { toast(e.message, "error"); }
  };
  if (dues.length === 0) return null;
  return (
    <div style={{ background: C.card, border: `1px solid ${C.red}`, borderRadius: 14, padding: isMobile ? 14 : 20, marginBottom: 24 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, gap: 8 }}>
        <div style={{ fontSize: isMobile ? 13 : 15, fontWeight: 800, color: C.ink }}>Due Ledger</div>
        <div style={{ fontSize: isMobile ? 14 : 16, fontWeight: 900, color: C.goldText, fontFamily: "monospace" }}>{inr(total)}</div>
      </div>
      {dues.sort((a, b) => b.createdAt - a.createdAt).map(o => (
        <div key={o.id} style={{ background: C.cardAlt, borderRadius: 10, padding: 12, marginBottom: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 800, fontSize: isMobile ? 13 : 14, color: C.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{o.dueName || "Unknown"} {o.duePhone ? `- ${o.duePhone}` : ""}</div>
              <div style={{ fontSize: 11, color: C.gray, marginTop: 2 }}>{o.orderType === "parcel" ? "Parcel" : "Table " + o.table} - {new Date(o.dueAt || o.createdAt).toLocaleDateString("en-IN")}</div>
            </div>
            <div style={{ textAlign: "right", flexShrink: 0 }}>
              <div style={{ fontWeight: 900, color: C.goldText, fontFamily: "monospace", fontSize: isMobile ? 14 : 15 }}>{inr(outstandingDue(o))}</div>
              {Number(o.amountPaid) > 0 && <small style={{ display: "block", marginTop: 2, color: C.gray, fontSize: 10 }}>Received {inr(o.amountPaid)} of {inr(o.finalTotal || 0)}</small>}
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
            <button onClick={() => settle(o, "cash")} style={{ flex: 1, padding: 8, border: "none", borderRadius: 6, background: C.green, color: "#fff", fontWeight: 800, fontSize: 11, cursor: "pointer", fontFamily: "inherit" }}>Cash</button>
            <button onClick={() => settle(o, "upi")} style={{ flex: 1, padding: 8, border: "none", borderRadius: 6, background: C.blue, color: "#fff", fontWeight: 800, fontSize: 11, cursor: "pointer", fontFamily: "inherit" }}>UPI</button>
            <button onClick={() => editDue(o)} style={{ padding: "8px 10px", border: `1.5px solid ${C.gray}`, borderRadius: 6, background: "transparent", color: C.gray, fontWeight: 800, fontSize: 11, cursor: "pointer", fontFamily: "inherit" }}>Edit</button>
            <button onClick={() => whatsappBill(o)} style={{ padding: "8px 10px", border: `1.5px solid ${C.green}`, borderRadius: 6, background: "transparent", color: C.green, fontWeight: 800, fontSize: 11, cursor: "pointer", fontFamily: "inherit" }}>WA</button>
          </div>
        </div>
      ))}
    </div>
  );
}
// ===========================================================================
// INVENTORY (SAMAN) - kitchen raw-material stock register
// Firestore: inventory/items (list), inventory/day_YYYY-MM-DD (entries), inventory/state (current stock)
// Paste this whole block just ABOVE the "// ERROR BOUNDARY" section of your staff file.
// ===========================================================================
const INV_DEFAULT = [
  ["मैदा", "आटा/मैदा/नूडल्स", "kg", 35, 7],
  ["आटा", "आटा/मैदा/नूडल्स", "kg", 20, 4],
  ["चाउमिन", "आटा/मैदा/नूडल्स", "pc", 10, 2],
  ["पास्ता", "आटा/मैदा/नूडल्स", "pc", 4, 1],
  ["ब्रेड क्रम्ब", "आटा/मैदा/नूडल्स", "pc", 5, 1],
  ["आरारोट", "आटा/मैदा/नूडल्स", "kg", 0, 0],
  ["रिफाइंड तेल", "तेल/चावल/नमक/चीनी", "L", 80, 16],
  ["सरसों तेल", "तेल/चावल/नमक/चीनी", "kg", 4, 1],
  ["बासमती / टेबल राइस", "तेल/चावल/नमक/चीनी", "kg", 45, 9],
  ["नमक", "तेल/चावल/नमक/चीनी", "kg", 10, 2],
  ["चीनी", "तेल/चावल/नमक/चीनी", "kg", 10, 2],
  ["घी", "तेल/चावल/नमक/चीनी", "kg", 6, 2],
  ["शहद", "तेल/चावल/नमक/चीनी", "kg", 1, 1],
  ["चिली सॉस", "सॉस", "pc", 5, 1],
  ["टमाटो सॉस", "सॉस", "pc", 5, 1],
  ["सोया सॉस", "सॉस", "pc", 5, 1],
  ["वेनिगर", "सॉस", "pc", 3, 1],
  ["अजीनो मोटो", "सॉस", "kg", 0, 0],
  ["केवड़ा जल", "सॉस", "pc", 0, 0],
  ["सेज़वान सॉस", "सॉस", "pc", 4, 1],
  ["ग्रीन चिली सॉस", "सॉस", "pc", 2, 1],
  ["मेयोनीज़", "सॉस", "kg", 5, 1],
  ["पिज़्ज़ा सॉस", "सॉस", "pc", 3, 1],
  ["ओरेगैनो + चिली फ्लेक्स", "सॉस", "pc", 3, 1],
  ["BBQ सॉस", "सॉस", "pc", 2, 1],
  ["जीरा पाउडर", "पाउडर मसाले", "pc", 2, 1],
  ["मिक्स मसाला", "पाउडर मसाले", "pc", 3, 1],
  ["लाल मिर्च पाउडर", "पाउडर मसाले", "pc", 3, 1],
  ["हल्दी पाउडर", "पाउडर मसाले", "pc", 2, 1],
  ["धनिया पाउडर", "पाउडर मसाले", "pc", 4, 1],
  ["कश्मीरी मिर्च", "पाउडर मसाले", "pc", 3, 1],
  ["चिकन मसाला", "पाउडर मसाले", "pc", 3, 1],
  ["मीट मसाला", "पाउडर मसाले", "pc", 2, 1],
  ["बिरयानी मसाला", "पाउडर मसाले", "pc", 4, 1],
  ["कस्तूरी मेथी", "पाउडर मसाले", "pc", 3, 1],
  ["तंदूरी मसाला", "पाउडर मसाले", "pc", 3, 1],
  ["टिक्का मसाला", "पाउडर मसाले", "pc", 3, 1],
  ["तंदूरी/खाने का रंग", "पाउडर मसाले", "pc", 1, 1],
  ["गरम मसाला", "पाउडर मसाले", "pc", 3, 1],
  ["चाट मसाला", "पाउडर मसाले", "pc", 2, 1],
  ["काली मिर्च पाउडर", "पाउडर मसाले", "pc", 2, 1],
  ["काला नमक", "पाउडर मसाले", "pc", 1, 1],
  ["हींग", "पाउडर मसाले", "pc", 1, 1],
  ["खड़ा जीरा", "खड़े मसाले", "pc", 0, 0],
  ["खड़ा लाल मिर्च", "खड़े मसाले", "pc", 0, 0],
  ["गोलकी", "खड़े मसाले", "gm", 0, 0],
  ["छोटी इलायची", "खड़े मसाले", "pc", 0, 0],
  ["बड़ी इलायची", "खड़े मसाले", "pc", 1, 1],
  ["जावित्री", "खड़े मसाले", "gm", 0, 0],
  ["दालचीनी", "खड़े मसाले", "gm", 100, 20],
  ["तेज पत्ता", "खड़े मसाले", "pc", 2, 1],
  ["लौंग", "खड़े मसाले", "gm", 200, 40],
  ["काजू", "मेवा", "kg", 3, 1],
  ["मगज", "मेवा", "gm", 1000, 200],
  ["बादाम", "मेवा", "gm", 500, 100],
  ["किशमिश", "मेवा", "gm", 500, 100],
  ["चना दाल", "दाल/सोया", "kg", 3, 1],
  ["अरहर दाल", "दाल/सोया", "kg", 8, 2],
  ["सोया चाप", "दाल/सोया", "pc", 40, 8],
  ["उड़द साबुत", "दाल/सोया", "kg", 4, 1],
  ["बूंदी", "दाल/सोया", "kg", 2, 1],
  ["राजमा", "दाल/सोया", "kg", 1, 1],
  ["मैगी (पैकेट)", "मैगी/कॉर्न/छोले-भटूरे", "pc", 100, 20],
  ["काबुली चना (छोले)", "मैगी/कॉर्न/छोले-भटूरे", "kg", 8, 2],
  ["छोले मसाला", "मैगी/कॉर्न/छोले-भटूरे", "pc", 3, 1],
  ["सूजी", "मैगी/कॉर्न/छोले-भटूरे", "kg", 3, 1],
  ["अनारदाना", "मैगी/कॉर्न/छोले-भटूरे", "gm", 250, 50],
  ["स्प्रिंग रोल शीट", "मैगी/कॉर्न/छोले-भटूरे", "pc", 50, 10],
  ["पनीर", "ताज़ा सामान", "kg", 40, 8],
  ["प्याज़", "ताज़ा सामान", "kg", 80, 16],
  ["टमाटर", "ताज़ा सामान", "kg", 50, 10],
  ["अदरक-लहसुन", "ताज़ा सामान", "kg", 10, 2],
  ["दही", "ताज़ा सामान", "kg", 25, 5],
  ["क्रीम/मलाई", "ताज़ा सामान", "L", 8, 2],
  ["बटर", "ताज़ा सामान", "kg", 7, 2],
  ["खमीर/बेकिंग सोडा", "ताज़ा सामान", "pc", 1, 1],
  ["आलू", "ताज़ा सामान", "kg", 40, 8],
  ["पत्तागोभी", "ताज़ा सामान", "kg", 15, 3],
  ["गाजर", "ताज़ा सामान", "kg", 5, 1],
  ["शिमला मिर्च", "ताज़ा सामान", "kg", 12, 3],
  ["मशरूम", "ताज़ा सामान", "kg", 12, 3],
  ["बेबी कॉर्न", "ताज़ा सामान", "kg", 6, 2],
  ["मटर", "ताज़ा सामान", "kg", 5, 1],
  ["पालक", "ताज़ा सामान", "kg", 4, 1],
  ["हरी मिर्च", "ताज़ा सामान", "kg", 3, 1],
  ["धनिया पत्ती", "ताज़ा सामान", "kg", 3, 1],
  ["पुदीना", "ताज़ा सामान", "kg", 1, 1],
  ["नींबू", "ताज़ा सामान", "kg", 3, 1],
  ["स्प्रिंग ओनियन", "ताज़ा सामान", "kg", 4, 1],
  ["सलाद (खीरा/मूली/गाजर)", "ताज़ा सामान", "kg", 8, 2],
  ["स्वीट कॉर्न", "ताज़ा सामान", "kg", 8, 2],
  ["अचार", "ताज़ा सामान", "kg", 2, 1],
  ["चिकन", "चिकन/मटन/मछली/अंडा", "kg", 80, 16],
  ["मटन", "चिकन/मटन/मछली/अंडा", "kg", 12, 3],
  ["मछली", "चिकन/मटन/मछली/अंडा", "kg", 10, 2],
  ["अंडा", "चिकन/मटन/मछली/अंडा", "tray", 8, 2],
  ["पिज़्ज़ा बेस", "पिज़्ज़ा/बर्गर/रोल/सैंडविच", "pc", 30, 6],
  ["मोज़ेरेला चीज़", "पिज़्ज़ा/बर्गर/रोल/सैंडविच", "kg", 5, 1],
  ["चीज़ स्लाइस", "पिज़्ज़ा/बर्गर/रोल/सैंडविच", "pc", 100, 20],
  ["बर्गर बन", "पिज़्ज़ा/बर्गर/रोल/सैंडविच", "pc", 60, 12],
  ["सैंडविच ब्रेड", "पिज़्ज़ा/बर्गर/रोल/सैंडविच", "pkt", 10, 2],
  ["फ्रेंच फ्राइज़ (फ्रोज़न)", "पिज़्ज़ा/बर्गर/रोल/सैंडविच", "kg", 15, 3],
  ["KFC/क्रिस्पी कोटिंग मिक्स", "पिज़्ज़ा/बर्गर/रोल/सैंडविच", "pc", 3, 1],
  ["वेज क्रिस्पी बर्गर पैटी", "पिज़्ज़ा/बर्गर/रोल/सैंडविच", "pc", 40, 8],
  ["ओलिव + जलापेनो", "पिज़्ज़ा/बर्गर/रोल/सैंडविच", "pc", 2, 1],
  ["दूध", "शेक/ड्रिंक/चाय", "L", 120, 24],
  ["आइसक्रीम (वनीला)", "शेक/ड्रिंक/चाय", "L", 15, 3],
  ["आइसक्रीम (चॉकलेट)", "शेक/ड्रिंक/चाय", "L", 8, 2],
  ["मैंगो पल्प", "शेक/ड्रिंक/चाय", "pc", 4, 1],
  ["स्ट्रॉबेरी क्रश", "शेक/ड्रिंक/चाय", "pc", 2, 1],
  ["बटरस्कॉच क्रश", "शेक/ड्रिंक/चाय", "pc", 2, 1],
  ["चॉकलेट सिरप", "शेक/ड्रिंक/चाय", "pc", 4, 1],
  ["ब्लू कुराकाओ सिरप", "शेक/ड्रिंक/चाय", "pc", 2, 1],
  ["मिंट सिरप", "शेक/ड्रिंक/चाय", "pc", 2, 1],
  ["कॉफी पाउडर", "शेक/ड्रिंक/चाय", "gm", 1000, 200],
  ["चायपत्ती", "शेक/ड्रिंक/चाय", "kg", 2, 1],
  ["किटकैट", "शेक/ड्रिंक/चाय", "pc", 20, 4],
  ["ओरियो बिस्किट", "शेक/ड्रिंक/चाय", "pkt", 10, 2],
  ["कोल्ड ड्रिंक", "शेक/ड्रिंक/चाय", "crate", 5, 1],
  ["सोडा", "शेक/ड्रिंक/चाय", "bottle", 24, 5],
  ["आइसक्रीम (स्ट्रॉबेरी)", "शेक/ड्रिंक/चाय", "L", 4, 1],
  ["आइसक्रीम (बटरस्कॉच)", "शेक/ड्रिंक/चाय", "L", 4, 1],
  ["कोको/चॉकलेट पाउडर", "शेक/ड्रिंक/चाय", "gm", 1000, 200],
  ["बर्फ", "शेक/ड्रिंक/चाय", "kg", 150, 30],
  ["स्ट्रॉ", "शेक/ड्रिंक/चाय", "pkt", 5, 1],
  ["शेक/पार्सल कप + ढक्कन", "शेक/ड्रिंक/चाय", "pc", 200, 40],
  ["डार्क चॉकलेट", "शेक/ड्रिंक/चाय", "kg", 1, 1],
  ["ग्रीन ऐपल सिरप", "शेक/ड्रिंक/चाय", "pc", 2, 1],
  ["ब्लूबेरी सिरप", "शेक/ड्रिंक/चाय", "pc", 2, 1],
  ["वॉटरमेलन सिरप", "शेक/ड्रिंक/चाय", "pc", 2, 1],
  ["मिनरल वाटर", "शेक/ड्रिंक/चाय", "carton", 5, 1],
  ["रसगुल्ला", "मिठाई/डेज़र्ट", "pc", 60, 12],
  ["राजभोग", "मिठाई/डेज़र्ट", "pc", 30, 6],
  ["गुलाब जामुन", "मिठाई/डेज़र्ट", "pc", 60, 12],
  ["रसमलाई", "मिठाई/डेज़र्ट", "pc", 30, 6],
  ["फ्रूट्स (फ्रूट क्रीम)", "मिठाई/डेज़र्ट", "kg", 5, 1],
  ["फ्रूट कॉकटेल (टिन)", "मिठाई/डेज़र्ट", "pc", 3, 1],
  ["कोयला (तंदूर)", "पैकिंग/अन्य", "kg", 50, 10],
  ["कमर्शियल गैस सिलेंडर", "पैकिंग/अन्य", "pc", 3, 1],
  ["डिस्पोज़ेबल कंटेनर", "पैकिंग/अन्य", "pc", 200, 40],
  ["एल्युमिनियम फॉइल", "पैकिंग/अन्य", "pc", 2, 1],
  ["टिशू पेपर", "पैकिंग/अन्य", "pkt", 5, 1]
];

const invDateKey = (d = new Date()) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const invNum = (v) => (v === "" || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v));
const invFmt = (n) => (n === null ? "" : String(Math.round(n * 100) / 100));
const EMPTY_ROW = { open: "", inn: "", close: "" };

function InventoryPanel({ C, isMobile, isOwner, waiterName }) {
  const toast = useToast();
  const haptic = useHaptic();
  const [items, setItems] = useState(null);
  const [vendors, setVendors] = useState([]);
  const [vendorRates, setVendorRates] = useState([]);
  const [categoryMeta, setCategoryMeta] = useState({});
  const [inventoryHistory, setInventoryHistory] = useState([]);
  const [orderViewMode, setOrderViewMode] = useState("supplier");
  const [expandedOrderGroups, setExpandedOrderGroups] = useState(() => new Set());
  const [manualOrderQty, setManualOrderQty] = useState({});
  const [bulkUnassignedVendorId, setBulkUnassignedVendorId] = useState("");
  const [compareRatesItem, setCompareRatesItem] = useState(null);
  const [parSettingsOpen, setParSettingsOpen] = useState(false);
  const [parDraftItem, setParDraftItem] = useState(null);
  const [date, setDate] = useState(invDateKey());
  const [rows, setRows] = useState({});
  const [baselineRows, setBaselineRows] = useState({});
  const [stockBalances, setStockBalances] = useState({});
  const [stockDocIds, setStockDocIds] = useState({});
  const [editedItems, setEditedItems] = useState([]);
  const [legacyCarryDate, setLegacyCarryDate] = useState("");
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const loadedDateRef = useRef(null);
  dirtyRef.current = dirty;
  const [saving, setSaving] = useState(false);
  const [loadingDay, setLoadingDay] = useState(true);
  const [q, setQ] = useState("");
  const debouncedQ = useDebounce(q, 150);
  const [cat, setCat] = useState("All");
  const [view, setView] = useState("entry");
  const [showAll, setShowAll] = useState(false);

  // Items list (live)
  useEffect(() => {
    const unsub = onSnapshot(doc(db, "inventory", "items"),
      (snap) => setItems(snap.exists() && Array.isArray(snap.data().list) ? snap.data().list : []),
      (e) => { setItems([]); toast("Inventory load nahi hua: " + e.message, "error"); });
    return () => unsub();
  }, []);
  useEffect(() => {
    const unsubscribe = onSnapshot(collection(db, "vendors"), snapshot => {
      setVendors(snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }))
        .filter(vendor => vendor.active !== false)
        .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))));
    }, error => {
      console.error("Inventory vendor list load failed:", error);
      toast(`Vendor contacts load nahi hue: ${getErrorMessage(error)}`, "error");
    });
    return () => unsubscribe();
  }, [toast]);
  useEffect(() => {
    const unsubscribe = onSnapshot(collection(db, "vendorRates"), snapshot => {
      setVendorRates(snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() })));
    }, error => {
      console.warn("Inventory vendor rates load skipped:", error?.message || error);
    });
    return () => unsubscribe();
  }, []);
  useEffect(() => {
    const unsubscribe = onSnapshot(doc(db, "vendorSettings", "main"), snapshot => {
      const data = snapshot.exists() ? snapshot.data() : {};
      setCategoryMeta(data.categoryMeta && typeof data.categoryMeta === "object" ? data.categoryMeta : {});
    }, error => {
      console.warn("Inventory category meta load skipped:", error?.message || error);
    });
    return () => unsubscribe();
  }, []);
  useEffect(() => {
    const unsubscribe = onSnapshot(
      query(collection(db, "inventoryHistory"), orderBy("createdAt", "desc"), limit(50)),
      snapshot => setInventoryHistory(snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }))),
      error => {
        console.error("Inventory history load failed:", error);
        toast(`Stock history load nahi hui: ${getErrorMessage(error)}`, "error");
      },
    );
    return () => unsubscribe();
  }, [toast]);

  const ready = items !== null;

  // Load the selected day (opening auto = last saved closing)
  useEffect(() => {
    if (!ready) return;
    if (dirtyRef.current && loadedDateRef.current === date) return; // unsaved typing: do not reload
    loadedDateRef.current = date;
    let cancelled = false;
    setLoadingDay(true);
    (async () => {
      try {
        const [inventorySnap, daySnap, stSnap] = await Promise.all([
          getDocs(collection(db, "inventory")),
          getDoc(doc(db, "inventory", "day_" + date)),
          getDoc(doc(db, "inventory", "state")),
        ]);
        if (cancelled) return;
        const entries = daySnap.exists() ? (daySnap.data().entries || {}) : {};
        const stock = stSnap.exists() ? (stSnap.data().stock || {}) : {};
        const legacyDays = inventorySnap.docs
          .filter(entry => /^day_\d{4}-\d{2}-\d{2}$/.test(entry.id))
          .map(entry => ({
            date: entry.id.slice(4),
            entries: entry.data().entries || {},
            updatedAt: Number(entry.data().updatedAt) || 0,
          }))
          .filter(entry => entry.date < date)
          .sort((a, b) => b.date.localeCompare(a.date));
        const latestLegacy = legacyDays[0] || null;
        const namedDocs = new Map();
        inventorySnap.docs.forEach(entry => {
          const itemName = normalizeInventoryName(entry.data().name);
          if (!itemName || entry.id === "items" || entry.id === "state" || entry.id.startsWith("day_")) return;
          const previous = namedDocs.get(itemName);
          if (!previous || entry.id.localeCompare(previous.id) < 0) namedDocs.set(itemName, entry);
        });
        const next = {};
        const nextBalances = {};
        const nextStockDocIds = {};
        const stockRecords = [];
        const today = invDateKey();
        const stateDate = String(stSnap.exists() ? stSnap.data().lastDate || "" : "");
        const dayUpdatedAt = daySnap.exists() ? Number(daySnap.data().updatedAt) || 0 : 0;
        const stateUpdatedAt = stSnap.exists() ? Number(stSnap.data().updatedAt) || 0 : 0;
        (items || []).forEach((it) => {
          const namedDoc = namedDocs.get(normalizeInventoryName(it.name));
          const encodedId = inventoryStockDocumentId(it.name);
          const encodedDoc = encodedId ? inventorySnap.docs.find(entry => entry.id === encodedId) : null;
          const encodedMatches = encodedDoc && (!encodedDoc.data().name
            || normalizeInventoryName(encodedDoc.data().name) === normalizeInventoryName(it.name));
          const targetDoc = namedDoc || (encodedMatches ? encodedDoc : null);
          const stockDocId = targetDoc?.id || (encodedDoc && !encodedMatches ? String(it.id) : encodedId || String(it.id));
          const persistentStock = targetDoc
            ? inventoryValue(targetDoc.data().currentStock ?? targetDoc.data().expectedQty)
            : null;
          const hasCurrentStock = targetDoc && inventoryValue(targetDoc.data().currentStock) !== null;
          const stateStock = inventoryValue(stock[it.id]);
          const exactEntry = entries[it.id];
          const dailyStock = stockFromDailyEntry(exactEntry);
          const legacyRecord = dailyStock !== null
            ? { date, entries, updatedAt: dayUpdatedAt }
            : legacyDays.find(record => stockFromDailyEntry(record.entries?.[it.id]) !== null) || null;
          const legacyStock = stockFromDailyEntry(legacyRecord?.entries?.[it.id]);
          const canUseState = stateStock !== null && (!stateDate || stateDate <= date)
            && (!legacyRecord || stateDate >= legacyRecord.date);
          const persistentUpdatedAt = targetDoc
            ? Number(targetDoc.data().lastUpdated ?? targetDoc.data().updatedAt) || 0
            : 0;
          const legacyUpdatedAt = legacyRecord?.updatedAt || 0;
          const liveStockIsNewer = persistentStock !== null && date === today
            && (!legacyRecord || persistentUpdatedAt > legacyUpdatedAt);
          const stateIsNewer = canUseState && date === today
            && (!legacyRecord || stateUpdatedAt > legacyUpdatedAt);
          const carryUpdatedAt = liveStockIsNewer
            ? persistentUpdatedAt
            : stateIsNewer ? stateUpdatedAt : legacyUpdatedAt;
          const carryDate = liveStockIsNewer ? today : stateIsNewer ? stateDate : legacyRecord?.date || today;
          const carryStock = liveStockIsNewer
            ? persistentStock
            : stateIsNewer ? stateStock
              : legacyStock ?? (canUseState ? stateStock : null);
          next[it.id] = exactEntry
            ? { open: invFmt(invNum(exactEntry.open)), inn: invFmt(invNum(exactEntry.inn)), close: invFmt(invNum(exactEntry.close)) }
            : { open: carryStock === null ? "" : invFmt(carryStock), inn: "", close: "" };
          nextBalances[it.id] = date === today ? carryStock : dailyStock;
          nextStockDocIds[it.id] = stockDocId;
          stockRecords.push({ item: it, stockDocId, targetDoc, persistentStock, hasCurrentStock, persistentUpdatedAt, carryStock, carryUpdatedAt, carryDate });
        });
        setRows(next);
        setBaselineRows(next);
        setStockBalances(nextBalances);
        setStockDocIds(nextStockDocIds);
        setEditedItems([]);
        setLegacyCarryDate(latestLegacy?.date || "");
        setDirty(false);

        if (date === today) {
          const migrationRecords = stockRecords.filter(record => (
            record.carryStock !== null
            && (!record.hasCurrentStock || shouldMigrateInventoryBalance(
                record.persistentStock,
                record.persistentUpdatedAt,
                record.carryStock,
                record.carryUpdatedAt,
              ))
          ));
          if (migrationRecords.length) {
            try {
              await runTransaction(db, async tx => {
                const refs = migrationRecords.map(record => doc(db, "inventory", record.stockDocId));
                const stateRef = doc(db, "inventory", "state");
                const [stateSnapshot, ...snapshots] = await Promise.all([
                  tx.get(stateRef),
                  ...refs.map(ref => tx.get(ref)),
                ]);
                const stateStock = stateSnapshot.exists() ? { ...(stateSnapshot.data().stock || {}) } : {};
                const migrationHistory = [];
                let migratedAny = false;
                snapshots.forEach((snapshot, index) => {
                  const { item, carryStock, carryUpdatedAt, carryDate, persistentUpdatedAt, persistentStock, stockDocId } = migrationRecords[index];
                  if (snapshot.exists() && snapshot.data().name
                    && normalizeInventoryName(snapshot.data().name) !== normalizeInventoryName(item.name)) return;
                  const liveUpdatedAt = snapshot.exists()
                    ? Number(snapshot.data().lastUpdated ?? snapshot.data().updatedAt) || 0
                    : 0;
                  if (!shouldMigrateInventoryBalance(
                    inventoryValue(snapshot.data()?.currentStock),
                    liveUpdatedAt,
                    carryStock,
                    carryUpdatedAt,
                  )) return;
                  const patch = {
                    itemId: String(item.id),
                    name: String(item.name),
                    unit: String(item.unit || ""),
                    currentStock: carryStock,
                    expectedQty: carryStock,
                    lastUpdated: carryUpdatedAt || Date.now(),
                    updatedAt: carryUpdatedAt || Date.now(),
                    updatedBy: "legacy-carry-forward",
                  };
                  tx.set(doc(db, "inventory", stockDocId), patch, { merge: true });
                  migratedAny = true;
                  stateStock[String(item.id)] = carryStock;
                  stateStock[stockDocId] = carryStock;
                  if (persistentStock !== null && persistentStock !== carryStock) {
                    migrationHistory.push({
                      itemId: String(item.id),
                      name: String(item.name),
                      unit: String(item.unit || ""),
                      previousStock: persistentStock,
                      quantityDelta: carryStock - persistentStock,
                      currentStock: carryStock,
                      action: "legacy_carry_forward",
                      source: "legacy_migration",
                      date: carryDate,
                      createdAt: Date.now(),
                      updatedBy: "legacy-carry-forward",
                      ref: doc(collection(db, "inventoryHistory")),
                    });
                  }
                });
                if (migrationHistory.length) {
                  migrationHistory.forEach(({ ref, ...entry }) => tx.set(ref, entry));
                }
                if (migratedAny) tx.set(stateRef, { stock: stateStock, updatedAt: Date.now(), updatedBy: "legacy-carry-forward" }, { merge: true });
              });
            } catch (migrationError) {
              console.error("Legacy inventory carry-forward migration failed:", migrationError);
              if (!cancelled) toast(`Purana stock dikh raha hai, lekin permanent migration nahi ho saki: ${getErrorMessage(migrationError)}`, "error");
            }
          }
        }
      } catch (e) { if (!cancelled) toast("Day load error: " + e.message, "error"); }
      finally { if (!cancelled) setLoadingDay(false); }
    })();
    return () => { cancelled = true; };
  }, [date, ready, items]);

  const setField = (id, field, val) => {
    setRows((prev) => ({ ...prev, [id]: { ...(prev[id] || EMPTY_ROW), [field]: val } }));
    setEditedItems(previous => previous.includes(id) ? previous : [...previous, id]);
    setDirty(true);
  };

  const changeDate = (v) => {
    if (!v) return;
    if (dirty && !window.confirm("Unsaved changes hain. Date badalne par ye chale jayenge. Continue?")) return;
    setDate(v);
  };

  const rowOf = (id) => rows[id] || EMPTY_ROW;
  const currentOf = (id) => {
    const r = rowOf(id);
    if (date === invDateKey() && !editedItems.includes(id) && stockBalances[id] !== undefined) return stockBalances[id];
    return stockForInventoryRow(r, stockBalances[id] ?? null);
  };
  const usedOf = (id) => {
    const r = rowOf(id);
    const close = invNum(r.close);
    if (close === null) return null;
    return (invNum(r.open) || 0) + (invNum(r.inn) || 0) - close;
  };
  const isLow = (it) => {
    const cur = currentOf(it.id);
    return cur !== null && Number(it.min) > 0 && cur <= Number(it.min);
  };

  const save = async () => {
    if (saving || !ready) return;
    const entries = {};
    const itemById = new Map((items || []).map(item => [item.id, item]));
    let negative = 0;
    (items || []).forEach((it) => {
      const r = rowOf(it.id);
      const o = invNum(r.open), i = invNum(r.inn), c = invNum(r.close);
      if (o === null && i === null && c === null) return;
      entries[it.id] = { open: o, inn: i, close: c };
      if (c !== null && (o || 0) + (i || 0) - c < 0) negative++;
    });
    if (Object.keys(entries).length === 0) { toast("Kuch bhara nahi hai", "warning"); return; }
    if (negative > 0 && !window.confirm(negative + " item me closing, opening+aaya se zyada hai (khapat minus). Phir bhi save karein?")) return;
    const today = invDateKey();
    const isCurrentDate = date === today;
    const changes = Object.entries(entries).map(([id, entry]) => {
      const item = itemById.get(id);
      const previousStock = isCurrentDate
        ? inventoryValue(stockBalances[id])
        : inventoryValue(entry.open);
      const change = manualStockChange(item, entry, previousStock);
      return change ? {
        ...change,
        incomingDelta: (inventoryValue(entry.inn) ?? 0) - (inventoryValue(baselineRows[id]?.inn) ?? 0),
        changed: inventoryRowChanged(entry, baselineRows[id]),
        stockDocId: stockDocIds[id] || inventoryStockDocumentId(item?.name) || id,
      } : null;
    }).filter(Boolean);
    const historyWrites = changes
      .filter(change => change.changed)
      .map(change => ({ ...change, ref: doc(collection(db, "inventoryHistory")) }));
    setSaving(true);
    try {
      await runTransaction(db, async (tx) => {
        const stRef = doc(db, "inventory", "state");
        const dayRef = doc(db, "inventory", "day_" + date);
        const stockRefs = isCurrentDate
          ? changes.map(change => doc(db, "inventory", change.stockDocId))
          : [];
        const [st, daySnap, ...stockSnaps] = await Promise.all([
          tx.get(stRef),
          tx.get(dayRef),
          ...stockRefs.map(ref => tx.get(ref)),
        ]);
        const stock = st.exists() ? { ...(st.data().stock || {}) } : {};
        const lastDate = st.exists() ? String(st.data().lastDate || "") : "";
        const savedEntries = {
          ...(daySnap.exists() ? daySnap.data().entries || {} : {}),
          ...entries,
        };
        const now = Date.now();
        const updatedBy = String(waiterName || auth.currentUser?.uid || "Staff");

        if (isCurrentDate) {
          stockSnaps.forEach((snapshot, index) => {
            const change = changes[index];
            const live = snapshot.exists() ? snapshot.data() : {};
            if (live.name && normalizeInventoryName(live.name) !== normalizeInventoryName(change.name)) {
              throw new Error(`Inventory record conflict for ${change.name}; existing stock was not changed.`);
            }
            const patch = {
              itemId: change.itemId,
              name: change.name,
              unit: change.unit,
              currentStock: change.currentStock,
              expectedQty: change.currentStock,
              lastUpdated: now,
              updatedAt: now,
              updatedBy,
            };
            tx.set(stockRefs[index], patch, { merge: true });
            stock[change.itemId] = change.currentStock;
            stock[change.stockDocId] = change.currentStock;
          });
        }

        tx.set(dayRef, { date, entries: savedEntries, updatedAt: now, by: updatedBy }, { merge: true });
        historyWrites.forEach(change => tx.set(change.ref, {
          itemId: change.itemId,
          name: change.name,
          unit: change.unit,
          previousStock: change.previousStock,
          quantityDelta: change.quantityDelta,
          currentStock: change.currentStock,
          incomingDelta: change.incomingDelta,
          action: "manual_adjustment",
          source: "daily_entry",
          date,
          createdAt: now,
          updatedBy,
        }));
        if (isCurrentDate && date >= lastDate) {
          tx.set(stRef, { stock, lastDate: date, updatedAt: now, updatedBy }, { merge: true });
        }
      });
      haptic(30);
      setDirty(false);
      setBaselineRows(rows);
      setStockBalances(previous => ({
        ...previous,
        ...Object.fromEntries(changes.map(change => [change.itemId, change.currentStock])),
      }));
      setEditedItems([]);
      toast("Stock save ho gaya", "success");
    } catch (e) { toast(e.message, "error"); } finally { setSaving(false); }
  };

  const seedDefault = async () => {
    if (!isOwner) { toast("Sirf owner default list load kar sakta hai", "warning"); return; }
    if (!window.confirm(INV_DEFAULT.length + " items ki default list load karein?")) return;
    try {
      const list = INV_DEFAULT.map((x, i) => ({ id: "i" + String(i + 1).padStart(3, "0"), name: x[0], cat: x[1], unit: x[2], ord: x[3], min: x[4] }));
      await setDoc(doc(db, "inventory", "items"), { list, updatedAt: Date.now() });
      toast("Default list load ho gayi", "success");
    } catch (e) { toast(e.message, "error"); }
  };

  const saveItems = async (list) => { await updateDoc(doc(db, "inventory", "items"), { list, updatedAt: Date.now() }); };
  const assignVendor = async (itemId, vendorId) => {
    try {
      await saveItems((items || []).map(item => item.id === itemId
        ? { ...item, vendorId: vendorId || "" }
        : item));
      toast("Vendor assignment saved", "success");
    } catch (error) {
      toast(`Vendor assignment could not be saved: ${getErrorMessage(error)}`, "error");
    }
  };

  const editItem = async (it) => {
    if (!isOwner) { toast("Sirf owner item badal sakta hai", "warning"); return; }
    setParDraftItem({
      id: it.id,
      name: it.name || "",
      unit: it.unit || "",
      min: String(it.min ?? 0),
      parLevel: String(it.parLevel ?? 0),
      ord: String(it.ord ?? 0),
      vendorId: it.vendorId || "",
    });
    setParSettingsOpen(true);
  };

  const saveParItem = async (draft) => {
    if (!isOwner || !draft?.id) return;
    try {
      await saveItems((items || []).map((x) => (x.id === draft.id ? {
        ...x,
        min: Math.max(0, Number(draft.min) || 0),
        parLevel: Math.max(0, Number(draft.parLevel) || 0),
        ord: Math.max(0, Number(draft.ord) || 0),
        vendorId: draft.vendorId || "",
      } : x)));
      setParDraftItem(null);
      toast("Par level & supplier settings saved", "success");
    } catch (e) {
      toast(e.message, "error");
    }
  };

  const bulkAssignUnassignedVendor = async (targetItems, targetVendorId) => {
    if (!isOwner || !targetVendorId || !targetItems.length) return;
    try {
      const idSet = new Set(targetItems.map(item => item.id));
      await saveItems((items || []).map(item => (idSet.has(item.id) ? { ...item, vendorId: targetVendorId } : item)));
      setBulkUnassignedVendorId("");
      toast(`Assigned ${targetItems.length} item${targetItems.length === 1 ? "" : "s"} to supplier`, "success");
    } catch (error) {
      toast(`Bulk supplier assignment failed: ${getErrorMessage(error)}`, "error");
    }
  };

  const toggleOrderGroup = (groupKey) => {
    setExpandedOrderGroups(previous => {
      const next = new Set(previous);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const addItem = async () => {
    if (!isOwner) { toast("Sirf owner item jod sakta hai", "warning"); return; }
    const name = (window.prompt("Naye item ka naam?", "") || "").trim();
    if (!name) return;
    const cats = Array.from(new Set((items || []).map((x) => x.cat)));
    const c = (window.prompt("Category? (" + cats.join(", ") + ")", cats[0] || "अन्य") || "").trim() || "अन्य";
    const unit = (window.prompt("Unit? (kg / L / pc / gm)", "kg") || "kg").trim();
    try {
      await saveItems([...(items || []), { id: uid("i"), name, cat: c, unit, ord: 0, min: 0 }]);
      toast("Item jud gaya", "success");
    } catch (e) { toast(e.message, "error"); }
  };

  const cats = useMemo(() => ["All", ...Array.from(new Set((items || []).map((x) => x.cat)))], [items]);
  const visible = useMemo(() => (items || []).filter((it) => (cat === "All" || it.cat === cat) && (!debouncedQ.trim() || it.name.toLowerCase().includes(debouncedQ.toLowerCase()))), [items, cat, debouncedQ]);
  const lowItems = (items || []).filter(isLow);

  // Order list (auto-replenishment uses Target Par Level - Current Stock when set)
  const orderQuantity = item => {
    if (Object.prototype.hasOwnProperty.call(manualOrderQty, item.id)) {
      const parsed = Number(manualOrderQty[item.id]);
      if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    }
    return computeSuggestedOrderQty({
      currentStock: currentOf(item.id),
      minThreshold: Number(item.min) || 0,
      parLevel: Number(item.parLevel) || 0,
      defaultOrderQty: Number(item.ord) || 0,
    });
  };
  const orderList = (items || []).filter((it) => (showAll && Number(it.ord) > 0) || isLow(it));
  const enrichedOrderItems = orderList.map(item => ({
    ...item,
    suggestedOrder: orderQuantity(item),
    orderQty: orderQuantity(item),
  }));
  const lowStockOrderItems = lowItems.map(item => ({
    ...item,
    suggestedOrder: orderQuantity(item),
    orderQty: orderQuantity(item),
  }));
  const { supplierGroups: orderSupplierGroups, unassigned: orderUnassignedItems } = buildSupplierBatchGroups(
    enrichedOrderItems,
    vendors,
    vendorRates,
  );
  const vendorGroupsById = new Map();
  lowStockOrderItems.forEach(item => {
    const vendor = vendors.find(entry => entry.id === item.vendorId);
    const phone = normalizeIndianPhone(vendor?.phone);
    if (!vendor || !phone) return;
    const group = vendorGroupsById.get(vendor.id) || { vendor, phone, items: [] };
    group.items.push(item);
    vendorGroupsById.set(vendor.id, group);
  });
  const lowStockVendorGroups = [...vendorGroupsById.values()];
  const orderText = (list = orderList, heading = "Saman Order List") => {
    const byCat = {};
    list.forEach((it) => { (byCat[it.cat] = byCat[it.cat] || []).push(it); });
    let msg = "*" + RESTAURANT.name + " - " + heading + "*\n" + date + "\n";
    Object.entries(byCat).forEach(([c, list]) => {
      msg += "\n*" + c + "*\n";
      list.forEach((it) => {
        const quantity = it.suggestedOrder ?? it.ord;
        msg += `- ${it.name}: ${quantity} ${it.unit} (stock ${invFmt(currentOf(it.id))}, min ${it.min} ${it.unit})\n`;
      });
    });
    return msg;
  };
  const openWhatsAppOrder = (list, phone = "") => {
    if (!list.length) { toast("Low-stock order list khaali hai", "warning"); return; }
    const normalizedPhone = normalizeIndianPhone(phone);
    const target = normalizedPhone ? `https://wa.me/91${normalizedPhone}` : "https://wa.me/";
    const popup = window.open(`${target}?text=${encodeURIComponent(orderText(list, "Low-Stock Order"))}`, "_blank");
    if (!popup) { toast("WhatsApp could not be opened; allow pop-ups and try again.", "error"); return; }
    popup.opener = null;
  };
  const shareOrder = () => {
    if (orderList.length === 0) { toast("Order list khaali hai", "warning"); return; }
    window.open("https://wa.me/?text=" + encodeURIComponent(orderText()), "_blank");
  };
  const printOrder = () => {
    if (orderList.length === 0) { toast("Order list khaali hai", "warning"); return; }
    const byCat = {};
    orderList.forEach((it) => { (byCat[it.cat] = byCat[it.cat] || []).push(it); });
    const body = "<h2>" + esc(RESTAURANT.name) + "</h2><div class='c'>SAMAN ORDER LIST - " + esc(date) + "</div><div class='line'></div>" +
      Object.entries(byCat).map(([c, list]) => "<div style='font-size:12px;margin-top:6px'>" + esc(c) + "</div><table>" +
        list.map((it) => "<tr><td>" + esc(it.name) + "</td><td style='text-align:right'>" + esc(orderQuantity(it)) + " " + esc(it.unit) + "</td></tr>").join("") + "</table>").join("") +
      "<div class='line'></div><div class='c'>Total items: " + orderList.length + "</div>";
    printHtml("Order List", body, { css: "@page{margin:0}*{color:#000!important}body{font-family:Arial,sans-serif;width:290px;margin:0 auto;padding:10px;font-weight:700}h2{text-align:center;font-size:20px;margin:4px 0}.c{text-align:center;font-size:11px}.line{border-top:2px dashed #000;margin:8px 0}table{width:100%;border-collapse:collapse;font-size:13px}td{padding:3px 2px}" });
  };

  const inputStyle = { width: "100%", boxSizing: "border-box", padding: isMobile ? "9px 6px" : "8px 8px", border: "1.5px solid " + C.line, borderRadius: 8, fontSize: 14, fontWeight: 700, textAlign: "center", background: C.card, color: C.ink, outline: "none", fontFamily: "monospace" };
  const labelStyle = { fontSize: 9, fontWeight: 800, color: C.gray, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 3, textAlign: "center" };

  if (!ready) return <div style={{ padding: 20 }}><Skeleton h={40} style={{ marginBottom: 10 }} /><Skeleton h={90} style={{ marginBottom: 10 }} /><Skeleton h={90} /></div>;

  if (items.length === 0) {
    return (
      <div style={{ textAlign: "center", padding: 40, color: C.gray }}>
        <div style={{ fontSize: 48, marginBottom: 8 }}>🧾</div>
        <div style={{ fontSize: 15, fontWeight: 800, color: C.ink, marginBottom: 6 }}>Saman ki list abhi khaali hai</div>
        <div style={{ fontSize: 12, marginBottom: 16 }}>Menu ke hisab se {INV_DEFAULT.length} items ki default list load karo</div>
        <button onClick={seedDefault} style={{ padding: "12px 22px", border: "none", borderRadius: 10, background: C.red, color: "#fff", fontWeight: 800, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}>Default list load karo</button>
        {!isOwner && <div style={{ fontSize: 11, marginTop: 10 }}>(Sirf owner/manager kar sakta hai)</div>}
      </div>
    );
  }

  return (
    <div style={{ paddingBottom: dirty ? 80 : 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: isMobile ? 18 : 22, fontWeight: 800, color: C.ink }}>Manual Inventory / Saman Stock</h2>
          <div style={{ fontSize: 12, color: lowItems.length ? C.red : C.gray, fontWeight: 700, marginTop: 2 }}>{lowItems.length ? lowItems.length + " item kam stock" : "Sab theek hai"}</div>
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          {isOwner && (
            <button
              type="button"
              aria-label="Par level & replenishment settings"
              title="Auto-replenishment / Par levels"
              onClick={() => { setParDraftItem(null); setParSettingsOpen(true); }}
              style={{ width: 36, height: 36, borderRadius: 8, border: "1px solid " + C.line, background: C.card, color: C.ink, fontSize: 16, cursor: "pointer", display: "grid", placeItems: "center" }}
            >
              ⚙
            </button>
          )}
          <input type="date" value={date} max={invDateKey()} onChange={(e) => changeDate(e.target.value)} style={{ padding: "8px 12px", border: "1px solid " + C.line, borderRadius: 8, fontSize: 13, background: C.card, color: C.ink, fontWeight: 700, outline: "none" }} />
        </div>
      </div>

      <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>
        {[["entry", "📝 Stock Entry"], ["order", "🛒 Order List" + (lowItems.length ? " (" + lowItems.length + ")" : "")], ["history", "📜 Stock History"]].map(([id, label]) => (
          <button key={id} onClick={() => { haptic(); setView(id); }} style={{ flex: 1, padding: "10px 8px", borderRadius: 10, border: "1.5px solid " + (view === id ? C.gold : C.line), background: view === id ? C.gold : C.card, color: view === id ? "#fff" : C.gray, fontWeight: 800, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>{label}</button>
        ))}
      </div>

      {date === invDateKey() && legacyCarryDate && (
        <div role="status" style={{ marginBottom: 10, padding: 9, borderRadius: 8, background: C.cardAlt, color: C.gray, fontSize: 11 }}>
          Purane daily stock records ({legacyCarryDate} tak) preserve hain; unka closing balance aaj ke opening stock me carry forward kiya gaya hai. Purane entries dekhne ke liye date selector use karein.
        </div>
      )}

      {view === "entry" && (
        <>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Item search..." style={{ width: "100%", boxSizing: "border-box", padding: "10px 14px", border: "1px solid " + C.line, borderRadius: 8, fontSize: 14, outline: "none", background: C.card, color: C.ink, marginBottom: 8 }} />
          <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 8, marginBottom: 4 }}>
            {cats.map((c) => {
              const meta = c === "All" ? null : resolveCategoryMeta(c, categoryMeta);
              return (
                <button key={c} onClick={() => setCat(c)} style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "6px 12px", borderRadius: 20, border: "1px solid " + (cat === c ? C.gold : meta ? meta.color : C.line), background: cat === c ? C.gold : C.card, color: cat === c ? "#fff" : C.gray, fontWeight: 700, fontSize: 12, cursor: "pointer", whiteSpace: "nowrap", fontFamily: "inherit", flexShrink: 0 }}>
                  {meta && <span aria-hidden="true">{meta.icon}</span>}
                  <span>{c}</span>
                </button>
              );
            })}
          </div>
          {loadingDay && <div style={{ textAlign: "center", padding: 20, color: C.gray, fontSize: 13 }}><Spinner color={C.red} /> Load ho raha hai...</div>}
          {!loadingDay && (
            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fill, minmax(340px, 1fr))", gap: 8 }}>
              {visible.map((it) => {
                const r = rowOf(it.id);
                const used = usedOf(it.id);
                const low = isLow(it);
                return (
                  <div key={it.id} style={{ background: low ? C.redLight : C.card, border: "1.5px solid " + (low ? C.red : C.line), borderRadius: 12, padding: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 8 }}>
                      <button onClick={() => editItem(it)} style={{ background: "transparent", border: "none", padding: 0, textAlign: "left", fontFamily: "inherit", cursor: "pointer", minWidth: 0, flex: 1 }}>
                        <span style={{ fontWeight: 800, fontSize: 14, color: C.ink }}>{it.name}</span>
                        <span style={{ fontSize: 11, color: C.gray, fontWeight: 700 }}> ({it.unit})</span>
                        {low && <span style={{ marginLeft: 6, background: C.red, color: "#fff", fontSize: 9, fontWeight: 800, padding: "2px 6px", borderRadius: 6 }}>KAM</span>}
                      </button>
                      <div style={{ fontSize: 12, fontWeight: 800, color: used === null ? C.gray : used < 0 ? C.red : C.green, fontFamily: "monospace", flexShrink: 0 }}>
                        {used === null ? "khapat -" : "khapat " + invFmt(used)}
                      </div>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                      {[["open", "Opening"], ["inn", "Aaya"], ["close", "Closing"]].map(([f, label]) => (
                        <div key={f}>
                          <div style={labelStyle}>{label}</div>
                          <input type="number" inputMode="decimal" step="any" min="0" value={r[f]} onChange={(e) => setField(it.id, f, e.target.value)} placeholder="0" style={inputStyle} />
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
              {visible.length === 0 && <div style={{ gridColumn: "1 / -1", textAlign: "center", padding: 30, color: C.gray, fontSize: 13 }}>Koi item nahi mila</div>}
            </div>
          )}
          {isOwner && !loadingDay && (
            <button onClick={addItem} style={{ width: "100%", marginTop: 12, padding: 12, borderRadius: 10, border: "1.5px dashed " + C.gray, background: "transparent", color: C.gray, fontWeight: 800, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>+ Naya item jodo</button>
          )}
        </>
      )}

      {view === "order" && (
        <div>
          <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button onClick={() => setShowAll(false)} style={{ padding: "7px 14px", borderRadius: 20, border: "1px solid " + (!showAll ? C.gold : C.line), background: !showAll ? C.gold : C.card, color: !showAll ? "#fff" : C.gray, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Sirf kam stock</button>
              <button onClick={() => setShowAll(true)} style={{ padding: "7px 14px", borderRadius: 20, border: "1px solid " + (showAll ? C.gold : C.line), background: showAll ? C.gold : C.card, color: showAll ? "#fff" : C.gray, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Poori 15 din ki list</button>
            </div>
            <div role="group" aria-label="Low-stock view mode" style={{ display: "inline-flex", border: `1px solid ${C.line}`, borderRadius: 20, overflow: "hidden", background: C.card }}>
              {[["supplier", "By Supplier"], ["category", "By Category"]].map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={orderViewMode === mode}
                  onClick={() => setOrderViewMode(mode)}
                  style={{
                    padding: "6px 12px",
                    border: 0,
                    background: orderViewMode === mode ? C.gold : "transparent",
                    color: orderViewMode === mode ? "#fff" : C.gray,
                    fontWeight: 800,
                    fontSize: 11,
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {orderList.length === 0 && <div style={{ textAlign: "center", padding: 40, color: C.gray }}><div style={{ fontSize: 40, marginBottom: 8 }}>👍</div><div style={{ fontSize: 13, fontWeight: 700 }}>Abhi kuch mangane ki zarurat nahi</div></div>}

          {orderList.length > 0 && orderViewMode === "supplier" && (
            <div style={{ display: "grid", gap: 10, marginBottom: 12 }}>
              {/* Dedicated Unassigned Items alert group (collapsed by default) */}
              {orderUnassignedItems.length > 0 && (() => {
                const groupKey = "unassigned";
                const isOpen = expandedOrderGroups.has(groupKey);
                return (
                  <section style={{ border: `1.5px solid ${C.amber || "#F59E0B"}`, borderRadius: 12, overflow: "hidden", background: C.card }}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => toggleOrderGroup(groupKey)}
                      style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "11px 12px", border: 0, background: "rgba(245,158,11,0.14)", color: C.ink, cursor: "pointer", font: "inherit", textAlign: "left" }}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 800, fontSize: 13 }}>
                        <span aria-hidden="true">{isOpen ? "▼" : "▸"}</span>
                        ⚠ Unassigned Items
                        <span style={{ padding: "2px 7px", borderRadius: 999, background: "#D97706", color: "#fff", fontSize: 10, fontWeight: 800 }}>{orderUnassignedItems.length}</span>
                      </span>
                      <span style={{ fontSize: 11, color: C.gray, fontWeight: 700 }}>{isOpen ? "Hide" : "Assign supplier"}</span>
                    </button>
                    {isOpen && (
                      <div style={{ padding: 10, display: "grid", gap: 8 }}>
                        {isOwner && (
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", paddingBottom: 8, borderBottom: `1px dashed ${C.line}` }}>
                            <select aria-label="Bulk assign supplier for unassigned items" value={bulkUnassignedVendorId} onChange={event => setBulkUnassignedVendorId(event.target.value)} style={{ flex: "1 1 180px", padding: "7px 8px", border: `1px solid ${C.line}`, borderRadius: 8, background: C.cardAlt, color: C.ink, fontSize: 12 }}>
                              <option value="">Bulk assign supplier…</option>
                              {vendors.map(vendor => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}
                            </select>
                            <button type="button" disabled={!bulkUnassignedVendorId} onClick={() => void bulkAssignUnassignedVendor(orderUnassignedItems, bulkUnassignedVendorId)} style={{ padding: "7px 12px", border: 0, borderRadius: 8, background: C.gold, color: "#fff", fontWeight: 800, fontSize: 11, cursor: bulkUnassignedVendorId ? "pointer" : "not-allowed", opacity: bulkUnassignedVendorId ? 1 : 0.55 }}>
                              Assign All ({orderUnassignedItems.length})
                            </button>
                          </div>
                        )}
                        {orderUnassignedItems.map(it => {
                          const cur = currentOf(it.id);
                          const rates = compareVendorRatesForItem({ itemName: it.name, qty: it.orderQty, unit: it.unit, vendors, vendorRates });
                          const lowest = rates.find(r => r.isLowestRate);
                          return (
                            <div key={it.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "8px 10px", border: `1px solid ${C.line}`, borderRadius: 9, background: C.bg }}>
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontWeight: 800, fontSize: 13, color: C.ink }}>{it.name}</div>
                                <div style={{ fontSize: 11, color: C.gray }}>Abhi: {cur === null ? "-" : invFmt(cur)} {it.unit} · Min: {it.min || 0}{Number(it.parLevel) > 0 ? ` · Par: ${it.parLevel}` : ""}</div>
                                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 5, alignItems: "center" }}>
                                  <select aria-label={`Supplier for ${it.name}`} value={it.vendorId || ""} disabled={!isOwner} onChange={event => assignVendor(it.id, event.target.value)} style={{ maxWidth: 220, padding: "4px 6px", border: `1px solid ${C.line}`, borderRadius: 6, background: C.cardAlt, color: C.ink, fontSize: 10 }}>
                                    <option value="">Not assigned</option>
                                    {rates.map(r => (
                                      <option key={r.vendorId} value={r.vendorId}>
                                        {r.vendorName}{r.hasRate ? ` · ₹${r.rate}/${r.rateUnit}${r.isLowestRate ? " ★ Lowest" : ""}` : ""}
                                      </option>
                                    ))}
                                  </select>
                                  <button type="button" onClick={() => setCompareRatesItem({ ...it, qty: it.orderQty })} style={{ padding: "4px 8px", border: `1px solid ${C.blue}`, borderRadius: 6, background: "transparent", color: C.blue, fontSize: 10, fontWeight: 800, cursor: "pointer" }}>
                                    ⚖ Compare Rates{lowest ? ` (₹${lowest.rate})` : ""}
                                  </button>
                                </div>
                              </div>
                              <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                                <input aria-label={`Order quantity for ${it.name}`} type="number" min="0" step="any" value={it.orderQty} onChange={e => setManualOrderQty(prev => ({ ...prev, [it.id]: e.target.value }))} style={{ width: 64, padding: "5px 6px", border: `1px solid ${C.line}`, borderRadius: 6, background: C.card, color: C.ink, textAlign: "center", fontWeight: 800, fontFamily: "monospace" }} />
                                <span style={{ fontSize: 11, color: C.gray, fontWeight: 700 }}>{it.unit}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })()}

              {/* Consolidated Supplier Batch Cards (ALL collapsed by default) */}
              {orderSupplierGroups.map(group => {
                const groupKey = `vendor:${group.vendor.id}`;
                const isOpen = expandedOrderGroups.has(groupKey);
                const phone = normalizeIndianPhone(group.vendor.phone);
                return (
                  <section key={group.vendor.id} style={{ border: `1px solid ${C.line}`, borderRadius: 12, overflow: "hidden", background: C.card }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", padding: "10px 12px", background: C.cardAlt }}>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => toggleOrderGroup(groupKey)}
                        style={{ flex: 1, minWidth: 160, display: "flex", alignItems: "center", gap: 8, border: 0, background: "transparent", color: C.ink, cursor: "pointer", padding: 0, font: "inherit", textAlign: "left" }}
                      >
                        <span aria-hidden="true" style={{ fontSize: 11, color: C.gray }}>{isOpen ? "▼" : "▸"}</span>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 800, fontSize: 14, color: C.ink }}>{group.vendor.name}</div>
                          <div style={{ fontSize: 11, color: C.gray }}>
                            {group.items.length} item{group.items.length === 1 ? "" : "s"}
                            {group.estimatedTotal > 0 ? ` · Est. ₹${Math.round(group.estimatedTotal).toLocaleString("en-IN")}` : ""}
                            {!phone ? " · no WhatsApp phone" : ""}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => openWhatsAppOrder(group.items, phone)}
                        style={{ padding: "7px 11px", border: 0, borderRadius: 8, background: "#25D366", color: "#fff", fontWeight: 800, fontSize: 11, cursor: "pointer", whiteSpace: "nowrap" }}
                      >
                        Send Batch WhatsApp
                      </button>
                    </div>
                    {isOpen && (
                      <div style={{ padding: 10, display: "grid", gap: 7 }}>
                        {group.items.map(it => {
                          const cur = currentOf(it.id);
                          const rates = compareVendorRatesForItem({ itemName: it.name, qty: it.orderQty, unit: it.unit, vendors, vendorRates });
                          return (
                            <div key={it.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "8px 10px", border: `1px solid ${C.line}`, borderRadius: 9, background: C.bg }}>
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontWeight: 800, fontSize: 13, color: C.ink }}>{it.name}</div>
                                <div style={{ fontSize: 11, color: C.gray }}>
                                  Abhi: {cur === null ? "-" : invFmt(cur)} {it.unit}
                                  {Number(it.parLevel) > 0 ? ` · Par: ${it.parLevel}` : ""}
                                  {it.unitRate != null ? ` · ₹${it.unitRate}/${it.rateUnit}` : ""}
                                  {it.estimatedLineTotal != null ? ` · Est. ₹${Math.round(it.estimatedLineTotal)}` : ""}
                                </div>
                                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 5, alignItems: "center" }}>
                                  <select aria-label={`Supplier for ${it.name}`} value={it.vendorId || ""} disabled={!isOwner} onChange={event => assignVendor(it.id, event.target.value)} style={{ maxWidth: 210, padding: "4px 6px", border: `1px solid ${C.line}`, borderRadius: 6, background: C.cardAlt, color: C.ink, fontSize: 10 }}>
                                    <option value="">Not assigned</option>
                                    {rates.map(r => (
                                      <option key={r.vendorId} value={r.vendorId}>
                                        {r.vendorName}{r.hasRate ? ` · ₹${r.rate}/${r.rateUnit}${r.isLowestRate ? " ★ Lowest" : ""}` : ""}
                                      </option>
                                    ))}
                                  </select>
                                  <button type="button" onClick={() => setCompareRatesItem({ ...it, qty: it.orderQty })} style={{ padding: "4px 8px", border: `1px solid ${C.blue}`, borderRadius: 6, background: "transparent", color: C.blue, fontSize: 10, fontWeight: 800, cursor: "pointer" }}>
                                    ⚖ Compare Rates
                                  </button>
                                </div>
                              </div>
                              <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                                <input aria-label={`Order quantity for ${it.name}`} type="number" min="0" step="any" value={it.orderQty} onChange={e => setManualOrderQty(prev => ({ ...prev, [it.id]: e.target.value }))} style={{ width: 64, padding: "5px 6px", border: `1px solid ${C.line}`, borderRadius: 6, background: C.card, color: C.ink, textAlign: "center", fontWeight: 800, fontFamily: "monospace" }} />
                                <span style={{ fontSize: 11, color: C.gray, fontWeight: 700 }}>{it.unit}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}

          {orderList.length > 0 && orderViewMode === "category" && (
            <div style={{ display: "grid", gap: 8, marginBottom: 12 }}>
              {Array.from(new Set(enrichedOrderItems.map((x) => x.cat))).map((c) => {
                const catItems = enrichedOrderItems.filter((x) => x.cat === c);
                const groupKey = `cat:${c}`;
                const isOpen = expandedOrderGroups.has(groupKey);
                const meta = resolveCategoryMeta(c, categoryMeta);
                return (
                  <section key={c} style={{ border: `1px solid ${C.line}`, borderRadius: 12, overflow: "hidden", background: C.card }}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => toggleOrderGroup(groupKey)}
                      style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "10px 12px", border: 0, background: C.cardAlt, color: C.ink, cursor: "pointer", font: "inherit", textAlign: "left" }}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontWeight: 800, fontSize: 13 }}>
                        <span aria-hidden="true" style={{ fontSize: 11, color: C.gray }}>{isOpen ? "▼" : "▸"}</span>
                        <span style={{ width: 22, height: 22, borderRadius: 6, background: meta.color, display: "inline-grid", placeItems: "center", fontSize: 12 }}>{meta.icon}</span>
                        <span>{c}</span>
                        <span style={{ padding: "1px 7px", borderRadius: 999, background: C.bg, color: C.gray, fontSize: 10 }}>{catItems.length}</span>
                      </span>
                      <span style={{ fontSize: 11, color: C.gray }}>{isOpen ? "Hide" : "Show"}</span>
                    </button>
                    {isOpen && (
                      <div style={{ padding: 9, display: "grid", gap: 7 }}>
                        {catItems.map((it) => {
                          const cur = currentOf(it.id);
                          const rates = compareVendorRatesForItem({ itemName: it.name, qty: it.orderQty, unit: it.unit, vendors, vendorRates });
                          return (
                            <div key={it.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 10px", background: C.bg, border: "1px solid " + C.line, borderRadius: 9, gap: 8, flexWrap: "wrap" }}>
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontWeight: 800, fontSize: 13, color: C.ink }}>{it.name}</div>
                                <div style={{ fontSize: 11, color: C.gray }}>Abhi: {cur === null ? "-" : invFmt(cur)} {it.unit}{Number(it.parLevel) > 0 ? ` · Par: ${it.parLevel}` : ""}</div>
                                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 5, alignItems: "center" }}>
                                  <select aria-label={`Supplier for ${it.name}`} value={it.vendorId || ""} disabled={!isOwner} onChange={event => assignVendor(it.id, event.target.value)} style={{ maxWidth: 200, padding: "4px 6px", border: `1px solid ${C.line}`, borderRadius: 6, background: C.cardAlt, color: C.ink, fontSize: 10 }}>
                                    <option value="">Not assigned</option>
                                    {rates.map(r => (
                                      <option key={r.vendorId} value={r.vendorId}>
                                        {r.vendorName}{r.hasRate ? ` · ₹${r.rate}/${r.rateUnit}${r.isLowestRate ? " ★ Lowest" : ""}` : ""}
                                      </option>
                                    ))}
                                  </select>
                                  <button type="button" onClick={() => setCompareRatesItem({ ...it, qty: it.orderQty })} style={{ padding: "4px 8px", border: `1px solid ${C.blue}`, borderRadius: 6, background: "transparent", color: C.blue, fontSize: 10, fontWeight: 800, cursor: "pointer" }}>
                                    ⚖ Compare Rates
                                  </button>
                                </div>
                              </div>
                              <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                                <input aria-label={`Order quantity for ${it.name}`} type="number" min="0" step="any" value={it.orderQty} onChange={e => setManualOrderQty(prev => ({ ...prev, [it.id]: e.target.value }))} style={{ width: 64, padding: "5px 6px", border: `1px solid ${C.line}`, borderRadius: 6, background: C.card, color: C.ink, textAlign: "center", fontWeight: 800, fontFamily: "monospace" }} />
                                <span style={{ fontSize: 11, color: C.gray, fontWeight: 700 }}>{it.unit}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}

          {orderList.length > 0 && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <button onClick={shareOrder} style={{ padding: 13, border: "none", borderRadius: 10, background: C.green, color: "#fff", fontWeight: 800, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}>WhatsApp</button>
              <button onClick={printOrder} style={{ padding: 13, border: "1.5px solid " + C.blue, borderRadius: 10, background: "transparent", color: C.blue, fontWeight: 800, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}>Print</button>
            </div>
          )}

          {/* Compare Rates Modal */}
          <ModalShell C={C} open={!!compareRatesItem} onClose={() => setCompareRatesItem(null)} isMobile={isMobile} title={`Compare Rates · ${compareRatesItem?.name || ""}`} icon="⚖" maxWidth={480}>
            {compareRatesItem && (() => {
              const rows = compareVendorRatesForItem({
                itemName: compareRatesItem.name,
                qty: compareRatesItem.qty,
                unit: compareRatesItem.unit,
                vendors,
                vendorRates,
              });
              return (
                <div style={{ display: "grid", gap: 8 }}>
                  <div style={{ fontSize: 12, color: C.gray }}>Qty: <strong style={{ color: C.ink }}>{compareRatesItem.qty} {compareRatesItem.unit}</strong></div>
                  <div style={{ display: "grid", gap: 6, maxHeight: "52vh", overflowY: "auto" }}>
                    {rows.map(row => (
                      <div key={row.vendorId} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: 10, borderRadius: 9, border: `1px solid ${row.isLowestRate ? "#22C55E" : C.line}`, background: row.isLowestRate ? "rgba(22,163,74,0.1)" : C.cardAlt }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                            <strong style={{ color: C.ink, fontSize: 13 }}>{row.vendorName}</strong>
                            {row.isLowestRate && <span style={{ padding: "1px 6px", borderRadius: 999, background: "#15803D", color: "#fff", fontSize: 9, fontWeight: 800 }}>Lowest Rate</span>}
                            {row.priceIncreased && <span style={{ padding: "1px 6px", borderRadius: 999, background: "#B91C1C", color: "#fff", fontSize: 9, fontWeight: 800 }}>▲ +₹{row.priceDelta}</span>}
                          </div>
                          {row.hasRate ? (
                            <div style={{ fontSize: 11, color: C.gray, marginTop: 3 }}>
                              ₹{row.rate} / {row.rateUnit} · Line: <strong style={{ color: C.ink }}>₹{Math.round(row.lineTotal || 0).toLocaleString("en-IN")}</strong>
                              {row.lastRate != null && ` · Last: ₹${row.lastRate}`}
                            </div>
                          ) : (
                            <div style={{ fontSize: 11, color: C.gray, marginTop: 3 }}>No saved rate yet</div>
                          )}
                        </div>
                        {isOwner && (
                          <button type="button" onClick={async () => { await assignVendor(compareRatesItem.id, row.vendorId); setCompareRatesItem(null); }} style={{ padding: "6px 10px", border: 0, borderRadius: 7, background: compareRatesItem.vendorId === row.vendorId ? C.green : C.gold, color: "#fff", fontSize: 11, fontWeight: 800, cursor: "pointer", whiteSpace: "nowrap" }}>
                            {compareRatesItem.vendorId === row.vendorId ? "Selected" : "Use Supplier"}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
          </ModalShell>

          {/* Auto-Replenishment / Par Levels Settings Modal */}
          <ModalShell C={C} open={parSettingsOpen} onClose={() => { setParSettingsOpen(false); setParDraftItem(null); }} isMobile={isMobile} title="Auto-Replenishment & Par Levels" icon="⚙" maxWidth={480}>
            {parDraftItem ? (
              <div style={{ display: "grid", gap: 10 }}>
                <strong style={{ color: C.ink, fontSize: 14 }}>{parDraftItem.name} ({parDraftItem.unit})</strong>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <label style={{ display: "grid", gap: 4, fontSize: 11, color: C.gray, fontWeight: 700 }}>
                    Min Threshold ({parDraftItem.unit})
                    <input type="number" min="0" step="any" value={parDraftItem.min} onChange={e => setParDraftItem(prev => ({ ...prev, min: e.target.value }))} style={inputStyle} />
                  </label>
                  <label style={{ display: "grid", gap: 4, fontSize: 11, color: C.gray, fontWeight: 700 }}>
                    Target Par Level ({parDraftItem.unit})
                    <input type="number" min="0" step="any" value={parDraftItem.parLevel} onChange={e => setParDraftItem(prev => ({ ...prev, parLevel: e.target.value }))} style={inputStyle} />
                  </label>
                  <label style={{ display: "grid", gap: 4, fontSize: 11, color: C.gray, fontWeight: 700 }}>
                    Default Order Qty ({parDraftItem.unit})
                    <input type="number" min="0" step="any" value={parDraftItem.ord} onChange={e => setParDraftItem(prev => ({ ...prev, ord: e.target.value }))} style={inputStyle} />
                  </label>
                  <label style={{ display: "grid", gap: 4, fontSize: 11, color: C.gray, fontWeight: 700 }}>
                    Preferred Supplier
                    <select value={parDraftItem.vendorId} onChange={e => setParDraftItem(prev => ({ ...prev, vendorId: e.target.value }))} style={{ padding: "8px", border: `1px solid ${C.line}`, borderRadius: 8, background: C.cardAlt, color: C.ink, fontSize: 12 }}>
                      <option value="">Not assigned</option>
                      {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                    </select>
                  </label>
                </div>
                <div style={{ fontSize: 11, color: C.gray }}>
                  Suggested Order: <strong style={{ color: C.goldText }}>
                    {computeSuggestedOrderQty({ currentStock: currentOf(parDraftItem.id), minThreshold: parDraftItem.min, parLevel: parDraftItem.parLevel, defaultOrderQty: parDraftItem.ord })} {parDraftItem.unit}
                  </strong> (Target Par − Current Stock)
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" onClick={() => setParDraftItem(null)} style={{ flex: 1, padding: 10, borderRadius: 8, border: `1px solid ${C.line}`, background: "transparent", color: C.ink, fontWeight: 700, cursor: "pointer" }}>Back</button>
                  <button type="button" onClick={() => void saveParItem(parDraftItem)} style={{ flex: 1, padding: 10, borderRadius: 8, border: 0, background: C.gold, color: "#fff", fontWeight: 800, cursor: "pointer" }}>Save Settings</button>
                </div>
              </div>
            ) : (
              <div style={{ display: "grid", gap: 6, maxHeight: "56vh", overflowY: "auto" }}>
                {(items || []).map(it => (
                  <button key={it.id} type="button" onClick={() => setParDraftItem({ id: it.id, name: it.name, unit: it.unit, min: String(it.min ?? 0), parLevel: String(it.parLevel ?? 0), ord: String(it.ord ?? 0), vendorId: it.vendorId || "" })} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 10px", border: `1px solid ${C.line}`, borderRadius: 8, background: C.cardAlt, color: C.ink, cursor: "pointer", textAlign: "left", font: "inherit" }}>
                    <div>
                      <strong style={{ display: "block", fontSize: 13 }}>{it.name}</strong>
                      <span style={{ fontSize: 11, color: C.gray }}>Min: {it.min || 0} · Par: {it.parLevel || 0} · Default Ord: {it.ord || 0} {it.unit}</span>
                    </div>
                    <span style={{ color: C.goldText, fontSize: 11, fontWeight: 800 }}>Edit ›</span>
                  </button>
                ))}
              </div>
            )}
          </ModalShell>
        </div>
      )}

      {view === "history" && (
        <div style={{ display: "grid", gap: 7 }}>
          {!inventoryHistory.length && <div style={{ padding: 24, textAlign: "center", color: C.gray, fontSize: 12 }}>Abhi manual stock change history nahi hai.</div>}
          {inventoryHistory.map(entry => (
            <div key={entry.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: 10, border: `1px solid ${C.line}`, borderRadius: 9, background: C.card }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: C.ink, fontWeight: 800, fontSize: 12 }}>
                  {entry.name || entry.itemId}
                  {entry.reason && (
                    <span style={{ marginLeft: 6, padding: "1px 6px", borderRadius: 999, background: C.redLight, color: C.red, fontSize: 9, fontWeight: 800 }}>
                      {entry.reason}
                    </span>
                  )}
                </div>
                <div style={{ color: C.gray, fontSize: 10 }}>{entry.date || ""} · {entry.updatedBy || "Staff"} · {entry.action || "manual_adjustment"}</div>
              </div>
              <div style={{ flexShrink: 0, textAlign: "right" }}>
                <div style={{ color: Number(entry.quantityDelta) >= 0 ? C.green : C.red, fontWeight: 900, fontFamily: "monospace", fontSize: 12 }}>
                  {Number(entry.quantityDelta) > 0 ? "+" : ""}{invFmt(Number(entry.quantityDelta))} {entry.unit || ""}
                </div>
                <div style={{ color: C.gray, fontSize: 10 }}>Balance {invFmt(Number(entry.currentStock))} {entry.unit || ""}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {dirty && view === "entry" && (
        <div style={{ position: "fixed", left: 0, right: 0, bottom: 0, background: C.card, borderTop: "1px solid " + C.line, padding: 12, boxShadow: "0 -4px 16px rgba(0,0,0,0.1)", zIndex: 60, display: "flex", gap: 10, alignItems: "center" }}>
          <div style={{ flex: 1, fontSize: 12, fontWeight: 800, color: C.amber }}>Unsaved changes</div>
          <button onClick={save} disabled={saving} style={{ padding: "13px 28px", border: "none", borderRadius: 10, background: "linear-gradient(135deg, " + C.gold + " 0%, " + C.goldDark + " 100%)", color: "#fff", fontWeight: 900, fontSize: 14, cursor: saving ? "not-allowed" : "pointer", fontFamily: "inherit", display: "flex", alignItems: "center", gap: 8 }}>{saving ? <Spinner /> : "Save Stock"}</button>
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// HISTORY VIEW - purane orders dekho / print / delete
// ===========================================================================
function HistoryView({ C, isMobile, isOwner, onRepeatOrder }) {
  const toast = useToast();
  const haptic = useHaptic();
  const [from, setFrom] = useState(invDateKey());
  const [to, setTo] = useState(invDateKey());
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState(null);
  const [delFor, setDelFor] = useState(null);
  const [kotFor, setKotFor] = useState(null);
  const [shareFor, setShareFor] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const a = from <= to ? from : to;
      const b = from <= to ? to : from;
      const start = new Date(a + "T00:00:00").getTime();
      const end = new Date(b + "T00:00:00").getTime() + 86400000;
      const snap = await getDocs(query(collection(db, "orders"), where("createdAt", ">=", start), where("createdAt", "<", end)));
      setList(snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0)));
    } catch (e) { toast("History load nahi hui: " + e.message, "error"); }
    finally { setLoading(false); }
  }, [from, to]);
  useEffect(() => { load(); }, [load]);

  const quick = (daysBack) => {
    haptic();
    setFrom(invDateKey(new Date(Date.now() - daysBack * 86400000)));
    setTo(invDateKey(daysBack === 1 ? new Date(Date.now() - 86400000) : new Date()));
  };

  const isDue = (o) => (o.paymentStatus === "due" || o.paymentStatus === "partial") && !o.paid && o.status !== "cancelled";
  const isActive = (o) => !o.paid && o.status !== "cancelled" && !isDue(o);
  const ql = q.trim().toLowerCase();
  const rows = list.filter((o) => {
    if (filter === "paid" && !o.paid) return false;
    if (filter === "due" && !isDue(o)) return false;
    if (filter === "cancelled" && o.status !== "cancelled") return false;
    if (filter === "active" && !isActive(o)) return false;
    if (!ql) return true;
    const hay = [(o.id || "").slice(1, 9), o.table, o.customer && o.customer.name, o.customer && o.customer.phone, o.dueName, o.duePhone, o.waiter]
      .concat((o.items || []).map((it) => it.name)).join(" ").toLowerCase();
    return hay.indexOf(ql) >= 0;
  });
  const paidTotal = list.filter((o) => o.paid && o.status !== "cancelled").reduce((s, o) => s + (Number(o.finalTotal) || 0), 0);

  const doDelete = async () => {
    if (!delFor || busy) return;
    if (isBrowserOffline()) { toast("Deleting an order needs an internet connection.", "warning"); return; }
    if (delFor.partyId && delFor.status !== "cancelled" && Number(delFor.dueAmount ?? delFor.amountDue) > 0) {
      toast("Party due wala order pehle Orders tab se cancel/void karo taaki party ledger sahi rahe", "warning");
      return;
    }
    setBusy(true);
    try {
      await deleteDoc(doc(db, "orders", delFor.id));
      logAudit("order_deleted", { orderId: delFor.id, table: delFor.table || "", total: delFor.finalTotal || 0, status: delFor.status || "", paid: !!delFor.paid });
      setList((prev) => prev.filter((x) => x.id !== delFor.id));
      toast("Order delete ho gaya", "success");
      setDelFor(null);
    } catch (e) { toast(e.message, "error"); } finally { setBusy(false); }
  };

  const chip = (id, label) => (
    <button key={id} onClick={() => { haptic(); setFilter(id); }} style={{ padding: isMobile ? "6px 10px" : "7px 14px", borderRadius: 20, border: "1px solid " + (filter === id ? C.gold : C.line), background: filter === id ? C.gold : C.card, color: filter === id ? "#fff" : C.gray, fontWeight: 700, fontSize: isMobile ? 11 : 12, cursor: "pointer", fontFamily: "inherit" }}>{label}</button>
  );
  const dateInput = { padding: "8px 10px", border: "1px solid " + C.line, borderRadius: 8, fontSize: 13, background: C.card, color: C.ink, fontWeight: 700, outline: "none" };

  return (
    <div>
      <div style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: isMobile ? 18 : 22, fontWeight: 800, color: C.ink }}>Order History</h2>
        <div style={{ fontSize: 12, color: C.gray, fontWeight: 700, marginTop: 2 }}>{list.length} orders - Paid total {inr(paidTotal)}</div>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <button onClick={() => quick(0)} style={{ padding: "7px 12px", borderRadius: 20, border: "1px solid " + C.line, background: C.card, color: C.gray, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Today</button>
        <button onClick={() => quick(1)} style={{ padding: "7px 12px", borderRadius: 20, border: "1px solid " + C.line, background: C.card, color: C.gray, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Yesterday</button>
        <button onClick={() => quick(6)} style={{ padding: "7px 12px", borderRadius: 20, border: "1px solid " + C.line, background: C.card, color: C.gray, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>7 Days</button>
        <button onClick={() => quick(29)} style={{ padding: "7px 12px", borderRadius: 20, border: "1px solid " + C.line, background: C.card, color: C.gray, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>30 Days</button>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <span style={{ fontSize: 11, fontWeight: 800, color: C.gray }}>FROM</span>
        <input type="date" value={from} max={invDateKey()} onChange={(e) => { if (e.target.value) { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value); } }} style={dateInput} />
        <span style={{ fontSize: 11, fontWeight: 800, color: C.gray }}>TO</span>
        <input type="date" value={to} max={invDateKey()} onChange={(e) => { if (e.target.value) { setTo(e.target.value); if (e.target.value < from) setFrom(e.target.value); } }} style={dateInput} />
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        {chip("all", "All")}{chip("active", "Active")}{chip("paid", "Paid")}{chip("due", "Due")}{chip("cancelled", "Cancelled")}
      </div>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search (table, bill no, naam, item)..." style={{ width: "100%", boxSizing: "border-box", padding: "10px 14px", border: "1px solid " + C.line, borderRadius: 8, fontSize: 14, outline: "none", background: C.card, color: C.ink, marginBottom: 12 }} />

      {loading && <div style={{ textAlign: "center", padding: 30, color: C.gray, fontSize: 13 }}><Spinner color={C.red} /> Load ho raha hai...</div>}
      {!loading && rows.length === 0 && <div style={{ textAlign: "center", padding: 50, color: C.gray }}><div style={{ fontSize: 40, marginBottom: 8 }}>😌</div><div style={{ fontSize: 13, fontWeight: 700 }}>Koi order nahi mila</div></div>}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {!loading && rows.map((o) => {
          const cancelled = o.status === "cancelled";
          const open = openId === o.id;
          const when = new Date(o.createdAt || 0).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
          const st = STATUS[o.status] || STATUS.new;
          return (
            <div key={o.id} style={{ background: C.card, border: "1px solid " + (cancelled ? C.gray : C.line), borderRadius: 12, opacity: cancelled ? 0.8 : 1 }}>
              <button onClick={() => { haptic(); setOpenId(open ? null : o.id); }} style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", padding: isMobile ? "10px 10px" : "12px 14px", background: "transparent", border: "none", cursor: "pointer", fontFamily: "inherit", textAlign: "left", color: C.ink }}>
                <div style={{ fontSize: 22 }}>{o.orderType === "parcel" ? "🛍️" : "🍽️"}</div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 2 }}>
                    <span style={{ fontWeight: 800, fontSize: 14 }}>{o.orderType === "parcel" ? "Parcel" : "Table " + o.table}</span>
                    {cancelled ? <span style={{ background: C.cardAlt, color: C.gray, padding: "2px 8px", borderRadius: 10, fontSize: 10, fontWeight: 800 }}>CANCELLED</span>
                      : <span style={{ background: C[st.color + "Light"] || C.light, color: C[st.color] || C.gray, padding: "2px 8px", borderRadius: 10, fontSize: 10, fontWeight: 800 }}>{st.label}</span>}
                    {o.paid && <span style={{ background: C.greenLight, color: C.green, padding: "2px 8px", borderRadius: 10, fontSize: 10, fontWeight: 800 }}>PAID</span>}
                    {isDue(o) && <span style={{ background: C.redLight, color: C.red, padding: "2px 8px", borderRadius: 10, fontSize: 10, fontWeight: 800 }}>DUE</span>}
                    {(() => {
                      const src = getOrderSourceMeta(o);
                      if (!src) return null;
                      const bg = src.tone === "green" ? "rgba(34,197,94,0.18)" : src.tone === "blue" ? "rgba(59,130,246,0.2)" : "rgba(245,158,11,0.2)";
                      const fg = src.tone === "green" ? "#86EFAC" : src.tone === "blue" ? "#93C5FD" : "#FDE68A";
                      return <span style={{ background: bg, color: fg, padding: "2px 8px", borderRadius: 10, fontSize: 10, fontWeight: 800 }}>{src.emoji} {src.label}</span>;
                    })()}
                  </div>
                  <div style={{ fontSize: 11, color: C.gray }}>#{(o.id || "").slice(1, 5).toUpperCase()} - {when} - {(o.items || []).length} items</div>
                </div>
                <div style={{ fontWeight: 900, color: C.goldText, fontFamily: "monospace", fontSize: isMobile ? 14 : 16, flexShrink: 0 }}>{inr(o.finalTotal || 0)}</div>
                <span style={{ color: C.gray, fontSize: 10 }}>{open ? "▲" : "▼"}</span>
              </button>
              {open && (
                <div style={{ padding: isMobile ? "0 10px 12px" : "0 14px 14px", borderTop: "1px solid " + C.line }}>
                  <div style={{ fontSize: 12, color: C.ink, lineHeight: 1.7, padding: "8px 0" }}>
                    {(o.items || []).map((it, i) => {
                      const noteText = formatItemKitchenNotes(it);
                      return (
                        <div key={i} style={{ marginBottom: noteText ? 4 : 0 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                            <span>{it.qty}x {it.name}{it.portion ? " (" + it.portion + ")" : ""}</span>
                            <span style={{ color: C.gray, fontFamily: "monospace", flexShrink: 0 }}>{inr(it.price * it.qty)}</span>
                          </div>
                          {noteText && <div style={{ fontSize: 11, color: C.goldText, fontWeight: 700, paddingLeft: 12 }}>Note: {noteText}</div>}
                        </div>
                      );
                    })}
                  </div>
                  <div style={{ fontSize: 11, color: C.gray, marginBottom: 10 }}>
                    {o.waiter ? "Waiter: " + o.waiter + " - " : ""}{o.payment ? "Pay: " + String(o.payment).toUpperCase() : ""}{o.dueName ? " - Due: " + o.dueName : ""}{cancelled && o.cancelledReason ? " - Reason: " + o.cancelledReason : ""}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(4, minmax(0, 1fr))", gap: 6 }}>
                    <button type="button" onClick={() => printBill(o)} style={{ padding: "9px 8px", border: "1.5px solid " + C.line, borderRadius: 8, background: C.cardAlt, color: C.ink, fontWeight: 800, fontSize: 11, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>🖨 Print Bill</button>
                    <button type="button" onClick={() => { haptic(); setShareFor(o); }} style={{ padding: "9px 8px", border: "1.5px solid " + C.line, borderRadius: 8, background: C.cardAlt, color: C.ink, fontWeight: 800, fontSize: 11, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>📤 Share Receipt</button>
                    <button type="button" onClick={() => { haptic(); setKotFor(o); }} style={{ padding: "9px 8px", border: "1.5px solid " + C.line, borderRadius: 8, background: C.cardAlt, color: C.ink, fontWeight: 800, fontSize: 11, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>🧾 View KOT</button>
                    <button type="button" onClick={() => { haptic(); onRepeatOrder?.(o); }} style={{ padding: "9px 8px", border: "1.5px solid " + C.gold, borderRadius: 8, background: "transparent", color: C.goldText, fontWeight: 800, fontSize: 11, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>🔁 Repeat Order</button>
                  </div>
                  {isOwner && (
                    <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px dashed " + C.line }}>
                      <button type="button" onClick={() => setDelFor(o)} style={{ width: "100%", padding: 10, border: "none", borderRadius: 8, background: C.red, color: "#fff", fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Delete</button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <ModalShell C={C} open={!!kotFor} onClose={() => setKotFor(null)} isMobile={isMobile} title="KOT Preview" icon="🧾" maxWidth={380}>
        {kotFor && (
          <div style={{ display: "grid", gap: 10 }}>
            <div style={{ textAlign: "center", paddingBottom: 8, borderBottom: "1px dashed " + C.line }}>
              <strong style={{ display: "block", fontSize: 16, color: C.ink }}>
                {kotFor.orderType === "parcel" ? "PARCEL" : `TABLE ${kotFor.table || "-"}`}
              </strong>
              <div style={{ fontSize: 11, color: C.gray, marginTop: 2 }}>
                #{String(kotFor.id || "").slice(1, 9).toUpperCase()} · {new Date(kotFor.createdAt || 0).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
              </div>
              {kotFor.customer?.name && <div style={{ fontSize: 12, fontWeight: 700, color: C.ink, marginTop: 2 }}>{kotFor.customer.name}</div>}
              {kotFor.waiter && <div style={{ fontSize: 11, color: C.gray }}>Waiter: {kotFor.waiter}</div>}
            </div>
            <div style={{ display: "grid", gap: 7, maxHeight: "48vh", overflowY: "auto" }}>
              {(kotFor.items || []).map((it, idx) => {
                const noteText = formatItemKitchenNotes(it);
                return (
                  <div key={idx} style={{ padding: "6px 8px", borderRadius: 8, background: C.cardAlt, border: "1px solid " + C.line }}>
                    <div style={{ fontSize: 13, fontWeight: 800, color: C.ink }}>
                      {it.qty} × {it.name}{it.portion ? ` (${it.portion})` : ""}
                    </div>
                    {Array.isArray(it.selectedAddons) && it.selectedAddons.length > 0 && (
                      <div style={{ marginLeft: 12, marginTop: 2, fontSize: 11, color: C.gray }}>
                        + {it.selectedAddons.map((addon) => addon?.name).filter(Boolean).join(", ")}
                      </div>
                    )}
                    {noteText && (
                      <div style={{ marginLeft: 12, marginTop: 3, fontSize: 12, fontWeight: 800, color: C.red }}>
                        KITCHEN: {noteText}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div style={{ textAlign: "center", fontSize: 12, fontWeight: 800, color: C.ink, paddingTop: 6, borderTop: "1px dashed " + C.line }}>
              Total Items: {(kotFor.items || []).reduce((sum, it) => sum + (Number(it.qty) || 0), 0)}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" onClick={() => setKotFor(null)} style={{ flex: 1, padding: 11, borderRadius: 8, border: "1px solid " + C.line, background: "transparent", color: C.ink, fontWeight: 700, cursor: "pointer" }}>Close</button>
              <button type="button" onClick={() => printKOT(kotFor)} style={{ flex: 1, padding: 11, borderRadius: 8, border: "none", background: C.gold, color: "#fff", fontWeight: 800, cursor: "pointer" }}>🖨 Print KOT</button>
            </div>
          </div>
        )}
      </ModalShell>

      <ModalShell C={C} open={!!shareFor} onClose={() => setShareFor(null)} isMobile={isMobile} title="Share Receipt" icon="📤" maxWidth={400}>
        {shareFor && (() => {
          const receiptText = buildShareReceiptText(shareFor);
          const rawPhone = String(shareFor.customer?.phone || shareFor.duePhone || "").replace(/\D/g, "").slice(-10);
          const waHref = rawPhone.length === 10
            ? `https://wa.me/91${rawPhone}?text=${encodeURIComponent(receiptText)}`
            : `https://wa.me/?text=${encodeURIComponent(receiptText)}`;
          const smsHref = rawPhone.length === 10
            ? `sms:+91${rawPhone}?body=${encodeURIComponent(receiptText)}`
            : `sms:?body=${encodeURIComponent(receiptText)}`;
          const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
          return (
            <div style={{ display: "grid", gap: 10 }}>
              <pre style={{ margin: 0, padding: 10, borderRadius: 8, border: "1px solid " + C.line, background: C.cardAlt, color: C.ink, fontSize: 11, lineHeight: 1.5, whiteSpace: "pre-wrap", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", maxHeight: "42vh", overflowY: "auto" }}>
                {receiptText}
              </pre>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <a href={waHref} target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", padding: 11, borderRadius: 8, background: "#16A34A", color: "#fff", fontWeight: 800, fontSize: 12, textDecoration: "none" }}>WhatsApp</a>
                <a href={smsHref} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", padding: 11, borderRadius: 8, background: "#2563EB", color: "#fff", fontWeight: 800, fontSize: 12, textDecoration: "none" }}>SMS</a>
                {canNativeShare && (
                  <button type="button" onClick={async () => {
                    try {
                      await navigator.share({ title: `Receipt #${String(shareFor.id || "").slice(1, 9).toUpperCase()}`, text: receiptText });
                    } catch (err) {
                      if (err?.name !== "AbortError") toast("Share nahi ho saka", "warning");
                    }
                  }} style={{ padding: 11, borderRadius: 8, border: "1px solid " + C.line, background: C.cardAlt, color: C.ink, fontWeight: 800, fontSize: 12, cursor: "pointer" }}>Share Sheet</button>
                )}
                <button type="button" onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(receiptText);
                    toast("Receipt copy ho gaya", "success");
                  } catch {
                    toast("Copy failed — manually select text", "warning");
                  }
                }} style={{ gridColumn: canNativeShare ? "auto" : "1 / -1", padding: 11, borderRadius: 8, border: "1px solid " + C.gold, background: "transparent", color: C.goldText, fontWeight: 800, fontSize: 12, cursor: "pointer" }}>Copy Receipt</button>
              </div>
              <button type="button" onClick={() => setShareFor(null)} style={{ padding: 10, borderRadius: 8, border: "1px solid " + C.line, background: "transparent", color: C.gray, fontWeight: 700, cursor: "pointer" }}>Close</button>
            </div>
          );
        })()}
      </ModalShell>

      <ModalShell C={C} open={!!delFor} onClose={() => setDelFor(null)} isMobile={isMobile} title="Order delete karein?" icon="🗑️" maxWidth={360}>
        {delFor && <div style={{ fontSize: 13, color: C.ink, marginBottom: 6, fontWeight: 700 }}>{delFor.orderType === "parcel" ? "Parcel" : "Table " + delFor.table} - #{(delFor.id || "").slice(1, 5).toUpperCase()} - {inr(delFor.finalTotal || 0)}</div>}
        <div style={{ fontSize: 12, color: C.gray, marginBottom: 14 }}>Ye order hamesha ke liye hat jayega aur dashboard ke revenue/report se bhi nikal jayega. Wapas nahi aayega.</div>
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => setDelFor(null)} style={{ flex: 1, padding: 12, borderRadius: 8, border: "1px solid " + C.line, background: "transparent", color: C.ink, fontWeight: 700, cursor: "pointer" }}>Nahi</button>
          <button onClick={doDelete} disabled={busy} style={{ flex: 1, padding: 12, borderRadius: 8, border: "none", background: C.red, color: "#fff", fontWeight: 800, cursor: busy ? "not-allowed" : "pointer" }}>{busy ? <Spinner /> : "Haan, Delete"}</button>
        </div>
      </ModalShell>
    </div>
  );
}

function StockPanel({ C, isMobile, menu }) {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const toggle = async (id) => {
    setBusy(id);
    try {
      await runTransaction(db, async (tx) => {
        const ref = doc(db, "settings", "menu");
        const snap = await tx.get(ref);
        const items = (snap.data().items || []).map(m => m.id === id ? { ...m, available: !m.available } : m);
        tx.update(ref, { items });
      });
    } catch (e) { toast(e.message, "error"); } finally { setBusy(""); }
  };
  const list = menu.filter(m => !q.trim() || m.name.toLowerCase().includes(q.toLowerCase()));
  const cats = Array.from(new Set(list.map(m => m.category)));
  const outCount = menu.filter(m => !m.available).length;
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: isMobile ? 18 : 22, fontWeight: 800, color: C.ink }}>Stock</h2>
          <div style={{ fontSize: 12, color: C.gray, fontWeight: 700, marginTop: 2 }}>{outCount} item out of stock</div>
        </div>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Item search..." style={{ padding: "9px 14px", border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 13, outline: "none", width: isMobile ? "100%" : 200, background: C.card, color: C.ink }} />
      </div>
      {cats.map(cat => (
        <div key={cat} style={{ marginBottom: 18 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: C.gray, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8 }}>{cat}</div>
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(auto-fill, minmax(220px, 1fr))", gap: 8 }}>
            {list.filter(m => m.category === cat).map(m => (
              <button key={m.id} onClick={() => toggle(m.id)} disabled={busy === m.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: isMobile ? "10px 8px" : "10px 12px", borderRadius: 10, border: `2px solid ${m.available ? C.green : C.red}`, background: m.available ? C.card : C.redLight, cursor: "pointer", fontFamily: "inherit", opacity: busy === m.id ? 0.5 : 1, textAlign: "left", gap: 6 }}>
                <span style={{ fontSize: isMobile ? 11 : 13, fontWeight: 700, color: C.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0, flex: 1 }}>{m.name}</span>
                <span style={{ fontSize: 10, fontWeight: 900, color: m.available ? C.green : C.red, whiteSpace: "nowrap", flexShrink: 0 }}>{m.available ? "In" : "Out"}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}


// ===========================================================================
// AUDIT LOG VIEW
// ===========================================================================
function PartiesView({ C, isMobile, waiterName, roleKey, dueOrders = [] }) {
  const toast = useToast();
  const canReversePayments = roleKey === "admin";
  const [parties, setParties] = useState([]);
  const [selectedPartyId, setSelectedPartyId] = useState("");
  const [partySearch, setPartySearch] = useState("");
  const [partySortMode, setPartySortMode] = useState("due");
  const [ledger, setLedger] = useState([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [sortMode, setSortMode] = useState("date");
  const [dateFilter, setDateFilter] = useState("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [partyBills, setPartyBills] = useState([]);
  const [billsLoading, setBillsLoading] = useState(false);
  const [partyBillsError, setPartyBillsError] = useState("");
  const [billFilter, setBillFilter] = useState("all");
  const [billDetail, setBillDetail] = useState(null);
  const [syncingOpeningBalance, setSyncingOpeningBalance] = useState(false);
  const [historyEntries, setHistoryEntries] = useState([]);
  const [historyLoadError, setHistoryLoadError] = useState(false);
  const [historyPaper, setHistoryPaper] = useState("A4");
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentMode, setPaymentMode] = useState("cash");
  const [paymentNote, setPaymentNote] = useState("");
  const [paymentBillId, setPaymentBillId] = useState("");
  const [savingPayment, setSavingPayment] = useState(false);
  const [reverseTarget, setReverseTarget] = useState(null);
  const [reverseReason, setReverseReason] = useState("");
  const [savingReverse, setSavingReverse] = useState(false);
  const [partyEditor, setPartyEditor] = useState(null);
  const [partyNameDraft, setPartyNameDraft] = useState("");
  const [partyPhoneDraft, setPartyPhoneDraft] = useState("");
  const [savingParty, setSavingParty] = useState(false);
  const cursorRef = useRef(0);
  const ledgerDocsRef = useRef({ partyId: "", entries: [] });
  const selectedParty = parties.find(party => party.id === selectedPartyId) || null;
  const normalizePartyName = value => String(value || "").trim().toLocaleLowerCase();
  const normalizePartyPhone = value => normalizeIndianPhone(value);

  useEffect(() => {
    const unsubscribe = onSnapshot(collection(db, "parties"), snapshot => {
      setParties(snapshot.docs.map(partyDoc => ({ id: partyDoc.id, ...partyDoc.data() })));
    }, error => toast(`Parties load nahi hue: ${getErrorMessage(error)}`, "error"));
    return () => unsubscribe();
  }, []);

  const loadLedgerHistory = async () => {
    const snapshot = await getDocs(query(
      collection(db, "partyLedger"),
      where("type", "in", ["payment", "reversal"]),
    ));
    return snapshot.docs
      .map(entryDoc => ({ id: entryDoc.id, ...entryDoc.data() }))
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  };
  const refreshLedgerHistory = async () => {
    try {
      setHistoryEntries(await loadLedgerHistory());
      setHistoryLoadError(false);
    } catch (error) {
      setHistoryLoadError(true);
      toast(`Payment summary load nahi hui: ${getErrorMessage(error)}`, "error");
    }
  };
  useEffect(() => {
    let active = true;
    loadLedgerHistory().then(entries => {
      if (active) {
        setHistoryEntries(entries);
        setHistoryLoadError(false);
      }
    }).catch(error => {
      if (active) {
        setHistoryLoadError(true);
        toast(`Payment summary load nahi hui: ${getErrorMessage(error)}`, "error");
      }
    });
    return () => { active = false; };
  }, []);

  const loadPartyBillsForParty = async party => {
    const queries = [
      query(collection(db, "orders"), where("partyId", "==", party.id)),
    ];
    if (party.phone) queries.push(query(collection(db, "orders"), where("duePhone", "!=", "")));
    if (party.name) queries.push(query(collection(db, "orders"), where("dueName", "!=", "")));
    const snapshots = await Promise.all(queries.map(getDocs));
    const ordersById = new Map();
    snapshots.forEach(snapshot => snapshot.docs.forEach(orderDoc => {
      const order = { id: orderDoc.id, ...orderDoc.data() };
      ordersById.set(order.id, order);
    }));
    const partyPhone = normalizePartyPhone(party.phone);
    const partyName = normalizePartyName(party.name);
    return [...ordersById.values()]
      .filter(order => {
        if (order.partyId) return order.partyId === party.id;
        const orderPhone = normalizePartyPhone(order.duePhone);
        if (partyPhone && orderPhone && orderPhone === partyPhone) return true;
        return Boolean(partyName && normalizePartyName(order.dueName) === partyName);
      })
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  };
  const fetchPartyBills = async party => {
    setBillsLoading(true);
    setPartyBillsError("");
    try {
      setPartyBills(await loadPartyBillsForParty(party));
    } catch (error) {
      setPartyBills([]);
      setPartyBillsError(getErrorMessage(error));
      toast(`Party bills load nahi hue: ${getErrorMessage(error)}`, "error");
    } finally {
      setBillsLoading(false);
    }
  };
  useEffect(() => {
    if (!selectedPartyId) {
      setPartyBills([]);
      return undefined;
    }
    const party = parties.find(item => item.id === selectedPartyId);
    if (!party) return undefined;
    let active = true;
    setBillsLoading(true);
    setPartyBills([]);
    setPartyBillsError("");
    const load = async () => {
      try {
        const matchedBills = await loadPartyBillsForParty(party);
        if (!active) return;
        setPartyBills(matchedBills);
      } catch (error) {
        if (active) {
          setPartyBills([]);
          setPartyBillsError(getErrorMessage(error));
          toast(`Party bills load nahi hue: ${getErrorMessage(error)}`, "error");
        }
      } finally {
        if (active) setBillsLoading(false);
      }
    };
    load();
    return () => { active = false; };
  }, [selectedPartyId, selectedParty?.name, selectedParty?.phone]);

  const loadLedgerPage = async (reset = false) => {
    if (!selectedPartyId || ledgerLoading) return;
    setLedgerLoading(true);
    setLedgerError("");
    try {
      if (reset || ledgerDocsRef.current.partyId !== selectedPartyId) {
        const snapshot = await getDocs(query(
          collection(db, "partyLedger"),
          where("partyId", "==", selectedPartyId),
        ));
        ledgerDocsRef.current = {
          partyId: selectedPartyId,
          entries: snapshot.docs
            .map(entryDoc => ({ id: entryDoc.id, ...entryDoc.data() }))
            .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)),
        };
        cursorRef.current = 0;
      }
      const start = reset ? 0 : cursorRef.current;
      const page = ledgerDocsRef.current.entries.slice(start, start + 100);
      setLedger(previous => reset ? page : [...previous, ...page]);
      cursorRef.current = start + page.length;
      setHasMore(cursorRef.current < ledgerDocsRef.current.entries.length);
    } catch (error) {
      setLedgerError(`Ledger load nahi hua: ${getErrorMessage(error)}`);
    } finally {
      setLedgerLoading(false);
    }
  };
  useEffect(() => {
    if (!selectedPartyId) {
      setLedger([]);
      return;
    }
    cursorRef.current = 0;
    ledgerDocsRef.current = { partyId: "", entries: [] };
    setLedger([]);
    setHasMore(false);
    loadLedgerPage(true);
  }, [selectedPartyId]);

  const orderDue = order => {
    const recorded = Number(order.amountDue ?? order.dueAmount);
    if (Number.isFinite(recorded)) return Math.max(0, recorded);
    return Math.max(0, (Number(order.finalTotal) || 0) - (Number(order.amountPaid) || 0) - (Number(order.settlementAmount) || 0));
  };
  const orderPaid = order => {
    const total = Math.max(0, Number(order.finalTotal) || 0);
    const recordedDue = Number(order.amountDue ?? order.dueAmount);
    if (Number.isFinite(recordedDue)) return Math.max(0, Math.min(total, total - Math.max(0, recordedDue)));
    return Math.max(0, Math.min(total, Math.max(
      Number(order.paid ? order.finalTotal : 0) || 0,
      (Number(order.amountPaid ?? order.advanceReceived) || 0) + (Number(order.settlementAmount) || 0),
    )));
  };
  const isPaidBill = order => order.paid || order.paymentStatus === "paid" || orderDue(order) === 0;
  const billStatus = order => isPaidBill(order) ? "Paid"
    : order.paymentStatus === "partial" || orderPaid(order) > 0 ? "Partial" : "Unpaid";
  const dueBills = partyBills.filter(order => order.status !== "cancelled" && !isPaidBill(order))
    .sort((a, b) => Number(a.dueAt || a.createdAt || 0) - Number(b.dueAt || b.createdAt || 0));
  const matchedBillsDue = dueBills.reduce((total, order) => total + orderDue(order), 0);
  const hasKnownPartyForDueOrder = order => parties.some(party => {
    if (order.partyId) return party.id === order.partyId;
    const phone = normalizePartyPhone(order.duePhone);
    if (phone && phone === normalizePartyPhone(party.phone)) return true;
    return Boolean(normalizePartyName(order.dueName)
      && normalizePartyName(order.dueName) === normalizePartyName(party.name));
  });
  const unmatchedDueBills = dueOrders.filter(order => order.status !== "cancelled"
    && !order.paid && orderDue(order) > 0 && !hasKnownPartyForDueOrder(order));
  const filteredBills = partyBills.filter(order => {
    if (order.status === "cancelled") return false;
    const state = billStatus(order);
    return billFilter === "all" || (billFilter === "unpaid" && state === "Unpaid")
      || (billFilter === "partial" && state === "Partial") || (billFilter === "paid" && state === "Paid");
  });
  const filteredParties = parties.filter(party => !partySearch.trim()
    || String(party.name || "").toLocaleLowerCase().includes(partySearch.trim().toLocaleLowerCase())
    || String(party.phone || "").includes(partySearch.trim()));

  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const todayStart = dayStart.getTime();
  const todayEnd = todayStart + 86400000;
  const reversedEntryIds = new Set(historyEntries
    .filter(entry => entry.type === "reversal" && entry.mode)
    .map(entry => {
      const match = String(entry.note || "").match(/^(?:Bill )?payment reversal ([^:]+):/i);
      return match?.[1] || "";
    }).filter(Boolean));
  const activePayments = historyEntries.filter(entry => entry.type === "payment" && !reversedEntryIds.has(entry.id));
  const lastPaymentByParty = activePayments.reduce((latest, entry) => {
    const time = Number(entry.createdAt) || 0;
    if (time > (latest[entry.partyId] || 0)) latest[entry.partyId] = time;
    return latest;
  }, {});
  const todayRecovery = historyEntries.reduce((sum, entry) => {
    const time = Number(entry.createdAt) || 0;
    if (time < todayStart || time >= todayEnd || !entry.mode) return sum;
    if (entry.type === "payment") return sum + (Number(entry.amount) || 0);
    if (entry.type === "reversal") return sum - (Number(entry.amount) || 0);
    return sum;
  }, 0);
  const oldestDueByParty = dueOrders.reduce((oldest, order) => {
    if (!order.partyId || order.status === "cancelled" || order.paid || orderDue(order) <= 0) return oldest;
    const time = Number(order.dueAt || order.createdAt) || 0;
    if (!oldest[order.partyId] || time < oldest[order.partyId]) oldest[order.partyId] = time;
    return oldest;
  }, {});
  const ageDaysForParty = party => oldestDueByParty[party.id]
    ? Math.max(0, Math.floor((Date.now() - oldestDueByParty[party.id]) / 86400000)) : null;
  const sortedParties = [...filteredParties].sort((a, b) => {
    if (partySortMode === "oldest") return (oldestDueByParty[a.id] || Number.POSITIVE_INFINITY) - (oldestDueByParty[b.id] || Number.POSITIVE_INFINITY);
    if (partySortMode === "lastPayment") return (lastPaymentByParty[b.id] || 0) - (lastPaymentByParty[a.id] || 0);
    return (Number(b.dueBalance) || 0) - (Number(a.dueBalance) || 0);
  });
  const overdueParties = parties.filter(party => (Number(party.dueBalance) || 0) > 0 && (ageDaysForParty(party) || 0) > 30).length;
  const syncOpeningBalance = async () => {
    if (roleKey !== "admin" || !selectedParty || syncingOpeningBalance || billsLoading) return;
    if (partyBillsError) {
      toast("Bills load error hai; sync se pehle bills refresh karein.", "warning");
      return;
    }
    const billDifference = (Number(selectedParty.dueBalance) || 0) - matchedBillsDue;
    if (billDifference === 0) {
      toast("Party balance aur matched bills ka due pehle se barabar hai.", "success");
      return;
    }
    if (!window.confirm(`Opening balance ${inr(billDifference)} record karein? Party balance change nahi hoga.`)) return;
    setSyncingOpeningBalance(true);
    try {
      const createdAt = Date.now();
      const result = await runTransaction(db, tx => createPartyOpeningBalanceEntryInTransaction(tx, {
        db,
        partyId: selectedParty.id,
        billsDue: matchedBillsDue,
        createdBy: auth.currentUser?.uid || "",
        createdAt,
      }));
      if (result.duplicate) {
        toast("Opening balance entry pehle hi sync ho chuki hai.", "warning");
      } else if (result.created) {
        logAudit("party_opening_balance_synced", {
          partyId: selectedParty.id,
          amount: result.adjustment,
          balance: result.balanceAfter,
        });
        cursorRef.current = 0;
        ledgerDocsRef.current = { partyId: "", entries: [] };
        setLedger([]);
        setHasMore(false);
        await loadLedgerPage(true);
        toast("Opening balance ledger me sync ho gaya.", "success");
      } else {
        toast("Party balance aur matched bills ka due pehle se barabar hai.", "success");
      }
    } catch (error) {
      toast(`Opening balance sync nahi hua: ${getErrorMessage(error)}`, "error");
    } finally {
      setSyncingOpeningBalance(false);
    }
  };
  const reversedPaymentIds = new Set(ledger
    .filter(entry => entry.type === "reversal" && entry.mode)
    .map(entry => String(entry.note || "").match(/^(?:Bill )?payment reversal ([^:]+):/i)?.[1] || "")
    .filter(Boolean));

  const now = new Date();
  const rangeStart = dateFilter === "today" ? todayStart
    : dateFilter === "7days" ? todayStart - 6 * 86400000
      : dateFilter === "month" ? new Date(now.getFullYear(), now.getMonth(), 1).getTime()
        : dateFilter === "custom" && customFrom ? new Date(`${customFrom}T00:00:00`).getTime() : 0;
  const rangeEnd = dateFilter === "custom" && customTo
    ? new Date(`${customTo}T23:59:59.999`).getTime() : Number.POSITIVE_INFINITY;
  const getEntryTime = entry => Number(entry.createdAt) || 0;
  const filteredLedger = ledger.filter(entry => getEntryTime(entry) >= rangeStart && getEntryTime(entry) <= rangeEnd)
    .sort((a, b) => getEntryTime(b) - getEntryTime(a));
  const dueGiven = filteredLedger.reduce((sum, entry) => (
    sum + (entry.type === "due" ? Number(entry.amount) || 0
      : entry.type === "reversal" && !entry.mode ? -(Number(entry.amount) || 0) : 0)
  ), 0);
  const paymentsReceived = filteredLedger.reduce((sum, entry) => (
    sum + (entry.type === "payment" ? Number(entry.amount) || 0
      : entry.type === "reversal" && entry.mode ? -(Number(entry.amount) || 0) : 0)
  ), 0);
  const entryDayLabel = entry => {
    const date = new Date(getEntryTime(entry));
    const key = invDateKey(date);
    if (key === invDateKey()) return "Aaj";
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    return key === invDateKey(yesterday) ? "Kal" : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  };
  const entryTimeLabel = entry => new Date(getEntryTime(entry)).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  const groupedLedger = sortMode === "date"
    ? filteredLedger.reduce((groups, entry) => {
      const key = entryDayLabel(entry);
      if (!groups[key]) groups[key] = [];
      groups[key].push(entry);
      return groups;
    }, {}) : { "Time-wise": filteredLedger };

  const refreshSelectedPartyLedger = async () => {
    cursorRef.current = 0;
    ledgerDocsRef.current = { partyId: "", entries: [] };
    setLedger([]);
    setHasMore(false);
    await loadLedgerPage(true);
    await refreshLedgerHistory();
    if (selectedParty) await fetchPartyBills(selectedParty);
  };
  const receivePayment = async event => {
    event.preventDefault();
    if (!selectedParty || savingPayment) return;
    const amount = Number(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast("Payment amount 0 se zyada hona chahiye.", "warning");
      return;
    }
    if (amount > Number(selectedParty.dueBalance || 0)) {
      toast("Payment party ke total due se zyada nahi ho sakta.", "warning");
      return;
    }
    const billsToAdjust = paymentBillId
      ? dueBills.filter(order => order.id === paymentBillId)
      : dueBills;
    if (!billsToAdjust.length) {
      toast("Party ke liye koi due bill nahi mila.", "warning");
      return;
    }
    if (paymentBillId && amount > orderDue(billsToAdjust[0])) {
      toast("Selected bill ka due payment amount se kam hai.", "warning");
      return;
    }
    setSavingPayment(true);
    try {
      const createdAt = Date.now();
      const result = await runTransaction(db, tx => collectPartyDuePaymentInTransaction(tx, {
        db,
        partyId: selectedParty.id,
        amount,
        mode: paymentMode,
        note: paymentNote,
        createdBy: auth.currentUser?.uid || "",
        createdAt,
        billIds: billsToAdjust.map(order => order.id),
      }));
      logAudit("party_payment_received", {
        partyId: selectedParty.id,
        amount: result.paid,
        mode: paymentMode,
        note: paymentNote.trim(),
        orders: result.allocations.map(item => item.orderId).join(","),
      });
      setPaymentAmount("");
      setPaymentNote("");
      setPaymentBillId("");
      setPaymentOpen(false);
      toast(`Payment ${inr(result.paid)} receive ho gaya`, "success");
      await refreshSelectedPartyLedger();
    } catch (error) {
      toast(`Payment save nahi hui: ${getErrorMessage(error)}`, "error");
    } finally {
      setSavingPayment(false);
    }
  };

  const reversePayment = async event => {
    event.preventDefault();
    if (!canReversePayments || !reverseTarget || savingReverse) return;
    if (!reverseReason.trim()) {
      toast("Payment reverse karne ka reason zaroori hai.", "warning");
      return;
    }
    setSavingReverse(true);
    try {
      const result = await runTransaction(db, tx => reversePartyPaymentInTransaction(tx, {
        db,
        paymentEntryId: reverseTarget.id,
        reason: reverseReason.trim(),
        createdBy: auth.currentUser?.uid || "",
        createdAt: Date.now(),
      }));
      if (result.duplicate) {
        toast("Yeh payment pehle hi reverse ho chuka hai.", "warning");
      } else {
        logAudit("party_payment_reversed", {
          partyId: result.partyId,
          amount: result.amount,
          mode: reverseTarget.mode || "",
          reason: reverseReason.trim(),
          ledgerEntryId: reverseTarget.id,
        });
        toast("Payment reverse ho gaya; ledger entry delete nahi hui.", "success");
      }
      setReverseTarget(null);
      setReverseReason("");
      await refreshSelectedPartyLedger();
    } catch (error) {
      toast(`Payment reverse nahi hua: ${getErrorMessage(error)}`, "error");
    } finally {
      setSavingReverse(false);
    }
  };

  const saveParty = async event => {
    event.preventDefault();
    if (savingParty) return;
    const name = partyNameDraft.trim();
    const phone = partyPhoneDraft.trim();
    if (!name) {
      toast("Party ka naam zaroori hai.", "warning");
      return;
    }
    const duplicate = parties.find(party => party.id !== partyEditor?.id
      && String(party.name || "").trim().toLocaleLowerCase() === name.toLocaleLowerCase());
    if (duplicate) {
      toast(`Is naam ki party pehle se hai: ${duplicate.name}. Existing party kholen.`, "warning");
      return;
    }
    setSavingParty(true);
    try {
      const nowAt = Date.now();
      if (partyEditor?.id) {
        await updateDoc(doc(db, "parties", partyEditor.id), {
          name,
          ...(phone ? { phone } : { phone: "" }),
          updatedAt: nowAt,
          updatedBy: auth.currentUser?.uid || "",
        });
        logAudit("party_updated", { partyId: partyEditor.id, reason: "Party contact updated" });
        toast("Party update ho gayi.", "success");
      } else {
        const created = await addDoc(collection(db, "parties"), {
          name,
          ...(phone ? { phone } : {}),
          dueBalance: 0,
          createdAt: nowAt,
          updatedAt: nowAt,
          updatedBy: auth.currentUser?.uid || "",
        });
        logAudit("party_created", { partyId: created.id, reason: name });
        toast("Party add ho gayi.", "success");
      }
      setPartyEditor(null);
      setPartyNameDraft("");
      setPartyPhoneDraft("");
    } catch (error) {
      toast(`Party save nahi hui: ${getErrorMessage(error)}`, "error");
    } finally {
      setSavingParty(false);
    }
  };

  const openBill = order => setBillDetail(order);
  const openLedgerBill = async entry => {
    if (!entry.orderId) return;
    const existing = partyBills.find(order => order.id === entry.orderId);
    if (existing) {
      openBill(existing);
      return;
    }
    try {
      const orderSnap = await getDoc(doc(db, "orders", entry.orderId));
      if (!orderSnap.exists()) throw new Error("Is entry ka bill ab maujood nahi hai.");
      openBill({ id: entry.orderId, ...orderSnap.data() });
    } catch (error) {
      toast(`Bill open nahi hua: ${getErrorMessage(error)}`, "error");
    }
  };

  const ledgerAmounts = entry => {
    const amount = Number(entry.amount) || 0;
    if (entry.type === "due") return { debit: amount, credit: 0 };
    if (entry.type === "payment") return { debit: 0, credit: amount };
    if (entry.type === "adjust") return amount >= 0
      ? { debit: amount, credit: 0 }
      : { debit: 0, credit: Math.abs(amount) };
    return entry.mode ? { debit: amount, credit: 0 } : { debit: 0, credit: amount };
  };
  const statementRows = filteredLedger.map(entry => {
    const { debit, credit } = ledgerAmounts(entry);
    const detail = entry.type === "due" ? `Bill ${entry.billNo || entry.orderId || ""}`
      : entry.type === "payment" ? `Payment ${entry.mode ? `(${entry.mode})` : ""}${entry.note ? ` · ${entry.note}` : ""}`
        : entry.type === "adjust" ? entry.note || "Opening balance"
        : entry.mode ? `Payment reversal${entry.note ? ` · ${entry.note}` : ""}` : `Due reversal${entry.note ? ` · ${entry.note}` : ""}`;
    return `<tr><td>${esc(entryDayLabel(entry))} ${esc(entryTimeLabel(entry))}</td><td>${esc(detail)}</td><td class="num">${debit ? esc(inr(debit)) : "—"}</td><td class="num">${credit ? esc(inr(credit)) : "—"}</td><td class="num">${esc(inr(entry.balanceAfter))}</td></tr>`;
  }).join("");
  const printStatement = () => {
    if (!selectedParty) return;
    const pageCss = historyPaper === "A4"
      ? "@page{size:A4;margin:12mm}body{width:auto;margin:0;font:11px Arial,sans-serif}"
      : "@page{size:80mm auto;margin:3mm}body{width:74mm;margin:0 auto;font:9px Arial,sans-serif}table{font-size:8px}";
    const html = `<h2>Party Statement</h2><div class="c">${esc(selectedParty.name)}${selectedParty.phone ? ` · ${esc(selectedParty.phone)}` : ""}</div><div class="c">Total Due: ${esc(inr(selectedParty.dueBalance))}</div><div class="line"></div><table><thead><tr><th>Date / Time</th><th>Detail</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead><tbody>${statementRows}</tbody></table><div class="c">Generated ${esc(new Date().toLocaleString("en-IN"))}</div>`;
    printHtml(`Party Statement - ${selectedParty.name}`, html, {
      css: `${pageCss}*{color:#000!important;box-sizing:border-box}h2{text-align:center;margin:0 0 6px;font-size:18px}.c{text-align:center;margin:3px 0}.line{border-top:1px dashed #333;margin:8px 0}table{width:100%;border-collapse:collapse}th,td{padding:4px 2px;border-bottom:1px solid #bbb;text-align:left}th{background:#eee}.num{text-align:right;white-space:nowrap}`,
    });
  };
  const shareStatement = () => {
    if (!selectedParty) return;
    const entries = filteredLedger.slice(0, 10).map(entry => {
      const { debit, credit } = ledgerAmounts(entry);
      const detail = entry.billNo ? `Bill ${entry.billNo}` : entry.note || entry.type;
      return `${entryDayLabel(entry)} ${entryTimeLabel(entry)} · ${detail} · Dr ${inr(debit)} Cr ${inr(credit)} · Balance ${inr(entry.balanceAfter)}`;
    });
    const message = `*${selectedParty.name} - Party Statement*\n${selectedParty.phone ? `Phone: ${selectedParty.phone}\n` : ""}Total Due: ${inr(selectedParty.dueBalance)}\n\n${entries.join("\n") || "No ledger entries"}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
  };
  const sendReminder = party => {
    let phone = String(party.phone || "").replace(/\D/g, "");
    if (phone.length < 10) {
      toast("WhatsApp reminder ke liye party ka phone number chahiye.", "warning");
      return;
    }
    if (phone.length === 10) phone = `91${phone}`;
    const due = Number(party.dueBalance) || 0;
    const payUri = upiUri(due, `Party ${party.name}`);
    const message = `Namaste ${party.name}, aapka ${inr(due)} baaki hai. Kripya payment karein.\nUPI: ${payUri}`;
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
  };
  const card = { background: C.card, border: `1px solid ${C.line}`, borderRadius: 12, padding: 14 };
  const field = { width: "100%", boxSizing: "border-box", padding: "9px 10px", border: `1px solid ${C.line}`, borderRadius: 8, background: C.card, color: C.ink, fontSize: 13 };
  const button = (background = C.gold) => ({ border: 0, borderRadius: 8, padding: "8px 12px", background, color: "#fff", fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" });
  const totalOutstanding = parties.reduce((sum, party) => sum + (Number(party.dueBalance) || 0), 0);
  const billDetailTotals = billDetail ? calcBillTotals({
    items: billDetail.items || [],
    discount: billDetail.billDiscount,
    gstPct: billDetail.gstRate,
    advanceReceived: billDetail.advanceReceived ?? billDetail.amountPaid,
    postTaxDiscount: billDetail.cashDiscount,
    settleDiscount: billDetail.settleDiscount,
    deliveryFee: billDetail.deliveryFee,
  }) : null;

  if (!selectedPartyId) {
    const overdueNames = parties.filter(party => (Number(party.dueBalance) || 0) > 0 && (ageDaysForParty(party) || 0) > 30)
      .map(party => party.name);
    return (
      <div>
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(3,minmax(0,1fr))", gap: 8, marginBottom: 14 }}>
          {[
            ["Total due", inr(totalOutstanding), C.red],
            ["Aaj recovery", historyLoadError ? "--" : inr(todayRecovery), C.green],
            ["30+ din due", String(overdueParties), C.amber],
          ].map(([label, value, color]) => (
            <div key={label} style={{ ...card, padding: 12 }}>
              <div style={{ color: C.gray, fontSize: 11, fontWeight: 700 }}>{label}</div>
              <strong style={{ display: "block", color, fontSize: 18, marginTop: 3 }}>{value}</strong>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
          <div><h2 style={{ margin: 0, color: C.ink, fontSize: isMobile ? 19 : 23 }}>Parties</h2><div style={{ color: C.gray, fontSize: 12 }}>Total outstanding: <strong>{inr(totalOutstanding)}</strong></div></div>
          <div style={{ display: "flex", gap: 6, flex: isMobile ? "1 1 100%" : "0 1 auto", flexWrap: "wrap" }}>
            <input value={partySearch} onChange={event => setPartySearch(event.target.value)} placeholder="Search name or phone" style={{ ...field, width: isMobile ? "100%" : 220, flex: isMobile ? "1 1 100%" : "0 1 auto" }} />
            <select aria-label="Sort parties" value={partySortMode} onChange={event => setPartySortMode(event.target.value)} style={{ ...field, width: isMobile ? "100%" : 155 }}>
              <option value="due">Sabse zyada due</option><option value="oldest">Sabse purana due</option><option value="lastPayment">Last payment</option>
            </select>
            <button type="button" onClick={() => { setPartyEditor({}); setPartyNameDraft(""); setPartyPhoneDraft(""); }} style={button()}>+ Nayi party</button>
          </div>
        </div>
        {overdueNames.length > 0 && <div style={{ color: C.red, fontSize: 11, marginBottom: 8 }}>30+ din purana due: {overdueNames.slice(0, 5).join(", ")}{overdueNames.length > 5 ? ` +${overdueNames.length - 5}` : ""}</div>}
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fill, minmax(260px, 1fr))", gap: 8 }}>
          {sortedParties.map(party => {
            const age = ageDaysForParty(party);
            const lastPaidAt = lastPaymentByParty[party.id];
            return (
              <div key={party.id} style={{ ...card, padding: 12 }}>
                <button type="button" onClick={() => { setSelectedPartyId(party.id); setBillFilter("all"); }} style={{ display: "flex", width: "100%", justifyContent: "space-between", alignItems: "center", gap: 10, padding: 0, border: 0, background: "transparent", textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}>
                  <span style={{ minWidth: 0 }}><strong style={{ display: "block", overflow: "hidden", color: C.ink, textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{party.name}</strong><small style={{ color: C.gray }}>{party.phone || "No phone"}{historyLoadError ? " · Last paid --" : lastPaidAt ? ` · Last paid ${new Date(lastPaidAt).toLocaleDateString("en-IN")}` : ""}</small></span>
                  <strong style={{ color: Number(party.dueBalance) > 0 ? C.red : C.green, whiteSpace: "nowrap" }}>{inr(party.dueBalance || 0)}</strong>
                </button>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginTop: 10 }}>
                  {age != null && Number(party.dueBalance) > 0
                    ? <span style={{ color: age > 30 ? C.red : age > 7 ? C.amber : C.green, fontSize: 10, fontWeight: 800 }}>{age > 30 ? "30+ din" : age > 7 ? "8–30 din" : "0–7 din"}</span>
                    : <span />}
                  <div style={{ display: "flex", gap: 5 }}>
                    <button type="button" onClick={() => sendReminder(party)} style={{ ...button(C.green), padding: "6px 8px", fontSize: 10 }}>WhatsApp</button>
                    <button type="button" onClick={() => openUpiApp(Number(party.dueBalance) || 0, `Party ${party.name}`)} disabled={!Number(party.dueBalance)} style={{ ...button(C.blue), padding: "6px 8px", fontSize: 10 }}>UPI</button>
                    <button type="button" onClick={() => { setPartyEditor({ id: party.id }); setPartyNameDraft(party.name || ""); setPartyPhoneDraft(party.phone || ""); }} style={{ ...button(C.cardAlt), color: C.ink, padding: "6px 8px", fontSize: 10 }}>Edit</button>
                  </div>
                </div>
              </div>
            );
          })}
          {sortedParties.length === 0 && <div style={{ ...card, color: C.gray }}>Koi party nahi mili.</div>}
        </div>
        {partyEditor && (
          <div role="presentation" onClick={() => !savingParty && setPartyEditor(null)} style={{ position: "fixed", inset: 0, zIndex: 300, display: "grid", placeItems: "center", padding: 14, background: "rgba(0,0,0,.52)" }}>
            <form onSubmit={saveParty} onClick={event => event.stopPropagation()} style={{ ...card, width: "min(420px,100%)", boxSizing: "border-box" }}>
              <h3 style={{ margin: "0 0 12px", color: C.ink }}>{partyEditor.id ? "Party edit" : "Nayi party"}</h3>
              <input autoFocus value={partyNameDraft} onChange={event => setPartyNameDraft(event.target.value)} placeholder="Party ka naam" style={{ ...field, marginBottom: 8 }} required />
              <input value={partyPhoneDraft} onChange={event => setPartyPhoneDraft(event.target.value)} placeholder="Phone (optional)" style={{ ...field, marginBottom: 12 }} />
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 7 }}>
                <button type="button" disabled={savingParty} onClick={() => setPartyEditor(null)} style={{ ...button(C.cardAlt), color: C.ink }}>Cancel</button>
                <button type="submit" disabled={savingParty} style={button()}>{savingParty ? "Saving..." : "Save party"}</button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  const totalBilled = partyBills.reduce((sum, order) => sum + (Number(order.finalTotal) || 0), 0);
  const orderCollections = partyBills.reduce((sum, order) => sum + orderPaid(order), 0);
  const unallocatedPayments = historyEntries.reduce((sum, entry) => {
    if (entry.partyId !== selectedPartyId || entry.orderId) return sum;
    if (entry.type === "payment") return sum + (Number(entry.amount) || 0);
    if (entry.type === "reversal" && entry.mode) return sum - (Number(entry.amount) || 0);
    return sum;
  }, 0);
  const totalPaid = orderCollections + unallocatedPayments;
  const billLastPayment = partyBills.reduce((latest, order) => {
    const eventTime = (Array.isArray(order.partyPaymentEvents) ? order.partyPaymentEvents : [])
      .reduce((time, event) => Number(event.amount) > 0
        ? Math.max(time, Number(event.createdAt) || 0)
        : time, 0);
    const paidTime = Number(order.paidAt) || 0;
    const settlementTime = Number(order.settlementAmount) > 0
      ? Math.max(paidTime, Number(order.billEditedAt) || 0, Number(order.dueAt) || 0)
      : 0;
    const initialPaymentTime = Number(order.amountPaid ?? order.advanceReceived) > 0
      ? Number(order.createdAt) || 0
      : 0;
    return Math.max(latest, eventTime, paidTime, settlementTime, initialPaymentTime);
  }, 0);
  const lastPaid = Math.max(lastPaymentByParty[selectedPartyId] || 0, billLastPayment);
  const badgeColor = type => type === "payment" ? C.green : type === "adjust" || type === "reversal" ? C.amber : C.red;
  return (
    <div>
      <button type="button" onClick={() => setSelectedPartyId("")} style={{ border: 0, padding: "4px 0", marginBottom: 10, background: "transparent", color: C.gold, fontWeight: 800, cursor: "pointer" }}>‹ Parties</button>
      <div style={{ ...card, marginBottom: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, flexWrap: "wrap" }}>
          <div><h2 style={{ margin: 0, color: C.ink, fontSize: isMobile ? 19 : 23 }}>{selectedParty?.name}</h2><div style={{ color: C.gray, fontSize: 12 }}>{selectedParty?.phone || "No phone"}</div></div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button type="button" onClick={() => setPaymentOpen(true)} disabled={!Number(selectedParty?.dueBalance)} style={button(C.green)}>Payment Lo</button>
            <select aria-label="Statement paper size" value={historyPaper} onChange={event => setHistoryPaper(event.target.value)} style={{ ...field, width: 90, padding: "7px 8px" }}><option>A4</option><option>80mm</option></select>
            <button type="button" onClick={printStatement} style={{ ...button(C.cardAlt), color: C.ink }}>Print / PDF</button>
            <button type="button" onClick={shareStatement} style={{ ...button(C.blue) }}>Share</button>
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "repeat(2,minmax(0,1fr))" : "repeat(4,minmax(0,1fr))", gap: 7, marginTop: 12 }}>
          {[
            ["Total due", inr(selectedParty?.dueBalance || 0), C.red],
            ["Total billed", inr(totalBilled), C.ink],
            ["Total paid", inr(totalPaid), C.green],
            ["Last payment", historyLoadError ? "--" : lastPaid ? new Date(lastPaid).toLocaleDateString("en-IN") : "—", C.gray],
          ].map(([label, value, color]) => <div key={label} style={{ background: C.cardAlt, borderRadius: 9, padding: 9 }}><small style={{ display: "block", color: C.gray }}>{label}</small><strong style={{ color, fontSize: 14 }}>{value}</strong></div>)}
        </div>
      </div>

      <div style={{ ...card, marginBottom: 10 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
          <strong style={{ color: C.ink }}>Bills</strong>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {[["all", "All"], ["unpaid", "Sirf Unpaid"], ["partial", "Partial"], ["paid", "Paid"]].map(([value, label]) => <button key={value} type="button" onClick={() => setBillFilter(value)} style={{ border: `1px solid ${billFilter === value ? C.gold : C.line}`, borderRadius: 12, padding: "4px 8px", background: billFilter === value ? C.goldLight : C.card, color: C.ink, fontSize: 10, fontWeight: 800 }}>{label}</button>)}
          </div>
        </div>
        {billsLoading && <div style={{ padding: 12, color: C.gray }}>Bills load ho rahe hain...</div>}
        {partyBillsError && <div role="alert" style={{ padding: "4px 2px", color: C.red, fontSize: 11 }}>Bills load nahi hue: {partyBillsError}</div>}
        {!billsLoading && !partyBillsError && filteredBills.length === 0 && <div style={{ padding: 12, color: C.gray }}>Is filter mein bill nahi hai.</div>}
        {filteredBills.map(order => {
          const billNo = order.billNo || order.id.slice(1, 9).toUpperCase();
          const created = new Date(Number(order.createdAt) || 0);
          const state = billStatus(order);
          return (
            <button key={order.id} type="button" onClick={() => openBill(order)} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto auto", alignItems: "center", gap: 8, width: "100%", padding: "9px 2px", border: 0, borderTop: `1px solid ${C.line}`, background: "transparent", color: C.ink, textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}>
              <span style={{ minWidth: 0 }}><strong style={{ display: "block" }}>#{billNo}</strong><small style={{ color: C.gray }}>{created.toLocaleDateString("en-IN")} · {created.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</small></span>
              <span style={{ textAlign: "right", fontSize: 11 }}>Total {inr(order.finalTotal || 0)}<small style={{ display: "block", color: C.green }}>Paid {inr(orderPaid(order))}</small></span>
              <span style={{ textAlign: "right" }}><strong>{inr(orderDue(order))}</strong><small style={{ display: "block", color: state === "Paid" ? C.green : state === "Partial" ? C.amber : C.red }}>{state}</small></span>
            </button>
          );
        })}
      </div>

      <details style={{ ...card, marginBottom: 10 }}>
        <summary style={{ color: C.gray, fontSize: 11, fontWeight: 800, cursor: "pointer" }}>
          Bill match debug: {partyBills.length} matched · {unmatchedDueBills.length} unmatched due bills
        </summary>
        <div style={{ marginTop: 8, maxHeight: 180, overflowY: "auto", fontSize: 11, color: C.gray }}>
          {unmatchedDueBills.length === 0 ? <div>No unmatched outstanding bills.</div> : unmatchedDueBills.slice(0, 30).map(order => (
            <div key={order.id} style={{ padding: "4px 0", borderTop: `1px solid ${C.line}` }}>
              #{order.billNo || order.id} · {order.dueName || order.partyName || "No name"} · {order.duePhone || "No phone"} · partyId: {order.partyId || "missing"} · due {inr(orderDue(order))}
            </div>
          ))}
          {unmatchedDueBills.length > 30 && <div>Showing 30 of {unmatchedDueBills.length}.</div>}
        </div>
      </details>

      <div style={{ ...card, marginBottom: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <strong style={{ color: C.ink }}>Passbook ledger</strong>
            {roleKey === "admin" && <button type="button" onClick={syncOpeningBalance} disabled={syncingOpeningBalance || billsLoading || ledgerLoading || Boolean(partyBillsError)}
              style={{ ...button(C.amber), padding: "6px 9px", opacity: syncingOpeningBalance || billsLoading || ledgerLoading ? 0.6 : 1 }}>
              {syncingOpeningBalance ? "Syncing..." : "Ledger sync karo"}
            </button>}
          </div>
          <div style={{ color: C.gray, fontSize: 11 }}>Due / debit {inr(dueGiven)} · Payment / credit {inr(paymentsReceived)}</div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 8 }}>
          {[["today", "Aaj"], ["7days", "7 din"], ["month", "Is mahine"], ["all", "Sab"], ["custom", "Custom"]].map(([value, label]) => (
            <button key={value} type="button" onClick={() => setDateFilter(value)} style={{ border: `1px solid ${dateFilter === value ? C.gold : C.line}`, borderRadius: 14, padding: "5px 9px", background: dateFilter === value ? C.goldLight : C.card, color: C.ink, fontSize: 11, fontWeight: 800 }}>{label}</button>
          ))}
          <button type="button" onClick={() => setSortMode(value => value === "date" ? "time" : "date")} style={{ marginLeft: "auto", border: `1px solid ${C.line}`, borderRadius: 14, padding: "5px 9px", background: C.card, color: C.ink, fontSize: 11, fontWeight: 800 }}>{sortMode === "date" ? "Date-wise" : "Time-wise"}</button>
        </div>
        {dateFilter === "custom" && <div style={{ display: "flex", gap: 6, marginBottom: 8 }}><input aria-label="From date" type="date" value={customFrom} onChange={event => setCustomFrom(event.target.value)} style={field} /><input aria-label="To date" type="date" value={customTo} onChange={event => setCustomTo(event.target.value)} style={field} /></div>}
        {ledgerError && <div role="alert" style={{ color: C.red, fontSize: 12, marginBottom: 8 }}>{ledgerError}</div>}
        {ledgerLoading && ledger.length === 0 && <div style={{ padding: 18, textAlign: "center", color: C.gray }}>Ledger load ho raha hai...</div>}
        {!ledgerLoading && !ledgerError && filteredLedger.length === 0 && <div style={{ padding: 18, textAlign: "center", color: C.gray }}>Is period me koi entry nahi.</div>}
        {Object.entries(groupedLedger).map(([group, entries]) => (
          <div key={group}>
            {sortMode === "date" && <div style={{ padding: "8px 0 4px", color: C.gray, fontSize: 11, fontWeight: 900 }}>{group}</div>}
            {entries.map(entry => {
              const { debit, credit } = ledgerAmounts(entry);
              const isPaymentReversal = entry.type === "reversal" && Boolean(entry.mode);
              const typeLabel = entry.type === "due" ? "Due" : entry.type === "payment" ? "Payment" : entry.type === "adjust" ? "Opening balance" : isPaymentReversal ? "Payment reversed" : "Due reversal";
              return (
                <div key={entry.id} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto auto auto", alignItems: "center", gap: 7, padding: "8px 2px", borderTop: `1px solid ${C.line}` }}>
                  <button type="button" onClick={() => openLedgerBill(entry)} disabled={!entry.orderId} style={{ minWidth: 0, padding: 0, border: 0, background: "transparent", textAlign: "left", color: C.ink, cursor: entry.orderId ? "pointer" : "default", fontFamily: "inherit" }}>
                    <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 11, fontWeight: 800 }}>{entry.billNo ? `Bill ${entry.billNo}` : entry.orderId ? `Bill ${entry.orderId.slice(1, 9).toUpperCase()}` : entry.note || "Party payment"}</span>
                    <small style={{ display: "block", color: C.gray }}>{entryDayLabel(entry)} · {entryTimeLabel(entry)} · <span style={{ color: badgeColor(entry.type) }}>{typeLabel}</span>{entry.mode ? ` · ${entry.mode.toUpperCase()}` : ""}</small>
                  </button>
                  <span style={{ color: debit ? C.red : C.gray, fontSize: 11, textAlign: "right" }}>{debit ? inr(debit) : "—"}</span>
                  <span style={{ color: credit ? C.green : C.gray, fontSize: 11, textAlign: "right" }}>{credit ? inr(credit) : "—"}</span>
                  <span style={{ textAlign: "right", whiteSpace: "nowrap" }}><strong style={{ color: C.ink, fontSize: 11 }}>{inr(entry.balanceAfter)}</strong>
                    {canReversePayments && entry.type === "payment" && !reversedPaymentIds.has(entry.id) && <button type="button" onClick={() => { setReverseTarget(entry); setReverseReason(""); }} style={{ display: "block", marginLeft: "auto", border: 0, background: "transparent", color: C.red, fontSize: 9, fontWeight: 800, cursor: "pointer" }}>Reverse</button>}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
        {hasMore && <button type="button" onClick={() => loadLedgerPage(false)} disabled={ledgerLoading} style={{ display: "block", width: "100%", marginTop: 8, padding: 9, border: `1px solid ${C.line}`, borderRadius: 8, background: C.card, color: C.ink, fontWeight: 800 }}>{ledgerLoading ? "Loading..." : "Aur dikhao"}</button>}
      </div>

      {paymentOpen && (
        <div role="presentation" onClick={() => !savingPayment && setPaymentOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 300, display: "grid", placeItems: "center", padding: 14, background: "rgba(0,0,0,.52)" }}>
          <form onSubmit={receivePayment} onClick={event => event.stopPropagation()} style={{ ...card, width: "min(440px,100%)", boxSizing: "border-box" }}>
            <h3 style={{ margin: "0 0 4px", color: C.ink }}>Payment lo</h3>
            <div style={{ color: C.gray, fontSize: 12, marginBottom: 10 }}>{selectedParty?.name} · Due {inr(selectedParty?.dueBalance || 0)}</div>
            <input autoFocus aria-label="Payment amount" type="number" min="0.01" max={selectedParty?.dueBalance || 0} step="0.01" value={paymentAmount} onChange={event => setPaymentAmount(event.target.value)} placeholder="Amount" style={{ ...field, marginBottom: 8 }} required />
            <select aria-label="Payment mode" value={paymentMode} onChange={event => setPaymentMode(event.target.value)} style={{ ...field, marginBottom: 8 }}><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option></select>
            <input aria-label="Payment note" value={paymentNote} onChange={event => setPaymentNote(event.target.value)} placeholder="Note (optional)" style={{ ...field, marginBottom: 8 }} />
            <select aria-label="Adjust bill" value={paymentBillId} onChange={event => setPaymentBillId(event.target.value)} style={{ ...field, marginBottom: 12 }}>
              <option value="">Oldest due bill se FIFO adjustment</option>
              {dueBills.map(order => <option key={order.id} value={order.id}>Bill {order.billNo || order.id.slice(1, 9).toUpperCase()} · Due {inr(orderDue(order))}</option>)}
            </select>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 7 }}>
              <button type="button" disabled={savingPayment} onClick={() => setPaymentOpen(false)} style={{ ...button(C.cardAlt), color: C.ink }}>Cancel</button>
              <button type="submit" disabled={savingPayment} style={button(C.green)}>{savingPayment ? "Saving..." : "Save payment"}</button>
            </div>
          </form>
        </div>
      )}
      {reverseTarget && (
        <div role="presentation" onClick={() => !savingReverse && setReverseTarget(null)} style={{ position: "fixed", inset: 0, zIndex: 310, display: "grid", placeItems: "center", padding: 14, background: "rgba(0,0,0,.52)" }}>
          <form onSubmit={reversePayment} onClick={event => event.stopPropagation()} style={{ ...card, width: "min(420px,100%)", boxSizing: "border-box" }}>
            <h3 style={{ margin: "0 0 6px", color: C.ink }}>Payment reverse karein</h3>
            <div style={{ color: C.gray, fontSize: 12, marginBottom: 10 }}>{inr(reverseTarget.amount)} · {String(reverseTarget.mode || "").toUpperCase()} · Admin only</div>
            <textarea autoFocus aria-label="Reversal reason" value={reverseReason} onChange={event => setReverseReason(event.target.value)} placeholder="Reason (required)" rows={3} style={{ ...field, resize: "vertical", marginBottom: 10 }} required />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 7 }}>
              <button type="button" disabled={savingReverse} onClick={() => setReverseTarget(null)} style={{ ...button(C.cardAlt), color: C.ink }}>Cancel</button>
              <button type="submit" disabled={savingReverse || !reverseReason.trim()} style={button(C.red)}>{savingReverse ? "Reversing..." : "Confirm reverse"}</button>
            </div>
          </form>
        </div>
      )}
      {billDetail && billDetailTotals && (
        <div role="presentation" onClick={() => setBillDetail(null)} style={{ position: "fixed", inset: 0, zIndex: 320, display: "grid", placeItems: "center", padding: 14, background: "rgba(0,0,0,.56)" }}>
          <div onClick={event => event.stopPropagation()} style={{ ...card, width: "min(650px,100%)", maxHeight: "90dvh", overflow: "auto", boxSizing: "border-box" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10 }}>
              <div><h3 style={{ margin: 0, color: C.ink }}>Bill #{billDetail.billNo || billDetail.id.slice(1, 9).toUpperCase()}</h3><small style={{ color: C.gray }}>{new Date(Number(billDetail.createdAt) || 0).toLocaleString("en-IN")}</small></div>
              <button type="button" onClick={() => setBillDetail(null)} style={{ ...button(C.cardAlt), color: C.ink }}>Close</button>
            </div>
            <div style={{ borderTop: `1px solid ${C.line}` }}>
              {(billDetail.items || []).map((item, index) => <div key={`${item.itemId || item.name}-${index}`} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto auto", gap: 8, padding: "8px 0", borderBottom: `1px solid ${C.line}`, fontSize: 12 }}>
                <span style={{ color: C.ink }}>{item.name}</span><span style={{ color: C.gray }}>{item.qty} × {inr(item.price)}</span><strong>{inr((Number(item.qty) || 0) * (Number(item.price) || 0))}</strong>
              </div>)}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 6, marginTop: 10, fontSize: 12 }}>
              <span>Subtotal</span><strong>{inr(billDetailTotals.subTotal)}</strong>
              {billDetailTotals.discount > 0 && <><span>Discount</span><strong>−{inr(billDetailTotals.discount)}</strong></>}
              {billDetailTotals.cgst > 0 && <><span>CGST</span><strong>{inr(billDetailTotals.cgst)}</strong><span>SGST</span><strong>{inr(billDetailTotals.sgst)}</strong></>}
              {billDetailTotals.postTaxDiscount > 0 && <><span>Cash discount</span><strong>−{inr(billDetailTotals.postTaxDiscount)}</strong></>}
              {billDetailTotals.settleDiscount > 0 && <><span>Settle discount</span><strong>−{inr(billDetailTotals.settleDiscount)}</strong></>}
              <span style={{ fontWeight: 900, color: C.ink }}>Total</span><strong style={{ color: C.ink }}>{inr(billDetailTotals.total)}</strong>
              <span>Advance / paid</span><strong>{inr(orderPaid(billDetail))}</strong>
              <span>Balance due</span><strong style={{ color: C.red }}>{inr(orderDue(billDetail))}</strong>
            </div>
            <button type="button" onClick={() => printBill(billDetail)} style={{ ...button(), width: "100%", marginTop: 12 }}>Reprint bill</button>
          </div>
        </div>
      )}
    </div>
  );
}

function AuditLogView({ C, isMobile }) {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const q = query(collection(db, "auditLogs"), orderBy("at", "desc"), limit(200));
    const unsub = onSnapshot(q, s => {
      setLogs(s.docs.map(d => ({ id: d.id, ...d.data() })));
      setLoading(false);
    }, e => { console.error(e); setLoading(false); });
    return () => unsub();
  }, []);
  const iconOf = (a) => a === "void_order" ? "🗑" : a === "restore_order" ? "↩" : a === "undo_paid" ? "↺" : a === "due_settled" || a === "settle_discount" || a === "party_due_recorded" || a === "party_payment_received" || a === "party_payment_reversed" || a === "party_opening_balance_synced" ? "💰" : a === "table_moved" ? "🔀" : "📝";
  const labelOf = (a) => ({ void_order: "Void", restore_order: "Restore", undo_paid: "Undo Paid", due_settled: "Due Settled", settle_discount: "Settle Discount", table_moved: "Table Moved", due_created: "Due Created", cancel_order: "Cancel", expense_added: "Kharcha Added", expense_deleted: "Kharcha Deleted", day_closed: "Day Closed", admin_order_edited: "Admin Order Edited", rate_changed: "Rate Changed", vendor_added: "Vendor Added", vendor_paid: "Vendor Paid", paid: "Paid", due_edited: "Due Edited", tables_merged: "Tables Merged", items_removed: "Items Removed", order_deleted: "Deleted", menu_item_added: "Menu Item Added", party_created: "Party Created", party_updated: "Party Updated", party_due_recorded: "Party Due Recorded", party_payment_received: "Party Payment Received", party_payment_reversed: "Party Payment Reversed", party_opening_balance_synced: "Party Opening Balance Synced" }[a] || a);
  return (
    <div>
      <h2 style={{ margin: "0 0 16px", fontSize: isMobile ? 18 : 22, fontWeight: 800, color: C.ink }}>Audit Log</h2>
      {loading && <div style={{ textAlign: "center", padding: 30 }}><Spinner color={C.red} /></div>}
      {!loading && logs.length === 0 && <div style={{ textAlign: "center", padding: 40, color: C.gray }}><div style={{ fontSize: 40, marginBottom: 8 }}>📋</div><div style={{ fontSize: 13, fontWeight: 700 }}>Koi activity nahi</div></div>}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {logs.map(l => (
          <div key={l.id} style={{ background: C.card, border: "1px solid " + C.line, borderRadius: 10, padding: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <span style={{ fontSize: 16 }}>{iconOf(l.action)}</span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 800, color: C.ink }}>{labelOf(l.action)}</div>
                  <div style={{ fontSize: 11, color: C.gray, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {l.orderId ? "#" + l.orderId.slice(1, 5).toUpperCase() : ""}
                    {l.total ? " - " + inr(l.total) : ""}
                    {l.reason ? ' - "' + l.reason + '"' : ""}
                    {l.table ? " - T" + l.table : ""}
                    {l.wasPaid ? " - was PAID" : ""}
                    {l.mode ? " - " + String(l.mode).toUpperCase() : ""}
                    {l.items ? " - " + l.items : ""}
                  </div>
                </div>
              </div>
              <div style={{ fontSize: 10, color: C.gray, flexShrink: 0 }}>{timeAgo(l.at)} ago</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ===========================================================================
// ERROR BOUNDARY
// ===========================================================================

// ===========================================================================
// KHARCHA (EXPENSES) + REPORTS / P&L + DAY CLOSE   (patch 4)
// Firestore collections: expenses/{id}, dayClose/{YYYY-MM-DD}
// ===========================================================================
const EXP_CATS = ["Saman / Kaccha maal", "Salary", "Kiraya", "Gas / Coyla", "Bijli / Pani", "Repair", "Packing", "Marketing", "Anya"];
const goldOf = (C) => C.gold || C.red;
const goldTextOf = (C) => C.goldText || C.red;
const rs = (n) => "Rs " + (Number(n) || 0).toLocaleString("en-IN");
const xmlEsc = (s) => String(s === null || s === undefined ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Multi-sheet Excel file (SpreadsheetML) - koi library nahi chahiye
function downloadXls(filename, sheets) {
  const body = sheets.map((sh) => {
    const name = xmlEsc(String(sh.name).replace(/[\\/?*\[\]:]/g, " ").slice(0, 31));
    const rows = sh.rows.map((r) => "<Row>" + r.map((c) => {
      const isNum = typeof c === "number" && isFinite(c);
      return '<Cell><Data ss:Type="' + (isNum ? "Number" : "String") + '">' + xmlEsc(c) + "</Data></Cell>";
    }).join("") + "</Row>").join("");
    return '<Worksheet ss:Name="' + name + '"><Table>' + rows + "</Table></Worksheet>";
  }).join("");
  const xml = '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' + body + "</Workbook>";
  const blob = new Blob([xml], { type: "application/vnd.ms-excel;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

const loadOrdersRange = async (fromKey, toKey) => {
  const start = new Date(fromKey + "T00:00:00").getTime();
  const end = new Date(toKey + "T00:00:00").getTime() + 86400000;
  const snap = await getDocs(query(collection(db, "orders"), where("createdAt", ">=", start), where("createdAt", "<", end)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
};
const loadExpensesRange = async (fromKey, toKey) => {
  const snap = await getDocs(query(collection(db, "expenses"), where("date", ">=", fromKey), where("date", "<=", toKey)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
};
const loadPartyLedgerRange = async (fromKey, toKey) => {
  const start = new Date(fromKey + "T00:00:00").getTime();
  const end = new Date(toKey + "T00:00:00").getTime() + 86400000;
  const snap = await getDocs(query(collection(db, "partyLedger"), where("createdAt", ">=", start), where("createdAt", "<", end)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
};

function calcStats(orders, expenses, menu = []) {
  const sum = (arr, f) => arr.reduce((s, x) => s + (Number(f(x)) || 0), 0);
  const valid = orders.filter((o) => o.status !== "cancelled");
  const paid = valid.filter((o) => o.paid);
  const duePending = sum(valid.filter((o) => (o.paymentStatus === "due" || o.paymentStatus === "partial") && !o.paid), outstandingDue);
  const collectedOrders = valid.filter((order) => collectedAmount(order) > 0);
  const revenue = sum(valid, collectedAmount);
  const settleDiscount = sum(paid, (order) => order.settleDiscount);
  const pay = { cash: 0, upi: 0, card: 0, split: 0 };
  collectedOrders.forEach((o) => {
    const breakdown = orderCollectedBreakdown(o);
    Object.keys(pay).forEach((mode) => { pay[mode] += breakdown[mode]; });
  });
  const expTotal = sum(expenses, (e) => e.amount);
  const expByCat = {};
  expenses.forEach((e) => { const c = e.category || "Anya"; expByCat[c] = (expByCat[c] || 0) + (Number(e.amount) || 0); });
  const catRows = Object.entries(expByCat).sort((a, b) => b[1] - a[1]);
  const saman = sum(expenses.filter((e) => /saman|maal/i.test(e.category || "")), (e) => e.amount);
  const profit = revenue - expTotal;
  const margin = revenue > 0 ? (profit / revenue) * 100 : 0;
  const dayMap = {};
  const dayOf = (k) => { if (!dayMap[k]) dayMap[k] = { date: k, orders: 0, revenue: 0, expense: 0 }; return dayMap[k]; };
  valid.forEach((o) => {
    const events = o.partyId && Array.isArray(o.partyPaymentEvents) ? o.partyPaymentEvents : null;
    if (events) {
      events.forEach(event => {
        const d = dayOf(invDateKey(new Date(Number(event.createdAt) || Number(o.createdAt) || 0)));
        d.revenue += Number(event.amount) || 0;
      });
    } else {
      const d = dayOf(invDateKey(new Date(o.createdAt || 0)));
      d.revenue += collectedAmount(o);
    }
    dayOf(invDateKey(new Date(o.createdAt || 0))).orders++;
  });
  expenses.forEach((e) => { if (e.date) dayOf(e.date).expense += Number(e.amount) || 0; });
  const daily = Object.values(dayMap).sort((a, b) => (a.date < b.date ? -1 : 1)).map((d) => ({ ...d, profit: d.revenue - d.expense }));
  const itemMap = {};
  paid.forEach((o) => (o.items || []).forEach((it) => {
    const k = it.name + (it.portion ? " (" + it.portion + ")" : "");
    if (!itemMap[k]) itemMap[k] = { name: k, qty: 0, amt: 0 };
    itemMap[k].qty += Number(it.qty) || 0;
    itemMap[k].amt += (Number(it.price) || 0) * (Number(it.qty) || 0);
  }));
  const items = Object.values(itemMap).sort((a, b) => b.amt - a.amt);
  const salesByCategory = {};
  paid.forEach((o) => (o.items || []).forEach((it) => {
    const menuItem = menu.find((m) => m.id === it.itemId) || menu.find((m) => String(m.name || "").trim().toLowerCase() === String(it.name || "").trim().toLowerCase());
    const category = it.category || menuItem?.category || "Anya";
    const amount = (Number(it.price) || 0) * (Number(it.qty) || 0);
    if (!salesByCategory[category]) salesByCategory[category] = { category, qty: 0, amt: 0 };
    salesByCategory[category].qty += Number(it.qty) || 0;
    salesByCategory[category].amt += amount;
  }));
  const categorySales = Object.values(salesByCategory).sort((a, b) => b.amt - a.amt);
  const wMap = {};
  paid.forEach((o) => { const w = o.waiter || "Staff"; if (!wMap[w]) wMap[w] = { name: w, orders: 0, amt: 0 }; wMap[w].orders++; wMap[w].amt += Number(o.finalTotal) || 0; });
  const waiters = Object.values(wMap).sort((a, b) => b.amt - a.amt);
  return {
    valid, paid, collectedOrders, revenue, settleDiscount, pay, duePending, expTotal, catRows, categorySales, saman, profit, margin, daily, items, waiters,
    cancelled: orders.length - valid.length,
    avg: paid.length ? Math.round(sum(paid, (o) => o.finalTotal) / paid.length) : 0,
    discount: sum(paid, (o) => o.billDiscount),
    gst: sum(paid, (o) => o.gstAmount),
  };
}

function StatCard({ C, isMobile, label, value, color, sub, onClick }) {
  const content = (
    <>
      <div style={{ fontSize: 10, fontWeight: 800, color: C.gray, textTransform: "uppercase", letterSpacing: 0.5 }}>{label}</div>
      <div style={{ fontSize: isMobile ? 17 : 26, fontWeight: 900, color, fontFamily: "monospace", marginTop: 6, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: C.gray, fontWeight: 700, marginTop: 4 }}>{sub}</div>}
    </>
  );
  const style = { width: "100%", textAlign: "left", background: C.card, border: `1px solid ${C.line}`, borderRadius: 14, padding: isMobile ? 12 : 18, cursor: onClick ? "pointer" : "default", font: "inherit" };
  return (
    onClick
      ? <button type="button" onClick={onClick} aria-label={`${label}: ${value}. View matching records`} style={style}>{content}</button>
      : <div style={style}>{content}</div>
  );
}

// ---------------------------------------------------------------------------
// KHARCHA (EXPENSES) TAB
// ---------------------------------------------------------------------------
function ExpensesView({ C, isMobile, isOwner, waiterName }) {
  const toast = useToast();
  const haptic = useHaptic();
  const G = goldOf(C);
  const GT = goldTextOf(C);
  const [from, setFrom] = useState(() => { const d = new Date(); d.setDate(1); return invDateKey(d); });
  const [to, setTo] = useState(invDateKey());
  // PATCH-DATE-FIX: Jab from change ho toh to ko automatically update karo
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [amount, setAmount] = useState("");
  const [cat, setCat] = useState(EXP_CATS[0]);
  const [mode, setMode] = useState("cash");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(invDateKey());
  const [saving, setSaving] = useState(false);
  const [cats, setCats] = useState(EXP_CATS);
  const [manageCats, setManageCats] = useState(false);
  const [vendors, setVendors] = useState([]);
  const [vendorId, setVendorId] = useState("");
  const [newCat, setNewCat] = useState("");
  const [showNewCat, setShowNewCat] = useState(false);
  // FEATURE-BULK-EXPENSE
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [bulkLoading, setBulkLoading] = useState(false);
  // FEATURE-EXPENSE-DETAILS
  const [detailCat, setDetailCat] = useState(null);
  const catExpenses = detailCat ? list.filter(e => (e.category || "Anya") === detailCat) : [];
  const catTotal = catExpenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const catAvg = catExpenses.length ? Math.round(catTotal / catExpenses.length) : 0;

  useEffect(() => {
    loadCustomCats().then(setCats);
    getDocs(collection(db, "vendors"))
      .then((snap) => setVendors(snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((v) => v.active !== false)))
      .catch(() => {});
  }, []);

  const addCat = async () => {
    const c = newCat.trim();
    if (!c) return;
    if (cats.includes(c)) { toast("Ye category pehle se hai", "warning"); return; }
    const list = [...cats, c];
    try {
      await saveCustomCats(list);
      setCats(list); setCat(c); setNewCat(""); setShowNewCat(false);
      toast("Category add ho gayi", "success");
    } catch (e) { toast(e.message, "error"); }
  };
  // FEATURE-EXPENSE-REMOVE-CAT
  const removeCat = async (catToRemove) => {
    if (EXP_CATS.includes(catToRemove)) {
      toast("Default category delete nahi ho sakti", "warning");
      return;
    }
    if (!window.confirm("Category \"" + catToRemove + "\" delete karein? Is category ke purane kharchay rahenge.")) return;
    const newList = cats.filter((c) => c !== catToRemove);
    try {
      await saveCustomCats(newList);
      setCats(newList);
      if (cat === catToRemove) setCat(newList[0] || EXP_CATS[0]);
      toast("Category delete ho gayi", "success");
    } catch (e) { toast(e.message, "error"); }
  };

  useEffect(() => {
    setLoading(true);
    const a = from <= to ? from : to;
    const b = from <= to ? to : from;
    const unsub = onSnapshot(
      query(collection(db, "expenses"), where("date", ">=", a), where("date", "<=", b)),
      (snap) => {
        setList(snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((x, y) => (x.date === y.date ? (y.createdAt || 0) - (x.createdAt || 0) : x.date < y.date ? 1 : -1)));
        setLoading(false);
      },
      (e) => { setLoading(false); toast("Kharcha load nahi hua: " + e.message, "error"); }
    );
    return () => unsub();
  }, [from, to]);

  const total = list.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const byCat = {};
  list.forEach((e) => { byCat[e.category || "Anya"] = (byCat[e.category || "Anya"] || 0) + (Number(e.amount) || 0); });

  const save = async () => {
    const amt = Number(amount);
    if (!(amt > 0)) { toast("Sahi amount likho", "warning"); return; }
    if (saving) return;
    setSaving(true);
    try {
      /*P11*/ if (mode === "credit" && !vendorId) { toast("Udhaar ke liye vendor chuno, warna due track nahi hoga", "warning"); return; }
      await addDoc(collection(db, "expenses"), { date, amount: amt, category: cat, mode, vendorId: vendorId || null, note: note.trim(), by: waiterName || "Staff", createdAt: Date.now() });
      logAudit("expense_added", { total: amt, reason: cat + (note.trim() ? " - " + note.trim() : "") });
      haptic(25);
      toast("Kharcha save ho gaya: " + inr(amt), "success");
      setAmount(""); setNote(""); setVendorId("");
    } catch (e) { toast(e.message, "error"); } finally { setSaving(false); }
  };

        // FEATURE-BULK-EXPENSE: Smart JSON/CSV Bulk Import (Import Tab logic)
  const handleBulkSave = async () => {
    if (!bulkText.trim()) { toast("Text khali hai", "warning"); return; }
    setBulkLoading(true);
    try {
      let itemsToSave = [];
      const rawText = bulkText.trim();
      
      if (rawText.startsWith("[") || rawText.startsWith("{")) {
        // JSON Line-by-line parser (Gemini ke gande format se bachne ke liye)
        let cleanJson = rawText.replace(/```json/gi, "").replace(/```/g, "").trim();
        
        try {
          // Pehle normal parse try karo
          const parsed = JSON.parse(cleanJson);
          const arr = Array.isArray(parsed) ? parsed : [parsed];
          itemsToSave = arr.map(b => ({
            date: b.date || invDateKey(),
            amount: Number(b.amount || b.value || 0),
            category: b.category || b.cat || cats[0],
            mode: b.mode || "cash",
            note: b.note || b.description || b.vendorName || "",
          }));
        } catch (jsonErr) {
          // Agar normal parse fail ho jaye (syntax error), toh line-by-line padho
          const blocks = cleanJson.split(/\},\s*\{/);
          itemsToSave = blocks.map(block => {
            const getVal = (key) => {
              const m = block.match(new RegExp('"' + key + '"\\s*:\\s*"?([^",\\n\\}]+)"?'));
              return m ? m[1].trim() : null;
            };
            return {
              date: getVal("date") || invDateKey(),
              amount: Number(getVal("amount") || getVal("value")) || 0,
              category: getVal("category") || getVal("cat") || cats[0],
              mode: getVal("mode") || "cash",
              note: getVal("note") || getVal("description") || getVal("vendorName") || "",
            };
          });
        }
      } else {
        // CSV Format
        const lines = rawText.split("\n").filter(l => l.trim());
        itemsToSave = lines.map(line => {
          const parts = line.split(",").map(s => s.trim());
          if (parts.length < 2) return null;
          return {
            date: parts[0] || invDateKey(),
            amount: Number(parts[1]),
            category: parts[2] || cats[0],
            mode: "cash",
            note: parts.slice(3).join(", ") || "",
          };
        }).filter(Boolean);
      }

      const validItems = itemsToSave.filter(i => i.amount > 0);
      if (validItems.length === 0) throw new Error("Koi valid amount nahi mila. JSON ya CSV check karo.");

      const batch = writeBatch(db);
      validItems.forEach(item => {
        const ref = doc(collection(db, "expenses"));
        batch.set(ref, {
          date: item.date, amount: item.amount, category: item.category,
          mode: item.mode, note: item.note, by: waiterName || "Staff", createdAt: Date.now()
        });
      });
      
      await batch.commit();
      toast(`✅ ${validItems.length} kharchay ek saath add ho gaye!`, "success");
      setBulkOpen(false); setBulkText("");
    } catch (e) {
      toast(e.message || "Bulk import fail. Format check karo.", "error");
    } finally {
      setBulkLoading(false);
    }
  };




  const remove = async (e) => {
    if (e.category === "Vendor Payment" && e.sourceId) {
      toast("Vendor payments must be changed from Vendor Ledger.", "warning");
      return;
    }
    if (!isOwner) { toast("Sirf owner kharcha delete kar sakta hai", "warning"); return; }
    if (!window.confirm(e.category + " - " + inr(e.amount) + " delete karein?")) return;
    try {
      await deleteDoc(doc(db, "expenses", e.id));
      logAudit("expense_deleted", { total: Number(e.amount) || 0, reason: (e.category || "") + (e.note ? " - " + e.note : "") });
      toast("Delete ho gaya", "success");
    } catch (err) { toast(err.message, "error"); }
  };

  const chip = (active, label, onClick, key) => (
    <button key={key || label} onClick={onClick} style={{ padding: "7px 13px", borderRadius: 20, border: "1px solid " + (active ? G : C.line), background: active ? G : C.card, color: active ? "#fff" : C.gray, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>{label}</button>
  );
  const field = { width: "100%", boxSizing: "border-box", padding: "11px 12px", border: "1.5px solid " + C.line, borderRadius: 10, fontSize: 15, background: C.card, color: C.ink, outline: "none", fontFamily: "inherit" };
  const lbl = { fontSize: 11, fontWeight: 800, color: C.gray, marginBottom: 5, textTransform: "uppercase", letterSpacing: 0.4 };

  // FEATURE-EXPENSE-DETAILS: category print function
  const printCategoryExpenses = () => {
    if (!detailCat || catExpenses.length === 0) {
      toast("Is category mein koi entry nahi", "warning");
      return;
    }
    const itemsHtml = catExpenses.map(e =>
      `<tr>
        <td style="text-align:left;font-size:11px">${e.date || ""}</td>
        <td style="text-align:left;font-size:11px">${esc(e.note || "-")}</td>
        <td style="text-align:center;font-size:11px">${String(e.mode || "cash").toUpperCase()}</td>
        <td style="text-align:right;font-size:11px">Rs ${Number(e.amount).toFixed(0)}</td>
      </tr>`
    ).join("");
    const now = new Date().toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
    const body = `<h2>${esc(RESTAURANT.name)}</h2>
      <div class="c">Kharcha Category: <b>${esc(detailCat)}</b></div>
      <div class="c">${esc(now)}</div>
      <div class="line"></div>
      <table><thead><tr><th>Date</th><th>Note</th><th>Mode</th><th style="text-align:right">Amt</th></tr></thead>
      <tbody>${itemsHtml}</tbody></table>
      <div class="line"></div>
      <table>
        <tr><td>Entries</td><td style="text-align:right"><b>${catExpenses.length}</b></td></tr>
        <tr><td>Average</td><td style="text-align:right">Rs ${catAvg}</td></tr>
        <tr class="grand"><td>TOTAL</td><td style="text-align:right">Rs ${catTotal}</td></tr>
      </table>
      <div class="line"></div>
      <div class="c" style="font-size:10px;margin-top:8px">** Kharcha Report **</div>`;
    printHtml("Expense " + detailCat, body, { css: "@page{margin:0}*{color:#000!important}body{font-family:Arial,sans-serif;width:290px;margin:0 auto;padding:10px;font-weight:700}h2{text-align:center;font-size:20px;margin:4px 0}.c{text-align:center;font-size:11px}.line{border-top:2px dashed #000;margin:8px 0}table{width:100%;border-collapse:collapse;font-size:11px}th{border-bottom:2px solid #000;text-align:left;font-size:11px;padding:4px 2px}td{padding:3px 2px}.grand td{font-size:16px;font-weight:900;border-top:3px solid #000;padding-top:8px}" });
  };

  return (
    <div>
      {detailCat && (
        <ModalShell C={C} open onClose={() => setDetailCat(null)} isMobile={isMobile} title={detailCat} icon="📋" maxWidth={500}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 14 }}>
            <div style={{ background: C.cardAlt, padding: 10, borderRadius: 8, textAlign: "center" }}>
              <div style={{ fontSize: 10, color: C.gray, fontWeight: 800, textTransform: "uppercase" }}>Entries</div>
              <div style={{ fontSize: 20, fontWeight: 900, color: C.ink, fontFamily: "monospace" }}>{catExpenses.length}</div>
            </div>
            <div style={{ background: C.cardAlt, padding: 10, borderRadius: 8, textAlign: "center" }}>
              <div style={{ fontSize: 10, color: C.gray, fontWeight: 800, textTransform: "uppercase" }}>Average</div>
              <div style={{ fontSize: 16, fontWeight: 900, color: C.blue, fontFamily: "monospace" }}>{inr(catAvg)}</div>
            </div>
            <div style={{ background: C.goldLight, padding: 10, borderRadius: 8, textAlign: "center" }}>
              <div style={{ fontSize: 10, color: C.gray, fontWeight: 800, textTransform: "uppercase" }}>Total</div>
              <div style={{ fontSize: 16, fontWeight: 900, color: C.goldText, fontFamily: "monospace" }}>{inr(catTotal)}</div>
            </div>
          </div>
          <div style={{ maxHeight: 300, overflowY: "auto", border: "1px solid " + C.line, borderRadius: 8 }}>
            {catExpenses.length === 0 && <div style={{ padding: 20, textAlign: "center", color: C.gray, fontSize: 13 }}>Is period mein koi entry nahi</div>}
            {catExpenses.map(e => (
              <div key={e.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", borderBottom: "1px dashed " + C.line }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: C.ink }}>{e.date}{e.note ? " · " + e.note : ""}</div>
                  <div style={{ fontSize: 10, color: C.gray, marginTop: 2 }}>{String(e.mode || "cash").toUpperCase()}{e.by ? " · " + e.by : ""}</div>
                </div>
                <div style={{ fontWeight: 900, color: C.red, fontFamily: "monospace", fontSize: 13 }}>{inr(e.amount)}</div>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
            <button onClick={() => setDetailCat(null)} style={{ flex: 1, padding: 12, border: "1px solid " + C.line, borderRadius: 10, background: "transparent", color: C.ink, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>Band</button>
            <button onClick={printCategoryExpenses} disabled={catExpenses.length === 0} style={{ flex: 1, padding: 12, border: "none", borderRadius: 10, background: catExpenses.length ? C.gold : C.line, color: catExpenses.length ? "#fff" : C.gray, fontWeight: 900, cursor: catExpenses.length ? "pointer" : "not-allowed", fontFamily: "inherit" }}>🖨️ Print</button>
          </div>
        </ModalShell>
      )}
      <div style={{ marginBottom: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: isMobile ? 18 : 22, fontWeight: 800, color: C.ink }}>Kharcha</h2>
            <div style={{ fontSize: 12, color: C.gray, fontWeight: 700, marginTop: 2 }}>Roz ka kharcha yahan likho - P&amp;L report isi se banti hai</div>
          </div>
          <button onClick={() => setBulkOpen(true)} style={{ padding: "8px 14px", borderRadius: 10, border: "1px solid " + G, background: C.card, color: GT, fontWeight: 800, fontSize: 12, cursor: "pointer" }}>📥 Bulk Import</button>
        </div>
      </div>

      {/* FEATURE-BULK-EXPENSE MODAL */}
      {bulkOpen && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", backdropFilter: "blur(4px)", zIndex: 500, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onClick={() => setBulkOpen(false)}>
          <div onClick={e => e.stopPropagation()} style={{ background: C.card, borderRadius: 16, padding: 20, width: "100%", maxWidth: 500 }}>
            <div style={{ fontSize: 18, fontWeight: 800, color: C.ink, marginBottom: 8 }}>📥 Bulk Import Kharcha</div>
            <div style={{ fontSize: 12, color: C.gray, marginBottom: 12 }}>CSV Format: <b>Date, Amount, Category, Note</b><br/>Ya JSON format (Gemini output) paste karo.</div>
            <textarea rows={6} value={bulkText} onChange={e => setBulkText(e.target.value)} placeholder="2026-11-01, 500, Salary, Ramesh ki salary&#10;2026-11-02, 200, Packing, Parcel boxes" style={{ width: "100%", padding: 10, borderRadius: 10, border: "1px solid " + C.line, background: C.bg, color: C.ink, fontFamily: "monospace", fontSize: 12, boxSizing: "border-box", marginBottom: 14 }} />
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => setBulkOpen(false)} style={{ flex: 1, padding: 12, borderRadius: 10, border: "1px solid " + C.line, background: "transparent", color: C.ink, fontWeight: 700, cursor: "pointer" }}>Cancel</button>
              <button onClick={handleBulkSave} disabled={bulkLoading} style={{ flex: 1, padding: 12, borderRadius: 10, border: "none", background: G, color: "#fff", fontWeight: 800, cursor: bulkLoading ? "not-allowed" : "pointer" }}>{bulkLoading ? "⏳ Saving..." : "Import All"}</button>
            </div>
          </div>
        </div>
      )}

      <div style={{ background: C.card, border: "1px solid " + C.line, borderRadius: 14, padding: isMobile ? 12 : 18, marginBottom: 16 }}>
        <div style={lbl}>Amount (Rs)</div>
        <input type="number" inputMode="decimal" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" style={{ ...field, fontSize: 22, fontWeight: 900, fontFamily: "monospace", marginBottom: 12 }} />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
          <div style={lbl}>Category</div>
          <button type="button" aria-pressed={manageCats} onClick={() => setManageCats(value => !value)} style={{ padding: "4px 9px", border: `1px solid ${manageCats ? G : C.line}`, borderRadius: 12, background: manageCats ? G : "transparent", color: manageCats ? "#fff" : C.gray, fontSize: 10, fontWeight: 800, cursor: "pointer", lineHeight: 1.2 }}>
            {manageCats ? "Done" : "Manage"}
          </button>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignContent: "flex-start", marginBottom: 12, maxHeight: 230, overflowY: "auto", padding: "2px 2px 8px" }}>
          {cats.map((c) => {
            const isDefault = EXP_CATS.includes(c);
            return (
              <div key={c} style={{ display: "inline-flex", alignItems: "center", gap: manageCats ? 4 : 0, flex: "0 0 auto" }}>
                {chip(cat === c, c, () => { haptic(); setCat(c); })}
                {manageCats && <>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setDetailCat(c); }}
                    title={"Details: " + c}
                    aria-label={`View ${c} expense summary`}
                    style={{
                      width: 24, height: 24, minWidth: 24, minHeight: 24, padding: 0,
                      borderRadius: "9999px", display: "inline-flex", alignItems: "center",
                      justifyContent: "center", flexShrink: 0, alignSelf: "center", lineHeight: 1,
                      border: "none", background: C.blue, color: "#fff",
                      fontSize: 10, fontWeight: 900, cursor: "pointer"
                    }}
                  >📋</button>
                  {!isDefault && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); removeCat(c); }}
                    title={"Delete: " + c}
                    aria-label={`Delete ${c} category`}
                    style={{
                      width: 24, height: 24, minWidth: 24, minHeight: 24, padding: 0,
                      borderRadius: "9999px", display: "inline-flex", alignItems: "center",
                      justifyContent: "center", flexShrink: 0, alignSelf: "center", lineHeight: 1,
                      border: "none", background: C.red, color: "#fff",
                      fontSize: 13, fontWeight: 900, cursor: "pointer"
                    }}
                  >×</button>
                  )}
                </>}
              </div>
            );
          })}
          <button type="button" onClick={() => setShowNewCat((v) => !v)} style={{ padding: "7px 13px", borderRadius: 20, border: "1px dashed " + C.gray, background: "transparent", color: C.gray, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap", flex: "0 0 auto" }}>+ Naya</button>
        </div>
        {showNewCat && (
          <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>
            <input value={newCat} onChange={(e) => setNewCat(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addCat()} placeholder="Naya category naam (jaise: Chai/Snacks)" style={{ ...field, padding: "8px 10px", fontSize: 13 }} />
            <button onClick={addCat} style={{ padding: "8px 14px", borderRadius: 8, border: "none", background: G, color: "#fff", fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Add</button>
          </div>
        )}
        <div style={lbl}>Kaise diya</div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>{[["cash", "Cash"], ["upi", "UPI"], ["bank", "Bank"], ["credit", "Udhaar"]].map(([id, l]) => chip(mode === id, l, () => { setMode(id); if (id !== "credit") setVendorId(""); }, id))}</div>
        {mode === "credit" && (
          <div style={{ marginBottom: 12 }}>
            <div style={lbl}>Vendor (kiska due hai?)</div>
            <select value={vendorId} onChange={(e) => setVendorId(e.target.value)} style={field}>
              <option value="">-- Vendor chuno (optional) --</option>
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            <div style={{ fontSize: 11, color: C.gray, marginTop: 6, fontWeight: 700 }}>
              ⚠️ Udhaar = cash nahi gaya, P&L mein kharcha count hoga, vendor ka due banega. Baad mein "Reports → Vendor Due" tab se payment karo.
            </div>
          </div>
        )}
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 10, marginBottom: 12 }}>
          <div><div style={lbl}>Note (optional)</div><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Jaise: paneer 5kg, Ramesh" style={field} /></div>
          <div><div style={lbl}>Date</div><input type="date" value={date} max={invDateKey()} onChange={(e) => e.target.value && setDate(e.target.value)} style={field} /></div>
        </div>
        <button onClick={save} disabled={saving} style={{ width: "100%", padding: 14, border: "none", borderRadius: 10, background: "linear-gradient(135deg, " + G + " 0%, " + (C.goldDark || G) + " 100%)", color: "#fff", fontWeight: 900, fontSize: 15, cursor: saving ? "not-allowed" : "pointer", fontFamily: "inherit", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>{saving ? <Spinner /> : "Kharcha Save Karo"}</button>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        {chip(false, "Aaj", () => { setFrom(invDateKey()); setTo(invDateKey()); })}
        {chip(false, "Is mahine", () => { const d = new Date(); d.setDate(1); setFrom(invDateKey(d)); setTo(invDateKey()); })}
        <input type="date" value={from} max={invDateKey()} onChange={(e) => e.target.value && setFrom(e.target.value)} style={{ ...field, width: "auto", padding: "7px 10px", fontSize: 13 }} />
        <span style={{ color: C.gray, fontSize: 12, fontWeight: 800 }}>se</span>
        <input type="date" value={to} max={invDateKey()} onChange={(e) => e.target.value && setTo(e.target.value)} style={{ ...field, width: "auto", padding: "7px 10px", fontSize: 13 }} />
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: C.card, border: "1px solid " + C.line, borderRadius: 12, padding: "12px 16px", marginBottom: 10 }}>
        <span style={{ fontSize: 12, fontWeight: 800, color: C.gray, textTransform: "uppercase" }}>Kul kharcha ({list.length})</span>
        <span style={{ fontSize: 20, fontWeight: 900, color: C.red, fontFamily: "monospace" }}>{inr(total)}</span>
      </div>
      {Object.keys(byCat).length > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
          {Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => (
            <span key={c} style={{ background: C.cardAlt, color: C.ink, padding: "5px 10px", borderRadius: 14, fontSize: 11, fontWeight: 800 }}>{c}: <span style={{ color: GT, fontFamily: "monospace" }}>{inr(v)}</span></span>
          ))}
        </div>
      )}

      {loading && <div style={{ textAlign: "center", padding: 24 }}><Spinner color={G} /></div>}
      {!loading && list.length === 0 && <div style={{ textAlign: "center", padding: 40, color: C.gray, fontSize: 13, fontWeight: 700 }}>Is period me koi kharcha nahi</div>}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {list.map((e) => (
          <div key={e.id} style={{ display: "flex", alignItems: "center", gap: 10, background: C.card, border: "1px solid " + C.line, borderRadius: 10, padding: "10px 12px" }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 800, fontSize: 13, color: C.ink }}>
                {e.category}
                {e.category === "Vendor Payment" && e.sourceId && <span style={{ marginLeft: 6, padding: "2px 6px", borderRadius: 8, background: C.blueLight, color: C.blue, fontSize: 9 }}>Vendor</span>}
                {e.vendorName && <span style={{ color: C.gray, fontWeight: 600 }}> - {formatVendorName(e.vendorName)}</span>}
                {e.note ? <span style={{ color: C.gray, fontWeight: 600 }}> - {e.note}</span> : ""}
              </div>
              <div style={{ fontSize: 11, color: C.gray, marginTop: 2 }}>{e.date} - {String(e.mode || "cash").toUpperCase()}{e.by ? " - " + e.by : ""}{e.utr ? " - UTR " + e.utr : ""}</div>
            </div>
            <div style={{ fontWeight: 900, color: C.red, fontFamily: "monospace", fontSize: 15, flexShrink: 0 }}>{inr(e.amount)}</div>
            {isOwner && !(e.category === "Vendor Payment" && e.sourceId) && <button onClick={() => remove(e)} style={{ border: "none", background: "transparent", color: C.gray, fontSize: 16, cursor: "pointer", padding: 4 }}>x</button>}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// STAFF ATTENDANCE
// ---------------------------------------------------------------------------
function groupStaffAttendance(rows) {
  const grouped = new Map();
  rows.forEach((record) => {
    const uid = record.uid || record.staffId;
    if (!uid || !record.date) return;
    const key = `${uid}_${record.date}`;
    const group = grouped.get(key) || {
      uid,
      date: record.date,
      name: record.name || "Staff",
      role: record.role || "staff",
      loginTimes: new Set(),
      logoutTimes: new Set(),
      isPresent: false,
    };
    if (record.name) group.name = record.name;
    if (record.role) group.role = record.role;

    const addTime = (set, value) => {
      const timestamp = Number(value);
      if (Number.isFinite(timestamp) && timestamp > 0) set.add(timestamp);
    };
    if (record.action === "login") addTime(group.loginTimes, record.at);
    addTime(group.loginTimes, record.firstLoginAt);
    addTime(group.loginTimes, record.lastSeen);
    if (record.action === "logout") addTime(group.logoutTimes, record.at);
    addTime(group.logoutTimes, record.lastLogoutAt);
    if (record.action === "present" || record.action === "login" || record.action === "logout"
      || record.firstLoginAt || record.lastSeen) group.isPresent = true;
    grouped.set(key, group);
  });

  return [...grouped.values()].map((group) => ({
    ...group,
    loginTimes: [...group.loginTimes].sort((a, b) => a - b),
    logoutTimes: [...group.logoutTimes].sort((a, b) => a - b),
  }));
}

function attendanceTimeLabel(timestamp) {
  return timestamp
    ? new Date(timestamp).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
    : "—";
}

function AttendanceView({ C, isMobile, isOwner }) {
  const [staffMembers, setStaffMembers] = useState([]);
  const [todayRows, setTodayRows] = useState([]);
  const [todayAttendanceRecords, setTodayAttendanceRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [staffDetailsOpen, setStaffDetailsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyDate, setHistoryDate] = useState(() => getTodayIST());
  const [historyStaffId, setHistoryStaffId] = useState("");
  const [historyRows, setHistoryRows] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const today = getTodayIST();

  useEffect(() => {
    if (!isOwner) { setLoading(false); return; }
    let staffLoaded = false;
    let loginEventsLoaded = false;
    let attendanceRecordsLoaded = false;
    const updateLoading = () => setLoading(!staffLoaded || !loginEventsLoaded || !attendanceRecordsLoaded);
    const unsubscribeStaff = onSnapshot(collection(db, "staff"), (snapshot) => {
      setStaffMembers(snapshot.docs
        .map((entry) => ({ id: entry.id, ...entry.data() }))
        .sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id))));
      staffLoaded = true;
      updateLoading();
    }, (error) => {
      console.error("Attendance staff list load failed:", error);
      setLoadError("Staff list load nahi hui.");
      staffLoaded = true;
      updateLoading();
    });
    const unsubscribeLoginEvents = onSnapshot(
      query(collection(db, "staffAttendance"), where("date", "==", today)),
      (snapshot) => {
        setTodayRows(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        loginEventsLoaded = true;
        updateLoading();
      },
      (error) => {
        console.error("Today's staff login events load failed:", error);
        setLoadError("Aaj ke login events load nahi hue.");
        loginEventsLoaded = true;
        updateLoading();
      },
    );
    const unsubscribeAttendance = onSnapshot(
      query(collection(db, "attendance"), where("date", "==", today)),
      (snapshot) => {
        setTodayAttendanceRecords(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        attendanceRecordsLoaded = true;
        updateLoading();
      },
      (error) => {
        console.error("Today's attendance status load failed:", error);
        setLoadError("Aaj ka attendance status load nahi hua.");
        attendanceRecordsLoaded = true;
        updateLoading();
      },
    );
    return () => {
      unsubscribeStaff();
      unsubscribeLoginEvents();
      unsubscribeAttendance();
    };
  }, [isOwner, today]);

  useEffect(() => {
    if (!isOwner || !historyOpen) return undefined;
    setHistoryLoading(true);
    setHistoryError("");
    const unsubscribe = onSnapshot(
      query(collection(db, "staffAttendance"), where("date", "==", historyDate)),
      (snapshot) => {
        setHistoryRows(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        setHistoryLoading(false);
      },
      (error) => {
        console.error("Staff login history load failed:", error);
        setHistoryError("Login history load nahi hui.");
        setHistoryLoading(false);
      },
    );
    return unsubscribe;
  }, [historyDate, historyOpen, isOwner]);

  const resolveMemberAttendanceId = useMemo(() => {
    const aliasMap = new Map();
    staffMembers.forEach((member) => {
      aliasMap.set(member.id, member.id);
      [member.uid, member.staffId, member.authUid].forEach((alias) => {
        const trimmed = String(alias || "").trim();
        if (trimmed && !aliasMap.has(trimmed)) aliasMap.set(trimmed, member.id);
      });
    });
    return (rawId) => aliasMap.get(String(rawId || "").trim()) || String(rawId || "").trim();
  }, [staffMembers]);
  const todayGroups = useMemo(
    () => new Map(groupStaffAttendance(todayRows).map((group) => [resolveMemberAttendanceId(group.uid), group])),
    [resolveMemberAttendanceId, todayRows],
  );
  const todayAttendanceByStaff = useMemo(() => {
    const recordsByStaff = new Map();
    todayAttendanceRecords.forEach((record) => {
      const rawStaffId = record.staffId || record.uid;
      const staffId = resolveMemberAttendanceId(rawStaffId);
      if (!staffId) return;
      const current = recordsByStaff.get(staffId);
      if (!current || record.id === `${staffId}_${today}`) recordsByStaff.set(staffId, record);
    });
    return recordsByStaff;
  }, [resolveMemberAttendanceId, today, todayAttendanceRecords]);
  const filteredHistory = useMemo(
    () => groupStaffAttendance(historyRows)
      .filter((group) => !historyStaffId || resolveMemberAttendanceId(group.uid) === historyStaffId)
      .sort((a, b) => a.name.localeCompare(b.name)),
    [historyRows, historyStaffId, resolveMemberAttendanceId],
  );

  if (!isOwner) return <div style={{ textAlign: "center", padding: 50, color: C.gray }}><div style={{ fontSize: 44 }}>🔒</div><div style={{ fontWeight: 800, marginTop: 8 }}>Staff payroll sirf owner dekh sakta hai</div></div>;
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        <h2 style={{ margin: 0, fontSize: isMobile ? 18 : 22, color: C.ink }}>Staff Attendance & Payroll</h2>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" onClick={() => setStaffDetailsOpen(!staffDetailsOpen)}
            aria-expanded={staffDetailsOpen}
            style={{ background: C.cardAlt, color: C.ink, border: `1px solid ${C.line}`, borderRadius: 9, padding: "9px 13px", fontWeight: 800, cursor: "pointer" }}>
            {staffDetailsOpen ? "✕ Hide Today's Staff" : "☰ Today's Staff"}
          </button>
          <button type="button" onClick={() => setHistoryOpen((open) => !open)}
            aria-expanded={historyOpen}
            style={{ background: C.cardAlt, color: C.ink, border: `1px solid ${C.line}`, borderRadius: 9, padding: "9px 13px", fontWeight: 800, cursor: "pointer" }}>
            {historyOpen ? "✕ Close Login History" : "☰ Login History"}
          </button>
        </div>
      </div>
      <div
        aria-hidden={!staffDetailsOpen}
        style={{
          display: "grid",
          gridTemplateRows: staffDetailsOpen ? "1fr" : "0fr",
          opacity: staffDetailsOpen ? 1 : 0,
          transition: "grid-template-rows 260ms ease, opacity 180ms ease",
          marginBottom: staffDetailsOpen ? 16 : 0,
        }}
      >
        <div style={{ minHeight: 0, overflow: "hidden" }}>
          {loadError && <div role="alert" style={{ color: C.red, marginBottom: 12 }}>{loadError}</div>}
          {loading && <div style={{ color: C.gray, textAlign: "center", padding: 30 }}>Attendance load ho rahi hai...</div>}
          {!loading && staffMembers.length === 0 && <div style={{ color: C.gray, textAlign: "center", padding: 30 }}>Koi staff member nahi mila</div>}
          {!loading && staffMembers.length > 0 && (
            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fit, minmax(260px, 1fr))", gap: 10, marginBottom: 16 }}>
              {staffMembers.map((member) => {
                const group = todayGroups.get(member.id);
                const attendance = todayAttendanceByStaff.get(member.id);
                const attendanceStatus = String(attendance?.status || "").toLowerCase();
                const hasAttendanceStatus = ["present", "late", "half day", "half-day", "half_day", "halfday", "absent", "paid leave", "leave"]
                  .includes(attendanceStatus);
                const present = hasAttendanceStatus
                  ? ["present", "late", "half day", "half-day", "half_day", "halfday"].includes(attendanceStatus)
                  : Boolean(group?.isPresent);
                return (
                  <article key={member.id} style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 10, padding: 14 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ color: C.ink, fontSize: 14, fontWeight: 800 }}>{member.name || member.id.slice(0, 6)}</div>
                        <div style={{ color: C.gray, fontSize: 12, marginTop: 3 }}>{member.role || "staff"}</div>
                      </div>
                      <span style={{ color: present ? C.green : C.red, background: present ? C.greenLight : C.redLight, borderRadius: 12, padding: "4px 9px", fontSize: 11, fontWeight: 900 }}>
                        {present ? "Present" : "Absent"}
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
      {historyOpen && (
        <section style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 12, padding: 14, marginBottom: 20 }}>
          <h3 style={{ margin: "0 0 12px", color: C.ink, fontSize: 16 }}>Login History</h3>
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 10, marginBottom: 12 }}>
            <label style={{ color: C.gray, fontSize: 11, fontWeight: 800 }}>
              Date
              <input type="date" value={historyDate} max={today} onChange={(event) => setHistoryDate(event.target.value)}
                style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 5, padding: 9, borderRadius: 8, border: `1px solid ${C.line}`, background: C.bg, color: C.ink }} />
            </label>
            <label style={{ color: C.gray, fontSize: 11, fontWeight: 800 }}>
              Staff
              <select value={historyStaffId} onChange={(event) => setHistoryStaffId(event.target.value)}
                style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 5, padding: 9, borderRadius: 8, border: `1px solid ${C.line}`, background: C.bg, color: C.ink }}>
                <option value="">All staff</option>
                {staffMembers.map((member) => <option key={member.id} value={member.id}>{member.name || member.id.slice(0, 6)}</option>)}
              </select>
            </label>
          </div>
          {historyError && <div role="alert" style={{ color: C.red, marginBottom: 10 }}>{historyError}</div>}
          {historyLoading && <div style={{ color: C.gray, textAlign: "center", padding: 20 }}>History load ho rahi hai...</div>}
          {!historyLoading && filteredHistory.length === 0 && <div style={{ color: C.gray, textAlign: "center", padding: 20 }}>Is date par koi login history nahi</div>}
          {!historyLoading && filteredHistory.map((group) => (
            <article key={`${group.uid}_${group.date}`} style={{ borderTop: `1px solid ${C.line}`, padding: "12px 0" }}>
              <div style={{ color: C.ink, fontSize: 13, fontWeight: 800 }}>{group.name} <span style={{ color: C.gray }}>({group.role})</span></div>
              {group.loginTimes.length > 0 && (
                <div style={{ color: C.gray, fontSize: 12, marginTop: 6 }}>
                  Login: {group.loginTimes.map(attendanceTimeLabel).join(" · ")}
                </div>
              )}
              {group.logoutTimes.length > 0 && (
                <div style={{ color: C.gray, fontSize: 12, marginTop: 4 }}>
                  Logout: {group.logoutTimes.map(attendanceTimeLabel).join(" · ")}
                </div>
              )}
              {!group.loginTimes.length && !group.logoutTimes.length && <div style={{ color: C.gray, fontSize: 12, marginTop: 6 }}>Present marked</div>}
            </article>
          ))}
        </section>
      )}
      <Suspense fallback={<LazyViewFallback />}><StaffPayroll C={C} isMobile={isMobile} /></Suspense>
    </div>
  );
}

// ---------------------------------------------------------------------------
// REPORTS: PROFIT / LOSS + DOWNLOAD + DAY CLOSE
// ---------------------------------------------------------------------------
function ReportsView({ C, isMobile, isOwner, waiterName, menu = [], dueOrders = [], lowStockItems = [], dayCloseOnly = false, onOpenOrder }) {
  const toast = useToast();
  const haptic = useHaptic();
  const G = goldOf(C);
  const GT = goldTextOf(C);
  const [preset, setPreset] = useState("month");
  const [from, setFrom] = useState(() => dayCloseOnly ? invDateKey() : (() => { const d = new Date(); d.setDate(1); return invDateKey(d); })());
  const [to, setTo] = useState(invDateKey());
  const [orders, setOrders] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [partyLedgerEntries, setPartyLedgerEntries] = useState([]);
  const [closes, setCloses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [rTab, setRTab] = useState("pnl");
  const [vendorDue, setVendorDue] = useState(0);
  const [drilldown, setDrilldown] = useState(null);
  const [openingCash, setOpeningCash] = useState("0");
  const [countedCash, setCountedCash] = useState("");
  const [cashOut, setCashOut] = useState("");
  const [cashOutNote, setCashOutNote] = useState("");
  const [healthReportBusy, setHealthReportBusy] = useState(false);
  const [healthReportStatus, setHealthReportStatus] = useState("");
  const [healthReportError, setHealthReportError] = useState("");
  const [closeHistoryMode, setCloseHistoryMode] = useState("day");
  const [closeHistoryMonth, setCloseHistoryMonth] = useState(() => invDateKey().slice(0, 7));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const a = from <= to ? from : to;
      const b = from <= to ? to : from;
      const [o, e, ledgerEntries] = await Promise.all([loadOrdersRange(a, b), loadExpensesRange(a, b), loadPartyLedgerRange(a, b)]);
      setOrders(o);
      setExpenses(e);
      setPartyLedgerEntries(ledgerEntries);
    } catch (err) { toast("Report load nahi hui: " + err.message, "error"); }
    finally { setLoading(false); }
  }, [from, to]);
  useEffect(() => { if (isOwner) load(); }, [load, isOwner]);

  useEffect(() => {
    if (!isOwner) return;
    const unsub = onSnapshot(query(collection(db, "dayClose"), orderBy("date", "desc")),
      (s) => setCloses(s.docs.map((d) => ({ id: d.id, ...d.data() }))), () => {});
    return () => unsub();
  }, [isOwner]);

  useEffect(() => {
    if (!dayCloseOnly) return;
    const savedClose = closes.find(close => close.date === from);
    const previousDate = new Date(`${from}T00:00:00`);
    previousDate.setDate(previousDate.getDate() - 1);
    const previousClose = closes.find(close => close.date === invDateKey(previousDate));
    setOpeningCash(String(savedClose?.openingCash ?? previousClose?.remainingCash ?? "0"));
    setCountedCash(savedClose && savedClose.countedCash != null ? String(savedClose.countedCash) : "");
    setCashOut(savedClose?.cashOut == null ? "" : String(savedClose.cashOut));
    setCashOutNote(savedClose?.cashOutNote || "");
  }, [dayCloseOnly, closes, from]);

  const stats = useMemo(() => {
    const base = calcStats(orders, expenses, menu);
    const creditSales = partyLedgerEntries.reduce((total, entry) => total + partyCreditSalesMovement(entry), 0);
    const partyPayments = partyLedgerEntries.reduce((totals, entry) => {
      const amount = partyLedgerTenderMovement(entry);
      if (!amount) return totals;
      if (entry.mode === "cash") totals.cash += amount;
      else if (entry.mode === "upi") totals.upi += amount;
      else if (entry.mode === "card") totals.card += amount;
      else totals.split += amount;
      return totals;
    }, { cash: 0, upi: 0, card: 0, split: 0 });
    const dayMap = new Map(base.daily.map(day => [day.date, { ...day }]));
    partyLedgerEntries.forEach(entry => {
      const movement = partyCreditSalesMovement(entry);
      if (!movement) return;
      const date = invDateKey(new Date(Number(entry.createdAt) || 0));
      if (!dayMap.has(date)) dayMap.set(date, { date, orders: 0, revenue: 0, expense: 0, profit: 0 });
      dayMap.get(date).revenue += movement;
    });
    const daily = [...dayMap.values()].map(day => ({ ...day, profit: day.revenue - day.expense })).sort((a, b) => a.date.localeCompare(b.date));
    const revenue = base.revenue + creditSales;
    const pay = {
      cash: base.pay.cash + partyPayments.cash,
      upi: base.pay.upi + partyPayments.upi,
      card: base.pay.card + partyPayments.card,
      split: base.pay.split + partyPayments.split,
    };
    const profit = revenue - base.expTotal;
    return {
      ...base,
      creditSales,
      partyPayments,
      revenue,
      pay,
      profit,
      margin: revenue > 0 ? profit / revenue * 100 : 0,
      daily,
    };
  }, [orders, expenses, menu, partyLedgerEntries]);
  const rangeLabel = from === to ? from : from + " se " + to;
  const todayKey = invDateKey();
  const isTodayOnly = from === todayKey && to === todayKey;

  const setRange = (p) => {
    haptic();
    setPreset(p);
    const now = new Date();
    const k = (d) => invDateKey(d);
    if (p === "today") { setFrom(k(now)); setTo(k(now)); }
    else if (p === "yesterday") { const d = new Date(now); d.setDate(d.getDate() - 1); setFrom(k(d)); setTo(k(d)); }
    else if (p === "7days") { const d = new Date(now); d.setDate(d.getDate() - 6); setFrom(k(d)); setTo(k(now)); }
    else if (p === "month") { setFrom(k(new Date(now.getFullYear(), now.getMonth(), 1))); setTo(k(now)); }
    else if (p === "lastmonth") { setFrom(k(new Date(now.getFullYear(), now.getMonth() - 1, 1))); setTo(k(new Date(now.getFullYear(), now.getMonth(), 0))); }
  };

  const downloadExcel = () => {
    const s = stats;
    const ordRows = [...orders].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).map((o) => [
      (o.id || "").slice(1, 9).toUpperCase(), new Date(o.createdAt || 0).toLocaleString("en-IN"), o.orderType || "", o.table || "", o.waiter || "",
      (o.items || []).map((it) => it.qty + "x " + it.name).join("; "), Number(o.subtotal) || 0, Number(o.billDiscount) || 0, Number(o.gstAmount) || 0,
      Number(o.finalTotal) || 0, o.payment || "", o.status === "cancelled" ? "Cancelled" : o.paymentStatus === "partial" && !o.paid ? "Partial" : o.paymentStatus === "due" && !o.paid ? "Due" : o.paid ? "Paid" : "Pending",
    ]);
    downloadXls("EatPark-PnL-" + from + "_" + to + ".xls", [
      { name: "Summary", rows: [
        [RESTAURANT.name + " - Profit & Loss"], ["Period", rangeLabel], [],
        ["Sales", s.revenue], ["Credit sales", s.creditSales], ["Kharcha", s.expTotal], ["Net Profit", s.profit], ["Margin %", Math.round(s.margin * 10) / 10], [],
        ["Orders (cancelled nahi)", s.valid.length], ["Paid orders", s.paid.length], ["Avg bill", s.avg], ["Discount diya", s.discount], ["Settle discount", s.settleDiscount], ["GST", s.gst],
        ["Due baaki", s.duePending], ["Cancelled orders", s.cancelled], [],
        ["Cash", s.pay.cash], ["UPI", s.pay.upi], ["Card", s.pay.card], ["Split (unallocated)", s.pay.split],
      ] },
      { name: "Daily", rows: [["Date", "Orders", "Revenue", "Kharcha", "Profit"], ...s.daily.map((d) => [d.date, d.orders, d.revenue, d.expense, d.profit])] },
      { name: "Kharcha Category", rows: [["Category", "Amount"], ...s.catRows.map(([c, v]) => [c, v])] },
      { name: "Sales Category", rows: [["Category", "Qty", "Amount"], ...s.categorySales.map((c) => [c.category, c.qty, c.amt])] },
      { name: "Items", rows: [["Item", "Qty", "Amount"], ...s.items.map((i) => [i.name, i.qty, i.amt])] },
      { name: "Waiters", rows: [["Waiter", "Orders", "Amount"], ...s.waiters.map((w) => [w.name, w.orders, w.amt])] },
      { name: "Kharcha", rows: [["Date", "Category", "Amount", "Mode", "Note", "By"], ...[...expenses].sort((a, b) => (a.date < b.date ? -1 : 1)).map((e) => [e.date || "", e.category || "", Number(e.amount) || 0, e.mode || "cash", e.note || "", e.by || ""])] },
      { name: "Orders", rows: [["Bill", "Date", "Type", "Table", "Waiter", "Items", "Subtotal", "Discount", "GST", "Total", "Payment", "Status"], ...ordRows] },
    ]);
    toast("Excel download ho rahi hai", "success");
  };

  const printPnl = () => {
    const s = stats;
    const row = (k, v, b) => "<tr><td>" + (b ? "<b>" + k + "</b>" : k) + "</td><td style='text-align:right'>" + (b ? "<b>" + v + "</b>" : v) + "</td></tr>";
    const body = "<h1>" + esc(RESTAURANT.name) + "</h1><div class='sub'>Profit &amp; Loss - " + esc(rangeLabel) + "</div>" +
      "<table>" + row("Sales", rs(s.revenue)) + row("Credit sales", rs(s.creditSales)) + row("Kharcha", rs(s.expTotal)) + row(s.profit >= 0 ? "NET PROFIT" : "NET LOSS", rs(Math.abs(s.profit)), true) + row("Margin", (Math.round(s.margin * 10) / 10) + "%") + "</table>" +
      "<h3>Payment</h3><table>" + row("Cash", rs(s.pay.cash)) + row("UPI", rs(s.pay.upi)) + row("Card", rs(s.pay.card)) + row("Split (unallocated)", rs(s.pay.split)) + row("Due baaki", rs(s.duePending)) + row("Discount diya", rs(s.discount)) + row("Settle discount", rs(s.settleDiscount)) + row("GST", rs(s.gst)) + "</table>" +
      "<h3>Kharcha (category)</h3><table>" + (s.catRows.map(([c, v]) => row(esc(c), rs(v))).join("") || row("-", "-")) + "</table>" +
      "<h3>Bikri (category)</h3><table>" + (s.categorySales.map((c) => row(esc(c.category), c.qty + " pcs / " + rs(c.amt))).join("") || row("-", "-")) + "</table>" +
      "<h3>Daily</h3><table><tr><th>Date</th><th>Orders</th><th>Revenue</th><th>Kharcha</th><th>Profit</th></tr>" + s.daily.map((d) => "<tr><td>" + d.date + "</td><td>" + d.orders + "</td><td>" + rs(d.revenue) + "</td><td>" + rs(d.expense) + "</td><td>" + (d.profit < 0 ? "-" : "") + rs(Math.abs(d.profit)) + "</td></tr>").join("") + "</table>" +
      "<h3>Top 10 items</h3><table><tr><th>Item</th><th>Qty</th><th>Amount</th></tr>" + s.items.slice(0, 10).map((i) => "<tr><td>" + esc(i.name) + "</td><td>" + i.qty + "</td><td>" + rs(i.amt) + "</td></tr>").join("") + "</table>" +
      "<div class='sub' style='margin-top:14px'>Generated " + new Date().toLocaleString("en-IN") + "</div>";
    const css = "@page{margin:14mm}*{color:#000}body{font-family:Arial,sans-serif;font-size:12px;margin:0}h1{margin:0;font-size:22px}h3{margin:14px 0 4px;font-size:13px}.sub{font-size:12px;margin:2px 0 10px}table{width:100%;border-collapse:collapse;margin-bottom:6px}td,th{padding:5px 6px;border-bottom:1px solid #bbb;text-align:left}th{background:#eee}";
    printHtml("P&L " + rangeLabel, body, { css });
  };

  const shareWhatsapp = () => {
    const s = stats;
    const msg = "*" + RESTAURANT.name + " - P&L*\n" + rangeLabel + "\n\nSales: " + rs(s.revenue) + "\nCredit sales: " + rs(s.creditSales) + "\nKharcha: " + rs(s.expTotal) + "\n*" + (s.profit >= 0 ? "Profit: " : "Loss: ") + rs(Math.abs(s.profit)) + "*\nMargin: " + (Math.round(s.margin * 10) / 10) + "%\n\nCash: " + rs(s.pay.cash) + "\nUPI: " + rs(s.pay.upi) + "\nCard: " + rs(s.pay.card) + "\nSplit (unallocated): " + rs(s.pay.split) + "\nSettle discount: " + rs(s.settleDiscount) + "\nDue baaki: " + rs(s.duePending);
    window.open("https://wa.me/?text=" + encodeURIComponent(msg), "_blank");
  };

  const closeDay = async () => {
    if (!isTodayOnly) { toast("Pehle 'Aaj' chuno, phir Day Close karo", "warning"); return; }
    const existing = closes.find((c) => c.date === todayKey);
    if (existing && !window.confirm("Aaj ka din pehle band ho chuka hai. Dobara save karein?")) return;
    const op = openingCash;
    const cc = countedCash;
    if (cc.trim() === "") { toast("Gine hue cash likhna zaroori hai", "warning"); return; }
    let s = stats, freshExp = expenses;
    try {
      const [fo, fe] = await Promise.all([loadOrdersRange(todayKey, todayKey), loadExpensesRange(todayKey, todayKey)]);
      s = calcStats(fo, fe, menu); freshExp = fe;
    } catch (e) { toast("Fresh data load nahi hua, Day Close roka gaya: " + e.message, "error"); return; }
    const cashExp = freshExp.filter((e) => (e.mode || "cash") === "cash")
      .reduce((t, e) => t + (Number(e.amount) || 0), 0);
    const upiExp = freshExp.filter((e) => e.mode === "upi")
      .reduce((t, e) => t + (Number(e.amount) || 0), 0);
    let cashVendorPay = 0;
    try {
      const [pSnap, requestSnap] = await Promise.all([
        getDocs(query(collection(db, "vendorPayments"), where("date", "==", todayKey), where("mode", "==", "cash"))),
        getDocs(collection(db, "vendorPaymentRequests")),
      ]);
      const confirmedPayments = getConfirmedVendorPayments(
        pSnap.docs.map((payment) => ({ id: payment.id, ...payment.data() })),
        requestSnap.docs.map((request) => ({ id: request.id, ...request.data() })),
      );
      cashVendorPay = confirmedPayments.reduce((total, payment) => total + (Number(payment.amount) || 0), 0);
    } catch (e) { toast("Vendor payments load nahi hue, Day Close roka gaya: " + e.message, "error"); return; }
    // Aaj drawer me jo cash AAYA (paidAt aaj) - order kisi bhi din ka ho (jaise kal ka due aaj settle hua)
    let paymentsToday = [];
    const t0 = new Date(todayKey + "T00:00:00").getTime();
    try {
      const paidSnap = await getDocs(query(collection(db, "orders"), where("paidAt", ">=", t0), where("paidAt", "<", t0 + 86400000)));
      paymentsToday = paidSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter(x => x.paid && (x.status !== "cancelled" || x.partyId));
    } catch (e) { toast("Aaj ka cash load nahi hua, Day Close roka gaya: " + e.message, "error"); return; }
    const duePaymentsToday = dueOrders.filter(order => {
      const receivedAt = toMillis(order.dueAt);
      return !order.paid && (order.status !== "cancelled" || order.partyId) &&
        (order.paymentStatus === "due" || order.paymentStatus === "partial") && (collectedAmount(order) > 0 || order.partyId) &&
        receivedAt >= t0 && receivedAt < t0 + 86400000;
    });
    const paymentOrderMap = new Map([...paymentsToday, ...duePaymentsToday].map(order => [order.id, order]));
    paymentsToday = [...paymentOrderMap.values()];
    const paidTodayTotals = { cash: 0, upi: 0, card: 0, split: 0 };
    const addTender = (mode, amount) => {
      const key = mode === "upi" ? "upi" : mode === "card" ? "card" : mode === "cash" ? "cash" : "split";
      paidTodayTotals[key] += Number(amount) || 0;
    };
    paymentsToday.filter(order => !order.partyId).forEach(order => {
      if (Number(order.settlementAmount) > 0 && order.settledFromDue) {
        const dueAt = toMillis(order.dueAt);
        const paidAt = toMillis(order.paidAt);
        const originalPaid = Math.max(0, Number(order.amountPaid ?? order.advanceReceived) || 0);
        const originalSplit = order.paymentSplit || {
          cash: String(order.duePaymentMode || order.payment || "cash").toLowerCase() === "cash" ? originalPaid : 0,
          online: String(order.duePaymentMode || order.payment || "").toLowerCase() === "upi" ? originalPaid : 0,
          card: String(order.duePaymentMode || order.payment || "").toLowerCase() === "card" ? originalPaid : 0,
        };
        if (dueAt >= t0 && dueAt < t0 + 86400000) {
          addTender("cash", originalSplit.cash);
          addTender("upi", originalSplit.online);
          addTender("card", originalSplit.card);
        }
        if (paidAt >= t0 && paidAt < t0 + 86400000) {
          const allTenders = order.duePaymentSplit;
          if (allTenders) {
            addTender("cash", Math.max(0, (Number(allTenders.cash) || 0) - (Number(originalSplit.cash) || 0)));
            addTender("upi", Math.max(0, (Number(allTenders.online) || 0) - (Number(originalSplit.online) || 0)));
            addTender("card", Math.max(0, (Number(allTenders.card) || 0) - (Number(originalSplit.card) || 0)));
          } else {
            addTender(order.settlementPaymentMode, order.settlementAmount);
          }
        }
      } else {
        const breakdown = orderCollectedBreakdown(order);
        Object.keys(paidTodayTotals).forEach(mode => { paidTodayTotals[mode] += breakdown[mode]; });
      }
    });
    paymentsToday.filter(order => order.partyId).forEach(order => {
      const events = Array.isArray(order.partyPaymentEvents)
        ? order.partyPaymentEvents.filter(event => Number(event.createdAt) >= t0 && Number(event.createdAt) < t0 + 86400000)
        : [];
      if (Array.isArray(order.partyPaymentEvents)) {
        events.forEach(event => {
          addTender(event.mode, event.amount);
        });
      } else {
        // Post-bill party due settlements are already counted via partyLedgerToday; only add initial at-bill advance if collected today.
        const orderAt = toMillis(order.dueAt ?? order.createdAt);
        if (orderAt >= t0 && orderAt < t0 + 86400000) {
          const breakdown = orderCollectedBreakdown(order);
          Object.keys(paidTodayTotals).forEach(mode => { paidTodayTotals[mode] += breakdown[mode]; });
        }
      }
    });
    let partyLedgerToday = [];
    try {
      const ledgerSnap = await getDocs(query(
        collection(db, "partyLedger"),
        where("createdAt", ">=", t0),
        where("createdAt", "<", t0 + 86400000),
      ));
      partyLedgerToday = ledgerSnap.docs.map(entry => entry.data());
    } catch (e) { toast("Party ledger load nahi hua, Day Close roka gaya: " + e.message, "error"); return; }
    const partyCreditSales = partyLedgerToday.reduce((total, entry) => total + partyCreditSalesMovement(entry), 0);
    partyLedgerToday.forEach(entry => {
      const amount = partyLedgerTenderMovement(entry);
      if (amount) addTender(entry.mode, amount);
    });
    const paidTodaySettleDiscount = paymentsToday.reduce((total, order) => total + (Number(order.settleDiscount) || 0), 0);
    const cashIn = paidTodayTotals.cash;
    const opening = Number(op) || 0;
    const counted = Number(cc) || 0;
    const todayOrderTenders = s.valid.reduce((totals, order) => {
      const breakdown = orderCollectedBreakdown(order);
      Object.keys(totals).forEach(mode => { totals[mode] += Number(breakdown[mode]) || 0; });
      return totals;
    }, { cash: 0, upi: 0, card: 0, split: 0 });
    const dueOrderSales = s.valid
      .filter(order => !order.partyId && (order.paymentStatus === "due" || order.paymentStatus === "partial") && !order.paid)
      .reduce((total, order) => total + outstandingDue(order), 0);
    const dueSales = dueOrderSales + partyCreditSales + todayOrderTenders.split;
    const dailySales = todayOrderTenders.cash + todayOrderTenders.upi + todayOrderTenders.card + dueSales;
    const dailyProfit = dailySales - s.expTotal;
    const expected = opening + cashIn - cashExp;
    const cashDiff = counted - expected;
    const remainingCash = (counted > 0 ? counted : expected) - (Number(cashOut) || 0);
    const rec = {
      date: todayKey,
      revenue: dailySales,
      creditSales: partyCreditSales,
      cash: cashIn,
      upi: paidTodayTotals.upi,
      card: paidTodayTotals.card,
      due: dueSales,
      split: paidTodayTotals.split,
      settleDiscount: paidTodaySettleDiscount,
      cashVendorPayments: cashVendorPay,
      duePending: s.duePending,
      expenses: s.expTotal,
      cashExpenses: cashExp,
      upiExpenses: upiExp,
      profit: dailyProfit,
      orders: s.valid.length,
      openingCash: opening,
      countedCash: counted,
      systemCash: expected,
      expectedCash: expected,
      fark: cashDiff,
      cashDiff,
      cashOut: Number(cashOut) || 0,
      cashOutNote: cashOutNote.trim(),
      remainingCash,
      by: waiterName || "Staff",
      at: Date.now(),
    };
    try {
      await setDoc(doc(db, "dayClose", todayKey), rec);
      logAudit("day_closed", { total: dailySales, reason: "Cash fark: " + cashDiff });
      haptic(40);
      toast(counted === expected ? "Din band - cash bilkul sahi!" : "Din band - cash fark: " + inr(cashDiff), counted === expected ? "success" : "warning", { duration: 4500 });
    } catch (e) { toast(e.message, "error"); }
  };

  const dayOrders = orders.filter(order => order.status !== "cancelled" && invDateKey(new Date(toMillis(order.createdAt))) === from);
  const dayExpenses = expenses.filter(expense => String(expense.date || "") === from);
  const dayCashOrders = dayOrders.filter(order => orderCollectedBreakdown(order).cash > 0);
  const dayUpiOrders = dayOrders.filter(order => orderCollectedBreakdown(order).upi > 0);
  const dayCashExpenses = dayExpenses.filter(expense => (expense.mode || "cash") === "cash");
  const dayUpiExpenses = dayExpenses.filter(expense => expense.mode === "upi");
  const dayTenderTotals = dayOrders.reduce((totals, order) => {
    const breakdown = orderCollectedBreakdown(order);
    Object.keys(totals).forEach(mode => { totals[mode] += Number(breakdown[mode]) || 0; });
    return totals;
  }, { cash: 0, upi: 0, card: 0, split: 0 });
  const dayPartyTenderTotals = partyLedgerEntries.reduce((totals, entry) => {
    const amount = partyLedgerTenderMovement(entry);
    if (amount) {
      if (entry.mode === "cash") totals.cash += amount;
      else if (entry.mode === "upi") totals.upi += amount;
      else if (entry.mode === "card") totals.card += amount;
      else totals.split += amount;
    }
    return totals;
  }, { cash: 0, upi: 0, card: 0, split: 0 });
  const dayCashSales = dayTenderTotals.cash + dayPartyTenderTotals.cash;
  const dayUpiSales = dayTenderTotals.upi + dayPartyTenderTotals.upi;
  const dayCardSales = dayTenderTotals.card + dayPartyTenderTotals.card;
  const dayOrderDueSales = dayOrders
    .filter(order => !order.partyId && (order.paymentStatus === "due" || order.paymentStatus === "partial") && !order.paid)
    .reduce((total, order) => total + outstandingDue(order), 0);
  const dayCreditSales = partyLedgerEntries.reduce((total, entry) => total + partyCreditSalesMovement(entry), 0);
  const dayDueSales = dayOrderDueSales + dayCreditSales + dayTenderTotals.split + dayPartyTenderTotals.split;
  const dayBikri = dayCashSales + dayUpiSales + dayCardSales + dayDueSales;
  const dayKharcha = dayExpenses.reduce((total, entry) => total + (Number(entry.amount) || 0), 0);
  const dayCashKharcha = dayCashExpenses.reduce((total, entry) => total + (Number(entry.amount) || 0), 0);
  const dayUpiKharcha = dayUpiExpenses.reduce((total, entry) => total + (Number(entry.amount) || 0), 0);
  const liveSystemCash = (Number(openingCash) || 0) + dayCashSales - dayCashKharcha;
  const liveCountedCash = countedCash.trim() === "" ? null : Number(countedCash);
  const liveFark = liveCountedCash == null || !Number.isFinite(liveCountedCash) ? null : liveCountedCash - liveSystemCash;
  const liveRemainingCash = (Number(liveCountedCash) > 0 ? Number(liveCountedCash) : liveSystemCash) - (Number(cashOut) || 0);
  const liveCloseRecord = {
    date: from,
    revenue: dayBikri,
    cash: dayCashSales,
    upi: dayUpiSales,
    card: dayCardSales,
    due: dayDueSales,
    expenses: dayKharcha,
    cashExpenses: dayCashKharcha,
    upiExpenses: dayUpiKharcha,
    profit: dayBikri - dayKharcha,
    openingCash: Number(openingCash) || 0,
    systemCash: liveSystemCash,
    expectedCash: liveSystemCash,
    countedCash: liveCountedCash,
    fark: liveFark,
    cashDiff: liveFark,
    cashOut: Number(cashOut) || 0,
    cashOutNote: cashOutNote.trim(),
    remainingCash: liveRemainingCash,
  };
  const monthCloseRows = closes.filter(close => String(close.date || "").startsWith(closeHistoryMonth));
  const monthCloseTotals = monthCloseRows.reduce((totals, close) => {
    totals.bikri += Number(close.revenue) || 0;
    totals.cash += Number(close.cash) || 0;
    totals.upi += Number(close.upi) || 0;
    totals.expenses += Number(close.expenses) || 0;
    totals.cashOut += Number(close.cashOut) || 0;
    totals.fark += Number(close.fark ?? close.cashDiff) || 0;
    return totals;
  }, { bikri: 0, cash: 0, upi: 0, expenses: 0, cashOut: 0, fark: 0 });
  const closeReportText = (close) => [
    "Eat & Park — Day Close Report",
    `Date: ${close.date}`,
    `Total Sales (Bikri): ${inr(close.revenue)}`,
    `Cash ${inr(close.cash)} | UPI ${inr(close.upi)} | Card ${inr(close.card)} | Due ${inr(close.due)}`,
    `Total Kharcha: ${inr(close.expenses)} — Cash ${inr(close.cashExpenses)} | UPI ${inr(close.upiExpenses)}`,
    `Net Profit: ${inr(close.profit)}`,
    `Opening Cash ${inr(close.openingCash)} | System Cash ${inr(close.systemCash ?? close.expectedCash)} | Counted Cash ${inr(close.countedCash)} | Fark ${inr(close.fark ?? close.cashDiff)}`,
    `Cash Out (Owner Handover): ${inr(close.cashOut)}${close.cashOutNote ? ` (${close.cashOutNote})` : ""}`,
    `Remaining Cash (Next Day Opening): ${inr(close.remainingCash)}`,
  ].join("\n");
  const shareCloseRecord = (close) => window.open(`https://wa.me/?text=${encodeURIComponent(closeReportText(close))}`, "_blank");
  const sendOwnerHealthReport = async () => {
    if (healthReportBusy) return;
    const popup = window.open("about:blank", "_blank");
    if (!popup) {
      setHealthReportError("WhatsApp could not be opened; allow pop-ups and try again.");
      return;
    }
    popup.opener = null;
    popup.document.body.textContent = "Preparing the Owner Health Report…";
    setHealthReportBusy(true);
    setHealthReportStatus("");
    setHealthReportError("");
    try {
      const [ordersSnapshot, expensesSnapshot, auditSnapshot] = await Promise.all([
        getDocs(collection(db, "orders")),
        getDocs(collection(db, "expenses")),
        getDocs(collection(db, "auditLogs")),
      ]);
      const report = buildOwnerHealthReport({
        date: from,
        orders: ordersSnapshot.docs.map(entry => ({ id: entry.id, ...entry.data() })),
        expenses: expensesSnapshot.docs.map(entry => ({ id: entry.id, ...entry.data() })),
        auditRows: auditSnapshot.docs.map(entry => ({ id: entry.id, ...entry.data() })),
        breakEvenTarget: readDailyBreakEvenTarget(),
        openingCash,
        countedCash,
        cashOut,
        lowStockCount: lowStockItems.length,
        generatedBy: auth.currentUser?.uid || "",
      });
      await setDoc(doc(db, "dailyHealthReports", from), report);
      popup.location.replace(`https://wa.me/?text=${encodeURIComponent(report.message)}`);
      setHealthReportStatus(`Health report saved for ${from}.`);
    } catch (error) {
      popup.close();
      console.error("Owner Health Report failed:", error);
      setHealthReportError(`Health report could not be saved or shared: ${getErrorMessage(error)}`);
    } finally {
      setHealthReportBusy(false);
    }
  };
  const printCloseRecords = (records, title, includeSummary = records.length > 1) => {
    const rows = records.map(close => `<tr><td>${esc(close.date)}</td><td>${esc(inr(close.revenue))}</td><td>${esc(inr(close.cash))}</td><td>${esc(inr(close.upi))}</td><td>${esc(inr(close.card))}</td><td>${esc(inr(close.due))}</td><td>${esc(inr(close.expenses))}</td><td>${esc(inr(close.cashOut))}</td><td>${esc(inr(close.remainingCash))}</td><td>${esc(inr(close.fark ?? close.cashDiff))}</td></tr>`).join("");
    const summary = includeSummary
      ? `<p>Monthly Bikri ${esc(inr(monthCloseTotals.bikri))} · Cash ${esc(inr(monthCloseTotals.cash))} · UPI ${esc(inr(monthCloseTotals.upi))} · Kharcha ${esc(inr(monthCloseTotals.expenses))} · Cash Out ${esc(inr(monthCloseTotals.cashOut))} · Net Fark ${esc(inr(monthCloseTotals.fark))}</p>`
      : "";
    const detail = records.length === 1
      ? `<h3>Drawer Reconciliation</h3><table>${[["Opening Cash", records[0].openingCash], ["System Cash", records[0].systemCash ?? records[0].expectedCash], ["Counted Cash", records[0].countedCash], ["Fark", records[0].fark ?? records[0].cashDiff], ["Cash Out", records[0].cashOut], ["Remaining Cash (Next Day Opening)", records[0].remainingCash], ["Net Profit", records[0].profit]].map(([label, amount]) => `<tr><td>${esc(label)}</td><td>${esc(inr(amount))}</td></tr>`).join("")}</table>${records[0].cashOutNote ? `<p>Cash Out Note: ${esc(records[0].cashOutNote)}</p>` : ""}`
      : "";
    printHtml("Day Close · " + title, `<h2>Eat &amp; Park — Day Close Report</h2><p class="c">${esc(title)}</p>${summary}<table><tr><th>Date</th><th>Bikri</th><th>Cash</th><th>UPI</th><th>Card</th><th>Due</th><th>Kharcha</th><th>Cash Out</th><th>Remaining</th><th>Fark</th></tr>${rows}</table>${detail}`, {
      css: "@page{margin:14mm}body{font-family:Arial,sans-serif;font-size:12px;color:#000}h2{text-align:center}table{width:100%;border-collapse:collapse;font-size:11px;margin:12px 0}td,th{padding:6px;border-bottom:1px solid #bbb;text-align:right}td:first-child,th:first-child{text-align:left}.c{text-align:center}",
    });
  };
  const exportCloseRecords = (records, filename) => {
    downloadXls(filename, [{ name: "Day Close", rows: [
      ["Date", "Bikri", "Cash Sales", "UPI Sales", "Card Sales", "Due", "Kharcha", "Cash Kharcha", "UPI Kharcha", "Net Profit", "Opening Cash", "System Cash", "Counted Cash", "Fark", "Cash Out", "Cash Out Note", "Remaining Cash"],
      ...records.map(close => [
        close.date, Number(close.revenue) || 0, Number(close.cash) || 0, Number(close.upi) || 0, Number(close.card) || 0,
        Number(close.due) || 0, Number(close.expenses) || 0, Number(close.cashExpenses) || 0, Number(close.upiExpenses) || 0,
        Number(close.profit) || 0, Number(close.openingCash) || 0, Number(close.systemCash ?? close.expectedCash) || 0,
        Number(close.countedCash) || 0, Number(close.fark ?? close.cashDiff) || 0, Number(close.cashOut) || 0,
        close.cashOutNote || "", Number(close.remainingCash) || 0,
      ]),
    ] }]);
  };
  const openOrderRecords = (title, rows) => setDrilldown({ title, kind: "orders", orders: rows });
  const openExpenseRecords = (title, rows) => setDrilldown({ title, kind: "expenses", expenses: rows });
  const reportOrders = stats.valid;
  const creditOrderIds = new Set(partyLedgerEntries.filter(entry => partyCreditSalesMovement(entry) > 0 && entry.orderId).map(entry => entry.orderId));
  const creditOrderRecords = reportOrders.filter(order => order.partyId || order.paymentStatus === "due" || order.paymentStatus === "partial" || creditOrderIds.has(order.id));
  const salesOrderRecords = [...new Map([...stats.collectedOrders, ...creditOrderRecords].map(order => [order.id, order])).values()];
  const orderRecordsForMode = mode => {
    const partyOrderIds = new Set(partyLedgerEntries.filter(entry => entry.mode === (mode === "upi" ? "upi" : mode) && partyLedgerTenderMovement(entry) > 0 && entry.orderId).map(entry => entry.orderId));
    return reportOrders.filter(order => (Number(paymentBreakdown(order)[mode]) || 0) > 0 || partyOrderIds.has(order.id));
  };
  const dueOrderRecords = reportOrders.filter(order => (order.paymentStatus === "due" || order.paymentStatus === "partial") && !order.paid && outstandingDue(order) > 0);
  const discountedOrderRecords = sOrders => sOrders.filter(order => Number(order.billDiscount) > 0);

  if (!isOwner) {
    return (
      <div style={{ textAlign: "center", padding: 50, color: C.gray }}>
        <div style={{ fontSize: 44 }}>🔒</div>
        <div style={{ fontSize: 14, fontWeight: 800, marginTop: 8 }}>Reports sirf owner dekh sakta hai</div>
      </div>
    );
  }

  const s = stats;
  const box = { background: C.card, border: "1px solid " + C.line, borderRadius: 14, padding: isMobile ? 14 : 20, marginBottom: 16 };
  const boxTitle = { fontSize: isMobile ? 13 : 15, fontWeight: 800, color: C.ink, marginBottom: 14 };
  const closeActionStyle = { padding: "8px 12px", borderRadius: 8, border: "1px solid " + C.line, background: C.cardAlt, color: C.ink, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" };
  const chip = (id, label) => (
    <button key={id} onClick={() => setRange(id)} style={{ padding: isMobile ? "6px 11px" : "7px 14px", borderRadius: 20, border: "1px solid " + (preset === id ? G : C.line), background: preset === id ? G : C.card, color: preset === id ? "#fff" : C.gray, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>{label}</button>
  );
  const dateInput = { padding: "8px 10px", border: "1px solid " + C.line, borderRadius: 8, fontSize: 13, background: C.card, color: C.ink, fontWeight: 700, outline: "none" };
  const actBtn = (label, onClick, filled) => (
    <button onClick={onClick} disabled={loading} style={{ flex: 1, minWidth: isMobile ? 110 : 130, padding: "11px 12px", borderRadius: 10, border: filled ? "none" : "1.5px solid " + G, background: filled ? G : "transparent", color: filled ? "#fff" : GT, fontWeight: 800, fontSize: 13, cursor: loading ? "not-allowed" : "pointer", fontFamily: "inherit" }}>{label}</button>
  );
  const maxDay = Math.max(1, ...s.daily.map((d) => Math.max(d.revenue, d.expense)));
  const maxItem = s.items.length ? s.items[0].amt : 1;

  return (
    <div>
      {!dayCloseOnly && <>
      <div style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: isMobile ? 18 : 22, fontWeight: 800, color: C.ink }}>Reports &amp; Profit / Loss</h2>
        <div style={{ fontSize: 12, color: C.gray, fontWeight: 700, marginTop: 2 }}>{rangeLabel} - {s.valid.length} orders</div>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
        <button onClick={() => setRTab("pnl")} style={{ padding: "8px 16px", borderRadius: 10, border: "1px solid " + (rTab === "pnl" ? G : C.line), background: rTab === "pnl" ? G : C.card, color: rTab === "pnl" ? "#fff" : C.gray, fontWeight: 800, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>📈 P&L</button>
        <button onClick={() => setRTab("vendors")} style={{ padding: "8px 16px", borderRadius: 10, border: "1px solid " + (rTab === "vendors" ? G : C.line), background: rTab === "vendors" ? G : C.card, color: rTab === "vendors" ? "#fff" : C.gray, fontWeight: 800, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>🏪 Vendor Due{vendorDue > 0 ? " (" + inr(vendorDue) + ")" : ""}</button>
      </div>

      {rTab === "vendors" && <VendorView C={C} isMobile={isMobile} isOwner={isOwner} waiterName={waiterName} onDuesChange={setVendorDue} />}

      {rTab === "pnl" && (<>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        {chip("today", "Aaj")}{chip("yesterday", "Kal")}{chip("7days", "7 Din")}{chip("month", "Is Mahina")}{chip("lastmonth", "Pichla Mahina")}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 14 }}>
        <span style={{ fontSize: 11, fontWeight: 800, color: C.gray }}>FROM</span>
        <input type="date" value={from} max={todayKey} onChange={(e) => { if (e.target.value) { setPreset("custom"); setFrom(e.target.value); } }} style={dateInput} />
        <span style={{ fontSize: 11, fontWeight: 800, color: C.gray }}>TO</span>
        <input type="date" value={to} max={todayKey} onChange={(e) => { if (e.target.value) { setPreset("custom"); setTo(e.target.value); } }} style={dateInput} />
      </div>

      {loading && <div style={{ textAlign: "center", padding: 30, color: C.gray, fontSize: 13 }}><Spinner color={G} /> Report ban rahi hai...</div>}
      {!loading && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(4, 1fr)", gap: isMobile ? 10 : 14, marginBottom: 16 }}>
            <StatCard C={C} isMobile={isMobile} label="Sales" value={inr(s.revenue)} color={C.green} sub={s.collectedOrders.length + " orders with payments"} onClick={() => openOrderRecords("Sales · " + rangeLabel, salesOrderRecords)} />
            <StatCard C={C} isMobile={isMobile} label="Credit sales" value={inr(s.creditSales)} color={C.amber} sub="Party due added" onClick={() => openOrderRecords("Credit Sales · " + rangeLabel, creditOrderRecords)} />
            <StatCard C={C} isMobile={isMobile} label="Kharcha" value={inr(s.expTotal)} color={C.red} sub={expenses.length + " entries"} onClick={() => openExpenseRecords("Kharcha · " + rangeLabel, expenses)} />
            <StatCard C={C} isMobile={isMobile} label={s.profit >= 0 ? "Net Profit" : "Net Loss"} value={(s.profit < 0 ? "-" : "") + inr(Math.abs(s.profit))} color={s.profit >= 0 ? C.green : C.red} sub={"Margin " + (Math.round(s.margin * 10) / 10) + "%"} onClick={() => setDrilldown({ title: "Net Profit records · " + rangeLabel, kind: "mixed", orders: salesOrderRecords, expenses })} />
            <StatCard C={C} isMobile={isMobile} label="Due baaki" value={inr(s.duePending)} color={C.amber} sub={"Avg bill " + inr(s.avg)} onClick={() => openOrderRecords("Due Baaki · " + rangeLabel, dueOrderRecords)} />
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
            {actBtn("⬇ Excel", downloadExcel, true)}
            {actBtn("🖨 PDF / Print", printPnl, false)}
            {actBtn("WhatsApp", shareWhatsapp, false)}
          </div>

          <div style={box}>
            <div style={boxTitle}>Payment Split</div>
            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(3, 1fr)", gap: 10 }}>
              {[["Cash", s.pay.cash, C.green, orderRecordsForMode("cash")], ["UPI", s.pay.upi, C.blue, orderRecordsForMode("upi")], ["Card", s.pay.card, C.amber, orderRecordsForMode("card")], ["Split (unallocated)", s.pay.split, C.gray, orderRecordsForMode("split")], ["Credit sales", s.creditSales, C.red, creditOrderRecords], ["Discount diya", s.discount, C.gray, discountedOrderRecords(s.paid)], ["Settle discount", s.settleDiscount, C.amber, s.paid.filter(order => Number(order.settleDiscount) > 0)]].map(([l, v, c, records]) => (
                <button key={l} type="button" onClick={() => openOrderRecords(`${l} · ${rangeLabel}`, records)} style={{ background: C.cardAlt, borderRadius: 10, padding: 12, textAlign: "left", border: 0, color: C.ink, cursor: "pointer", font: "inherit" }}>
                  <div style={{ fontSize: 10, color: C.gray, fontWeight: 800 }}>{l}</div>
                  <div style={{ fontSize: isMobile ? 15 : 18, fontWeight: 900, color: c, fontFamily: "monospace", marginTop: 4 }}>{inr(v)}</div>
                </button>
              ))}
            </div>
          </div>

          <div style={box}>
            <div style={boxTitle}>Kharcha Category-wise</div>
            {s.catRows.length === 0 && <div style={{ color: C.gray, fontSize: 13, textAlign: "center", padding: 10 }}>Kharcha tab me entry karo</div>}
            {s.catRows.map(([c, v]) => (
              <button key={c} type="button" onClick={() => openExpenseRecords(`${c} · ${rangeLabel}`, expenses.filter(expense => (expense.category || "Anya") === c))} style={{ display: "block", width: "100%", marginBottom: 10, padding: 0, border: 0, background: "transparent", textAlign: "left", cursor: "pointer", font: "inherit" }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontWeight: 700, color: C.ink, marginBottom: 3 }}>
                  <span>{c}</span><span style={{ fontFamily: "monospace", color: C.gray }}>{inr(v)} ({s.expTotal ? Math.round((v / s.expTotal) * 100) : 0}%)</span>
                </div>
                <div style={{ height: 6, background: C.line, borderRadius: 3, overflow: "hidden" }}><div style={{ width: (s.expTotal ? (v / s.expTotal) * 100 : 0) + "%", height: "100%", background: G }} /></div>
              </button>
            ))}
            {s.revenue > 0 && s.saman > 0 && <div style={{ fontSize: 12, color: C.gray, fontWeight: 700, marginTop: 8 }}>Saman / kaccha maal = bikri ka <b style={{ color: GT }}>{Math.round((s.saman / s.revenue) * 100)}%</b> (food cost)</div>}
          </div>

          <div style={box}>
            <div style={boxTitle}>Category-wise Sales</div>
            {s.categorySales.length === 0 && <div style={{ color: C.gray, fontSize: 13, textAlign: "center", padding: 10 }}>Koi paid sale nahi</div>}
            {s.categorySales.map((c) => {
              const maxCategory = s.categorySales[0]?.amt || 1;
              return (
                <div key={c.category} style={{ marginBottom: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12, fontWeight: 700, color: C.ink, marginBottom: 3 }}>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.category}</span>
                    <span style={{ fontFamily: "monospace", color: C.gray, flexShrink: 0 }}>{c.qty} pcs - {inr(c.amt)}</span>
                  </div>
                  <div style={{ height: 6, background: C.line, borderRadius: 3, overflow: "hidden" }}>
                    <div style={{ width: ((c.amt / maxCategory) * 100) + "%", height: "100%", background: C.green }} />
                  </div>
                </div>
              );
            })}
          </div>

          <div style={box}>
            <div style={boxTitle}>Daily Revenue vs Kharcha <span style={{ fontSize: 11, color: C.gray, fontWeight: 700 }}>(hara = bikri, laal = kharcha)</span></div>
            {s.daily.length === 0 && <div style={{ color: C.gray, fontSize: 13, textAlign: "center", padding: 10 }}>Koi data nahi</div>}
            {s.daily.map((d) => (
              <div key={d.date} style={{ marginBottom: 11 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontWeight: 700, color: C.ink, marginBottom: 3 }}>
                  <span>{d.date.slice(5)} <span style={{ color: C.gray }}>({d.orders})</span></span>
                  <span style={{ fontFamily: "monospace", color: d.profit >= 0 ? C.green : C.red }}>{d.profit >= 0 ? "+" : "-"}{inr(Math.abs(d.profit))}</span>
                </div>
                <div style={{ height: 6, background: C.line, borderRadius: 3, overflow: "hidden", marginBottom: 2 }}><div style={{ width: (d.revenue / maxDay) * 100 + "%", height: "100%", background: C.green }} /></div>
                <div style={{ height: 6, background: C.line, borderRadius: 3, overflow: "hidden" }}><div style={{ width: (d.expense / maxDay) * 100 + "%", height: "100%", background: C.red }} /></div>
              </div>
            ))}
          </div>

          <div style={box}>
            <div style={boxTitle}>Top Items (amount se)</div>
            {s.items.length === 0 && <div style={{ color: C.gray, fontSize: 13, textAlign: "center", padding: 10 }}>Koi paid sale nahi</div>}
            {s.items.slice(0, 10).map((it, i) => (
              <button key={it.name} type="button" onClick={() => openOrderRecords(`${it.name} · ${rangeLabel}`, s.paid.filter(order => (order.items || []).some(item => `${item.name}${item.portion ? " (" + item.portion + ")" : ""}` === it.name)))} style={{ display: "block", width: "100%", marginBottom: 10, padding: 0, border: 0, background: "transparent", textAlign: "left", cursor: "pointer", font: "inherit" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12, fontWeight: 700, color: C.ink, marginBottom: 3 }}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>#{i + 1} {it.name}</span>
                  <span style={{ fontFamily: "monospace", color: C.gray, flexShrink: 0 }}>{it.qty} - {inr(it.amt)}</span>
                </div>
                <div style={{ height: 6, background: C.line, borderRadius: 3, overflow: "hidden" }}><div style={{ width: (it.amt / maxItem) * 100 + "%", height: "100%", background: G }} /></div>
              </button>
            ))}
          </div>

          {s.waiters.length > 0 && (
            <div style={box}>
              <div style={boxTitle}>Waiter-wise Sale</div>
              {s.waiters.map((w) => (
                <button key={w.name} type="button" onClick={() => openOrderRecords(`${w.name} · ${rangeLabel}`, s.paid.filter(order => (order.waiter || "Staff") === w.name))} style={{ display: "flex", width: "100%", justifyContent: "space-between", padding: "8px 0", border: 0, borderBottom: "1px dashed " + C.line, background: "transparent", textAlign: "left", fontSize: 13, color: C.ink, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
                  <span>{w.name} <span style={{ color: C.gray, fontWeight: 600 }}>({w.orders} orders)</span></span>
                  <span style={{ fontFamily: "monospace", color: GT }}>{inr(w.amt)}</span>
                </button>
              ))}
            </div>
          )}

        </>
      )}
      </>)}
      </>}
      {dayCloseOnly && (
        <section>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: isMobile ? 18 : 22, fontWeight: 800, color: C.ink }}>🔒 Day Close</h2>
              <div style={{ marginTop: 4, color: C.gray, fontSize: 12, fontWeight: 700 }}>{from} · {dayOrders.length} orders</div>
            </div>
            <label style={{ color: C.gray, fontSize: 11, fontWeight: 800 }}>DATE
              <input aria-label="Day Close date" type="date" value={from} max={todayKey} onChange={event => {
                if (!event.target.value) return;
                setPreset("custom");
                setFrom(event.target.value);
                setTo(event.target.value);
              }} style={{ display: "block", marginTop: 5, padding: 9, border: `1px solid ${C.line}`, borderRadius: 8, background: C.card, color: C.ink, font: "inherit" }} />
            </label>
          </div>
          {loading ? <div style={{ textAlign: "center", padding: 24, color: C.gray }}><Spinner color={G} /> Day Close data load ho raha hai...</div> : (
            <>
              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(4, 1fr)", gap: 12, marginBottom: 16 }}>
                <div style={{ ...box, marginBottom: 0, color: C.ink }}>
                  <div style={{ color: C.gray, fontSize: 11, fontWeight: 800 }}>Today's Bikri (Sales)</div>
                  <strong style={{ display: "block", color: C.goldText || C.gold, fontSize: 22, marginTop: 6 }}>{inr(dayBikri)}</strong>
                  <span style={{ display: "block", marginTop: 5, color: C.gray, fontSize: 12 }}>
                    Cash + UPI{dayCardSales > 0 ? ` + Card ${inr(dayCardSales)}` : ""}{dayDueSales > 0 ? ` · Due ${inr(dayDueSales)}` : ""}
                  </span>
                </div>
                <button type="button" onClick={() => setDrilldown({ title: "Kharcha · " + from, kind: "expense-groups", expenses: dayExpenses })} style={{ ...box, marginBottom: 0, textAlign: "left", cursor: "pointer", color: C.ink }}>
                  <div style={{ color: C.gray, fontSize: 11, fontWeight: 800 }}>Aaj ka Kharcha</div>
                  <strong style={{ display: "block", color: C.red, fontSize: 22, marginTop: 6 }}>{inr(dayKharcha)}</strong>
                  <span style={{ display: "block", marginTop: 5, color: C.gray, fontSize: 12 }}>Cash {inr(dayCashKharcha)} · UPI {inr(dayUpiKharcha)}</span>
                </button>
                <button type="button" onClick={() => openOrderRecords("UPI Sales · " + from, dayUpiOrders)} style={{ ...box, marginBottom: 0, textAlign: "left", cursor: "pointer", color: C.ink }}>
                  <div style={{ color: C.gray, fontSize: 11, fontWeight: 800 }}>UPI Sales</div>
                  <strong style={{ display: "block", color: C.blue, fontSize: 22, marginTop: 6 }}>{inr(dayUpiSales)}</strong>
                  <span style={{ display: "block", marginTop: 5, color: C.gray, fontSize: 12 }}>{dayUpiOrders.length} orders{dayPartyTenderTotals.upi > 0 ? ` · +Party ${inr(dayPartyTenderTotals.upi)}` : ""} · tap to view</span>
                </button>
                <button type="button" onClick={() => openOrderRecords("Cash Sales · " + from, dayCashOrders)} style={{ ...box, marginBottom: 0, textAlign: "left", cursor: "pointer", color: C.ink }}>
                  <div style={{ color: C.gray, fontSize: 11, fontWeight: 800 }}>Cash Sales</div>
                  <strong style={{ display: "block", color: C.green, fontSize: 22, marginTop: 6 }}>{inr(dayCashSales)}</strong>
                  <span style={{ display: "block", marginTop: 5, color: C.gray, fontSize: 12 }}>{dayCashOrders.length} orders{dayPartyTenderTotals.cash > 0 ? ` · +Party ${inr(dayPartyTenderTotals.cash)}` : ""} · tap to view</span>
                </button>
              </div>
              <div style={{ ...box, border: "1.5px solid " + G }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
                  <div style={{ ...boxTitle, marginBottom: 0 }}>Din Band · Opening / Counted Cash</div>
                  <button type="button" onClick={closeDay} disabled={!isTodayOnly || loading} style={{ padding: "10px 16px", border: "none", borderRadius: 10, background: isTodayOnly ? G : C.line, color: isTodayOnly ? "#fff" : C.gray, fontWeight: 800, fontSize: 13, cursor: isTodayOnly ? "pointer" : "not-allowed", fontFamily: "inherit" }}>Aaj ka din band karo</button>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 10, marginBottom: 12 }}>
                  <label style={{ color: C.gray, fontSize: 11, fontWeight: 800 }}>OPENING CASH (₹)
                    <input type="number" min="0" value={openingCash} onChange={event => setOpeningCash(event.target.value)} style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 5, padding: 10, border: `1px solid ${C.line}`, borderRadius: 8, background: C.cardAlt, color: C.ink }} />
                  </label>
                  <label style={{ color: C.gray, fontSize: 11, fontWeight: 800 }}>COUNTED CASH (₹)
                    <input type="number" min="0" value={countedCash} onChange={event => setCountedCash(event.target.value)} style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 5, padding: 10, border: `1px solid ${C.line}`, borderRadius: 8, background: C.cardAlt, color: C.ink }} />
                  </label>
                  <label style={{ color: C.gray, fontSize: 11, fontWeight: 800 }}>CASH OUT (₹)
                    <input type="number" min="0" value={cashOut} onChange={event => setCashOut(event.target.value)} style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 5, padding: 10, border: `1px solid ${C.line}`, borderRadius: 8, background: C.cardAlt, color: C.ink }} />
                  </label>
                  <label style={{ color: C.gray, fontSize: 11, fontWeight: 800 }}>Cash Out Note (optional)
                    <input value={cashOutNote} onChange={event => setCashOutNote(event.target.value)} placeholder="Owner cash out" style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 5, padding: 10, border: `1px solid ${C.line}`, borderRadius: 8, background: C.cardAlt, color: C.ink }} />
                  </label>
                </div>
                <div style={{ padding: 11, borderRadius: 9, background: C.cardAlt, color: C.ink, fontSize: 13, fontWeight: 800 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                    <span>System Cash {inr(liveSystemCash)}</span>
                    <span style={{ color: liveFark == null || liveFark >= 0 ? C.green : C.amber }}>Fark {liveFark == null ? "pending" : `${liveFark > 0 ? "+" : liveFark < 0 ? "−" : ""}${inr(Math.abs(liveFark))}`}</span>
                  </div>
                  <div style={{ marginTop: 5, color: C.gray, fontSize: 11, fontWeight: 600 }}>
                    Opening {inr(Number(openingCash) || 0)} + Cash Sales {inr(dayCashSales)} - Cash Kharcha {inr(dayCashKharcha)} = {inr(liveSystemCash)}
                  </div>
                  <div style={{ marginTop: 7, color: C.ink }}>Remaining Cash (Next Day Opening): {inr(liveRemainingCash)}</div>
                  <div style={{ marginTop: 3, color: C.gray, fontSize: 11, fontWeight: 600 }}>Counted Cash (if greater than ₹0, otherwise System Cash) - Cash Out</div>
                </div>
                <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginTop: 10 }}>
                  <button type="button" onClick={() => shareCloseRecord(liveCloseRecord)} style={{ ...closeActionStyle, background: C.green, color: "#fff" }}>WhatsApp</button>
                  <button type="button" disabled={healthReportBusy || loading} onClick={sendOwnerHealthReport} style={{ ...closeActionStyle, borderColor: C.gold, color: C.goldText || C.gold, opacity: healthReportBusy ? 0.65 : 1 }}>
                    {healthReportBusy ? "Preparing Health Report…" : "Send Owner Health Report (WhatsApp)"}
                  </button>
                  <button type="button" onClick={() => printCloseRecords([liveCloseRecord], from)} style={closeActionStyle}>PDF / Print</button>
                  <button type="button" onClick={() => exportCloseRecords([liveCloseRecord], `EatPark-DayClose-${from}.xls`)} style={closeActionStyle}>Excel</button>
                </div>
                {healthReportStatus && <div role="status" style={{ color: C.green, fontSize: 11, marginTop: 7 }}>{healthReportStatus}</div>}
                {healthReportError && <div role="alert" style={{ color: C.red, fontSize: 11, marginTop: 7 }}>{healthReportError}</div>}
                {!isTodayOnly && <div style={{ color: C.amber, fontSize: 12, marginTop: 9 }}>Day Close action sirf aaj ke liye available hai.</div>}
              </div>
              <div style={box}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div style={{ ...boxTitle, marginBottom: 0 }}>Recent Day Close records</div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button type="button" aria-pressed={closeHistoryMode === "day"} onClick={() => setCloseHistoryMode("day")} style={{ ...closeActionStyle, background: closeHistoryMode === "day" ? G : C.cardAlt, color: closeHistoryMode === "day" ? "#fff" : C.ink }}>Day-wise</button>
                    <button type="button" aria-pressed={closeHistoryMode === "month"} onClick={() => setCloseHistoryMode("month")} style={{ ...closeActionStyle, background: closeHistoryMode === "month" ? G : C.cardAlt, color: closeHistoryMode === "month" ? "#fff" : C.ink }}>Month-wise</button>
                  </div>
                </div>
                {closeHistoryMode === "day" ? (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ color: C.gray, fontSize: 11, marginBottom: 7 }}>Selected date: {from}</div>
                    {closes.filter(close => close.date === from).map(close => {
                      const differsFromLive = Math.round(Number(close.revenue) || 0) !== Math.round(dayBikri)
                        || Math.round(Number(close.systemCash ?? close.expectedCash) || 0) !== Math.round(liveSystemCash);
                      return (
                      <div key={close.id} style={{ borderTop: `1px dashed ${C.line}`, padding: "10px 0" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", fontSize: 12, fontWeight: 700, color: C.ink }}>
                          <span>{close.date} · Bikri {inr(close.revenue)} · Kharcha {inr(close.expenses)}</span>
                          <span>System Cash {inr(close.systemCash ?? close.expectedCash)} · Fark {inr(close.fark ?? close.cashDiff)}</span>
                        </div>
                        <div style={{ color: C.gray, fontSize: 11, marginTop: 4 }}>Cash Out {inr(close.cashOut)}{close.cashOutNote ? ` · ${close.cashOutNote}` : ""} · Remaining {inr(close.remainingCash)}</div>
                        {differsFromLive && (
                          <div style={{ color: C.amber, fontSize: 11, marginTop: 4, fontWeight: 700 }}>
                            Saved snapshot · Abhi live Bikri {inr(dayBikri)} aur System Cash {inr(liveSystemCash)} hai — update karne ke liye "Aaj ka din band karo" dabayein
                          </div>
                        )}
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                          <button type="button" onClick={() => shareCloseRecord(close)} style={{ ...closeActionStyle, background: C.green, color: "#fff" }}>WhatsApp</button>
                          <button type="button" onClick={() => printCloseRecords([close], close.date)} style={closeActionStyle}>PDF / Print</button>
                          <button type="button" onClick={() => exportCloseRecords([close], `EatPark-DayClose-${close.date}.xls`)} style={closeActionStyle}>Excel</button>
                        </div>
                      </div>
                      );
                    })}
                    {!closes.some(close => close.date === from) && <div style={{ color: C.gray, fontSize: 12, padding: 8 }}>Is date ka Day Close record abhi save nahi hua.</div>}
                  </div>
                ) : (
                  <div style={{ marginTop: 10 }}>
                    <label style={{ display: "grid", gap: 4, width: 200, color: C.gray, fontSize: 11, fontWeight: 800 }}>
                      Month
                      <input aria-label="Day Close history month" type="month" value={closeHistoryMonth} onChange={event => setCloseHistoryMonth(event.target.value)} style={dateInput} />
                    </label>
                    <div style={{ ...box, margin: "10px 0", border: "1.5px solid " + G }}>
                      <strong style={{ color: GT }}>Monthly Totals Summary · {new Date(`${closeHistoryMonth}-01T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}</strong>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 8, marginTop: 9, color: C.ink, fontSize: 12 }}>
                        <span>Total Monthly Bikri: <strong>{inr(monthCloseTotals.bikri)}</strong></span>
                        <span>Cash Sales: <strong>{inr(monthCloseTotals.cash)}</strong></span>
                        <span>UPI Sales: <strong>{inr(monthCloseTotals.upi)}</strong></span>
                        <span>Total Kharcha: <strong>{inr(monthCloseTotals.expenses)}</strong></span>
                        <span>Total Cash Out: <strong>{inr(monthCloseTotals.cashOut)}</strong></span>
                        <span>Net Fark: <strong>{inr(monthCloseTotals.fark)}</strong></span>
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                      <button type="button" onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(`Eat & Park — Day Close · ${closeHistoryMonth}\nMonthly Bikri ${inr(monthCloseTotals.bikri)}\nCash Sales ${inr(monthCloseTotals.cash)} | UPI Sales ${inr(monthCloseTotals.upi)}\nTotal Kharcha ${inr(monthCloseTotals.expenses)}\nTotal Cash Out ${inr(monthCloseTotals.cashOut)} | Net Fark ${inr(monthCloseTotals.fark)}`)}`, "_blank")} style={{ ...closeActionStyle, background: C.green, color: "#fff" }}>WhatsApp</button>
                      <button type="button" onClick={() => printCloseRecords(monthCloseRows, `Month-wise · ${closeHistoryMonth}`, true)} style={closeActionStyle}>PDF / Print</button>
                      <button type="button" onClick={() => exportCloseRecords(monthCloseRows, `EatPark-DayClose-${closeHistoryMonth}.xls`)} style={closeActionStyle}>Excel</button>
                    </div>
                    {monthCloseRows.length === 0 && <div style={{ color: C.gray, fontSize: 12, textAlign: "center", padding: 8 }}>Is month ka koi Day Close record nahi hai.</div>}
                    {monthCloseRows.map(close => (
                      <div key={close.id} role="button" tabIndex={0} onClick={() => {
                        setPreset("custom");
                        setFrom(close.date);
                        setTo(close.date);
                        setCloseHistoryMode("day");
                      }} onKeyDown={event => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setPreset("custom");
                          setFrom(close.date);
                          setTo(close.date);
                          setCloseHistoryMode("day");
                        }
                      }} style={{ borderTop: `1px dashed ${C.line}`, padding: "10px 0", cursor: "pointer" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", fontSize: 12, fontWeight: 700, color: C.ink }}>
                          <span>{close.date} · Bikri {inr(close.revenue)} · Kharcha {inr(close.expenses)} · Fark {inr(close.fark ?? close.cashDiff)}</span>
                          <span>Cash Out {inr(close.cashOut)} · Remaining {inr(close.remainingCash)}</span>
                        </div>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
                          <button type="button" onClick={() => shareCloseRecord(close)} style={{ ...closeActionStyle, background: C.green, color: "#fff" }}>WhatsApp</button>
                          <button type="button" onClick={() => printCloseRecords([close], close.date)} style={closeActionStyle}>PDF / Print</button>
                          <button type="button" onClick={() => exportCloseRecords([close], `EatPark-DayClose-${close.date}.xls`)} style={closeActionStyle}>Excel</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      )}
      {dayCloseOnly && <Suspense fallback={<LazyViewFallback />}><OwnerFinanceTools menu={menu} orders={orders} /></Suspense>}
      {drilldown && <ReportDrilldownModal C={C} isMobile={isMobile} drilldown={drilldown} dueOrders={dueOrders} onClose={() => setDrilldown(null)} onOpenOrder={order => { setDrilldown(null); onOpenOrder?.(order); }} />}
    </div>
  );
}

function ReportDrilldownModal({ C, isMobile, drilldown, dueOrders = [], onClose, onOpenOrder }) {
  const orders = drilldown.orders || [];
  const expenses = drilldown.expenses || [];
  const isDueDrilldown = String(drilldown.title || "").startsWith("Due Baaki");
  const orderRows = (rows, key) => {
    const seenDuePhones = new Set();
    return rows.length ? rows.map(order => {
    const time = toMillis(order.createdAt);
    const orderPhone = normalizeCustomerPhone(order.duePhone || order.customer?.phone || order.phone);
    const showDueActions = isDueDrilldown && orderPhone && !seenDuePhones.has(orderPhone);
    if (showDueActions) seenDuePhones.add(orderPhone);
    const place = order.orderType === "parcel"
      ? "Parcel"
      : order.cabinPricingLabel || `Table ${order.table || "—"}`;
    const items = (order.items || []).map(item => `${item.qty}× ${item.name}`).join(", ");
    const payment = order.payment || (order.paymentStatus === "due" || order.paymentStatus === "partial" ? "due" : order.paid ? "paid" : "pending");
    const amount = isDueDrilldown ? outstandingDue(order) : Number(order.finalTotal) || 0;
    return (
      <div key={`${key}-${order.id}`}>
        <button type="button" onClick={() => onOpenOrder(order)} style={{ width: "100%", display: "grid", gap: 5, padding: 12, marginBottom: 8, border: `1px solid ${C.line}`, borderRadius: 10, background: C.cardAlt, color: C.ink, textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontWeight: 900 }}>
            <span>#{String(order.id || "").slice(1, 9).toUpperCase()} · {place}</span>
            <span>{inr(amount)}</span>
          </div>
          <div style={{ color: C.gray, fontSize: 11 }}>{time ? new Date(time).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "Time —"} · {String(payment).toUpperCase()}</div>
          <div style={{ color: C.ink, fontSize: 12 }}>{items || "No item details"}</div>
        </button>
        {showDueActions && <CustomerDueActions
          C={C}
          isMobile={isMobile}
          phone={orderPhone}
          name={order.dueName || order.customer?.name}
          dueOrders={dueOrders}
        />}
      </div>
    );
    }) : <div style={{ color: C.gray, textAlign: "center", padding: 18 }}>No matching orders</div>;
  };
  const expenseRows = (rows, key) => rows.length ? rows.map((expense, index) => {
    const timestamp = toMillis(expense.createdAt || expense.at || expense.timestamp);
    return (
      <div key={`${key}-${expense.id || index}`} style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "4px 10px", padding: 12, marginBottom: 8, border: `1px solid ${C.line}`, borderRadius: 10, background: C.cardAlt, color: C.ink }}>
        <strong>{expense.title || expense.note || expense.category || "Kharcha"}</strong>
        <strong>{inr(expense.amount || 0)}</strong>
        <span style={{ color: C.gray, fontSize: 11 }}>{expense.category || "Anya"} · {(expense.mode || "cash").toUpperCase()}</span>
        <span style={{ color: C.gray, fontSize: 11, textAlign: "right" }}>{timestamp ? new Date(timestamp).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : expense.date || "Time —"}</span>
      </div>
    );
  }) : <div style={{ color: C.gray, textAlign: "center", padding: 18 }}>No matching expenses</div>;
  const sectionTitle = { margin: "10px 0 8px", color: C.gray, fontSize: 11, fontWeight: 900, textTransform: "uppercase" };

  return (
    <ModalShell C={C} open onClose={onClose} isMobile={isMobile} title={drilldown.title} icon="📋" maxWidth={620}>
      <div style={{ maxHeight: isMobile ? "62dvh" : "60vh", overflowY: "auto" }}>
        {(drilldown.kind === "orders" || drilldown.kind === "mixed") && <>
          {drilldown.kind === "mixed" && <div style={sectionTitle}>Sales / Collections</div>}
          {orderRows(orders, "order")}
        </>}
        {(drilldown.kind === "expenses" || drilldown.kind === "mixed") && <>
          {drilldown.kind === "mixed" && <div style={sectionTitle}>Expenses</div>}
          {expenseRows(expenses, "expense")}
        </>}
        {drilldown.kind === "expense-groups" && <>
          <div style={sectionTitle}>Cash Kharcha · {inr(expenses.filter(expense => (expense.mode || "cash") === "cash").reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0))}</div>
          {expenseRows(expenses.filter(expense => (expense.mode || "cash") === "cash"), "cash")}
          <div style={sectionTitle}>UPI Kharcha · {inr(expenses.filter(expense => expense.mode === "upi").reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0))}</div>
          {expenseRows(expenses.filter(expense => expense.mode === "upi"), "upi")}
          {expenses.some(expense => !["cash", "upi"].includes(expense.mode || "cash")) && <>
            <div style={sectionTitle}>Other / Credit Kharcha</div>
            {expenseRows(expenses.filter(expense => !["cash", "upi"].includes(expense.mode || "cash")), "other")}
          </>}
        </>}
      </div>
    </ModalShell>
  );
}

// ===========================================================================
// VENDOR DUE TRACKING (patch 5)
// collections: vendors/{id}, vendorPayments/{id}
// Expense mode="credit" => due create, cash out NAHI, P&L expense HAAN
// Confirmed vendorPayments => due kam; awaiting confirmations do not reduce due
// ===========================================================================

const modeLabel = (m) => ({ cash: "Cash", upi: "UPI", bank: "Bank", credit: "Udhaar" }[m] || m);

async function loadVendorDues() {
  const [vSnap, eSnap, rSnap, pSnap, prSnap] = await Promise.all([
    getDocs(collection(db, "vendors")),
    getDocs(query(collection(db, "expenses"), where("mode", "==", "credit"))),
    getDocs(collection(db, "vendorRequirements")),
    getDocs(collection(db, "vendorPayments")),
    getDocs(collection(db, "vendorPaymentRequests")),
  ]);
  const map = {};
  vSnap.docs.forEach((d) => {
    const v = { id: d.id, ...d.data() };
    map[v.id] = {
      ...v, creditPurchases: 0, receivedStock: 0, paid: 0, legacyExpenses: [], requirements: [],
      paymentEntries: [], paymentRequests: [],
    };
  });
  eSnap.docs.forEach((d) => {
    const e = d.data();
    if (e.vendorId && map[e.vendorId]) {
      map[e.vendorId].creditPurchases += Number(e.amount) || 0;
      map[e.vendorId].legacyExpenses.push(e);
    }
  });
  rSnap.docs.forEach((d) => {
    const requirement = d.data();
    if (requirement.vendorId && map[requirement.vendorId]) {
      map[requirement.vendorId].receivedStock += calculateVendorReceivedStockTotal([requirement]);
      map[requirement.vendorId].requirements.push(requirement);
    }
  });
  pSnap.docs.forEach((d) => {
    const p = d.data();
    if (p.vendorId && map[p.vendorId]) {
      map[p.vendorId].paymentEntries.push(p);
    }
  });
  prSnap.docs.forEach((d) => {
    const request = { id: d.id, ...d.data() };
    if (request.vendorId && map[request.vendorId]) {
      map[request.vendorId].paymentRequests.push(request);
    }
  });
  return Object.values(map)
    .map((v) => ({
      ...v,
      paid: getConfirmedVendorPaymentTotal(v.paymentEntries, v.paymentRequests),
      expectedDue: calculateVendorExpectedDue(v.requirements),
      due: calculateVendorDue({
        openingDue: v.openingDue,
        expenses: v.legacyExpenses,
        requirements: v.requirements,
        payments: v.paymentEntries,
        paymentRequests: v.paymentRequests,
      }),
    }))
    .sort((a, b) => b.due - a.due);
}

async function loadCustomCats() {
  try {
    const s = await getDoc(doc(db, "settings", "expenseCats"));
    if (s.exists() && Array.isArray(s.data().list) && s.data().list.length) return s.data().list;
  } catch (e) {}
  return EXP_CATS;
}
async function saveCustomCats(list) {
  await setDoc(doc(db, "settings", "expenseCats"), { list, updatedAt: Date.now() });
}

// ---------------------------------------------------------------------------
// VENDOR LEDGER / PAYMENT VIEW
// ---------------------------------------------------------------------------
function VendorView({ C, isMobile, isOwner, waiterName, onDuesChange }) {
  const toast = useToast(); const haptic = useHaptic();
  const G = goldOf(C); const GT = goldTextOf(C);
  const [vendors, setVendors] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newOpen, setNewOpen] = useState("");
  const [payVendor, setPayVendor] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [payMode, setPayMode] = useState("cash");
  const [payNote, setPayNote] = useState("");
  const [payDate, setPayDate] = useState(invDateKey());
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const dues = await loadVendorDues();
      const activeVendors = dues.filter((x) => x.active !== false);
      const ps = await getDocs(query(collection(db, "vendorPayments"), orderBy("createdAt", "desc"), limit(50)));
      setVendors(activeVendors);
      setPayments(ps.docs.map((d) => ({ id: d.id, ...d.data() })));
      onDuesChange?.(activeVendors.reduce((s, v) => s + Math.max(0, v.due), 0));
    } catch (e) {
      setLoadError("Vendor data load nahi hua: " + getErrorMessage(e));
    }
    finally { setLoading(false); }
  }, [onDuesChange]);
  useEffect(() => { refresh(); }, [refresh]);

  const addVendor = async () => {
    const n = newName.trim();
    const rawPhone = newPhone.trim();
    const phone = rawPhone ? normalizeIndianPhone(rawPhone) : "";
    if (!n) { toast("Vendor ka naam likho", "warning"); return; }
    if (rawPhone && !phone) { toast("Vendor ka sahi 10-digit phone number likho", "warning"); return; }
    if (vendors.some((v) => String(v.name || "").trim().toLowerCase() === n.toLowerCase())) {
      toast("Is naam ka vendor pehle se hai", "warning");
      return;
    }
    const openingDue = newOpen.trim() ? Number(newOpen) : 0;
    if (!Number.isFinite(openingDue) || openingDue < 0) {
      toast("Purana due 0 ya usse zyada hona chahiye", "warning");
      return;
    }
    if (saving) return;
    setSaving(true);
    try {
      await addDoc(collection(db, "vendors"), {
        name: n, phone,
        category: "Other",
        openingDue,
        active: true, createdAt: Date.now(),
      });
      logAudit("vendor_added", { reason: n });
      toast("Vendor add ho gaya", "success"); haptic(20);
      setNewName(""); setNewPhone(""); setNewOpen("");
      refresh();
    } catch (e) { toast(e.message, "error"); } finally { setSaving(false); }
  };

  const payNow = async () => {
    const amt = Number(payAmount);
    if (!payVendor) { toast("Vendor chuno", "warning"); return; }
    if (!Number.isFinite(amt) || !(amt > 0)) { toast("Sahi amount likho", "warning"); return; }
    if (saving) return;
    setSaving(true);
    try {
      await addDoc(collection(db, "vendorPayments"), {
        vendorId: payVendor, amount: amt, mode: payMode,
        note: payNote.trim(), date: payDate,
        by: waiterName || "Staff", createdAt: Date.now(),
      });
      logAudit("vendor_paid", { total: amt, reason: "Vendor " + payVendor + " - " + payMode });
      toast("Payment save ho gayi: " + inr(amt), "success"); haptic(25);
      setPayAmount(""); setPayNote("");
      refresh();
    } catch (e) { toast(e.message, "error"); } finally { setSaving(false); }
  };

  const deleteVendor = async (v) => {
    if (!isOwner) return;
    if (!window.confirm(v.name + " ko delete karein? (payments/purchases history rahegi)")) return;
    setDeletingId(v.id);
    try {
      if (Math.abs(Number(v.due) || 0) > 0) { toast("Pehle due clear karo (baaki " + inr(v.due) + ")", "warning"); return; }
      await updateDoc(doc(db, "vendors", v.id), { active: false, deletedAt: Date.now() });
      toast("Vendor delete ho gaya", "success");
      await refresh();
    } catch (e) { toast(getErrorMessage(e), "error"); }
    finally { setDeletingId(""); }
  };

  const field = { width: "100%", minHeight: 50, boxSizing: "border-box", padding: "0 14px", border: "1px solid " + C.line, borderRadius: 12, fontSize: 14, background: C.light || C.cardAlt, color: C.ink, outline: "none", fontFamily: "inherit" };
  const lbl = { fontSize: 11, fontWeight: 800, color: C.gray, marginBottom: 5, textTransform: "uppercase" };
  const box = { background: C.card, border: "1px solid " + C.line, borderRadius: 20, padding: isMobile ? 16 : 20, marginBottom: 16, boxShadow: "0 12px 30px rgba(0,0,0,0.12)" };

  const totalDue = vendors.reduce((s, v) => s + Math.max(0, v.due), 0);

  if (!isOwner) {
    return (
      <div style={{ textAlign: "center", padding: 50, color: C.gray }}>
        <div style={{ fontSize: 44 }}>🔒</div>
        <div style={{ fontSize: 14, fontWeight: 800, marginTop: 8 }}>Vendor sirf owner dekh sakta hai</div>
      </div>
    );
  }

  return (
    <div style={{ width: "min(100%, 900px)", margin: "0 auto", paddingBottom: 12 }}>
      <div style={{ marginBottom: 20 }}>
        <div style={{ color: C.goldText || GT, fontSize: 10, fontWeight: 900, letterSpacing: "0.16em", textTransform: "uppercase" }}>Accounts payable</div>
        <h2 style={{ margin: "8px 0 6px", fontSize: isMobile ? 26 : 34, fontWeight: 850, color: C.ink, letterSpacing: "-0.04em" }}>Vendor management</h2>
        <div style={{ maxWidth: 620, fontSize: 13, color: C.gray, lineHeight: 1.6 }}>
          Track opening balances, purchases and payments. Credit purchases add to vendor due; payments reduce it.
        </div>
      </div>

      {loadError && (
        <div role="alert" style={{ background: C.redLight || C.card, border: "1px solid " + C.red, borderRadius: 14, padding: 14, marginBottom: 14, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <span style={{ color: C.ink, fontSize: 13, fontWeight: 700 }}>{loadError}</span>
          <button onClick={refresh} style={{ border: "1px solid " + C.red, borderRadius: 10, padding: "9px 13px", background: "transparent", color: C.ink, fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}>Retry</button>
        </div>
      )}

      <div style={{ background: "linear-gradient(145deg, " + (C.goldLight || C.cardAlt) + ", " + C.card + ")", border: "1px solid " + (C.gold || G), borderRadius: 20, padding: isMobile ? 18 : 22, marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 850, color: C.gray, textTransform: "uppercase", letterSpacing: "0.1em" }}>Total outstanding</div>
          <div aria-live="polite" style={{ fontSize: isMobile ? 28 : 34, fontWeight: 900, color: C.ink, fontFamily: "monospace", marginTop: 5 }}>{loading ? "Loading..." : inr(totalDue)}</div>
        </div>
        <div style={{ minWidth: 76, textAlign: "right" }}>
          <div style={{ fontSize: 22, color: C.goldText || GT, fontWeight: 900 }}>{vendors.filter((v) => v.due > 0).length}</div>
          <div style={{ fontSize: 10, color: C.gray, fontWeight: 800, textTransform: "uppercase" }}>vendors due</div>
        </div>
      </div>

      <div style={box}>
        <div style={{ fontSize: 15, fontWeight: 850, color: C.ink, marginBottom: 14 }}>Add a vendor</div>
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "2fr 1fr 1fr", gap: 10, marginBottom: 12 }}>
          <label style={{ display: "grid", gap: 7 }}><span style={lbl}>Vendor name</span><input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Ramesh Vegetables" style={field} /></label>
          <label style={{ display: "grid", gap: 7 }}><span style={lbl}>Phone (optional)</span><input type="tel" inputMode="tel" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} placeholder="Phone number" style={field} /></label>
          <label style={{ display: "grid", gap: 7 }}><span style={lbl}>Opening due</span><input value={newOpen} onChange={(e) => setNewOpen(e.target.value)} type="number" min="0" step="0.01" placeholder="₹ 0.00" style={field} /></label>
        </div>
        <button onClick={addVendor} disabled={saving} style={{ width: "100%", minHeight: 52, padding: "0 16px", border: "none", borderRadius: 14, background: "linear-gradient(110deg, " + G + ", " + (C.goldDark || G) + ")", color: "#fff", fontWeight: 850, fontSize: 14, cursor: saving ? "not-allowed" : "pointer", fontFamily: "inherit", boxShadow: "0 8px 20px rgba(226,89,56,0.18)" }}>{saving ? "Saving vendor..." : "Add vendor"}</button>
      </div>

      {vendors.length > 0 && (
        <div style={box}>
          <div style={{ fontSize: 15, fontWeight: 850, color: C.ink, marginBottom: 14 }}>Record a payment</div>
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 8, marginBottom: 10 }}>
            <select value={payVendor} onChange={(e) => setPayVendor(e.target.value)} style={field}>
              <option value="">Select vendor</option>
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name} (due {inr(Math.max(0, v.due))})</option>)}
            </select>
            <input type="number" min="0.01" step="0.01" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} placeholder="Amount (₹)" style={field} />
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
            {[["cash", "Cash"], ["upi", "UPI"], ["bank", "Bank"]].map(([id, l]) => (
              <button key={id} onClick={() => setPayMode(id)} style={{ padding: "7px 13px", borderRadius: 20, border: "1px solid " + (payMode === id ? G : C.line), background: payMode === id ? G : C.card, color: payMode === id ? "#fff" : C.gray, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>{l}</button>
            ))}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "2fr 1fr", gap: 8, marginBottom: 10 }}>
            <input value={payNote} onChange={(e) => setPayNote(e.target.value)} placeholder="Note (optional)" style={field} />
            <input type="date" value={payDate} max={invDateKey()} onChange={(e) => e.target.value && setPayDate(e.target.value)} style={field} />
          </div>
          <button onClick={payNow} disabled={saving} style={{ width: "100%", minHeight: 52, padding: "0 16px", border: "none", borderRadius: 14, background: "linear-gradient(110deg, " + G + ", " + (C.goldDark || G) + ")", color: "#fff", fontWeight: 850, fontSize: 14, cursor: saving ? "not-allowed" : "pointer", fontFamily: "inherit" }}>{saving ? "Saving payment..." : "Save payment"}</button>
          <div style={{ fontSize: 11, color: C.gray, marginTop: 8, textAlign: "center", fontWeight: 700 }}>⚠️ Ye P&L expense nahi hai - sirf due kam karega</div>
        </div>
      )}

      {loading && <div style={{ textAlign: "center", padding: 20 }}><Spinner color={G} /></div>}

      {!loading && !loadError && vendors.length === 0 && (
        <div style={{ textAlign: "center", padding: 36, color: C.gray, fontSize: 13, fontWeight: 700, background: C.card, border: "1px dashed " + C.line, borderRadius: 20 }}>
          <div style={{ fontSize: 30, marginBottom: 8 }}>🏪</div>
          <div style={{ color: C.ink, fontSize: 15, marginBottom: 4 }}>No vendors yet</div>
          Add a vendor above to start tracking purchases and payments.
        </div>
      )}

      {!loading && vendors.map((v) => (
        <div key={v.id} style={{ background: C.card, border: "1px solid " + C.line, borderRadius: 16, padding: isMobile ? 14 : 18, marginBottom: 9, boxShadow: "0 8px 22px rgba(0,0,0,0.1)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 850, fontSize: 15, color: C.ink }}>
                {v.name}
                {v.phone && <span style={{ color: C.gray, fontWeight: 600, fontSize: 12 }}> · {v.phone}</span>}
              </div>
              <div style={{ fontSize: 11, color: C.gray, marginTop: 6, lineHeight: 1.6 }}>
                Opening {inr(v.openingDue || 0)} · Credit bills {inr(v.creditPurchases)} · Received stock {inr(v.receivedStock)} · Paid {inr(v.paid)} · Expected due {inr(v.expectedDue)}
              </div>
            </div>
            <div style={{ textAlign: "right", flexShrink: 0 }}>
              <div style={{ fontSize: 10, color: C.gray, fontWeight: 700 }}>DUE</div>
              <div style={{ fontSize: 17, fontWeight: 900, color: v.due > 0 ? C.red : C.green, fontFamily: "monospace" }}>{inr(Math.max(0, v.due))}</div>
            </div>
            {isOwner && <button onClick={() => deleteVendor(v)} disabled={deletingId === v.id} style={{ border: "1px solid " + C.line, borderRadius: 10, background: "transparent", color: C.gray, fontSize: 12, fontWeight: 800, cursor: deletingId === v.id ? "not-allowed" : "pointer", padding: "8px 10px", fontFamily: "inherit" }} title="Archive vendor">{deletingId === v.id ? "Archiving..." : "Archive"}</button>}
          </div>
        </div>
      ))}

      {payments.length > 0 && (
        <div style={{ ...box, marginTop: 16 }}>
          <div style={{ fontSize: 15, fontWeight: 850, color: C.ink, marginBottom: 10 }}>Recent payments</div>
          {payments.slice(0, 20).map((p) => {
            const v = vendors.find((x) => x.id === p.vendorId);
            return (
              <div key={p.id} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderTop: "1px dashed " + C.line, fontSize: 12 }}>
                <div>
                  <div style={{ fontWeight: 700, color: C.ink }}>{v ? v.name : p.vendorId}</div>
                  <div style={{ color: C.gray, fontSize: 11 }}>{p.date} · {modeLabel(p.mode)}{p.note ? " · " + p.note : ""}</div>
                </div>
                <div style={{ fontWeight: 900, color: C.green, fontFamily: "monospace" }}>{inr(p.amount)}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}


// ===========================================================================
// BULK IMPORT (patch 6)
// Gemini se nikala hua JSON import karke vendors + expenses auto-create
// ===========================================================================

function ImportView({ C, isMobile, isOwner, waiterName, onDone }) {
  const toast = useToast(); const haptic = useHaptic();
  const G = goldOf(C); const GT = goldTextOf(C);
  const [rawJson, setRawJson] = useState("");
  const [parsed, setParsed] = useState(null);
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState(null);
  const [existingVendors, setExistingVendors] = useState([]);
  const [vendorsLoading, setVendorsLoading] = useState(true);
  const [vendorLoadError, setVendorLoadError] = useState("");
  const [modeOverride, setModeOverride] = useState("");

  useEffect(() => {
    getDocs(collection(db, "vendors"))
      .then((s) => {
        setExistingVendors(s.docs.map((d) => ({ id: d.id, ...d.data() })));
        setVendorLoadError("");
      })
      .catch((e) => setVendorLoadError("Vendor list load nahi hui: " + getErrorMessage(e)))
      .finally(() => setVendorsLoading(false));
  }, []);

  const parseJson = (text, overrideArg) => {
    const override = overrideArg === undefined ? modeOverride : overrideArg;
    setError(""); setResult(null);
    if (!text.trim()) { setParsed(null); return; }
    try {
      const clean = text.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```\s*$/i, "").trim();
      const obj = JSON.parse(clean);
      const bills = Array.isArray(obj) ? obj : (obj.bills || []);
      if (!Array.isArray(bills)) throw new Error("JSON mein 'bills' array nahi mila");
      const normalized = bills.map((b, i) => ({
        _idx: i,
        vendorName: String(b.vendorName || "").trim(),
        vendorPhone: b.vendorPhone ? String(b.vendorPhone).trim() : "",
        date: b.date || invDateKey(),
        amount: Number(b.amount) || 0,
        category: b.category || "Anya",
        mode: override || b.mode || "credit",
        note: b.note || "",
        confidence: Number(b.confidence) || 1,
        _valid: Boolean(String(b.vendorName || "").trim()) && Number.isFinite(Number(b.amount)) && Number(b.amount) > 0,
        _skip: false,
        _existingVendorId: "",
      }));
      normalized.forEach((n) => {
        const match = existingVendors.find((v) => String(v.name || "").trim().toLowerCase() === n.vendorName.toLowerCase());
        if (match) n._existingVendorId = match.id;
      });
      setParsed(normalized);
    } catch (e) {
      setParsed(null);
      setError("JSON galat hai: " + e.message);
    }
  };

  const handleFile = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".json")) { toast("Sirf .json file daalo", "warning"); return; }
    const reader = new FileReader();
    reader.onload = (ev) => {
      const txt = String(ev.target.result || "");
      setRawJson(txt);
      parseJson(txt);
    };
    reader.onerror = () => {
      const message = getErrorMessage(reader.error) || "File could not be read.";
      setError(message);
      toast(message, "error");
    };
    reader.readAsText(file);
  };

  const toggleSkip = (idx) => {
    setParsed((prev) => prev.map((p) => p._idx === idx ? { ...p, _skip: !p._skip } : p));
  };
  const editField = (idx, field, value) => {
    setParsed((prev) => prev.map((p) => {
      if (p._idx !== idx) return p;
      const upd = { ...p, [field]: value };
      if (field === "vendorName") { const mv = existingVendors.find((v) => String(v.name || "").trim().toLowerCase() === String(value).trim().toLowerCase()); upd._existingVendorId = mv ? mv.id : ""; }
      upd._valid = Boolean(String(upd.vendorName || "").trim()) && Number.isFinite(Number(upd.amount)) && Number(upd.amount) > 0;
      return upd;
    }));
  };

  const stats = useMemo(() => {
    if (!parsed) return null;
    const active = parsed.filter((p) => !p._skip && p._valid);
    const newVendors = new Set();
    active.forEach((p) => { if (!p._existingVendorId) newVendors.add(p.vendorName.toLowerCase()); });
    return {
      total: parsed.length,
      importing: active.length,
      skipped: parsed.filter((p) => p._skip).length,
      invalid: parsed.filter((p) => !p._skip && !p._valid).length,
      newVendors: newVendors.size,
      totalAmount: active.reduce((s, p) => s + Number(p.amount || 0), 0),
    };
  }, [parsed]);

  const runImport = async () => {
    if (!parsed || !stats || stats.importing === 0) { toast("Kuch import karne layak nahi", "warning"); return; }
    if (!window.confirm(stats.importing + " bills import honge. " + stats.newVendors + " naye vendor banenge. Confirm?")) return;
    setImporting(true);
    const imported = { expenses: 0, vendors: 0, skipped: 0, totalAmount: 0, errors: [] };
    try {
      const nameToId = {};
      const freshVendors = await getDocs(collection(db, "vendors"));
      freshVendors.docs.forEach((d) => { nameToId[String(d.data().name || "").trim().toLowerCase()] = d.id; });

      const newVendorNames = new Set();
      const seenNew = new Set();
      parsed.filter((p) => !p._skip && p._valid).forEach((p) => { const k = p.vendorName.trim().toLowerCase(); if (!nameToId[k] && !seenNew.has(k)) { seenNew.add(k); newVendorNames.add(p.vendorName.trim()); } });
      for (const vName of newVendorNames) {
        try {
          const ref = await addDoc(collection(db, "vendors"), {
            name: vName, phone: "", category: "Other", openingDue: 0, active: true, createdAt: Date.now(),
          });
          nameToId[vName.toLowerCase()] = ref.id;
          imported.vendors++;
        } catch (e) {
          imported.errors.push("Vendor '" + vName + "': " + getErrorMessage(e));
        }
      }

      const active = parsed.filter((p) => !p._skip && p._valid);
      const { linked, unlinked } = partitionBillsByVendor(active, nameToId);
      unlinked.forEach((p) => imported.errors.push("Bill for '" + p.vendorName + "' was not imported because its vendor could not be created."));
      const seenKeys = new Set();
      const exSnap = await getDocs(query(collection(db, "expenses"), where("importedFrom", "==", "gemini")));
      exSnap.docs.forEach((d) => { const x = d.data(); seenKeys.add([x.date, Number(x.amount), x.vendorId || "", x.note || ""].join("|")); });
      const toImport = linked.filter((p) => !seenKeys.has([p.date, Number(p.amount), p.vendorId, (p.note || "") + (p.vendorPhone ? " | " + p.vendorPhone : "")].join("|")));
      imported.skipped = active.length - toImport.length - unlinked.length;
      for (let i = 0; i < toImport.length; i += 20) {
        const chunk = toImport.slice(i, i + 20);
        const batch = writeBatch(db);
        chunk.forEach((p) => {
          const ref = doc(collection(db, "expenses"));
          batch.set(ref, {
            date: p.date,
            amount: Number(p.amount),
            category: p.category,
            mode: p.mode,
            vendorId: p.vendorId,
            note: (p.note || "") + (p.vendorPhone ? " | " + p.vendorPhone : ""),
            by: waiterName || "Staff",
            createdAt: Date.now(),
            importedFrom: "gemini",
          });
        });
        await batch.commit();
        imported.expenses += chunk.length;
        imported.totalAmount += chunk.reduce((sum, p) => sum + Number(p.amount), 0);
      }

      try {
        await addDoc(collection(db, "auditLogs"), {
          action: "bulk_import",
          amount: imported.totalAmount,
          count: imported.expenses,
          by: waiterName || "Staff",
          at: Date.now(),
          detail: imported.vendors + " new vendors, " + imported.expenses + " expenses",
        });
      } catch (e) {
        imported.errors.push("Audit log could not be saved: " + getErrorMessage(e));
      }

      haptic(50);
      const ok = imported.errors.length === 0;
      setResult({ ok, partial: imported.expenses > 0 || imported.vendors > 0, ...imported });
      if (ok) {
        toast("Import ho gaya: " + imported.expenses + " expenses, " + imported.vendors + " naye vendor" + (imported.skipped ? ", " + imported.skipped + " duplicate skip" : ""), "success");
      } else {
        toast("Import kuch errors ke saath complete hua. Details neeche dekho.", "warning");
      }
      if (onDone) onDone();
    } catch (e) {
      setResult({ ok: false, partial: imported.expenses > 0 || imported.vendors > 0, error: getErrorMessage(e), ...imported });
      toast("Import fail: " + getErrorMessage(e), "error");
    } finally {
      setImporting(false);
    }
  };

  const reset = () => {
    setRawJson(""); setParsed(null); setError(""); setResult(null);
  };

  const box = { background: C.card, border: "1px solid " + C.line, borderRadius: 20, padding: isMobile ? 16 : 20, marginBottom: 16, boxShadow: "0 12px 30px rgba(0,0,0,0.12)" };
  const field = { width: "100%", boxSizing: "border-box", padding: "12px 14px", border: "1px solid " + C.line, borderRadius: 12, fontSize: 14, background: C.light || C.cardAlt, color: C.ink, outline: "none", fontFamily: "inherit" };

  if (!isOwner) {
    return (
      <div style={{ textAlign: "center", padding: 50, color: C.gray }}>
        <div style={{ fontSize: 44 }}>🔒</div>
        <div style={{ fontSize: 14, fontWeight: 800, marginTop: 8 }}>Bulk import sirf owner kar sakta hai</div>
      </div>
    );
  }

  return (
    <div style={{ width: "min(100%, 900px)", margin: "0 auto", paddingBottom: 12 }}>
      <div style={{ marginBottom: 20 }}>
        <div style={{ color: C.goldText || GT, fontSize: 10, fontWeight: 900, letterSpacing: "0.16em", textTransform: "uppercase" }}>Vendor bills</div>
        <h2 style={{ margin: "8px 0 6px", fontSize: isMobile ? 26 : 34, fontWeight: 850, color: C.ink, letterSpacing: "-0.04em" }}>Import bills</h2>
        <div style={{ maxWidth: 620, fontSize: 13, color: C.gray, lineHeight: 1.6 }}>
          Review extracted bills before importing. New vendors and expense entries are created from the approved rows.
        </div>
      </div>

      {vendorLoadError && (
        <div role="alert" style={{ background: C.redLight || C.card, border: "1px solid " + C.red, borderRadius: 14, padding: 14, marginBottom: 14, color: C.ink, fontSize: 13, fontWeight: 700 }}>
          {vendorLoadError} Existing vendors will be checked again when you import.
        </div>
      )}

      {!parsed && !result && (
        <>
          <div style={box}>
            <div style={{ fontSize: 15, fontWeight: 850, color: C.ink, marginBottom: 10 }}>1. Extract bill details</div>
            <div style={{ fontSize: 12, color: C.gray, lineHeight: 1.6, marginBottom: 12 }}>
              Gemini ko bill photo + niche wala prompt bhejo. Wo aapko JSON dega. Us JSON ko <b>.json</b> file mein save karo.
            </div>
            <details style={{ marginBottom: 10 }}>
              <summary style={{ cursor: "pointer", fontSize: 12, fontWeight: 800, color: GT, padding: "8px 0" }}>📋 Gemini Prompt dekho / copy karo</summary>
              <pre style={{ background: C.cardAlt, padding: 12, borderRadius: 8, fontSize: 10, overflowX: "auto", color: C.ink, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>{`Tum ek restaurant accounting assistant ho. Main tumhe purane bill/invoice ki photo bhej raha hoon. Tumhe isse structured JSON nikaalna hai.

RULES:
1. Sirf valid JSON return karo, koi explanation nahi.
2. Agar koi field samajh nahi aaye toh null daalo.
3. Amount number mein.
4. Date YYYY-MM-DD format mein.
5. Category choose karo: ["Saman / Kaccha maal", "Salary", "Kiraya", "Gas / Coyla", "Bijli / Pani", "Repair", "Packing", "Marketing", "Anya"]
6. "paid" likha ho toh mode="cash", warna mode="credit".
7. Multiple bills ho toh array.

OUTPUT:
{
  "bills": [
    {
      "vendorName": "Ramesh Vegetables",
      "vendorPhone": "9876543210",
      "date": "2026-10-15",
      "amount": 10000,
      "category": "Saman / Kaccha maal",
      "mode": "credit",
      "note": "Paneer 5kg",
      "confidence": 0.95
    }
  ]
}`}</pre>
            </details>
          </div>

          <div style={box}>
            <div style={{ fontSize: 15, fontWeight: 850, color: C.ink, marginBottom: 10 }}>2. Upload or paste JSON</div>
            {vendorsLoading && <div style={{ color: C.gray, fontSize: 12, marginBottom: 8 }}>Checking existing vendors...</div>}
            <input type="file" accept=".json,application/json" onChange={handleFile} disabled={vendorsLoading} style={{ ...field, padding: 10, cursor: vendorsLoading ? "wait" : "pointer" }} />
            <div style={{ fontSize: 11, color: C.gray, marginTop: 8, fontWeight: 700 }}>Or paste JSON directly:</div>
            <textarea
              value={rawJson}
              disabled={vendorsLoading}
              onChange={(e) => { setRawJson(e.target.value); parseJson(e.target.value); }}
              placeholder='{"bills": [{"vendorName": "...", "amount": 1000, ...}]}'
              style={{ ...field, minHeight: 160, marginTop: 8, fontFamily: "monospace", fontSize: 12 }}
            />
            {error && <div style={{ color: C.red, fontSize: 12, fontWeight: 700, marginTop: 8 }}>❌ {error}</div>}
          </div>

          <div style={box}>
            <div style={{ fontSize: 15, fontWeight: 850, color: C.ink, marginBottom: 10 }}>Payment mode override (optional)</div>
            <div style={{ fontSize: 11, color: C.gray, marginBottom: 8 }}>Agar Gemini galat mode de raha ho toh yahan sabke liye fix karo:</div>
            <select value={modeOverride} disabled={vendorsLoading} onChange={(e) => { const v = e.target.value; setModeOverride(v); if (parsed) parseJson(rawJson, v); }} style={field}>
              <option value="">-- Gemini ka mode use karo --</option>
              <option value="cash">Sab Cash</option>
              <option value="credit">Sab Udhaar</option>
              <option value="upi">Sab UPI</option>
              <option value="bank">Sab Bank</option>
            </select>
          </div>
        </>
      )}

      {parsed && !result && (
        <>
          <div style={{ ...box, background: C.goldLight || C.cardAlt, border: "1.5px solid " + G }}>
            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(4, 1fr)", gap: 10 }}>
              <div><div style={{ fontSize: 10, color: C.gray, fontWeight: 800 }}>TOTAL</div><div style={{ fontSize: 20, fontWeight: 900, color: C.ink, fontFamily: "monospace" }}>{stats.total}</div></div>
              <div><div style={{ fontSize: 10, color: C.gray, fontWeight: 800 }}>IMPORT</div><div style={{ fontSize: 20, fontWeight: 900, color: C.green, fontFamily: "monospace" }}>{stats.importing}</div></div>
              <div><div style={{ fontSize: 10, color: C.gray, fontWeight: 800 }}>NEW VENDORS</div><div style={{ fontSize: 20, fontWeight: 900, color: GT, fontFamily: "monospace" }}>{stats.newVendors}</div></div>
              <div><div style={{ fontSize: 10, color: C.gray, fontWeight: 800 }}>AMOUNT</div><div style={{ fontSize: 16, fontWeight: 900, color: C.red, fontFamily: "monospace" }}>{inr(stats.totalAmount)}</div></div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
            <button onClick={runImport} disabled={importing || stats.importing === 0 || vendorsLoading} style={{ flex: 1, minWidth: 140, minHeight: 52, padding: "0 16px", border: "none", borderRadius: 14, background: importing ? C.line : "linear-gradient(110deg, " + G + ", " + (C.goldDark || G) + ")", color: importing ? C.gray : "#fff", fontWeight: 850, fontSize: 14, cursor: importing ? "not-allowed" : "pointer", fontFamily: "inherit" }}>{importing ? "Importing bills..." : "Import " + stats.importing + " bills"}</button>
            <button onClick={reset} disabled={importing} style={{ minHeight: 52, padding: "0 20px", border: "1px solid " + C.line, borderRadius: 14, background: "transparent", color: C.gray, fontWeight: 800, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>Cancel</button>
          </div>

          <div style={{ fontSize: 13, fontWeight: 800, color: C.ink, marginBottom: 8 }}>Preview ({parsed.length} bills)</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {parsed.map((p) => (
              <div key={p._idx} style={{ background: p._skip ? C.cardAlt : C.card, border: "1px solid " + (p._valid ? C.line : C.red), borderRadius: 14, padding: isMobile ? 12 : 14, opacity: p._skip ? 0.55 : 1 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 6 }}>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flex: 1, minWidth: 0 }}>
                    <input type="checkbox" checked={!p._skip} onChange={() => toggleSkip(p._idx)} style={{ cursor: "pointer" }} />
                    <input
                      value={p.vendorName}
                      onChange={(e) => editField(p._idx, "vendorName", e.target.value)}
                      placeholder="Vendor name"
                      style={{ ...field, padding: "6px 8px", fontSize: 13, fontWeight: 800 }}
                    />
                  </div>
                  <input
                    value={p.amount}
                    onChange={(e) => editField(p._idx, "amount", e.target.value)}
                    type="text"
                    inputMode="decimal"
                    placeholder="Amount"
                    style={{ ...field, padding: "6px 8px", fontSize: 13, width: 100, fontFamily: "monospace", fontWeight: 900 }}
                  />
                </div>
                <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "1fr 1fr 1fr 1fr", gap: 6, fontSize: 11 }}>
                  <input value={p.date} onChange={(e) => editField(p._idx, "date", e.target.value)} type="date" style={{ ...field, padding: "5px 7px", fontSize: 11 }} />
                  <select value={p.category} onChange={(e) => editField(p._idx, "category", e.target.value)} style={{ ...field, padding: "5px 7px", fontSize: 11 }}>
                    {EXP_CATS.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <select value={p.mode} onChange={(e) => editField(p._idx, "mode", e.target.value)} style={{ ...field, padding: "5px 7px", fontSize: 11 }}>
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="bank">Bank</option>
                    <option value="credit">Udhaar</option>
                  </select>
                  <div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 10, fontWeight: 800, color: p._existingVendorId ? C.green : GT, padding: "5px 7px", background: C.cardAlt, borderRadius: 6 }}>
                    {p._existingVendorId ? "✓ existing" : "★ naya"}
                    <span style={{ color: C.gray, marginLeft: "auto" }}>{Math.round(p.confidence * 100)}%</span>
                  </div>
                </div>
                {p.note && <div style={{ fontSize: 11, color: C.gray, marginTop: 6, fontStyle: "italic" }}>{p.note}</div>}
                {!p._valid && <div style={{ fontSize: 11, color: C.red, marginTop: 4, fontWeight: 700 }}>⚠️ Vendor name ya amount missing</div>}
              </div>
            ))}
          </div>
        </>
      )}

      {result && (
        <div role={result.ok ? "status" : "alert"} style={{ ...box, border: "1px solid " + (result.ok ? C.green : result.partial ? C.amber : C.red) }}>
          <div style={{ fontSize: 44 }}>{result.ok ? "✅" : "❌"}</div>
        <div style={{ fontSize: 16, fontWeight: 900, color: result.ok ? C.green : result.partial ? C.amber : C.red, marginTop: 8 }}>{result.ok ? "Import successful" : result.partial ? "Import completed with issues" : "Import failed"}</div>
          {result.ok ? (
            <div style={{ marginTop: 12, fontSize: 13, color: C.ink, fontWeight: 700 }}>
            <div>{result.expenses} expenses added</div>
            <div>{result.vendors} new vendors created</div>
            <div>{result.skipped || 0} duplicate bills skipped</div>
            <div>Total: {inr(result.totalAmount)}</div>
            </div>
          ) : (
          <div style={{ marginTop: 12, fontSize: 12, color: C.ink }}>
            {result.error && <div style={{ color: C.red, marginBottom: 8 }}>{result.error}</div>}
            {result.errors?.length > 0 && <div style={{ display: "grid", gap: 6, textAlign: "left" }}>{result.errors.map((message, index) => <div key={index} style={{ padding: 10, background: C.cardAlt, borderRadius: 10 }}>{message}</div>)}</div>}
            {result.partial && <div style={{ marginTop: 10 }}>{result.expenses} expenses added, {result.vendors} new vendors created, {result.skipped || 0} duplicate bills skipped.</div>}
          </div>
          )}
        <button onClick={reset} style={{ marginTop: 16, minHeight: 48, padding: "0 20px", border: "none", borderRadius: 14, background: G, color: "#fff", fontWeight: 800, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>Start a new import</button>
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// CUSTOMERS + BIRTHDAY (patch 7)
// ===========================================================================
const defaultBdayTpl = () => "🎂 Happy Birthday {name}! 🎉\n\nEat & Park Restaurant ki taraf se aapko dher saari shubhkamnayein.\n\n🎁 Aapka Birthday Offer: {offer}\n\nAaiye, apne parivaar ke saath celebrate kijiye! 📞 " + RESTAURANT.phones[0];
const bdayParts = (dob) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dob || ""));
  return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
};
const daysToBirthday = (dob) => {
  const p = bdayParts(dob);
  if (!p) return null;
  const now = new Date(); now.setHours(0, 0, 0, 0);
  let next = new Date(now.getFullYear(), p.m - 1, p.d);
  if (next < now) next = new Date(now.getFullYear() + 1, p.m - 1, p.d);
  return Math.round((next - now) / 86400000);
};
const fmtDob = (dob) => {
  const p = bdayParts(dob);
  return p ? new Date(p.y, p.m - 1, p.d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "";
};

function CustomerDueActions({ C, isMobile, phone, name, dueOrders = [] }) {
  const toast = useToast();
  const [settleOpen, setSettleOpen] = useState(false);
  const [settling, setSettling] = useState(false);
  const normalizedPhone = normalizeCustomerPhone(phone);
  const matchingDueOrders = useMemo(
    () => customerDueOrdersByPhone(dueOrders).get(normalizedPhone) || [],
    [dueOrders, normalizedPhone],
  );
  const dueBalance = matchingDueOrders.reduce((sum, order) => sum + outstandingDue(order), 0);
  if (!(dueBalance > 0)) return null;

  const remind = () => {
    if (!normalizedPhone) { toast("Phone number sahi nahi hai", "warning"); return; }
    const balance = dueBalance.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const message = `Namaste ${name || "Customer"}, Eat & Park Restaurant, Girja More, Arrah ki taraf se yaad dilana hai ki aapka pending balance ₹${balance} hai. Suvidha ke anusaar kripya payment kar dein. Dhanyavaad!`;
    window.open(`https://wa.me/91${normalizedPhone}?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
  };
  const settle = async mode => {
    if (settling) return;
    setSettling(true);
    try {
      const paidAt = Date.now();
      const paidBy = auth.currentUser?.uid || "";
      await runTransaction(db, async transaction => {
        const refs = matchingDueOrders.map(order => doc(db, "orders", order.id));
        const snapshots = await Promise.all(refs.map(ref => transaction.get(ref)));
        const liveOrders = snapshots.map((snapshot, index) => {
          if (!snapshot.exists()) throw new Error("Due bill ab maujood nahi hai.");
          const live = snapshot.data();
          if (!isCustomerDueOrder(live) || normalizeCustomerPhone(live.duePhone || live.customer?.phone || live.phone) !== normalizedPhone) {
            throw new Error("Customer ka due badal gaya hai. List refresh karke phir try karein.");
          }
          return { ref: refs[index], live };
        });
        liveOrders.forEach(({ ref, live }) => {
          transaction.update(ref, customerDueSettlementPatch(live, mode, paidAt, paidBy));
        });
      });
      logAudit("customer_due_settled", { total: dueBalance, mode, reason: `${name || "Customer"} ${normalizedPhone}` });
      toast(`Due settled by ${mode.toUpperCase()}: ${inr(dueBalance)}`, "success");
      setSettleOpen(false);
    } catch (error) {
      toast(`Due settle nahi hua: ${getErrorMessage(error)}`, "error");
    } finally {
      setSettling(false);
    }
  };
  const buttonStyle = { padding: "7px 10px", borderRadius: 7, fontSize: 10, fontWeight: 900, cursor: "pointer", fontFamily: "inherit" };

  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 8 }}>
        <strong style={{ color: C.amber, fontSize: 11 }}>Due {inr(dueBalance)}</strong>
        <button type="button" onClick={remind} disabled={!normalizedPhone} style={{ ...buttonStyle, border: 0, background: "#25D366", color: "#fff" }}>WhatsApp Remind</button>
        <button type="button" onClick={() => setSettleOpen(true)} style={{ ...buttonStyle, border: `1px solid ${C.green}`, background: "transparent", color: C.green }}>Settle Due</button>
      </div>
      {settleOpen && (
        <ModalShell C={C} open onClose={() => !settling && setSettleOpen(false)} isMobile={isMobile} title="Settle Customer Due" icon="💰" maxWidth={360}>
          <div style={{ textAlign: "center", marginBottom: 14, color: C.gray, fontSize: 12 }}>
            {name || "Customer"} · {normalizedPhone}<strong style={{ display: "block", color: C.ink, fontSize: 22, marginTop: 5 }}>{inr(dueBalance)}</strong>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <PrimaryButton disabled={settling} onClick={() => settle("cash")}>{settling ? "Saving…" : "Cash"}</PrimaryButton>
            <PrimaryButton disabled={settling} onClick={() => settle("upi")}>{settling ? "Saving…" : "UPI"}</PrimaryButton>
          </div>
          <SecondaryButton disabled={settling} onClick={() => setSettleOpen(false)}>Cancel</SecondaryButton>
        </ModalShell>
      )}
    </>
  );
}

function CustomersView({ C, isMobile, isOwner, waiterName, orders = [], dueOrders = [], loyaltyUsers = [], onRepeatOrder }) {
  const toast = useToast();
  const haptic = useHaptic();
  const G = goldOf(C);
  const GT = goldTextOf(C);
  const thisYear = new Date().getFullYear();
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [flt, setFlt] = useState("all");
  const [stampThreshold, setStampThreshold] = useState(() => readCachedStampThreshold() ?? DEFAULT_STAMP_REWARD_THRESHOLD);
  const [stampThresholdInput, setStampThresholdInput] = useState(() => String(readCachedStampThreshold() ?? DEFAULT_STAMP_REWARD_THRESHOLD));
  const stampActionLockRef = useRef(new Set());
  const [offer, setOffer] = useState(() => safeStorageGet("staff_bday_offer", "Flat 20% OFF + free dessert"));
  const [tpl, setTpl] = useState(() => safeStorageGet("staff_bday_tpl", defaultBdayTpl()));

  const paidByPhone = useMemo(() => {
    const map = {};
    (orders || []).forEach((o) => {
      if (!o.paid || o.status === "cancelled") return;
      const p = String(o.customer?.phone || "").replace(/\D/g, "").slice(-10);
      if (p.length !== 10) return;
      if (!map[p]) map[p] = { orders: 0, spent: 0 };
      map[p].orders += 1;
      map[p].spent += Number(o.finalTotal) || 0;
    });
    return map;
  }, [orders]);

  const coinsByPhone = useMemo(() => {
    const map = {};
    (loyaltyUsers || []).forEach((u) => {
      const p = String(u.phone || u.id || "").replace(/\D/g, "").slice(-10);
      if (p.length === 10) map[p] = Number(u.coins) || 0;
    });
    return map;
  }, [loyaltyUsers]);
  const duesByPhone = useMemo(() => customerDueOrdersByPhone(dueOrders.length ? dueOrders : orders), [dueOrders, orders]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [snap, rewardSettingsSnap] = await Promise.all([
        getDocs(collection(db, "customers")),
        getDoc(doc(db, "settings", "customerLoyalty")).catch(() => null),
      ]);
      setList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      const threshold = normalizeStampRewardThreshold(
        rewardSettingsSnap?.exists()
          ? rewardSettingsSnap.data().stampRewardThreshold
          : DEFAULT_STAMP_REWARD_THRESHOLD,
      );
      setStampThreshold(threshold);
      setStampThresholdInput(String(threshold));
      saveCachedStampThreshold(threshold);
    } catch (e) { toast("Customers load nahi hue: " + e.message, "error"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    if (!isOwner) return undefined;
    const unsub = onSnapshot(
      doc(db, "settings", "customerLoyalty"),
      (snap) => {
        if (snap.exists() && snap.data().stampRewardThreshold !== undefined) {
          const threshold = normalizeStampRewardThreshold(snap.data().stampRewardThreshold);
          setStampThreshold(threshold);
          setStampThresholdInput(String(threshold));
          saveCachedStampThreshold(threshold);
        }
      },
      () => {},
    );
    return () => unsub();
  }, [isOwner]);

  useEffect(() => { if (isOwner) load(); }, [load, isOwner]);
  const rows = useMemo(() => list.map((c) => {
    const phone = String(c.phone || c.id || "").replace(/\D/g, "").slice(-10);
    const paid = paidByPhone[phone] || { orders: 0, spent: 0 };
    const coins = coinsByPhone[phone] || 0;
    const lastOrder = (orders || [])
      .filter((order) => String(order.customer?.phone || "").replace(/\D/g, "").slice(-10) === phone)
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))[0] || null;
    const dueOrdersForCustomer = duesByPhone.get(phone) || [];
    const dueBalance = dueOrdersForCustomer.reduce((sum, order) => sum + outstandingDue(order), 0);
    return { ...c, phone, lastOrder, days: daysToBirthday(c.dob), paidOrders: paid.orders, paidSpent: paid.spent, coins, dueOrdersForCustomer, dueBalance };
  }).concat([...duesByPhone.entries()]
    .filter(([phone]) => !list.some(customer => String(customer.phone || customer.id || "").replace(/\D/g, "").slice(-10) === phone))
    .map(([phone, dueOrdersForCustomer]) => ({
      id: `due-${phone}`,
      name: dueOrdersForCustomer[0]?.dueName || dueOrdersForCustomer[0]?.customer?.name || "Customer",
      phone,
      days: null,
      paidOrders: paidByPhone[phone]?.orders || 0,
      paidSpent: paidByPhone[phone]?.spent || 0,
      coins: coinsByPhone[phone] || 0,
      dueOrdersForCustomer,
      dueBalance: dueOrdersForCustomer.reduce((sum, order) => sum + outstandingDue(order), 0),
    }))), [list, paidByPhone, coinsByPhone, duesByPhone, orders]);

    const saveStampThreshold = async () => {
      const threshold = normalizeStampRewardThreshold(stampThresholdInput);
      if (threshold !== Number(stampThresholdInput)) {
        toast("Stamp reward limit 1 se 100 ke beech whole number hona chahiye", "warning");
        setStampThresholdInput(String(stampThreshold));
        return;
      }
      try {
        await setDoc(doc(db, "settings", "customerLoyalty"), {
          stampRewardThreshold: threshold,
          updatedAt: Date.now(),
        }, { merge: true });
        setStampThreshold(threshold);
        setStampThresholdInput(String(threshold));
        saveCachedStampThreshold(threshold);
        toast(`Stamp reward ${threshold} stamps par set hua`, "success");
      } catch (error) {
        toast("Stamp reward setting save nahi hui: " + error.message, "error");
      }
    };

    const toggleStampReward = async (customer) => {
      const redeemed = !!customer.rewardRedeemed;
      const stamps = Number(customer.stamps) || 0;
      if (!redeemed && !(customer.rewardUnlocked || stamps >= stampThreshold)) {
        toast("Reward redeem karne ke liye stamps poore nahi hain", "warning");
        return;
      }
      const nextStamps = Math.max(0, stamps + (redeemed ? stampThreshold : -stampThreshold));
      const customerDocId = String(customer.id).startsWith("due-") ? customer.phone : customer.id;
      const nextRedeemed = !redeemed;
      if (stampActionLockRef.current.has(customerDocId)) return;
      stampActionLockRef.current.add(customerDocId);
      try {
        await setDoc(doc(db, "customers", customerDocId), {
          phone: customer.phone,
          stamps: increment(redeemed ? stampThreshold : -stampThreshold),
          rewardUnlocked: redeemed,
          rewardRedeemed: nextRedeemed,
          rewardRedeemedAt: nextRedeemed ? Date.now() : null,
        }, { merge: true });
        setList((previous) => previous.map((item) => item.id === customer.id
          ? { ...item, stamps: nextStamps, rewardUnlocked: redeemed, rewardRedeemed: nextRedeemed }
          : item));
        toast(nextRedeemed ? "Stamp reward redeem ho gaya" : "Reward redemption undo ho gayi", "success");
      } catch (error) {
        toast("Reward status save nahi hua: " + error.message, "error");
      } finally {
        stampActionLockRef.current.delete(customerDocId);
      }
    };

  const mNow = new Date().getMonth() + 1;
  const counts = useMemo(() => ({
    all: rows.length,
    today: rows.filter((c) => c.days === 0).length,
    week: rows.filter((c) => c.days !== null && c.days <= 7).length,
    month: rows.filter((c) => { const p = bdayParts(c.dob); return p && p.m === mNow; }).length,
    nodob: rows.filter((c) => !bdayParts(c.dob)).length,
  }), [rows]);
  const ql = q.trim().toLowerCase();
  const shown = useMemo(() => {
    let r = rows.filter((c) => {
      if (flt === "today" && c.days !== 0) return false;
      if (flt === "week" && !(c.days !== null && c.days <= 7)) return false;
      if (flt === "month") { const p = bdayParts(c.dob); if (!p || p.m !== mNow) return false; }
      if (flt === "nodob" && bdayParts(c.dob)) return false;
      if (!ql) return true;
      return (String(c.name || "") + " " + c.phone).toLowerCase().indexOf(ql) >= 0;
    });
    if (flt === "today" || flt === "week") r = [...r].sort((a, b) => (a.days ?? 999) - (b.days ?? 999));
    else if (flt === "month") r = [...r].sort((a, b) => bdayParts(a.dob).d - bdayParts(b.dob).d);
    else r = [...r].sort((a, b) => (Number(b.lastLogin) || 0) - (Number(a.lastLogin) || 0));
    return r;
  }, [rows, flt, ql]);
  const pending = rows.filter((c) => c.days === 0 && c.lastWishYear !== thisYear && c.phone.length === 10);

  const msgFor = (c) => {
    const nm = c.name && c.name !== "Guest" ? c.name : "Dost";
    return tpl.replace(/\{name\}/g, nm).replace(/\{offer\}/g, offer);
  };
  const sendWish = async (c) => {
    if (c.phone.length !== 10) { toast("Phone number sahi nahi hai", "warning"); return; }
    haptic(15);
    window.open("https://wa.me/91" + c.phone + "?text=" + encodeURIComponent(msgFor(c)), "_blank");
    try {
      await setDoc(doc(db, "customers", c.id), { lastWishYear: thisYear, lastWishAt: Date.now(), lastWishBy: waiterName || "Staff" }, { merge: true });
      setList((prev) => prev.map((x) => (x.id === c.id ? { ...x, lastWishYear: thisYear } : x)));
      logAudit("birthday_wished", { reason: (c.name || "") + " " + c.phone });
    } catch (e) { toast("Wish bhej di, par 'sent' mark save nahi hua: " + e.message, "warning"); }
  };
  const toggleVip = async (c) => {
  const isVip = !!c.isVip;
  if (!window.confirm(isVip ? "VIP status hatana hai?" : "Kya inka ₹999 payment mil gaya hai? Inhe VIP banayein?")) return;
  try {
    const customerDocId = String(c.id).startsWith("due-") ? c.phone : c.id;
    await setDoc(doc(db, "customers", customerDocId), { phone: c.phone, isVip: !isVip, vipSince: Date.now() }, { merge: true });
    setList((prev) => prev.map((x) => (x.id === c.id ? { ...x, isVip: !isVip } : x)));
    toast(isVip ? "VIP Status hataya gaya" : "👑 Customer ab VIP hai!", "success");
  } catch (e) { toast(e.message, "error"); }
};
  const editDob = async (c) => {
    const v = window.prompt((c.name || c.phone) + " ki DOB (YYYY-MM-DD), jaise 1995-03-21", c.dob || "");
    if (v === null) return;
    const t = v.trim();
    if (!bdayParts(t) || new Date(t) > new Date()) { toast("Sahi date likho (YYYY-MM-DD)", "warning"); return; }
    try {
      const customerDocId = String(c.id).startsWith("due-") ? c.phone : c.id;
      await setDoc(doc(db, "customers", customerDocId), { phone: c.phone, dob: t, dobSavedAt: Date.now() }, { merge: true });
      setList((prev) => prev.map((x) => (x.id === c.id ? { ...x, dob: t } : x)));
      toast("DOB save ho gayi", "success");
    } catch (e) { toast(e.message, "error"); }
  };
  const editAnniversary = async (c) => {
    const value = window.prompt((c.name || c.phone) + " ki anniversary (YYYY-MM-DD)", c.anniversary || "");
    if (value === null) return;
    const anniversary = value.trim();
    if (!bdayParts(anniversary) || new Date(anniversary) > new Date()) { toast("Sahi date likho (YYYY-MM-DD)", "warning"); return; }
    try {
      const customerDocId = String(c.id).startsWith("due-") ? c.phone : c.id;
      await setDoc(doc(db, "customers", customerDocId), { phone: c.phone, anniversary, anniversarySavedAt: Date.now() }, { merge: true });
      setList(previous => previous.map(customer => customer.id === c.id ? { ...customer, anniversary } : customer));
      toast("Anniversary save ho gayi", "success");
    } catch (error) { toast(error.message, "error"); }
  };

  const header = ["Name", "Phone", "DOB", "Address", "Paid Orders", "Paid Spent", "Coins", "Last Login", "First Login", "Login Count"];
  const dataRows = (arr) => arr.map((c) => [
    String(c.name || ""), String(c.phone || ""), String(c.dob || ""), String(c.address || ""),
    Number(c.paidOrders) || 0, Number(c.paidSpent) || 0, Number(c.coins) || 0,
    c.lastLogin ? new Date(Number(c.lastLogin)).toLocaleString("en-IN") : "",
    c.createdAt ? new Date(Number(c.createdAt)).toLocaleString("en-IN") : "",
    Number(c.loginCount) || 0,
  ]);
  const downloadExcel = () => {
    if (!shown.length) { toast("Download ke liye koi customer nahi", "warning"); return; }
    downloadXls("EatPark-Customers-" + invDateKey() + ".xls", [
      { name: "Customers", rows: [header, ...dataRows(shown)] },
      { name: "Birthdays", rows: [[...header, "Days to birthday"], ...rows.filter((c) => c.days !== null).sort((a, b) => a.days - b.days).map((c) => [...dataRows([c])[0], c.days])] },
    ]);
    toast("Excel download ho rahi hai", "success");
  };
  const downloadCsv = () => {
    if (!shown.length) { toast("Download ke liye koi customer nahi", "warning"); return; }
const csv = [header, ...dataRows(shown)].map((r) => r.map((x) => '"' + String(csvCellSafe(x)).replace(/"/g, '""') + '"').join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8;" }));
    a.download = "EatPark-Customers-" + invDateKey() + ".csv";
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  if (!isOwner) {
    return (
      <div style={{ textAlign: "center", padding: 50, color: C.gray }}>
        <div style={{ fontSize: 44 }}>🔒</div>
        <div style={{ fontSize: 14, fontWeight: 800, marginTop: 8 }}>Customer data sirf owner dekh sakta hai</div>
      </div>
    );
  }

  const chip = (id, label) => (
    <button key={id} onClick={() => { haptic(); setFlt(id); }} style={{ padding: "7px 13px", borderRadius: 20, border: "1px solid " + (flt === id ? G : C.line), background: flt === id ? G : C.card, color: flt === id ? "#fff" : C.gray, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>{label}</button>
  );
  const field = { width: "100%", boxSizing: "border-box", padding: "10px 12px", border: "1.5px solid " + C.line, borderRadius: 10, fontSize: 14, background: C.card, color: C.ink, outline: "none", fontFamily: "inherit" };
  const box = { background: C.card, border: "1px solid " + C.line, borderRadius: 14, padding: isMobile ? 12 : 16, marginBottom: 14 };

  return (
    <div>
      <div style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: isMobile ? 18 : 22, fontWeight: 800, color: C.ink }}>🎂 Customers &amp; Birthday</h2>
        <div style={{ fontSize: 12, color: C.gray, fontWeight: 700, marginTop: 2 }}>{rows.length} customers · {counts.today} ka aaj birthday</div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
          <span style={{ color: GT, fontSize: 12, fontWeight: 800 }}>Stamp reward threshold</span>
          <input
            aria-label="Stamp reward threshold"
            type="number"
            min="1"
            max="100"
            value={stampThresholdInput}
            onChange={(event) => setStampThresholdInput(event.target.value)}
            style={{ ...field, width: 76, padding: "7px 9px", background: "#111", borderColor: G, color: "#fff" }}
          />
          <button type="button" onClick={saveStampThreshold} style={{ padding: "8px 12px", border: "1px solid " + G, borderRadius: 8, background: "#1C1613", color: GT, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Save</button>
        </div>
      </div>

      {counts.today > 0 && (
        <div style={{ ...box, border: "2px solid " + G, background: C.goldLight || C.cardAlt, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div style={{ fontWeight: 800, fontSize: 14, color: C.ink }}>🎉 Aaj {counts.today} customer ka birthday hai ({pending.length} ko wish baaki)</div>
          <button onClick={() => (pending[0] ? sendWish(pending[0]) : toast("Sabko wish bhej di ✅", "success"))} style={{ padding: "10px 16px", border: "none", borderRadius: 10, background: G, color: "#fff", fontWeight: 800, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>
            {pending[0] ? "▶ Agla bhejo: " + (pending[0].name || pending[0].phone) : "Sab ho gaya ✅"}
          </button>
        </div>
      )}

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        {chip("all", "Sab (" + counts.all + ")")}
        {chip("today", "🎂 Aaj (" + counts.today + ")")}
        {chip("week", "7 din (" + counts.week + ")")}
        {chip("month", "Is mahine (" + counts.month + ")")}
        {chip("nodob", "DOB nahi (" + counts.nodob + ")")}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Naam / phone search..." style={{ ...field, flex: 1, minWidth: 160 }} />
        <button onClick={downloadExcel} style={{ padding: "10px 16px", border: "none", borderRadius: 10, background: G, color: "#fff", fontWeight: 800, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>⬇ Excel</button>
        <button onClick={downloadCsv} style={{ padding: "10px 16px", border: "1.5px solid " + G, borderRadius: 10, background: "transparent", color: GT, fontWeight: 800, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>⬇ CSV</button>
        <button onClick={load} style={{ padding: "10px 14px", border: "1.5px solid " + C.line, borderRadius: 10, background: "transparent", color: C.gray, fontWeight: 800, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>↻</button>
      </div>
      <div style={{ fontSize: 11, color: C.gray, fontWeight: 700, marginBottom: 12 }}>Download me wahi list aayegi jo abhi filter me dikh rahi hai (sabka data chahiye to "Sab" chuno).</div>

      <details style={box}>
        <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 800, color: GT }}>✏️ Birthday message / offer badlo</summary>
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: C.gray, marginBottom: 4 }}>OFFER</div>
          <input value={offer} onChange={(e) => { setOffer(e.target.value); try { localStorage.setItem("staff_bday_offer", e.target.value); } catch (x) {} }} style={{ ...field, marginBottom: 10 }} />
          <div style={{ fontSize: 11, fontWeight: 800, color: C.gray, marginBottom: 4 }}>MESSAGE ({"{name}"} aur {"{offer}"} khud bhar jayenge)</div>
          <textarea rows={6} value={tpl} onChange={(e) => { setTpl(e.target.value); try { localStorage.setItem("staff_bday_tpl", e.target.value); } catch (x) {} }} style={{ ...field, resize: "vertical", fontFamily: "inherit" }} />
          <button onClick={() => { setTpl(defaultBdayTpl()); try { localStorage.removeItem("staff_bday_tpl"); } catch (x) {} }} style={{ marginTop: 8, padding: "7px 12px", border: "1px solid " + C.line, borderRadius: 8, background: "transparent", color: C.gray, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>↩ Default message</button>
        </div>
      </details>

      {loading && <div style={{ textAlign: "center", padding: 24 }}><Spinner color={G} /></div>}
      {!loading && shown.length === 0 && <div style={{ textAlign: "center", padding: 40, color: C.gray, fontSize: 13, fontWeight: 700 }}>Koi customer nahi mila</div>}
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fill, minmax(320px, 1fr))", gap: 8 }}>
        {shown.map((c) => {
          const wished = c.lastWishYear === thisYear;
          return (
            <div key={c.id} style={{ background: c.days === 0 ? (C.goldLight || C.cardAlt) : C.card, border: "1.5px solid " + (c.days === 0 ? G : C.line), borderRadius: 12, padding: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 800, fontSize: 14, color: C.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name || "Guest"}</div>
                  <div style={{ fontSize: 12, color: C.gray, fontFamily: "monospace", marginTop: 2 }}>{c.phone}</div>
                </div>
                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  {c.dob ? (
                    <>
                      <div style={{ fontSize: 12, fontWeight: 800, color: C.ink }}>🎂 {fmtDob(c.dob)}</div>
                      <div style={{ fontSize: 11, fontWeight: 800, color: c.days === 0 ? G : C.gray }}>{c.days === 0 ? "AAJ!" : c.days + " din baaki"}</div>
                    </>
                  ) : <div style={{ fontSize: 11, color: C.gray, fontWeight: 700 }}>DOB nahi</div>}
                  {c.anniversary && <div style={{ fontSize: 10, fontWeight: 800, color: G, marginTop: 3 }}>💍 {fmtDob(c.anniversary)}</div>}
                </div>
              </div>
              <div style={{ fontSize: 11, color: C.gray, marginTop: 6, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <span>Orders {Number(c.paidOrders) || 0} · {inr(c.paidSpent || 0)}</span>
                <span style={{ background: "#111", color: GT, border: "1px solid " + G, padding: "3px 8px", borderRadius: 10, fontSize: 11, fontWeight: 800 }}>Visits {Number(c.visitCount) || 0} · Stamps {Number(c.stamps) || 0}/{stampThreshold}</span>
                {c.rewardUnlocked && !c.rewardRedeemed && <span style={{ color: GT, fontWeight: 900 }}>🎁 Reward ready</span>}
                <span style={{ background: "rgba(245,158,11,0.15)", color: "#F59E0B", padding: "2px 8px", borderRadius: 10, fontSize: 10, fontWeight: 800 }}>🪙 {Number(c.coins) || 0} coins</span>
                {c.lastLogin && <span>· login {new Date(Number(c.lastLogin)).toLocaleDateString("en-IN")}</span>}
                {c.createdAt && <span>· pehli baar {new Date(Number(c.createdAt)).toLocaleDateString("en-IN")}</span>}
                {Number(c.loginCount) > 0 && <span>· {c.loginCount} baar login</span>}
                {wished && <span style={{ color: C.green, fontWeight: 800 }}>· ✅ Wish bheji</span>}
              </div>
              <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                <button type="button" onClick={() => toggleStampReward(c)} disabled={!c.rewardRedeemed && !(c.rewardUnlocked || Number(c.stamps) >= stampThreshold)} style={{ flex: 1, padding: 8, border: "1px solid " + (c.rewardRedeemed ? C.green : G), borderRadius: 8, background: c.rewardRedeemed ? "rgba(34,197,94,.12)" : "#1C1613", color: c.rewardRedeemed ? C.green : GT, fontWeight: 800, fontSize: 11, cursor: (!c.rewardRedeemed && !(c.rewardUnlocked || Number(c.stamps) >= stampThreshold)) ? "not-allowed" : "pointer", opacity: (!c.rewardRedeemed && !(c.rewardUnlocked || Number(c.stamps) >= stampThreshold)) ? 0.55 : 1, fontFamily: "inherit" }}>{c.rewardRedeemed ? "↩ Undo reward" : "🎁 Redeem reward"}</button>
                <button type="button" onClick={() => window.open(`https://wa.me/91${c.phone}?text=${encodeURIComponent("Hi! I'd like to place my order again with Eat & Park.")}`, "_blank", "noopener,noreferrer")} disabled={c.phone.length !== 10} style={{ flex: 1, padding: 8, border: 0, borderRadius: 8, background: "#25D366", color: "#fff", fontWeight: 800, fontSize: 11, cursor: c.phone.length === 10 ? "pointer" : "not-allowed", opacity: c.phone.length === 10 ? 1 : 0.55, fontFamily: "inherit" }}>WhatsApp</button>
                <button type="button" onClick={() => c.lastOrder ? onRepeatOrder?.(c.lastOrder) : toast("Is customer ka recent order lookup nahi hua", "warning")} disabled={!c.lastOrder} style={{ flex: 1, padding: 8, border: "1px solid " + C.line, borderRadius: 8, background: "transparent", color: c.lastOrder ? C.ink : C.gray, fontWeight: 800, fontSize: 11, cursor: c.lastOrder ? "pointer" : "not-allowed", opacity: c.lastOrder ? 1 : 0.55, fontFamily: "inherit" }}>↻ Reorder lookup</button>
              </div>
              <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
                <button onClick={() => sendWish(c)} disabled={!c.dob || c.phone.length !== 10} style={{ flex: 1, padding: 9, border: "none", borderRadius: 8, background: c.dob ? "#25D366" : C.line, color: c.dob ? "#fff" : C.gray, fontWeight: 800, fontSize: 12, cursor: c.dob ? "pointer" : "not-allowed", fontFamily: "inherit" }}>🎂 WhatsApp Wish</button>
                <a href={"tel:" + c.phone} style={{ padding: "9px 12px", border: "1.5px solid " + C.blue, borderRadius: 8, color: C.blue, fontWeight: 800, fontSize: 12, textDecoration: "none" }}>📞</a>
                <button onClick={() => editDob(c)} style={{ padding: "9px 12px", border: "1.5px solid " + C.line, borderRadius: 8, background: "transparent", color: C.gray, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>✎ DOB</button>
                <button onClick={() => editAnniversary(c)} style={{ padding: "9px 12px", border: "1.5px solid " + C.line, borderRadius: 8, background: "transparent", color: C.gray, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>✎ Anniversary</button>
                <button onClick={() => toggleVip(c)} style={{ padding: "9px 12px", border: "1.5px solid " + (c.isVip ? C.gold : C.line), borderRadius: 8, background: c.isVip ? C.goldLight : "transparent", color: c.isVip ? C.goldText : C.gray, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>
  {c.isVip ? "👑 Remove VIP" : "👑 Make VIP"}
</button>
              </div>
              <CustomerDueActions C={C} isMobile={isMobile} phone={c.phone} name={c.name} dueOrders={c.dueOrdersForCustomer} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) {
    tryRecover(err); // FIX-ERRBOUNDARY
      console.error("Staff app crash:", err, info);
    }
  render() {
    if (!this.state.err) return this.props.children;
    const isStaleChunk = isChunkLoadError(this.state.err);
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 20, fontFamily: "system-ui, sans-serif", background: "#F9FAFB" }}>
        <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 16, padding: 24, maxWidth: 360, textAlign: "center" }}>
          <div style={{ fontSize: 38, marginBottom: 8 }}>{isStaleChunk ? "🔄" : "⚠️"}</div>
          <div style={{ fontSize: 18, fontWeight: 800, color: "#111827", marginBottom: 6 }}>
            {isStaleChunk ? "Naya app update aaya hai" : "Kuch gadbad ho gayi"}
          </div>
          <div style={{ fontSize: 12, color: "#6B7280", marginBottom: 16, wordBreak: "break-word" }}>
            {isStaleChunk
              ? "App ka naya version load karne ke liye ek baar reload karein."
              : String(this.state.err?.message || this.state.err)}
          </div>
          <button onClick={() => hardReloadWithFreshCache()} style={{ width: "100%", padding: 13, border: "none", borderRadius: 10, background: "#DC2626", color: "#fff", fontWeight: 800, fontSize: 14, cursor: "pointer" }}>Reload</button>
        </div>
      </div>
    );
  }
}

export default function StaffApp() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <StaffAppInner />

      </ToastProvider>
    </ErrorBoundary>
  );
}
// EP-PATCH-v1

// EP-EST-v1
