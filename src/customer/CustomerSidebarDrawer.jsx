import { memo, useEffect } from "react";
import { QRCodeSVG } from "qrcode.react";

const ICONS = {
  wallet: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
      <path d="M2.5 10h19" />
      <circle cx="16.5" cy="14" r="1" fill="currentColor" stroke="none" />
    </svg>
  ),
  orders: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z" />
      <path d="M9 8h6M9 12h6M9 16h3" />
    </svg>
  ),
  coins: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.5 9.5h5M12 7v10M9.5 14.5h5" />
    </svg>
  ),
  crown: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 18l1.5-11 4.5 5 3-6 3 6 4.5-5L21 18H3z" />
    </svg>
  ),
  offer: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20.5 13.5l-7 7a2 2 0 01-2.8 0L3.5 13.3V4.5a1 1 0 011-1h8.8l7.2 7.2a2 2 0 010 2.8z" />
      <circle cx="8" cy="8" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  ),
  gallery: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <circle cx="9" cy="9.5" r="1.5" />
      <path d="M21 15l-5-5-8 8" />
    </svg>
  ),
  table: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="16" rx="2.5" />
      <path d="M16 3v4M8 3v4M3 10h18" />
    </svg>
  ),
  party: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 19l4-12 8 8-12 4z" />
      <path d="M14 5l.5-2M19 10l2-.5M17.5 6.5L19 5" />
    </svg>
  ),
  chat: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 5.5A2.5 2.5 0 016.5 3h11A2.5 2.5 0 0120 5.5v8a2.5 2.5 0 01-2.5 2.5H9l-5 4v-14.5z" />
    </svg>
  ),
  star: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3l2.7 5.6 6.2.9-4.5 4.4 1.1 6.1L12 17l-5.5 3 1.1-6.1-4.5-4.4 6.2-.9L12 3z" />
    </svg>
  ),
  device: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
      <path d="M11 18h2" />
    </svg>
  ),
  logout: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 17l-5-5 5-5M5 12h10M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3" />
    </svg>
  ),
  close: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  ),
  chevron: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 6l6 6-6 6" />
    </svg>
  ),
};

function DrawerRow({ icon, label, subtitle, badge, tint = "#F4F5F7", iconColor = "#1C1C1C", danger = false, onClick, borderTop = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="ep-z-compact flex w-full cursor-pointer items-center gap-3 border-0 bg-white px-3.5 py-2.5 text-left transition active:bg-gray-50"
      style={{ borderTop: borderTop ? "1px solid #F1F2F6" : "none" }}
    >
      <span
        className="grid h-9 w-9 shrink-0 place-items-center rounded-xl"
        style={{ background: tint, color: iconColor }}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className="block truncate text-[13.5px] font-semibold leading-snug"
          style={{ color: danger ? "#E23744" : "#1C1C1C", fontFamily: "Poppins, system-ui, sans-serif" }}
        >
          {label}
        </span>
        {subtitle && (
          <span className="block truncate text-[11px] font-medium text-[#6B7280]">{subtitle}</span>
        )}
      </span>
      {badge && (
        <span className="shrink-0 rounded-full bg-[#EEF4FF] px-2 py-0.5 text-[10.5px] font-bold text-[#2563EB]">
          {badge}
        </span>
      )}
      {!danger && (
        <span className="shrink-0 text-[#9CA3AF]">{ICONS.chevron}</span>
      )}
    </button>
  );
}

function DrawerSection({ title, children }) {
  const valid = (Array.isArray(children) ? children : [children]).filter(Boolean);
  if (valid.length === 0) return null;
  return (
    <div className="mb-3">
      <div className="mb-1.5 px-1 text-[10.5px] font-bold uppercase tracking-wider text-[#6B7280]">
        {title}
      </div>
      <div className="overflow-hidden rounded-2xl border border-[#ECEEF2] bg-white shadow-[0_1px_4px_rgba(28,28,28,0.03)]">
        {valid}
      </div>
    </div>
  );
}

const CustomerSidebarDrawer = memo(function CustomerSidebarDrawer({
  open,
  restaurantName,
  fulfillmentMode,
  table,
  isLoggedIn,
  custName,
  custPhone,
  balanceCoins = 0,
  viewMode,
  config = {},
  reviewUrl,
  onClose,
  onToggleViewMode,
  onOpenGallery,
  onOpenOrderHistory,
  onOpenWallet,
  onOpenCoinHistory,
  onOpenOffers,
  onOpenTableBooking,
  onOpenPartyBooking,
  onOpenLoyalty,
  onOpenChat,
  onLogout,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const displayName = (custName || "").trim() || (isLoggedIn ? "Guest Member" : "Welcome, Guest");
  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || "")
    .join("")
    .toUpperCase() || "EP";
  const modeLabel = fulfillmentMode === "takeaway"
    ? "Takeaway"
    : fulfillmentMode === "delivery"
      ? "Home Delivery"
      : `Table ${table} · Dine-in`;

  const accountRows = [
    config.showWalletView !== false && (
      <DrawerRow
        key="wallet"
        icon={ICONS.wallet}
        label="Wallet & Credits"
        subtitle="Manage EatCoins balance"
        badge={`${balanceCoins} pts`}
        tint="#EEF4FF"
        iconColor="#2563EB"
        onClick={onOpenWallet}
      />
    ),
    <DrawerRow
      key="orders"
      icon={ICONS.orders}
      label="Order History"
      subtitle="View past bills & reorder"
      tint="#F4F5F7"
      iconColor="#1C1C1C"
      borderTop={config.showWalletView !== false}
      onClick={onOpenOrderHistory}
    />,
    config.showWalletView !== false && (
      <DrawerRow
        key="coins"
        icon={ICONS.coins}
        label="Coin History"
        tint="#FEF3C7"
        iconColor="#B45309"
        borderTop
        onClick={onOpenCoinHistory}
      />
    ),
    config.showLoyaltyCard !== false && (
      <DrawerRow
        key="loyalty"
        icon={ICONS.crown}
        label="VIP Loyalty"
        subtitle="Exclusive 20% Elite savings"
        tint="#FFF1F2"
        iconColor="#E23744"
        borderTop
        onClick={onOpenLoyalty}
      />
    ),
  ].filter(Boolean);

  const exploreRows = [
    <DrawerRow
      key="offers"
      icon={ICONS.offer}
      label="Today's Offers"
      tint="#E6F6EC"
      iconColor="#1C9D49"
      onClick={onOpenOffers}
    />,
    config.showGallery !== false && (
      <DrawerRow
        key="gallery"
        icon={ICONS.gallery}
        label="Photo Gallery"
        tint="#F4F5F7"
        iconColor="#374151"
        borderTop
        onClick={onOpenGallery}
      />
    ),
    config.showBookings !== false && (
      <DrawerRow
        key="table"
        icon={ICONS.table}
        label="Table Booking"
        tint="#EEF4FF"
        iconColor="#2563EB"
        borderTop
        onClick={onOpenTableBooking}
      />
    ),
    config.showBookings !== false && (
      <DrawerRow
        key="party"
        icon={ICONS.party}
        label="Party Booking"
        tint="#FFF1F2"
        iconColor="#E23744"
        borderTop
        onClick={onOpenPartyBooking}
      />
    ),
  ].filter(Boolean);

  const supportRows = [
    config.showChat !== false && (
      <DrawerRow
        key="chat"
        icon={ICONS.chat}
        label="Chat with Restaurant"
        tint="#EEF4FF"
        iconColor="#2563EB"
        onClick={onOpenChat}
      />
    ),
    config.showReviewLink !== false && reviewUrl && (
      <DrawerRow
        key="review"
        icon={ICONS.star}
        label="Rate on Google"
        tint="#FEF3C7"
        iconColor="#D97706"
        borderTop={config.showChat !== false}
        onClick={() => { onClose(); window.open(reviewUrl, "_blank", "noopener,noreferrer"); }}
      />
    ),
    <DrawerRow
      key="mode"
      icon={ICONS.device}
      label={viewMode === "desktop" ? "Switch to App View" : "Switch to Desktop View"}
      tint="#F4F5F7"
      iconColor="#374151"
      borderTop={config.showChat !== false || (config.showReviewLink !== false && Boolean(reviewUrl))}
      onClick={onToggleViewMode}
    />,
  ].filter(Boolean);

  return (
    <div className="fixed inset-0 z-[120] flex">
      <aside
        aria-label="Restaurant navigation"
        className="slide-right ep-customer-sidebar-panel flex h-full w-[86%] max-w-[316px] flex-col bg-[#F4F5F7] text-[#1C1C1C] shadow-2xl"
        style={{ colorScheme: "light", paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        {/* Clean profile header */}
        <div className="shrink-0 border-b border-[#ECEEF2] bg-white px-4 pb-3.5 pt-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-3">
              <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[#E23744] text-sm font-bold tracking-wide text-white shadow-sm">
                {initials}
              </div>
              <div className="min-w-0">
                <div className="truncate text-[15px] font-bold leading-tight text-[#1C1C1C]" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>
                  {displayName}
                </div>
                <div className="mt-0.5 truncate text-[11.5px] font-medium text-[#6B7280]">
                  {isLoggedIn && custPhone ? custPhone : restaurantName}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close menu"
              className="ep-z-compact grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-[#F4F5F7] text-[#374151]"
            >
              {ICONS.close}
            </button>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF4FF] px-2.5 py-1 text-[11px] font-bold text-[#2563EB]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#1C9D49]" />
              {modeLabel}
            </span>
          </div>
        </div>

        {/* Scrollable grouped sections */}
        <div className="enp-hs flex-1 overflow-y-auto px-3.5 py-3.5">
          <DrawerSection title="Account & Rewards">{accountRows}</DrawerSection>
          <DrawerSection title="Explore & Bookings">{exploreRows}</DrawerSection>
          <DrawerSection title="Support & Preferences">{supportRows}</DrawerSection>

          {config.showQrInSidebar !== false && (
            <div className="mb-3 flex items-center gap-3 rounded-2xl border border-[#D6E4FF] bg-[#EEF4FF] p-3">
              <div className="shrink-0 overflow-hidden rounded-xl bg-white p-1.5 shadow-xs">
                <QRCodeSVG value={window.location.href} size={58} />
              </div>
              <div className="min-w-0">
                <div className="text-[12.5px] font-bold text-[#1C1C1C]">Share Menu QR</div>
                <div className="mt-0.5 text-[11px] leading-snug text-[#4B5563]">
                  Scan to open this menu on another phone instantly.
                </div>
              </div>
            </div>
          )}

          <div className="overflow-hidden rounded-2xl border border-[#ECEEF2] bg-white shadow-[0_1px_4px_rgba(28,28,28,0.03)]">
            <DrawerRow
              icon={ICONS.logout}
              label="Log out"
              tint="#FFF1F2"
              iconColor="#E23744"
              danger
              onClick={onLogout}
            />
          </div>
        </div>
      </aside>
      <div className="flex-1 bg-black/45 backdrop-blur-[1px]" onClick={onClose} />
    </div>
  );
});

export default CustomerSidebarDrawer;
