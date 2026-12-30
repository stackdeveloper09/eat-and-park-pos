import { memo, useEffect } from "react";
import { optimizeImageUrl } from "./orderTracking";

const UpsellPairSheet = memo(function UpsellPairSheet({
  open,
  items = [],
  cart = {},
  getQty,
  getPrice,
  formatPrice,
  showImage = true,
  onSetQty,
  onClose,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || items.length === 0) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pair with your order"
      onClick={onClose}
      className="fixed inset-0 z-[180] flex items-end justify-center bg-black/50"
    >
      <div
        className="ep-cust-sheet flex max-h-[80dvh] w-full max-w-[430px] flex-col overflow-hidden rounded-t-3xl bg-[#F4F5F7] text-[#1C1C1C] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-gray-200 bg-white px-4 py-3">
          <div>
            <div className="text-base font-bold text-[#1C1C1C]" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>
              Complete your meal
            </div>
            <div className="text-[11px] text-[#6B7280]">Popular add-ons & pairings</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pairings"
            className="ep-z-compact grid h-9 w-9 cursor-pointer place-items-center rounded-full border-0 bg-[#F4F5F7] text-lg text-[#1C1C1C]"
          >
            ×
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5">
          <div className="grid grid-cols-2 gap-2.5">
            {items.map((sug) => {
              const qty = getQty(cart[sug.id]);
              const imgSrc = optimizeImageUrl(sug.image || sug.imageUrl, 320);
              return (
                <div
                  key={sug.id}
                  className="flex flex-col overflow-hidden rounded-2xl border border-gray-100 bg-white p-2.5 shadow-xs"
                >
                  {showImage && (
                    <div className="relative mb-2 grid h-24 w-full place-items-center overflow-hidden rounded-xl bg-[#F4F5F7]">
                      {imgSrc ? (
                        <img
                          src={imgSrc}
                          alt={sug.name}
                          loading="lazy"
                          className="h-full w-full object-cover"
                          onError={(e) => { e.currentTarget.style.display = "none"; }}
                        />
                      ) : (
                        <span className="text-3xl">🍽️</span>
                      )}
                      {sug.veg !== undefined && (
                        <span className={`ep-z-veg-badge absolute left-1.5 top-1.5${sug.veg ? "" : " is-nonveg"}`} />
                      )}
                    </div>
                  )}
                  <div className="flex items-start gap-1">
                    {!showImage && sug.veg !== undefined && (
                      <span className={`ep-z-veg-badge mt-0.5${sug.veg ? "" : " is-nonveg"}`} />
                    )}
                    <div className="line-clamp-2 text-[12.5px] font-semibold leading-snug text-[#1C1C1C]">
                      {sug.name}
                    </div>
                  </div>
                  <div className="mt-auto flex items-center justify-between gap-1.5 pt-2">
                    <strong className="text-[13px] font-bold text-[#1C1C1C]">
                      {formatPrice(getPrice(sug.price))}
                    </strong>
                    {qty === 0 ? (
                      <button
                        type="button"
                        onClick={() => onSetQty(sug.id, 1)}
                        className="ep-z-compact ep-cust-press h-8 cursor-pointer rounded-lg border border-[#E23744] bg-[#FFF1F2] px-2.5 text-[11.5px] font-extrabold text-[#E23744]"
                      >
                        ADD +
                      </button>
                    ) : (
                      <div className="flex h-8 items-center rounded-lg bg-[#E23744] text-white">
                        <button
                          type="button"
                          onClick={() => onSetQty(sug.id, qty - 1)}
                          aria-label={`Remove one ${sug.name}`}
                          className="ep-z-compact h-full w-6 cursor-pointer border-0 bg-transparent text-sm font-bold text-white"
                        >
                          −
                        </button>
                        <span className="min-w-[16px] text-center text-[11.5px] font-bold">{qty}</span>
                        <button
                          type="button"
                          onClick={() => onSetQty(sug.id, qty + 1)}
                          aria-label={`Add one ${sug.name}`}
                          className="ep-z-compact h-full w-6 cursor-pointer border-0 bg-transparent text-sm font-bold text-white"
                        >
                          +
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div
          className="shrink-0 border-t border-gray-200 bg-white px-4 pt-3"
          style={{ paddingBottom: "calc(14px + env(safe-area-inset-bottom))" }}
        >
          <button
            type="button"
            onClick={onClose}
            className="ep-cust-press h-12 w-full cursor-pointer rounded-xl border-0 bg-[#E23744] text-[15px] font-bold text-white shadow-md"
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );
});

export default UpsellPairSheet;
