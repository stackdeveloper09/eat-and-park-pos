import { useEffect, useMemo, useRef, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "./firebase";
import { STRUCTURED_CATEGORIES, getItemDietTag, resolveStructuredCategory, sortCategoriesByOrder } from "./lib/menuCategories";
import "./TableQrExperience.css";

const MENU_PAGE_GROUPS = [
  {
    title: "P1",
    categories: [
      "Chef's Special",
      "Soup",
      "Chinese Starter",
      "Snacks",
      "Momos",
      "Chicken Starters",
      "Burgers & Sandwiches",
      "Pizza",
      "Rolls",
    ],
  },
  {
    title: "P2",
    categories: [
      "Tandoori",
      "Sabji & Dal",
      "Indian Bread",
      "Raita & Salad",
      "Indian Main Course",
      "Paneer Specials",
      "Chicken Main Course",
      "Pasta & Noodles",
    ],
  },
  {
    title: "P3",
    categories: ["Rice & Biryani", "Beverages & Desserts", "Booking"],
  },
];

function sortItems(items) {
  return [...items].sort((a, b) => {
    const aOrder = a.menuBookOrder;
    const bOrder = b.menuBookOrder;
    const aHasOrder = aOrder != null && Number.isFinite(Number(aOrder));
    const bHasOrder = bOrder != null && Number.isFinite(Number(bOrder));
    if (aHasOrder && bHasOrder) return Number(aOrder) - Number(bOrder) || String(a.name || "").localeCompare(String(b.name || ""));
    if (aHasOrder) return -1;
    if (bHasOrder) return 1;
    return String(a.name || "").localeCompare(String(b.name || ""));
  });
}

const DISH_PHOTOS = [
  [/baby[\s-]?corn/i, "photo-1512621776951-a57141f2eefd"],
  [/paneer|butter masala|chilli/i, "photo-1603894584373-5ac82b2ae398"],
  [/manchurian|fried rice/i, "photo-1512058564366-18510be2db19"],
  [/noodle|chowmein/i, "photo-1569718212165-3a8278d5f624"],
  [/biryani|pulao/i, "photo-1589302168068-964664d93dc0"],
  [/chicken|mutton|tandoori|tikka|kebab/i, "photo-1599487488170-d11ec9c172f0"],
  [/momos/i, "photo-1563245372-f21724e3856d"],
  [/dal|soup|raita/i, "photo-1547592180-85f173990554"],
  [/naan|roti|paratha/i, "photo-1567188040759-fb8a883dc6d8"],
  [/roll/i, "photo-1626700051175-6818013e1d4f"],
  [/shake|lassi|mocktail|drink|tea|coffee/i, "photo-1551024709-8f23befc6f87"],
  [/gulab jamun|dessert|ice cream/i, "photo-1563805042-7684c019e1cb"],
  [/salad/i, "photo-1546069901-ba9599a7e63c"],
];
const CATEGORY_PHOTOS = [
  [/soup|dal|raita/i, "photo-1547592180-85f173990554"],
  [/starter|snack|appetizer|tandoor|kebab/i, "photo-1599487488170-d11ec9c172f0"],
  [/chinese|noodle|rice/i, "photo-1512058564366-18510be2db19"],
  [/biryani/i, "photo-1589302168068-964664d93dc0"],
  [/bread|roti|naan|paratha/i, "photo-1567188040759-fb8a883dc6d8"],
  [/drink|beverage|shake|tea|coffee|lassi/i, "photo-1551024709-8f23befc6f87"],
  [/dessert|sweet|ice.?cream/i, "photo-1563805042-7684c019e1cb"],
];
const PIECE_COUNT = /\b\d+\s*(?:pc|pcs|piece|pieces)\b/i;
const COUNTABLE_DISH = /\b(momos?|tikka|kebabs?|lollipop|wings?|spring[\s-]?rolls?|rolls?|samosas?|cutlets?|rotis?|naans?)\b/i;
const PIECE_COUNT_DISH = /\b(baby[\s-]?corn|chilli[\s-]?paneer|manchurian|noodles?|chowmein|fried[\s-]?rice|biryani|curry|masala|kadhai|handi|dal|gravy|soup)\b/i;

function photoForItem(item) {
  const source = `${item.name || ""} ${item.category || ""}`;
  const match = DISH_PHOTOS.find(([pattern]) => pattern.test(source));
  const categoryMatch = CATEGORY_PHOTOS.find(([pattern]) => pattern.test(String(item.category || "")));
  const photoId = match?.[1] || categoryMatch?.[1];
  return photoId ? `https://images.unsplash.com/${photoId}?auto=format&fit=crop&w=600&q=80` : "";
}

function displayNameFor(item) {
  if (item.menuBookDisplayName?.trim()) return item.menuBookDisplayName.trim();
  if (!COUNTABLE_DISH.test(item.name || "") && PIECE_COUNT_DISH.test(item.name || "")) {
    return String(item.name || "").replace(/\s*[-–—]?\s*\b\d+\s*(?:pc|pcs|piece|pieces)\b/gi, "").trim();
  }
  return item.name;
}

function portionFor(item) {
  if (item.portionLabel === "None") return "";
  if (item.portionLabel === "Custom") return item.portionLabelCustom || item.portion || "";
  if (item.portionLabel) return item.portionLabel;
  const source = `${item.name || ""} ${item.portion || ""}`;
  if (!COUNTABLE_DISH.test(source) && PIECE_COUNT_DISH.test(source) && PIECE_COUNT.test(source)) {
    const hasHalf = ["halfPrice", "priceHalf", "half"].some((key) => item[key] != null && item[key] !== "" && Number.isFinite(Number(item[key])));
    const hasFull = ["fullPrice", "priceFull", "full"].some((key) => item[key] != null && item[key] !== "" && Number.isFinite(Number(item[key])));
    return hasHalf && hasFull ? "Half / Full" : "1 Plate";
  }
  return item.portion || "";
}

function MenuBookDishCard({ item, priceFor, showMenuImages = true }) {
  const [imageFailed, setImageFailed] = useState(false);
  const imageUrl = showMenuImages ? (item.imageUrl || item.image || photoForItem(item)) : "";
  useEffect(() => setImageFailed(false), [imageUrl]);
  const veg = getItemDietTag(item) === "veg";
  const nonVeg = !veg;
  const variants = item.variants && typeof item.variants === "object"
    ? Object.entries(item.variants).filter(([, price]) => price != null && price !== "" && Number.isFinite(Number(price)))
    : [];
  return (
    <article className={`table-qr-dish-card${item.available === false ? " is-unavailable" : ""}${showMenuImages ? "" : " is-text-only"}`}>
      {showMenuImages && (
        <div className="table-qr-dish-photo">
          {imageUrl && !imageFailed ? (
            <img src={imageUrl} alt={displayNameFor(item) || "Menu item"} loading="lazy" onError={() => setImageFailed(true)} />
          ) : (
            <span className="table-qr-dish-photo-fallback" aria-hidden="true">✦</span>
          )}
        </div>
      )}
      <div className="table-qr-dish-details">
        <div className="table-qr-dish-title">
          <span className={`table-qr-diet-dot ${veg ? "is-veg" : nonVeg ? "is-nonveg" : "is-unspecified"}`} title={veg ? "Vegetarian" : nonVeg ? "Non-vegetarian" : "Dietary type not specified"} />
          <strong>{displayNameFor(item)}</strong>
          {item.isBestseller === true && <span className="table-qr-bestseller-pill">★ Bestseller</span>}
        </div>
        {portionFor(item) && <span className="table-qr-portion">{portionFor(item)}</span>}
        {item.description && <span className="table-qr-dish-description">{item.description}</span>}
        {variants.length ? (
          <div className="table-qr-variant-chips">
            {variants.map(([name, price]) => (
              <span className="table-qr-variant-chip" key={name}>
                {name} <strong>₹{Number(priceFor(price) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</strong>
              </span>
            ))}
          </div>
        ) : (
          <div className="table-qr-dish-price-row">
            <span className="table-qr-leader" aria-hidden="true" />
            <strong className="table-qr-price">₹{Number(priceFor(item.price) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</strong>
          </div>
        )}
        {item.available === false && <span className="table-qr-unavailable-label">Currently unavailable</span>}
      </div>
    </article>
  );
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
  showMenuImages = true,
}) {
  const [page, setPage] = useState(0);
  const [contentsOpen, setContentsOpen] = useState(false);
  const [savedCategoryOrder, setSavedCategoryOrder] = useState([]);
  const [liveShowMenuImages, setLiveShowMenuImages] = useState(showMenuImages !== false);
  const touchStart = useRef(null);
  useEffect(() => {
    setLiveShowMenuImages(showMenuImages !== false);
  }, [showMenuImages]);
  useEffect(() => {
    if (screen !== "menu") return undefined;
    return onSnapshot(
      doc(db, "settings", "menu"),
      (snapshot) => {
        const data = snapshot.data() || {};
        const order = data.menuBookCategoryOrder;
        setSavedCategoryOrder(Array.isArray(order) ? order : []);
        if (typeof data.showMenuImages === "boolean") {
          setLiveShowMenuImages(data.showMenuImages);
        }
      },
      (error) => console.error("Unable to load Menu Book category order:", error),
    );
  }, [screen]);
  const categories = useMemo(() => {
    const names = [...new Set((menu || [])
      .filter((item) => item.hideInMenuBook !== true)
      .map((item) => resolveStructuredCategory(item))
      .filter(Boolean))];
    if (!savedCategoryOrder.length) {
      const structuredRank = new Map(STRUCTURED_CATEGORIES.map((name, index) => [name, index]));
      return sortCategoriesByOrder(names).sort((a, b) => {
        const sa = structuredRank.has(a) ? structuredRank.get(a) : Number.MAX_SAFE_INTEGER;
        const sb = structuredRank.has(b) ? structuredRank.get(b) : Number.MAX_SAFE_INTEGER;
        if (sa !== sb) return sa - sb;
        return a.localeCompare(b);
      });
    }
    const ranks = new Map(savedCategoryOrder.map((category, index) => [category, index]));
    return names.sort((a, b) => {
      const aRank = ranks.has(a) ? ranks.get(a) : Number.MAX_SAFE_INTEGER;
      const bRank = ranks.has(b) ? ranks.get(b) : Number.MAX_SAFE_INTEGER;
      return aRank - bRank || a.localeCompare(b);
    });
  }, [menu, savedCategoryOrder]);
  const pages = useMemo(
    () => {
      const visibleItems = (menu || []).filter((item) => item.hideInMenuBook !== true);
      const featured = sortItems(visibleItems.filter((item) => item.isBestseller === true));
      const groupedCategories = new Set(MENU_PAGE_GROUPS.flatMap(({ categories: names }) => names));
      const extraCategories = categories.filter((category) => !groupedCategories.has(category));
      return MENU_PAGE_GROUPS.map(({ title, categories: names }, index) => ({
        title,
        sections: [...names, ...(index === MENU_PAGE_GROUPS.length - 1 ? extraCategories : [])].map((category) => {
          const items = visibleItems.filter((item) => resolveStructuredCategory(item) === category);
          return {
            category,
            items: sortItems(category === "Chef's Special" ? [...new Set([...items, ...featured])] : items),
          };
        }),
      }));
    },
    [categories, menu],
  );
  const totalPages = pages.length;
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

      <style>{`
        .table-qr-book {
          --table-qr-gold: #F97316;
          --table-qr-gold-border: rgba(249, 115, 22, .3);
          --table-qr-orange: #F97316;
          --table-qr-orange-light: #FB923C;
        }
        .table-qr-book .table-qr-category-sections {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          align-content: start;
          gap: 16px 18px;
        }
        .table-qr-book .table-qr-category-section { min-width: 0; }
        .table-qr-book .table-qr-category-section h2 {
          margin: 0 0 8px;
          padding-bottom: 5px;
          border-bottom: 1px solid var(--table-qr-gold-border);
          color: var(--table-qr-gold);
          font-family: "Cormorant Garamond", Georgia, serif;
          font-size: 22px;
          font-weight: 600;
        }
        .table-qr-book .table-qr-items { gap: 7px; }
        .table-qr-book .table-qr-dish-card {
          grid-template-columns: 52px minmax(0, 1fr);
          gap: 8px;
          padding: 8px;
          border-color: var(--table-qr-gold-border);
        }
        .table-qr-book .table-qr-dish-card.is-text-only { grid-template-columns: minmax(0, 1fr); }
        .table-qr-book .table-qr-dish-photo { width: 52px; height: 52px; }
        .table-qr-book .table-qr-variant-chips { display: flex; flex-wrap: wrap; gap: 5px; }
        .table-qr-book .table-qr-variant-chip {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 3px 7px;
          border: 1px solid var(--table-qr-gold-border);
          border-radius: 999px;
          color: var(--table-qr-ink);
          font-size: 10px;
          line-height: 1.2;
          white-space: nowrap;
        }
        .table-qr-book .table-qr-variant-chip strong { color: var(--table-qr-gold); }
        @media (max-width: 720px) {
          .table-qr-book .table-qr-category-sections { grid-template-columns: minmax(0, 1fr); gap: 12px; }
          .table-qr-book .table-qr-category-section h2 { margin-bottom: 6px; font-size: 19px; }
          .table-qr-book .table-qr-items { gap: 5px; }
          .table-qr-book .table-qr-dish-card { grid-template-columns: 42px minmax(0, 1fr); gap: 7px; padding: 6px 7px; }
          .table-qr-book .table-qr-dish-card.is-text-only { grid-template-columns: minmax(0, 1fr); }
          .table-qr-book .table-qr-dish-photo { width: 42px; height: 42px; }
          .table-qr-book .table-qr-dish-details { gap: 3px; }
          .table-qr-book .table-qr-dish-title > strong { font-size: 12px; }
        }
      `}</style>

      <section
        className="table-qr-page-stage"
        aria-live="polite"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <article className="table-qr-page table-qr-category-page" key={pages[page]?.title || page}>
          <div className="table-qr-category-heading">
            <span className="table-qr-eyebrow">FROM OUR KITCHEN</span>
            <h1>{pages[page]?.title || "Our Menu"}</h1>
            <span className="table-qr-ornament" aria-hidden="true">✦</span>
          </div>
          <div className="table-qr-category-sections">
            {(pages[page]?.sections || []).map(({ category, items }) => (
              <section className="table-qr-category-section" key={category}>
                <h2>{category}</h2>
                <div className="table-qr-items">
                  {items.map((item) => (
                    <MenuBookDishCard item={item} priceFor={priceFor} showMenuImages={liveShowMenuImages} key={item.id || `${item.name}-${item.category}`} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </article>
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
            {pages.map(({ title }, index) => (
              <button type="button" className="table-qr-content-link" key={title} onClick={() => { goToPage(index); setContentsOpen(false); }}>
                {title}<span>Page {index + 1}</span>
              </button>
            ))}
          </section>
        </div>
      )}
    </main>
  );
}
