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
      className="fixed inset-0 z-[170] flex items-end justify-center bg-black/50"
    >
      <div
        className="ep-cust-sheet flex max-h-[88dvh] w-full max-w-[430px] flex-col overflow-hidden rounded-t-3xl bg-white text-[#1C1C1C] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex-1 overflow-y-auto">
          {showImage && (
            <div className="relative grid h-[220px] w-full place-items-center bg-[#F4F5F7]">
              {imgSrc ? (
                <img
                  src={imgSrc}
                  alt={item.name}
                  className="h-full w-full object-cover"
                  onError={(e) => { e.currentTarget.style.display = "none"; }}
                />
              ) : (
                <span className="text-[56px]">🍽️</span>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dish details"
                className="ep-z-compact absolute right-3 top-3 grid h-9 w-9 cursor-pointer place-items-center rounded-full border-0 bg-white/95 text-xl font-medium text-[#1C1C1C] shadow-md"
              >
                ×
              </button>
              {item.veg !== undefined && (
                <span
                  className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-white/95 px-2.5 py-1 text-[11px] font-bold shadow-sm"
                  style={{ color: item.veg ? "#1C9D49" : "#E23744" }}
                >
                  <span className={`ep-z-veg-badge${item.veg ? "" : " is-nonveg"}`} />
                  {item.veg ? "Pure Veg" : "Non-Veg"}
                </span>
              )}
            </div>
          )}

          <div className="px-4 pb-4 pt-4">
            {!showImage && (
              <div className="mb-2 flex items-center justify-between">
                {item.veg !== undefined ? (
                  <span
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold"
                    style={{ color: item.veg ? "#1C9D49" : "#E23744" }}
                  >
                    <span className={`ep-z-veg-badge${item.veg ? "" : " is-nonveg"}`} />
                    {item.veg ? "Pure Veg" : "Non-Veg"}
                  </span>
                ) : <span />}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close dish details"
                  className="ep-z-compact grid h-9 w-9 cursor-pointer place-items-center rounded-full border border-gray-200 bg-[#F4F5F7] text-lg text-[#1C1C1C]"
                >
                  ×
                </button>
              </div>
            )}

            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="m-0 text-xl font-bold leading-snug text-[#1C1C1C]" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>
                  {item.name}
                </h3>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  {item.isBestseller && (
                    <span className="rounded-full bg-[#EEF4FF] px-2.5 py-0.5 text-[11px] font-bold text-[#2563EB]">
                      ★ Bestseller
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 rounded-md bg-[#1C9D49] px-1.5 py-0.5 text-[11px] font-bold text-white">
                    4.4 ★
                  </span>
                  {item.portion && (
                    <span className="rounded-full bg-[#F4F5F7] px-2.5 py-0.5 text-[11px] font-semibold text-[#1C1C1C]">
                      {item.portion}
                    </span>
                  )}
                  {item.category && (
                    <span className="text-xs font-medium text-[#6B7280]">{item.category}</span>
                  )}
                </div>
              </div>
              <div className="shrink-0 text-xl font-bold text-[#1C1C1C]" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>
                {formatPrice(displayPrice)}
              </div>
            </div>

            {item.desc && (
              <p className="mt-3 text-[13.5px] leading-relaxed text-[#4B5563]">
                {item.desc}
              </p>
            )}

            <div className="mt-4">
              <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                Add cooking instructions (optional)
              </div>
              <div className="ep-cust-chip-row">
                {DISH_PREFERENCE_CHIPS.map((chip) => {
                  const active = hasInstructionChip(notes, chip);
                  return (
                    <button
                      key={chip}
                      type="button"
                      className={`ep-cust-pref-chip ep-z-compact${active ? " is-active" : ""}`}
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
          className="flex shrink-0 items-center gap-3 border-t border-gray-100 bg-white px-4 pt-3"
          style={{ paddingBottom: "calc(14px + env(safe-area-inset-bottom))" }}
        >
          {!unavailable && (
            <div className="flex h-12 shrink-0 items-center overflow-hidden rounded-xl border border-[#E23744] bg-[#FFF1F2]">
              <button
                type="button"
                aria-label="Decrease quantity"
                onClick={() => setSelectedQty((q) => Math.max(1, q - 1))}
                className="h-full w-10 cursor-pointer border-0 bg-transparent text-xl font-bold text-[#E23744]"
              >
                −
              </button>
              <strong className="min-w-[26px] text-center text-[15px] font-bold text-[#1C1C1C]">{selectedQty}</strong>
              <button
                type="button"
                aria-label="Increase quantity"
                onClick={() => setSelectedQty((q) => Math.min(20, q + 1))}
                className="h-full w-10 cursor-pointer border-0 bg-transparent text-xl font-bold text-[#E23744]"
              >
                +
              </button>
            </div>
          )}
          <button
            type="button"
            disabled={unavailable}
            onClick={handleConfirm}
            className="ep-cust-press h-12 flex-1 rounded-xl border-0 text-[15px] font-bold"
            style={{
              background: unavailable ? "#E5E7EB" : "#E23744",
              color: unavailable ? "#6B7280" : "#fff",
              cursor: unavailable ? "not-allowed" : "pointer",
            }}
          >
            {unavailable
              ? "Currently Out of Stock"
              : `${currentQty > 0 ? "Update item" : "Add item"} · ${formatPrice(totalPreview)}`}
          </button>
        </div>
      </div>
    </div>
  );
});

export default DishDetailSheet;
