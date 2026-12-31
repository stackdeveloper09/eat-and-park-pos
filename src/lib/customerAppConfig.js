export const DEFAULT_CUSTOMER_APP_CONFIG = {
  showHeroBanner: true,
  showVegToggle: true,
  showCategoryStrip: true,
  showRecommended: true,
  showOrderAgain: true,
  showCombos: true,
  showFlashSale: true,
  showPairWith: true,
  showCoupons: true,
  showTipPills: true,
  showWalletView: true,
  showLoyaltyCard: true,
  showAiAssistant: true,
  showGallery: true,
  showBookings: true,
  showReviewLink: true,
  showChat: true,
  showQrInSidebar: true,
  heroTitle: "",
  heroSubtitle: "",
  tipAmounts: [10, 20, 30, 50],
  tipLabel: "",
};

const BOOLEAN_CONTROL_KEYS = [
  "showHeroBanner",
  "showVegToggle",
  "showCategoryStrip",
  "showRecommended",
  "showOrderAgain",
  "showCombos",
  "showFlashSale",
  "showPairWith",
  "showCoupons",
  "showTipPills",
  "showWalletView",
  "showLoyaltyCard",
  "showAiAssistant",
  "showGallery",
  "showBookings",
  "showReviewLink",
  "showChat",
  "showQrInSidebar",
];

export function normalizeTipAmounts(raw) {
  const source = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(/[\s,]+/)
      : null;
  if (!source) return [...DEFAULT_CUSTOMER_APP_CONFIG.tipAmounts];
  const cleaned = [...new Set(
    source
      .map((value) => Math.round(Number(value)))
      .filter((num) => Number.isFinite(num) && num >= 1 && num <= 5000),
  )].slice(0, 6);
  return cleaned.length ? cleaned : [...DEFAULT_CUSTOMER_APP_CONFIG.tipAmounts];
}

export function normalizeCustomerAppConfig(raw) {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const result = {};
  for (const key of BOOLEAN_CONTROL_KEYS) {
    result[key] = typeof input[key] === "boolean" ? input[key] : DEFAULT_CUSTOMER_APP_CONFIG[key];
  }
  result.heroTitle = typeof input.heroTitle === "string" ? input.heroTitle.trim().slice(0, 80) : "";
  result.heroSubtitle = typeof input.heroSubtitle === "string" ? input.heroSubtitle.trim().slice(0, 140) : "";
  result.tipLabel = typeof input.tipLabel === "string" ? input.tipLabel.trim().slice(0, 80) : "";
  result.tipAmounts = normalizeTipAmounts(input.tipAmounts);
  return result;
}

export const EDITABLE_CUSTOMER_CONTROL_KEYS = new Set([
  "showHeroBanner",
  "showCombos",
  "showFlashSale",
  "showCoupons",
  "showTipPills",
  "showLoyaltyCard",
  "showGallery",
]);

export const CUSTOMER_APP_CONTROL_GROUPS = [
  {
    title: "Home & Discovery",
    items: [
      { key: "showHeroBanner", label: "Hero Promo Banner", desc: "Top restaurant banner with open status & quick actions" },
      { key: "showVegToggle", label: "Veg / Non-veg Filters", desc: "Header Veg toggle switch and Menu diet pills" },
      { key: "showCategoryStrip", label: "Category Strip", desc: "Horizontal 'What's on your mind?' strip on Home" },
      { key: "showRecommended", label: "Recommended Dishes", desc: "Featured / bestseller 2-column grid on Home" },
      { key: "showOrderAgain", label: "Order Again", desc: "Repeat-order strip for returning customers" },
      { key: "showCombos", label: "Combo & Party Combos", desc: "Combo offers rail on Home & Party Combos tab in Menu" },
      { key: "showFlashSale", label: "Flash Sale", desc: "Limited-stock flash sale strip on Home" },
    ],
  },
  {
    title: "Menu & Cart",
    items: [
      { key: "showPairWith", label: "Pair With / Upsell Sheet", desc: "Horizontal add-on strip & 2-col pairing bottom sheet" },
      { key: "showCoupons", label: "Coupons Row", desc: "Coupon cards & manual APPLY box in Cart" },
      { key: "showTipPills", label: "Quick Tip Pills", desc: "₹10–₹50 tip suggestion pills in Cart" },
      { key: "showWalletView", label: "Wallet & Credits", desc: "Wallet balance card, top-up preview & coin history" },
      { key: "showLoyaltyCard", label: "Stamp & VIP Loyalty", desc: "Stamp punch card, EatCoins rewards & VIP modal" },
    ],
  },
  {
    title: "Extras & Hamburger Menu",
    items: [
      { key: "showAiAssistant", label: "Ask AI Assistant", desc: "Floating AI helper button & hero quick chip" },
      { key: "showGallery", label: "Photo Gallery", desc: "Restaurant gallery item in menu drawer" },
      { key: "showBookings", label: "Table & Party Bookings", desc: "Booking options in menu drawer" },
      { key: "showChat", label: "Chat with Restaurant", desc: "Live chat link in menu drawer" },
      { key: "showReviewLink", label: "Rate on Google", desc: "Review link in hero card & menu drawer" },
      { key: "showQrInSidebar", label: "Sidebar QR Code", desc: "Scan-to-order QR card at bottom of menu drawer" },
    ],
  },
];
