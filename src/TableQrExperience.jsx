import { useMemo, useRef, useState } from "react";
import "./TableQrExperience.css";

const CATEGORY_PRIORITY = [
  "chef",
  "starter",
  "main course",
  "thali",
  "mutton",
  "chicken",
  "tandoor",
  "biryani",
  "rice",
  "bread",
  "paneer",
  "dal",
  "soya",
  "chinese",
  "momos",
  "pizza",
  "maggi",
  "soup",
  "drink",
  "shake",
  "dessert",
  "combo",
];

function categoryRank(category) {
  const normalized = String(category || "").toLowerCase();
  const index = CATEGORY_PRIORITY.findIndex((part) => normalized.includes(part));
  return index < 0 ? CATEGORY_PRIORITY.length : index;
}

function TableBadge({ table, isCabin }) {
  if (table == null) return null;
  return (
    <span className="table-qr-badge">
      {isCabin ? `CABIN • TABLE ${table}` : `TABLE ${table}`}
    </span>
  );
}

function Brand({ compact = false }) {
  return (
    <div className={`table-qr-brand${compact ? " is-compact" : ""}`}>
      <img src="/logo192.png.jpg" alt="" />
      <div>
        <strong>EAT &amp; PARK RESTAURANT</strong>
        <span>Your Second Kitchen</span>
      </div>
    </div>
  );
}

export default function TableQrExperience({
  screen,
  table,
  isCabin,
  menu,
  priceFor,
  onScreenChange,
}) {
  const [page, setPage] = useState(0);
  const [contentsOpen, setContentsOpen] = useState(false);
  const touchStart = useRef(null);
  const categories = useMemo(() => {
    const names = [...new Set((menu || []).map((item) => item.category).filter(Boolean))];
    return names.sort((a, b) => categoryRank(a) - categoryRank(b) || a.localeCompare(b));
  }, [menu]);
  const pages = useMemo(
    () => categories.map((category) => ({
      category,
      items: (menu || []).filter((item) => item.category === category),
    })),
    [categories, menu],
  );
  const totalPages = pages.length + 1;
  const goToPage = (nextPage) => setPage(Math.max(0, Math.min(totalPages - 1, nextPage)));
  const handleTouchStart = (event) => {
    const touch = event.touches[0];
    touchStart.current = { x: touch.clientX, y: touch.clientY };
  };
  const handleTouchEnd = (event) => {
    if (!touchStart.current) return;
    const touch = event.changedTouches[0];
    const deltaX = touch.clientX - touchStart.current.x;
    const deltaY = touch.clientY - touchStart.current.y;
    touchStart.current = null;
    if (Math.abs(deltaX) > 55 && Math.abs(deltaX) > Math.abs(deltaY) * 1.25) {
      goToPage(page + (deltaX < 0 ? 1 : -1));
    }
  };

  if (screen === "welcome") {
    return (
      <main className="table-qr-screen table-qr-welcome">
        <section className="table-qr-welcome-card">
          <div className="table-qr-welcome-brand">
            <Brand />
            <TableBadge table={table} isCabin={isCabin} />
          </div>
          <div className="table-qr-welcome-copy">
            <span className="table-qr-eyebrow">WELCOME TO EAT &amp; PARK</span>
            <h1>Good food, your way.</h1>
            <p>Take a look through our menu or send your order straight to the kitchen.</p>
          </div>
          <div className="table-qr-choice-list">
            <button type="button" className="table-qr-choice menu-choice" onClick={() => onScreenChange("menu")}>
              <span className="table-qr-choice-icon" aria-hidden="true">📖</span>
              <span className="table-qr-choice-copy">
                <strong>View Menu Book</strong>
                <span>Flip through our digital menu like a book</span>
                <span lang="hi">बुक की तरह मेनू देखें</span>
              </span>
              <span className="table-qr-choice-arrow" aria-hidden="true">→</span>
            </button>
            <button type="button" className="table-qr-choice order-choice" onClick={() => onScreenChange("order")}>
              <span className="table-qr-choice-icon" aria-hidden="true">🛒</span>
              <span className="table-qr-choice-copy">
                <strong>Open Order App</strong>
                <span>Place your order directly to the kitchen</span>
                <span lang="hi">सीधे ऑर्डर करें</span>
              </span>
              <span className="table-qr-choice-arrow" aria-hidden="true">→</span>
            </button>
          </div>
          <p className="table-qr-footer-note">Made with care at Eat &amp; Park</p>
        </section>
      </main>
    );
  }

  return (
    <main className="table-qr-screen table-qr-book">
      <header className="table-qr-book-bar">
        <button type="button" className="table-qr-small-button" onClick={() => onScreenChange("welcome")}>← Back</button>
        <Brand compact />
        <TableBadge table={table} isCabin={isCabin} />
      </header>

      <div className="table-qr-book-meta">
        <span className="table-qr-eyebrow">THE DIGITAL MENU BOOK</span>
      </div>

      <section
        className="table-qr-page-stage"
        aria-live="polite"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {page === 0 ? (
          <article className="table-qr-page table-qr-cover">
            <img src="/logo192.png.jpg" alt="" className="table-qr-cover-logo" />
            <span className="table-qr-eyebrow">A TASTE OF HOME</span>
            <h1>EAT &amp; PARK<br />RESTAURANT</h1>
            <p>Your Second Kitchen</p>
            <p className="table-qr-cover-welcome">Welcome to a cozy dining experience — crafted fresh for you.</p>
            <TableBadge table={table} isCabin={isCabin} />
            <div className="table-qr-cover-details" aria-label="Restaurant information">
              <div><span>Timings</span><strong>Open Daily · 11:00 AM – 10:00 PM</strong></div>
              <div><span>Location</span><strong>Girja More, Ara, Bihar</strong></div>
              <div><span>Order / Enquiry</span><strong><a href="tel:8271918062">8271918062</a></strong></div>
            </div>
            <button type="button" className="table-qr-open-menu" onClick={() => goToPage(1)}>
              Open Menu <span aria-hidden="true">→</span>
            </button>
            <span className="table-qr-swipe-hint">Swipe to begin · or tap above</span>
          </article>
        ) : (
          <article className="table-qr-page table-qr-category-page" key={pages[page - 1]?.category || page}>
            <div className="table-qr-category-heading">
              <span className="table-qr-eyebrow">FROM OUR KITCHEN</span>
              <h1>{pages[page - 1]?.category || "Our Menu"}</h1>
              <span className="table-qr-ornament" aria-hidden="true">✦</span>
            </div>
            <div className="table-qr-items">
              {(pages[page - 1]?.items || []).map((item) => (
                <div className={`table-qr-menu-item${item.available === false ? " is-unavailable" : ""}`} key={item.id}>
                  <span className={`table-qr-diet-dot ${item.veg === true ? "is-veg" : item.veg === false ? "is-nonveg" : "is-unspecified"}`} title={item.veg === true ? "Vegetarian" : item.veg === false ? "Non-vegetarian" : "Dietary type not specified"} />
                  <span className="table-qr-menu-item-copy">
                    <strong>{item.name}</strong>
                    {item.portion && <span className="table-qr-portion">{item.portion}</span>}
                    {item.available === false && <span className="table-qr-unavailable-label">Currently unavailable</span>}
                  </span>
                  <span className="table-qr-leader" aria-hidden="true" />
                  <strong className="table-qr-price">₹{Number(priceFor(item.price) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</strong>
                </div>
              ))}
            </div>
          </article>
        )}
      </section>

      <footer className="table-qr-page-controls">
        <button type="button" className="table-qr-page-button" onClick={() => goToPage(page - 1)} disabled={page === 0} aria-label="Previous page">‹</button>
        <span className="table-qr-page-indicator">Page {page + 1} / {totalPages}</span>
        <button type="button" className="table-qr-page-button" onClick={() => goToPage(page + 1)} disabled={page >= totalPages - 1} aria-label="Next page">›</button>
        <button type="button" className="table-qr-contents-button" aria-label="Open menu contents" onClick={() => setContentsOpen(true)}>☷ <span>Contents</span></button>
        <button type="button" className="table-qr-order-switch" title="Switch to Order App" onClick={() => onScreenChange("order")}>🛒 <span>Order Now</span></button>
      </footer>

      {contentsOpen && (
        <div className="table-qr-drawer-backdrop" role="presentation" onClick={() => setContentsOpen(false)}>
          <section className="table-qr-contents-drawer" role="dialog" aria-modal="true" aria-label="Menu contents" onClick={(event) => event.stopPropagation()}>
            <div className="table-qr-drawer-heading">
              <div><span className="table-qr-eyebrow">EXPLORE</span><h2>Menu Contents</h2></div>
              <button type="button" className="table-qr-small-button" onClick={() => setContentsOpen(false)} aria-label="Close contents">✕</button>
            </div>
            <button type="button" className="table-qr-content-link" onClick={() => { goToPage(0); setContentsOpen(false); }}>Cover <span>Page 1</span></button>
            {pages.map(({ category }, index) => (
              <button type="button" className="table-qr-content-link" key={category} onClick={() => { goToPage(index + 1); setContentsOpen(false); }}>
                {category}<span>Page {index + 2}</span>
              </button>
            ))}
          </section>
        </div>
      )}
    </main>
  );
}
