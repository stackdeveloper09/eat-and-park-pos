import React, { Component, useEffect, useMemo, useRef, useState } from "react";
import { doc, getDoc, onSnapshot, setDoc, updateDoc, writeBatch } from "firebase/firestore";
import { db } from "../firebase";
import {
  STRUCTURED_CATEGORIES,
  applyCategoryMigration,
  buildCategoryMigrationPreview,
  buildMenuCleanupReview,
  getItemDietTag,
  sortCategoriesByOrder,
} from "../lib/menuCategories";
import { resolveBulkFavoriteTarget } from "../lib/menuBookHelpers";
import { resolveCategoryMeta } from "../lib/inventoryHelpers";

const cardStyle = {
  background: "#151B2B",
  border: "1px solid #30394c",
  borderRadius: 12,
  padding: 14,
  color: "#f5f7fb",
};

const inputStyle = {
  width: "100%",
  minWidth: 0,
  boxSizing: "border-box",
  padding: "9px 10px",
  border: "1px solid #30394c",
  borderRadius: 8,
  background: "#101827",
  color: "#f5f7fb",
  font: "inherit",
};

const buttonStyle = {
  border: "1px solid #e88762",
  borderRadius: 8,
  padding: "8px 11px",
  background: "#20283a",
  color: "#f5f7fb",
  font: "inherit",
  fontSize: 12,
  fontWeight: 800,
  cursor: "pointer",
};

class FeatureErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error("Menu manager failed:", error);
  }

  render() {
    if (this.state.failed) {
      return <div role="alert" style={{ ...cardStyle, color: "#FCA5A5" }}>Menu manager is unavailable. Existing POS ordering remains available.</div>;
    }
    return this.props.children;
  }
}

function createMenuId() {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return `m${crypto.randomUUID().replace(/-/g, "")}`;
  } catch (error) {
    console.warn("Could not generate UUID for menu item:", error);
  }
  return `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === "\"" && text[index + 1] === "\"") {
        cell += "\"";
        index += 1;
      } else if (character === "\"") {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === "\"" && cell.length === 0) {
      quoted = true;
    } else if (character === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }
  if (quoted) throw new Error("CSV has an unclosed quoted field.");
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function parseMenuCsv(text) {
  const rows = parseCsv(String(text || "").replace(/^\uFEFF/, ""));
  if (rows.length < 2) throw new Error("CSV must include a header and at least one menu row.");
  const headers = rows[0].map((header) => header.trim().toLowerCase());
  const required = ["name", "category", "price", "veg"];
  const indexes = Object.fromEntries(required.map((name) => [name, headers.indexOf(name)]));
  const optionalIndexes = Object.fromEntries(["id", "available", "portion"].map((name) => [name, headers.indexOf(name)]));
  const missing = required.filter((name) => indexes[name] < 0);
  if (missing.length) throw new Error(`Missing CSV columns: ${missing.join(", ")}.`);
  const parsed = rows.slice(1).map((cells, index) => {
    const name = String(cells[indexes.name] || "").trim();
    const category = String(cells[indexes.category] || "").trim();
    const priceText = String(cells[indexes.price] || "").trim().replace(/^₹\s*/, "");
    const price = Number(priceText);
    const vegText = String(cells[indexes.veg] || "").trim().toLowerCase().replace(/[\s_]/g, "-");
    const veg = ["veg", "true", "yes", "y", "1"].includes(vegText)
      ? true
      : ["non-veg", "nonveg", "false", "no", "n", "0"].includes(vegText)
        ? false
        : null;
    if (!name || !category || !Number.isFinite(price) || price <= 0 || veg == null) {
      throw new Error(`Invalid row ${index + 2}: enter name, category, positive price, and veg/non-veg.`);
    }
    const item = { name, category, price, veg };
    if (optionalIndexes.id >= 0 && cells[optionalIndexes.id]) item.id = String(cells[optionalIndexes.id]).trim();
    if (optionalIndexes.available >= 0 && cells[optionalIndexes.available] !== undefined && cells[optionalIndexes.available] !== "") {
      const availableText = String(cells[optionalIndexes.available]).trim().toLowerCase();
      if (!["true", "false", "yes", "no", "1", "0"].includes(availableText)) throw new Error(`Invalid availability on CSV row ${index + 2}.`);
      item.available = ["true", "yes", "1"].includes(availableText);
    }
    if (optionalIndexes.portion >= 0) item.portion = String(cells[optionalIndexes.portion] || "").trim();
    return item;
  });
  const byKey = new Map();
  let duplicates = 0;
  parsed.forEach((item) => {
    const key = `${item.name.toLowerCase()}|${item.category.toLowerCase()}`;
    if (byKey.has(key)) duplicates += 1;
    byKey.set(key, item);
  });
  return { items: [...byKey.values()], duplicates };
}

function itemKey(item) {
  return `${String(item.name || "").trim().toLowerCase()}|${String(item.category || "").trim().toLowerCase()}`;
}

function parseNamedPrices(value, label) {
  const text = String(value || "").trim();
  if (!text) return undefined;
  const result = {};
  text.split(",").forEach((part) => {
    const separator = part.lastIndexOf(":");
    const name = part.slice(0, separator).trim();
    const price = Number(part.slice(separator + 1).trim().replace(/^₹\s*/, ""));
    if (separator <= 0 || !name || !Number.isFinite(price) || price < 0) {
      throw new Error(`${label}: use “Name:price” entries separated by commas.`);
    }
    result[name] = price;
  });
  return result;
}

function formatNamedPrices(value) {
  return value && typeof value === "object"
    ? Object.entries(value).map(([name, price]) => `${name}:${price}`).join(", ")
    : "";
}

const COMMON_ADDON_PRESETS = [
  { name: "Extra Butter", price: 15 },
  { name: "Extra Egg", price: 20 },
  { name: "Raita", price: 30 },
  { name: "Extra Gravy", price: 25 },
];

const DEFAULT_CABIN_PRICING = {
  enabled: false,
  cabinTables: [1, 2, 3, 4],
  adjustmentDirection: "increase",
  adjustmentType: "percent",
  value: 10,
};

import {
  CUSTOMER_APP_CONTROL_GROUPS,
  DEFAULT_CUSTOMER_APP_CONFIG,
  EDITABLE_CUSTOMER_CONTROL_KEYS,
  normalizeCustomerAppConfig,
  normalizeTipAmounts,
} from "../lib/customerAppConfig";
import { DEFAULT_STAMP_REWARD_THRESHOLD, normalizeStampRewardThreshold } from "../lib/stampRewards";

function MenuManagerInner({ C, isMobile, menu = [], onMenuUpdate, parcelMarkupEnabled = true, parcelMarkupPercent = 10, onSaveParcelPricing, cabinPricing = DEFAULT_CABIN_PRICING, onSaveCabinPricing, showMenuImages = true, onSaveShowMenuImages, customerAppConfig = DEFAULT_CUSTOMER_APP_CONFIG, onSaveCustomerAppConfig }) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [dietFilter, setDietFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [collapsedCategories, setCollapsedCategories] = useState(() => new Set());
  const [bulkMoveCategory, setBulkMoveCategory] = useState("");
  const [categoryMeta, setCategoryMeta] = useState({});
  const [draft, setDraft] = useState({ name: "", category: "", price: "", veg: true });
  const [variantsText, setVariantsText] = useState("");
  const [addonsText, setAddonsText] = useState("");
  const [editing, setEditing] = useState(null);
  const [pendingImport, setPendingImport] = useState(null);
  const [pendingCategoryMigration, setPendingCategoryMigration] = useState(null);
  const [cleanupReview, setCleanupReview] = useState(null);
  const [selectedTypoIds, setSelectedTypoIds] = useState(() => new Set());
  const [priceDrafts, setPriceDrafts] = useState({});
  const [showImagesLocal, setShowImagesLocal] = useState(showMenuImages !== false);
  const [customerConfigLocal, setCustomerConfigLocal] = useState(() => normalizeCustomerAppConfig(customerAppConfig));
  const [editingControl, setEditingControl] = useState(null);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [showDeleteAll, setShowDeleteAll] = useState(false);
  const [deleteAllConfirmation, setDeleteAllConfirmation] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [parcelMarkupDraftEnabled, setParcelMarkupDraftEnabled] = useState(parcelMarkupEnabled !== false);
  const [parcelMarkupDraftPercent, setParcelMarkupDraftPercent] = useState(String(parcelMarkupPercent ?? 10));
  const [cabinPricingDraft, setCabinPricingDraft] = useState(() => ({
    ...DEFAULT_CABIN_PRICING,
    ...(cabinPricing || {}),
    cabinTables: Array.isArray(cabinPricing?.cabinTables) ? cabinPricing.cabinTables.map(Number).filter(Number.isInteger).slice(0, 4) : DEFAULT_CABIN_PRICING.cabinTables,
    value: String(cabinPricing?.value ?? DEFAULT_CABIN_PRICING.value),
  }));
  const fileInput = useRef(null);

  useEffect(() => {
    setShowImagesLocal(showMenuImages !== false);
  }, [showMenuImages]);

  useEffect(() => {
    setCustomerConfigLocal(normalizeCustomerAppConfig(customerAppConfig));
  }, [customerAppConfig]);

  useEffect(() => {
    return onSnapshot(doc(db, "vendorSettings", "main"), (snapshot) => {
      const data = snapshot.exists() ? snapshot.data() : {};
      setCategoryMeta(data.categoryMeta && typeof data.categoryMeta === "object" ? data.categoryMeta : {});
    }, () => {});
  }, []);

  useEffect(() => {
    setParcelMarkupDraftEnabled(parcelMarkupEnabled !== false);
    setParcelMarkupDraftPercent(String(parcelMarkupPercent ?? 10));
  }, [parcelMarkupEnabled, parcelMarkupPercent]);

  useEffect(() => {
    setCabinPricingDraft({
      ...DEFAULT_CABIN_PRICING,
      ...(cabinPricing || {}),
      cabinTables: Array.isArray(cabinPricing?.cabinTables) ? cabinPricing.cabinTables.map(Number).filter(Number.isInteger).slice(0, 4) : DEFAULT_CABIN_PRICING.cabinTables,
      value: String(cabinPricing?.value ?? DEFAULT_CABIN_PRICING.value),
    });
  }, [cabinPricing]);

  const categories = useMemo(
    () => ["All", ...sortCategoriesByOrder(menu.map((item) => item.category).filter(Boolean))],
    [menu],
  );
  const categoryOptions = useMemo(
    () => sortCategoriesByOrder([...STRUCTURED_CATEGORIES, ...menu.map((item) => item.category).filter(Boolean)]),
    [menu],
  );
  const categoryCounts = useMemo(() => {
    const counts = { All: menu.length };
    menu.forEach((item) => {
      const cat = item.category || "Uncategorized";
      counts[cat] = (counts[cat] || 0) + 1;
    });
    return counts;
  }, [menu]);
  const filteredMenu = useMemo(() => {
    const term = search.trim().toLowerCase();
    return menu.filter((item) => {
      const isVeg = item.veg !== false && item.isVeg !== false;
      const isAvailable = item.available !== false;
      if (category !== "All" && (item.category || "Uncategorized") !== category) return false;
      if (dietFilter === "veg" && !isVeg) return false;
      if (dietFilter === "non-veg" && isVeg) return false;
      if (statusFilter === "available" && !isAvailable) return false;
      if (statusFilter === "out" && isAvailable) return false;
      if (favoritesOnly && item.favorite !== true) return false;
      if (term && !String(item.name || "").toLowerCase().includes(term)) return false;
      return true;
    });
  }, [category, menu, search, dietFilter, statusFilter, favoritesOnly]);
  const groupedFilteredCategories = useMemo(() => {
    const byCat = new Map();
    filteredMenu.forEach((item) => {
      const cat = item.category || "Uncategorized";
      if (!byCat.has(cat)) byCat.set(cat, []);
      byCat.get(cat).push(item);
    });
    const orderedNames = sortCategoriesByOrder([...byCat.keys()]);
    return orderedNames.map((name) => ({ name, items: byCat.get(name) || [] }));
  }, [filteredMenu]);
  const selectedItemsList = useMemo(() => menu.filter((item) => selectedIds.has(item.id)), [menu, selectedIds]);
  const selectedCount = selectedItemsList.length;
  const allFilteredSelected = filteredMenu.length > 0 && filteredMenu.every((item) => selectedIds.has(item.id));
  const toggleAddonPreset = (value, setValue, preset) => {
    const entries = String(value || "").split(",").map((entry) => entry.trim()).filter(Boolean);
    const index = entries.findIndex((entry) => entry.slice(0, entry.lastIndexOf(":")).trim().toLowerCase() === preset.name.toLowerCase());
    if (index >= 0) entries.splice(index, 1);
    else entries.push(`${preset.name}:${preset.price}`);
    setValue(entries.join(", "));
  };

  const persistItems = async (items, mode) => {
    const menuRef = doc(db, "settings", "menu");
    if (mode === "update") await updateDoc(menuRef, { items });
    else await setDoc(menuRef, { items }, { merge: true });
    onMenuUpdate(items);
  };

  const updateItem = async (itemId, changes) => {
    const next = menu.map((item) => {
      if (item.id !== itemId) return item;
      const updated = { ...item, ...changes };
      if (Object.prototype.hasOwnProperty.call(changes, "variants") && !changes.variants) delete updated.variants;
      if (Object.prototype.hasOwnProperty.call(changes, "addons") && !changes.addons) delete updated.addons;
      return updated;
    });
    await persistItems(next, "update");
  };

  const downloadMenuBackup = () => {
    try {
      const headers = ["id", "name", "category", "price", "veg", "available", "portion"];
      const csvCell = (value) => `"${String(value ?? "").replace(/"/g, "\"\"")}"`;
      const rows = menu.map((item) => [
        item.id,
        item.name,
        item.category,
        item.price,
        item.veg !== false && item.isVeg !== false,
        item.available !== false,
        item.portion,
      ]);
      const csv = [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
      const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `menu-backup-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (caught) {
      console.error("Menu backup CSV download failed:", caught);
      setError(`Could not download menu backup: ${caught.message || "browser error"}`);
    }
  };

  const deleteSelected = async () => {
    const itemsToDelete = menu.filter((item) => selectedIds.has(item.id));
    if (!itemsToDelete.length || busy) return;
    let confirmed = false;
    try {
      confirmed = window.confirm(`Delete ${itemsToDelete.length} selected menu item${itemsToDelete.length === 1 ? "" : "s"}?`);
    } catch (caught) {
      console.error("Selected menu delete confirmation failed:", caught);
      setError(`Could not confirm deletion: ${caught.message || "browser error"}`);
      return;
    }
    if (!confirmed) return;
    setBusy("delete-selected");
    setError("");
    setNotice("");
    try {
      const idsToDelete = new Set(itemsToDelete.map((item) => item.id));
      const next = menu.filter((item) => !idsToDelete.has(item.id));
      // Menu entries share one settings/menu document; this batch safely updates that array.
      const batch = writeBatch(db);
      batch.update(doc(db, "settings", "menu"), { items: next });
      await batch.commit();
      onMenuUpdate(next);
      setSelectedIds(new Set());
      setNotice(`Deleted ${itemsToDelete.length} menu item${itemsToDelete.length === 1 ? "" : "s"}.`);
    } catch (caught) {
      console.error("Could not delete selected menu items:", caught);
      setError(`Could not delete selected menu items: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const deleteAllMenu = async () => {
    if (deleteAllConfirmation !== "DELETE" || busy || menu.length === 0) return;
    setBusy("delete-all");
    setError("");
    setNotice("");
    try {
      // The current POS stores the menu as settings/menu.items, not separate menu documents.
      const batch = writeBatch(db);
      batch.update(doc(db, "settings", "menu"), { items: [] });
      await batch.commit();
      onMenuUpdate([]);
      setSelectedIds(new Set());
      setEditing(null);
      setShowDeleteAll(false);
      setDeleteAllConfirmation("");
      setNotice("All menu items were removed. The shared settings document was preserved.");
    } catch (caught) {
      console.error("Could not clear menu:", caught);
      setError(`Could not delete all menu items: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const saveNewItem = async (event) => {
    event.preventDefault();
    setError("");
    setNotice("");
    const name = draft.name.trim();
    const itemCategory = draft.category.trim();
    const price = Number(draft.price);
    if (!name || !itemCategory || !Number.isFinite(price) || price <= 0) {
      setError("Enter a dish name, category, and positive price.");
      return;
    }
    if (menu.some((item) => itemKey(item) === `${name.toLowerCase()}|${itemCategory.toLowerCase()}`)) {
      setError("That dish already exists in this category. Edit it or use CSV upsert.");
      return;
    }
    let variants;
    let addons;
    try {
      variants = parseNamedPrices(variantsText, "Portion variants");
      addons = parseNamedPrices(addonsText, "Add-ons");
    } catch (caught) {
      setError(caught.message);
      return;
    }
    const item = {
      id: createMenuId(), name, category: itemCategory, price, available: true, portion: "", veg: draft.veg,
      favorite: !!draft.favorite,
      ...(variants ? { variants } : {}),
      ...(addons ? { addons: Object.entries(addons).map(([addonName, addonPrice]) => ({ name: addonName, price: addonPrice })) } : {}),
    };
    setBusy("add");
    try {
      await persistItems([...menu, item], "set");
      setDraft({ name: "", category: "", price: "", veg: true, favorite: false });
      setVariantsText("");
      setAddonsText("");
      setNotice(`${name} added to the menu.`);
    } catch (caught) {
      console.error("Could not add menu item:", caught);
      setError(`Could not add menu item: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    if (!editing) return;
    const name = editing.name.trim();
    const itemCategory = editing.category.trim();
    const price = Number(editing.price);
    if (!name || !itemCategory || !Number.isFinite(price) || price <= 0) {
      setError("Enter a dish name, category, and positive price.");
      return;
    }
    setBusy(`edit-${editing.id}`);
    setError("");
    setNotice("");
    try {
      const variants = parseNamedPrices(editing.variantsText, "Portion variants");
      const addonPrices = parseNamedPrices(editing.addonsText, "Add-ons");
      const categoryChanged = itemCategory !== String(editing.originalCategory ?? editing.category ?? "").trim();
      await updateItem(editing.id, {
        name, category: itemCategory, price, veg: editing.veg === true, available: editing.available !== false,
        favorite: editing.favorite === true,
        ...(categoryChanged ? { categoryOverride: true } : {}),
        variants,
        addons: addonPrices ? Object.entries(addonPrices).map(([addonName, addonPrice]) => ({ name: addonName, price: addonPrice })) : undefined,
      });
      setEditing(null);
      setNotice(`${name} updated.`);
    } catch (caught) {
      console.error("Could not update menu item:", caught);
      setError(`Could not update menu item: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const toggleAvailability = async (item) => {
    setBusy(`availability-${item.id}`);
    setError("");
    setNotice("");
    try {
      await updateItem(item.id, { available: item.available === false });
      setNotice(`${item.name} marked ${item.available === false ? "available" : "unavailable"}.`);
    } catch (caught) {
      console.error("Could not change menu availability:", caught);
      setError(`Could not change availability: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const removeItem = async (item) => {
    let confirmed = false;
    try {
      confirmed = window.confirm(`Remove “${item.name}” from the menu? This only removes this item; other menu entries stay unchanged.`);
    } catch (caught) {
      console.error("Menu delete confirmation failed:", caught);
      setError(`Could not confirm menu removal: ${caught.message || "browser error"}`);
      return;
    }
    if (!confirmed) return;
    setBusy(`delete-${item.id}`);
    setError("");
    setNotice("");
    try {
      const next = menu.filter((entry) => entry.id !== item.id);
      await persistItems(next, "update");
      setSelectedIds((previous) => {
        const updated = new Set(previous);
        updated.delete(item.id);
        return updated;
      });
      setNotice(`${item.name} removed from the menu.`);
    } catch (caught) {
      console.error("Could not remove menu item:", caught);
      setError(`Could not remove menu item: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const readCsvFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    setNotice("");
    try {
      const result = parseMenuCsv(await file.text());
      const existing = new Map(menu.map((item) => [itemKey(item), item]));
      const added = result.items.filter((item) => !existing.has(itemKey(item))).length;
      const updated = result.items.length - added;
      setPendingImport({ ...result, added, updated, fileName: file.name });
    } catch (caught) {
      console.error("Menu CSV parsing failed:", caught);
      setError(`Could not read CSV: ${caught.message || "invalid file"}`);
      setPendingImport(null);
    }
  };

  const confirmImport = async () => {
    if (!pendingImport?.items?.length || busy) return;
    setBusy("import");
    setError("");
    setNotice("");
    try {
      const next = menu.map((item) => ({ ...item }));
      const indexes = new Map(next.map((item, index) => [itemKey(item), index]));
      const existingIds = new Set(next.map((item) => item.id).filter(Boolean));
      for (let start = 0; start < pendingImport.items.length; start += 400) {
        pendingImport.items.slice(start, start + 400).forEach((incoming) => {
          const key = itemKey(incoming);
          const index = indexes.get(key);
          if (index == null) {
            indexes.set(key, next.length);
            const id = incoming.id && !existingIds.has(incoming.id) ? incoming.id : createMenuId();
            existingIds.add(id);
            next.push({ ...incoming, id, available: incoming.available ?? true, portion: incoming.portion ?? "" });
          } else {
            const updates = { ...incoming };
            delete updates.id;
            next[index] = { ...next[index], ...updates };
          }
        });
      }
      // The existing menu schema stores every item in settings/menu.items, so one batch write
      // updates that document atomically regardless of CSV row count.
      const batch = writeBatch(db);
      batch.set(doc(db, "settings", "menu"), { items: next }, { merge: true });
      await batch.commit();
      onMenuUpdate(next);
      setNotice(`Imported ${pendingImport.items.length} unique rows (${pendingImport.added} added, ${pendingImport.updated} updated). Existing availability settings were preserved for matching dishes.`);
      setPendingImport(null);
    } catch (caught) {
      console.error("Bulk menu import failed:", caught);
      setError(`Bulk import failed: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const downloadTemplate = () => {
    try {
      const blob = new Blob(["name,category,price,veg,available,portion\nPaneer Roll,Rolls,120,veg,true,\nChicken Roll,Rolls,150,non-veg,true,\n"], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "eat-park-menu-template.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (caught) {
      console.error("Menu CSV template download failed:", caught);
      setError(`Could not download CSV template: ${caught.message || "browser error"}`);
    }
  };

  const exportCurrentMenu = () => {
    if (!menu.length) return;
    try {
      const headers = ["name", "category", "price", "veg", "available", "portion"];
      const escapeCsv = (val) => `"${String(val ?? "").replace(/\r?\n/g, " ").replace(/"/g, '""')}"`;
      const rows = menu.map((menuItem) => {
        const item = menuItem ?? {};
        return [
          item.name,
          item.category,
          item.price,
          item.veg !== false && item.isVeg !== false ? "veg" : "non-veg",
          item.available !== false,
          item.portion,
        ];
      });
      const csvContent = [headers, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\r\n");
      const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const date = new Date();
      const localDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      link.href = url;
      link.download = `eat-and-park-current-menu-${localDate}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setError("");
      setNotice(`Exported ${rows.length} menu items to CSV`);
    } catch (caught) {
      console.error("Current menu CSV export failed:", caught);
      setError(`Could not export current menu: ${caught.message || "browser error"}`);
    }
  };

  const toggleShowMenuImages = async () => {
    if (busy) return;
    const next = !showImagesLocal;
    setBusy("show-menu-images");
    setError("");
    setNotice("");
    try {
      if (typeof onSaveShowMenuImages === "function") {
        await onSaveShowMenuImages(next);
      } else {
        await setDoc(doc(db, "settings", "menu"), { showMenuImages: next }, { merge: true });
      }
      setShowImagesLocal(next);
      setNotice(`Menu images turned ${next ? "ON" : "OFF"} across Customer QR Menu & POS. All stored image URLs remain intact.`);
    } catch (caught) {
      console.error("Could not update showMenuImages setting:", caught);
      setError(`Could not update Show Menu Images: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const toggleCustomerFeature = async (key, label) => {
    if (busy) return;
    const next = { ...customerConfigLocal, [key]: !customerConfigLocal[key] };
    setBusy(`cust-cfg:${key}`);
    setError("");
    setNotice("");
    try {
      if (typeof onSaveCustomerAppConfig === "function") {
        await onSaveCustomerAppConfig(next);
      } else {
        await setDoc(doc(db, "settings", "menu"), { customerAppConfig: next }, { merge: true });
      }
      setCustomerConfigLocal(next);
      setNotice(`${label} turned ${next[key] ? "ON" : "OFF"} live on Customer App.`);
    } catch (caught) {
      console.error("Could not update customerAppConfig:", caught);
      setError(`Could not update ${label}: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const saveCustomerConfigObject = async (nextRaw, successMessage, busyKey) => {
    const next = normalizeCustomerAppConfig(nextRaw);
    setBusy(busyKey);
    setError("");
    setNotice("");
    try {
      if (typeof onSaveCustomerAppConfig === "function") {
        await onSaveCustomerAppConfig(next);
      } else {
        await setDoc(doc(db, "settings", "menu"), { customerAppConfig: next }, { merge: true });
      }
      setCustomerConfigLocal(next);
      setNotice(successMessage);
      return true;
    } catch (caught) {
      console.error("Could not update customerAppConfig:", caught);
      setError(`Could not save Customer App Controls: ${caught.message || "Firestore error"}`);
      return false;
    } finally {
      setBusy("");
    }
  };

  const resetAllCustomerFeaturesOn = async () => {
    if (busy) return;
    const next = {
      ...DEFAULT_CUSTOMER_APP_CONFIG,
      heroTitle: customerConfigLocal.heroTitle,
      heroSubtitle: customerConfigLocal.heroSubtitle,
      tipLabel: customerConfigLocal.tipLabel,
      tipAmounts: customerConfigLocal.tipAmounts,
    };
    await saveCustomerConfigObject(next, "All Customer App features turned ON.", "cust-cfg:all");
  };

  const openCategoryMigrationPreview = () => {
    setError("");
    setNotice("");
    const preview = buildCategoryMigrationPreview(menu);
    console.info("[Category Migration Preview]", {
      total: preview.total,
      changes: preview.changes.length,
      unchanged: preview.unchanged.length,
      locked: preview.locked.length,
      countsByTarget: preview.countsByTarget,
    });
    if (preview.changes.length > 0 && typeof console.table === "function") {
      console.table(preview.changes);
    }
    setPendingCategoryMigration(preview);
  };

  const openCleanupReview = () => {
    setError("");
    setNotice("");
    const review = buildMenuCleanupReview(menu);
    setSelectedTypoIds(new Set(review.typos.map((entry) => entry.id)));
    const nextDrafts = {};
    review.priceReviews.forEach((entry) => {
      nextDrafts[entry.id] = entry.price > 0 ? String(entry.price) : "";
    });
    setPriceDrafts(nextDrafts);
    setCleanupReview(review);
  };

  const applySelectedTypoFixes = async () => {
    if (!cleanupReview?.typos?.length || !selectedTypoIds.size || busy) return;
    const fixes = cleanupReview.typos.filter((entry) => selectedTypoIds.has(entry.id));
    if (!fixes.length) return;
    setBusy("typo-fixes");
    setError("");
    setNotice("");
    try {
      const nameById = new Map(fixes.map((entry) => [entry.id, entry.toName]));
      const next = menu.map((item) => (nameById.has(item.id) ? { ...item, name: nameById.get(item.id) } : item));
      await persistItems(next, "update");
      const refreshed = buildMenuCleanupReview(next);
      setCleanupReview(refreshed);
      setSelectedTypoIds(new Set(refreshed.typos.map((entry) => entry.id)));
      setNotice(`Fixed ${fixes.length} item name${fixes.length === 1 ? "" : "s"}. IDs, prices, and variants were untouched.`);
    } catch (caught) {
      console.error("Typo fix failed:", caught);
      setError(`Could not apply name fixes: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const saveReviewedPrice = async (entry) => {
    const parsed = Number(priceDrafts[entry.id]);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError(`Enter a valid positive price for "${entry.name}".`);
      return;
    }
    setBusy(`price-${entry.id}`);
    setError("");
    setNotice("");
    try {
      const next = menu.map((item) => (item.id === entry.id ? { ...item, price: parsed } : item));
      await persistItems(next, "update");
      setCleanupReview(buildMenuCleanupReview(next));
      setNotice(`Updated price for "${entry.name}" to ₹${parsed.toFixed(2)}.`);
    } catch (caught) {
      console.error("Price review save failed:", caught);
      setError(`Could not update price: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const removeDuplicateItem = async (targetItem) => {
    let confirmed = false;
    try {
      confirmed = window.confirm(`Remove "${targetItem.name}" (₹${targetItem.price} · ${targetItem.category})? Other copies stay untouched.`);
    } catch {
      return;
    }
    if (!confirmed) return;
    setBusy(`dup-remove-${targetItem.id}`);
    setError("");
    setNotice("");
    try {
      const next = menu.filter((item) => item.id !== targetItem.id);
      await persistItems(next, "update");
      setCleanupReview(buildMenuCleanupReview(next));
      setNotice(`Removed duplicate "${targetItem.name}" (₹${targetItem.price}).`);
    } catch (caught) {
      console.error("Duplicate removal failed:", caught);
      setError(`Could not remove duplicate item: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const confirmCategoryMigration = async () => {
    if (!pendingCategoryMigration?.changes?.length || busy) return;
    setBusy("category-migration");
    setError("");
    setNotice("");
    try {
      const next = applyCategoryMigration(menu, pendingCategoryMigration.changes);
      const batch = writeBatch(db);
      batch.set(doc(db, "settings", "menu"), { items: next }, { merge: true });
      await batch.commit();
      onMenuUpdate(next);
      setNotice(`Organized categories for ${pendingCategoryMigration.changes.length} item${pendingCategoryMigration.changes.length === 1 ? "" : "s"}. IDs, prices, variants, and image URLs were untouched.`);
      setPendingCategoryMigration(null);
    } catch (caught) {
      console.error("Category migration failed:", caught);
      setError(`Could not apply category updates: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const overrideItemCategory = async (item, nextCategory) => {
    if (!nextCategory || nextCategory === item.category || busy) return;
    setBusy(`category-${item.id}`);
    setError("");
    setNotice("");
    try {
      await updateItem(item.id, { category: nextCategory, categoryOverride: true });
      setNotice(`${item.name} moved to "${nextCategory}" (manual override).`);
    } catch (caught) {
      console.error("Could not override item category:", caught);
      setError(`Could not update category: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const toggleFavorite = async (item) => {
    if (busy) return;
    const nextFav = item.favorite !== true;
    setBusy(`favorite-${item.id}`);
    setError("");
    setNotice("");
    try {
      await updateItem(item.id, { favorite: nextFav });
      setNotice(`${item.name} ${nextFav ? "pinned to" : "removed from"} Fast-Moving Favorites.`);
    } catch (caught) {
      console.error("Could not toggle favorite:", caught);
      setError(`Could not update favorite: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const applyBulkItemUpdate = async (label, mapper) => {
    if (!selectedItemsList.length || busy) return;
    setBusy("bulk-update");
    setError("");
    setNotice("");
    try {
      const idSet = new Set(selectedItemsList.map((item) => item.id));
      const next = menu.map((item) => (idSet.has(item.id) ? mapper(item) : item));
      await persistItems(next, "update");
      setNotice(`${label} for ${selectedItemsList.length} item${selectedItemsList.length === 1 ? "" : "s"}.`);
    } catch (caught) {
      console.error("Bulk item update failed:", caught);
      setError(`Could not update selected items: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const bulkMoveToCategory = async () => {
    const target = bulkMoveCategory.trim();
    if (!target || !selectedItemsList.length || busy) return;
    await applyBulkItemUpdate(`Moved to "${target}"`, (item) => ({
      ...item,
      category: target,
      categoryOverride: true,
    }));
  };

  const bulkSetAvailability = async (available) => {
    await applyBulkItemUpdate(
      available ? "Marked Available" : "Marked Unavailable",
      (item) => ({ ...item, available }),
    );
  };

  const bulkToggleFavorites = async () => {
    const targetFav = resolveBulkFavoriteTarget(selectedItemsList);
    await applyBulkItemUpdate(
      targetFav ? "Pinned as Fast-Moving" : "Removed from Fast-Moving",
      (item) => ({ ...item, favorite: targetFav }),
    );
  };

  const toggleCategoryAccordion = (catName) => {
    setCollapsedCategories((previous) => {
      const next = new Set(previous);
      if (next.has(catName)) next.delete(catName);
      else next.add(catName);
      return next;
    });
  };

  const toggleCabinTable = (tableNumber) => {
    const alreadySelected = cabinPricingDraft.cabinTables.includes(tableNumber);
    if (!alreadySelected && cabinPricingDraft.cabinTables.length >= 4) {
      setError("Choose exactly four cabin tables. Remove a selected table before adding another.");
      return;
    }
    setError("");
    setCabinPricingDraft((current) => ({
      ...current,
      cabinTables: alreadySelected
        ? current.cabinTables.filter((value) => value !== tableNumber)
        : [...current.cabinTables, tableNumber].sort((a, b) => a - b),
    }));
  };

  const saveCabinPricing = async () => {
    const value = Number(cabinPricingDraft.value);
    if (cabinPricingDraft.cabinTables.length !== 4 || new Set(cabinPricingDraft.cabinTables).size !== 4) {
      setError("Select exactly four cabin tables before saving.");
      return;
    }
    if (!Number.isFinite(value) || value < 0 || (cabinPricingDraft.adjustmentType === "percent" && value > 100)) {
      setError(cabinPricingDraft.adjustmentType === "percent"
        ? "Cabin percentage must be between 0 and 100."
        : "Enter a valid non-negative cabin amount.");
      return;
    }
    if (typeof onSaveCabinPricing !== "function") {
      setError("Cabin pricing save is unavailable.");
      return;
    }
    setError("");
    setBusy("cabin-pricing");
    try {
      await onSaveCabinPricing({
        enabled: cabinPricingDraft.enabled === true,
        cabinTables: [...cabinPricingDraft.cabinTables],
        adjustmentDirection: cabinPricingDraft.adjustmentDirection === "decrease" ? "decrease" : "increase",
        adjustmentType: cabinPricingDraft.adjustmentType === "flat" ? "flat" : "percent",
        value,
      });
      setNotice("Cabin pricing saved.");
    } catch (caught) {
      console.error("Cabin pricing save failed:", caught);
      setError(`Cabin pricing could not be saved: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const saveParcelPricing = async () => {
    const percent = Number(parcelMarkupDraftPercent);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      setError("Markup must be between 0 and 100.");
      return;
    }
    if (typeof onSaveParcelPricing !== "function") {
      setError("Parcel pricing save is unavailable.");
      return;
    }
    setError("");
    setBusy("parcel-pricing");
    try {
      await onSaveParcelPricing(parcelMarkupDraftEnabled, percent);
      setNotice("Parcel pricing saved.");
    } catch (caught) {
      console.error("Parcel pricing save failed:", caught);
      setError(`Parcel pricing could not be saved: ${caught.message || "Firestore error"}`);
    } finally {
      setBusy("");
    }
  };

  const labelStyle = { display: "grid", gap: 5, color: C.gray, fontSize: 11, fontWeight: 800 };
  return (
    <FeatureErrorBoundary>
      <div style={{ display: "grid", gap: 14 }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: isMobile ? 19 : 23, color: C.ink }}>Menu Management</h2>
            <div style={{ color: C.gray, fontSize: 12, marginTop: 4 }}>{menu.length} menu items · changes sync to POS</div>
          </div>
          <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
            <button type="button" disabled={busy !== "" || menu.length === 0} onClick={openCategoryMigrationPreview} style={{ ...buttonStyle, borderColor: "#60A5FA", color: "#BFDBFE" }}>Organize Categories (Preview)</button>
            <button type="button" disabled={busy !== "" || menu.length === 0} onClick={openCleanupReview} style={{ ...buttonStyle, borderColor: "#F59E0B", color: "#FDE68A" }}>Review Duplicates, Typos &amp; Prices</button>
            <button type="button" onClick={downloadTemplate} style={buttonStyle}>Download CSV template</button>
            <button type="button" disabled={menu.length === 0} onClick={exportCurrentMenu} style={{ ...buttonStyle, opacity: menu.length ? 1 : 0.55, cursor: menu.length ? "pointer" : "not-allowed" }}>⬇ Export Current Menu (CSV)</button>
            <button type="button" onClick={() => fileInput.current?.click()} style={{ ...buttonStyle, background: C.gold, color: "#fff" }}>Bulk Upload CSV</button>
            <button type="button" disabled={busy !== "" || selectedCount === 0} onClick={() => void deleteSelected()} style={{ ...buttonStyle, borderColor: C.red, color: "#FCA5A5", opacity: selectedCount ? 1 : 0.55 }}>
              {busy === "delete-selected" ? "Deleting…" : `Delete Selected (${selectedCount})`}
            </button>
            <button type="button" disabled={busy !== "" || menu.length === 0} onClick={() => { setDeleteAllConfirmation(""); setShowDeleteAll(true); }} style={{ ...buttonStyle, background: C.red, borderColor: C.red, color: "#fff" }}>
              Delete All Menu
            </button>
            <input ref={fileInput} type="file" accept=".csv,text/csv" onChange={readCsvFile} style={{ display: "none" }} />
          </div>
        </header>

        {error && <div role="alert" style={{ ...cardStyle, color: "#FCA5A5", borderColor: C.red }}>{error}</div>}
        {notice && <div role="status" style={{ ...cardStyle, color: "#86EFAC", borderColor: C.green }}>{notice}</div>}

        <section style={{ ...cardStyle, display: "grid", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <div>
              <strong style={{ color: "#F8FAFC", fontSize: 14 }}>Show Menu Images</strong>
              <div style={{ color: "#CBD5E1", fontSize: 11, marginTop: 3 }}>
                Syncs in real time to Customer QR Menu &amp; POS ordering grid. Turning OFF hides image containers without deleting any stored image URLs.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={showImagesLocal}
              disabled={busy !== ""}
              onClick={() => void toggleShowMenuImages()}
              style={{
                ...buttonStyle,
                minWidth: 180,
                background: showImagesLocal ? C.green : C.cardAlt,
                borderColor: showImagesLocal ? C.green : C.line,
                color: "#fff",
                opacity: busy !== "" ? 0.65 : 1,
              }}
            >
              {busy === "show-menu-images" ? "Saving…" : `Show Menu Images · ${showImagesLocal ? "ON" : "OFF"}`}
            </button>
          </div>
        </section>

        <section style={{ ...cardStyle, display: "grid", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <div>
              <strong style={{ color: "#F8FAFC", fontSize: 14 }}>Customer App Controls (Live)</strong>
              <div style={{ color: "#CBD5E1", fontSize: 11, marginTop: 3 }}>
                Har customer app feature yahan se turant ON / OFF karein. Changes live Customer QR Menu &amp; Web App par sync hote hain.
              </div>
            </div>
            <button
              type="button"
              disabled={busy !== ""}
              onClick={() => void resetAllCustomerFeaturesOn()}
              style={{ ...buttonStyle, background: C.cardAlt, borderColor: C.line, color: "#F8FAFC", fontSize: 12 }}
            >
              {busy === "cust-cfg:all" ? "Saving…" : "Turn All ON"}
            </button>
          </div>
          {CUSTOMER_APP_CONTROL_GROUPS.map((group) => (
            <div key={group.title} style={{ display: "grid", gap: 8 }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: "#94A3B8" }}>
                {group.title}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fill, minmax(260px, 1fr))", gap: 8 }}>
                {group.items.map((ctrl) => {
                  const enabled = customerConfigLocal[ctrl.key] !== false;
                  const savingThis = busy === `cust-cfg:${ctrl.key}`;
                  const canEdit = EDITABLE_CUSTOMER_CONTROL_KEYS.has(ctrl.key);
                  return (
                    <div
                      key={ctrl.key}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        textAlign: "left",
                        padding: "10px 12px",
                        borderRadius: 12,
                        border: `1px solid ${enabled ? C.green : C.line}`,
                        background: enabled ? "rgba(22, 163, 74, 0.14)" : C.cardAlt,
                        color: "#F8FAFC",
                        opacity: busy !== "" && !savingThis ? 0.68 : 1,
                        fontFamily: "inherit",
                      }}
                    >
                      <span style={{ minWidth: 0, flex: 1 }}>
                        <strong style={{ display: "block", fontSize: 12.5, color: "#F8FAFC" }}>{ctrl.label}</strong>
                        <span style={{ display: "block", fontSize: 11, color: "#CBD5E1", marginTop: 2 }}>{ctrl.desc}</span>
                      </span>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                        {canEdit && (
                          <button
                            type="button"
                            disabled={busy !== ""}
                            aria-label={`Edit ${ctrl.label}`}
                            onClick={() => setEditingControl(ctrl)}
                            style={{
                              padding: "5px 9px",
                              borderRadius: 999,
                              border: `1px solid ${C.line}`,
                              background: "#1E293B",
                              color: "#F8FAFC",
                              fontSize: 11,
                              fontWeight: 700,
                              cursor: busy !== "" ? "wait" : "pointer",
                              fontFamily: "inherit",
                            }}
                          >
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          aria-label={`${ctrl.label} ${enabled ? "ON" : "OFF"}`}
                          disabled={busy !== ""}
                          onClick={() => void toggleCustomerFeature(ctrl.key, ctrl.label)}
                          style={{
                            flexShrink: 0,
                            padding: "5px 10px",
                            border: 0,
                            borderRadius: 999,
                            fontSize: 11,
                            fontWeight: 800,
                            background: enabled ? C.green : "#334155",
                            color: "#fff",
                            cursor: busy !== "" ? "wait" : "pointer",
                            fontFamily: "inherit",
                          }}
                        >
                          {savingThis ? "…" : enabled ? "ON" : "OFF"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </section>

        <section style={{ ...cardStyle, display: "grid", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <div>
              <strong style={{ color: "#F8FAFC", fontSize: 14 }}>Parcel Pricing</strong>
              <div style={{ color: "#CBD5E1", fontSize: 11, marginTop: 3 }}>Optional markup for Take Away orders only.</div>
            </div>
            <button type="button" aria-pressed={parcelMarkupDraftEnabled} onClick={() => setParcelMarkupDraftEnabled(value => !value)} style={{ ...buttonStyle, background: parcelMarkupDraftEnabled ? C.green : C.cardAlt, borderColor: parcelMarkupDraftEnabled ? C.green : C.line }}>
              Parcel / Take Away Markup · {parcelMarkupDraftEnabled ? "ON" : "OFF"}
            </button>
          </div>
          <div style={{ display: "flex", alignItems: "end", gap: 10, flexWrap: "wrap" }}>
            <label style={{ ...labelStyle, width: 140, color: "#CBD5E1" }}>
              Markup %
              <input aria-label="Parcel markup percent" type="number" min="0" max="100" step="0.1" value={parcelMarkupDraftPercent} onChange={event => setParcelMarkupDraftPercent(event.target.value)} style={inputStyle} />
            </label>
            <div style={{ color: "#CBD5E1", fontSize: 12, padding: "9px 0" }}>
              Live example: <strong style={{ color: "#F8FAFC" }}>₹120 → ₹{Math.round(120 * (1 + (parcelMarkupDraftEnabled ? Number(parcelMarkupDraftPercent) || 0 : 0) / 100))}</strong>{parcelMarkupDraftEnabled && Number(parcelMarkupDraftPercent) > 0 ? " when ON" : " (markup off)"}
            </div>
            <button type="button" disabled={busy !== ""} onClick={() => void saveParcelPricing()} style={{ ...buttonStyle, background: C.gold, color: "#fff", opacity: busy !== "" ? 0.6 : 1 }}>
              {busy === "parcel-pricing" ? "Saving…" : "Save"}
            </button>
          </div>
        </section>

        <section style={{ ...cardStyle, display: "grid", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <div>
              <strong style={{ color: "#F8FAFC", fontSize: 14 }}>Cabin Pricing</strong>
              <div style={{ color: "#CBD5E1", fontSize: 11, marginTop: 3 }}>Applies only to dine-in orders from the four selected cabin tables. Prices round to the nearest ₹5.</div>
            </div>
            <button type="button" aria-pressed={cabinPricingDraft.enabled} onClick={() => setCabinPricingDraft((current) => ({ ...current, enabled: !current.enabled }))} style={{ ...buttonStyle, background: cabinPricingDraft.enabled ? C.green : C.cardAlt, borderColor: cabinPricingDraft.enabled ? C.green : C.line }}>
              Cabin Pricing · {cabinPricingDraft.enabled ? "ON" : "OFF"}
            </button>
          </div>
          <div>
            <div style={{ color: "#CBD5E1", fontSize: 11, fontWeight: 800, marginBottom: 7 }}>Select four cabin tables</div>
            <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
              {Array.from({ length: 20 }, (_, index) => index + 1).map((tableNumber) => {
                const selected = cabinPricingDraft.cabinTables.includes(tableNumber);
                return (
                  <button key={tableNumber} type="button" aria-pressed={selected} onClick={() => toggleCabinTable(tableNumber)} style={{ ...buttonStyle, minWidth: 68, background: selected ? C.gold : C.cardAlt, borderColor: selected ? C.gold : C.line, color: selected ? "#fff" : C.ink }}>
                    {selected ? "✓ " : ""}Table {tableNumber}
                  </button>
                );
              })}
            </div>
            <div style={{ color: "#CBD5E1", fontSize: 10, marginTop: 5 }}>{cabinPricingDraft.cabinTables.length}/4 selected</div>
          </div>
          <div style={{ display: "flex", alignItems: "end", gap: 8, flexWrap: "wrap" }}>
            <label style={{ ...labelStyle, width: 130, color: "#CBD5E1" }}>
              Adjustment
              <select aria-label="Cabin pricing adjustment direction" value={cabinPricingDraft.adjustmentDirection} onChange={(event) => setCabinPricingDraft((current) => ({ ...current, adjustmentDirection: event.target.value }))} style={inputStyle}>
                <option value="increase">Increase (+)</option>
                <option value="decrease">Decrease (−)</option>
              </select>
            </label>
            <label style={{ ...labelStyle, width: 140, color: "#CBD5E1" }}>
              Adjustment type
              <select aria-label="Cabin pricing adjustment type" value={cabinPricingDraft.adjustmentType} onChange={(event) => setCabinPricingDraft((current) => ({ ...current, adjustmentType: event.target.value }))} style={inputStyle}>
                <option value="percent">Percentage (%)</option>
                <option value="flat">Flat amount (₹ per item)</option>
              </select>
            </label>
            <label style={{ ...labelStyle, width: 130, color: "#CBD5E1" }}>
              Value {cabinPricingDraft.adjustmentType === "percent" ? "(%)" : "(₹)"}
              <input aria-label="Cabin pricing adjustment value" type="number" min="0" max={cabinPricingDraft.adjustmentType === "percent" ? "100" : undefined} step="0.1" value={cabinPricingDraft.value} onChange={(event) => setCabinPricingDraft((current) => ({ ...current, value: event.target.value }))} style={inputStyle} />
            </label>
            {(() => {
              const value = Math.max(0, Number(cabinPricingDraft.value) || 0);
              const adjustment = cabinPricingDraft.adjustmentType === "percent" ? 120 * value / 100 : value;
              const adjusted = cabinPricingDraft.adjustmentDirection === "decrease" ? 120 - adjustment : 120 + adjustment;
              const preview = cabinPricingDraft.enabled ? Math.max(0, Math.round(adjusted / 5) * 5) : 120;
              return <div style={{ color: "#CBD5E1", fontSize: 12, padding: "9px 0" }}>Live example: <strong style={{ color: "#F8FAFC" }}>₹120 → ₹{preview}</strong>{cabinPricingDraft.enabled ? " when ON" : " (pricing off)"}</div>;
            })()}
            <button type="button" disabled={busy !== ""} onClick={() => void saveCabinPricing()} style={{ ...buttonStyle, background: C.gold, color: "#fff", opacity: busy !== "" ? 0.6 : 1 }}>
              {busy === "cabin-pricing" ? "Saving…" : "Save"}
            </button>
          </div>
        </section>

        <form onSubmit={saveNewItem} style={{ ...cardStyle, display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "minmax(160px, 2fr) minmax(130px, 1.3fr) 120px minmax(120px, 1fr) auto", gap: 8, alignItems: "end" }}>
          <strong style={{ gridColumn: "1 / -1", color: C.ink, fontSize: 14 }}>Add Item</strong>
          <label style={labelStyle}>Dish name<input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} style={inputStyle} /></label>
          <label style={labelStyle}>Category<input required value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} list="menu-categories" style={inputStyle} /></label>
          <datalist id="menu-categories">{categoryOptions.map((value) => <option key={value} value={value} />)}</datalist>
          <label style={labelStyle}>Price (₹)<input required type="number" min="0.01" step="0.01" value={draft.price} onChange={(event) => setDraft({ ...draft, price: event.target.value })} style={inputStyle} /></label>
          <label style={labelStyle}>Food type<select value={draft.veg ? "veg" : "non-veg"} onChange={(event) => setDraft({ ...draft, veg: event.target.value === "veg" })} style={inputStyle}><option value="veg">Veg</option><option value="non-veg">Non-veg</option></select></label>
          <button type="submit" disabled={busy !== ""} style={{ ...buttonStyle, background: C.gold }}>{busy === "add" ? "Adding…" : "Add Item"}</button>
          <label style={{ display: "flex", alignItems: "center", gap: 7, color: C.gray, fontSize: 12, fontWeight: 800, gridColumn: "1 / -1" }}>
            <input type="checkbox" checked={!!draft.favorite} onChange={(event) => setDraft({ ...draft, favorite: event.target.checked })} />
            ⭐ Fast Moving favorite
          </label>
          <details style={{ gridColumn: "1 / -1", color: C.gray, fontSize: 12 }}>
            <summary style={{ cursor: "pointer", fontWeight: 800, padding: "5px 0" }}>Optional portion variants & add-ons</summary>
            <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
              <label style={labelStyle}>Portion variants · Name:price, comma-separated<input value={variantsText} onChange={(event) => setVariantsText(event.target.value)} placeholder="Quarter:80, Half:140, Full:260" style={inputStyle} /></label>
              <label style={labelStyle}>Dish add-ons · Name:price, comma-separated<input value={addonsText} onChange={(event) => setAddonsText(event.target.value)} placeholder="Extra Butter:15, Raita:30" style={inputStyle} /></label>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {COMMON_ADDON_PRESETS.map((preset) => (
                  <button key={preset.name} type="button" onClick={() => toggleAddonPreset(addonsText, setAddonsText, preset)} style={buttonStyle}>+ {preset.name} ₹{preset.price}</button>
                ))}
              </div>
            </div>
          </details>
        </form>

        <section style={{ ...cardStyle, display: "grid", gap: 10 }}>
          {/* Horizontal scrollable category filter bar */}
          <nav aria-label="Category filter bar" style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 4 }}>
            {categories.map((catName) => {
              const active = category === catName;
              const count = categoryCounts[catName] ?? 0;
              return (
                <button
                  key={catName}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategory(catName)}
                  style={{
                    ...buttonStyle,
                    minHeight: 32,
                    padding: "5px 11px",
                    borderRadius: 999,
                    fontSize: 11,
                    whiteSpace: "nowrap",
                    background: active ? C.gold : "#101827",
                    borderColor: active ? C.gold : "#30394c",
                    color: active ? "#111827" : "#E2E8F0",
                  }}
                >
                  {catName} <span style={{ opacity: 0.78 }}>({count})</span>
                </button>
              );
            })}
          </nav>

          {/* Search + combined filter chips */}
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "minmax(220px, 1fr) auto", gap: 8, alignItems: "center" }}>
            <input aria-label="Search dishes" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search dish name…" style={inputStyle} />
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <button
                type="button"
                aria-pressed={dietFilter === "all" && statusFilter === "all" && !favoritesOnly}
                onClick={() => { setDietFilter("all"); setStatusFilter("all"); setFavoritesOnly(false); }}
                style={{
                  ...buttonStyle,
                  minHeight: 30,
                  padding: "4px 10px",
                  borderRadius: 999,
                  fontSize: 11,
                  background: dietFilter === "all" && statusFilter === "all" && !favoritesOnly ? C.gold : "#101827",
                  borderColor: dietFilter === "all" && statusFilter === "all" && !favoritesOnly ? C.gold : "#30394c",
                  color: dietFilter === "all" && statusFilter === "all" && !favoritesOnly ? "#111827" : "#E2E8F0",
                }}
              >
                All
              </button>
              <button
                type="button"
                aria-pressed={dietFilter === "veg"}
                onClick={() => setDietFilter((current) => (current === "veg" ? "all" : "veg"))}
                style={{
                  ...buttonStyle,
                  minHeight: 30,
                  padding: "4px 10px",
                  borderRadius: 999,
                  fontSize: 11,
                  background: dietFilter === "veg" ? "#14532D" : "#101827",
                  borderColor: dietFilter === "veg" ? "#22C55E" : "#30394c",
                  color: dietFilter === "veg" ? "#DCFCE7" : "#E2E8F0",
                }}
              >
                🟢 Veg
              </button>
              <button
                type="button"
                aria-pressed={dietFilter === "non-veg"}
                onClick={() => setDietFilter((current) => (current === "non-veg" ? "all" : "non-veg"))}
                style={{
                  ...buttonStyle,
                  minHeight: 30,
                  padding: "4px 10px",
                  borderRadius: 999,
                  fontSize: 11,
                  background: dietFilter === "non-veg" ? "#7F1D1D" : "#101827",
                  borderColor: dietFilter === "non-veg" ? "#EF4444" : "#30394c",
                  color: dietFilter === "non-veg" ? "#FEE2E2" : "#E2E8F0",
                }}
              >
                🔴 Non-Veg
              </button>
              <button
                type="button"
                aria-pressed={statusFilter === "available"}
                onClick={() => setStatusFilter((current) => (current === "available" ? "all" : "available"))}
                style={{
                  ...buttonStyle,
                  minHeight: 30,
                  padding: "4px 10px",
                  borderRadius: 999,
                  fontSize: 11,
                  background: statusFilter === "available" ? "#166534" : "#101827",
                  borderColor: statusFilter === "available" ? "#4ADE80" : "#30394c",
                  color: statusFilter === "available" ? "#DCFCE7" : "#E2E8F0",
                }}
              >
                Available
              </button>
              <button
                type="button"
                aria-pressed={statusFilter === "out"}
                onClick={() => setStatusFilter((current) => (current === "out" ? "all" : "out"))}
                style={{
                  ...buttonStyle,
                  minHeight: 30,
                  padding: "4px 10px",
                  borderRadius: 999,
                  fontSize: 11,
                  background: statusFilter === "out" ? "#7C2D12" : "#101827",
                  borderColor: statusFilter === "out" ? "#FB923C" : "#30394c",
                  color: statusFilter === "out" ? "#FFEDD5" : "#E2E8F0",
                }}
              >
                Out of Stock
              </button>
              <button
                type="button"
                aria-pressed={favoritesOnly}
                onClick={() => setFavoritesOnly((current) => !current)}
                style={{
                  ...buttonStyle,
                  minHeight: 30,
                  padding: "4px 10px",
                  borderRadius: 999,
                  fontSize: 11,
                  background: favoritesOnly ? "#713F12" : "#101827",
                  borderColor: favoritesOnly ? "#FACC15" : "#30394c",
                  color: favoritesOnly ? "#FEF08A" : "#E2E8F0",
                }}
              >
                ⭐ Favorites / Fast-Moving
              </button>
            </div>
          </div>

          {/* Selection & accordion controls */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", color: C.gray, fontSize: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 7, fontWeight: 800, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  disabled={!filteredMenu.length || busy !== ""}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    setSelectedIds((previous) => {
                      const updated = new Set(previous);
                      filteredMenu.forEach((item) => (checked ? updated.add(item.id) : updated.delete(item.id)));
                      return updated;
                    });
                  }}
                />
                Select All (in filter)
              </label>
              <span>{filteredMenu.length} shown · {groupedFilteredCategories.length} categories · {selectedCount} selected</span>
            </div>
            {groupedFilteredCategories.length > 1 && (
              <div style={{ display: "flex", gap: 6 }}>
                <button type="button" onClick={() => setCollapsedCategories(new Set())} style={{ ...buttonStyle, minHeight: 28, padding: "3px 9px", fontSize: 10 }}>Expand All</button>
                <button type="button" onClick={() => setCollapsedCategories(new Set(groupedFilteredCategories.map((group) => group.name)))} style={{ ...buttonStyle, minHeight: 28, padding: "3px 9px", fontSize: 10 }}>Collapse All</button>
              </div>
            )}
          </div>

          {/* Sticky contextual Bulk Item Action Bar */}
          {selectedCount > 0 && (
            <div
              role="region"
              aria-label="Bulk actions for selected items"
              style={{
                position: "sticky",
                top: 6,
                zIndex: 40,
                display: "flex",
                alignItems: "center",
                gap: 7,
                flexWrap: "wrap",
                padding: "9px 11px",
                borderRadius: 10,
                border: "1px solid #F97316",
                background: "#1E293B",
                boxShadow: "0 10px 26px rgba(0,0,0,0.45)",
              }}
            >
              <strong style={{ color: "#FDBA74", fontSize: 12 }}>{selectedCount} selected</strong>
              <button
                type="button"
                disabled={busy !== ""}
                onClick={() => setSelectedIds((previous) => {
                  const next = new Set(previous);
                  filteredMenu.forEach((item) => next.add(item.id));
                  return next;
                })}
                style={{ ...buttonStyle, minHeight: 30, padding: "4px 9px", fontSize: 11 }}
              >
                Select All (in filter)
              </button>
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <select
                  aria-label="Move selected items to category"
                  value={bulkMoveCategory}
                  onChange={(event) => setBulkMoveCategory(event.target.value)}
                  style={{ ...inputStyle, width: 165, padding: "5px 8px", fontSize: 11 }}
                >
                  <option value="">Move to Category…</option>
                  {categoryOptions.map((optionCategory) => (
                    <option key={optionCategory} value={optionCategory}>{optionCategory}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!bulkMoveCategory || busy !== ""}
                  onClick={() => void bulkMoveToCategory()}
                  style={{ ...buttonStyle, minHeight: 30, padding: "4px 9px", fontSize: 11, opacity: !bulkMoveCategory || busy !== "" ? 0.55 : 1 }}
                >
                  Move
                </button>
              </div>
              <button type="button" disabled={busy !== ""} onClick={() => void bulkSetAvailability(true)} style={{ ...buttonStyle, minHeight: 30, padding: "4px 9px", fontSize: 11, borderColor: C.green, color: "#86EFAC" }}>Mark Available</button>
              <button type="button" disabled={busy !== ""} onClick={() => void bulkSetAvailability(false)} style={{ ...buttonStyle, minHeight: 30, padding: "4px 9px", fontSize: 11, borderColor: "#FB923C", color: "#FED7AA" }}>Mark Unavailable</button>
              <button type="button" disabled={busy !== ""} onClick={() => void bulkToggleFavorites()} style={{ ...buttonStyle, minHeight: 30, padding: "4px 9px", fontSize: 11, borderColor: "#FACC15", color: "#FEF08A" }}>⭐ Toggle Fast-Moving</button>
              <button type="button" disabled={busy !== ""} onClick={() => void deleteSelected()} style={{ ...buttonStyle, minHeight: 30, padding: "4px 9px", fontSize: 11, background: C.red, borderColor: C.red, color: "#fff" }}>
                {busy === "delete-selected" ? "Deleting…" : `Delete Selected (${selectedCount})`}
              </button>
              <button type="button" disabled={busy !== ""} onClick={() => setSelectedIds(new Set())} style={{ ...buttonStyle, minHeight: 30, padding: "4px 9px", fontSize: 11, borderColor: "#64748B", color: "#CBD5E1" }}>Clear</button>
            </div>
          )}

          {/* Collapsible Category Accordions */}
          <div style={{ display: "grid", gap: 10 }}>
            {groupedFilteredCategories.map((group) => {
              const forceOpen = Boolean(search.trim()) || category !== "All";
              const isOpen = forceOpen || !collapsedCategories.has(group.name);
              return (
                <div key={group.name} style={{ border: `1px solid ${C.line}`, borderRadius: 11, overflow: "hidden", background: "#0F172A" }}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggleCategoryAccordion(group.name)}
                    style={{
                      width: "100%",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      padding: "10px 12px",
                      border: 0,
                      background: "#1E293B",
                      color: "#F8FAFC",
                      font: "inherit",
                      fontSize: 13,
                      fontWeight: 800,
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                      <span aria-hidden="true" style={{ fontSize: 11, color: "#94A3B8" }}>{isOpen ? "▼" : "▸"}</span>
                      {(() => {
                        const meta = resolveCategoryMeta(group.name, categoryMeta);
                        return categoryMeta[group.name] ? (
                          <span aria-hidden="true" style={{ width: 20, height: 20, borderRadius: 6, background: meta.color, display: "inline-grid", placeItems: "center", fontSize: 11 }}>{meta.icon}</span>
                        ) : null;
                      })()}
                      <span style={{ overflowWrap: "anywhere" }}>{group.name}</span>
                      <span style={{ padding: "2px 8px", borderRadius: 999, background: "#0F172A", border: "1px solid #334155", color: "#FDBA74", fontSize: 10, fontWeight: 800 }}>
                        {group.items.length}
                      </span>
                    </span>
                    <span style={{ fontSize: 11, color: "#94A3B8", fontWeight: 600 }}>{isOpen ? "Hide" : "Show"}</span>
                  </button>
                  {isOpen && (
                    <div style={{ display: "grid", gap: 7, padding: 8 }}>
                      {group.items.map((item) => {
                        const isVegItem = getItemDietTag(item) === "veg";
                        const diet = isVegItem ? "Veg" : "Non-veg";
                        const locked = busy !== "";
                        const isFav = item.favorite === true;
                        return (
                          <article key={item.id} style={{ display: "grid", gridTemplateColumns: isMobile ? "auto minmax(0, 1fr)" : "auto minmax(0, 1fr) auto", gap: 9, alignItems: "center", padding: 10, border: `1px solid ${C.line}`, borderRadius: 9, background: C.bg }}>
                            <input
                              type="checkbox"
                              aria-label={`Select ${item.name}`}
                              checked={selectedIds.has(item.id)}
                              disabled={locked}
                              onChange={(event) => {
                                const checked = event.currentTarget.checked;
                                setSelectedIds((previous) => {
                                  const updated = new Set(previous);
                                  if (checked) updated.add(item.id);
                                  else updated.delete(item.id);
                                  return updated;
                                });
                              }}
                            />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                <button
                                  type="button"
                                  disabled={locked}
                                  aria-pressed={isFav}
                                  aria-label={isFav ? `Remove ${item.name} from Fast-Moving Favorites` : `Pin ${item.name} as Fast-Moving Favorite`}
                                  title={isFav ? "Pinned in Fast-Moving Favorites (tap to remove)" : "Pin to Fast-Moving Favorites on billing screen"}
                                  onClick={() => void toggleFavorite(item)}
                                  style={{
                                    border: "none",
                                    background: "transparent",
                                    padding: 0,
                                    fontSize: 17,
                                    lineHeight: 1,
                                    color: isFav ? "#FACC15" : "#64748B",
                                    cursor: locked ? "wait" : "pointer",
                                    flexShrink: 0,
                                  }}
                                >
                                  {isFav ? "★" : "☆"}
                                </button>
                                <strong style={{ display: "block", overflowWrap: "anywhere", color: C.ink }}>{item.name || "Unnamed dish"}</strong>
                              </div>
                              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4, color: C.gray, fontSize: 11, alignItems: "center" }}>
                                <span>{item.category || "Uncategorized"}</span>
                                {item.categoryOverride === true && (
                                  <span style={{ padding: "1px 6px", borderRadius: 999, border: "1px solid #60A5FA", color: "#93C5FD", fontSize: 10, fontWeight: 700 }}>Manual</span>
                                )}
                                <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: isVegItem ? "#86EFAC" : "#FCA5A5", fontWeight: 700 }}>
                                  <span role="img" aria-label={diet} style={{ width: 12, height: 12, border: `1.5px solid ${isVegItem ? "#22C55E" : "#EF4444"}`, borderRadius: 2, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                                    <span style={{ width: 6, height: 6, borderRadius: "50%", background: isVegItem ? "#22C55E" : "#EF4444" }} />
                                  </span>
                                  {diet}
                                </span>
                                <strong style={{ color: C.gold }}>₹{Number(item.price || 0).toFixed(2)}</strong>
                              </div>
                            </div>
                            <div style={{ display: "flex", gridColumn: isMobile ? "2" : "auto", gap: 5, flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center" }}>
                              <select
                                aria-label={`Category override for ${item.name}`}
                                value={item.category || ""}
                                disabled={locked || busy !== ""}
                                onChange={(event) => void overrideItemCategory(item, event.target.value)}
                                style={{ ...inputStyle, width: isMobile ? "100%" : 170, padding: "6px 8px", fontSize: 11 }}
                              >
                                {!item.category && <option value="">Select category…</option>}
                                {categoryOptions.map((optionCategory) => (
                                  <option key={optionCategory} value={optionCategory}>{optionCategory}</option>
                                ))}
                              </select>
                              <button type="button" disabled={locked || busy !== ""} aria-pressed={item.available !== false} onClick={() => void toggleAvailability(item)} style={{ ...buttonStyle, borderColor: item.available === false ? C.red : C.green, color: item.available === false ? "#FCA5A5" : "#86EFAC" }}>
                                {busy === `availability-${item.id}` ? "Saving…" : item.available === false ? "Unavailable" : "Available"}
                              </button>
                              <button type="button" disabled={busy !== ""} onClick={() => {
                                setError("");
                                setEditing({
                                  ...item,
                                  originalCategory: item.category || "",
                                  price: String(item.price ?? ""),
                                  veg: item.veg !== false && item.isVeg !== false,
                                  favorite: item.favorite === true,
                                  variantsText: formatNamedPrices(item.variants),
                                  addonsText: formatNamedPrices(Object.fromEntries((Array.isArray(item.addons) ? item.addons : []).map((addon) => [addon.name, addon.price]))),
                                });
                              }} style={buttonStyle}>Edit</button>
                              <button type="button" disabled={busy !== ""} onClick={() => void removeItem(item)} style={{ ...buttonStyle, borderColor: C.red, color: "#FCA5A5" }}>{busy === `delete-${item.id}` ? "Removing…" : "Delete"}</button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {!filteredMenu.length && <div style={{ color: C.gray, fontSize: 12, padding: 12, textAlign: "center" }}>No menu items match this filter.</div>}
          </div>
        </section>

        {showDeleteAll && (
          <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && busy !== "delete-all") setShowDeleteAll(false); }} style={{ position: "fixed", inset: 0, zIndex: 3000, display: "grid", placeItems: "center", padding: 12, background: "rgba(0,0,0,.82)" }}>
            <section role="dialog" aria-modal="true" aria-labelledby="menu-delete-all-title" style={{ ...cardStyle, width: "min(480px, 100%)", display: "grid", gap: 12, boxSizing: "border-box" }}>
              <h3 id="menu-delete-all-title" style={{ margin: 0, color: "#FCA5A5" }}>Delete All Menu?</h3>
              <p style={{ margin: 0, color: C.gray, fontSize: 13 }}>
                This will remove all {menu.length} menu item{menu.length === 1 ? "" : "s"} from the POS menu. Download a backup first if you may need these entries later.
              </p>
              <button type="button" disabled={busy !== "" || menu.length === 0} onClick={downloadMenuBackup} style={{ ...buttonStyle, justifySelf: "start" }}>Download Backup CSV</button>
              <label style={labelStyle}>
                Type DELETE to enable the destructive action
                <input autoComplete="off" value={deleteAllConfirmation} onChange={(event) => setDeleteAllConfirmation(event.target.value)} style={inputStyle} />
              </label>
              {busy === "delete-all" && <div role="status" style={{ color: "#FCA5A5", fontSize: 12 }}>Deleting menu items…</div>}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" disabled={deleteAllConfirmation !== "DELETE" || busy !== "" || menu.length === 0} onClick={() => void deleteAllMenu()} style={{ ...buttonStyle, background: C.red, borderColor: C.red, color: "#fff", opacity: deleteAllConfirmation === "DELETE" && !busy ? 1 : 0.55 }}>
                  {busy === "delete-all" ? "Deleting…" : `Delete All ${menu.length} Items`}
                </button>
                <button type="button" disabled={busy === "delete-all"} onClick={() => setShowDeleteAll(false)} style={buttonStyle}>Cancel</button>
              </div>
            </section>
          </div>
        )}

        {editing && (
          <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setEditing(null); }} style={{ position: "fixed", inset: 0, zIndex: 3000, display: "grid", placeItems: "center", padding: 12, background: "rgba(0,0,0,.78)" }}>
            <form role="dialog" aria-modal="true" aria-labelledby="menu-edit-title" onSubmit={saveEdit} style={{ ...cardStyle, width: "min(480px, 100%)", maxHeight: "90vh", overflowY: "auto", display: "grid", gap: 10, boxSizing: "border-box" }}>
              <h3 id="menu-edit-title" style={{ margin: 0, color: C.ink }}>Edit menu item</h3>
              <label style={labelStyle}>Dish name<input required value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} style={inputStyle} /></label>
              <label style={labelStyle}>Category<input required list="menu-categories" value={editing.category || ""} onChange={(event) => setEditing({ ...editing, category: event.target.value })} style={inputStyle} /></label>
              <label style={labelStyle}>Price (₹)<input required type="number" min="0.01" step="0.01" value={editing.price} onChange={(event) => setEditing({ ...editing, price: event.target.value })} style={inputStyle} /></label>
              <label style={labelStyle}>Food type<select value={editing.veg ? "veg" : "non-veg"} onChange={(event) => setEditing({ ...editing, veg: event.target.value === "veg" })} style={inputStyle}><option value="veg">Veg</option><option value="non-veg">Non-veg</option></select></label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, color: C.gray, fontSize: 12, fontWeight: 800 }}>
                <input type="checkbox" checked={editing.available !== false} onChange={(event) => setEditing({ ...editing, available: event.target.checked })} />
                Available
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, color: C.gray, fontSize: 12, fontWeight: 800 }}>
                <input type="checkbox" checked={editing.favorite === true} onChange={(event) => setEditing({ ...editing, favorite: event.target.checked })} />
                ⭐ Fast Moving favorite
              </label>
              <label style={labelStyle}>Portion variants · Name:price, comma-separated<input value={editing.variantsText || ""} onChange={(event) => setEditing({ ...editing, variantsText: event.target.value })} placeholder="Quarter:80, Half:140, Full:260" style={inputStyle} /></label>
              <label style={labelStyle}>Dish add-ons · Name:price, comma-separated<input value={editing.addonsText || ""} onChange={(event) => setEditing({ ...editing, addonsText: event.target.value })} placeholder="Extra Butter:15, Raita:30" style={inputStyle} /></label>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {COMMON_ADDON_PRESETS.map((preset) => (
                  <button key={preset.name} type="button" onClick={() => setEditing((current) => ({ ...current, addonsText: (() => {
                    const entries = String(current.addonsText || "").split(",").map((entry) => entry.trim()).filter(Boolean);
                    const index = entries.findIndex((entry) => entry.slice(0, entry.lastIndexOf(":")).trim().toLowerCase() === preset.name.toLowerCase());
                    if (index >= 0) entries.splice(index, 1);
                    else entries.push(`${preset.name}:${preset.price}`);
                    return entries.join(", ");
                  })() }))} style={buttonStyle}>+ {preset.name} ₹{preset.price}</button>
                ))}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="submit" disabled={busy !== ""} style={{ ...buttonStyle, background: C.gold }}>{busy === `edit-${editing.id}` ? "Saving…" : "Save changes"}</button>
                <button type="button" disabled={busy !== ""} onClick={() => setEditing(null)} style={buttonStyle}>Cancel</button>
              </div>
            </form>
          </div>
        )}

        {pendingCategoryMigration && (
          <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && busy !== "category-migration") setPendingCategoryMigration(null); }} style={{ position: "fixed", inset: 0, zIndex: 3000, display: "grid", placeItems: "center", padding: 12, background: "rgba(0,0,0,.78)" }}>
            <section role="dialog" aria-modal="true" aria-labelledby="menu-category-migration-title" style={{ ...cardStyle, width: "min(680px, 100%)", maxHeight: "88vh", overflowY: "auto", display: "grid", gap: 12, boxSizing: "border-box" }}>
              <div>
                <h3 id="menu-category-migration-title" style={{ margin: 0, color: C.ink }}>Preview Category Organization</h3>
                <p style={{ margin: "6px 0 0", color: "#CBD5E1", fontSize: 12 }}>
                  {pendingCategoryMigration.total} total items · <strong style={{ color: "#86EFAC" }}>{pendingCategoryMigration.changes.length} to update</strong> · {pendingCategoryMigration.unchanged.length} kept unchanged · {pendingCategoryMigration.locked.length} manually locked.
                </p>
                <p style={{ margin: "4px 0 0", color: "#93C5FD", fontSize: 11 }}>
                  Safe preview: IDs, prices, variants, tax/GST fields, image, and imageUrl are never modified or deleted. Unmatched items keep their existing category.
                </p>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {sortCategoriesByOrder(Object.keys(pendingCategoryMigration.countsByTarget)).map((cat) => {
                  const pdfIndex = STRUCTURED_CATEGORIES.indexOf(cat);
                  return (
                    <span key={cat} style={{ padding: "3px 8px", borderRadius: 999, border: `1px solid ${C.line}`, background: "#101827", color: "#E2E8F0", fontSize: 11 }}>
                      {pdfIndex >= 0 ? `${pdfIndex + 1}. ` : ""}{cat}: <strong>{pendingCategoryMigration.countsByTarget[cat]}</strong>
                    </span>
                  );
                })}
              </div>
              {pendingCategoryMigration.changes.length > 0 ? (
                <div style={{ display: "grid", gap: 4, maxHeight: 320, overflowY: "auto", border: `1px solid ${C.line}`, borderRadius: 8, padding: 8, background: "#0F172A" }}>
                  {pendingCategoryMigration.changes.map((entry) => (
                    <div key={entry.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "6px 4px", borderBottom: `1px solid ${C.line}`, fontSize: 12 }}>
                      <strong style={{ color: "#F8FAFC", minWidth: 0, overflowWrap: "anywhere" }}>{entry.name}</strong>
                      <span style={{ color: "#CBD5E1", whiteSpace: "nowrap", fontSize: 11 }}>
                        <span style={{ color: "#FCA5A5" }}>{entry.fromCategory}</span> → <strong style={{ color: "#86EFAC" }}>{entry.toCategory}</strong>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ color: "#86EFAC", fontSize: 12, padding: 12, border: `1px solid ${C.line}`, borderRadius: 8, background: "#0F172A" }}>
                  All matching items are already organized in the structured categories. Nothing needs to be updated.
                </div>
              )}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  disabled={busy !== "" || pendingCategoryMigration.changes.length === 0}
                  onClick={() => void confirmCategoryMigration()}
                  style={{ ...buttonStyle, background: C.green, borderColor: C.green, color: "#fff", opacity: busy !== "" || pendingCategoryMigration.changes.length === 0 ? 0.55 : 1 }}
                >
                  {busy === "category-migration" ? "Applying…" : `Confirm & Apply (${pendingCategoryMigration.changes.length})`}
                </button>
                <button type="button" disabled={busy === "category-migration"} onClick={() => setPendingCategoryMigration(null)} style={buttonStyle}>Cancel</button>
              </div>
            </section>
          </div>
        )}

        {cleanupReview && (
          <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setCleanupReview(null); }} style={{ position: "fixed", inset: 0, zIndex: 3000, display: "grid", placeItems: "center", padding: 12, background: "rgba(0,0,0,.8)" }}>
            <section role="dialog" aria-modal="true" aria-labelledby="menu-cleanup-review-title" style={{ ...cardStyle, width: "min(760px, 100%)", maxHeight: "90vh", overflowY: "auto", display: "grid", gap: 14, boxSizing: "border-box" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                <div>
                  <h3 id="menu-cleanup-review-title" style={{ margin: 0, color: "#FDE68A" }}>Review Duplicates, Typos &amp; Prices</h3>
                  <p style={{ margin: "4px 0 0", color: "#CBD5E1", fontSize: 12 }}>
                    One-tap preview only — nothing is deleted or overwritten until you confirm each change.
                  </p>
                </div>
                <button type="button" disabled={busy !== ""} onClick={() => setCleanupReview(null)} style={buttonStyle}>Close</button>
              </div>

              <div style={{ display: "grid", gap: 8 }}>
                <strong style={{ color: "#F8FAFC", fontSize: 13 }}>Duplicates &amp; Split Entries ({cleanupReview.duplicates.length})</strong>
                {cleanupReview.duplicates.length === 0 ? (
                  <div style={{ color: "#86EFAC", fontSize: 12 }}>No duplicate or split dish names found.</div>
                ) : cleanupReview.duplicates.map((group) => (
                  <div key={group.key} style={{ border: `1px solid ${group.kind === "split" ? "#60A5FA" : "#F59E0B"}`, borderRadius: 9, padding: 10, background: "#0F172A", display: "grid", gap: 6 }}>
                    <div style={{ fontSize: 12, color: "#F8FAFC", fontWeight: 800 }}>
                      {group.displayName} <span style={{ color: group.kind === "split" ? "#93C5FD" : "#FCD34D", fontWeight: 600 }}>· {group.note}</span>
                    </div>
                    {group.items.map((entry) => (
                      <div key={entry.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "6px 8px", borderRadius: 7, background: "#1E293B", fontSize: 12 }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <span role="img" aria-label={entry.veg ? "Veg" : "Non-veg"} style={{ width: 11, height: 11, border: `1.5px solid ${entry.veg ? "#22C55E" : "#EF4444"}`, borderRadius: 2, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                            <span style={{ width: 5, height: 5, borderRadius: "50%", background: entry.veg ? "#22C55E" : "#EF4444" }} />
                          </span>
                          <strong>{entry.name}</strong>
                          <span style={{ color: "#CBD5E1" }}>{entry.category}{entry.portion ? ` · ${entry.portion}` : ""}</span>
                          <strong style={{ color: "#FDBA74" }}>₹{entry.price}</strong>
                        </span>
                        <button type="button" disabled={busy !== ""} onClick={() => void removeDuplicateItem(entry)} style={{ ...buttonStyle, padding: "4px 9px", fontSize: 11, borderColor: C.red, color: "#FCA5A5" }}>
                          {busy === `dup-remove-${entry.id}` ? "Removing…" : "Remove This Copy"}
                        </button>
                      </div>
                    ))}
                  </div>
                ))}
              </div>

              <div style={{ display: "grid", gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <strong style={{ color: "#F8FAFC", fontSize: 13 }}>Typo Fixes ({cleanupReview.typos.length})</strong>
                  {cleanupReview.typos.length > 0 && (
                    <button type="button" disabled={busy !== "" || selectedTypoIds.size === 0} onClick={() => void applySelectedTypoFixes()} style={{ ...buttonStyle, background: C.green, borderColor: C.green, color: "#fff" }}>
                      {busy === "typo-fixes" ? "Applying…" : `Apply Selected Fixes (${selectedTypoIds.size})`}
                    </button>
                  )}
                </div>
                {cleanupReview.typos.length === 0 ? (
                  <div style={{ color: "#86EFAC", fontSize: 12 }}>No known typos found ("Brust", "Kadhi", "Seek Kabab").</div>
                ) : cleanupReview.typos.map((entry) => (
                  <label key={entry.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 9px", borderRadius: 8, background: "#0F172A", border: `1px solid ${C.line}`, fontSize: 12, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={selectedTypoIds.has(entry.id)}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setSelectedTypoIds((prev) => {
                          const next = new Set(prev);
                          if (checked) next.add(entry.id);
                          else next.delete(entry.id);
                          return next;
                        });
                      }}
                    />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ color: "#FCA5A5", textDecoration: "line-through" }}>{entry.fromName}</span>
                      {" → "}
                      <strong style={{ color: "#86EFAC" }}>{entry.toName}</strong>
                      <span style={{ color: "#94A3B8", fontSize: 11 }}> · {entry.category} · ₹{entry.price}</span>
                    </span>
                  </label>
                ))}
              </div>

              <div style={{ display: "grid", gap: 8 }}>
                <strong style={{ color: "#F8FAFC", fontSize: 13 }}>Prices to Verify / Fix ({cleanupReview.priceReviews.length})</strong>
                {cleanupReview.priceReviews.length === 0 ? (
                  <div style={{ color: "#86EFAC", fontSize: 12 }}>No missing or flagged prices found.</div>
                ) : cleanupReview.priceReviews.map((entry) => (
                  <div key={entry.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "7px 9px", borderRadius: 8, background: "#0F172A", border: `1px solid ${C.line}`, fontSize: 12 }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <span role="img" aria-label={entry.veg ? "Veg" : "Non-veg"} style={{ width: 11, height: 11, border: `1.5px solid ${entry.veg ? "#22C55E" : "#EF4444"}`, borderRadius: 2, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                        <span style={{ width: 5, height: 5, borderRadius: "50%", background: entry.veg ? "#22C55E" : "#EF4444" }} />
                      </span>
                      <strong>{entry.name}</strong>
                      <span style={{ color: "#94A3B8", fontSize: 11 }}>{entry.category} · {entry.reason}</span>
                    </span>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <input
                        type="number"
                        min="1"
                        step="0.01"
                        aria-label={`Price for ${entry.name}`}
                        value={priceDrafts[entry.id] ?? ""}
                        onChange={(event) => setPriceDrafts((prev) => ({ ...prev, [entry.id]: event.target.value }))}
                        style={{ ...inputStyle, width: 92, padding: "5px 8px", fontSize: 12 }}
                      />
                      <button type="button" disabled={busy !== ""} onClick={() => void saveReviewedPrice(entry)} style={{ ...buttonStyle, padding: "5px 10px", fontSize: 11, borderColor: C.green, color: "#86EFAC" }}>
                        {busy === `price-${entry.id}` ? "Saving…" : "Save Price"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {pendingImport && (
          <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && busy !== "import") setPendingImport(null); }} style={{ position: "fixed", inset: 0, zIndex: 3000, display: "grid", placeItems: "center", padding: 12, background: "rgba(0,0,0,.78)" }}>
            <section role="dialog" aria-modal="true" aria-labelledby="menu-import-title" style={{ ...cardStyle, width: "min(620px, 100%)", maxHeight: "85vh", overflowY: "auto", boxSizing: "border-box" }}>
              <h3 id="menu-import-title" style={{ margin: 0, color: C.ink }}>Preview CSV import</h3>
              <p style={{ color: C.gray, fontSize: 12 }}>{pendingImport.fileName} · {pendingImport.items.length} unique rows · {pendingImport.added} new · {pendingImport.updated} upsert · {pendingImport.duplicates} duplicate CSV rows collapsed</p>
              <div style={{ display: "grid", gap: 5, maxHeight: 300, overflowY: "auto" }}>
                {pendingImport.items.slice(0, 100).map((item) => <div key={`${item.name}-${item.category}`} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "6px 0", borderBottom: `1px solid ${C.line}`, fontSize: 11 }}><span>{item.name} · {item.category} · {item.veg ? "Veg" : "Non-veg"}</span><strong>₹{item.price.toFixed(2)}</strong></div>)}
                {pendingImport.items.length > 100 && <div style={{ color: C.gray, fontSize: 11 }}>Showing first 100 rows; all {pendingImport.items.length} will be imported.</div>}
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                <button type="button" disabled={busy !== ""} onClick={() => void confirmImport()} style={{ ...buttonStyle, background: C.gold }}>{busy === "import" ? "Importing…" : "Confirm import"}</button>
                <button type="button" disabled={busy !== ""} onClick={() => setPendingImport(null)} style={buttonStyle}>Cancel</button>
              </div>
            </section>
          </div>
        )}
        {editingControl && (
          <CustomerControlEditModal
            control={editingControl}
            C={C}
            menu={menu}
            customerConfig={customerConfigLocal}
            onClose={() => setEditingControl(null)}
            onSaveConfig={async (patch, label) => {
              const ok = await saveCustomerConfigObject(
                { ...customerConfigLocal, ...patch },
                `${label} updated live on Customer App.`,
                `cust-edit:${editingControl.key}`,
              );
              if (ok) setEditingControl(null);
            }}
            onNotice={(msg) => setNotice(msg)}
          />
        )}
      </div>
    </FeatureErrorBoundary>
  );
}

function CustomerControlEditModal({ control, C = {}, menu = [], customerConfig, onClose, onSaveConfig, onNotice }) {
  const labelStyle = { display: "grid", gap: 5, color: C.gray || "#CBD5E1", fontSize: 11, fontWeight: 800 };
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState("");
  const [heroTitle, setHeroTitle] = useState(customerConfig.heroTitle || "");
  const [heroSubtitle, setHeroSubtitle] = useState(customerConfig.heroSubtitle || "");
  const [tipLabel, setTipLabel] = useState(customerConfig.tipLabel || "");
  const [tipAmountsText, setTipAmountsText] = useState((customerConfig.tipAmounts || [10, 20, 30, 50]).join(", "));
  const [coupons, setCoupons] = useState([]);
  const [newCoupon, setNewCoupon] = useState({ code: "", discount: "10", min: "0", endDate: "", firstOrderOnly: false });
  const [flashSale, setFlashSale] = useState([]);
  const [combos, setCombos] = useState([]);
  const [gallery, setGallery] = useState([]);
  const [newPhotoUrl, setNewPhotoUrl] = useState("");
  const [stampThreshold, setStampThreshold] = useState(String(DEFAULT_STAMP_REWARD_THRESHOLD));
  const [newFlashItemId, setNewFlashItemId] = useState("");

  useEffect(() => {
    let active = true;
    const loadData = async () => {
      if (["showHeroBanner", "showTipPills"].includes(control.key)) return;
      setLoading(true);
      setLocalError("");
      try {
        if (control.key === "showCoupons") {
          const snap = await getDoc(doc(db, "settings", "coupons"));
          if (active) setCoupons(snap.exists() && Array.isArray(snap.data().items) ? snap.data().items : []);
        } else if (control.key === "showFlashSale" || control.key === "showCombos") {
          const snap = await getDoc(doc(db, "settings", "promotions"));
          if (active) {
            const data = snap.exists() ? snap.data() : {};
            setFlashSale(Array.isArray(data.flashSale) ? data.flashSale : []);
            setCombos(Array.isArray(data.comboOffers) ? data.comboOffers : []);
          }
        } else if (control.key === "showGallery") {
          const snap = await getDoc(doc(db, "settings", "gallery"));
          if (active) setGallery(snap.exists() && Array.isArray(snap.data().images) ? snap.data().images : []);
        } else if (control.key === "showLoyaltyCard") {
          const snap = await getDoc(doc(db, "settings", "customerLoyalty"));
          if (active) {
            const threshold = normalizeStampRewardThreshold(
              snap.exists() ? snap.data().stampRewardThreshold : DEFAULT_STAMP_REWARD_THRESHOLD,
            );
            setStampThreshold(String(threshold));
          }
        }
      } catch (err) {
        if (active) setLocalError(err.message || "Could not load settings.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadData();
    return () => { active = false; };
  }, [control.key]);

  const handleSave = async () => {
    setSaving(true);
    setLocalError("");
    try {
      if (control.key === "showHeroBanner") {
        await onSaveConfig({ heroTitle: heroTitle.trim(), heroSubtitle: heroSubtitle.trim() }, "Hero Promo Banner");
      } else if (control.key === "showTipPills") {
        const cleaned = normalizeTipAmounts(tipAmountsText);
        await onSaveConfig({ tipLabel: tipLabel.trim(), tipAmounts: cleaned }, "Quick Tip Pills");
      } else if (control.key === "showCoupons") {
        await setDoc(doc(db, "settings", "coupons"), { items: coupons });
        onNotice("Coupons updated live on Customer App.");
        onClose();
      } else if (control.key === "showFlashSale" || control.key === "showCombos") {
        await setDoc(doc(db, "settings", "promotions"), { flashSale, comboOffers: combos }, { merge: true });
        onNotice(`${control.label} updated live on Customer App.`);
        onClose();
      } else if (control.key === "showGallery") {
        await setDoc(doc(db, "settings", "gallery"), { images: gallery });
        onNotice("Photo Gallery updated live on Customer App.");
        onClose();
      } else if (control.key === "showLoyaltyCard") {
        const threshold = normalizeStampRewardThreshold(stampThreshold);
        await setDoc(doc(db, "settings", "customerLoyalty"), { stampRewardThreshold: threshold, updatedAt: Date.now() }, { merge: true });
        onNotice(`Stamp reward limit saved (${threshold} stamps).`);
        onClose();
      }
    } catch (err) {
      setLocalError(err.message || "Could not save changes.");
    } finally {
      setSaving(false);
    }
  };

  const addCoupon = () => {
    const code = String(newCoupon.code || "").trim().toUpperCase();
    const discount = Math.min(100, Math.max(1, Number(newCoupon.discount) || 0));
    if (!code || !discount) {
      setLocalError("Enter a valid coupon code and discount %.");
      return;
    }
    setLocalError("");
    setCoupons((prev) => [
      ...prev,
      {
        id: `cpn_${Date.now()}`,
        code,
        discount,
        min: Math.max(0, Number(newCoupon.min) || 0),
        endDate: newCoupon.endDate || "",
        firstOrderOnly: Boolean(newCoupon.firstOrderOnly),
        active: true,
      },
    ]);
    setNewCoupon({ code: "", discount: "10", min: "0", endDate: "", firstOrderOnly: false });
  };

  const addFlashSaleItem = () => {
    const item = menu.find((entry) => entry.id === newFlashItemId);
    if (!item || flashSale.some((f) => f.id === item.id)) return;
    const basePrice = Number(item.price) || 0;
    setFlashSale((prev) => [
      ...prev,
      {
        id: item.id,
        name: item.name,
        originalPrice: basePrice,
        discountPrice: Math.max(1, Math.round(basePrice * 0.8)),
        stock: 10,
        active: true,
      },
    ]);
    setNewFlashItemId("");
  };

  return (
    <div
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1200,
        display: "grid",
        placeItems: "center",
        padding: 14,
        background: "rgba(0,0,0,0.72)",
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`Edit ${control.label}`}
        style={{
          width: "min(620px, 100%)",
          maxHeight: "88dvh",
          overflowY: "auto",
          display: "grid",
          gap: 14,
          padding: 18,
          borderRadius: 16,
          background: "#151B2B",
          border: `1px solid ${C.line || "#30394c"}`,
          color: "#F8FAFC",
          textAlign: "left",
        }}
      >
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
          <div>
            <div style={{ fontSize: 10, fontWeight: 800, color: "#F59E0B", letterSpacing: "0.1em", textTransform: "uppercase" }}>Edit Customer Control</div>
            <h3 style={{ margin: "2px 0 0", fontSize: 17, color: "#fff" }}>{control.label}</h3>
            <div style={{ fontSize: 11.5, color: "#94A3B8", marginTop: 2 }}>{control.desc}</div>
          </div>
          <button type="button" aria-label="Close edit modal" onClick={onClose} style={{ ...buttonStyle, padding: "5px 10px" }}>×</button>
        </header>

        {localError && (
          <div role="alert" style={{ padding: 10, borderRadius: 8, background: "#451A1A", color: "#FCA5A5", fontSize: 12 }}>{localError}</div>
        )}
        {loading && <div style={{ color: "#94A3B8", fontSize: 12 }}>Loading current settings…</div>}

        {!loading && control.key === "showHeroBanner" && (
          <div style={{ display: "grid", gap: 10 }}>
            <label style={{ ...labelStyle, color: "#CBD5E1" }}>
              Banner Heading (blank = default restaurant name)
              <input value={heroTitle} maxLength={80} placeholder="Eat & Park Restaurant" onChange={(e) => setHeroTitle(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ ...labelStyle, color: "#CBD5E1" }}>
              Banner Subtitle (blank = default opening hours)
              <input value={heroSubtitle} maxLength={140} placeholder="Freshly cooked to order · Open till 10 PM" onChange={(e) => setHeroSubtitle(e.target.value)} style={inputStyle} />
            </label>
            <div style={{ padding: 12, borderRadius: 12, background: "#EEF4FF", color: "#1C1C1C", border: "1px solid #D6E4FF" }}>
              <div style={{ fontSize: 10, fontWeight: 800, color: "#2563EB", textTransform: "uppercase" }}>Live Preview</div>
              <div style={{ fontSize: 16, fontWeight: 700, marginTop: 2 }}>{heroTitle.trim() || "Eat & Park Restaurant"}</div>
              <div style={{ fontSize: 11.5, color: "#4B5563", marginTop: 2 }}>{heroSubtitle.trim() || "Freshly cooked to order · Live hours"}</div>
            </div>
          </div>
        )}

        {!loading && control.key === "showTipPills" && (
          <div style={{ display: "grid", gap: 10 }}>
            <label style={{ ...labelStyle, color: "#CBD5E1" }}>
              Section Heading
              <input value={tipLabel} maxLength={80} placeholder="💛 Tip your server / rider" onChange={(e) => setTipLabel(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ ...labelStyle, color: "#CBD5E1" }}>
              Tip Amounts (₹, comma-separated, max 6)
              <input value={tipAmountsText} placeholder="10, 20, 30, 50" onChange={(e) => setTipAmountsText(e.target.value)} style={inputStyle} />
            </label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {normalizeTipAmounts(tipAmountsText).map((amt) => (
                <span key={amt} style={{ padding: "5px 12px", borderRadius: 999, background: "#1E293B", border: "1px solid #475569", fontSize: 12, fontWeight: 700 }}>₹{amt}</span>
              ))}
            </div>
          </div>
        )}

        {!loading && control.key === "showLoyaltyCard" && (
          <div style={{ display: "grid", gap: 10 }}>
            <label style={{ ...labelStyle, color: "#CBD5E1" }}>
              Stamps Needed for Free Reward (1–100)
              <input type="number" min="1" max="100" step="1" value={stampThreshold} onChange={(e) => setStampThreshold(e.target.value)} style={inputStyle} />
            </label>
            <div style={{ fontSize: 11.5, color: "#94A3B8" }}>
              Har WhatsApp bill par customer ko 1 stamp milta hai. {normalizeStampRewardThreshold(stampThreshold)} stamps par reward unlock ho jata hai.
            </div>
          </div>
        )}

        {!loading && control.key === "showCoupons" && (
          <div style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1.2fr 0.8fr 0.8fr auto", gap: 6, alignItems: "end" }}>
              <label style={{ ...labelStyle, color: "#CBD5E1" }}>Code<input value={newCoupon.code} placeholder="SAVE10" onChange={(e) => setNewCoupon((c) => ({ ...c, code: e.target.value.toUpperCase() }))} style={inputStyle} /></label>
              <label style={{ ...labelStyle, color: "#CBD5E1" }}>Off %<input type="number" min="1" max="100" value={newCoupon.discount} onChange={(e) => setNewCoupon((c) => ({ ...c, discount: e.target.value }))} style={inputStyle} /></label>
              <label style={{ ...labelStyle, color: "#CBD5E1" }}>Min ₹<input type="number" min="0" value={newCoupon.min} onChange={(e) => setNewCoupon((c) => ({ ...c, min: e.target.value }))} style={inputStyle} /></label>
              <button type="button" onClick={addCoupon} style={{ ...buttonStyle, background: C.gold, color: "#111", height: 38 }}>+ Add</button>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "#CBD5E1" }}>
              <input type="checkbox" checked={newCoupon.firstOrderOnly} onChange={(e) => setNewCoupon((c) => ({ ...c, firstOrderOnly: e.target.checked }))} /> First order only
            </label>
            <div style={{ display: "grid", gap: 6 }}>
              {coupons.length === 0 && <div style={{ color: "#94A3B8", fontSize: 12 }}>Abhi koi coupon nahi hai.</div>}
              {coupons.map((cpn, idx) => (
                <div key={cpn.id || `${cpn.code}-${idx}`} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "8px 10px", borderRadius: 10, background: "#0F172A", border: "1px solid #30394c" }}>
                  <div style={{ fontSize: 12 }}>
                    <strong style={{ color: "#FDE68A" }}>{cpn.code}</strong> · {cpn.discount}% OFF{Number(cpn.min) > 0 ? ` · Min ₹${cpn.min}` : ""}{cpn.firstOrderOnly ? " · 1st order" : ""}
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button type="button" onClick={() => setCoupons((list) => list.map((x, i) => i === idx ? { ...x, active: !x.active } : x))} style={{ ...buttonStyle, padding: "4px 9px", fontSize: 11, background: cpn.active ? C.green : "#334155", color: "#fff" }}>{cpn.active ? "ON" : "OFF"}</button>
                    <button type="button" onClick={() => setCoupons((list) => list.filter((_, i) => i !== idx))} style={{ ...buttonStyle, padding: "4px 9px", fontSize: 11, color: "#FCA5A5" }}>Delete</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {!loading && control.key === "showFlashSale" && (
          <div style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", gap: 6 }}>
              <select value={newFlashItemId} onChange={(e) => setNewFlashItemId(e.target.value)} style={{ ...inputStyle, flex: 1 }}>
                <option value="">Select menu item to add…</option>
                {menu.filter((m) => m.available !== false).map((m) => (
                  <option key={m.id} value={m.id}>{m.name} (₹{m.price})</option>
                ))}
              </select>
              <button type="button" onClick={addFlashSaleItem} style={{ ...buttonStyle, background: C.gold, color: "#111" }}>+ Add</button>
            </div>
            {flashSale.length === 0 && <div style={{ color: "#94A3B8", fontSize: 12 }}>No flash sale items configured.</div>}
            {flashSale.map((item, idx) => (
              <div key={`${item.id}-${idx}`} style={{ display: "grid", gridTemplateColumns: "1fr 90px 70px auto auto", gap: 6, alignItems: "center", padding: "8px 10px", borderRadius: 10, background: "#0F172A", border: "1px solid #30394c", fontSize: 12 }}>
                <strong>{item.name || item.id}</strong>
                <input type="number" min="0" aria-label={`Flash price for ${item.name}`} value={item.discountPrice ?? ""} onChange={(e) => setFlashSale((list) => list.map((x, i) => i === idx ? { ...x, discountPrice: Number(e.target.value) } : x))} style={{ ...inputStyle, padding: "5px 7px" }} />
                <input type="number" min="0" aria-label={`Flash stock for ${item.name}`} value={item.stock ?? ""} onChange={(e) => setFlashSale((list) => list.map((x, i) => i === idx ? { ...x, stock: Number(e.target.value) } : x))} style={{ ...inputStyle, padding: "5px 7px" }} />
                <button type="button" onClick={() => setFlashSale((list) => list.map((x, i) => i === idx ? { ...x, active: !x.active } : x))} style={{ ...buttonStyle, padding: "4px 8px", fontSize: 11, background: item.active ? C.green : "#334155", color: "#fff" }}>{item.active ? "ON" : "OFF"}</button>
                <button type="button" onClick={() => setFlashSale((list) => list.filter((_, i) => i !== idx))} style={{ ...buttonStyle, padding: "4px 8px", fontSize: 11, color: "#FCA5A5" }}>✕</button>
              </div>
            ))}
          </div>
        )}

        {!loading && control.key === "showCombos" && (
          <div style={{ display: "grid", gap: 8 }}>
            {combos.length === 0 && <div style={{ color: "#94A3B8", fontSize: 12 }}>No combos found. Add new combos from Admin → Promotions.</div>}
            {combos.map((combo, idx) => (
              <div key={combo.id || idx} style={{ display: "grid", gridTemplateColumns: "1fr 80px auto auto", gap: 6, alignItems: "center", padding: "8px 10px", borderRadius: 10, background: "#0F172A", border: "1px solid #30394c", fontSize: 12 }}>
                <input value={combo.name || ""} aria-label="Combo name" onChange={(e) => setCombos((list) => list.map((x, i) => i === idx ? { ...x, name: e.target.value } : x))} style={{ ...inputStyle, padding: "6px 8px" }} />
                <input type="number" min="0" max="90" aria-label="Combo discount percent" value={combo.discount ?? 0} onChange={(e) => {
                  const d = Number(e.target.value) || 0;
                  setCombos((list) => list.map((x, i) => i === idx ? { ...x, discount: d, finalPrice: Math.round((Number(x.totalPrice) || 0) * (1 - d / 100)) } : x));
                }} style={{ ...inputStyle, padding: "6px 8px" }} />
                <button type="button" onClick={() => setCombos((list) => list.map((x, i) => i === idx ? { ...x, active: !x.active } : x))} style={{ ...buttonStyle, padding: "5px 9px", fontSize: 11, background: combo.active ? C.green : "#334155", color: "#fff" }}>{combo.active ? "ON" : "OFF"}</button>
                <button type="button" onClick={() => setCombos((list) => list.filter((_, i) => i !== idx))} style={{ ...buttonStyle, padding: "5px 9px", fontSize: 11, color: "#FCA5A5" }}>✕</button>
              </div>
            ))}
          </div>
        )}

        {!loading && control.key === "showGallery" && (
          <div style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", gap: 6 }}>
              <input value={newPhotoUrl} placeholder="https://... image URL" onChange={(e) => setNewPhotoUrl(e.target.value)} style={{ ...inputStyle, flex: 1 }} />
              <button type="button" onClick={() => {
                if (!newPhotoUrl.trim()) return;
                setGallery((list) => [...list, newPhotoUrl.trim()]);
                setNewPhotoUrl("");
              }} style={{ ...buttonStyle, background: C.gold, color: "#111" }}>+ Add</button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))", gap: 8 }}>
              {gallery.map((url, idx) => (
                <div key={`${url}-${idx}`} style={{ position: "relative", borderRadius: 10, overflow: "hidden", border: "1px solid #30394c", background: "#0F172A" }}>
                  <img src={url} alt={`Gallery ${idx + 1}`} style={{ width: "100%", height: 78, objectFit: "cover", display: "block" }} />
                  <button type="button" aria-label={`Remove photo ${idx + 1}`} onClick={() => setGallery((list) => list.filter((_, i) => i !== idx))} style={{ position: "absolute", top: 4, right: 4, width: 22, height: 22, border: 0, borderRadius: "50%", background: "rgba(0,0,0,0.75)", color: "#FCA5A5", cursor: "pointer", fontSize: 12 }}>✕</button>
                </div>
              ))}
            </div>
          </div>
        )}

        <footer style={{ display: "flex", justifyContent: "flex-end", gap: 8, paddingTop: 6, borderTop: "1px solid #30394c" }}>
          <button type="button" disabled={saving} onClick={onClose} style={buttonStyle}>Cancel</button>
          <button type="button" disabled={loading || saving} onClick={() => void handleSave()} style={{ ...buttonStyle, background: C.gold, color: "#111", fontWeight: 800 }}>
            {saving ? "Saving…" : "Save Changes"}
          </button>
        </footer>
      </section>
    </div>
  );
}

export default function MenuManager(props) {
  return (
    <FeatureErrorBoundary>
      <MenuManagerInner {...props} />
    </FeatureErrorBoundary>
  );
}
