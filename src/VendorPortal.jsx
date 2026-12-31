import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import {
  browserLocalPersistence,
  onAuthStateChanged,
  RecaptchaVerifier,
  setPersistence,
  signInWithPhoneNumber,
  signOut,
} from "firebase/auth";
import { addDoc, collection, doc, getDoc, getDocs, onSnapshot, query, serverTimestamp, updateDoc, where, writeBatch } from "firebase/firestore";
import { auth, db } from "./firebase";
import { getNotificationPermission, listenForegroundMessages, registerForPushNotifications } from "./utils/fcm";
import { sendPushNotification } from "./utils/sendPush";
import { vendorCategory } from "./lib/vendorCategories";
import { formatVendorName } from "./lib/vendorDisplay";
import { normalizeIndianPhone } from "./lib/vendorPhone";
import {
  buildVendorLedger,
  calculateVendorExpectedDue,
  calculateVendorReceivedStockTotal,
  calculateVendorDue,
  getVendorRequirementStatus,
  getConfirmedVendorPaymentTotal,
  openingBalanceForLedgerSlice,
} from "./lib/vendorLedger";
import { blobToDataUrl, compressVendorPhoto } from "./lib/vendorMedia";
import {
  calculateRateTotal,
  defaultRateUnitFor,
  detectSuspectRateUnit,
  findVendorRate,
  rateDiffersByMoreThanThirtyPercent,
  smartRateUnitOnUnitChange,
  STANDARD_VENDOR_UNITS,
} from "./lib/vendorRates";
import { saveQuoteAndVendorRates } from "./lib/vendorRateStore";
import "./AttendanceApp.css";
import "./VendorPortal.css";

const VENDOR_COPY = {
  en: {
    portal: "VENDOR PORTAL", languageLabel: "हिंदी", languageAria: "Switch language to Hindi",
    openMenu: "Open vendor navigation", closeMenu: "Close navigation", logout: "Logout", messagesNotifications: "Messages & Notifications",
    drawerTitle: "Vendor Portal", accountNavigation: "Account navigation", filterStatus: "Filter active section by status",
    filterMessages: "Filter messages", phonePlaceholder: "+91, 0, or 10-digit number", smsCodePlaceholder: "6-digit code",
    loading: "Loading…",
    overviewPayment: "Overview", stockRequests: "Stock Requests",
    paymentMode: "Payment mode", dueCalculation: "Due calculation",
    overviewShort: "Overview", paymentsShort: "Payments", passbookShort: "Passbook",
    pendingDue: "Pending due", paidThisMonth: "Paid this month", activeStockRequests: "Active stock",
    expectedDue: "Expected due", trendTitle: "Payments & supplies", paidLabel: "Paid", supplyLabel: "Supplies",
    trend7d: "7D", trend30d: "30D", trendAll: "All",
    settled: "Settled", dueStatus: "Due", viewReceipt: "View transaction details",
    transactionId: "Transaction ID", transactionDate: "Date", transactionMode: "Mode",
    transactionStatus: "Status", balanceAfter: "Running balance after entry",
    downloadShareReceipt: "Download / share receipt", whatsappReceipt: "WhatsApp",
    closeDialog: "Close details", noTrendData: "No payment or supply activity yet.",
    attachBillViaMessages: "Add bill photo in Messages", voiceNoteViaMessages: "Record voice note in Messages",
    paymentRequests: "Payments · requests & history", passbook: "Passbook · running balance",
    supplierAccount: "Supplier account", registeredPhone: "Registered phone",
    currentDue: "Current Due", approvedStock: "Expected due", receivedStock: "Received stock", totalPaid: "Total Paid",
    approvedOrder: "approved stock order", approvedOrders: "approved stock orders",
    openingDue: "Opening due", legacyCredit: "legacy credit", payments: "payments",
    all: "All", pending: "Requested", pendingApproval: "Waiting Approval", approved: "Approved", received: "Received", partial: "Partial", rejected: "Rejected",
    confirmed: "Paid", disputed: "Disputed", awaitingConfirmation: "Approved · awaiting your confirmation",
    confirmReceived: "Paisa mil gaya", confirmNotReceived: "Paisa nahi mila",
    paymentDetails: "Payment details",
    fromDate: "From date", toDate: "To date", requestAdvance: "Request a small / advance payment",
    amount: "Amount (₹)", cash: "Cash", upi: "UPI", bank: "Bank", optionalNote: "Optional note",
    submitRequest: "Submit request", sendPaymentRequest: "Send payment request",
    sending: "Sending…", sendWhatsApp: "Send Request on WhatsApp",
    dismiss: "Dismiss", dateUnavailable: "Date unavailable", vendorToQuote: "Vendor to quote",
    rateByVendor: "Rate by Vendor", grandTotal: "Grand total",
    deliveredQuantity: "Delivered quantity", unitRate: "Unit rate", itemTotal: "Item total",
    markFree: "Mark this requirement free / zero cost", optionalRemark: "Optional remark / price correction",
    approveSubmit: "Approve & Submit", rejectAction: "Reject",
    noStockRequests: "No stock requests match these filters.",
    noPaymentRequests: "No payment requests match these filters.",
    noTransactions: "No transactions in this date range.",
    passbookTitle: "Passbook · running balance", paid: "Paid", balance: "Balance",
    remainingBalance: "Remaining balance", advanceBalance: "Advance",
    openingBalanceRow: "Opening balance", beforeEntries: "Before shown entries",
    notDeductedYet: "Not deducted from balance yet",
    allMessages: "All", unread: "Unread", read: "Read", messageHelp: "Send a question to the restaurant or read its announcements and replies.",
    messageInput: "Message the restaurant", messagePlaceholder: "Ask about a stock rate, approval, or payment…",
    sendMessage: "Send message", sendingMessage: "Sending message…", noMessages: "No messages match these filters.",
    announcement: "Announcement", notification: "Notification", message: "Message", you: "You",
    voiceNote: "Voice note", billPhoto: "Bill / slip photo", recordVoice: "Record voice note",
    stopRecording: "Stop recording", attachPhoto: "Attach bill / slip photo", removeAttachment: "Remove attachment",
    attachmentReady: "Attachment ready. Tap Send message.", quickReplies: "Quick replies",
    quickOkay: "Okay, understood", quickStock: "On the way with stock", quickCall: "Please call me",
    speakCurrentDue: "Listen to current due", speakApprovedStock: "Listen to expected due",
    speakTotalPaid: "Listen to total paid", speakMonthlyPaid: "Listen to this month's payments",
    speakMessage: "Listen to message",
    noMicrophone: "Voice recording is not supported in this browser.",
    microphoneDenied: "Microphone access was denied. Allow microphone access and try again.",
    recordingTooLarge: "This voice note is too large. Record a shorter note.",
    speechUnavailable: "Read-aloud is not supported in this browser.",
    languageSaveFailed: "Language could not be saved on this device.",
    loginTitle: "Vendor login", verifyPhoneHelp: "Verify the phone number registered with the restaurant to view your account ledger.",
    registeredPhoneLabel: "Registered phone number", sendSmsHelp: "Firebase will send a one-time SMS verification code to the registered phone.",
    sendSms: "Send verification code", sendingSms: "Sending SMS…", enterSms: "Enter the SMS code sent to",
    smsCode: "SMS verification code", verifySignIn: "Verify and sign in", verifying: "Verifying…",
    changePhone: "Change phone number", returnCustomer: "Return to customer ordering",
    useAnotherPhone: "Use another phone", phoneUnlinked: "This phone is not linked to an active vendor account. Contact the restaurant administrator.",
    checkingAccount: "Checking vendor account…", openingHelp: "View your account overview and current due.",
    stockHelp: "Review stock requests and submit delivered quantities and rates.",
    paymentHelp: "Request a payment and review its status and history.", passbookHelp: "Review your date-wise ledger and running balance.",
    languageSwitchFailed: "Could not save your language preference.",
  },
  hi: {
    portal: "विक्रेता पोर्टल", languageLabel: "EN", languageAria: "Switch language to English",
    openMenu: "विक्रेता मेनू खोलें", closeMenu: "मेनू बंद करें", logout: "लॉग आउट", messagesNotifications: "संदेश और सूचनाएँ",
    drawerTitle: "विक्रेता पोर्टल", accountNavigation: "खाता मेनू", filterStatus: "स्थिति के अनुसार फ़िल्टर करें",
    filterMessages: "संदेश फ़िल्टर करें", phonePlaceholder: "+91, 0 या 10 अंकों का नंबर", smsCodePlaceholder: "6 अंकों का कोड",
    loading: "लोड हो रहा है…",
    overviewPayment: "खाता", stockRequests: "स्टॉक अनुरोध",
    paymentMode: "भुगतान का तरीका", dueCalculation: "बाकी रकम की गणना",
    overviewShort: "खाता", paymentsShort: "भुगतान", passbookShort: "पासबुक",
    pendingDue: "बाकी राशि", paidThisMonth: "इस महीने दिया", activeStockRequests: "चालू स्टॉक",
    expectedDue: "अनुमानित बाकी", trendTitle: "भुगतान और सामान", paidLabel: "दिया", supplyLabel: "सामान",
    trend7d: "7 दिन", trend30d: "30 दिन", trendAll: "सभी",
    settled: "बाकी नहीं", dueStatus: "बाकी है", viewReceipt: "लेन-देन विवरण देखें",
    transactionId: "लेन-देन आईडी", transactionDate: "तारीख", transactionMode: "तरीका",
    transactionStatus: "स्थिति", balanceAfter: "लेन-देन के बाद बाकी",
    downloadShareReceipt: "रसीद डाउनलोड / साझा करें", whatsappReceipt: "WhatsApp",
    closeDialog: "विवरण बंद करें", noTrendData: "अभी भुगतान या सामान की गतिविधि नहीं है।",
    attachBillViaMessages: "संदेश में बिल की फोटो जोड़ें", voiceNoteViaMessages: "संदेश में आवाज़ रिकॉर्ड करें",
    paymentRequests: "भुगतान · अनुरोध और इतिहास", passbook: "पासबुक · बाकी रकम",
    supplierAccount: "विक्रेता खाता", registeredPhone: "पंजीकृत फोन",
    currentDue: "अभी बाकी", approvedStock: "अनुमानित बाकी", receivedStock: "मिला हुआ सामान", totalPaid: "कुल भुगतान",
    approvedOrder: "स्वीकृत स्टॉक ऑर्डर", approvedOrders: "स्वीकृत स्टॉक ऑर्डर",
    openingDue: "पहले से बाकी", legacyCredit: "पुराना उधार", payments: "भुगतान",
    all: "सभी", pending: "अनुरोधित", pendingApproval: "मंजूरी बाकी", approved: "स्वीकृत", received: "मिला", partial: "आंशिक मिला", rejected: "अस्वीकृत",
    confirmed: "भुगतान हुआ", disputed: "भुगतान नहीं मिला", awaitingConfirmation: "स्वीकृत · आपकी पुष्टि बाकी",
    confirmReceived: "पैसा मिल गया", confirmNotReceived: "पैसा नहीं मिला",
    paymentDetails: "भुगतान विवरण",
    fromDate: "इस तारीख से", toDate: "इस तारीख तक", requestAdvance: "थोड़े / एडवांस भुगतान का अनुरोध",
    amount: "रकम (₹)", cash: "नकद", upi: "UPI", bank: "बैंक", optionalNote: "वैकल्पिक जानकारी",
    submitRequest: "अनुरोध भेजें", sendPaymentRequest: "भुगतान अनुरोध भेजें",
    sending: "भेज रहे हैं…", sendWhatsApp: "WhatsApp पर अनुरोध भेजें",
    dismiss: "हटाएँ", dateUnavailable: "तारीख उपलब्ध नहीं", vendorToQuote: "विक्रेता कीमत बताएगा",
    rateByVendor: "विक्रेता की कीमत", grandTotal: "कुल रकम",
    deliveredQuantity: "दी गई मात्रा", unitRate: "एक की कीमत", itemTotal: "सामान की रकम",
    markFree: "इस सामान को मुफ्त / शून्य रकम मानें", optionalRemark: "वैकल्पिक टिप्पणी / कीमत सुधार",
    approveSubmit: "स्वीकार करें और भेजें", rejectAction: "मना करें",
    noStockRequests: "इस फ़िल्टर में कोई स्टॉक अनुरोध नहीं है।",
    noPaymentRequests: "इस फ़िल्टर में कोई भुगतान अनुरोध नहीं है।",
    noTransactions: "इस तारीख में कोई लेन-देन नहीं है।",
    passbookTitle: "पासबुक · बाकी रकम", paid: "भुगतान हुआ", balance: "बाकी",
    remainingBalance: "शेष बाकी", advanceBalance: "एडवांस",
    openingBalanceRow: "शुरुआती बाकी", beforeEntries: "दिखाए गए लेन-देन से पहले",
    notDeductedYet: "अभी बाकी से घटाया नहीं गया",
    allMessages: "सभी", unread: "नए", read: "पढ़े गए", messageHelp: "रेस्टोरेंट को सवाल भेजें या उनके संदेश और सूचनाएँ पढ़ें।",
    messageInput: "रेस्टोरेंट को संदेश", messagePlaceholder: "स्टॉक की कीमत, मंजूरी या भुगतान के बारे में पूछें…",
    sendMessage: "संदेश भेजें", sendingMessage: "संदेश भेज रहे हैं…", noMessages: "इस फ़िल्टर में कोई संदेश नहीं है।",
    announcement: "सूचना", notification: "अलर्ट", message: "संदेश", you: "आप",
    voiceNote: "आवाज़ संदेश", billPhoto: "बिल / पर्ची की फोटो", recordVoice: "आवाज़ रिकॉर्ड करें",
    stopRecording: "रिकॉर्डिंग रोकें", attachPhoto: "बिल / पर्ची की फोटो जोड़ें", removeAttachment: "फोटो हटाएँ",
    attachmentReady: "फाइल तैयार है। भेजने के लिए संदेश बटन दबाएँ।", quickReplies: "जल्दी जवाब",
    quickOkay: "ठीक है, समझ गया", quickStock: "सामान लेकर आ रहा हूँ", quickCall: "मुझे कॉल कर लीजिए",
    speakCurrentDue: "बाकी रकम सुनें", speakApprovedStock: "अनुमानित बाकी सुनें",
    speakTotalPaid: "कुल भुगतान सुनें", speakMonthlyPaid: "इस महीने का भुगतान सुनें",
    speakMessage: "संदेश सुनें",
    noMicrophone: "इस ब्राउज़र में आवाज़ रिकॉर्ड नहीं हो सकती।",
    microphoneDenied: "माइक्रोफोन की अनुमति नहीं मिली। अनुमति देकर फिर कोशिश करें।",
    recordingTooLarge: "आवाज़ संदेश बड़ा है। छोटा संदेश रिकॉर्ड करें।",
    speechUnavailable: "इस ब्राउज़र में पढ़कर सुनाने की सुविधा नहीं है।",
    languageSaveFailed: "इस डिवाइस पर भाषा की पसंद सेव नहीं हो सकी।",
    loginTitle: "विक्रेता लॉग इन", verifyPhoneHelp: "अपना खाता देखने के लिए रेस्टोरेंट में दर्ज फोन नंबर की पुष्टि करें।",
    registeredPhoneLabel: "पंजीकृत फोन नंबर", sendSmsHelp: "आपके पंजीकृत फोन पर SMS पुष्टि कोड भेजा जाएगा।",
    sendSms: "पुष्टि कोड भेजें", sendingSms: "SMS भेज रहे हैं…", enterSms: "इस नंबर पर भेजा SMS कोड लिखें",
    smsCode: "SMS पुष्टि कोड", verifySignIn: "पुष्टि करके लॉग इन करें", verifying: "पुष्टि हो रही है…",
    changePhone: "फोन नंबर बदलें", returnCustomer: "ग्राहक ऑर्डर पर लौटें",
    useAnotherPhone: "दूसरा फोन इस्तेमाल करें", phoneUnlinked: "यह फोन सक्रिय विक्रेता खाते से जुड़ा नहीं है। रेस्टोरेंट से संपर्क करें।",
    checkingAccount: "विक्रेता खाता जाँच रहे हैं…", openingHelp: "खाते की जानकारी और बाकी रकम देखें।",
    stockHelp: "स्टॉक अनुरोध देखें और दी गई मात्रा व कीमत भेजें।",
    paymentHelp: "भुगतान अनुरोध करें और उनकी स्थिति व इतिहास देखें।", passbookHelp: "तारीख के अनुसार लेन-देन और बाकी रकम देखें।",
    languageSwitchFailed: "भाषा की पसंद सेव नहीं हो सकी।",
  },
};

const CATEGORY_COPY = {
  "Gas & Fuel": "गैस और ईंधन",
  "Vegetables & Fruits": "सब्ज़ियाँ और फल",
  "Dairy & Poultry": "डेयरी और पोल्ट्री",
  "Grocery & Dry Goods": "किराना और सूखा सामान",
  Packaging: "पैकेजिंग",
  Beverages: "पेय पदार्थ",
  Other: "अन्य",
};

const VENDOR_NOTICES_HI = {
  "Enter a valid 10-digit Indian mobile number.": "सही 10 अंकों का भारतीय मोबाइल नंबर लिखें।",
  "Sign in with SMS verification using the phone number registered to your vendor account.": "अपने विक्रेता खाते में दर्ज फोन नंबर से SMS पुष्टि करके लॉग इन करें।",
  "This phone number is not registered to a vendor account. Contact the restaurant administrator.": "यह फोन नंबर किसी विक्रेता खाते में दर्ज नहीं है। रेस्टोरेंट एडमिन से संपर्क करें।",
  "This phone number is linked to multiple vendor accounts. Contact the restaurant administrator.": "यह फोन नंबर कई विक्रेता खातों से जुड़ा है। रेस्टोरेंट एडमिन से संपर्क करें।",
  "Phone login is disabled for this vendor account. Contact the restaurant administrator.": "इस विक्रेता खाते का फोन लॉग इन बंद है। रेस्टोरेंट एडमिन से संपर्क करें।",
  "This vendor login is disabled. Contact the restaurant administrator.": "इस विक्रेता खाते का लॉग इन बंद है। रेस्टोरेंट एडमिन से संपर्क करें।",
  "Enter the six-digit SMS verification code.": "छह अंकों का SMS पुष्टि कोड लिखें।",
  "Enter a valid delivered quantity and either a unit rate or item total for every item.": "हर सामान की सही मात्रा और प्रति इकाई कीमत या कुल रकम लिखें।",
  "Confirm that the entire requirement is free / zero cost before approving.": "मंजूरी से पहले पुष्टि करें कि पूरा सामान मुफ्त है।",
  "The total amount is invalid or exceeds the allowed limit.": "कुल रकम सही नहीं है या तय सीमा से अधिक है।",
  "This stock requirement has no valid item rows.": "इस स्टॉक अनुरोध में सामान की सही जानकारी नहीं है।",
  "Enter a valid payment amount greater than zero.": "शून्य से अधिक सही भुगतान रकम लिखें।",
  "Enter a message of 1–2,000 characters.": "1 से 2,000 अक्षरों का संदेश लिखें।",
  "Request saved as Requested. Send it to the restaurant on WhatsApp.": "अनुरोध Requested स्थिति में सेव हुआ। इसे WhatsApp पर रेस्टोरेंट को भेजें।",
  "Request saved as Requested. The restaurant WhatsApp number is not configured.": "अनुरोध Requested स्थिति में सेव हुआ। रेस्टोरेंट का WhatsApp नंबर सेट नहीं है।",
  "Enter a valid Indian mobile number.": "सही भारतीय मोबाइल नंबर लिखें।",
  "That SMS code is incorrect. Check it and try again.": "SMS कोड गलत है। जाँचकर फिर कोशिश करें।",
  "That SMS code has expired. Request a new code.": "SMS कोड की अवधि खत्म हो गई। नया कोड मँगाएँ।",
  "Too many attempts. Wait a while before trying again.": "बहुत कोशिशें हुईं। थोड़ी देर बाद फिर कोशिश करें।",
  "SMS quota has been reached. Contact the restaurant administrator.": "SMS की सीमा पूरी हो गई। रेस्टोरेंट एडमिन से संपर्क करें।",
  "Phone sign-in is not enabled for this Firebase project.": "इस Firebase प्रोजेक्ट में फोन लॉग इन चालू नहीं है।",
  "Phone verification failed. Check this site's Firebase authorized domain and retry.": "फोन पुष्टि नहीं हुई। Firebase में साइट का अधिकृत डोमेन जाँचें।",
  "This site is not authorized for Firebase Phone Authentication.": "यह साइट Firebase फोन पुष्टि के लिए अधिकृत नहीं है।",
  "Something went wrong. Please try again.": "कुछ गड़बड़ हुई। फिर कोशिश करें।",
};

function localizeVendorNotice(value, language) {
  if (language !== "hi" || !value) return value;
  if (VENDOR_NOTICES_HI[value]) return VENDOR_NOTICES_HI[value];
  const prefixes = [
    ["Could not load your vendor account: ", "विक्रेता खाता नहीं खुल सका: "],
    ["Could not refresh vendor account: ", "विक्रेता खाता रीफ़्रेश नहीं हो सका: "],
    ["Could not load messages: ", "संदेश नहीं खुल सके: "],
    ["Could not mark messages as read: ", "संदेश पढ़े हुए नहीं दिखा सके: "],
    ["Could not load payment-request contact settings: ", "भुगतान संपर्क की सेटिंग नहीं खुली: "],
    ["Could not load your ledger: ", "पासबुक नहीं खुल सकी: "],
    ["Could not sign out: ", "लॉग आउट नहीं हो सका: "],
    ["Could not update stock requirement: ", "स्टॉक अनुरोध अपडेट नहीं हुआ: "],
    ["Could not submit payment request: ", "भुगतान अनुरोध नहीं भेजा जा सका: "],
    ["Could not send message: ", "संदेश नहीं भेजा जा सका: "],
  ];
  const prefix = prefixes.find(([english]) => value.startsWith(english));
  return prefix ? prefix[1] + value.slice(prefix[0].length) : value;
}

function currency(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

function dateKeyForLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function localDateFromKey(value) {
  const [year, month, day] = String(value || "").split("-").map(Number);
  return year && month && day ? new Date(year, month - 1, day, 12) : null;
}

function formatLedgerDate(value, language, options = { day: "numeric", month: "short", year: "numeric" }) {
  const date = localDateFromKey(value);
  return date ? date.toLocaleDateString(language === "hi" ? "hi-IN" : "en-IN", options) : value;
}

function makeTrendPeriods(range, ledger, language, currentDateKey = dateKey()) {
  const parsedToday = localDateFromKey(currentDateKey);
  const today = parsedToday || localDateFromKey(dateKey());
  const periods = [];
  const makePeriod = (from, to, label) => ({
    from: dateKeyForLocalDate(from),
    to: dateKeyForLocalDate(to),
    label,
  });
  const labelForDay = (date, options) => date.toLocaleDateString(
    language === "hi" ? "hi-IN" : "en-IN",
    options,
  );

  if (range === "7d") {
    for (let offset = 6; offset >= 0; offset -= 1) {
      const date = new Date(today);
      date.setDate(date.getDate() - offset);
      periods.push(makePeriod(date, date, labelForDay(date, { weekday: "short" })));
    }
  } else if (range === "30d") {
    const start = new Date(today);
    start.setDate(start.getDate() - 29);
    for (let index = 0; index < 5; index += 1) {
      const from = new Date(start);
      from.setDate(from.getDate() + index * 6);
      const to = new Date(from);
      to.setDate(to.getDate() + 5);
      if (to > today) to.setTime(today.getTime());
      periods.push(makePeriod(from, to, labelForDay(from, { day: "numeric", month: "short" })));
    }
  } else {
    const dates = ledger.map((entry) => localDateFromKey(entry.date)).filter(Boolean);
    const earliest = dates.length
      ? dates.reduce((first, date) => date < first ? date : first)
      : today;
    const cursor = new Date(earliest.getFullYear(), earliest.getMonth(), 1, 12);
    const lastMonth = new Date(today.getFullYear(), today.getMonth(), 1, 12);
    while (cursor <= lastMonth) {
      const from = new Date(cursor);
      const to = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0, 12);
      periods.push(makePeriod(
        from,
        to > today ? today : to,
        labelForDay(from, { month: "short", year: "2-digit" }),
      ));
      cursor.setMonth(cursor.getMonth() + 1);
    }
  }

  return periods.map((period) => {
    const entries = ledger.filter((entry) => entry.date >= period.from && entry.date <= period.to);
    return {
      ...period,
      paid: entries.reduce((sum, entry) =>
        sum + (entry.kind === "payment" && entry.delta < 0 ? Math.abs(entry.delta) : 0), 0),
      supplies: entries.reduce((sum, entry) =>
        sum + (entry.kind === "purchase" ? Math.max(0, entry.delta) : 0), 0),
    };
  });
}

function ledgerDisplayAmount(entry) {
  const amount = Math.abs(Number(entry.amount ?? entry.delta) || 0);
  if (entry.kind === "payment" && entry.delta < 0) return `+${currency(amount)}`;
  if (entry.kind === "purchase" && entry.delta > 0) return `−${currency(amount)}`;
  return currency(amount);
}

function StatusBadge({ value, language = "en" }) {
  const status = String(value || "Pending").toLowerCase();
  const label = language === "hi"
    ? ({
      "pending vendor approval": "विक्रेता की मंजूरी बाकी",
      pending_approval: "एडमिन की मंजूरी बाकी",
      pending: "अनुरोधित",
      requested: "अनुरोधित",
      approved: "स्वीकृत",
      received: "सामान मिला",
      partial: "आंशिक सामान मिला",
      confirmed: "पुष्टि हुई",
      disputed: "भुगतान नहीं मिला",
      rejected: "अस्वीकृत",
      paid: "भुगतान हुआ",
    }[status] || value)
    : ({
      pending_approval: "Waiting for Admin Approval",
      approved: "Approved",
      rejected: "Rejected",
    }[status] || value);
  return <span className="vendor-status" data-status={status}>{label || "Pending"}</span>;
}

function dateKey() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
const nowMillis = () => Date.now();
const rateDateLabel = (value) => {
  const date = value?.toDate ? value.toDate() : new Date(Number(value) || value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
  });
};

function errorText(error) {
  const messages = {
    "auth/invalid-phone-number": "Enter a valid Indian mobile number.",
    "auth/invalid-verification-code": "That SMS code is incorrect. Check it and try again.",
    "auth/code-expired": "That SMS code has expired. Request a new code.",
    "auth/too-many-requests": "Too many attempts. Wait a while before trying again.",
    "auth/quota-exceeded": "SMS quota has been reached. Contact the restaurant administrator.",
    "auth/operation-not-allowed": "Phone sign-in is not enabled for this Firebase project.",
    "auth/captcha-check-failed": "Phone verification failed. Check this site's Firebase authorized domain and retry.",
    "auth/unauthorized-domain": "This site is not authorized for Firebase Phone Authentication.",
    "permission-denied": "Could not verify vendor access. Ensure the updated Firestore rules are deployed, then contact the restaurant administrator.",
  };
  return messages[error?.code] || error?.message || "Something went wrong. Please try again.";
}

function toMillisSafe(value) {
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (typeof value?.seconds === "number") return value.seconds * 1000;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function sortNewestFirst(left, right) {
  return String(right.date || "").localeCompare(String(left.date || ""))
    || toMillisSafe(right.createdAt) - toMillisSafe(left.createdAt);
}

export default function VendorPortal() {
  const vendorRequestRef = useRef(0);
  const ledgerRequestRef = useRef(0);
  const initialLedgerSnapshotsRef = useRef(0);
  const recaptchaRef = useRef(null);
  const pendingMessageReadsRef = useRef(new Set());
  const [authUser, setAuthUser] = useState(null);
  const [language, setLanguage] = useState(() => {
    try {
      return window.localStorage.getItem("vendor_portal_language") === "hi" ? "hi" : "en";
    } catch {
      return "en";
    }
  });
  const [vendor, setVendor] = useState(null);
  const [phone, setPhone] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [confirmationResult, setConfirmationResult] = useState(null);
  const [sendingCode, setSendingCode] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [vendorLoading, setVendorLoading] = useState(true);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [purchases, setPurchases] = useState([]);
  const [payments, setPayments] = useState([]);
  const [requirements, setRequirements] = useState([]);
  const [vendorRates, setVendorRates] = useState([]);
  const [paymentRequests, setPaymentRequests] = useState([]);
  const [paymentRequestForm, setPaymentRequestForm] = useState({ amount: "", note: "", mode: "cash" });
  const [paymentResponseId, setPaymentResponseId] = useState("");
  const [respondingRequirementId, setRespondingRequirementId] = useState("");
  const [requirementRemarks, setRequirementRemarks] = useState({});
  const [requestSending, setRequestSending] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeSection, setActiveSection] = useState("overview");
  const [trendRange, setTrendRange] = useState("7d");
  const [selectedLedgerEntry, setSelectedLedgerEntry] = useState(null);
  const [todayKey] = useState(() => dateKey());
  const [messages, setMessages] = useState([]);
  const [messageDraft, setMessageDraft] = useState("");
  const [messageSending, setMessageSending] = useState(false);
  const [messageError, setMessageError] = useState("");
  const [messageFilter, setMessageFilter] = useState("all");
  const [messageAttachment, setMessageAttachment] = useState(null);
  const [messageRecording, setMessageRecording] = useState(false);
  const [pushState, setPushState] = useState(() => getNotificationPermission());
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatusMsg, setPushStatusMsg] = useState("");
  const [foregroundBanner, setForegroundBanner] = useState(null);
  const [error, setError] = useState("");
  const [ledgerError, setLedgerError] = useState("");
  const [requirementQuotes, setRequirementQuotes] = useState({});
  const [requirementPhotos, setRequirementPhotos] = useState({});
  const [freeRequirements, setFreeRequirements] = useState({});
  const [directStockOpen, setDirectStockOpen] = useState(false);
  const [editingDirectStockId, setEditingDirectStockId] = useState("");
  const [directStockSaving, setDirectStockSaving] = useState(false);
  const [directStockNotice, setDirectStockNotice] = useState("");
  const [directStockNote, setDirectStockNote] = useState("");
  const [directStockItems, setDirectStockItems] = useState([
    { name: "", quantity: "", unit: "", unitPrice: "" },
  ]);
  const [adminWhatsAppNumber, setAdminWhatsAppNumber] = useState("");
  const [paymentRequestShareUrl, setPaymentRequestShareUrl] = useState("");
  const [paymentRequestNotice, setPaymentRequestNotice] = useState("");
  const mediaRecorderRef = useRef(null);
  const recordingStreamRef = useRef(null);
  const recordingChunksRef = useRef([]);
  const recordingBytesRef = useRef(0);
  const recordingTimeoutRef = useRef(null);
  const t = (key) => VENDOR_COPY[language][key] || VENDOR_COPY.en[key] || key;
  const localize = (value) => localizeVendorNotice(value, language);
  const categoryLabel = (category) => language === "hi"
    ? CATEGORY_COPY[category] || category
    : category;

  const respondToPaymentRequest = async (item, status) => {
    if (item.status !== "Approved" || item.confirmationRequired !== true
      || !["Confirmed", "Disputed"].includes(status) || paymentResponseId) return;
    setPaymentResponseId(item.id);
    setLedgerError("");
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "vendorPaymentRequests", item.id), { status });
      if (status === "Disputed") {
        const notificationRef = doc(db, "vendorMessages", `payment-dispute-${item.id}`);
        batch.set(notificationRef, {
          vendorId: vendor.id,
          senderRole: "vendor",
          senderId: authUser.uid,
          senderName: vendor.name,
          body: `Payment not received: ${currency(item.approvedAmount)} (request ${item.id})${item.reference ? ` · Ref / UTR ${item.reference}` : ""}.`,
          type: "notification",
          date: dateKey(),
          createdAt: nowMillis(),
          readByVendor: true,
          readByAdmin: false,
          broadcast: false,
          paymentRequestId: item.id,
        });
      }
      await batch.commit();
    } catch (actionError) {
      setLedgerError("Could not update payment confirmation: " + errorText(actionError));
    } finally {
      setPaymentResponseId("");
    }
  };

  const toggleLanguage = () => {
    const nextLanguage = language === "en" ? "hi" : "en";
    setLanguage(nextLanguage);
    try {
      window.localStorage.setItem("vendor_portal_language", nextLanguage);
    } catch {
      setError(VENDOR_COPY[nextLanguage].languageSaveFailed);
    }
  };

  const speakAloud = (text) => {
    if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
      setError(t("speechUnavailable"));
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = language === "hi" ? "hi-IN" : "en-IN";
    window.speechSynthesis.speak(utterance);
  };

  const readButton = (text, label) => (
    <button type="button" className="vendor-portal-read-button" aria-label={label}
      title={label} onClick={() => speakAloud(text)}>🔊</button>
  );

  const loadVendor = useCallback(async (user) => {
    const requestId = ++vendorRequestRef.current;
    setError("");
    setVendor(null);
    setPurchases([]);
    setPayments([]);
    setRequirements([]);
    setPaymentRequests([]);
    setMessages([]);
    setMessageError("");
    setActiveSection("overview");
    setDrawerOpen(false);
    pendingMessageReadsRef.current.clear();
    setLedgerError("");
    setLedgerLoading(false);
    setVendorLoading(true);
    try {
      const token = await user.getIdTokenResult();
      let accountSnapshot;
      const vendorId = token.claims.vendorId;
      if (typeof vendorId === "string" && token.claims.vendorRole === "vendor") {
        accountSnapshot = await getDoc(doc(db, "vendors", vendorId));
      } else {
        const normalizedPhone = normalizeIndianPhone(user.phoneNumber || token.claims.phone_number);
        if (!normalizedPhone) {
          setError("Sign in with SMS verification using the phone number registered to your vendor account.");
          return;
        }
        const matches = await getDocs(query(
          collection(db, "vendors"),
          where("phone", "==", normalizedPhone),
        ));
        if (matches.empty) {
          setError("This phone number is not registered to a vendor account. Contact the restaurant administrator.");
          return;
        }
        if (matches.size !== 1) {
          setError("This phone number is linked to multiple vendor accounts. Contact the restaurant administrator.");
          return;
        }
        accountSnapshot = matches.docs[0];
      }
      if (requestId !== vendorRequestRef.current) return;
      if (!accountSnapshot.exists()) {
        setError("This phone number is not registered to a vendor account. Contact the restaurant administrator.");
        return;
      }
      if (accountSnapshot.data().active === false || accountSnapshot.data().loginEnabled !== true) {
        setError("Phone login is disabled for this vendor account. Contact the restaurant administrator.");
        return;
      }
      setLedgerLoading(true);
      setVendor({ id: accountSnapshot.id, ...accountSnapshot.data() });
    } catch (loadError) {
      if (requestId === vendorRequestRef.current) setError("Could not load your vendor account: " + errorText(loadError));
    } finally {
      if (requestId === vendorRequestRef.current) setVendorLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      if (user) {
        loadVendor(user);
      } else {
        vendorRequestRef.current += 1;
        setVendor(null);
        setVendorLoading(false);
        setLedgerLoading(false);
        setPurchases([]);
        setPayments([]);
        setRequirements([]);
        setPaymentRequests([]);
        setMessages([]);
        setMessageError("");
        setActiveSection("overview");
        setDrawerOpen(false);
        pendingMessageReadsRef.current.clear();
        setConfirmationResult(null);
        setSmsCode("");
      }
    });
    return () => {
      unsubscribe();
      vendorRequestRef.current += 1;
    };
  }, [loadVendor]);

  useEffect(() => () => {
    recaptchaRef.current?.clear();
    recaptchaRef.current = null;
    if (recordingTimeoutRef.current) window.clearTimeout(recordingTimeoutRef.current);
    if (mediaRecorderRef.current?.state === "recording") mediaRecorderRef.current.stop();
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    window.speechSynthesis?.cancel();
  }, []);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [drawerOpen]);

  useEffect(() => {
    if (!vendor?.id) return undefined;
    return onSnapshot(doc(db, "vendors", vendor.id), (snapshot) => {
      if (!snapshot.exists() || snapshot.data().active === false || snapshot.data().loginEnabled !== true) {
        setVendor(null);
        setError("This vendor login is disabled. Contact the restaurant administrator.");
        setLedgerLoading(false);
        return;
      }
      setVendor({ id: snapshot.id, ...snapshot.data() });
    }, (loadError) => {
      setError("Could not refresh vendor account: " + errorText(loadError));
    });
  }, [vendor?.id]);

  useEffect(() => {
    if (!vendor?.id) return undefined;
    return listenForegroundMessages((payload) => {
      const title = payload?.notification?.title || payload?.data?.title || "Eat & Park Restaurant";
      const body = payload?.notification?.body || payload?.data?.body || "";
      try {
        const audio = new Audio("https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3");
        audio.volume = 0.6;
        audio.play().catch(() => {});
      } catch {
        // Ignore audio playback errors safely
      }
      setForegroundBanner({ title, body, at: Date.now() });
    });
  }, [vendor?.id]);

  useEffect(() => {
    if (!foregroundBanner) return undefined;
    const timer = setTimeout(() => setForegroundBanner(null), 6000);
    return () => clearTimeout(timer);
  }, [foregroundBanner]);

  const handleEnablePush = async () => {
    if (!vendor?.id || pushBusy) return;
    setPushBusy(true);
    try {
      const result = await registerForPushNotifications(vendor.id, "vendor");
      setPushState(result.status);
      setPushStatusMsg(result.message);
    } finally {
      setPushBusy(false);
    }
  };

  useEffect(() => {
    if (!vendor?.id) return undefined;
    return onSnapshot(query(collection(db, "vendorMessages"), where("vendorId", "==", vendor.id)), (snapshot) => {
      setMessages(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
        .sort((left, right) => Number(left.createdAt || 0) - Number(right.createdAt || 0)));
    }, (loadError) => {
      console.error("Could not load vendor messages:", loadError);
      setMessageError("Could not load messages: " + errorText(loadError));
    });
  }, [vendor?.id]);

  useEffect(() => {
    if (!vendor?.id || activeSection !== "messages") return undefined;
    const unread = messages.filter((message) =>
      message.senderRole === "admin" && message.readByVendor !== true
      && !pendingMessageReadsRef.current.has(message.id));
    if (!unread.length) return undefined;
    unread.forEach((message) => pendingMessageReadsRef.current.add(message.id));
    const markAsRead = async () => {
      try {
        for (let index = 0; index < unread.length; index += 10) {
          const batch = writeBatch(db);
          unread.slice(index, index + 10).forEach((message) => {
            batch.update(doc(db, "vendorMessages", message.id), {
              readByVendor: true,
              readByVendorAt: nowMillis(),
            });
          });
          await batch.commit();
        }
      } catch (readError) {
        setMessageError("Could not mark messages as read: " + errorText(readError));
        unread.forEach((message) => pendingMessageReadsRef.current.delete(message.id));
      }
    };
    markAsRead();
    return undefined;
  }, [activeSection, messages, vendor?.id]);

  useEffect(() => {
    if (!vendor?.id) {
      return undefined;
    }
    return onSnapshot(doc(db, "vendorSettings", "main"), (snapshot) => {
      setAdminWhatsAppNumber(snapshot.exists() ? snapshot.data().adminWhatsAppNumber || "" : "");
    }, (settingsError) => {
      console.error("Could not load vendor settings:", settingsError);
      setLedgerError("Could not load payment-request contact settings: " + errorText(settingsError));
    });
  }, [vendor?.id]);

  useEffect(() => {
    if (!vendor?.id) {
      return undefined;
    }
    return onSnapshot(query(
      collection(db, "vendorRates"),
      where("vendorId", "==", vendor.id),
    ), (snapshot) => {
      setVendorRates(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
    }, (loadError) => {
      console.error("Could not load saved vendor rates:", loadError);
      setLedgerError("Could not load saved rates: " + errorText(loadError));
    });
  }, [vendor?.id]);

  useEffect(() => {
    if (!vendor) {
      return undefined;
    }

    const requestId = ++ledgerRequestRef.current;
    initialLedgerSnapshotsRef.current = 0;
    const markLoaded = () => {
      initialLedgerSnapshotsRef.current += 1;
      if (initialLedgerSnapshotsRef.current === 4 && requestId === ledgerRequestRef.current) setLedgerLoading(false);
    };
    const handleError = (loadError) => {
      if (requestId !== ledgerRequestRef.current) return;
      setLedgerError("Could not load your ledger: " + errorText(loadError));
      setLedgerLoading(false);
    };
    const unsubscribers = [
      onSnapshot(query(collection(db, "expenses"), where("vendorId", "==", vendor.id)), (snapshot) => {
        if (requestId !== ledgerRequestRef.current) return;
        setPurchases(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
          .filter((item) => item.mode === "credit").sort(sortNewestFirst));
        markLoaded();
      }, handleError),
      onSnapshot(query(collection(db, "vendorPayments"), where("vendorId", "==", vendor.id)), (snapshot) => {
        if (requestId !== ledgerRequestRef.current) return;
        setPayments(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort(sortNewestFirst));
        markLoaded();
      }, handleError),
      onSnapshot(query(collection(db, "vendorRequirements"), where("vendorId", "==", vendor.id)), (snapshot) => {
        if (requestId !== ledgerRequestRef.current) return;
        setRequirements(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort(sortNewestFirst));
        markLoaded();
      }, handleError),
      onSnapshot(query(collection(db, "vendorPaymentRequests"), where("vendorId", "==", vendor.id)), (snapshot) => {
        if (requestId !== ledgerRequestRef.current) return;
        setPaymentRequests(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort(sortNewestFirst));
        markLoaded();
      }, handleError),
    ];
    return () => {
      ledgerRequestRef.current += 1;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [vendor]);

  const sendSmsCode = async () => {
    if (sendingCode || verifying) return;
    const normalizedPhone = normalizeIndianPhone(phone);
    if (!normalizedPhone) {
      setError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    setError("");
    setSendingCode(true);
    try {
      await setPersistence(auth, browserLocalPersistence);
      if (!recaptchaRef.current) {
        recaptchaRef.current = new RecaptchaVerifier(auth, "vendor-phone-recaptcha", {
          size: "invisible",
        });
      }
      const result = await signInWithPhoneNumber(auth, `+91${normalizedPhone}`, recaptchaRef.current);
      setPhone(normalizedPhone);
      setSmsCode("");
      setConfirmationResult(result);
    } catch (sendError) {
      recaptchaRef.current?.clear();
      recaptchaRef.current = null;
      const container = document.getElementById("vendor-phone-recaptcha");
      if (container) container.innerHTML = "";
      setError(errorText(sendError));
    } finally {
      setSendingCode(false);
    }
  };

  const verifySmsCode = async () => {
    if (verifying || !confirmationResult) return;
    if (!/^\d{6}$/.test(smsCode)) {
      setError("Enter the six-digit SMS verification code.");
      return;
    }
    setError("");
    setVerifying(true);
    try {
      await confirmationResult.confirm(smsCode);
      setConfirmationResult(null);
      setSmsCode("");
    } catch (verifyError) {
      setError(errorText(verifyError));
    } finally {
      setVerifying(false);
    }
  };

  const logout = async () => {
    try {
      await signOut(auth);
      setVendor(null);
      setPhone("");
      setSmsCode("");
      setConfirmationResult(null);
      setError("");
    } catch (logoutError) {
      setError("Could not sign out: " + errorText(logoutError));
    }
  };

  const attachRequirementPhoto = async (item, file) => {
    if (!file) return;
    try {
      const photo = await compressVendorPhoto(file);
      setRequirementPhotos((current) => ({ ...current, [item.id]: photo }));
      setLedgerError("");
    } catch (photoError) {
      setLedgerError(photoError.message || "Could not attach the bill photo.");
    }
  };

  const attachMessagePhoto = async (file) => {
    if (!file) return;
    try {
      const photo = await compressVendorPhoto(file);
      setMessageAttachment({ kind: "image", ...photo });
      setMessageError("");
    } catch (photoError) {
      setMessageError(photoError.message || "Could not attach the bill photo.");
    }
  };

  const toggleVoiceRecording = async () => {
    if (messageRecording) {
      mediaRecorderRef.current?.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setMessageError(t("noMicrophone"));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordingStreamRef.current = stream;
      const mimeType = ["audio/webm", "audio/mp4", "audio/ogg"]
        .find((type) => MediaRecorder.isTypeSupported?.(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      mediaRecorderRef.current = recorder;
      recordingChunksRef.current = [];
      recordingBytesRef.current = 0;
      recorder.ondataavailable = (event) => {
        if (event.data?.size) {
          recordingChunksRef.current.push(event.data);
          recordingBytesRef.current += event.data.size;
          if (recordingBytesRef.current > 280000 && recorder.state === "recording") recorder.stop();
        }
      };
      recorder.onerror = () => {
        setMessageError(t("microphoneDenied"));
        setMessageRecording(false);
        if (recordingTimeoutRef.current) window.clearTimeout(recordingTimeoutRef.current);
        recordingTimeoutRef.current = null;
        recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
      };
      recorder.onstop = async () => {
        if (recordingTimeoutRef.current) window.clearTimeout(recordingTimeoutRef.current);
        recordingTimeoutRef.current = null;
        const blob = new Blob(recordingChunksRef.current, { type: recorder.mimeType || mimeType || "audio/webm" });
        const contentType = blob.type.split(";")[0];
        recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
        setMessageRecording(false);
        if (!blob.size) return;
        if (blob.size > 280000 || !["audio/webm", "audio/mp4", "audio/ogg"].includes(contentType)) {
          setMessageError(t("recordingTooLarge"));
          return;
        }
        try {
          setMessageAttachment({
            kind: "audio",
            dataUrl: await blobToDataUrl(blob, contentType),
            mimeType: contentType,
            name: `voice-note.${contentType.split("/")[1]}`,
          });
          setMessageError("");
        } catch (audioError) {
          setMessageError(audioError.message || "Could not prepare the voice note.");
        }
      };
      recorder.start(500);
      setMessageRecording(true);
      recordingTimeoutRef.current = window.setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, 30000);
      setMessageError("");
    } catch (recordingError) {
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
      setMessageError(recordingError.name === "NotAllowedError" ? t("microphoneDenied") : errorText(recordingError));
    }
  };

  const respondToRequirement = async (item, status) => {
    if (!item?.id || respondingRequirementId || !["Requested", "Pending Vendor Approval"].includes(item.status)) return;
    const remark = requirementRemarks[item.id] || "";
    let update = {
      status,
      vendorRemark: remark.trim(),
      respondedAt: nowMillis(),
    };
    if (status === "Approved") {
      const quoteItems = quoteItemsFor(item);
      if (!quoteItems.length || quoteItems.length > 50) {
        setLedgerError("This stock requirement has no valid item rows.");
        return;
      }
      const quotedItems = [];
      for (const stock of quoteItems) {
        const quantity = Number(stock.quantity);
        const rate = stock.unitPrice === "" ? NaN : Number(stock.unitPrice);
        const enteredTotal = stock.total === "" ? NaN : Number(stock.total);
        const rateUnit = String(stock.rateUnit || stock.unit || "").trim();
        if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1000000
          || (!Number.isFinite(rate) && !Number.isFinite(enteredTotal))
          || (Number.isFinite(rate) && rate < 0)
          || (Number.isFinite(enteredTotal) && enteredTotal < 0)
          || (Number.isFinite(rate) && !Number.isFinite(enteredTotal)
            && calculateRateTotal(quantity, stock.unit, rate, rateUnit) == null)) {
          setLedgerError("Enter a valid delivered quantity and either a unit rate or item total for every item.");
          return;
        }
        const total = Number.isFinite(enteredTotal)
          ? enteredTotal
          : calculateRateTotal(quantity, stock.unit, rate, rateUnit);
        const unitPrice = Number.isFinite(rate) ? rate : total / quantity;
        quotedItems.push({
          name: String(stock.name || "").trim(),
          quantity,
          unit: String(stock.unit || "").trim(),
          rateUnit: Number.isFinite(rate) ? rateUnit : String(stock.unit || "").trim(),
          unitPrice,
          total,
        });
      }
      const amount = quotedItems.reduce((sum, stock) => sum + stock.total, 0);
      if (!Number.isFinite(amount) || amount > 100000000
        || (amount === 0 && freeRequirements[item.id] !== true)) {
        setLedgerError(amount === 0
          ? "Confirm that the entire requirement is free / zero cost before approving."
          : "The total amount is invalid or exceeds the allowed limit.");
        return;
      }
      update = {
        ...update,
        status: "Approved",
        items: quotedItems,
        amount,
        rateByVendor: true,
        pricingSource: "vendor",
        free: amount === 0,
        ...(requirementPhotos[item.id] ? { photo: requirementPhotos[item.id] } : {}),
      };
    }
    setRespondingRequirementId(item.id);
    try {
      let rateSaveResult = { ratesSaved: true };
      if (status === "Approved") {
        rateSaveResult = await saveQuoteAndVendorRates({
          db,
          requirementId: item.id,
          requirementUpdate: update,
          vendorId: vendor.id,
          items: update.items,
          updatedBy: auth.currentUser?.uid || "",
        });
      } else {
        await updateDoc(doc(db, "vendorRequirements", item.id), update);
      }
      setRequirementRemarks((current) => ({ ...current, [item.id]: "" }));
      setRequirementPhotos((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
      setLedgerError(rateSaveResult.ratesSaved
        ? ""
        : "Quote saved, but rate memory could not be updated. Ask the administrator to apply the vendorRates Rules, then update the quote from Staff.");
      try {
        void sendPushNotification({
          targetRole: "admin",
          targetId: "all",
          title: status === "Approved" ? "Vendor Approved Stock Request" : "Vendor Updated Stock Request",
          body: `${formatVendorName(vendor.name)} marked a stock request as ${status}.`,
          url: "/staff",
        });
      } catch (pushError) {
        console.warn("Could not trigger admin stock response push:", pushError);
      }
    } catch (actionError) {
      setLedgerError("Could not update stock requirement: " + errorText(actionError));
    } finally {
      setRespondingRequirementId("");
    }
  };

  const openEditDirectStock = (entry) => {
    if (!entry?.id || entry.status !== "pending_approval") return;
    setEditingDirectStockId(entry.id);
    setDirectStockItems(
      (Array.isArray(entry.items) && entry.items.length
        ? entry.items
        : [{ name: "", quantity: "", unit: "", unitPrice: "" }]
      ).map((row) => ({
        name: String(row.name || ""),
        quantity: String(row.quantity ?? ""),
        unit: String(row.unit || ""),
        unitPrice: row.unitPrice == null ? "" : String(row.unitPrice),
      })),
    );
    setDirectStockNote(String(entry.note || ""));
    setDirectStockNotice("");
    setLedgerError("");
    setDirectStockOpen(true);
    try {
      document.getElementById("vendor-stock-requests")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch { /* ignore */ }
  };

  const submitDirectStockRequest = async (event) => {
    event.preventDefault();
    if (!vendor || directStockSaving) return;
    setLedgerError("");
    setDirectStockNotice("");
    const normalizedItems = [];
    for (const row of directStockItems) {
      const name = String(row.name || "").trim();
      const quantity = Number(row.quantity);
      const unit = String(row.unit || "").trim();
      const rawRate = String(row.unitPrice ?? "").trim();
      const hasRate = rawRate !== "";
      const unitPrice = hasRate ? Number(rawRate) : null;
      if (!name) continue;
      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1000000 || !unit) {
        setLedgerError(`Enter a valid quantity and choose the unit for "${name}".`);
        return;
      }
      if (hasRate && (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 10000000)) {
        setLedgerError(`Enter a valid optional rate for "${name}".`);
        return;
      }
      const rateUnit = hasRate ? defaultRateUnitFor(unit) : unit;
      const total = unitPrice == null
        ? 0
        : Math.round((calculateRateTotal(quantity, unit, unitPrice, rateUnit) ?? (quantity * unitPrice)) * 100) / 100;
      normalizedItems.push({
        name,
        quantity,
        unit,
        rateUnit,
        unitPrice,
        total,
      });
    }
    if (!normalizedItems.length) {
      setLedgerError("Add at least one item before sending a direct stock request.");
      return;
    }
    if (normalizedItems.length > 50) {
      setLedgerError("You can send at most 50 items per request.");
      return;
    }
    const amount = Math.round(normalizedItems.reduce((sum, stock) => sum + (stock.total || 0), 0) * 100) / 100;
    const note = String(directStockNote || "").trim().slice(0, 500);
    setDirectStockSaving(true);
    try {
      if (editingDirectStockId) {
        await updateDoc(doc(db, "vendorRequirements", editingDirectStockId), {
          items: normalizedItems,
          amount,
          note,
          updatedAt: nowMillis(),
        });
        setEditingDirectStockId("");
        setDirectStockItems([{ name: "", quantity: "", unit: "", unitPrice: "" }]);
        setDirectStockNote("");
        setDirectStockOpen(false);
        setDirectStockNotice("Stock request updated — still waiting for admin approval.");
        return;
      }
      await addDoc(collection(db, "vendorRequirements"), {
        vendorId: vendor.id,
        category: vendorCategory(vendor),
        items: normalizedItems,
        amount,
        note,
        status: "pending_approval",
        initiatedBy: "vendor",
        date: dateKey(),
        createdAt: serverTimestamp(),
        createdBy: auth.currentUser?.uid || "",
        receiptRequired: false,
      });
      setDirectStockItems([{ name: "", quantity: "", unit: "", unitPrice: "" }]);
      setDirectStockNote("");
      setDirectStockOpen(false);
      setDirectStockNotice("Direct stock request sent — waiting for admin approval.");
      try {
        void sendPushNotification({
          targetRole: "admin",
          targetId: "all",
          title: "New Direct Stock Request (Vendor Sent)",
          body: `${formatVendorName(vendor.name)} sent ${normalizedItems.length} item${normalizedItems.length === 1 ? "" : "s"} for approval.`,
          url: "/staff",
        });
      } catch (pushError) {
        console.warn("Could not trigger admin direct stock request push:", pushError);
      }
    } catch (submitError) {
      setLedgerError(editingDirectStockId
        ? "Could not update stock request: " + errorText(submitError)
        : "Could not send direct stock request: " + errorText(submitError));
    } finally {
      setDirectStockSaving(false);
    }
  };

  const submitPaymentRequest = async (event) => {
    event.preventDefault();
    const amount = Number(paymentRequestForm.amount);
    if (!vendor || !Number.isFinite(amount) || amount <= 0) {
      setLedgerError("Enter a valid payment amount greater than zero.");
      return;
    }
    setRequestSending(true);
    try {
      await addDoc(collection(db, "vendorPaymentRequests"), {
        vendorId: vendor.id,
        amount,
        note: paymentRequestForm.note.trim(),
        mode: paymentRequestForm.mode,
        date: dateKey(),
        status: "Requested",
        createdAt: nowMillis(),
      });
      const message = [
        `Payment request from ${vendor.name}`,
        `Category: ${vendorCategory(vendor)}`,
        `Requested amount: ${currency(amount)}`,
        `Current due: ${currency(totalDue)}`,
        paymentRequestForm.note.trim() ? `Note: ${paymentRequestForm.note.trim()}` : "",
      ].filter(Boolean).join("\n");
      const normalizedAdminPhone = normalizeIndianPhone(adminWhatsAppNumber);
      setPaymentRequestShareUrl(normalizedAdminPhone
        ? `https://wa.me/91${normalizedAdminPhone}?text=${encodeURIComponent(message)}`
        : "");
      setPaymentRequestNotice(normalizedAdminPhone
        ? "Request saved as Requested. Send it to the restaurant on WhatsApp."
        : "Request saved as Requested. The restaurant WhatsApp number is not configured.");
      setPaymentRequestForm({ amount: "", note: "", mode: "cash" });
      setLedgerError("");
      try {
        void sendPushNotification({
          targetRole: "admin",
          targetId: "all",
          title: "New Vendor Payment Request",
          body: `${formatVendorName(vendor.name)} requested ${currency(amount)} (${paymentRequestForm.mode}).`,
          url: "/staff",
        });
      } catch (pushError) {
        console.warn("Could not trigger admin payment request push:", pushError);
      }
    } catch (actionError) {
      setLedgerError("Could not submit payment request: " + errorText(actionError));
    } finally {
      setRequestSending(false);
    }
  };

  const quoteItemsFor = (item) => requirementQuotes[item.id] || (item.items || []).map((stock) => {
    const savedRate = findVendorRate(vendorRates, vendor?.id, stock.name);
    const unitPrice = stock.unitPrice == null && savedRate
      ? String(savedRate.rate)
      : stock.unitPrice == null ? "" : String(stock.unitPrice);
    const rateUnit = stock.rateUnit || (stock.unitPrice == null
      ? savedRate?.rateUnit || stock.unit
      : stock.unit);
    const quantity = String(stock.quantity ?? "");
    const total = (stock.total == null || (stock.unitPrice == null && savedRate)) && unitPrice !== ""
      ? calculateRateTotal(quantity, stock.unit, Number(unitPrice), rateUnit)
      : stock.total;
    return {
      ...stock,
      quantity,
      unitPrice,
      rateUnit,
      total: total == null ? "" : String(total),
    };
  });
  const updateRequirementQuote = (item, index, field, value) => {
    setRequirementQuotes((current) => {
      const currentItems = current[item.id] || quoteItemsFor(item);
      const items = currentItems.map((stock, itemIndex) => {
        if (itemIndex !== index) return stock;
        const updated = { ...stock, [field]: value };
        if (field === "unit") {
          updated.rateUnit = smartRateUnitOnUnitChange(
            value,
            stock.unit,
            stock.rateUnit || stock.unit,
            String(stock.unitPrice ?? "").trim() !== "",
          );
        }
        const quantity = Number(updated.quantity);
        if (field === "quantity" || field === "unit" || field === "unitPrice" || field === "rateUnit") {
          const total = updated.unitPrice !== ""
            ? calculateRateTotal(quantity, updated.unit, Number(updated.unitPrice), updated.rateUnit)
            : null;
          if (total != null) {
            updated.total = String(total);
          } else if (updated.total !== "" && quantity > 0) {
            const convertedQuantity = calculateRateTotal(quantity, updated.unit, 1, updated.rateUnit);
            updated.unitPrice = convertedQuantity ? String(Number(updated.total) / convertedQuantity) : "";
          } else if (field !== "quantity") {
            updated.total = "";
          }
        } else if (field === "total") {
          const convertedQuantity = calculateRateTotal(quantity, updated.unit, 1, updated.rateUnit);
          updated.unitPrice = value === "" || !Number.isFinite(quantity) || !convertedQuantity
            ? ""
            : String(Number(value) / convertedQuantity);
        }
        return updated;
      });
      return { ...current, [item.id]: items };
    });
  };

  const purchaseTotal = purchases.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const paidTotal = getConfirmedVendorPaymentTotal(payments, paymentRequests);
  const expectedRequirements = requirements.filter((item) => item.receiptRequired === true
    && ["Approved", "Partial"].includes(item.status));
  const expectedDue = calculateVendorExpectedDue(requirements);
  const receivedStockTotal = calculateVendorReceivedStockTotal(requirements);
  const totalDue = calculateVendorDue({
    openingDue: vendor?.openingDue, expenses: purchases, requirements, payments, paymentRequests,
  });
  const ledger = buildVendorLedger({
    openingDue: vendor?.openingDue, expenses: purchases, requirements, payments, paymentRequests,
  });
  const pendingStockCount = requirements.filter((item) =>
    ["requested", "pending vendor approval", "pending_approval"].includes(String(item.status || "").toLowerCase())).length;
  const pendingPaymentCount = paymentRequests.filter((item) => ["Pending", "Requested"].includes(item.status)).length;
  const activeStockCount = requirements.filter((item) =>
    !["received", "rejected"].includes(String(getVendorRequirementStatus(item) || item.status || "").toLowerCase())).length;
  const currentMonthKey = todayKey.slice(0, 7);
  const paidThisMonth = ledger.reduce((sum, item) =>
    sum + (item.kind === "payment" && item.delta < 0 && item.date.startsWith(currentMonthKey)
      ? Math.abs(item.delta)
      : 0), 0);
  const trendPoints = makeTrendPeriods(trendRange, ledger, language, todayKey);
  const maxTrendValue = trendPoints.reduce((maximum, item) =>
    Math.max(maximum, item.paid, item.supplies), 1);
  const inDateRange = (item) => {
    const date = String(item.date || (item.createdAt ? new Date(item.createdAt).toISOString().slice(0, 10) : ""));
    return (!dateFrom || date >= dateFrom) && (!dateTo || date <= dateTo);
  };
  const requirementCategory = (item) => item.category ? vendorCategory(item) : vendorCategory(vendor);
  const matchesStatus = (status) => {
    const normalizedStatus = String(status || "").toLowerCase();
    return statusFilter === "all"
      || (statusFilter === "pending" && ["pending", "requested", "pending vendor approval"].includes(normalizedStatus))
      || normalizedStatus === statusFilter;
  };
  const filteredRequirements = requirements.filter((item) =>
    matchesStatus(getVendorRequirementStatus(item) || "Requested")
    && inDateRange(item));
  const filteredPaymentRequests = paymentRequests.filter((item) =>
    matchesStatus(item.status || "Requested")
    && inDateRange(item));
  const filteredLedger = ledger.filter((item) => inDateRange(item)
    && (statusFilter === "all"
      || (statusFilter === "received" && item.kind === "purchase"
        && getVendorRequirementStatus(item) === "Received")
      || (statusFilter === "partial" && item.kind === "purchase" && item.status === "Partial")
      || (statusFilter === "paid" && item.kind === "payment" && item.paymentStatus === "Confirmed")
      || (statusFilter === "pending" && item.kind === "payment" && item.paymentStatus === "Awaiting confirmation")
      || (statusFilter === "confirmed" && item.kind === "payment" && item.paymentStatus === "Confirmed")
      || (statusFilter === "disputed" && item.kind === "payment" && item.paymentStatus === "Disputed")));
  const groupedLedger = filteredLedger.reduce((months, item) => {
    const monthKey = item.date?.slice(0, 7) || "unknown";
    let month = months[months.length - 1];
    if (!month || month.key !== monthKey) {
      month = {
        key: monthKey,
        label: monthKey === "unknown"
          ? t("dateUnavailable")
          : formatLedgerDate(`${monthKey}-01`, language, { month: "long", year: "numeric" }),
        days: [],
      };
      months.push(month);
    }
    let day = month.days[month.days.length - 1];
    if (!day || day.key !== (item.date || "")) {
      day = {
        key: item.date || "",
        label: item.date ? formatLedgerDate(item.date, language) : t("dateUnavailable"),
        entries: [],
      };
      month.days.push(day);
    }
    day.entries.push(item);
    return months;
  }, []);
  const unreadMessageCount = messages.filter((message) =>
    message.senderRole === "admin" && message.readByVendor !== true).length;
  const filteredMessages = messages.filter(inDateRange).filter((message) =>
    messageFilter === "all"
    || (messageFilter === "unread" && message.senderRole === "admin" && message.readByVendor !== true)
    || (messageFilter === "read" && (message.senderRole === "vendor" || message.readByVendor === true)));
  const selectPortalSection = (section) => {
    setActiveSection(section);
    setDrawerOpen(false);
  };
  const receiptText = (item) => [
    `Eat & Park · ${formatVendorName(vendor?.name || "Vendor")}`,
    `${t("transactionId")}: ${item.id || "—"}`,
    `${t("transactionDate")}: ${item.date || t("dateUnavailable")}`,
    `${t("transactionMode")}: ${item.kind === "payment" ? String(item.mode || "cash").toUpperCase() : t("stockRequests")}`,
    `${t("amount")}: ${ledgerDisplayAmount(item)}`,
    `${t("transactionStatus")}: ${item.paymentStatus || getVendorRequirementStatus(item) || item.status || t("received")}`,
    `${t("balanceAfter")}: ${currency(item.balance)}`,
  ].join("\n");
  const shareReceipt = async () => {
    if (!selectedLedgerEntry) return;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `${t("viewReceipt")} · ${formatVendorName(vendor?.name || "Vendor")}`,
          text: receiptText(selectedLedgerEntry),
        });
      } catch (shareError) {
        if (shareError?.name !== "AbortError") setError("Could not share receipt: " + errorText(shareError));
      }
      return;
    }
    const file = new Blob([receiptText(selectedLedgerEntry)], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = `vendor-receipt-${String(selectedLedgerEntry.id || "transaction").replace(/[^a-zA-Z0-9_-]/g, "-")}.txt`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const sendVendorMessage = async (messageText = messageDraft, attachment = messageAttachment) => {
    const body = String(messageText || "").trim()
      || (attachment?.kind === "audio" ? t("voiceNote") : attachment ? t("billPhoto") : "");
    if (!vendor || !authUser || !body || body.length > 2000) {
      setMessageError("Enter a message of 1–2,000 characters.");
      return;
    }
    setMessageSending(true);
    setMessageError("");
    try {
      await addDoc(collection(db, "vendorMessages"), {
        vendorId: vendor.id,
        senderRole: "vendor",
        senderId: authUser.uid,
        senderName: vendor.name || "Vendor",
        body,
        type: "message",
        date: dateKey(),
        createdAt: nowMillis(),
        readByVendor: true,
        readByAdmin: false,
        broadcast: false,
        ...(attachment ? { media: attachment } : {}),
      });
      setMessageDraft("");
      setMessageAttachment(null);
    } catch (sendError) {
      setMessageError("Could not send message: " + errorText(sendError));
    } finally {
      setMessageSending(false);
    }
  };
  const submitVendorMessage = (event) => {
    event.preventDefault();
    return sendVendorMessage();
  };
  const portalFilters = (
    <div className="vendor-portal-filters">
      <div className="vendor-portal-status-filters" aria-label={t("filterStatus")}>
        {[["all", t("all")], ["pending", t("pending")], ["pending_approval", t("pendingApproval")], ["approved", t("approved")], ["received", t("received")], ["partial", t("partial")], ["confirmed", t("confirmed")], ["disputed", t("disputed")], ["rejected", t("rejected")]].map(([value, label]) => (
          <button key={value} type="button" className="vendor-portal-status-filter" aria-pressed={statusFilter === value}
            onClick={() => setStatusFilter(value)}>{label}</button>
        ))}
      </div>
      <div className="vendor-portal-date-filters">
        <label>{t("fromDate")}<input className="vendor-portal-field" aria-label={t("fromDate")} type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} /></label>
        <label>{t("toDate")}<input className="vendor-portal-field" aria-label={t("toDate")} type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></label>
      </div>
    </div>
  );

  return (
    <main className="attendance-app vendor-portal-shell">
      <section className={`attendance-login vendor-portal-card${authUser && vendor ? " has-mobile-nav" : ""}`}>
        <header className="vendor-portal-header">
          <button type="button" className="vendor-portal-icon-button" aria-label={t("openMenu")}
            aria-expanded={drawerOpen} aria-controls="vendor-portal-drawer" onClick={() => setDrawerOpen(true)}>☰</button>
          <div className="vendor-portal-header-title">
            {vendor && <span className="vendor-portal-header-avatar" aria-hidden="true">
              {formatVendorName(vendor.name).split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}
            </span>}
            <div className="vendor-portal-header-identity">
              <strong>{vendor ? formatVendorName(vendor.name) : "Eat & Park"}</strong>
              <small>{vendor ? categoryLabel(vendorCategory(vendor)) : t("portal")}</small>
            </div>
          </div>
          <div className="vendor-portal-header-actions">
            <button type="button" className="vendor-portal-notifications-button" aria-label={`${t("messagesNotifications")}, ${unreadMessageCount} ${t("unread")}`}
              onClick={() => selectPortalSection("messages")} disabled={!vendor}>
              <span aria-hidden="true">🔔</span>{unreadMessageCount > 0 && <b className="vendor-portal-count">{unreadMessageCount}</b>}
            </button>
            <button type="button" className="vendor-portal-language-button" aria-label={t("languageAria")} onClick={toggleLanguage}>{t("languageLabel")}</button>
            <button type="button" className="vendor-portal-logout" aria-label={t("logout")} title={t("logout")} onClick={logout} disabled={!authUser}>
              <span className="vendor-portal-logout-icon" aria-hidden="true">↪</span><span className="vendor-portal-logout-text">{t("logout")}</span>
            </button>
          </div>
        </header>

        {drawerOpen && <>
          <button type="button" className="vendor-portal-drawer-backdrop" aria-label={t("closeMenu")} onClick={() => setDrawerOpen(false)} />
          <nav id="vendor-portal-drawer" className="vendor-portal-drawer" role="dialog" aria-modal="true" aria-label={t("accountNavigation")}>
            <div className="vendor-portal-drawer-heading">
              <div><strong>{t("drawerTitle")}</strong><small>{vendor ? formatVendorName(vendor.name) : t("accountNavigation")}</small></div>
              <button type="button" className="attendance-menu-button" aria-label={t("closeMenu")} onClick={() => setDrawerOpen(false)}>×</button>
            </div>
            <button type="button" className="vendor-portal-drawer-item" aria-current={activeSection === "overview" ? "page" : undefined} disabled={!vendor} onClick={() => selectPortalSection("overview")}>
              <span>{t("overviewPayment")}</span>{vendor && <span>{currency(totalDue)}</span>}
            </button>
            <button type="button" className="vendor-portal-drawer-item" aria-current={activeSection === "stock" ? "page" : undefined} disabled={!vendor} onClick={() => selectPortalSection("stock")}>
              <span>{t("stockRequests")}</span>{pendingStockCount > 0 && <b className="vendor-portal-count">{pendingStockCount}</b>}
            </button>
            <button type="button" className="vendor-portal-drawer-item" aria-current={activeSection === "payments" ? "page" : undefined} disabled={!vendor} onClick={() => selectPortalSection("payments")}>
              <span>{t("paymentRequests")}</span>{pendingPaymentCount > 0 && <b className="vendor-portal-count">{pendingPaymentCount}</b>}
            </button>
            <button type="button" className="vendor-portal-drawer-item" aria-current={activeSection === "ledger" ? "page" : undefined} disabled={!vendor} onClick={() => selectPortalSection("ledger")}>
              <span>{t("passbook")}</span>
            </button>
            <button type="button" className="vendor-portal-drawer-item" aria-current={activeSection === "messages" ? "page" : undefined} disabled={!vendor} onClick={() => selectPortalSection("messages")}>
              <span>{t("messagesNotifications")}</span>{unreadMessageCount > 0 && <b className="vendor-portal-count">{unreadMessageCount}</b>}
            </button>
          </nav>
        </>}

        {foregroundBanner && (
          <div role="status" aria-live="polite" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "10px 14px", margin: "8px 0", borderRadius: 10, background: "#0F172A", border: "1px solid #F97316", color: "#F8FAFC", fontSize: 13 }}>
            <div style={{ minWidth: 0 }}>
              <strong style={{ display: "block" }}>🔔 {foregroundBanner.title}</strong>
              {foregroundBanner.body && <span style={{ color: "#CBD5E1", fontSize: 12 }}>{foregroundBanner.body}</span>}
            </div>
            <button type="button" aria-label="Dismiss notification" onClick={() => setForegroundBanner(null)} style={{ background: "transparent", border: 0, color: "#CBD5E1", fontSize: 18, cursor: "pointer", padding: "0 4px" }}>×</button>
          </div>
        )}
        {error && <div role="alert" className="vendor-portal-alert">{localize(error)}</div>}
        {authUser ? (
          vendorLoading ? (
            <div role="status" className="vendor-portal-loading">{t("checkingAccount")}</div>
          ) : vendor ? (
            <>
              {pushState !== "unsupported" && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", padding: "8px 12px", marginBottom: 10, borderRadius: 10, border: `1px solid ${pushState === "granted" ? "#16A34A" : pushState === "denied" ? "#DC2626" : "rgba(148,163,184,0.35)"}`, background: pushState === "granted" ? "rgba(22,163,74,0.12)" : pushState === "denied" ? "rgba(220,38,38,0.12)" : "rgba(15,23,42,0.06)", fontSize: 12 }}>
                  <span>
                    {pushStatusMsg || (pushState === "granted" ? "Notifications Active" : pushState === "denied" ? "Permission Blocked" : "Get alerts even when this tab is closed.")}
                  </span>
                  <button
                    type="button"
                    disabled={pushBusy}
                    onClick={() => void handleEnablePush()}
                    style={{ padding: "6px 12px", borderRadius: 8, border: "none", background: pushState === "granted" ? "#15803D" : pushState === "denied" ? "#B91C1C" : "#C2410C", color: "#fff", fontWeight: 700, fontSize: 12, cursor: pushBusy ? "wait" : "pointer", whiteSpace: "nowrap" }}
                  >
                    {pushBusy ? "Enabling…" : pushState === "granted" ? "🔔 Notifications Active" : pushState === "denied" ? "🔕 Permission Blocked" : "🔔 Enable Notifications"}
                  </button>
                </div>
              )}
              {activeSection === "overview" && <>
              <section id="vendor-overview" aria-label={t("overviewPayment")}>
                <div className="vendor-portal-account">
                  <div className="vendor-portal-profile">
                    <div className="attendance-eyebrow">{t("supplierAccount")}</div>
                    <h1>{formatVendorName(vendor.name)}</h1>
                    <div className="vendor-portal-muted vendor-portal-profile-phone">{t("registeredPhone")} · +91 {vendor.phone}</div>
                  </div>
                  <span className="vendor-status">{categoryLabel(vendorCategory(vendor))}</span>
                </div>
                {ledgerError && <div role="alert" className="vendor-portal-alert">{localize(ledgerError)}</div>}
                <div className="vendor-portal-kpi-strip">
                  <article className="vendor-portal-kpi-card is-highlight">
                    <div className="vendor-portal-kpi-heading">
                      <small>{t("pendingDue")}</small>
                      {readButton(`${t("pendingDue")}: ${currency(totalDue)}`, t("speakCurrentDue"))}
                    </div>
                    <strong className="vendor-portal-kpi-value" aria-live="polite">
                      {ledgerLoading ? t("loading") : currency(totalDue)}
                    </strong>
                    <span>{expectedRequirements.length} {expectedRequirements.length === 1 ? t("approvedOrder") : t("approvedOrders")}</span>
                  </article>
                  <article className="vendor-portal-kpi-card">
                    <div className="vendor-portal-kpi-heading">
                      <small>{t("paidThisMonth")}</small>
                      {readButton(`${t("paidThisMonth")}: ${currency(paidThisMonth)}`, t("speakMonthlyPaid"))}
                    </div>
                    <strong className="vendor-portal-kpi-value">
                      {ledgerLoading ? t("loading") : currency(paidThisMonth)}
                    </strong>
                    <span>{formatLedgerDate(`${currentMonthKey}-01`, language, { month: "short", year: "numeric" })}</span>
                  </article>
                  <article className="vendor-portal-kpi-card">
                    <div className="vendor-portal-kpi-heading"><small>{t("activeStockRequests")}</small></div>
                    <strong className="vendor-portal-kpi-value">{ledgerLoading ? t("loading") : activeStockCount}</strong>
                    <span>{t("stockRequests")}</span>
                  </article>
                </div>
                <section className="vendor-portal-trend-card" aria-label={t("trendTitle")}>
                  <div className="vendor-portal-trend-header">
                    <h2>{t("trendTitle")}</h2>
                    <div className="vendor-portal-trend-ranges" aria-label={t("trendTitle")}>
                      {[["7d", t("trend7d")], ["30d", t("trend30d")], ["all", t("trendAll")]].map(([range, label]) => (
                        <button key={range} type="button" aria-pressed={trendRange === range}
                          onClick={() => setTrendRange(range)}>{label}</button>
                      ))}
                    </div>
                  </div>
                  <div className="vendor-portal-trend-legend">
                    <span><i className="is-paid" />{t("paidLabel")}</span>
                    <span><i className="is-supplies" />{t("supplyLabel")}</span>
                  </div>
                  {trendPoints.some((point) => point.paid || point.supplies) ? (
                    <div className="vendor-portal-trend-plot" role="img" aria-label={t("trendTitle")}>
                      {trendPoints.map((point) => (
                        <div className="vendor-portal-trend-column" key={`${point.from}-${point.to}`}>
                          <div className="vendor-portal-trend-bars">
                            <span className="is-paid" style={{ height: `${point.paid ? Math.max(4, point.paid / maxTrendValue * 100) : 2}%` }} />
                            <span className="is-supplies" style={{ height: `${point.supplies ? Math.max(4, point.supplies / maxTrendValue * 100) : 2}%` }} />
                          </div>
                          <small>{point.label}</small>
                        </div>
                      ))}
                    </div>
                  ) : <p className="vendor-portal-trend-empty">{t("noTrendData")}</p>}
                </section>
                <div className="vendor-portal-financial-strip">
                  <div><small>{t("expectedDue")}</small><strong>{ledgerLoading ? t("loading") : currency(expectedDue)}</strong></div>
                  <div><small>{t("receivedStock")}</small><strong>{ledgerLoading ? t("loading") : currency(receivedStockTotal)}</strong></div>
                  <div><small>{t("totalPaid")}</small><strong>{ledgerLoading ? t("loading") : currency(paidTotal)}</strong>
                    {readButton(`${t("totalPaid")}: ${currency(paidTotal)}`, t("speakTotalPaid"))}
                  </div>
                </div>
                <details className="vendor-portal-due-breakdown">
                  <summary>{t("dueCalculation")}</summary>
                  <div className="vendor-portal-due-breakdown-content">
                    {t("openingDue")} {currency(vendor.openingDue)} + {t("legacyCredit")} {currency(purchaseTotal)} + {t("receivedStock").toLowerCase()} {currency(receivedStockTotal)} − {t("payments")} {currency(paidTotal)}
                    <br />{t("approvedStock")} (not included): {currency(expectedDue)}
                  </div>
                </details>
              </section>

              </>}

              {["stock", "ledger"].includes(activeSection) && portalFilters}

              {activeSection === "stock" && <section id="vendor-stock-requests" className="vendor-portal-section" aria-label={t("stockRequests")}>
                <datalist id="vendor-quote-units">
                  {STANDARD_VENDOR_UNITS.map((unitOpt) => <option key={unitOpt} value={unitOpt} />)}
                </datalist>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
                  <h2 className="vendor-portal-section-title" style={{ margin: 0 }}>{t("stockRequests")}</h2>
                  <button
                    type="button"
                    className="attendance-primary-button"
                    onClick={() => {
                      setEditingDirectStockId("");
                      setDirectStockItems([{ name: "", quantity: "", unit: "", unitPrice: "" }]);
                      setDirectStockNote("");
                      setDirectStockOpen((open) => !open);
                      setDirectStockNotice("");
                      setLedgerError("");
                    }}
                  >
                    <span>{directStockOpen ? "Close Form" : "Send Direct Stock Request"}</span>
                  </button>
                </div>
                {directStockNotice && (
                  <div role="status" className="vendor-portal-muted" style={{ padding: "10px 12px", borderRadius: 10, background: "rgba(245, 158, 11, 0.14)", border: "1px solid rgba(245, 158, 11, 0.4)", color: "#fde68a", marginBottom: 12 }}>
                    {directStockNotice}
                  </div>
                )}
                {directStockOpen && (
                  <form className="vendor-portal-form" onSubmit={submitDirectStockRequest} style={{ padding: 14, borderRadius: 12, border: "1px solid rgba(255,255,255,0.12)", background: "rgba(255,255,255,0.03)", marginBottom: 14 }}>
                    <strong style={{ display: "block", marginBottom: 6 }}>
                      {editingDirectStockId ? "Edit Sent Stock Request" : "Send Direct Stock Request"}
                    </strong>
                    <p className="vendor-portal-muted" style={{ margin: "0 0 10px", fontSize: 12 }}>
                      Choose the exact unit (kg / pc / L / pkt). Stock &amp; ledger update only after Admin approves.
                    </p>
                    <div className="vendor-portal-direct-rows">
                      {directStockItems.map((row, index) => (
                        <div key={`direct-stock-row-${index}`} className="vendor-portal-direct-row">
                          <div className="vendor-portal-direct-row-top">
                            <input
                              className="vendor-portal-field"
                              aria-label={`Item name ${index + 1}`}
                              placeholder="Item name *"
                              value={row.name}
                              maxLength={100}
                              onChange={(event) => setDirectStockItems((rows) => rows.map((item, i) => i === index ? { ...item, name: event.target.value } : item))}
                            />
                            {directStockItems.length > 1 && (
                              <button
                                type="button"
                                className="vendor-portal-reject-button"
                                aria-label={`Remove item ${index + 1}`}
                                style={{ padding: "8px 10px", flexShrink: 0 }}
                                onClick={() => setDirectStockItems((rows) => rows.filter((_, i) => i !== index))}
                              >
                                ✕
                              </button>
                            )}
                          </div>
                          <div className="vendor-portal-direct-row-grid">
                            <input
                              className="vendor-portal-field"
                              aria-label={`Quantity ${index + 1}`}
                              type="number"
                              min="0.01"
                              step="0.01"
                              placeholder="Qty *"
                              value={row.quantity}
                              onChange={(event) => setDirectStockItems((rows) => rows.map((item, i) => i === index ? { ...item, quantity: event.target.value } : item))}
                            />
                            <select
                              className="vendor-portal-field"
                              aria-label={`Unit ${index + 1}`}
                              value={STANDARD_VENDOR_UNITS.includes(row.unit) ? row.unit : row.unit ? "__custom__" : ""}
                              onChange={(event) => {
                                const val = event.target.value;
                                if (val === "__custom__") return;
                                setDirectStockItems((rows) => rows.map((item, i) => i === index ? { ...item, unit: val } : item));
                              }}
                              required
                            >
                              <option value="">Unit *</option>
                              {STANDARD_VENDOR_UNITS.map((unitOpt) => (
                                <option key={unitOpt} value={unitOpt}>{unitOpt}</option>
                              ))}
                              {row.unit && !STANDARD_VENDOR_UNITS.includes(row.unit) && (
                                <option value="__custom__">{row.unit}</option>
                              )}
                            </select>
                            <input
                              className="vendor-portal-field"
                              aria-label={`Optional rate ${index + 1}`}
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="Rate ₹ (opt)"
                              value={row.unitPrice}
                              onChange={(event) => setDirectStockItems((rows) => rows.map((item, i) => i === index ? { ...item, unitPrice: event.target.value } : item))}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="vendor-portal-status-filter"
                        onClick={() => setDirectStockItems((rows) => rows.length >= 50 ? rows : [...rows, { name: "", quantity: "", unit: "", unitPrice: "" }])}
                      >
                        + Add Item
                      </button>
                      <span className="vendor-portal-muted" style={{ fontSize: 12 }}>
                        {directStockItems.some((row) => String(row.unitPrice ?? "").trim() !== "" && Number(row.quantity) > 0)
                          ? `Estimated Total: ${currency(directStockItems.reduce((sum, row) => sum + ((Number(row.quantity) || 0) * (Number(row.unitPrice) || 0)), 0))}`
                          : "Rate optional"}
                      </span>
                    </div>
                    <input
                      className="vendor-portal-field"
                      aria-label="Direct stock request note"
                      style={{ marginTop: 8 }}
                      maxLength={500}
                      placeholder="Short note (e.g., Direct delivery without prior request)"
                      value={directStockNote}
                      onChange={(event) => setDirectStockNote(event.target.value)}
                    />
                    <div className="vendor-portal-quote-actions" style={{ marginTop: 10 }}>
                      <button type="submit" className="attendance-primary-button" disabled={directStockSaving}>
                        <span>{directStockSaving ? t("sending") : editingDirectStockId ? "Save Changes" : "Submit for Admin Approval"}</span>
                      </button>
                      <button type="button" className="vendor-portal-reject-button" disabled={directStockSaving} onClick={() => { setEditingDirectStockId(""); setDirectStockOpen(false); }}>
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
                {ledgerError && <div role="alert" className="vendor-portal-alert">{localize(ledgerError)}</div>}
                <div className="vendor-portal-list">
                  {filteredRequirements.map((item) => (
                    <article key={item.id} className="vendor-portal-stock-item">
                      <div className="vendor-portal-stock-heading">
                        <strong className="vendor-portal-stock-description">
                          {(item.items || []).map((stock) => `${stock.name} × ${stock.quantity} ${stock.unit || ""}${stock.unitPrice == null ? "" : ` @ ${currency(stock.unitPrice)} / ${stock.rateUnit || stock.unit}`}`).join(" · ") || item.description || "Stock requirement"}
                        </strong>
                        <StatusBadge value={getVendorRequirementStatus(item) || "Requested"} language={language} />
                      </div>
                      <div className="vendor-portal-stock-meta">
                        <span className="vendor-status">{categoryLabel(requirementCategory(item))}</span>
                        {item.initiatedBy === "vendor" && (
                          <span className="vendor-status" style={{ background: "rgba(56, 189, 248, 0.16)", borderColor: "rgba(56, 189, 248, 0.45)", color: "#bae6fd" }}>Vendor Sent</span>
                        )}
                        {item.rateByVendor && <span className="vendor-status">{t("rateByVendor")}</span>}
                        <span>{item.date || t("dateUnavailable")}</span>
                      </div>
                      {item.note && <p className="vendor-portal-muted">{item.note}</p>}
                      {item.status === "pending_approval" && (
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
                          <span className="vendor-portal-muted" style={{ fontSize: 12, color: "#fde68a" }}>
                            Waiting for Admin Approval — inventory &amp; ledger update once approved.
                          </span>
                          <button
                            type="button"
                            className="vendor-portal-status-filter"
                            onClick={() => openEditDirectStock(item)}
                          >
                            Edit Request
                          </button>
                        </div>
                      )}
                      {String(item.status || "").toLowerCase() === "rejected" && item.rejectionReason && (
                        <div className="vendor-portal-muted" style={{ fontSize: 12, color: "#fca5a5", marginTop: 4 }}>
                          Reject reason: {item.rejectionReason}
                        </div>
                      )}
                      {(item.photo?.dataUrl || requirementPhotos[item.id]) && <img className="vendor-portal-bill-photo"
                        src={(requirementPhotos[item.id] || item.photo).dataUrl} alt={t("billPhoto")} />}
                      <div className="vendor-portal-stock-amount">
                        {item.status === "pending_approval"
                          ? (Number(item.amount) > 0 ? currency(item.amount) : "Rate optional")
                          : ["Requested", "Pending Vendor Approval"].includes(item.status) && Number(item.amount) === 0
                          && (item.items || []).every((stock) => stock.unitPrice == null)
                          ? t("vendorToQuote")
                          : item.receiptRequired === true && ["Approved", "Partial"].includes(item.status)
                            ? `${t("approvedStock")}: ${currency(calculateVendorExpectedDue([item]))}`
                            : ["Received", "Partial"].includes(item.status)
                              || (String(item.status || "").toLowerCase() === "approved" && item.receiptRequired !== true)
                              ? `${t("receivedStock")}: ${currency(calculateVendorReceivedStockTotal([item]))}`
                              : currency(item.amount)}
                      </div>
                      {item.status === "Partial" && <>
                        <div className="vendor-portal-muted">{t("receivedStock")}: {currency(calculateVendorReceivedStockTotal([item]))}</div>
                        {item.receivedNote && <div className="vendor-portal-muted">{item.receivedNote}</div>}
                      </>}
                      {["Requested", "Pending Vendor Approval"].includes(item.status) && <>
                        <div className="vendor-portal-quote-grid">
                          {quoteItemsFor(item).map((stock, index) => {
                            const savedRate = findVendorRate(vendorRates, vendor.id, stock.name);
                            return (
                              <Fragment key={`${item.id}-${index}`}>
                                <strong className="vendor-portal-quote-name">{stock.name}</strong>
                                <input className="vendor-portal-field" aria-label={`Unit ${stock.name}`} list="vendor-quote-units" maxLength={20}
                                  value={stock.unit} onChange={(event) => updateRequirementQuote(item, index, "unit", event.target.value)} placeholder="Unit" />
                                <input className="vendor-portal-field" aria-label={`${t("deliveredQuantity")} ${stock.name}`} type="number" min="0.01" step="0.01"
                                  value={stock.quantity} onChange={(event) => updateRequirementQuote(item, index, "quantity", event.target.value)} placeholder={t("deliveredQuantity")} />
                                <div>
                                  <input className="vendor-portal-field" aria-label={`${t("unitRate")} ${stock.name}`} type="number" min="0" step="0.01"
                                    value={stock.unitPrice} onChange={(event) => updateRequirementQuote(item, index, "unitPrice", event.target.value)} placeholder={`${t("unitRate")} ₹`} />
                                  {savedRate && <small style={{ display: "block", color: "#aab4c4", marginTop: 3 }}>
                                    Last: Rs {Number(savedRate.rate).toLocaleString("en-IN", { maximumFractionDigits: 2 })}/{savedRate.rateUnit}, {rateDateLabel(savedRate.updatedAt)}
                                  </small>}
                                  {savedRate && rateDiffersByMoreThanThirtyPercent(stock.unitPrice, savedRate.rate)
                                    && <small role="status" style={{ display: "block", color: "#ffd09b", marginTop: 3 }}>Rate pichhli baar se bahut alag hai</small>}
                                  {(() => {
                                    const suspect = detectSuspectRateUnit(stock);
                                    if (!suspect.suspect) return null;
                                    return (
                                      <button type="button" className="vendor-portal-status-filter" style={{ marginTop: 4, borderColor: "#f59e0b", color: "#fde68a", fontSize: 11 }}
                                        onClick={() => updateRequirementQuote(item, index, "rateUnit", suspect.suggestedRateUnit)}>
                                        Fix → /{suspect.suggestedRateUnit} ({currency(suspect.suggestedTotal)})
                                      </button>
                                    );
                                  })()}
                                </div>
                                <input className="vendor-portal-field" aria-label={`Rate unit ${stock.name}`} maxLength={20}
                                  value={stock.rateUnit} onChange={(event) => updateRequirementQuote(item, index, "rateUnit", event.target.value)} placeholder={stock.unit || "Rate unit"} />
                                <input className="vendor-portal-field" aria-label={`${t("itemTotal")} ${stock.name}`} type="number" min="0" step="0.01"
                                  value={stock.total} onChange={(event) => updateRequirementQuote(item, index, "total", event.target.value)} placeholder={`${t("itemTotal")} ₹`} />
                              </Fragment>
                            );
                          })}
                        </div>
                        <div className="vendor-portal-grand-total">
                          <span>{t("grandTotal")}</span>
                          <strong>{currency(quoteItemsFor(item).reduce((sum, stock) => sum + (Number(stock.total) || 0), 0))}</strong>
                        </div>
                        <label className="vendor-portal-free-check">
                          <input type="checkbox" checked={freeRequirements[item.id] === true} onChange={(event) => setFreeRequirements((current) => ({ ...current, [item.id]: event.target.checked }))} />
                          {t("markFree")}
                        </label>
                        <input className="vendor-portal-field" aria-label={t("optionalRemark")} value={requirementRemarks[item.id] || ""}
                          onChange={(event) => setRequirementRemarks({ ...requirementRemarks, [item.id]: event.target.value })}
                          placeholder={t("optionalRemark")} maxLength={500} />
                        <label className="vendor-portal-attachment-label">
                          📷 {t("attachPhoto")}
                          <input type="file" accept="image/*" capture="environment"
                            onChange={(event) => { attachRequirementPhoto(item, event.target.files?.[0]); event.target.value = ""; }} />
                        </label>
                        <div className="vendor-portal-quote-actions">
                          <button type="button" className="attendance-primary-button" disabled={respondingRequirementId === item.id} onClick={() => respondToRequirement(item, "Approved")}>
                            <span>{respondingRequirementId === item.id ? t("sending") : t("approveSubmit")}</span><span>✓</span>
                          </button>
                          <button type="button" className="vendor-portal-reject-button" disabled={respondingRequirementId === item.id} onClick={() => respondToRequirement(item, "Rejected")}>{t("rejectAction")}</button>
                        </div>
                      </>}
                      {item.vendorRemark && <div className="vendor-portal-muted vendor-portal-remark">{t("optionalRemark")}: {item.vendorRemark}</div>}
                    </article>
                  ))}
                  {!ledgerLoading && filteredRequirements.length === 0 && <div className="vendor-portal-empty">{t("noStockRequests")}</div>}
                </div>
              </section>}

              {activeSection === "payments" && <>
                <form id="vendor-payment-request" className="vendor-portal-section vendor-portal-form" onSubmit={submitPaymentRequest}>
                  <h2 className="vendor-portal-section-title">{t("requestAdvance")}</h2>
                  <div className="vendor-portal-amount-presets" aria-label={t("amount")}>
                    {[500, 1000, 5000].map((amount) => (
                      <button key={amount} type="button"
                        onClick={() => setPaymentRequestForm((current) => ({ ...current, amount: String(amount) }))}>
                        +₹{amount.toLocaleString("en-IN")}
                      </button>
                    ))}
                  </div>
                  <label className="vendor-portal-form-field">
                    <span>{t("amount")}</span>
                    <input className="vendor-portal-field" aria-label={t("amount")} type="number" min="0.01" step="0.01" value={paymentRequestForm.amount}
                      onChange={(event) => setPaymentRequestForm({ ...paymentRequestForm, amount: event.target.value })} placeholder={t("amount")} required />
                  </label>
                  <label className="vendor-portal-form-field">
                    <span>{t("paymentMode")}</span>
                    <select className="vendor-portal-field" aria-label={t("paymentMode")} value={paymentRequestForm.mode}
                      onChange={(event) => setPaymentRequestForm({ ...paymentRequestForm, mode: event.target.value })}>
                      <option value="cash">{t("cash")}</option><option value="upi">{t("upi")}</option><option value="bank">{t("bank")}</option>
                    </select>
                  </label>
                  <label className="vendor-portal-form-field">
                    <span>{t("optionalNote")}</span>
                    <input className="vendor-portal-field" aria-label={t("optionalNote")} value={paymentRequestForm.note}
                      onChange={(event) => setPaymentRequestForm({ ...paymentRequestForm, note: event.target.value })}
                      placeholder={t("optionalNote")} maxLength={500} />
                  </label>
                  <div className="vendor-portal-attachment-links">
                    <button type="button" onClick={() => selectPortalSection("messages")}>▧ {t("attachBillViaMessages")}</button>
                    <button type="button" onClick={() => selectPortalSection("messages")}>◉ {t("voiceNoteViaMessages")}</button>
                  </div>
                  <button type="submit" className="attendance-primary-button" disabled={requestSending || ledgerLoading}>
                    <span>{requestSending ? t("sending") : t("sendPaymentRequest")}</span><span>→</span>
                  </button>
                  {paymentRequestNotice && <div role="status" className="vendor-portal-notice">
                    {localize(paymentRequestNotice)}
                    <div className="vendor-portal-payment-share">
                      {paymentRequestShareUrl && <a href={paymentRequestShareUrl} target="_blank" rel="noreferrer" className="attendance-primary-button">{t("sendWhatsApp")}</a>}
                      <button type="button" className="vendor-portal-text-button" onClick={() => { setPaymentRequestNotice(""); setPaymentRequestShareUrl(""); }}>{t("dismiss")}</button>
                    </div>
                  </div>}
                </form>
                <section className="vendor-portal-section" aria-label={t("paymentRequests")}>
                <h2 className="vendor-portal-section-title">{t("paymentRequests")}</h2>
                {portalFilters}
                <div className="vendor-portal-list">
                  {filteredPaymentRequests.map((item) => (
                    <article key={item.id} className="vendor-portal-payment-row">
                      <div className="vendor-portal-stock-heading">
                        <strong>{currency(item.approvedAmount ?? item.amount)}</strong>
                        <StatusBadge
                          value={item.status === "Approved" && item.confirmationRequired !== true ? "Confirmed" : item.status}
                          language={language}
                        />
                      </div>
                      <div className="vendor-portal-muted">{item.date || t("dateUnavailable")}{item.note ? ` · ${item.note}` : ""}</div>
                      {item.rejectionReason && <div className="vendor-portal-rejection">{item.rejectionReason}</div>}
                      {item.status === "Approved" && item.confirmationRequired === true && <>
                        <div className="vendor-portal-muted">
                          {t("awaitingConfirmation")} · {item.approvedMode || item.mode || "cash"}
                          {item.reference ? ` · ${t("paymentDetails")}: ${item.reference}` : ""}
                        </div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                          <button
                            type="button"
                            className="attendance-primary-button"
                            disabled={paymentResponseId === item.id}
                            onClick={() => respondToPaymentRequest(item, "Confirmed")}
                          >
                            {paymentResponseId === item.id ? t("sending") : t("confirmReceived")}
                          </button>
                          <button
                            type="button"
                            className="vendor-portal-text-button"
                            disabled={paymentResponseId === item.id}
                            onClick={() => respondToPaymentRequest(item, "Disputed")}
                          >
                            {t("confirmNotReceived")}
                          </button>
                        </div>
                      </>}
                      {item.status === "Approved" && item.confirmationRequired !== true && (
                        <div className="vendor-portal-paid-amount">{t("paid")} {currency(item.approvedAmount ?? item.amount)}</div>
                      )}
                    </article>
                  ))}
                  {!ledgerLoading && filteredPaymentRequests.length === 0 && <div className="vendor-portal-empty">{t("noPaymentRequests")}</div>}
                </div>
                </section>
              </>}

              {activeSection === "ledger" && <section id="vendor-passbook" className="vendor-portal-section" aria-label={t("passbook")}>
                <h2 className="vendor-portal-section-title">{t("passbookTitle")}</h2>
                <div className="vendor-portal-passbook-hero">
                  <div>
                    <small>{t("remainingBalance")}</small>
                    <StatusBadge value={totalDue <= 0 ? t("settled") : t("dueStatus")} language={language} />
                  </div>
                  <strong className="vendor-portal-passbook-balance">
                    {totalDue < 0 ? `${t("advanceBalance")} ${currency(Math.abs(totalDue))}` : currency(totalDue)}
                  </strong>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 8, margin: "10px 0 14px", padding: "10px 12px", borderRadius: 12, background: "rgba(15, 23, 42, 0.45)", border: "1px solid rgba(148, 163, 184, 0.18)", fontSize: 12 }}>
                  <div><small className="vendor-portal-muted">{t("openingDue")}</small><div><strong>{currency(vendor?.openingDue || 0)}</strong></div></div>
                  <div><small className="vendor-portal-muted">{t("supplyLabel")}</small><div><strong>+{currency(purchaseTotal + receivedStockTotal)}</strong></div></div>
                  <div><small className="vendor-portal-muted">{t("totalPaid")}</small><div><strong>−{currency(paidTotal)}</strong></div></div>
                  <div><small className="vendor-portal-muted">{t("remainingBalance")}</small><div><strong>{totalDue < 0 ? `${t("advanceBalance")} ${currency(Math.abs(totalDue))}` : currency(totalDue)}</strong></div></div>
                </div>
                <div className="vendor-portal-month-groups">
                  {filteredLedger.length > 0 && (() => {
                    const sliceOpening = openingBalanceForLedgerSlice(filteredLedger, vendor?.openingDue);
                    return (
                      <article className="vendor-portal-ledger-row" style={{ opacity: 0.9 }}>
                        <span className="vendor-portal-ledger-icon" aria-hidden="true">•</span>
                        <div className="vendor-portal-ledger-content">
                          <strong className="vendor-portal-ledger-description">{t("openingBalanceRow")}</strong>
                          <div className="vendor-portal-muted vendor-portal-ledger-meta">{t("beforeEntries")}</div>
                        </div>
                        <div className="vendor-portal-ledger-side">
                          <strong>{sliceOpening < 0 ? `${t("advanceBalance")} ${currency(Math.abs(sliceOpening))}` : currency(sliceOpening)}</strong>
                        </div>
                      </article>
                    );
                  })()}
                  {groupedLedger.map((month) => (
                    <section className="vendor-portal-month-group" key={month.key}>
                      <h3>{month.label}</h3>
                      {month.days.map((day) => (
                        <div className="vendor-portal-day-group" key={`${month.key}-${day.key || "unknown"}`}>
                          <h4>{day.label}</h4>
                          {day.entries.map((item) => {
                            const isUnconfirmedPayment = item.kind === "payment" && Number(item.delta) === 0;
                            const balanceText = item.balance < 0
                              ? `${t("advanceBalance")} ${currency(Math.abs(item.balance))}`
                              : `${t("remainingBalance")} ${currency(item.balance)}`;
                            return (
                            <article key={`${item.kind}-${item.id}`} className="vendor-portal-ledger-row">
                              <span className={`vendor-portal-ledger-icon ${item.kind === "payment" ? "is-payment" : "is-supply"}`} aria-hidden="true">
                                {item.kind === "payment" ? "↙" : "▦"}
                              </span>
                              <div className="vendor-portal-ledger-content">
                                <strong className="vendor-portal-ledger-description">{item.description}</strong>
                                <div className="vendor-portal-muted vendor-portal-ledger-meta">
                                  {item.kind === "payment" ? String(item.mode || "cash").toUpperCase() : t("stockRequests")}
                                  {item.reference ? ` · ${item.reference}` : ""}
                                  {item.rateByVendor ? ` · ${t("rateByVendor")}` : ""}
                                  {isUnconfirmedPayment ? ` · ${t("notDeductedYet")}` : ""}
                                </div>
                                <StatusBadge
                                  value={item.kind === "payment"
                                    ? item.paymentStatus
                                    : getVendorRequirementStatus(item) || item.status || "Received"}
                                  language={language}
                                />
                              </div>
                              <div className="vendor-portal-ledger-side">
                                <strong className={`vendor-portal-ledger-amount ${item.kind === "payment" && item.delta < 0 ? "is-payment" : item.kind === "purchase" && item.delta > 0 ? "is-supply" : ""}`}>
                                  {ledgerDisplayAmount(item)}
                                </strong>
                                <small>{balanceText}</small>
                                <button type="button" className="vendor-portal-receipt-button"
                                  aria-label={`${t("viewReceipt")}: ${item.description}`}
                                  onClick={() => setSelectedLedgerEntry(item)}>↗</button>
                              </div>
                            </article>
                          );
                          })}
                        </div>
                      ))}
                    </section>
                  ))}
                  {!ledgerLoading && filteredLedger.length === 0 && <div className="vendor-portal-empty">{t("noTransactions")}</div>}
                </div>
              </section>}

              {activeSection === "messages" && <section className="vendor-portal-section vendor-portal-messages" aria-label={t("messagesNotifications")}>
                <h2 className="vendor-portal-section-title">{t("messagesNotifications")}</h2>
                <p className="vendor-portal-muted">{t("messageHelp")}</p>
                {messageError && <div role="alert" className="vendor-portal-alert">{localize(messageError)}</div>}
                <div className="vendor-portal-message-filters" aria-label={t("filterMessages")}>
                  {[["all", t("allMessages")], ["unread", t("unread")], ["read", t("read")]].map(([value, label]) => (
                    <button key={value} type="button" className="vendor-portal-status-filter" aria-pressed={messageFilter === value}
                      onClick={() => setMessageFilter(value)}>{label}</button>
                  ))}
                </div>
                <div className="vendor-portal-date-filters">
                  <label>{t("fromDate")}<input className="vendor-portal-field" aria-label={t("fromDate")} type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} /></label>
                  <label>{t("toDate")}<input className="vendor-portal-field" aria-label={t("toDate")} type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></label>
                </div>
                <div className="vendor-portal-message-thread" role="log" aria-live="polite">
                  {filteredMessages.map((message) => (
                    <article key={message.id} className={`vendor-portal-message ${message.senderRole === "vendor" ? "is-own" : "is-incoming"}`}>
                      <div className="vendor-portal-message-meta">
                        <strong>{message.senderRole === "vendor" ? t("you") : message.senderName || "Restaurant Admin"}</strong>
                        <span>{message.type === "notification" ? (message.broadcast ? t("announcement") : t("notification")) : t("message")}</span>
                        {message.senderRole === "admin" && readButton(`${message.senderName || t("messagesNotifications")}. ${message.body}`, t("speakMessage"))}
                      </div>
                      <p>{message.body}</p>
                      {message.media?.kind === "image" && <img className="vendor-portal-message-photo" src={message.media.dataUrl} alt={t("billPhoto")} />}
                      {message.media?.kind === "audio" && <audio className="vendor-portal-message-audio" controls preload="metadata" src={message.media.dataUrl}>{t("voiceNote")}</audio>}
                      <small>{message.date || new Date(message.createdAt || 0).toLocaleDateString(language === "hi" ? "hi-IN" : "en-IN")}</small>
                    </article>
                  ))}
                  {!filteredMessages.length && <div className="vendor-portal-empty">{t("noMessages")}</div>}
                </div>
                <form className="vendor-portal-message-compose" onSubmit={submitVendorMessage}>
                  <strong className="vendor-portal-quick-reply-heading">{t("quickReplies")}</strong>
                  <div className="vendor-portal-quick-replies">
                    <button type="button" onClick={() => sendVendorMessage(language === "hi" ? "ठीक है, समझ गया" : "Okay, understood")} disabled={messageSending}>👍 {t("quickOkay")}</button>
                    <button type="button" onClick={() => sendVendorMessage(language === "hi" ? "सामान लेकर आ रहा हूँ" : "On the way with stock")} disabled={messageSending}>🚚 {t("quickStock")}</button>
                    <button type="button" onClick={() => sendVendorMessage(language === "hi" ? "मुझे कॉल कर लीजिए" : "Please call me")} disabled={messageSending}>📞 {t("quickCall")}</button>
                  </div>
                  <label htmlFor="vendor-message-draft">{t("messageInput")}</label>
                  <textarea id="vendor-message-draft" className="vendor-portal-field" maxLength={2000} rows={3}
                    value={messageDraft} onChange={(event) => setMessageDraft(event.target.value)}
                    placeholder={t("messagePlaceholder")} required={!messageAttachment} />
                  {messageAttachment && <div className="vendor-portal-attachment-preview">
                    {messageAttachment.kind === "image"
                      ? <img src={messageAttachment.dataUrl} alt={t("billPhoto")} />
                      : <audio controls preload="metadata" src={messageAttachment.dataUrl}>{t("voiceNote")}</audio>}
                    <span>{t("attachmentReady")}</span>
                    <button type="button" aria-label={t("removeAttachment")} onClick={() => setMessageAttachment(null)}>×</button>
                  </div>}
                  <div className="vendor-portal-compose-actions">
                    <label className="vendor-portal-attachment-label">
                      📷 {t("attachPhoto")}
                      <input type="file" accept="image/*" capture="environment"
                        onChange={(event) => { attachMessagePhoto(event.target.files?.[0]); event.target.value = ""; }} />
                    </label>
                    <button type="button" className={`vendor-portal-record-button${messageRecording ? " is-recording" : ""}`}
                      onClick={toggleVoiceRecording} aria-label={messageRecording ? t("stopRecording") : t("recordVoice")}>
                      {messageRecording ? "⏹️" : "🎤"} {messageRecording ? t("stopRecording") : t("recordVoice")}
                    </button>
                  </div>
                  <button type="submit" className="attendance-primary-button" disabled={messageSending || (!messageDraft.trim() && !messageAttachment)}>
                    <span>{messageSending ? t("sendingMessage") : t("sendMessage")}</span><span>→</span>
                  </button>
                </form>
              </section>}
            </>
          ) : (
            <div className="vendor-portal-unlinked">
              <p>{localize(error) || t("phoneUnlinked")}</p>
              <button type="button" onClick={logout} className="attendance-primary-button"><span>{t("useAnotherPhone")}</span><span>↪</span></button>
            </div>
          )
        ) : (
          <div className="vendor-portal-login">
            <div className="attendance-eyebrow">{t("supplierAccount")}</div>
            <h1>{t("loginTitle")}</h1>
            <p className="vendor-portal-muted">{t("verifyPhoneHelp")}</p>
            <div id="vendor-phone-recaptcha"></div>
            {!confirmationResult ? <>
              <label>{t("registeredPhoneLabel")}
                <span className="vendor-portal-login-input">
                  <span aria-hidden="true">☎</span>
                  <input className="vendor-portal-field" type="tel" inputMode="tel" autoComplete="tel" maxLength={16}
                    value={phone} placeholder={t("phonePlaceholder")} onChange={(event) => setPhone(event.target.value)} />
                </span>
              </label>
              <p className="vendor-portal-muted">{t("sendSmsHelp")}</p>
              <button type="button" className="attendance-primary-button" disabled={sendingCode || !normalizeIndianPhone(phone)} onClick={sendSmsCode}>
                <span>{sendingCode ? t("sendingSms") : t("sendSms")}</span><span>→</span>
              </button>
            </> : <>
              <p className="vendor-portal-muted">{t("enterSms")} +91 {normalizeIndianPhone(phone)}.</p>
              <label>{t("smsCode")}
                <span className="vendor-portal-login-input is-code">
                  <span aria-hidden="true">#</span>
                  <input className="vendor-portal-field" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
                    value={smsCode} placeholder={t("smsCodePlaceholder")} onChange={(event) => setSmsCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
                </span>
              </label>
              <button type="button" className="attendance-primary-button" disabled={verifying || !/^\d{6}$/.test(smsCode)} onClick={verifySmsCode}>
                <span>{verifying ? t("verifying") : t("verifySignIn")}</span><span>→</span>
              </button>
              <button type="button" className="vendor-portal-secondary-button" disabled={verifying} onClick={() => {
                recaptchaRef.current?.clear();
                recaptchaRef.current = null;
                const container = document.getElementById("vendor-phone-recaptcha");
                if (container) container.innerHTML = "";
                setConfirmationResult(null);
                setSmsCode("");
                setError("");
              }}>{t("changePhone")}</button>
            </>}
          </div>
        )}

        <div className="attendance-login-footer">
          <a href="/" className="vendor-portal-footer-link">{t("returnCustomer")}</a>
        </div>
      </section>
      {authUser && vendor && <nav className="vendor-portal-bottom-nav" aria-label={t("accountNavigation")}>
        {[
          ["overview", t("overviewShort"), "⌂"],
          ["stock", t("stockRequests"), "▦"],
          ["payments", t("paymentsShort"), "↗"],
          ["ledger", t("passbookShort"), "≡"],
        ].map(([section, label, icon]) => (
          <button key={section} type="button" aria-current={activeSection === section ? "page" : undefined}
            onClick={() => selectPortalSection(section)}>
            <span aria-hidden="true">{icon}</span><small>{label}</small>
          </button>
        ))}
      </nav>}
      {selectedLedgerEntry && <div className="vendor-portal-receipt-backdrop"
        onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedLedgerEntry(null); }}>
        <section className="vendor-portal-receipt-modal" role="dialog" aria-modal="true"
          aria-labelledby="vendor-receipt-title" onKeyDown={(event) => {
            if (event.key === "Escape") setSelectedLedgerEntry(null);
          }}>
          <div className="vendor-portal-receipt-heading">
            <div><small>{t("viewReceipt")}</small><h2 id="vendor-receipt-title">{selectedLedgerEntry.description}</h2></div>
            <button type="button" className="vendor-portal-receipt-close" aria-label={t("closeDialog")}
              onClick={() => setSelectedLedgerEntry(null)}>×</button>
          </div>
          <div className="vendor-portal-receipt-amount">{ledgerDisplayAmount(selectedLedgerEntry)}</div>
          <dl className="vendor-portal-receipt-details">
            <div><dt>{t("transactionId")}</dt><dd>{selectedLedgerEntry.id || "—"}</dd></div>
            <div><dt>{t("transactionDate")}</dt><dd>{selectedLedgerEntry.date || t("dateUnavailable")}</dd></div>
            <div><dt>{t("transactionMode")}</dt><dd>{selectedLedgerEntry.kind === "payment" ? String(selectedLedgerEntry.mode || "cash").toUpperCase() : t("stockRequests")}</dd></div>
            <div><dt>{t("transactionStatus")}</dt><dd>
              <StatusBadge value={selectedLedgerEntry.paymentStatus
                || getVendorRequirementStatus(selectedLedgerEntry)
                || selectedLedgerEntry.status || "Received"} language={language} />
            </dd></div>
            <div><dt>{t("balanceAfter")}</dt><dd>{currency(selectedLedgerEntry.balance)}</dd></div>
          </dl>
          <div className="vendor-portal-receipt-actions">
            <button type="button" onClick={shareReceipt}>{t("downloadShareReceipt")}</button>
            <a href={`https://wa.me/?text=${encodeURIComponent(receiptText(selectedLedgerEntry))}`}
              target="_blank" rel="noreferrer">{t("whatsappReceipt")}</a>
          </div>
        </section>
      </div>}
    </main>
  );
}
