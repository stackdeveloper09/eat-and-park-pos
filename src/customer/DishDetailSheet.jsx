import { memo, useEffect, useState } from "react";
import { DISH_PREFERENCE_CHIPS, hasInstructionChip, optimizeImageUrl, toggleInstructionChip } from "./orderTracking";

const DishDetailSheet = memo(function DishDetailSheet({
  item,
  currentQty,
  displayPrice,
  formatPrice,
  showImage,
  notes,
  onToggleNote,
  onSetQty,
  onClose,
}) {
  const [selectedQty, setSelectedQty] = useState(Math.max(1, currentQty || 1));

  useEffect(() => {
    setSelectedQty(Math.max(1, currentQty || 1));
  }, [item?.id, currentQty]);

  useEffect(() => {
    if (!item) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [item, onClose]);

  if (!item) return null;

  const imgSrc = optimizeImageUrl(item.image || item.imageUrl, 720);
  const unavailable = item.available === false;
  const totalPreview = displayPrice * selectedQty;

  const handleConfirm = () => {
    if (unavailable) return;
    onSetQty(item.id, selectedQty);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.name}
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 170,
        background: "rgba(0, 0, 0, 0.45)",
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
      }}
    >
      <div
        className="ep-cust-sheet"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 460,
          maxHeight: "88dvh",
          background: "#fff",
          color: "#1f1f1f",
          borderRadius: "24px 24px 0 0",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 -12px 40px rgba(0, 0, 0, 0.18)",
        }}
      >
        <div style={{ overflowY: "auto", flex: "1 1 auto" }}>
          {showImage && (
            <div style={{ position: "relative", width: "100%", height: 220, background: "#f4f4f5", display: "grid", placeItems: "center" }}>
              {imgSrc ? (
                <img
                  src={imgSrc}
                  alt={item.name}
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                  onError={(e) => { e.currentTarget.style.display = "none"; }}
                />
              ) : (
                <span style={{ fontSize: 56 }}>🍽️</span>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dish details"
                style={{
                  position: "absolute",
                  top: 12,
                  right: 12,
                  width: 40,
                  height: 40,
                  borderRadius: "50%",
                  border: "none",
                  background: "rgba(255,255,255,0.92)",
                  color: "#1f1f1f",
                  fontSize: 20,
                  cursor: "pointer",
                  boxShadow: "0 4px 12px rgba(0,0,0,0.14)",
                }}
              >
                ×
              </button>
              {item.veg !== undefined && (
                <span
                  style={{
                    position: "absolute",
                    bottom: 12,
                    left: 12,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "5px 10px",
                    borderRadius: 999,
                    background: "rgba(255,255,255,0.94)",
                    fontSize: 11,
                    fontWeight: 700,
                    color: item.veg ? "#15803d" : "#b91c1c",
                  }}
                >
                  <span style={{ width: 8, height: 8, borderRadius: "50%", background: item.veg ? "#15803d" : "#b91c1c" }} />
                  {item.veg ? "Pure Veg" : "Non-Veg"}
                </span>
              )}
            </div>
          )}

          <div style={{ padding: "18px 18px 14px" }}>
            {!showImage && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                {item.veg !== undefined ? (
                  <span style={{ fontSize: 11, fontWeight: 700, color: item.veg ? "#15803d" : "#b91c1c" }}>
                    {item.veg ? "● Pure Veg" : "● Non-Veg"}
                  </span>
                ) : <span />}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close dish details"
                  style={{ width: 38, height: 38, borderRadius: "50%", border: "1px solid #eeeeee", background: "#f4f4f5", fontSize: 18, cursor: "pointer" }}
                >
                  ×
                </button>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
              <div>
                <h3 style={{ margin: 0, fontFamily: "Poppins, system-ui, sans-serif", fontSize: 20, fontWeight: 700, color: "#1f1f1f", lineHeight: 1.25 }}>
                  {item.name}
                </h3>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 6 }}>
                  {item.isBestseller && (
                    <span style={{ padding: "3px 9px", borderRadius: 999, background: "#fff3ea", color: "#c2410c", fontSize: 11, fontWeight: 700 }}>
                      ★ Bestseller
                    </span>
                  )}
                  {item.portion && (
                    <span style={{ padding: "3px 9px", borderRadius: 999, background: "#f4f4f5", color: "#1f1f1f", fontSize: 11, fontWeight: 600 }}>
                      {item.portion}
                    </span>
                  )}
                  {item.category && (
                    <span style={{ fontSize: 12, color: "#6b6b6b", fontWeight: 500 }}>{item.category}</span>
                  )}
                </div>
              </div>
              <div style={{ fontFamily: "Poppins, system-ui, sans-serif", fontSize: 20, fontWeight: 700, color: "#c2410c", flexShrink: 0 }}>
                {formatPrice(displayPrice)}
              </div>
            </div>

            {item.desc && (
              <p style={{ margin: "12px 0 0", fontSize: 13.5, lineHeight: 1.55, color: "#52525b" }}>
                {item.desc}
              </p>
            )}

            <div style={{ marginTop: 18 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#6b6b6b", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 8 }}>
                Customize taste (optional)
              </div>
              <div className="ep-cust-chip-row">
                {DISH_PREFERENCE_CHIPS.map((chip) => {
                  const active = hasInstructionChip(notes, chip);
                  return (
                    <button
                      key={chip}
                      type="button"
                      className={`ep-cust-pref-chip${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => onToggleNote(toggleInstructionChip(notes, chip))}
                    >
                      {active ? "✓ " : ""}{chip}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div
          style={{
            flexShrink: 0,
            padding: "12px 16px calc(14px + env(safe-area-inset-bottom))",
            borderTop: "1px solid #eeeeee",
            background: "#fff",
            display: "flex",
            alignItems: "center",
            gap: 12,
          }}
        >
          {!unavailable && (
            <div style={{ display: "flex", alignItems: "center", border: "1.5px solid #c2410c", borderRadius: 14, height: 50, overflow: "hidden", flexShrink: 0 }}>
              <button
                type="button"
                aria-label="Decrease quantity"
                onClick={() => setSelectedQty((q) => Math.max(1, q - 1))}
                style={{ width: 42, height: "100%", border: 0, background: "#fff", color: "#c2410c", fontSize: 20, fontWeight: 700, cursor: "pointer" }}
              >
                −
              </button>
              <strong style={{ minWidth: 28, textAlign: "center", fontSize: 15, color: "#1f1f1f" }}>{selectedQty}</strong>
              <button
                type="button"
                aria-label="Increase quantity"
                onClick={() => setSelectedQty((q) => Math.min(20, q + 1))}
                style={{ width: 42, height: "100%", border: 0, background: "#fff", color: "#c2410c", fontSize: 20, fontWeight: 700, cursor: "pointer" }}
              >
                +
              </button>
            </div>
          )}
          <button
            type="button"
            disabled={unavailable}
            onClick={handleConfirm}
            className="ep-cust-press"
            style={{
              flex: 1,
              height: 50,
              border: 0,
              borderRadius: 14,
              background: unavailable ? "#e4e4e7" : "#c2410c",
              color: unavailable ? "#71717a" : "#fff",
              fontSize: 15,
              fontWeight: 700,
              cursor: unavailable ? "not-allowed" : "pointer",
            }}
          >
            {unavailable
              ? "Currently Out of Stock"
              : `${currentQty > 0 ? "Update Cart" : "Add to Order"} · ${formatPrice(totalPreview)}`}
          </button>
        </div>
      </div>
    </div>
  );
});

export default DishDetailSheet;
