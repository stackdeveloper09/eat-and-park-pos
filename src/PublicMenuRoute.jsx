import { useCallback, useEffect, useMemo, useState } from "react";
import { doc, getDoc, onSnapshot } from "firebase/firestore";
import { db } from "./firebase";
import TableQrExperience from "./TableQrExperience";
import { buildMenuOrderPath, getMenuTableNumber } from "./lib/menuRoutes";

export default function PublicMenuRoute() {
  const table = useMemo(() => getMenuTableNumber(window.location.search), []);
  const [menu, setMenu] = useState([]);
  const [cabinPricing, setCabinPricing] = useState(null);
  const [showMenuImages, setShowMenuImages] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const menuRef = doc(db, "settings", "menu");
    const applySnapshot = (snapshot) => {
      if (!active) return;
      const data = snapshot.exists() ? snapshot.data() || {} : {};
      setMenu(Array.isArray(data.items) ? data.items : Array.isArray(data.list) ? data.list : []);
      setCabinPricing(data.cabinPricing && typeof data.cabinPricing === "object" ? data.cabinPricing : null);
      setShowMenuImages(typeof data.showMenuImages === "boolean" ? data.showMenuImages : true);
      setError("");
      setLoading(false);
    };

    getDoc(menuRef)
      .then(applySnapshot)
      .catch((fetchError) => {
        console.warn("Public menu getDoc fallback:", fetchError);
      });

    const unsub = onSnapshot(
      menuRef,
      applySnapshot,
      (snapshotError) => {
        if (!active) return;
        console.error("Public menu listener:", snapshotError);
        setError("Unable to load the menu. Please try again later.");
        setLoading(false);
      },
    );

    const timer = window.setTimeout(() => {
      if (!active) return;
      setLoading((prev) => {
        if (prev) setError("Menu load hone me time lag raha hai. Internet check karke refresh karein.");
        return false;
      });
    }, 10000);

    return () => {
      active = false;
      window.clearTimeout(timer);
      unsub();
    };
  }, []);

  const isCabinTable = table !== null
    && cabinPricing?.enabled === true
    && Array.isArray(cabinPricing.cabinTables)
    && cabinPricing.cabinTables.some((cabinTable) => Number(cabinTable) === table);
  const priceFor = useCallback((price) => {
    const basePrice = Number(price) || 0;
    const value = Number(cabinPricing?.value);
    if (!isCabinTable || !Number.isFinite(value) || value <= 0) return basePrice;

    const adjustment = cabinPricing.adjustmentType === "flat" ? value : basePrice * value / 100;
    const adjusted = cabinPricing.adjustmentDirection === "decrease"
      ? basePrice - adjustment
      : basePrice + adjustment;
    return Math.max(0, Math.round(adjusted / 5) * 5);
  }, [cabinPricing, isCabinTable]);

  const handleScreenChange = (screen) => {
    if (screen === "order") {
      window.location.assign(buildMenuOrderPath(table));
      return;
    }

    const params = new URLSearchParams();
    if (table !== null) params.set("table", String(table));
    params.set("tableView", "welcome");
    window.location.assign(`/?${params.toString()}`);
  };

  if (loading) {
    return (
      <main className="table-qr-screen table-qr-book" role="status" aria-label="Loading menu">
        <p style={{ margin: "auto", padding: 24, color: "#f5f1e8", textAlign: "center" }}>Loading menu…</p>
      </main>
    );
  }

  if (error) {
    return (
      <main className="table-qr-screen table-qr-book">
        <p role="alert" style={{ margin: "auto", padding: 24, color: "#f5f1e8", textAlign: "center" }}>{error}</p>
      </main>
    );
  }

  return (
    <TableQrExperience
      screen="menu"
      table={table}
      isCabin={isCabinTable}
      menu={menu}
      priceFor={priceFor}
      onScreenChange={handleScreenChange}
      showMenuImages={showMenuImages}
    />
  );
}
