import { useEffect, useMemo, useRef, useState } from "react";
import { doc, getDoc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "./firebase";

const CATEGORY_FLOW = [
  /chef|bestseller|best seller|combo/,
  /soup/,
  /starter|snack|appetizer|appetiser/,
  /tandoor|kebab/,
  /chinese|noodle|chowmein|fried rice/,
  /veg|paneer/,
  /non[\s-]?veg|chicken|mutton|egg|fish|meat/,
  /dal|curry|curries/,
  /biryani|rice|pulao/,
  /bread|roti|naan|paratha/,
  /raita|salad|side/,
  /beverage|drink|shake|mocktail|lassi|tea|coffee|juice/,
  /dessert|sweet|ice.?cream/,
];

const PORTION_OPTIONS = ["None", "1 Plate", "Half / Full", "1 Bowl", "4 Pcs", "6 Pcs", "8 Pcs", "250 ml", "Custom"];
const PIECE_COUNT = /\b\d+\s*(?:pc|pcs|piece|pieces)\b/i;
const COUNTABLE_DISH = /\b(momos?|tikka|kebabs?|lollipop|wings?|spring[\s-]?rolls?|rolls?|samosas?|cutlets?|rotis?|naans?)\b/i;
const PIECE_COUNT_DISH = /\b(baby[\s-]?corn|chilli[\s-]?paneer|manchurian|noodles?|chowmein|fried[\s-]?rice|biryani|curry|masala|kadhai|handi|dal|gravy|soup)\b/i;

const PHOTO_ID_BY_KEYWORD = {
  "baby corn": "photo-1512621776951-a57141f2eefd",
  paneer: "photo-1603894584373-5ac82b2ae398",
  "butter masala": "photo-1565557623262-b51c2513a641",
  chilli: "photo-1601050690597-df0568f70950",
  manchurian: "photo-1512058564366-18510be2db19",
  noodles: "photo-1569718212165-3a8278d5f624",
  chowmein: "photo-1569718212165-3a8278d5f624",
  "fried rice": "photo-1512058564366-18510be2db19",
  biryani: "photo-1589302168068-964664d93dc0",
  chicken: "photo-1603894584373-5ac82b2ae398",
  tandoori: "photo-1599487488170-d11ec9c172f0",
  tikka: "photo-1599487488170-d11ec9c172f0",
  kebab: "photo-1544025162-d76694265947",
  momos: "photo-1563245372-f21724e3856d",
  dal: "photo-1547592180-85f173990554",
  naan: "photo-1567188040759-fb8a883dc6d8",
  roti: "photo-1567188040759-fb8a883dc6d8",
  paratha: "photo-1601050690597-df0568f70950",
  soup: "photo-1547592180-85f173990554",
  roll: "photo-1626700051175-6818013e1d4f",
  shake: "photo-1572490122747-3968b75cc699",
  mocktail: "photo-1513558161293-cdaf765edfd7",
  lassi: "photo-1551024709-8f23befc6f87",
  tea: "photo-1544787219-7f47ccb76574",
  coffee: "photo-1495474472287-4d71bcdd2085",
  "gulab jamun": "photo-1666190092159-3a5bbebd674d",
  "ice cream": "photo-1563805042-7684c019e1cb",
  salad: "photo-1546069901-ba9599a7e63c",
  raita: "photo-1547592180-85f173990554",
};

const CATEGORY_PHOTOS = [
  [/soup/, "photo-1547592180-85f173990554"],
  [/starter|snack|appetizer/, "photo-1601050690597-df0568f70950"],
  [/tandoor|kebab/, "photo-1599487488170-d11ec9c172f0"],
  [/chinese|noodle|rice/, "photo-1512058564366-18510be2db19"],
  [/paneer|veg|curry|dal/, "photo-1603894584373-5ac82b2ae398"],
  [/chicken|mutton|non[\s-]?veg/, "photo-1565557623262-b51c2513a641"],
  [/biryani/, "photo-1589302168068-964664d93dc0"],
  [/bread|roti|naan|paratha/, "photo-1567188040759-fb8a883dc6d8"],
  [/drink|beverage|shake|tea|coffee|lassi/, "photo-1551024709-8f23befc6f87"],
  [/dessert|sweet|ice.?cream/, "photo-1563805042-7684c019e1cb"],
];

function photoUrl(photoId) {
  return `https://images.unsplash.com/${photoId}?auto=format&fit=crop&w=600&q=80`;
}

export function getMenuBookPhoto(item) {
  const search = `${item?.name || ""} ${item?.category || ""}`.toLowerCase();
  for (const [keyword, photoId] of Object.entries(PHOTO_ID_BY_KEYWORD)) {
    if (search.includes(keyword)) return photoUrl(photoId);
  }
  const fallback = CATEGORY_PHOTOS.find(([pattern]) => pattern.test(String(item?.category || "").toLowerCase()));
  return photoUrl(fallback?.[1] || "photo-1596797038530-2c107229654b");
}

function rankCategory(category) {
  const normalized = String(category || "").toLowerCase();
  const index = CATEGORY_FLOW.findIndex((pattern, patternIndex) => {
    const categoryForMatch = patternIndex === 5 ? normalized.replace(/non[\s-]?veg/g, "") : normalized;
    return pattern.test(categoryForMatch);
  });
  return index < 0 ? CATEGORY_FLOW.length : index;
}

export function sortMenuBookCategories(categories) {
  return [...categories].sort((a, b) => rankCategory(a) - rankCategory(b) || a.localeCompare(b));
}

function hasPieceCount(value) {
  return PIECE_COUNT.test(String(value || ""));
}

function stripPieceCount(value) {
  return String(value || "").replace(/\b\d+\s*(?:pc|pcs|piece|pieces)\b/gi, "").replace(/\s{2,}/g, " ").replace(/\s+([,–-])/g, "$1").replace(/^[\s,–-]+|[\s,–-]+$/g, "").trim();
}

function hasHalfFullPricing(item) {
  const fields = [
    ["halfPrice", "fullPrice"],
    ["priceHalf", "priceFull"],
    ["halfRate", "fullRate"],
    ["halfPortionPrice", "fullPortionPrice"],
  ];
  return fields.some(([half, full]) => item?.[half] != null && item?.[half] !== ""
    && Number.isFinite(Number(item[half]))
    && item?.[full] != null && item?.[full] !== ""
    && Number.isFinite(Number(item[full])));
}

function defaultPortion(item) {
  const label = String(item?.portionLabel || "").trim();
  if (label) return PORTION_OPTIONS.includes(label) ? label : "Custom";
  const source = String(item?.portion || "").toLowerCase();
  if (/half.*full|full.*half/.test(source)) return "Half / Full";
  if (/\b250\s*ml\b/.test(source)) return "250 ml";
  if (/\b8\s*(?:pc|pcs|piece|pieces)\b/.test(source)) return "8 Pcs";
  if (/\b6\s*(?:pc|pcs|piece|pieces)\b/.test(source)) return "6 Pcs";
  if (/\b4\s*(?:pc|pcs|piece|pieces)\b/.test(source)) return "4 Pcs";
  if (/\b1\s*(?:plate|platter)\b/.test(source)) return "1 Plate";
  if (/\b1\s*bowl\b/.test(source)) return "1 Bowl";
  return item?.portion ? "Custom" : "None";
}

function itemKey(item, index) {
  return item?.id != null ? String(item.id) : `${item?.category || ""}|${item?.name || ""}|${index}`;
}

function move(list, index, direction) {
  const target = index + direction;
  if (target < 0 || target >= list.length) return list;
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

const fieldStyle = {
  width: "100%",
  minWidth: 0,
  minHeight: 40,
  padding: "8px 10px",
  border: "1px solid rgba(245,158,11,.3)",
  borderRadius: 9,
  outline: "none",
  background: "#110C09",
  color: "#F5EBDD",
  font: "inherit",
  fontSize: 12,
  boxSizing: "border-box",
};

const buttonStyle = {
  minHeight: 40,
  padding: "8px 11px",
  border: "1px solid rgba(249,115,22,.55)",
  borderRadius: 9,
  background: "#1C1613",
  color: "#F6C96B",
  font: "inherit",
  fontSize: 11,
  fontWeight: 800,
  cursor: "pointer",
};

function PhotoPreview({ src }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return src && !failed
    ? <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
    : <span style={{ display: "grid", placeItems: "center" }} aria-hidden="true">🍽️</span>;
}

export default function MenuBookManager({ onClose }) {
  const [items, setItems] = useState([]);
  const [categoryOrder, setCategoryOrder] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const dirtyRef = useRef(false);
  const menuRef = useMemo(() => doc(db, "settings", "menu"), []);

  useEffect(() => onSnapshot(menuRef, (snapshot) => {
    if (dirtyRef.current) return;
    const data = snapshot.exists() ? snapshot.data() : {};
    const nextItems = Array.isArray(data.items) ? data.items : [];
    const categories = [...new Set(nextItems.map((item) => item.category).filter(Boolean))];
    const savedOrder = Array.isArray(data.menuBookCategoryOrder) ? data.menuBookCategoryOrder : [];
    const ordered = savedOrder.length
      ? [...savedOrder.filter((category) => categories.includes(category)), ...sortMenuBookCategories(categories.filter((category) => !savedOrder.includes(category)))]
      : sortMenuBookCategories(categories);
    setItems(nextItems);
    setCategoryOrder(ordered);
    setLoading(false);
    setError("");
  }, (cause) => {
    setLoading(false);
    setError(`Menu settings could not be loaded: ${cause.message || "Unknown error"}`);
  }), [menuRef]);

  const categories = useMemo(() => {
    const actual = [...new Set(items.map((item) => item.category).filter(Boolean))];
    return [...categoryOrder.filter((category) => actual.includes(category)), ...sortMenuBookCategories(actual.filter((category) => !categoryOrder.includes(category)))];
  }, [items, categoryOrder]);
  const sortedItemsByCategory = useMemo(() => {
    const result = new Map();
    categories.forEach((category) => {
      const selected = items.map((item, index) => ({ item, index }))
        .filter(({ item }) => item.category === category)
        .sort((a, b) => {
          const aOrder = Number(a.item.menuBookOrder);
          const bOrder = Number(b.item.menuBookOrder);
          const aHasOrder = Number.isFinite(aOrder) && a.item.menuBookOrder !== "" && a.item.menuBookOrder != null;
          const bHasOrder = Number.isFinite(bOrder) && b.item.menuBookOrder !== "" && b.item.menuBookOrder != null;
          if (aHasOrder && bHasOrder && aOrder !== bOrder) return aOrder - bOrder;
          if (aHasOrder !== bHasOrder) return aHasOrder ? -1 : 1;
          return a.index - b.index;
        })
        .map(({ item }) => item);
      result.set(category, selected);
    });
    return result;
  }, [items, categories]);

  const updateItems = (updater) => {
    dirtyRef.current = true;
    setMessage("");
    setItems((current) => typeof updater === "function" ? updater(current) : updater);
  };
  const updateItem = (key, patch) => updateItems((current) => current.map((item, index) => itemKey(item, index) === key ? { ...item, ...patch } : item));

  const arrangeCategories = () => {
    setCategoryOrder(sortMenuBookCategories(categories));
    dirtyRef.current = true;
    setMessage("");
  };

  const moveCategory = (index, direction) => {
    setCategoryOrder((current) => move(current, index, direction));
    dirtyRef.current = true;
    setMessage("");
  };

  const moveItem = (category, index, direction) => {
    const group = sortedItemsByCategory.get(category) || [];
    const moved = move(group, index, direction);
    if (moved === group) return;
    const orderByItem = new Map(moved.map((item, itemIndex) => [item, itemIndex]));
    updateItems((current) => current.map((item) => {
      if (item.category !== category) return item;
      const order = orderByItem.get(item);
      return order == null ? item : { ...item, menuBookOrder: order };
    }));
  };

  const autoFixPortions = () => {
    let updatedCount = 0;
    updateItems((current) => current.map((item) => {
      const source = `${item.name || ""} ${item.portion || ""} ${item.portionLabel || ""}`;
      if (COUNTABLE_DISH.test(source) || !PIECE_COUNT_DISH.test(source) || !hasPieceCount(source)) return item;
      updatedCount += 1;
      return {
        ...item,
        menuBookDisplayName: stripPieceCount(item.name),
        portionLabel: hasHalfFullPricing(item) ? "Half / Full" : "1 Plate",
        portionLabelCustom: "",
      };
    }));
    setMessage(`Auto-fixed portions for ${updatedCount} item${updatedCount === 1 ? "" : "s"}. Save to apply.`);
  };

  const autoFillPhotos = () => {
    let filled = 0;
    updateItems((current) => current.map((item) => {
      if (String(item.imageUrl || "").trim() || String(item.image || "").trim()) return item;
      const imageUrl = getMenuBookPhoto(item);
      if (!imageUrl) return item;
      filled += 1;
      return { ...item, imageUrl };
    }));
    setMessage(`Added suggested photos to ${filled} item${filled === 1 ? "" : "s"}. Save to apply.`);
  };

  const updatePortion = (item, index, value) => updateItem(itemKey(item, index), {
    portionLabel: value === "None" ? "" : value,
    portionLabelCustom: value === "Custom" ? item.portionLabelCustom || item.portion || "" : "",
  });

  const saveSettings = async () => {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const latestSnapshot = await getDoc(menuRef);
      const latestData = latestSnapshot.exists() ? latestSnapshot.data() : {};
      const latestItems = Array.isArray(latestData.items) ? latestData.items : [];
      const edits = new Map(items.map((item, index) => [itemKey(item, index), item]));
      const latestById = new Map(items.filter((item) => item.id != null).map((item) => [String(item.id), item]));
      const editableFields = ["menuBookOrder", "portionLabel", "portionLabelCustom", "menuBookDisplayName", "isBestseller", "hideInMenuBook", "imageUrl"];
      const mergedItems = latestItems.map((latestItem, index) => {
        const edited = latestItem.id != null
          ? latestById.get(String(latestItem.id))
          : edits.get(itemKey(latestItem, index));
        if (!edited) return latestItem;
        const merged = { ...latestItem };
        editableFields.forEach((field) => {
          if (Object.prototype.hasOwnProperty.call(edited, field)) merged[field] = edited[field];
        });
        return merged;
      });
      await setDoc(menuRef, {
        menuBookCategoryOrder: categories,
        items: mergedItems,
      }, { merge: true });
      dirtyRef.current = false;
      setItems(mergedItems);
      setCategoryOrder(categories);
      setMessage("Menu Book settings saved.");
    } catch (cause) {
      setError(`Menu Book settings could not be saved: ${cause.message || "Unknown error"}`);
    } finally {
      setSaving(false);
    }
  };

  const renderItem = (item) => {
    const index = items.indexOf(item);
    const key = itemKey(item, index);
    const portion = defaultPortion(item);
    const suggestedPhoto = getMenuBookPhoto(item);
    const hasPhoto = String(item.imageUrl || item.image || "").trim();
    const preview = item.imageUrl || item.image || suggestedPhoto;
    return (
      <article key={key} style={{ display: "grid", gridTemplateColumns: "58px minmax(0, 1fr)", gap: 10, padding: 11, border: "1px solid rgba(212,175,55,.15)", borderRadius: 12, background: "#17110F" }}>
        <div style={{ width: 58, height: 58, overflow: "hidden", borderRadius: 10, border: "1px solid rgba(212,175,55,.25)", background: "#241A14", display: "grid", placeItems: "center", color: "#D4AF37", fontSize: 24 }}>
          <PhotoPreview src={preview} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <strong style={{ minWidth: 0, color: "#F5EBDD", fontSize: 13, overflowWrap: "anywhere" }}>{item.name || "Unnamed item"}</strong>
            <div style={{ display: "flex", gap: 4 }}>
              <button type="button" onClick={() => moveItem(item.category, (sortedItemsByCategory.get(item.category) || []).indexOf(item), -1)} aria-label={`Move ${item.name} up`} style={buttonStyle}>↑</button>
              <button type="button" onClick={() => moveItem(item.category, (sortedItemsByCategory.get(item.category) || []).indexOf(item), 1)} aria-label={`Move ${item.name} down`} style={buttonStyle}>↓</button>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 138px), 1fr))", gap: 8, marginTop: 9 }}>
            <label style={{ display: "grid", gap: 4, color: "#C9B89B", fontSize: 9, fontWeight: 700 }}>
              PORTION
              <select value={portion} onChange={(event) => updatePortion(item, index, event.target.value)} style={fieldStyle}>
                {PORTION_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            </label>
            {portion === "Custom" && (
              <label style={{ display: "grid", gap: 4, color: "#C9B89B", fontSize: 9, fontWeight: 700 }}>
                CUSTOM LABEL
                <input value={item.portionLabelCustom || item.portion || ""} onChange={(event) => updateItem(key, { portionLabelCustom: event.target.value, portionLabel: "Custom" })} placeholder="e.g. 2 pieces" style={fieldStyle} />
              </label>
            )}
            <label style={{ display: "grid", gap: 4, color: "#C9B89B", fontSize: 9, fontWeight: 700 }}>
              MENU DISPLAY NAME
              <input value={item.menuBookDisplayName ?? ""} onChange={(event) => updateItem(key, { menuBookDisplayName: event.target.value })} placeholder={item.name} style={fieldStyle} />
            </label>
          </div>
          <label style={{ display: "grid", gap: 4, marginTop: 8, color: "#C9B89B", fontSize: 9, fontWeight: 700 }}>
            PHOTO URL
            <input value={item.imageUrl ?? ""} onChange={(event) => updateItem(key, { imageUrl: event.target.value })} placeholder={suggestedPhoto} style={fieldStyle} />
          </label>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              <button type="button" onClick={() => updateItem(key, { isBestseller: !item.isBestseller })} aria-pressed={item.isBestseller === true} style={{ ...buttonStyle, background: item.isBestseller ? "#5A4215" : buttonStyle.background, borderColor: item.isBestseller ? "#D4AF37" : buttonStyle.border }}>★ Bestseller</button>
              <button type="button" onClick={() => updateItem(key, { hideInMenuBook: !item.hideInMenuBook })} aria-pressed={item.hideInMenuBook === true} style={{ ...buttonStyle, color: item.hideInMenuBook ? "#FCA5A5" : buttonStyle.color, borderColor: item.hideInMenuBook ? "#7F1D1D" : buttonStyle.border }}>{item.hideInMenuBook ? "Hidden" : "Visible"} in Book</button>
            </div>
            <button type="button" onClick={() => updateItem(key, { imageUrl: suggestedPhoto })} style={buttonStyle} title={hasPhoto ? "Replace this item's current photo" : "Use the suggested photo"}>↻ Suggested photo</button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }} style={{ position: "fixed", zIndex: 3000, inset: 0, display: "grid", placeItems: "center", padding: 10, background: "rgba(0,0,0,.78)", colorScheme: "dark" }}>
      <section role="dialog" aria-modal="true" aria-labelledby="menu-book-manager-title" style={{ display: "flex", flexDirection: "column", width: "min(1100px, 100%)", maxHeight: "calc(100dvh - 20px)", overflow: "hidden", border: "1px solid rgba(212,175,55,.35)", borderRadius: 18, background: "#110C09", color: "#F5EBDD", boxShadow: "0 24px 80px rgba(0,0,0,.65)" }}>
        <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "16px clamp(14px, 4vw, 24px)", borderBottom: "1px solid rgba(212,175,55,.2)", background: "#1C1613" }}>
          <div style={{ minWidth: 0 }}>
            <h2 id="menu-book-manager-title" style={{ margin: 0, color: "#F6C96B", fontSize: 19, fontWeight: 800 }}>📖 Menu Book Manager</h2>
            <div style={{ marginTop: 4, color: "#B7A58A", fontSize: 11 }}>Arrange categories, portions and customer-facing photos.</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close Menu Book Manager" style={{ ...buttonStyle, width: 42, flex: "0 0 42px", fontSize: 18 }}>×</button>
        </header>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, padding: "12px clamp(14px, 4vw, 24px)", borderBottom: "1px solid rgba(212,175,55,.16)" }}>
          <button type="button" onClick={arrangeCategories} style={buttonStyle}>✨ Smart Arrange Categories</button>
          <button type="button" onClick={autoFixPortions} style={buttonStyle}>✨ Auto-Fix Portions</button>
          <button type="button" onClick={autoFillPhotos} style={buttonStyle}>✨ Auto-Fill Missing Photos</button>
        </div>

        {(error || message) && <div role={error ? "alert" : "status"} style={{ margin: "10px clamp(14px, 4vw, 24px) 0", color: error ? "#FCA5A5" : "#F6C96B", fontSize: 12 }}>{error || message}</div>}
        {loading ? (
          <div role="status" style={{ padding: 30, color: "#B7A58A" }}>Loading menu settings…</div>
        ) : (
          <div style={{ minHeight: 0, overflowY: "auto", overflowX: "hidden", padding: "12px clamp(14px, 4vw, 24px)" }}>
            {categories.length === 0 && <div style={{ padding: 20, color: "#B7A58A", textAlign: "center" }}>No menu categories found.</div>}
            {categories.map((category, categoryIndex) => {
              const categoryItems = sortedItemsByCategory.get(category) || [];
              return (
                <section key={category} style={{ marginBottom: 14, border: "1px solid rgba(212,175,55,.22)", borderRadius: 13, background: "#15100D", overflow: "hidden" }}>
                  <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "10px 12px", background: "#1C1613" }}>
                    <strong style={{ color: "#F5D17A", fontSize: 14, overflowWrap: "anywhere" }}>{category} <span style={{ color: "#9B8972", fontSize: 10 }}>({categoryItems.length})</span></strong>
                    <div style={{ display: "flex", gap: 4, flex: "0 0 auto" }}>
                      <button type="button" onClick={() => moveCategory(categoryIndex, -1)} disabled={categoryIndex === 0} aria-label={`Move ${category} up`} style={{ ...buttonStyle, opacity: categoryIndex === 0 ? .4 : 1 }}>↑</button>
                      <button type="button" onClick={() => moveCategory(categoryIndex, 1)} disabled={categoryIndex === categories.length - 1} aria-label={`Move ${category} down`} style={{ ...buttonStyle, opacity: categoryIndex === categories.length - 1 ? .4 : 1 }}>↓</button>
                    </div>
                  </header>
                  <div style={{ display: "grid", gap: 8, padding: 9 }}>
                    {categoryItems.map(renderItem)}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        <footer style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "12px clamp(14px, 4vw, 24px)", borderTop: "1px solid rgba(212,175,55,.2)", background: "#1C1613" }}>
          <button type="button" onClick={onClose} style={{ ...buttonStyle, borderColor: "rgba(255,255,255,.2)", color: "#C9B89B" }}>Close</button>
          <button type="button" onClick={saveSettings} disabled={loading || saving} style={{ ...buttonStyle, minHeight: 46, padding: "10px 16px", borderColor: "#D97706", background: "#F97316", color: "#1C1613", fontSize: 12, opacity: loading || saving ? .65 : 1 }}>
            {saving ? "Saving…" : "Save Menu Book Settings"}
          </button>
        </footer>
      </section>
    </div>
  );
}
