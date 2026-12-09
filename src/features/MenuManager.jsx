import React, { Component, useMemo, useRef, useState } from "react";
import { doc, setDoc, updateDoc, writeBatch } from "firebase/firestore";
import { db } from "../firebase";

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
    return { name, category, price, veg };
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

function MenuManagerInner({ C, isMobile, menu = [], onMenuUpdate }) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [draft, setDraft] = useState({ name: "", category: "", price: "", veg: true });
  const [editing, setEditing] = useState(null);
  const [pendingImport, setPendingImport] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const fileInput = useRef(null);

  const categories = useMemo(() => ["All", ...new Set(menu.map((item) => item.category).filter(Boolean))], [menu]);
  const filteredMenu = useMemo(() => {
    const term = search.trim().toLowerCase();
    return menu.filter((item) => (category === "All" || item.category === category)
      && (!term || String(item.name || "").toLowerCase().includes(term)));
  }, [category, menu, search]);

  const persistItems = async (items, mode) => {
    const menuRef = doc(db, "settings", "menu");
    if (mode === "update") await updateDoc(menuRef, { items });
    else await setDoc(menuRef, { items }, { merge: true });
    onMenuUpdate(items);
  };

  const updateItem = async (itemId, changes) => {
    const next = menu.map((item) => item.id === itemId ? { ...item, ...changes } : item);
    await persistItems(next, "update");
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
    const item = { id: createMenuId(), name, category: itemCategory, price, available: true, portion: "", veg: draft.veg };
    setBusy("add");
    try {
      await persistItems([...menu, item], "set");
      setDraft({ name: "", category: "", price: "", veg: true });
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
      await updateItem(editing.id, { name, category: itemCategory, price, veg: editing.veg === true, available: editing.available !== false });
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
      for (let start = 0; start < pendingImport.items.length; start += 400) {
        pendingImport.items.slice(start, start + 400).forEach((incoming) => {
          const key = itemKey(incoming);
          const index = indexes.get(key);
          if (index == null) {
            indexes.set(key, next.length);
            next.push({ id: createMenuId(), ...incoming, available: true, portion: "" });
          } else {
            next[index] = { ...next[index], ...incoming };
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
      const blob = new Blob(["name,category,price,veg\nPaneer Roll,Rolls,120,veg\nChicken Roll,Rolls,150,non-veg\n"], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "eat-park-menu-template.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (caught) {
      console.error("Menu CSV template download failed:", caught);
      setError(`Could not download CSV template: ${caught.message || "browser error"}`);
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
            <button type="button" onClick={downloadTemplate} style={buttonStyle}>Download CSV template</button>
            <button type="button" onClick={() => fileInput.current?.click()} style={{ ...buttonStyle, background: C.gold, color: "#fff" }}>Bulk Upload CSV</button>
            <input ref={fileInput} type="file" accept=".csv,text/csv" onChange={readCsvFile} style={{ display: "none" }} />
          </div>
        </header>

        {error && <div role="alert" style={{ ...cardStyle, color: "#FCA5A5", borderColor: C.red }}>{error}</div>}
        {notice && <div role="status" style={{ ...cardStyle, color: "#86EFAC", borderColor: C.green }}>{notice}</div>}

        <form onSubmit={saveNewItem} style={{ ...cardStyle, display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "minmax(160px, 2fr) minmax(130px, 1.3fr) 120px minmax(120px, 1fr) auto", gap: 8, alignItems: "end" }}>
          <strong style={{ gridColumn: "1 / -1", color: C.ink, fontSize: 14 }}>Add Item</strong>
          <label style={labelStyle}>Dish name<input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} style={inputStyle} /></label>
          <label style={labelStyle}>Category<input required value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} list="menu-categories" style={inputStyle} /></label>
          <datalist id="menu-categories">{categories.filter((value) => value !== "All").map((value) => <option key={value} value={value} />)}</datalist>
          <label style={labelStyle}>Price (₹)<input required type="number" min="0.01" step="0.01" value={draft.price} onChange={(event) => setDraft({ ...draft, price: event.target.value })} style={inputStyle} /></label>
          <label style={labelStyle}>Food type<select value={draft.veg ? "veg" : "non-veg"} onChange={(event) => setDraft({ ...draft, veg: event.target.value === "veg" })} style={inputStyle}><option value="veg">Veg</option><option value="non-veg">Non-veg</option></select></label>
          <button type="submit" disabled={busy !== ""} style={{ ...buttonStyle, background: C.gold }}>{busy === "add" ? "Adding…" : "Add Item"}</button>
        </form>

        <section style={{ ...cardStyle, display: "grid", gap: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "minmax(200px, 1fr) 220px", gap: 8 }}>
            <input aria-label="Search dishes" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search dish name…" style={inputStyle} />
            <select aria-label="Filter menu category" value={category} onChange={(event) => setCategory(event.target.value)} style={inputStyle}>
              {categories.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </div>
          <div style={{ display: "grid", gap: 7 }}>
            {filteredMenu.map((item) => {
              const diet = item.veg === false || item.isVeg === false ? "Non-veg" : "Veg";
              const locked = busy === `availability-${item.id}` || busy === `delete-${item.id}`;
              return (
                <article key={item.id} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 9, alignItems: "center", padding: 10, border: `1px solid ${C.line}`, borderRadius: 9, background: C.bg }}>
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ display: "block", overflowWrap: "anywhere", color: C.ink }}>{item.name || "Unnamed dish"}</strong>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4, color: C.gray, fontSize: 11 }}>
                      <span>{item.category || "Uncategorized"}</span>
                      <span>{diet === "Veg" ? "🟢 Veg" : "🔴 Non-veg"}</span>
                      <strong style={{ color: C.gold }}>₹{Number(item.price || 0).toFixed(2)}</strong>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 5, flexWrap: "wrap", justifyContent: "flex-end" }}>
                    <button type="button" disabled={locked || busy !== ""} aria-pressed={item.available !== false} onClick={() => void toggleAvailability(item)} style={{ ...buttonStyle, borderColor: item.available === false ? C.red : C.green, color: item.available === false ? "#FCA5A5" : "#86EFAC" }}>
                      {busy === `availability-${item.id}` ? "Saving…" : item.available === false ? "Unavailable" : "Available"}
                    </button>
                    <button type="button" disabled={busy !== ""} onClick={() => { setError(""); setEditing({ ...item, price: String(item.price ?? ""), veg: item.veg !== false && item.isVeg !== false }); }} style={buttonStyle}>Edit</button>
                    <button type="button" disabled={busy !== ""} onClick={() => void removeItem(item)} style={{ ...buttonStyle, borderColor: C.red, color: "#FCA5A5" }}>{busy === `delete-${item.id}` ? "Removing…" : "Delete"}</button>
                  </div>
                </article>
              );
            })}
            {!filteredMenu.length && <div style={{ color: C.gray, fontSize: 12, padding: 12, textAlign: "center" }}>No menu items match this filter.</div>}
          </div>
        </section>

        {editing && (
          <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setEditing(null); }} style={{ position: "fixed", inset: 0, zIndex: 3000, display: "grid", placeItems: "center", padding: 12, background: "rgba(0,0,0,.78)" }}>
            <form role="dialog" aria-modal="true" aria-labelledby="menu-edit-title" onSubmit={saveEdit} style={{ ...cardStyle, width: "min(480px, 100%)", display: "grid", gap: 10, boxSizing: "border-box" }}>
              <h3 id="menu-edit-title" style={{ margin: 0, color: C.ink }}>Edit menu item</h3>
              <label style={labelStyle}>Dish name<input required value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} style={inputStyle} /></label>
              <label style={labelStyle}>Category<input required value={editing.category || ""} onChange={(event) => setEditing({ ...editing, category: event.target.value })} style={inputStyle} /></label>
              <label style={labelStyle}>Price (₹)<input required type="number" min="0.01" step="0.01" value={editing.price} onChange={(event) => setEditing({ ...editing, price: event.target.value })} style={inputStyle} /></label>
              <label style={labelStyle}>Food type<select value={editing.veg ? "veg" : "non-veg"} onChange={(event) => setEditing({ ...editing, veg: event.target.value === "veg" })} style={inputStyle}><option value="veg">Veg</option><option value="non-veg">Non-veg</option></select></label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, color: C.gray, fontSize: 12, fontWeight: 800 }}>
                <input type="checkbox" checked={editing.available !== false} onChange={(event) => setEditing({ ...editing, available: event.target.checked })} />
                Available
              </label>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="submit" disabled={busy !== ""} style={{ ...buttonStyle, background: C.gold }}>{busy === `edit-${editing.id}` ? "Saving…" : "Save changes"}</button>
                <button type="button" disabled={busy !== ""} onClick={() => setEditing(null)} style={buttonStyle}>Cancel</button>
              </div>
            </form>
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
      </div>
    </FeatureErrorBoundary>
  );
}

export default function MenuManager(props) {
  return (
    <FeatureErrorBoundary>
      <MenuManagerInner {...props} />
    </FeatureErrorBoundary>
  );
}
