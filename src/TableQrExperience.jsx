import { useEffect, useMemo, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "./firebase";
import {
  buildMenuBookSections,
  filterMenuBookItems,
  getMenuBookDietTag,
  MENU_BOOK_SECTION_NAMES,
} from "./lib/menuBookHelpers";
import "./TableQrExperience.css";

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
  const veg = getMenuBookDietTag(item) === "veg";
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
  const [activeCategory, setActiveCategory] = useState("All");
  const [dietFilter, setDietFilter] = useState("all");
  const [liveShowMenuImages, setLiveShowMenuImages] = useState(showMenuImages !== false);
  useEffect(() => {
    setLiveShowMenuImages(showMenuImages !== false);
  }, [showMenuImages]);
  useEffect(() => {
    if (screen !== "menu") return undefined;
    return onSnapshot(
      doc(db, "settings", "menu"),
      (snapshot) => {
        const data = snapshot.data() || {};
        if (typeof data.showMenuImages === "boolean") {
          setLiveShowMenuImages(data.showMenuImages);
        }
      },
      (error) => console.error("Unable to load Menu Book settings:", error),
    );
  }, [screen]);
  const sections = useMemo(() => buildMenuBookSections(menu || []), [menu]);
  const visibleSections = sections
    .filter((section) => activeCategory === "All" || section.title === activeCategory)
    .map((section) => ({
      ...section,
      items: filterMenuBookItems(section.items, dietFilter),
    }))
    .filter((section) => section.items.length > 0);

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

      <div className="table-qr-diet-filters" role="group" aria-label="Filter by dietary preference">
        {[
          { value: "all", label: "All" },
          { value: "veg", label: "Veg" },
          { value: "non-veg", label: "Non-Veg" },
        ].map(({ value, label }) => (
          <button
            type="button"
            className={`table-qr-filter-pill${dietFilter === value ? " is-active" : ""}`}
            aria-pressed={dietFilter === value}
            key={value}
            onClick={() => setDietFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>

      <nav className="table-qr-category-tabs" aria-label="Menu categories">
        {["All", ...MENU_BOOK_SECTION_NAMES].map((category) => (
          <button
            type="button"
            className={`table-qr-category-tab${activeCategory === category ? " is-active" : ""}`}
            aria-pressed={activeCategory === category}
            key={category}
            onClick={() => setActiveCategory(category)}
          >
            {category}
          </button>
        ))}
      </nav>

      <section className="table-qr-page-stage" aria-live="polite">
        <article className="table-qr-page table-qr-category-page">
          <div className="table-qr-category-heading">
            <span className="table-qr-eyebrow">FROM OUR KITCHEN</span>
            <h1>{activeCategory === "All" ? "Our Menu" : activeCategory}</h1>
            <span className="table-qr-section-indicator">
              {activeCategory === "All"
                ? `All ${MENU_BOOK_SECTION_NAMES.length} sections`
                : `Section ${MENU_BOOK_SECTION_NAMES.indexOf(activeCategory) + 1} of ${MENU_BOOK_SECTION_NAMES.length}`}
            </span>
          </div>
          <div className="table-qr-category-sections">
            {visibleSections.length === 0 ? (
              <p className="table-qr-empty-state">No items available for this filter.</p>
            ) : visibleSections.map(({ title, items }) => (
              <section className="table-qr-category-section" key={title}>
                {activeCategory === "All" && <h2>{title}</h2>}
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
        <button type="button" className="table-qr-order-switch" title="Switch to Order App" onClick={() => onScreenChange("order")}>🛒 <span>Order Now</span></button>
      </footer>
    </main>
  );
}
