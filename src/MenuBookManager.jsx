import { useEffect, useMemo, useRef, useState } from "react";
import { doc, getDoc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "./firebase";
import {
  MENU_BOOK_PORTION_OPTIONS,
  getMenuBookPhotoStatus,
  matchesMenuBookFilter,
  smartArrangeMenuBookCategories,
  standardizePortionLabel,
} from "./lib/menuBookHelpers";
import { getItemDietTag } from "./lib/menuCategories";

const PHOTO_ID_BY_KEYWORD = {
  "champaran handi chicken": "photo-1565557623262-b51c2513a641",
  "chicken handi": "photo-1565557623262-b51c2513a641",
  "handi chicken": "photo-1565557623262-b51c2513a641",
  "chicken afghani": "photo-1574484284002-952d92456975",
  "afghani chicken": "photo-1574484284002-952d92456975",
  "afghani gravy": "photo-1574484284002-952d92456975",
  "crispy corn": "photo-1551754655-cd27e38d2076",
  sizzler: "photo-1555939594-58d7cb561ad1",
  "chicken manchurian": "photo-1512058564366-18510be2db19",
  "veg manchurian": "photo-1601050690597-df0568f70950",
  "gobi manchurian": "photo-1563245372-f21724e3856d",
  "chilli paneer": "photo-1603894584373-5ac82b2ae398",
  "chilli potato": "photo-1601050690597-df0568f70950",
  "dragon chicken": "photo-1599487488170-d11ec9c172f0",
  "spring roll": "photo-1563245372-f21724e3856d",
  "chilli chicken": "photo-1601050690597-df0568f70950",
  "paneer tikka": "photo-1603894584373-5ac82b2ae398",
  "paneer 65": "photo-1601050690597-df0568f70950",
  paneer: "photo-1603894584373-5ac82b2ae398",
  "baby corn": "photo-1512621776951-a57141f2eefd",
  "butter masala": "photo-1565557623262-b51c2513a641",
  chilli: "photo-1601050690597-df0568f70950",
  manchurian: "photo-1512058564366-18510be2db19",
  noodles: "photo-1569718212165-3a8278d5f624",
  chowmein: "photo-1569718212165-3a8278d5f624",
  "fried rice": "photo-1512058564366-18510be2db19",
  biryani: "photo-1589302168068-964664d93dc0",
  chicken: "photo-1544025162-d76694265947",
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
  pizza: "photo-1513104890138-7c749659a591",
  burger: "photo-1568901346375-23c9450c58cd",
  pasta: "photo-1551183053-bf91a1d81141",
};

const CATEGORY_PHOTOS = [
  [/soup/, "photo-1547592180-85f173990554"],
  [/starter|snack|appetizer|momo|roll/, "photo-1601050690597-df0568f70950"],
  [/tandoor|kebab/, "photo-1599487488170-d11ec9c172f0"],
  [/chinese|noodle|rice|pasta/, "photo-1512058564366-18510be2db19"],
  [/pizza/, "photo-1513104890138-7c749659a591"],
  [/burger|sandwich/, "photo-1568901346375-23c9450c58cd"],
  [/paneer|veg|curry|dal/, "photo-1603894584373-5ac82b2ae398"],
  [/chicken|mutton|non[\s-]?veg/, "photo-1565557623262-b51c2513a641"],
  [/biryani/, "photo-1589302168068-964664d93dc0"],
  [/bread|roti|naan|paratha/, "photo-1567188040759-fb8a883dc6d8"],
  [/drink|beverage|shake|tea|coffee|lassi/, "photo-1551024709-8f23befc6f87"],
  [/dessert|sweet|ice.?cream/, "photo-1563805042-7684c019e1cb"],
];

const AUTO_PHOTO_IDS = new Set([
  ...Object.values(PHOTO_ID_BY_KEYWORD),
  ...CATEGORY_PHOTOS.map(([, photoId]) => photoId),
  "photo-1596797038530-2c107229654b",
]);

function photoUrl(photoId) {
  return `https://images.unsplash.com/${photoId}?auto=format&fit=crop&w=600&q=80`;
}

function photoIdFromUrl(url) {
  return String(url || "").match(/images\.unsplash\.com\/(photo-[^/?]+)/i)?.[1] || "";
}

function isAutoPhotoUrl(url) {
  return AUTO_PHOTO_IDS.has(photoIdFromUrl(url));
}

function getMenuBookPhotoCandidates(item) {
  const search = `${item?.name || ""} ${item?.menuBookDisplayName || ""} ${item?.category || ""}`.toLowerCase();
  const matched = Object.entries(PHOTO_ID_BY_KEYWORD).find(([keyword]) => search.includes(keyword))?.[1];
  const categoryFallback = CATEGORY_PHOTOS.find(([pattern]) => pattern.test(String(item?.category || "").toLowerCase()))?.[1];
  const photoIds = [...new Set([matched, categoryFallback, ...AUTO_PHOTO_IDS].filter(Boolean))];
  return photoIds.map(photoUrl);
}

export function getMenuBookPhoto(item) {
  return getMenuBookPhotoCandidates(item)[0] || photoUrl("photo-1596797038530-2c107229654b");
}

export function sortMenuBookCategories(categories) {
  return smartArrangeMenuBookCategories(categories);
}

function stripPieceCount(value) {
  return String(value || "")
    .replace(/\(?\s*\d+\s*(?:pc|pcs|piece|pieces)\s*\)?/gi, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,–-])/g, "$1")
    .replace(/^[\s,–-]+|[\s,–-]+$/g, "")
    .trim();
}

function defaultPortion(item) {
  const label = String(item?.portionLabel || "").trim();
  if (MENU_BOOK_PORTION_OPTIONS.includes(label)) return label;
  const extracted = standardizePortionLabel(item?.name, item?.menuBookDisplayName, item?.displayName, item?.portion, item?.portionLabel);
  if (extracted) return extracted;
  if (label) return "Custom";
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

async function compressPickedImage(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read selected image."));
    reader.readAsDataURL(file);
  });

  if (typeof Image === "undefined" || typeof document === "undefined") {
    return dataUrl;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 640;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round((img.width || 1) * scale));
        canvas.height = Math.max(1, Math.round((img.height || 1) * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

const fieldStyle = {
  width: "100%",
  minWidth: 0,
  minHeight: 38,
  padding: "7px 10px",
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
  minHeight: 36,
  padding: "7px 11px",
  border: "1px solid rgba(249,115,22,.55)",
  borderRadius: 9,
  background: "#1C1613",
  color: "#F6C96B",
  font: "inherit",
  fontSize: 11,
  fontWeight: 800,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const PHOTO_BADGE_STYLES = {
  Missing: { background: "rgba(245,158,11,0.16)", border: "1px solid rgba(245,158,11,0.45)", color: "#FCD34D" },
  Broken: { background: "rgba(239,68,68,0.18)", border: "1px solid rgba(239,68,68,0.5)", color: "#FCA5A5" },
  "Auto-filled": { background: "rgba(59,130,246,0.18)", border: "1px solid rgba(59,130,246,0.5)", color: "#93C5FD" },
};

function PhotoPreview({ src, itemKeyValue, onStatusChange }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (itemKeyValue && onStatusChange) onStatusChange(itemKeyValue, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        onError={() => {
          setFailed(true);
          if (itemKeyValue && onStatusChange) onStatusChange(itemKeyValue, true);
        }}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
    );
  }
  return <span style={{ display: "grid", placeItems: "center" }} aria-hidden="true">🍽️</span>;
}

export default function MenuBookManager({ onClose }) {
  const [items, setItems] = useState([]);
  const [categoryOrder, setCategoryOrder] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toolBusy, setToolBusy] = useState("");
  const [photoProgress, setPhotoProgress] = useState(null);
  const [pendingPhotoProposals, setPendingPhotoProposals] = useState([]);
  const [brokenPhotos, setBrokenPhotos] = useState(() => new Set());
  const [quickFilter, setQuickFilter] = useState("all");
  const [selectMode, setSelectMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState(() => new Set());
  const [bulkPortion, setBulkPortion] = useState("Full");
  const [undoSnapshot, setUndoSnapshot] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [uploadTargetKey, setUploadTargetKey] = useState("");
  const dirtyRef = useRef(false);
  const fileInputRef = useRef(null);
  const undoTimerRef = useRef(null);
  const menuRef = useMemo(() => doc(db, "settings", "menu"), []);

  useEffect(() => () => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
  }, []);

  useEffect(() => onSnapshot(menuRef, (snapshot) => {
    if (dirtyRef.current) return;
    const data = snapshot.exists() ? snapshot.data() : {};
    const nextItems = Array.isArray(data.items) ? data.items : [];
    const categories = [...new Set(nextItems.map((item) => item.category).filter(Boolean))];
    const savedOrder = Array.isArray(data.menuBookCategoryOrder) ? data.menuBookCategoryOrder : [];
    const ordered = savedOrder.length
      ? [...savedOrder.filter((category) => categories.includes(category)), ...smartArrangeMenuBookCategories(categories.filter((category) => !savedOrder.includes(category)))]
      : smartArrangeMenuBookCategories(categories);
    setItems(nextItems);
    setCategoryOrder(ordered);
    setLoading(false);
    setError("");
  }, (cause) => {
    setLoading(false);
    setError(`Menu settings could not be loaded: ${cause.message || "Unknown error"}`);
  }), [menuRef]);

  const registerUndo = (label, prevItems, prevOrder) => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoSnapshot({ label, items: prevItems, categoryOrder: prevOrder });
    undoTimerRef.current = setTimeout(() => setUndoSnapshot(null), 15000);
  };

  const applyUndo = () => {
    if (!undoSnapshot) return;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setItems(undoSnapshot.items);
    setCategoryOrder(undoSnapshot.categoryOrder);
    dirtyRef.current = true;
    setError("");
    setMessage(`Undid "${undoSnapshot.label}".`);
    setUndoSnapshot(null);
  };

  const handlePhotoStatusChange = (key, isBroken) => {
    setBrokenPhotos((prev) => {
      const has = prev.has(key);
      if (isBroken === has) return prev;
      const next = new Set(prev);
      if (isBroken) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const categories = useMemo(() => {
    const actual = [...new Set(items.map((item) => item.category).filter(Boolean))];
    return [
      ...categoryOrder.filter((category) => actual.includes(category)),
      ...smartArrangeMenuBookCategories(actual.filter((category) => !categoryOrder.includes(category))),
    ];
  }, [items, categoryOrder]);

  const filterCounts = useMemo(() => {
    const counts = { all: items.length, missing_photos: 0, no_portion: 0, hidden: 0 };
    items.forEach((item, index) => {
      const key = itemKey(item, index);
      const isBroken = brokenPhotos.has(key);
      const portionLabel = defaultPortion(item);
      if (matchesMenuBookFilter(item, "missing_photos", { isBroken, portionLabel })) counts.missing_photos += 1;
      if (matchesMenuBookFilter(item, "no_portion", { isBroken, portionLabel })) counts.no_portion += 1;
      if (matchesMenuBookFilter(item, "hidden", { isBroken, portionLabel })) counts.hidden += 1;
    });
    return counts;
  }, [items, brokenPhotos]);

  const sortedItemsByCategory = useMemo(() => {
    const result = new Map();
    categories.forEach((category) => {
      const selected = items
        .map((item, index) => ({ item, index, key: itemKey(item, index) }))
        .filter(({ item, key }) => (
          item.category === category
          && matchesMenuBookFilter(item, quickFilter, {
            isBroken: brokenPhotos.has(key),
            portionLabel: defaultPortion(item),
          })
        ))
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
  }, [items, categories, quickFilter, brokenPhotos]);

  const visibleItems = useMemo(
    () => categories.flatMap((category) => sortedItemsByCategory.get(category) || []),
    [categories, sortedItemsByCategory],
  );
  const visibleKeys = useMemo(
    () => visibleItems.map((item) => itemKey(item, items.indexOf(item))),
    [visibleItems, items],
  );

  const updateItems = (updater) => {
    dirtyRef.current = true;
    setMessage("");
    setError("");
    setItems((current) => (typeof updater === "function" ? updater(current) : updater));
  };
  const updateItem = (key, patch) => updateItems((current) => current.map((item, index) => (itemKey(item, index) === key ? { ...item, ...patch } : item)));

  const arrangeCategories = async () => {
    if (toolBusy || saving || loading) return;
    setToolBusy("arrange");
    setError("");
    setMessage("");
    try {
      const nextOrder = smartArrangeMenuBookCategories(categories);
      const changed = nextOrder.some((cat, idx) => cat !== categories[idx]);
      if (!changed) {
        setMessage("Categories are already in logical order.");
        return;
      }
      registerUndo("Smart Arrange Categories", items, categories);
      setCategoryOrder(nextOrder);
      dirtyRef.current = true;
      setMessage(`Arranged ${nextOrder.length} categories (Chef's Special → Beverages). Save to apply.`);
    } finally {
      setToolBusy("");
    }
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
    if (toolBusy || saving || loading) return;
    setToolBusy("portions");
    setError("");
    setMessage("");
    try {
      let updatedCount = 0;
      const nextItems = items.map((item) => {
        const portionLabel = standardizePortionLabel(
          item.name,
          item.menuBookDisplayName,
          item.displayName,
          item.portion,
          item.portionLabelCustom,
          item.portionLabel,
        );
        if (!portionLabel) return item;
        const currentDisplayName = String(item.menuBookDisplayName || item.displayName || item.name || "");
        const hasDisplayPieceCount = /\b\d+\s*(?:pc|pcs|piece|pieces)\b/i.test(
          `${item.name || ""} ${item.menuBookDisplayName || ""} ${item.displayName || ""}`,
        );
        const menuBookDisplayName = hasDisplayPieceCount ? stripPieceCount(currentDisplayName) : item.menuBookDisplayName;
        if (
          item.portionLabel === portionLabel
          && (item.portionLabelCustom || "") === ""
          && (menuBookDisplayName == null || item.menuBookDisplayName === menuBookDisplayName)
        ) {
          return item;
        }
        updatedCount += 1;
        return {
          ...item,
          ...(menuBookDisplayName != null ? { menuBookDisplayName } : {}),
          portionLabel,
          portionLabelCustom: "",
        };
      });
      if (updatedCount === 0) {
        setMessage("All detectable portion labels are already standardized.");
        return;
      }
      registerUndo(`Auto-Fix Portions (${updatedCount})`, items, categories);
      updateItems(nextItems);
      setMessage(`Updated ${updatedCount} item${updatedCount === 1 ? "" : "s"}. Save to apply.`);
    } finally {
      setToolBusy("");
    }
  };

  const autoFillPhotos = async () => {
    if (toolBusy || saving || loading) return;
    setToolBusy("photos");
    setError("");
    setMessage("");
    setPendingPhotoProposals([]);
    try {
      const urlCounts = new Map();
      items.forEach((item) => {
        const id = photoIdFromUrl(item.imageUrl || item.image);
        if (id) urlCounts.set(id, (urlCounts.get(id) || 0) + 1);
      });
      const usedPhotoIds = new Set(
        items
          .filter((item) => (
            (item.menuBookImageUrlCustom === true && String(item.imageUrl || "").trim())
            || (String(item.imageUrl || "").trim() && !isAutoPhotoUrl(item.imageUrl))
            || (!String(item.imageUrl || "").trim() && String(item.image || "").trim() && !isAutoPhotoUrl(item.image))
          ))
          .map((item) => photoIdFromUrl(item.imageUrl || item.image))
          .filter(Boolean),
      );

      const candidates = [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        const key = itemKey(item, i);
        const currentUrl = String(item.imageUrl || item.image || "").trim();
        const currentImageUrl = String(item.imageUrl || "").trim();
        const currentLegacyImage = String(item.image || "").trim();
        const isBroken = brokenPhotos.has(key);
        const isManualPhoto = !isBroken && (
          (item.menuBookImageUrlCustom === true && currentImageUrl)
          || (currentImageUrl && !isAutoPhotoUrl(currentImageUrl))
          || (!currentImageUrl && currentLegacyImage && !isAutoPhotoUrl(currentLegacyImage))
        );
        const currentPhotoId = photoIdFromUrl(currentUrl);
        const isRepeatedFallback = currentPhotoId && urlCounts.get(currentPhotoId) > 1 && isAutoPhotoUrl(currentUrl);
        if (isManualPhoto || (currentUrl && !isAutoPhotoUrl(currentUrl) && !isRepeatedFallback && !isBroken)) {
          continue;
        }
        candidates.push({ item, key, currentUrl });
      }

      if (candidates.length === 0) {
        setMessage("No missing or broken photos found — nothing to fill.");
        return;
      }

      const proposals = [];
      for (let i = 0; i < candidates.length; i += 1) {
        const { item, key, currentUrl } = candidates[i];
        setPhotoProgress({ done: i + 1, total: candidates.length });
        const proposedUrl = getMenuBookPhotoCandidates(item).find((candidate) => {
          const candidateId = photoIdFromUrl(candidate);
          return candidateId && !usedPhotoIds.has(candidateId);
        }) || getMenuBookPhoto(item);
        const nextPhotoId = photoIdFromUrl(proposedUrl);
        if (nextPhotoId) usedPhotoIds.add(nextPhotoId);
        if (currentUrl !== proposedUrl || item.menuBookImageUrlCustom === true || brokenPhotos.has(key)) {
          proposals.push({
            key,
            name: item.name || "Unnamed item",
            category: item.category || "",
            imageUrl: proposedUrl,
          });
        }
        // Yield briefly so progress updates render smoothly on large menus.
        if (i % 12 === 11) await new Promise((resolve) => setTimeout(resolve, 0));
      }

      if (proposals.length === 0) {
        setMessage("All matching stock photos are already applied.");
        return;
      }

      setPendingPhotoProposals(proposals);
      setMessage(`Found ${proposals.length} photo match${proposals.length === 1 ? "" : "es"}. Review thumbnails below to approve.`);
    } catch (cause) {
      setError(`Could not match photos: ${cause?.message || "Unexpected error. Please check your connection and try again."}`);
    } finally {
      setPhotoProgress(null);
      setToolBusy("");
    }
  };

  const approvePhotoProposals = (proposalsToApprove) => {
    if (!proposalsToApprove.length) return;
    registerUndo(`Auto-Fill Photos (${proposalsToApprove.length})`, items, categories);
    const byKey = new Map(proposalsToApprove.map((proposal) => [proposal.key, proposal.imageUrl]));
    updateItems((current) => current.map((item, index) => {
      const key = itemKey(item, index);
      if (!byKey.has(key)) return item;
      return { ...item, imageUrl: byKey.get(key), menuBookImageUrlCustom: false };
    }));
    const approvedSet = new Set(byKey.keys());
    setPendingPhotoProposals((current) => current.filter((proposal) => !approvedSet.has(proposal.key)));
    setBrokenPhotos((prev) => {
      const next = new Set(prev);
      approvedSet.forEach((key) => next.delete(key));
      return next;
    });
    setMessage(`Approved photos for ${proposalsToApprove.length} item${proposalsToApprove.length === 1 ? "" : "s"}. Save to apply.`);
  };

  const dismissPhotoProposal = (key) => {
    setPendingPhotoProposals((current) => current.filter((proposal) => proposal.key !== key));
  };

  const handlePickedPhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !uploadTargetKey) return;
    if (!file.type.startsWith("image/")) {
      setError("Please select a valid image file (PNG, JPG, or WebP).");
      return;
    }
    try {
      const dataUrl = await compressPickedImage(file);
      updateItem(uploadTargetKey, { imageUrl: dataUrl, menuBookImageUrlCustom: true });
      handlePhotoStatusChange(uploadTargetKey, false);
      setMessage("Photo loaded. Save Menu Book Settings to persist.");
    } catch (cause) {
      setError(`Could not load photo: ${cause?.message || "Browser error"}`);
    } finally {
      setUploadTargetKey("");
    }
  };

  const updatePortion = (item, index, value) => updateItem(itemKey(item, index), {
    portionLabel: value,
    portionLabelCustom: value === "Custom" ? item.portionLabelCustom || item.portion || "" : "",
  });

  const applyBulkPatch = (patch, label) => {
    if (selectedKeys.size === 0) return;
    registerUndo(`${label} (${selectedKeys.size})`, items, categories);
    updateItems((current) => current.map((item, index) => {
      const key = itemKey(item, index);
      return selectedKeys.has(key) ? { ...item, ...patch } : item;
    }));
    setMessage(`${label} applied to ${selectedKeys.size} item${selectedKeys.size === 1 ? "" : "s"}. Save to apply.`);
  };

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
      const editableFields = ["menuBookOrder", "portionLabel", "portionLabelCustom", "menuBookDisplayName", "isBestseller", "hideInMenuBook", "imageUrl", "menuBookImageUrlCustom"];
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
      setUndoSnapshot(null);
      setMessage("Menu Book settings saved.");
    } catch (cause) {
      setError(`Menu Book settings could not be saved: ${cause.message || "Check internet connection and Firestore permissions."}`);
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
    const isBroken = brokenPhotos.has(key);
    const isAutoFilled = Boolean(String(item.imageUrl || "").trim()) && item.menuBookImageUrlCustom === false;
    const photoStatus = getMenuBookPhotoStatus({
      imageUrl: item.imageUrl,
      legacyImage: item.image,
      isBroken,
      isAutoFilled,
    });
    const preview = item.imageUrl || item.image || suggestedPhoto;
    const portionOptions = MENU_BOOK_PORTION_OPTIONS.includes(portion) ? MENU_BOOK_PORTION_OPTIONS : [portion, ...MENU_BOOK_PORTION_OPTIONS];
    const isSelected = selectedKeys.has(key);

    return (
      <article
        key={key}
        style={{
          display: "grid",
          gridTemplateColumns: selectMode ? "auto 58px minmax(0, 1fr)" : "58px minmax(0, 1fr)",
          gap: 10,
          padding: 11,
          border: `1px solid ${isSelected ? "#F59E0B" : "rgba(212,175,55,.15)"}`,
          borderRadius: 12,
          background: isSelected ? "#211711" : "#17110F",
          alignItems: "start",
        }}
      >
        {selectMode && (
          <input
            type="checkbox"
            aria-label={`Select ${item.name || "item"}`}
            checked={isSelected}
            onChange={(event) => {
              const checked = event.currentTarget.checked;
              setSelectedKeys((previous) => {
                const next = new Set(previous);
                if (checked) next.add(key);
                else next.delete(key);
                return next;
              });
            }}
            style={{ width: 18, height: 18, marginTop: 18, accentColor: "#F97316", cursor: "pointer" }}
          />
        )}
        <div style={{ width: 58, height: 58, overflow: "hidden", borderRadius: 10, border: "1px solid rgba(212,175,55,.25)", background: "#241A14", display: "grid", placeItems: "center", color: "#D4AF37", fontSize: 24 }}>
          <PhotoPreview src={hasPhoto ? preview : ""} itemKeyValue={key} onStatusChange={handlePhotoStatusChange} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 7, minWidth: 0 }}>
              {(() => {
                const isVegItem = getItemDietTag(item) === "veg";
                const color = isVegItem ? "#22C55E" : "#EF4444";
                return (
                  <span role="img" aria-label={isVegItem ? "Veg" : "Non-veg"} title={isVegItem ? "Veg" : "Non-veg"} style={{ width: 13, height: 13, border: `1.5px solid ${color}`, borderRadius: 2, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    <span style={{ width: 6, height: 6, borderRadius: "50%", background: color }} />
                  </span>
                );
              })()}
              <strong style={{ minWidth: 0, color: "#F5EBDD", fontSize: 13, overflowWrap: "anywhere" }}>{item.name || "Unnamed item"}</strong>
            </span>
            <div style={{ display: "flex", gap: 4 }}>
              <button type="button" onClick={() => moveItem(item.category, (sortedItemsByCategory.get(item.category) || []).indexOf(item), -1)} aria-label={`Move ${item.name} up`} style={buttonStyle}>↑</button>
              <button type="button" onClick={() => moveItem(item.category, (sortedItemsByCategory.get(item.category) || []).indexOf(item), 1)} aria-label={`Move ${item.name} down`} style={buttonStyle}>↓</button>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 138px), 1fr))", gap: 8, marginTop: 9 }}>
            <label style={{ display: "grid", gap: 4, color: "#C9B89B", fontSize: 9, fontWeight: 700 }}>
              PORTION
              <select value={portion} onChange={(event) => updatePortion(item, index, event.target.value)} style={fieldStyle}>
                {portionOptions.map((option) => <option key={option} value={option}>{option}</option>)}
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
          <div style={{ display: "grid", gap: 4, marginTop: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span style={{ color: "#C9B89B", fontSize: 9, fontWeight: 700 }}>PHOTO URL</span>
              {PHOTO_BADGE_STYLES[photoStatus] && (
                <span style={{ ...PHOTO_BADGE_STYLES[photoStatus], padding: "1px 7px", borderRadius: 999, fontSize: 9, fontWeight: 800 }}>
                  {photoStatus}
                </span>
              )}
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input
                aria-label={`Photo URL for ${item.name || "item"}`}
                value={item.imageUrl ?? ""}
                onChange={(event) => {
                  updateItem(key, { imageUrl: event.target.value, menuBookImageUrlCustom: true });
                  handlePhotoStatusChange(key, false);
                }}
                placeholder={suggestedPhoto}
                style={{ ...fieldStyle, flex: 1 }}
              />
              <button
                type="button"
                onClick={() => {
                  setUploadTargetKey(key);
                  fileInputRef.current?.click();
                }}
                title="Upload or pick photo from device"
                style={{ ...buttonStyle, flex: "0 0 auto" }}
              >
                📷 Upload
              </button>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              <button type="button" onClick={() => updateItem(key, { isBestseller: !item.isBestseller })} aria-pressed={item.isBestseller === true} style={{ ...buttonStyle, background: item.isBestseller ? "#5A4215" : buttonStyle.background, borderColor: item.isBestseller ? "#D4AF37" : buttonStyle.border }}>★ Bestseller</button>
              <button type="button" onClick={() => updateItem(key, { hideInMenuBook: !item.hideInMenuBook })} aria-pressed={item.hideInMenuBook === true} style={{ ...buttonStyle, color: item.hideInMenuBook ? "#FCA5A5" : buttonStyle.color, borderColor: item.hideInMenuBook ? "#7F1D1D" : buttonStyle.border }}>{item.hideInMenuBook ? "Hidden" : "Visible"} in Book</button>
            </div>
            <button
              type="button"
              onClick={() => {
                updateItem(key, { imageUrl: suggestedPhoto, menuBookImageUrlCustom: false });
                handlePhotoStatusChange(key, false);
              }}
              style={buttonStyle}
              title={hasPhoto ? "Replace this item's current photo" : "Use the suggested photo"}
            >
              ↻ Suggested photo
            </button>
          </div>
        </div>
      </article>
    );
  };

  const allVisibleSelected = visibleKeys.length > 0 && visibleKeys.every((key) => selectedKeys.has(key));
  const toolbarLocked = loading || saving || toolBusy !== "";

  return (
    <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }} style={{ position: "fixed", zIndex: 3000, inset: 0, display: "grid", placeItems: "center", padding: 10, background: "rgba(0,0,0,.78)", colorScheme: "dark" }}>
      <input ref={fileInputRef} type="file" accept="image/*" onChange={handlePickedPhoto} style={{ display: "none" }} />
      <section role="dialog" aria-modal="true" aria-labelledby="menu-book-manager-title" style={{ display: "flex", flexDirection: "column", width: "min(1120px, 100%)", maxHeight: "calc(100dvh - 20px)", overflow: "hidden", border: "1px solid rgba(212,175,55,.35)", borderRadius: 18, background: "#110C09", color: "#F5EBDD", boxShadow: "0 24px 80px rgba(0,0,0,.65)" }}>
        <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "14px clamp(14px, 4vw, 24px)", borderBottom: "1px solid rgba(212,175,55,.2)", background: "#1C1613" }}>
          <div style={{ minWidth: 0 }}>
            <h2 id="menu-book-manager-title" style={{ margin: 0, color: "#F6C96B", fontSize: 19, fontWeight: 800 }}>📖 Menu Book Manager</h2>
            <div style={{ marginTop: 3, color: "#B7A58A", fontSize: 11 }}>Arrange categories, portions, and customer-facing photos safely.</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close Menu Book Manager" style={{ ...buttonStyle, width: 40, flex: "0 0 40px", fontSize: 18, padding: 0 }}>×</button>
        </header>

        {/* Compact single-row horizontal automated toolbar */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, overflowX: "auto", padding: "10px clamp(14px, 4vw, 24px)", borderBottom: "1px solid rgba(212,175,55,.16)", background: "#15100D" }}>
          <button type="button" disabled={toolbarLocked || categories.length === 0} onClick={() => void arrangeCategories()} style={{ ...buttonStyle, opacity: toolbarLocked || categories.length === 0 ? 0.55 : 1 }}>
            {toolBusy === "arrange" ? "Arranging…" : "✨ Smart Arrange Categories"}
          </button>
          <button type="button" disabled={toolbarLocked || items.length === 0} onClick={autoFixPortions} style={{ ...buttonStyle, opacity: toolbarLocked || items.length === 0 ? 0.55 : 1 }}>
            {toolBusy === "portions" ? "Fixing…" : "✨ Auto-Fix Portions"}
          </button>
          <button type="button" disabled={toolbarLocked || items.length === 0} onClick={() => void autoFillPhotos()} style={{ ...buttonStyle, opacity: toolbarLocked || items.length === 0 ? 0.55 : 1 }}>
            {toolBusy === "photos"
              ? (photoProgress ? `Matching ${photoProgress.done}/${photoProgress.total}…` : "Matching…")
              : "✨ Auto-Fill Missing Photos"}
          </button>
          <button
            type="button"
            aria-pressed={selectMode}
            onClick={() => {
              setSelectMode((current) => {
                if (current) setSelectedKeys(new Set());
                return !current;
              });
            }}
            style={{
              ...buttonStyle,
              marginLeft: "auto",
              background: selectMode ? "#9A3412" : buttonStyle.background,
              borderColor: selectMode ? "#FB923C" : buttonStyle.border,
              color: selectMode ? "#FFF7ED" : buttonStyle.color,
            }}
          >
            {selectMode ? "✓ Done Selecting" : "☑ Select Multiple"}
          </button>
        </div>

        {/* Quick filter chips */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, overflowX: "auto", padding: "8px clamp(14px, 4vw, 24px)", borderBottom: "1px solid rgba(212,175,55,.12)" }}>
          {[
            ["all", "All"],
            ["missing_photos", "Missing Photos"],
            ["no_portion", "No Portion"],
            ["hidden", "Hidden"],
          ].map(([id, label]) => {
            const active = quickFilter === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => setQuickFilter(id)}
                style={{
                  ...buttonStyle,
                  minHeight: 30,
                  padding: "4px 10px",
                  borderRadius: 999,
                  fontSize: 11,
                  background: active ? "#D97706" : "#1C1613",
                  borderColor: active ? "#F59E0B" : "rgba(212,175,55,.25)",
                  color: active ? "#110C09" : "#E5D3B3",
                }}
              >
                {label} ({filterCounts[id] ?? 0})
              </button>
            );
          })}
        </div>

        {photoProgress && (
          <div style={{ padding: "6px clamp(14px, 4vw, 24px)", background: "#1A120E" }}>
            <div style={{ height: 5, borderRadius: 999, background: "#2E221B", overflow: "hidden" }}>
              <div style={{ width: `${Math.round((photoProgress.done / Math.max(1, photoProgress.total)) * 100)}%`, height: "100%", background: "#F97316", transition: "width .15s ease" }} />
            </div>
          </div>
        )}

        {(error || message || undoSnapshot) && (
          <div
            role={error ? "alert" : "status"}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
              margin: "10px clamp(14px, 4vw, 24px) 0",
              padding: "8px 12px",
              borderRadius: 9,
              border: `1px solid ${error ? "rgba(239,68,68,.5)" : "rgba(245,158,11,.4)"}`,
              background: error ? "rgba(127,29,29,.25)" : "rgba(120,53,15,.22)",
              color: error ? "#FCA5A5" : "#F6C96B",
              fontSize: 12,
            }}
          >
            <span>{error || message || `Applied: ${undoSnapshot?.label}`}</span>
            {undoSnapshot && (
              <button type="button" onClick={applyUndo} style={{ ...buttonStyle, minHeight: 28, padding: "3px 10px", background: "#F59E0B", borderColor: "#F59E0B", color: "#110C09" }}>
                ↶ Undo
              </button>
            )}
          </div>
        )}

        {/* Inline thumbnail preview approval panel for Auto-Fill Missing Photos */}
        {pendingPhotoProposals.length > 0 && (
          <section style={{ margin: "10px clamp(14px, 4vw, 24px) 0", padding: 10, borderRadius: 12, border: "1px solid rgba(59,130,246,.4)", background: "#141A24" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
              <strong style={{ color: "#93C5FD", fontSize: 12 }}>
                Preview Matched Photos ({pendingPhotoProposals.length})
              </strong>
              <div style={{ display: "flex", gap: 6 }}>
                <button type="button" onClick={() => approvePhotoProposals(pendingPhotoProposals)} style={{ ...buttonStyle, minHeight: 30, background: "#15803D", borderColor: "#22C55E", color: "#fff" }}>
                  ✓ Approve All ({pendingPhotoProposals.length})
                </button>
                <button type="button" onClick={() => setPendingPhotoProposals([])} style={{ ...buttonStyle, minHeight: 30, borderColor: "rgba(255,255,255,.25)", color: "#CBD5E1" }}>
                  Discard
                </button>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4 }}>
              {pendingPhotoProposals.map((proposal) => (
                <div key={proposal.key} style={{ flex: "0 0 132px", padding: 6, borderRadius: 9, border: "1px solid rgba(148,163,184,.25)", background: "#0F172A", display: "grid", gap: 5 }}>
                  <img src={proposal.imageUrl} alt={proposal.name} loading="lazy" style={{ width: "100%", height: 68, objectFit: "cover", borderRadius: 6 }} />
                  <div style={{ fontSize: 10, color: "#F8FAFC", fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{proposal.name}</div>
                  <div style={{ display: "flex", gap: 4 }}>
                    <button type="button" onClick={() => approvePhotoProposals([proposal])} style={{ ...buttonStyle, flex: 1, minHeight: 26, padding: "2px 4px", fontSize: 10, background: "#15803D", borderColor: "#22C55E", color: "#fff" }}>✓</button>
                    <button type="button" onClick={() => dismissPhotoProposal(proposal.key)} style={{ ...buttonStyle, flex: 1, minHeight: 26, padding: "2px 4px", fontSize: 10, borderColor: "#7F1D1D", color: "#FCA5A5" }}>✕</button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Contextual Bulk Action Bar */}
        {selectMode && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", margin: "10px clamp(14px, 4vw, 24px) 0", padding: "8px 11px", borderRadius: 10, border: "1px solid rgba(251,146,60,.45)", background: "#23150F" }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 800, color: "#FDBA74", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setSelectedKeys((previous) => {
                    const next = new Set(previous);
                    visibleKeys.forEach((key) => (checked ? next.add(key) : next.delete(key)));
                    return next;
                  });
                }}
              />
              Select All ({visibleKeys.length})
            </label>
            <span style={{ fontSize: 11, color: "#F5EBDD", fontWeight: 700 }}>{selectedKeys.size} selected</span>
            <select aria-label="Bulk portion label" value={bulkPortion} onChange={(event) => setBulkPortion(event.target.value)} style={{ ...fieldStyle, width: 120, minHeight: 32, padding: "4px 8px" }}>
              {["Full", "Half", "Quarter", "Half / Full", "1 Plate", "None"].map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
            <button type="button" disabled={selectedKeys.size === 0} onClick={() => applyBulkPatch({ portionLabel: bulkPortion, portionLabelCustom: "" }, `Set portion "${bulkPortion}"`)} style={{ ...buttonStyle, minHeight: 32, opacity: selectedKeys.size === 0 ? 0.5 : 1 }}>Apply Portion</button>
            <button type="button" disabled={selectedKeys.size === 0} onClick={() => applyBulkPatch({ isBestseller: true }, "Marked Bestseller")} style={{ ...buttonStyle, minHeight: 32, opacity: selectedKeys.size === 0 ? 0.5 : 1 }}>★ Bestseller ON</button>
            <button type="button" disabled={selectedKeys.size === 0} onClick={() => applyBulkPatch({ isBestseller: false }, "Removed Bestseller")} style={{ ...buttonStyle, minHeight: 32, opacity: selectedKeys.size === 0 ? 0.5 : 1 }}>☆ Bestseller OFF</button>
            <button type="button" disabled={selectedKeys.size === 0} onClick={() => applyBulkPatch({ hideInMenuBook: false }, "Shown in Book")} style={{ ...buttonStyle, minHeight: 32, opacity: selectedKeys.size === 0 ? 0.5 : 1 }}>Show in Book</button>
            <button type="button" disabled={selectedKeys.size === 0} onClick={() => applyBulkPatch({ hideInMenuBook: true }, "Hidden in Book")} style={{ ...buttonStyle, minHeight: 32, borderColor: "#7F1D1D", color: "#FCA5A5", opacity: selectedKeys.size === 0 ? 0.5 : 1 }}>Hide in Book</button>
            {selectedKeys.size > 0 && (
              <button type="button" onClick={() => setSelectedKeys(new Set())} style={{ ...buttonStyle, minHeight: 32, borderColor: "rgba(255,255,255,.25)", color: "#CBD5E1" }}>Clear</button>
            )}
          </div>
        )}

        {loading ? (
          <div role="status" style={{ padding: 30, color: "#B7A58A" }}>Loading menu settings…</div>
        ) : (
          <div style={{ minHeight: 0, overflowY: "auto", overflowX: "hidden", padding: "12px clamp(14px, 4vw, 24px)" }}>
            {categories.length === 0 && <div style={{ padding: 20, color: "#B7A58A", textAlign: "center" }}>No menu categories found.</div>}
            {categories.length > 0 && visibleItems.length === 0 && (
              <div style={{ padding: 24, color: "#B7A58A", textAlign: "center", border: "1px dashed rgba(212,175,55,.25)", borderRadius: 12 }}>
                No items match the &ldquo;{quickFilter.replace("_", " ")}&rdquo; filter.
              </div>
            )}
            {categories.map((category, categoryIndex) => {
              const categoryItems = sortedItemsByCategory.get(category) || [];
              if (categoryItems.length === 0) return null;
              return (
                <section key={category} style={{ marginBottom: 14, border: "1px solid rgba(212,175,55,.22)", borderRadius: 13, background: "#15100D", overflow: "hidden" }}>
                  <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "10px 12px", background: "#1C1613" }}>
                    <strong style={{ color: "#F5D17A", fontSize: 14, overflowWrap: "anywhere" }}>{category} <span style={{ color: "#9B8972", fontSize: 10 }}>({categoryItems.length})</span></strong>
                    <div style={{ display: "flex", gap: 4, flex: "0 0 auto" }}>
                      <button type="button" onClick={() => moveCategory(categoryIndex, -1)} disabled={categoryIndex === 0} aria-label={`Move ${category} up`} style={{ ...buttonStyle, opacity: categoryIndex === 0 ? 0.4 : 1 }}>↑</button>
                      <button type="button" onClick={() => moveCategory(categoryIndex, 1)} disabled={categoryIndex === categories.length - 1} aria-label={`Move ${category} down`} style={{ ...buttonStyle, opacity: categoryIndex === categories.length - 1 ? 0.4 : 1 }}>↓</button>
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
          <button type="button" onClick={saveSettings} disabled={loading || saving} style={{ ...buttonStyle, minHeight: 44, padding: "10px 16px", borderColor: "#D97706", background: "#F97316", color: "#1C1613", fontSize: 12, opacity: loading || saving ? 0.65 : 1 }}>
            {saving ? "Saving…" : "Save Menu Book Settings"}
          </button>
        </footer>
      </section>
    </div>
  );
}
