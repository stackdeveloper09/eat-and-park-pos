import React, { Component, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { addDoc, collection, doc, onSnapshot, runTransaction, setDoc, writeBatch } from "firebase/firestore";
import { auth, db } from "../firebase";
import { WASTAGE_REASONS } from "../lib/inventoryHelpers";

const dark = "#110C09";
const surface = "#1C1613";
const orange = "#F97316";
const muted = "#B7A394";
const border = "#493326";

const materialId = (value) => encodeURIComponent(String(value || "").trim().toLowerCase()).slice(0, 180);
const normalized = (value) => String(value || "").trim().toLowerCase();
const orderTimestamp = (order = {}) => {
  const value = order.settledAt ?? order.paidAt ?? order.paymentDate ?? order.updatedAt ?? order.createdAt;
  try {
    if (value && typeof value.toMillis === "function") return value.toMillis();
    if (value && typeof value.toDate === "function") return value.toDate().getTime();
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : new Date(value).getTime() || 0;
  } catch {
    return 0;
  }
};
const settled = (order = {}) => order.paid === true
  || ["paid", "settled"].includes(normalized(order.paymentStatus))
  || ["paid", "settled"].includes(normalized(order.settlementStatus))
  || normalized(order.status) === "paid";

class FeatureErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error("Recipe inventory feature failed:", error);
  }

  render() {
    if (this.state.failed) {
      return <div role="alert" style={{ color: "#FCA5A5", padding: 8 }}>Inventory tools are unavailable. Other POS screens remain available.</div>;
    }
    return this.props.children;
  }
}

function RecipeInventoryToolsInner({ canManage = false, className = "vendor-button", buttonLabel = "Recipes & Inventory", ariaLabel = "Open recipes and inventory tools" }) {
  const [open, setOpen] = useState(false);
  const [recipes, setRecipes] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [trackingStart, setTrackingStart] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [recipeDraft, setRecipeDraft] = useState({ menuItemName: "", menuItemId: "", ingredients: "" });
  const [inventoryDraft, setInventoryDraft] = useState({
    name: "", unit: "kg", expectedQty: "", physicalQty: "", lowStockAt: "", vendorId: "", category: "", wastageReason: "",
  });
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkRows, setBulkRows] = useState(() => [{ id: "r1", name: "", unit: "kg", physicalQty: "", wastageReason: "" }]);
  const [saving, setSaving] = useState("");
  const processingOrders = useRef(new Set());
  const failedOrders = useRef(new Set());
  const completedOrders = useRef(new Set());
  const eligibleOrders = useRef(new Set());
  const previousOrders = useRef(new Map());

  useEffect(() => {
    if (!canManage) return undefined;
    let active = true;
    const initializeTracking = async () => {
      try {
        const settingsRef = doc(db, "inventory", "_settings");
        const startedAt = await runTransaction(db, async (transaction) => {
          const snapshot = await transaction.get(settingsRef);
          const savedStart = Number(snapshot.data()?.trackingStartedAt) || 0;
          if (snapshot.exists() && savedStart) return savedStart;
          const firstStart = Date.now();
          transaction.set(settingsRef, { trackingStartedAt: firstStart, trackingStartedBy: auth.currentUser?.uid || "" }, { merge: true });
          return firstStart;
        });
        if (active) {
          setTrackingStart(startedAt);
        }
      } catch (caught) {
        console.error("Could not initialize inventory tracking:", caught);
        if (active) setError(`Inventory tracking could not start: ${caught.message || "permission or network error"}`);
      }
    };
    void initializeTracking();
    return () => { active = false; };
  }, [canManage]);

  useEffect(() => {
    if (!canManage) return undefined;
    setLoading(true);
    const unsubscribers = [];
    let loaded = 0;
    const markLoaded = () => {
      loaded += 1;
      if (loaded === 3) setLoading(false);
    };
    const fail = (label) => (caught) => {
      console.error(`${label} listener failed:`, caught);
      setError(`${label} unavailable: ${caught.message || "permission or network error"}`);
      markLoaded();
    };
    try {
      unsubscribers.push(onSnapshot(collection(db, "recipes"), (snapshot) => {
        setRecipes(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        markLoaded();
      }, fail("Recipes")));
      unsubscribers.push(onSnapshot(collection(db, "inventory"), (snapshot) => {
        setInventory(snapshot.docs
          .filter((entry) => entry.id !== "_settings")
          .map((entry) => ({ id: entry.id, ...entry.data() })));
        markLoaded();
      }, fail("Inventory")));
      unsubscribers.push(onSnapshot(collection(db, "orders"), (snapshot) => {
        const nextOrders = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
        nextOrders.forEach((order) => {
          const previous = previousOrders.current.get(order.id);
          if (settled(order) && previous && !settled(previous)) eligibleOrders.current.add(order.id);
          if (!settled(order)) completedOrders.current.delete(order.id);
        });
        previousOrders.current = new Map(nextOrders.map((order) => [order.id, order]));
        setOrders(nextOrders);
        markLoaded();
      }, fail("Settled orders")));
    } catch (caught) {
      console.error("Could not start inventory listeners:", caught);
      setError(`Inventory monitoring unavailable: ${caught.message || "browser or Firestore error"}`);
      setLoading(false);
    }
    return () => unsubscribers.forEach((unsubscribe) => {
      try { unsubscribe(); } catch (caught) { console.warn("Could not stop inventory listener:", caught); }
    });
  }, [canManage]);

  useEffect(() => {
    failedOrders.current.clear();
  }, [recipes, inventory]);

  useEffect(() => {
    if (!canManage || loading || trackingStart == null) return;
    const recipeFor = (item) => {
      const itemId = normalized(item.menuItemId || item.itemId || item.id);
      const name = normalized(item.name || item.item || item.title);
      return recipes.find((recipe) => (
        (itemId && normalized(recipe.menuItemId) === itemId)
        || (name && normalized(recipe.menuItemName || recipe.name) === name)
      ));
    };

    const deduct = async (order) => {
      if (!settled(order) || processingOrders.current.has(order.id)
        || failedOrders.current.has(order.id) || completedOrders.current.has(order.id)) return;
      processingOrders.current.add(order.id);
      try {
        const orderRef = doc(db, "orders", order.id);
        const markerRef = doc(db, "inventoryDeductions", order.id);
        const result = await runTransaction(db, async (transaction) => {
          const [currentOrder, marker] = await Promise.all([
            transaction.get(orderRef),
            transaction.get(markerRef),
          ]);
          if (!currentOrder.exists() || !settled(currentOrder.data())) return "not-settled";
          if (marker.exists()) return "already-deducted";
          const usage = new Map();
          (Array.isArray(currentOrder.data().items) ? currentOrder.data().items : []).forEach((item) => {
            const recipe = recipeFor(item);
            if (!recipe || !Array.isArray(recipe.ingredients)) return;
            const quantity = Number(item.qty ?? item.quantity ?? item.count ?? 1);
            if (!Number.isFinite(quantity) || quantity <= 0) return;
            recipe.ingredients.forEach((ingredient) => {
              const name = String(ingredient.material || ingredient.name || "").trim();
              const perDish = Number(ingredient.quantity);
              const unit = String(ingredient.unit || "").trim();
              if (!name || !unit || !Number.isFinite(perDish) || perDish <= 0) return;
              const id = materialId(name);
              const prior = usage.get(id);
              if (prior && normalized(prior.unit) !== normalized(unit)) {
                throw new Error(`Recipe units do not match for ${name}.`);
              }
              usage.set(id, { name, unit, quantity: (prior?.quantity || 0) + perDish * quantity });
            });
          });
          if (!usage.size) return "no-recipe";
          const stockRefs = [...usage.keys()].map((id) => doc(db, "inventory", id));
          const stockSnapshots = await Promise.all(stockRefs.map((reference) => transaction.get(reference)));
          const stateRef = doc(db, "inventory", "state");
          const stateSnapshot = await transaction.get(stateRef);
          const stateStock = stateSnapshot.exists() ? { ...(stateSnapshot.data().stock || {}) } : {};
          stockSnapshots.forEach((snapshot, index) => {
            if (!snapshot.exists()) throw new Error(`Add ${[...usage.values()][index].name} to inventory before settling recipe-linked bills.`);
            const expected = Number(snapshot.data().expectedQty);
            if (!Number.isFinite(expected)) throw new Error(`Expected quantity is invalid for ${snapshot.data().name || "inventory item"}.`);
          });
          const consumed = [];
          let calculatedFoodCost = 0;
          let hasCompleteFoodCost = true;
          const now = Date.now();
          const updatedBy = auth.currentUser?.uid || "system";
          stockSnapshots.forEach((snapshot, index) => {
            const { name, unit, quantity } = [...usage.values()][index];
            if (normalized(snapshot.data().unit) !== normalized(unit)) {
              throw new Error(`Unit mismatch for ${name}: recipe uses ${unit}, inventory uses ${snapshot.data().unit}.`);
            }
            const expectedQty = Number(snapshot.data().expectedQty) - quantity;
            const rawCurrentStock = Number(snapshot.data().currentStock ?? snapshot.data().expectedQty);
            const currentStock = (Number.isFinite(rawCurrentStock) ? rawCurrentStock : Number(snapshot.data().expectedQty)) - quantity;
            const unitCost = Number(snapshot.data().unitCost);
            if (snapshot.data().unitCost !== null && snapshot.data().unitCost !== undefined
              && snapshot.data().unitCost !== "" && Number.isFinite(unitCost) && unitCost >= 0) calculatedFoodCost += quantity * unitCost;
            else hasCompleteFoodCost = false;
            const inventoryData = snapshot.data();
            const itemId = String(inventoryData.itemId || stockRefs[index].id);
            transaction.update(stockRefs[index], {
              itemId,
              name: String(inventoryData.name || name),
              unit: String(inventoryData.unit || unit),
              expectedQty,
              currentStock,
              updatedAt: now,
              lastUpdated: now,
              updatedBy,
            });
            stateStock[itemId] = currentStock;
            stateStock[stockRefs[index].id] = currentStock;
            consumed.push({ material: name, quantity, unit });
          });
          transaction.set(stateRef, { stock: stateStock, updatedAt: now, updatedBy }, { merge: true });
          transaction.update(orderRef, {
            calculatedFoodCost: hasCompleteFoodCost ? calculatedFoodCost : null,
            calculatedFoodCostAt: now,
            calculatedFoodCostStatus: hasCompleteFoodCost ? "calculated" : "missing_unit_cost",
          });
          transaction.set(markerRef, {
            orderId: order.id,
            action: "recipe_inventory_deduction",
            consumed,
            amount: Number(currentOrder.data().finalTotal ?? currentOrder.data().total) || 0,
            timestamp: now,
            locked: true,
          });
          return "deducted";
        });
        if (result !== "no-recipe") {
          completedOrders.current.add(order.id);
          eligibleOrders.current.delete(order.id);
        }
        if (result === "deducted") {
          setNotice(`Inventory deducted for settled order ${order.id}.`);
          setError("");
        }
      } catch (caught) {
        failedOrders.current.add(order.id);
        console.error(`Inventory deduction failed for ${order.id}:`, caught);
        setError(`Could not deduct inventory for order ${order.id}: ${caught.message || "permission or network error"}`);
      } finally {
        processingOrders.current.delete(order.id);
      }
    };

    orders.filter((order) => settled(order)
      && (eligibleOrders.current.has(order.id) || orderTimestamp(order) >= trackingStart))
      .forEach((order) => { void deduct(order); });
  }, [canManage, inventory, loading, orders, recipes, trackingStart]);

  const saveRecipe = async (event) => {
    event.preventDefault();
    setError("");
    setNotice("");
    const ingredients = recipeDraft.ingredients.split(/\r?\n/).map((line) => {
      const [material, quantityText, unit] = line.split(/[,\t|]/).map((value) => value.trim());
      return { material, quantity: Number(quantityText), unit };
    }).filter((entry) => entry.material || entry.unit || Number.isFinite(entry.quantity));
    if (!recipeDraft.menuItemName.trim() || !ingredients.length || ingredients.some((entry) => !entry.material || !entry.unit || !Number.isFinite(entry.quantity) || entry.quantity <= 0)) {
      setError("Enter a menu item and recipe lines in “material, quantity, unit” format.");
      return;
    }
    setSaving("recipe");
    try {
      const id = materialId(recipeDraft.menuItemId || recipeDraft.menuItemName);
      await setDoc(doc(db, "recipes", id), {
        menuItemName: recipeDraft.menuItemName.trim(),
        ...(recipeDraft.menuItemId.trim() ? { menuItemId: recipeDraft.menuItemId.trim() } : {}),
        ingredients,
        updatedAt: Date.now(),
        updatedBy: auth.currentUser?.uid || "",
      });
      setRecipeDraft({ menuItemName: "", menuItemId: "", ingredients: "" });
      setNotice("Recipe saved. Future settled bills will use it for stock deductions.");
    } catch (caught) {
      console.error("Recipe save failed:", caught);
      setError(`Could not save recipe: ${caught.message || "permission or network error"}`);
    } finally {
      setSaving("");
    }
  };

  const saveInventoryItem = async (event) => {
    event.preventDefault();
    setError("");
    setNotice("");
    const name = inventoryDraft.name.trim();
    const expectedQty = Number(inventoryDraft.expectedQty);
    const physicalQty = Number(inventoryDraft.physicalQty);
    const lowStockAt = Number(inventoryDraft.lowStockAt);
    if (!name || !inventoryDraft.unit.trim()
      || ![expectedQty, physicalQty, lowStockAt].every(Number.isFinite)
      || expectedQty < 0 || physicalQty < 0 || lowStockAt < 0) {
      setError("Enter a material, unit, and valid non-negative expected, physical, and low-stock quantities.");
      return;
    }
    setSaving("inventory");
    try {
      const targetId = materialId(name);
      const priorItem = inventory.find((entry) => entry.id === targetId);
      const previousStock = priorItem ? Number(priorItem.physicalQty ?? priorItem.currentStock ?? priorItem.expectedQty) || 0 : expectedQty;
      const now = Date.now();
      const updatedBy = auth.currentUser?.uid || "";
      const reason = String(inventoryDraft.wastageReason || "").trim();
      await setDoc(doc(db, "inventory", targetId), {
        name,
        unit: inventoryDraft.unit.trim(),
        expectedQty,
        physicalQty,
        currentStock: physicalQty,
        lowStockAt,
        vendorId: inventoryDraft.vendorId.trim(),
        category: inventoryDraft.category.trim(),
        updatedAt: now,
        updatedBy,
      }, { merge: true });
      if (reason || physicalQty !== previousStock) {
        await addDoc(collection(db, "inventoryHistory"), {
          itemId: targetId,
          name,
          unit: inventoryDraft.unit.trim(),
          previousStock,
          quantityDelta: Math.round((physicalQty - previousStock) * 1000) / 1000,
          currentStock: physicalQty,
          action: reason ? "wastage_adjustment" : "manual_adjustment",
          source: "recipe_inventory_tools",
          date: new Date().toISOString().slice(0, 10),
          createdAt: now,
          updatedBy,
          ...(reason ? { reason } : {}),
        });
      }
      setInventoryDraft({ name: "", unit: "kg", expectedQty: "", physicalQty: "", lowStockAt: "", vendorId: "", category: "", wastageReason: "" });
      setNotice(reason ? `Inventory item saved (Reason: ${reason}).` : "Inventory item saved.");
    } catch (caught) {
      console.error("Inventory save failed:", caught);
      setError(`Could not save inventory item: ${caught.message || "permission or network error"}`);
    } finally {
      setSaving("");
    }
  };

  const saveBulkInventory = async (event) => {
    event.preventDefault();
    setError("");
    setNotice("");
    const validRows = bulkRows
      .map((row) => ({
        ...row,
        name: String(row.name || "").trim(),
        unit: String(row.unit || "").trim() || "kg",
        physicalQty: Number(row.physicalQty),
        wastageReason: String(row.wastageReason || "").trim(),
      }))
      .filter((row) => row.name && Number.isFinite(row.physicalQty) && row.physicalQty >= 0);

    if (!validRows.length) {
      setError("Enter at least one valid item with a non-negative physical quantity.");
      return;
    }

    setSaving("bulk");
    try {
      const batch = writeBatch(db);
      const now = Date.now();
      const updatedBy = auth.currentUser?.uid || "";
      const today = new Date().toISOString().slice(0, 10);

      validRows.forEach((row) => {
        const targetId = materialId(row.name);
        if (!targetId) return;
        const prior = inventory.find((entry) => entry.id === targetId);
        const previousStock = prior ? Number(prior.physicalQty ?? prior.currentStock ?? prior.expectedQty) || 0 : 0;
        const delta = Math.round((row.physicalQty - previousStock) * 1000) / 1000;
        batch.set(doc(db, "inventory", targetId), {
          itemId: prior?.itemId || targetId,
          name: row.name,
          unit: row.unit,
          physicalQty: row.physicalQty,
          currentStock: row.physicalQty,
          expectedQty: prior ? Number(prior.expectedQty ?? row.physicalQty) : row.physicalQty,
          lowStockAt: prior ? Number(prior.lowStockAt ?? 0) : 0,
          updatedAt: now,
          lastUpdated: now,
          updatedBy,
        }, { merge: true });
        batch.set(doc(collection(db, "inventoryHistory")), {
          itemId: targetId,
          name: row.name,
          unit: row.unit,
          previousStock,
          quantityDelta: delta,
          currentStock: row.physicalQty,
          action: row.wastageReason ? "wastage_adjustment" : "bulk_entry",
          source: "bulk_inventory_entry",
          date: today,
          createdAt: now,
          updatedBy,
          ...(row.wastageReason ? { reason: row.wastageReason } : {}),
        });
      });

      await batch.commit();
      setBulkRows([{ id: `r-${Date.now()}`, name: "", unit: "kg", physicalQty: "", wastageReason: "" }]);
      setBulkMode(false);
      setNotice(`Saved ${validRows.length} inventory row${validRows.length === 1 ? "" : "s"} in one batch.`);
    } catch (caught) {
      console.error("Bulk inventory save failed:", caught);
      setError(`Bulk inventory save failed: ${caught.message || "permission or network error"}`);
    } finally {
      setSaving("");
    }
  };

  const pushLowStockRequirement = async (item) => {
    setError("");
    setNotice("");
    const reorderQuantity = Math.max(0, Number(item.lowStockAt || 0) - Number(item.expectedQty || 0));
    if (!item.vendorId) {
      setError(`Set a vendor ID for ${item.name} before requesting stock.`);
      return;
    }
    if (reorderQuantity <= 0) {
      setError(`${item.name} is not below its low-stock threshold.`);
      return;
    }
    setSaving(item.id);
    try {
      await addDoc(collection(db, "vendorRequirements"), {
        clientRequestId: crypto.randomUUID(),
        receiptRequired: true,
        vendorId: item.vendorId,
        category: item.category || "Other",
        items: [{ name: item.name, quantity: reorderQuantity, unit: item.unit, rateUnit: item.unit, unitPrice: null, total: null }],
        amount: 0,
        note: "Auto-generated from low inventory alert.",
        status: "Requested",
        date: new Date().toISOString().slice(0, 10),
        createdAt: Date.now(),
        createdBy: auth.currentUser?.uid || "",
      });
      setNotice(`Low-stock requirement created for ${item.name}.`);
    } catch (caught) {
      console.error("Low-stock vendor requirement failed:", caught);
      setError(`Could not create vendor requirement: ${caught.message || "permission or network error"}`);
    } finally {
      setSaving("");
    }
  };

  if (!canManage) return null;
  const inputStyle = { width: "100%", minWidth: 0, boxSizing: "border-box", padding: "9px 10px", borderRadius: 8, border: `1px solid ${border}`, color: "#F5E7DC", background: dark };
  const labelStyle = { display: "grid", gap: 5, color: muted, fontSize: 11, fontWeight: 800 };
  const buttonStyle = { border: `1px solid ${orange}`, borderRadius: 8, padding: "8px 10px", background: surface, color: "#FDBA74", cursor: "pointer", fontWeight: 800, fontSize: 11 };
  return (
    <>
      <button type="button" className={className} aria-label={ariaLabel} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        {buttonLabel}
      </button>
      {open && (
        createPortal(
          <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }} style={{ position: "fixed", inset: 0, zIndex: 9999, padding: 12, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(0,0,0,0.72)", boxSizing: "border-box" }}>
          <section role="dialog" aria-modal="true" aria-labelledby="recipe-inventory-title" style={{ width: "100%", maxWidth: 680, maxHeight: "90dvh", display: "flex", flexDirection: "column", overflow: "hidden", boxSizing: "border-box", padding: 14, borderRadius: 14, border: `1px solid ${border}`, background: dark, color: "#F5E7DC" }}>
            <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexShrink: 0, paddingBottom: 10, borderBottom: `1px solid ${border}` }}>
              <div>
                <h2 id="recipe-inventory-title" style={{ margin: 0, fontSize: 18, color: "#FDBA74" }}>Recipes &amp; Inventory</h2>
                <small style={{ color: muted }}>Settled bills deduct recipe quantities from expected stock.</small>
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <button
                  type="button"
                  aria-pressed={bulkMode}
                  onClick={() => {
                    setBulkMode((current) => !current);
                    if (!bulkMode && bulkRows.length === 1 && !bulkRows[0].name && inventory.length > 0) {
                      setBulkRows(inventory.slice(0, 8).map((item, idx) => ({
                        id: `${item.id || idx}-${Date.now()}`,
                        name: item.name || "",
                        unit: item.unit || "kg",
                        physicalQty: String(item.physicalQty ?? item.currentStock ?? ""),
                        wastageReason: "",
                      })));
                    }
                  }}
                  style={{ ...buttonStyle, background: bulkMode ? orange : surface, color: bulkMode ? dark : "#FDBA74" }}
                >
                  {bulkMode ? "✕ Close Bulk Entry" : "📋 Bulk Inventory Entry"}
                </button>
                <button type="button" aria-label="Close inventory tools" onClick={() => setOpen(false)} style={{ ...buttonStyle, width: 34, height: 34, minWidth: 34, padding: 0, borderRadius: 999, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 22, lineHeight: 1 }}>×</button>
              </div>
            </header>
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto", paddingTop: 10, paddingBottom: 24 }}>
              {loading && <div role="status" style={{ marginTop: 10, color: muted }}>Loading recipes, stock, and settled bills…</div>}
              {error && <div role="alert" style={{ marginTop: 10, color: "#FCA5A5", overflowWrap: "anywhere" }}>{error}</div>}
              {notice && <div role="status" style={{ marginTop: 10, color: "#86EFAC" }}>{notice}</div>}

              {bulkMode && (
                <form onSubmit={saveBulkInventory} style={{ marginTop: 12, padding: 12, border: `1px solid ${orange}`, borderRadius: 10, background: surface, display: "grid", gap: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <h3 style={{ margin: 0, fontSize: 14, color: "#FDBA74" }}>Bulk Inventory Entry</h3>
                    <button
                      type="button"
                      onClick={() => setBulkRows((rows) => [...rows, { id: `r-${Date.now()}-${rows.length}`, name: "", unit: "kg", physicalQty: "", wastageReason: "" }])}
                      style={buttonStyle}
                    >
                      + Add Row
                    </button>
                  </div>
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", minWidth: 500, borderCollapse: "collapse", fontSize: 11 }}>
                      <thead>
                        <tr style={{ color: muted, textAlign: "left" }}>
                          <th style={{ padding: "4px 4px" }}>Material</th>
                          <th style={{ padding: "4px 4px", width: 82 }}>Unit</th>
                          <th style={{ padding: "4px 4px", width: 92 }}>Physical Qty</th>
                          <th style={{ padding: "4px 4px", width: 148 }}>Wastage Reason</th>
                          <th style={{ width: 34 }} />
                        </tr>
                      </thead>
                      <tbody>
                        {bulkRows.map((row) => (
                          <tr key={row.id}>
                            <td style={{ padding: "4px 4px" }}>
                              <input aria-label="Material name" placeholder="e.g. Paneer" value={row.name} onChange={(e) => setBulkRows((curr) => curr.map((r) => (r.id === row.id ? { ...r, name: e.target.value } : r)))} style={inputStyle} />
                            </td>
                            <td style={{ padding: "4px 4px" }}>
                              <input aria-label="Unit" placeholder="kg" value={row.unit} onChange={(e) => setBulkRows((curr) => curr.map((r) => (r.id === row.id ? { ...r, unit: e.target.value } : r)))} style={inputStyle} />
                            </td>
                            <td style={{ padding: "4px 4px" }}>
                              <input aria-label="Physical qty" type="number" min="0" step="0.001" placeholder="0" value={row.physicalQty} onChange={(e) => setBulkRows((curr) => curr.map((r) => (r.id === row.id ? { ...r, physicalQty: e.target.value } : r)))} style={inputStyle} />
                            </td>
                            <td style={{ padding: "4px 4px" }}>
                              <select aria-label="Wastage reason" value={row.wastageReason} onChange={(e) => setBulkRows((curr) => curr.map((r) => (r.id === row.id ? { ...r, wastageReason: e.target.value } : r)))} style={inputStyle}>
                                <option value="">None (count)</option>
                                {WASTAGE_REASONS.map((reason) => <option key={reason} value={reason}>{reason}</option>)}
                              </select>
                            </td>
                            <td style={{ padding: "4px 2px", textAlign: "center" }}>
                              <button type="button" aria-label="Remove row" disabled={bulkRows.length <= 1} onClick={() => setBulkRows((curr) => curr.filter((r) => r.id !== row.id))} style={{ ...buttonStyle, padding: "6px 8px", borderColor: "#7F1D1D", color: "#FCA5A5", opacity: bulkRows.length <= 1 ? 0.4 : 1 }}>✕</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                    <button type="submit" disabled={saving === "bulk"} style={{ ...buttonStyle, background: orange, color: dark }}>
                      {saving === "bulk" ? "Saving Batch…" : `Save All Rows (${bulkRows.length})`}
                    </button>
                  </div>
                </form>
              )}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: 12, marginTop: 14 }}>
              <form onSubmit={saveRecipe} style={{ display: "grid", gap: 8, padding: 12, border: `1px solid ${border}`, borderRadius: 10, background: surface }}>
                <h3 style={{ margin: 0, fontSize: 14 }}>Menu recipe</h3>
                <label style={labelStyle}>Menu item name<input required value={recipeDraft.menuItemName} onChange={(event) => setRecipeDraft({ ...recipeDraft, menuItemName: event.target.value })} style={inputStyle} /></label>
                <label style={labelStyle}>Menu item ID (optional)<input value={recipeDraft.menuItemId} onChange={(event) => setRecipeDraft({ ...recipeDraft, menuItemId: event.target.value })} style={inputStyle} /></label>
                <label style={labelStyle}>Ingredients · one per line: material, quantity, unit<textarea required rows={4} value={recipeDraft.ingredients} onChange={(event) => setRecipeDraft({ ...recipeDraft, ingredients: event.target.value })} placeholder={"Paneer, 0.15, kg\nFlour, 0.1, kg"} style={inputStyle} /></label>
                <button type="submit" disabled={saving === "recipe"} style={{ ...buttonStyle, background: orange, color: dark }}>{saving === "recipe" ? "Saving…" : "Save recipe"}</button>
              </form>

              <form onSubmit={saveInventoryItem} style={{ display: "grid", gap: 8, padding: 12, border: `1px solid ${border}`, borderRadius: 10, background: surface }}>
                <h3 style={{ margin: 0, fontSize: 14 }}>Inventory count / thresholds</h3>
                <label style={labelStyle}>Material<input required value={inventoryDraft.name} onChange={(event) => setInventoryDraft({ ...inventoryDraft, name: event.target.value })} style={inputStyle} /></label>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 7 }}>
                  <label style={labelStyle}>Unit<input required value={inventoryDraft.unit} onChange={(event) => setInventoryDraft({ ...inventoryDraft, unit: event.target.value })} style={inputStyle} /></label>
                  <label style={labelStyle}>Expected qty<input required type="number" min="0" step="0.001" value={inventoryDraft.expectedQty} onChange={(event) => setInventoryDraft({ ...inventoryDraft, expectedQty: event.target.value })} style={inputStyle} /></label>
                  <label style={labelStyle}>Physical qty<input required type="number" min="0" step="0.001" value={inventoryDraft.physicalQty} onChange={(event) => setInventoryDraft({ ...inventoryDraft, physicalQty: event.target.value })} style={inputStyle} /></label>
                  <label style={labelStyle}>Low-stock at<input required type="number" min="0" step="0.001" value={inventoryDraft.lowStockAt} onChange={(event) => setInventoryDraft({ ...inventoryDraft, lowStockAt: event.target.value })} style={inputStyle} /></label>
                </div>
                <label style={labelStyle}>Vendor ID for one-click reorder<input value={inventoryDraft.vendorId} onChange={(event) => setInventoryDraft({ ...inventoryDraft, vendorId: event.target.value })} style={inputStyle} /></label>
                <label style={labelStyle}>Vendor category<input value={inventoryDraft.category} onChange={(event) => setInventoryDraft({ ...inventoryDraft, category: event.target.value })} style={inputStyle} /></label>
                <label style={labelStyle}>Wastage / Pilferage Reason (optional)
                  <select aria-label="Wastage / Pilferage Reason" value={inventoryDraft.wastageReason || ""} onChange={(event) => setInventoryDraft({ ...inventoryDraft, wastageReason: event.target.value })} style={inputStyle}>
                    <option value="">None (regular count / update)</option>
                    {WASTAGE_REASONS.map((reason) => <option key={reason} value={reason}>{reason}</option>)}
                  </select>
                </label>
                <button type="submit" disabled={saving === "inventory"} style={{ ...buttonStyle, background: orange, color: dark }}>{saving === "inventory" ? "Saving…" : "Save inventory item"}</button>
              </form>
              </div>

              <section style={{ marginTop: 14, padding: 12, border: `1px solid ${border}`, borderRadius: 10, background: surface }}>
              <h3 style={{ margin: "0 0 8px", fontSize: 14 }}>Expected vs Physical Stock · wastage / pilferage check</h3>
              {!inventory.length && <div style={{ color: muted, fontSize: 12 }}>Add inventory items and opening expected/physical counts to begin.</div>}
              <div style={{ display: "grid", gap: 7 }}>
                {inventory.map((item) => {
                  const expected = Number(item.expectedQty) || 0;
                  const physical = Number(item.physicalQty) || 0;
                  const variance = physical - expected;
                  const low = expected <= Number(item.lowStockAt || 0);
                  const editItem = () => setInventoryDraft({
                    name: item.name || "",
                    unit: item.unit || "",
                    expectedQty: String(item.expectedQty ?? ""),
                    physicalQty: String(item.physicalQty ?? ""),
                    lowStockAt: String(item.lowStockAt ?? ""),
                    vendorId: item.vendorId || "",
                    category: item.category || "",
                    wastageReason: "",
                  });
                  return (
                    <article key={item.id} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8, alignItems: "center", padding: 9, border: `1px solid ${low ? "#7F1D1D" : border}`, borderRadius: 8, overflowWrap: "anywhere" }}>
                      <div>
                        <strong>{item.name}</strong>{low && <span style={{ marginLeft: 6, color: "#FCA5A5", fontSize: 10, fontWeight: 900 }}>LOW STOCK</span>}
                        <div style={{ marginTop: 4, color: muted, fontSize: 11 }}>Expected {expected} {item.unit} · Physical {physical} {item.unit} · {variance < 0 ? "Short" : variance > 0 ? "Surplus" : "Match"} {Math.abs(variance).toFixed(3)} {item.unit}</div>
                      </div>
                      <div style={{ display: "flex", gap: 5, flexWrap: "wrap", justifyContent: "flex-end" }}>
                        <button type="button" onClick={editItem} style={buttonStyle}>Edit count</button>
                        {low && <button type="button" disabled={saving === item.id || !item.vendorId} title={!item.vendorId ? "Set a vendor ID for this item first" : "Create vendor requirement"} onClick={() => void pushLowStockRequirement(item)} style={buttonStyle}>{saving === item.id ? "Sending…" : "Request stock"}</button>}
                      </div>
                    </article>
                  );
                })}
              </div>
              </section>

              <section style={{ marginTop: 12, padding: 12, border: `1px solid ${border}`, borderRadius: 10, background: surface }}>
              <h3 style={{ margin: "0 0 8px", fontSize: 14 }}>Saved recipes</h3>
              {!recipes.length && <div style={{ color: muted, fontSize: 12 }}>No recipes saved.</div>}
              {recipes.map((recipe) => (
                <div key={recipe.id} style={{ padding: "7px 0", borderTop: `1px solid ${border}`, fontSize: 11 }}>
                  <strong>{recipe.menuItemName}</strong> · {(recipe.ingredients || []).map((entry) => `${entry.material} ${entry.quantity} ${entry.unit}`).join(" · ")}
                </div>
              ))}
              </section>
            </div>
          </section>
          </div>,
          document.body,
        )
      )}
    </>
  );
}

export default function RecipeInventoryTools(props) {
  return (
    <FeatureErrorBoundary>
      <RecipeInventoryToolsInner {...props} />
    </FeatureErrorBoundary>
  );
}
