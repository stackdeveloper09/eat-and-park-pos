import { memo, useEffect } from "react";
import { QRCodeSVG } from "qrcode.react";
import { DEFAULT_STAMP_REWARD_THRESHOLD } from "../lib/stampRewards";

const ICONS = {
  receipt: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 3h14v18l-2.5-1.8L14 21l-2-1.8L10 21l-2.5-1.8L5 21V3z" />
      <path d="M8.5 8h7M8.5 12h7M8.5 16h4" />
    </svg>
  ),
  wallet: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2.5" y="5.5" width="19" height="13" rx="3" />
      <path d="M2.5 10h19" />
      <circle cx="16.5" cy="14" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  ),
  orders: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2" />
      <rect x="9" y="3" width="6" height="4" rx="1" />
      <path d="M9 12h6M9 16h4" />
    </svg>
  ),
  coins: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.5 9.5h5M12 7v10M9.5 14.5h5" />
    </svg>
  ),
  crown: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 18l1.5-11 4.5 5 3-6 3 6 4.5-5L21 18H3z" />
    </svg>
  ),
  offer: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20.5 13.5l-7 7a2 2 0 01-2.8 0L3.5 13.3V4.5a1 1 0 011-1h8.8l7.2 7.2a2 2 0 010 2.8z" />
      <circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  ),
  gallery: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <circle cx="9" cy="9.5" r="1.6" />
      <path d="M21 15l-5-5-8 8" />
    </svg>
  ),
  table: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M16 3v4M8 3v4M3 10h18" />
    </svg>
  ),
  party: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 19l4-12 8 8-12 4z" />
      <path d="M14 5l.5-2M19 10l2-.5M17.5 6.5L19 5" />
    </svg>
  ),
  chat: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 5.5A2.5 2.5 0 016.5 3h11A2.5 2.5 0 0120 5.5v8a2.5 2.5 0 01-2.5 2.5H9l-5 4v-14.5z" />
    </svg>
  ),
  star: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3l2.7 5.6 6.2.9-4.5 4.4 1.1 6.1L12 17l-5.5 3 1.1-6.1-4.5-4.4 6.2-.9L12 3z" />
    </svg>
  ),
  device: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
      <path d="M11 18h2" />
    </svg>
  ),
  logout: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 17l-5-5 5-5M5 12h10M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3" />
    </svg>
  ),
  close: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  ),
  chevron: (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 6l6 6-6 6" />
    </svg>
  ),
};

function DrawerRow({ icon, label, subtitle, badge, badgeTone = "blue", tint = "#F3F4F6", iconColor = "#111827", danger = false, onClick, borderTop = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`ep-drawer-row ep-z-compact${borderTop ? " is-divided" : ""}${danger ? " is-danger" : ""}`}
    >
      <span
        className="ep-drawer-row__icon"
        style={{ background: tint, color: iconColor }}
      >
        {icon}
      </span>
      <span className="ep-drawer-row__text">
        <span className="ep-drawer-row__label">{label}</span>
        {subtitle && (
          <span className="ep-drawer-row__sub">{subtitle}</span>
        )}
      </span>
      {badge && (
        <span className={`ep-drawer-row__badge is-${badgeTone}`}>
          {badge}
        </span>
      )}
      {!danger && (
        <span className="ep-drawer-row__chev">{ICONS.chevron}</span>
      )}
    </button>
  );
}

function DrawerSection({ title, children }) {
  const valid = (Array.isArray(children) ? children : [children]).filter(Boolean);
  if (valid.length === 0) return null;
  return (
    <div className="ep-drawer-section">
      <div className="ep-drawer-section__title">{title}</div>
      <div className="ep-drawer-card">{valid}</div>
    </div>
  );
}

const CustomerSidebarDrawer = memo(function CustomerSidebarDrawer({
  open,
  restaurantName,
  address,
  fulfillmentMode,
  table,
  isLoggedIn,
  custName,
  custPhone,
  balanceCoins = 0,
  stampCount = 0,
  stampThreshold = DEFAULT_STAMP_REWARD_THRESHOLD,
  activeOrderCount = 0,
  activeOrderTotal = 0,
  recentOrders = [],
  viewMode,
  config = {},
  reviewUrl,
  onClose,
  onChangeTable,
  onReorder,
  onOpenActiveOrder,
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
    ? "Takeaway Pickup"
    : fulfillmentMode === "delivery"
      ? "Home Delivery"
      : `Table ${table} · Change`;

  const accountRows = [
    config.showWalletView !== false && (
      <DrawerRow
        key="wallet"
        icon={ICONS.wallet}
        label="Wallet & Credits"
        subtitle="Check EatCoins balance & coupons"
        badge={`${balanceCoins} pts`}
        badgeTone="blue"
        tint="linear-gradient(135deg, #EFF6FF, #DBEAFE)"
        iconColor="#1D4ED8"
        onClick={onOpenWallet}
      />
    ),
    <DrawerRow
      key="orders"
      icon={ICONS.orders}
      label="Order History"
      subtitle="Past orders, bills & quick reorder"
      tint="linear-gradient(135deg, #F3F4F6, #E5E7EB)"
      iconColor="#1F2937"
      borderTop={config.showWalletView !== false}
      onClick={onOpenOrderHistory}
    />,
    config.showWalletView !== false && (
      <DrawerRow
        key="coins"
        icon={ICONS.coins}
        label="Coin History"
        subtitle="Points earned & redeemed log"
        tint="linear-gradient(135deg, #FEF9C3, #FDE68A)"
        iconColor="#B45309"
        borderTop
        onClick={onOpenCoinHistory}
      />
    ),
    config.showLoyaltyCard !== false && (
      <DrawerRow
        key="loyalty"
        icon={ICONS.crown}
        label="VIP Loyalty Club"
        subtitle="Save 20% on every order"
        badge="20% OFF"
        badgeTone="rose"
        tint="linear-gradient(135deg, #FFE4E6, #FECDD3)"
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
      subtitle="Fresh combos & live discounts"
      tint="linear-gradient(135deg, #DCFCE7, #BBF7D0)"
      iconColor="#15803D"
      onClick={onOpenOffers}
    />,
    config.showGallery !== false && (
      <DrawerRow
        key="gallery"
        icon={ICONS.gallery}
        label="Photo Gallery"
        subtitle="Explore our kitchen & ambience"
        tint="linear-gradient(135deg, #F3E8FF, #E9D5FF)"
        iconColor="#7E22CE"
        borderTop
        onClick={onOpenGallery}
      />
    ),
    config.showBookings !== false && (
      <DrawerRow
        key="table"
        icon={ICONS.table}
        label="Book a Table"
        subtitle="Reserve your seat in advance"
        tint="linear-gradient(135deg, #EFF6FF, #DBEAFE)"
        iconColor="#1D4ED8"
        borderTop
        onClick={onOpenTableBooking}
      />
    ),
    config.showBookings !== false && (
      <DrawerRow
        key="party"
        icon={ICONS.party}
        label="Party & Events"
        subtitle="Birthdays, family dinners & groups"
        tint="linear-gradient(135deg, #FFE4E6, #FECDD3)"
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
        subtitle="Ask staff about food or your bill"
        tint="linear-gradient(135deg, #E0F2FE, #BAE6FD)"
        iconColor="#0369A1"
        onClick={onOpenChat}
      />
    ),
    config.showReviewLink !== false && reviewUrl && (
      <DrawerRow
        key="review"
        icon={ICONS.star}
        label="Rate us on Google"
        subtitle="Share your dining experience"
        tint="linear-gradient(135deg, #FEF3C7, #FDE68A)"
        iconColor="#D97706"
        borderTop={config.showChat !== false}
        onClick={() => { onClose(); window.open(reviewUrl, "_blank", "noopener,noreferrer"); }}
      />
    ),
    <DrawerRow
      key="mode"
      icon={ICONS.device}
      label={viewMode === "desktop" ? "Switch to App View" : "Switch to Desktop View"}
      subtitle={viewMode === "desktop" ? "Compact mobile layout" : "Wider screen layout"}
      tint="linear-gradient(135deg, #F3F4F6, #E5E7EB)"
      iconColor="#374151"
      borderTop={config.showChat !== false || (config.showReviewLink !== false && Boolean(reviewUrl))}
      onClick={onToggleViewMode}
    />,
  ].filter(Boolean);

  return (
    <div className="fixed inset-0 z-[120] flex">
      <aside
        aria-label="Restaurant navigation"
        className="slide-right ep-customer-sidebar-panel ep-drawer"
      >
        {/* Branded hospitality header */}
        <div className="ep-drawer-header">
          <div className="ep-drawer-header__top">
            <div className="ep-drawer-profile">
              <div className="ep-drawer-avatar">{initials}</div>
              <div className="min-w-0">
                <div className="ep-drawer-name">{displayName}</div>
                <div className="ep-drawer-meta">
                  {isLoggedIn && custPhone ? `+91 ${custPhone}` : restaurantName}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close menu"
              className="ep-drawer-close ep-z-compact"
            >
              {ICONS.close}
            </button>
          </div>

          <div className="ep-drawer-stats">
            <button
              type="button"
              onClick={onChangeTable}
              className="ep-drawer-pill ep-z-compact"
              style={{ cursor: onChangeTable ? "pointer" : "default" }}
            >
              <span className="ep-drawer-pill__dot" />
              {modeLabel}
              {onChangeTable && <span aria-hidden="true"> ▾</span>}
            </button>
            {config.showWalletView !== false && (
              <span className="ep-drawer-pill is-gold">
                🪙 {balanceCoins} pts
              </span>
            )}
            {config.showLoyaltyCard !== false && (
              <span className="ep-drawer-pill is-gold">
                🎁 {Math.min(stampThreshold, Math.max(0, stampCount))}/{stampThreshold} stamps
              </span>
            )}
          </div>
        </div>

        {/* Scrollable body */}
        <div className="enp-hs ep-drawer-body">
          {activeOrderCount > 0 && onOpenActiveOrder && (
            <button
              type="button"
              onClick={onOpenActiveOrder}
              className="ep-drawer-active-card ep-z-compact"
            >
              <span className="ep-drawer-active-card__icon">{ICONS.receipt}</span>
              <span className="ep-drawer-row__text">
                <span className="ep-drawer-active-card__title">
                  {activeOrderCount} Running Order{activeOrderCount > 1 ? "s" : ""}
                  {activeOrderTotal > 0 ? ` · ₹${Math.round(activeOrderTotal)}` : ""}
                </span>
                <span className="ep-drawer-active-card__sub">
                  View order, 5% GST bill &amp; Pay via UPI
                </span>
              </span>
              <span className="ep-drawer-active-card__cta">Open</span>
            </button>
          )}

          <DrawerSection title="Order Again">
            {config.showOrderAgain !== false && isLoggedIn && recentOrders.length > 0 && onReorder
              ? recentOrders.slice(0, 4).map((o, idx) => {
                  const summary = (o.items || []).slice(0, 2).map((i) => i.name).join(", ")
                    + ((o.items || []).length > 2 ? ` +${(o.items || []).length - 2}` : "");
                  const shortId = o.orderNumber ? `#${o.orderNumber}` : `#${String(o.id || "").slice(1, 5).toUpperCase()}`;
                  return (
                    <DrawerRow
                      key={o.id || idx}
                      icon={ICONS.orders}
                      label={summary || "Past Order"}
                      subtitle={`${shortId} · ₹${Math.round(o.finalTotal || 0)} · Tap to reorder`}
                      badge="Reorder"
                      badgeTone="rose"
                      tint="linear-gradient(135deg, #FFF1F2, #FFE4E6)"
                      iconColor="#E23744"
                      borderTop={idx > 0}
                      onClick={() => onReorder(o)}
                    />
                  );
                })
              : null}
          </DrawerSection>
          <DrawerSection title="Account & Rewards">{accountRows}</DrawerSection>
          <DrawerSection title="Explore & Bookings">{exploreRows}</DrawerSection>
          <DrawerSection title="Support & Preferences">{supportRows}</DrawerSection>

          {config.showQrInSidebar !== false && (
            <div className="ep-drawer-qr">
              <div className="ep-drawer-qr__box">
                <QRCodeSVG value={window.location.href} size={62} />
              </div>
              <div className="min-w-0">
                <div className="ep-drawer-qr__title">Share Menu QR</div>
                <div className="ep-drawer-qr__sub">
                  Scan to open this live menu on your friend&rsquo;s phone instantly.
                </div>
              </div>
            </div>
          )}

          <div className="ep-drawer-card">
            <DrawerRow
              icon={ICONS.logout}
              label="Log out"
              subtitle="Sign out & clear saved session"
              tint="linear-gradient(135deg, #FFE4E6, #FECDD3)"
              iconColor="#E23744"
              danger
              onClick={onLogout}
            />
          </div>

          <div className="ep-drawer-footer">
            <div className="ep-drawer-footer__brand">{restaurantName}</div>
            {address && <div className="ep-drawer-footer__addr">{address}</div>}
          </div>
        </div>
      </aside>
      <div className="flex-1 bg-black/50 backdrop-blur-[2px]" onClick={onClose} />
    </div>
  );
});

export default CustomerSidebarDrawer;
