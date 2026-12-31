import { useEffect, useMemo, useState } from "react";
import { deleteDoc, doc, onSnapshot, setDoc, updateDoc } from "firebase/firestore";
import {
  aggregateFoodPreferenceTotals,
  buildEventShareMessage,
  DEFAULT_FEATURED_EVENT,
  DEFAULT_FOOD_PREFERENCE_PRESETS,
  formatFoodPreferenceBreakdown,
  getBookingPaymentAmounts,
  getEventBookingShareUrl,
  normalizeEventPassTiers,
  normalizeFeaturedEvent,
  parseFoodPreferenceOptions,
} from "../lib/eventBooking";

export default function StaffEventBookingsPanel({ db, bookings = [], isOwner = false, isMobile = false, C, toast }) {
  const [filter, setFilter] = useState("all"); // all | event | party | table
  const [eventCfg, setEventCfg] = useState(DEFAULT_FEATURED_EVENT);
  const [editorOpen, setEditorOpen] = useState(true);
  const [saving, setSaving] = useState(false);
  const shareUrl = getEventBookingShareUrl(typeof window !== "undefined" ? window.location.origin : "");
  const copyShareLink = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        toast?.("🔗 Direct booking link copied!", "success");
      } else {
        window.prompt("Copy event booking link:", shareUrl);
      }
    } catch {
      window.prompt("Copy event booking link:", shareUrl);
    }
  };

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, "settings", "featuredEvent"),
      (snap) => {
        if (snap.exists()) setEventCfg(normalizeFeaturedEvent(snap.data()));
      },
      () => {},
    );
    return () => unsub();
  }, [db]);

  const sortedBookings = useMemo(
    () => [...bookings].sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)),
    [bookings],
  );

  const eventBookings = useMemo(
    () => sortedBookings.filter((b) => b.type === "event"),
    [sortedBookings],
  );

  const eventStats = useMemo(() => {
    let guests = 0;
    let paidAmount = 0;
    let pendingAmount = 0;
    eventBookings.forEach((b) => {
      guests += Number(b.guests) || 0;
      const amt = Number(b.totalAmount) || 0;
      const payAmounts = getBookingPaymentAmounts(b);
      if (b.paymentStatus === "paid") {
        paidAmount += amt;
      } else if (b.paymentStatus === "advance_paid") {
        paidAmount += payAmounts.advanceAmount;
        pendingAmount += payAmounts.balanceAmount;
      } else {
        pendingAmount += amt;
      }
    });
    const foodTotals = aggregateFoodPreferenceTotals(eventBookings);
    return { count: eventBookings.length, guests, paidAmount, pendingAmount, foodTotals };
  }, [eventBookings]);

  const filtered = useMemo(() => {
    if (filter === "all") return sortedBookings;
    if (filter === "table") return sortedBookings.filter((b) => b.type !== "event" && b.type !== "party");
    return sortedBookings.filter((b) => b.type === filter);
  }, [filter, sortedBookings]);

  const saveEventBanner = async (override = null) => {
    const next = normalizeFeaturedEvent({
      ...(override || eventCfg),
      updatedAt: Date.now(),
    });
    setSaving(true);
    try {
      await setDoc(doc(db, "settings", "featuredEvent"), next, { merge: true });
      setEventCfg(next);
      toast?.(
        next.enabled
          ? `🎉 "${next.title}" banner app par LIVE flash ho raha hai!`
          : "Event banner app se band kar diya gaya.",
        "success",
      );
    } catch (err) {
      toast?.("Event banner save nahi hua: " + (err?.message || err), "error");
    } finally {
      setSaving(false);
    }
  };

  const activeFoodOptions = parseFoodPreferenceOptions(eventCfg.foodPreferenceOptions);
  const toggleFoodPreset = (preset) => {
    const current = parseFoodPreferenceOptions(eventCfg.foodPreferenceOptions);
    const exists = current.some((o) => o.toLowerCase() === preset.toLowerCase());
    const next = exists
      ? current.filter((o) => o.toLowerCase() !== preset.toLowerCase())
      : [...current, preset];
    setEventCfg((p) => ({
      ...p,
      foodPreferenceEnabled: true,
      foodPreferenceOptions: next.join(", "),
    }));
  };

  const inputStyle = {
    width: "100%",
    boxSizing: "border-box",
    padding: "9px 11px",
    borderRadius: 8,
    border: `1px solid ${C.line}`,
    background: C.bg,
    color: C.ink,
    fontSize: 13,
    fontFamily: "inherit",
    outline: "none",
  };

  const labelStyle = {
    display: "block",
    fontSize: 11,
    fontWeight: 700,
    color: C.gray,
    marginBottom: 4,
  };

  const pillBtn = (active) => ({
    padding: "6px 12px",
    borderRadius: 999,
    border: `1px solid ${active ? C.accent || "#F97316" : C.line}`,
    background: active ? C.accent || "#F97316" : C.card,
    color: active ? "#fff" : C.ink,
    fontWeight: 800,
    fontSize: 12,
    cursor: "pointer",
    fontFamily: "inherit",
  });

  const paymentBadge = (b) => {
    const amounts = getBookingPaymentAmounts(b);
    if (b.paymentStatus === "paid") {
      return { label: "PAID", bg: C.greenLight, color: C.green };
    }
    if (b.paymentStatus === "advance_paid") {
      return { label: `ADV ₹${amounts.advanceAmount} PAID`, bg: C.greenLight, color: C.green };
    }
    if (b.paymentStatus === "advance_pending") {
      return { label: `ADV ₹${amounts.advanceAmount} PENDING`, bg: C.amberLight, color: C.amber };
    }
    if (b.paymentStatus === "payment_initiated") {
      return { label: "UPI PENDING", bg: C.amberLight, color: C.amber };
    }
    return { label: "PAY AT VENUE", bg: C.bg, color: C.gray };
  };

  return (
    <div style={{ textAlign: "left" }}>
      <h2 style={{ margin: "0 0 12px", fontSize: isMobile ? 18 : 22, fontWeight: 800, color: C.ink }}>
        Bookings ({bookings.length})
      </h2>

      {/* Live Event Banner Config (Admin/Owner) */}
      <div style={{ background: C.card, border: `1.5px solid ${eventCfg.enabled ? "#F59E0B" : C.line}`, borderRadius: 14, padding: 14, marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 15, fontWeight: 800, color: C.ink }}>🎉 App Event Flash Banner</span>
              <span style={{ fontSize: 10, fontWeight: 800, padding: "2px 8px", borderRadius: 999, background: eventCfg.enabled ? C.greenLight : C.bg, color: eventCfg.enabled ? C.green : C.gray }}>
                {eventCfg.enabled ? "● LIVE ON APP" : "OFF"}
              </span>
            </div>
            <div style={{ fontSize: 11.5, color: C.gray, marginTop: 2 }}>
              Customer app par banner flash karega + Book Now + Bill + UPI Payment yahan save hoga.
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {isOwner && (
              <button
                type="button"
                disabled={saving}
                onClick={() => saveEventBanner({ ...eventCfg, enabled: !eventCfg.enabled })}
                style={{
                  padding: "7px 12px",
                  borderRadius: 9,
                  border: "none",
                  background: eventCfg.enabled ? C.red : C.green,
                  color: "#fff",
                  fontWeight: 800,
                  fontSize: 12,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                {eventCfg.enabled ? "Stop Banner" : "▶ Flash Live"}
              </button>
            )}
            <button
              type="button"
              onClick={() => setEditorOpen((v) => !v)}
              style={{ padding: "7px 10px", borderRadius: 9, border: `1px solid ${C.line}`, background: "transparent", color: C.ink, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
            >
              {editorOpen ? "Hide" : "Edit"}
            </button>
          </div>
        </div>

        {/* Direct Shareable Booking Link */}
        <div style={{ marginTop: 10, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", background: C.bg, border: `1px dashed ${eventCfg.enabled ? "#F59E0B" : C.line}`, borderRadius: 10, padding: "8px 10px" }}>
          <div style={{ minWidth: 0, flex: "1 1 200px" }}>
            <div style={{ fontSize: 10, fontWeight: 800, color: C.gray, textTransform: "uppercase", letterSpacing: "0.04em" }}>
              🔗 Direct Event Booking Link {eventCfg.enabled ? "(Live)" : "(Banner ON karne par khulega)"}
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.ink, wordBreak: "break-all", marginTop: 1 }}>
              {shareUrl}
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={copyShareLink}
              style={{ padding: "6px 11px", borderRadius: 8, border: `1px solid ${C.line}`, background: C.card, color: C.ink, fontWeight: 800, fontSize: 11.5, cursor: "pointer", fontFamily: "inherit" }}
            >
              📋 Copy Link
            </button>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(buildEventShareMessage(eventCfg, shareUrl))}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{ padding: "6px 11px", borderRadius: 8, background: "#25D366", color: "#fff", textDecoration: "none", fontWeight: 800, fontSize: 11.5, display: "inline-flex", alignItems: "center" }}
            >
              📲 WhatsApp Share
            </a>
            <a
              href={shareUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ padding: "6px 11px", borderRadius: 8, border: `1px solid #F59E0B`, background: "#FFF7ED", color: "#C2410C", textDecoration: "none", fontWeight: 800, fontSize: 11.5, display: "inline-flex", alignItems: "center" }}
            >
              Open ↗
            </a>
          </div>
        </div>

        {/* Event summary strip */}
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "repeat(2, 1fr)" : "repeat(4, 1fr)", gap: 8, marginTop: 12 }}>
          <div style={{ background: C.bg, border: `1px solid ${C.line}`, borderRadius: 10, padding: "8px 10px" }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: C.gray }}>EVENT BOOKINGS</div>
            <div style={{ fontSize: 16, fontWeight: 800, color: C.ink }}>{eventStats.count}</div>
          </div>
          <div style={{ background: C.bg, border: `1px solid ${C.line}`, borderRadius: 10, padding: "8px 10px" }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: C.gray }}>TOTAL GUESTS</div>
            <div style={{ fontSize: 16, fontWeight: 800, color: C.ink }}>{eventStats.guests}</div>
          </div>
          <div style={{ background: C.bg, border: `1px solid ${C.line}`, borderRadius: 10, padding: "8px 10px" }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: C.gray }}>PAID REVENUE</div>
            <div style={{ fontSize: 16, fontWeight: 800, color: C.green }}>₹{eventStats.paidAmount}</div>
          </div>
          <div style={{ background: C.bg, border: `1px solid ${C.line}`, borderRadius: 10, padding: "8px 10px" }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: C.gray }}>PENDING</div>
            <div style={{ fontSize: 16, fontWeight: 800, color: C.amber }}>₹{eventStats.pendingAmount}</div>
          </div>
        </div>
        {Object.keys(eventStats.foodTotals).length > 0 && (
          <div style={{ marginTop: 8, display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, background: C.bg, border: `1px solid ${C.line}`, borderRadius: 10, padding: "7px 10px" }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: C.gray }}>🍽️ Meal Split:</span>
            {Object.entries(eventStats.foodTotals).map(([label, count]) => {
              const low = label.toLowerCase();
              const isNonVeg = low.includes("non");
              const isVeg = !isNonVeg && (low.includes("veg") || low.includes("jain"));
              const color = isNonVeg ? "#DC2626" : isVeg ? C.green : "#C2410C";
              const bg = isNonVeg ? "#FEF2F2" : isVeg ? C.greenLight : "#FFF7ED";
              return (
                <span
                  key={label}
                  style={{ fontSize: 11, fontWeight: 800, padding: "2px 8px", borderRadius: 999, background: bg, color, border: `1px solid ${color}` }}
                >
                  {label}: {count}
                </span>
              );
            })}
          </div>
        )}

        {isOwner && editorOpen && (
          <div style={{ marginTop: 12, display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(3, 1fr)", gap: 10 }}>
            <div>
              <label style={labelStyle}>Event Title</label>
              <input value={eventCfg.title} onChange={(e) => setEventCfg((p) => ({ ...p, title: e.target.value }))} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Badge</label>
              <input value={eventCfg.badge} onChange={(e) => setEventCfg((p) => ({ ...p, badge: e.target.value }))} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Price per Guest (₹)</label>
              <input type="number" min={0} value={eventCfg.pricePerGuest} onChange={(e) => setEventCfg((p) => ({ ...p, pricePerGuest: e.target.value }))} style={inputStyle} />
            </div>
            <div style={{ gridColumn: isMobile ? "auto" : "span 2" }}>
              <label style={labelStyle}>Subtitle / Highlights</label>
              <input value={eventCfg.subtitle} onChange={(e) => setEventCfg((p) => ({ ...p, subtitle: e.target.value }))} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>CTA Button</label>
              <input value={eventCfg.ctaLabel} onChange={(e) => setEventCfg((p) => ({ ...p, ctaLabel: e.target.value }))} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Event Date</label>
              <input type="date" value={eventCfg.date} onChange={(e) => setEventCfg((p) => ({ ...p, date: e.target.value }))} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Time</label>
              <input value={eventCfg.time} onChange={(e) => setEventCfg((p) => ({ ...p, time: e.target.value }))} placeholder="08:00 PM" style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Note</label>
              <input value={eventCfg.note} onChange={(e) => setEventCfg((p) => ({ ...p, note: e.target.value }))} style={inputStyle} />
            </div>

            {/* Entry Pass Pricing Tiers */}
            <div style={{ gridColumn: isMobile ? "auto" : "span 3", background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, padding: 12 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: C.ink }}>🎟️ Entry Pass Pricing Tiers</div>
                  <div style={{ fontSize: 11, color: C.gray }}>
                    Solo Veg (₹699), Solo Non-Veg (₹799), Couple Entry (₹1199) jaise alag-alag pass prices set karein.
                  </div>
                </div>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: C.ink, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={eventCfg.passPricingEnabled !== false}
                    onChange={(e) => setEventCfg((p) => ({ ...p, passPricingEnabled: e.target.checked }))}
                  />
                  <span>Enable Pass Tiers</span>
                </label>
              </div>
              {eventCfg.passPricingEnabled !== false && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {normalizeEventPassTiers(eventCfg.passTiers).map((tier, idx) => (
                    <div
                      key={tier.id}
                      style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "2fr 1fr 0.8fr 1fr", gap: 8, alignItems: "end", background: C.card, border: `1px solid ${C.line}`, borderRadius: 10, padding: 8 }}
                    >
                      <div style={{ gridColumn: isMobile ? "span 2" : "auto" }}>
                        <label style={labelStyle}>Pass Name</label>
                        <input
                          value={tier.label}
                          onChange={(e) => {
                            const list = normalizeEventPassTiers(eventCfg.passTiers);
                            list[idx] = { ...list[idx], label: e.target.value };
                            setEventCfg((p) => ({ ...p, passTiers: list }));
                          }}
                          style={inputStyle}
                        />
                      </div>
                      <div>
                        <label style={labelStyle}>Price (₹)</label>
                        <input
                          type="number"
                          min={0}
                          max={100000}
                          value={tier.price}
                          onChange={(e) => {
                            const list = normalizeEventPassTiers(eventCfg.passTiers);
                            list[idx] = { ...list[idx], price: e.target.value };
                            setEventCfg((p) => ({ ...p, passTiers: list }));
                          }}
                          style={inputStyle}
                        />
                      </div>
                      <div>
                        <label style={labelStyle}>Guests</label>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={tier.guests}
                          onChange={(e) => {
                            const list = normalizeEventPassTiers(eventCfg.passTiers);
                            list[idx] = { ...list[idx], guests: e.target.value };
                            setEventCfg((p) => ({ ...p, passTiers: list }));
                          }}
                          style={inputStyle}
                        />
                      </div>
                      <div style={{ gridColumn: isMobile ? "span 2" : "auto" }}>
                        <label style={labelStyle}>Fixed Food Type</label>
                        <select
                          value={tier.foodType || ""}
                          onChange={(e) => {
                            const list = normalizeEventPassTiers(eventCfg.passTiers);
                            list[idx] = { ...list[idx], foodType: e.target.value };
                            setEventCfg((p) => ({ ...p, passTiers: list }));
                          }}
                          style={inputStyle}
                        >
                          <option value="">Guest chooses (Veg / Non-Veg)</option>
                          <option value="Veg">Fixed: Veg</option>
                          <option value="Non-Veg">Fixed: Non-Veg</option>
                          <option value="Both">Fixed: Both</option>
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Food Preference Section */}
            <div style={{ gridColumn: isMobile ? "auto" : "span 3", background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, padding: 12 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: C.ink }}>🍽️ Food Preference</div>
                  <div style={{ fontSize: 11, color: C.gray }}>
                    Customer har guest ke liye food preference split select kar sakega (jaise 3 Non-Veg, 1 Veg) — receipt, WhatsApp aur booking card par dikhega.
                  </div>
                </div>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: C.ink, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={eventCfg.foodPreferenceEnabled !== false}
                    onChange={(e) => setEventCfg((p) => ({ ...p, foodPreferenceEnabled: e.target.checked }))}
                  />
                  <span>Enable on Booking Form</span>
                </label>
              </div>

              {eventCfg.foodPreferenceEnabled !== false && (
                <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
                  <div>
                    <label style={labelStyle}>Quick Presets (tap to add/remove)</label>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {DEFAULT_FOOD_PREFERENCE_PRESETS.map((preset) => {
                        const selected = activeFoodOptions.some((o) => o.toLowerCase() === preset.toLowerCase());
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => toggleFoodPreset(preset)}
                            style={{
                              padding: "5px 11px",
                              borderRadius: 999,
                              border: `1px solid ${selected ? "#16A34A" : C.line}`,
                              background: selected ? C.greenLight : C.card,
                              color: selected ? C.green : C.ink,
                              fontSize: 11.5,
                              fontWeight: 700,
                              cursor: "pointer",
                              fontFamily: "inherit",
                            }}
                          >
                            {selected ? "✓ " : "+ "}{preset}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 10 }}>
                    <div>
                      <label style={labelStyle}>Options (comma separated)</label>
                      <input
                        value={eventCfg.foodPreferenceOptions || ""}
                        onChange={(e) => setEventCfg((p) => ({ ...p, foodPreferenceOptions: e.target.value }))}
                        placeholder="Veg, Non-Veg, Both, Jain"
                        style={inputStyle}
                      />
                    </div>
                    <div>
                      <label style={labelStyle}>Food Menu / Preference Note (optional)</label>
                      <input
                        value={eventCfg.foodPreferenceNote || ""}
                        onChange={(e) => setEventCfg((p) => ({ ...p, foodPreferenceNote: e.target.value }))}
                        placeholder="e.g. Unlimited Veg & Non-Veg starters included"
                        style={inputStyle}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Pay at Venue Minimal Advance Rule */}
            <div style={{ gridColumn: isMobile ? "auto" : "span 3", background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, padding: 12 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: C.ink }}>🛡️ Pay at Venue Minimal Advance Rule</div>
                  <div style={{ fontSize: 11, color: C.gray }}>
                    Fake booking rokne ke liye Pay at Venue choose karne par guest ko minimal advance abhi UPI se pay karna hoga.
                  </div>
                </div>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: C.ink, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={eventCfg.venueAdvanceEnabled !== false}
                    onChange={(e) => setEventCfg((p) => ({ ...p, venueAdvanceEnabled: e.target.checked }))}
                  />
                  <span>Require Advance</span>
                </label>
              </div>
              {eventCfg.venueAdvanceEnabled !== false && (
                <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 10 }}>
                  <div>
                    <label style={labelStyle}>Advance Type</label>
                    <select
                      value={eventCfg.venueAdvanceType === "per_guest" ? "per_guest" : "flat"}
                      onChange={(e) => setEventCfg((p) => ({ ...p, venueAdvanceType: e.target.value }))}
                      style={inputStyle}
                    >
                      <option value="flat">Fixed Amount (per booking)</option>
                      <option value="per_guest">Per Guest (₹ × guests)</option>
                    </select>
                  </div>
                  <div>
                    <label style={labelStyle}>
                      {eventCfg.venueAdvanceType === "per_guest" ? "Advance per Guest (₹)" : "Minimal Advance Amount (₹)"}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={eventCfg.venueAdvanceAmount ?? 100}
                      onChange={(e) => setEventCfg((p) => ({ ...p, venueAdvanceAmount: e.target.value }))}
                      style={inputStyle}
                    />
                  </div>
                </div>
              )}
            </div>

            <div style={{ gridColumn: isMobile ? "auto" : "span 3", display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                disabled={saving}
                onClick={() => saveEventBanner({ ...eventCfg, enabled: true })}
                style={{ padding: "10px 18px", border: "none", borderRadius: 10, background: "#F97316", color: "#fff", fontWeight: 800, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}
              >
                {saving ? "Saving..." : "🚀 Save & Flash on App"}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => saveEventBanner()}
                style={{ padding: "10px 16px", border: `1px solid ${C.line}`, borderRadius: 10, background: "transparent", color: C.ink, fontWeight: 800, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}
              >
                Save Only
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Filter pills */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
        <button type="button" onClick={() => setFilter("all")} style={pillBtn(filter === "all")}>All ({sortedBookings.length})</button>
        <button type="button" onClick={() => setFilter("event")} style={pillBtn(filter === "event")}>🎉 Events ({eventBookings.length})</button>
        <button type="button" onClick={() => setFilter("party")} style={pillBtn(filter === "party")}>🎊 Party ({sortedBookings.filter((b) => b.type === "party").length})</button>
        <button type="button" onClick={() => setFilter("table")} style={pillBtn(filter === "table")}>🍽️ Table ({sortedBookings.filter((b) => b.type !== "event" && b.type !== "party").length})</button>
      </div>

      {filtered.length === 0 && (
        <div style={{ textAlign: "center", padding: 36, color: C.gray, background: C.card, borderRadius: 12, border: `1px solid ${C.line}` }}>
          <div style={{ fontSize: 36, marginBottom: 8 }}>📅</div>
          <div style={{ fontSize: 13, fontWeight: 700 }}>Koi booking nahi</div>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {filtered.map((b) => {
          const isEvent = b.type === "event";
          const pay = isEvent ? paymentBadge(b) : null;
          return (
            <div key={b.id} style={{ background: C.card, border: `1px solid ${isEvent ? "#F59E0B" : C.line}`, borderRadius: 12, padding: 14, textAlign: "left" }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <div style={{ fontWeight: 800, fontSize: 14, color: C.ink }}>
                  {isEvent
                    ? `🎉 Event · ${b.eventTitle || "Special Event"}`
                    : b.type === "party"
                      ? "🎊 Party"
                      : `🍽️ Table${b.table ? ` ${b.table}` : ""}`}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {pay && (
                    <span style={{ background: pay.bg, color: pay.color, border: `1px solid ${pay.color}`, padding: "2px 9px", borderRadius: 10, fontSize: 10.5, fontWeight: 800 }}>
                      {pay.label}
                    </span>
                  )}
                  <span style={{ background: b.status === "confirmed" ? C.greenLight : C.amberLight, color: b.status === "confirmed" ? C.green : C.amber, padding: "2px 10px", borderRadius: 10, fontSize: 11, fontWeight: 800 }}>
                    {(b.status || "pending").toUpperCase()}
                  </span>
                </div>
              </div>

              <div style={{ fontSize: 12.5, color: C.ink, fontWeight: 700 }}>{b.name} · {b.phone}</div>
              <div style={{ fontSize: 11.5, color: C.gray, marginTop: 3 }}>
                {b.date} at {b.time}{b.table ? ` · Table ${b.table}` : ""} · {b.guests} guests
              </div>
              {isEvent && (() => {
                const payAmounts = getBookingPaymentAmounts(b);
                return (
                  <div style={{ fontSize: 12, fontWeight: 800, color: C.ink, marginTop: 5 }}>
                    Bill: ₹{Number(b.totalAmount) || 0}
                    <span style={{ fontWeight: 600, color: C.gray, fontSize: 11 }}>
                      {" "}({b.passSummary ? b.passSummary : Number(b.pricePerGuest) > 0 ? `₹${b.pricePerGuest} × ${b.guests}` : "Free pass"})
                    </span>
                    {payAmounts.isVenueAdvance && (
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: b.paymentStatus === "paid" ? C.green : C.amber, marginTop: 2 }}>
                        Advance: ₹{payAmounts.advanceAmount} · Venue Balance: ₹{payAmounts.balanceAmount}
                      </div>
                    )}
                  </div>
                );
              })()}
              {(b.foodPreference || formatFoodPreferenceBreakdown(b.foodPreferenceBreakdown)) && (
                <div style={{ marginTop: 5 }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, fontWeight: 800, padding: "2px 9px", borderRadius: 999, background: C.greenLight, color: C.green, border: `1px solid ${C.green}` }}>
                    🍽️ Food Pref: {b.foodPreference || formatFoodPreferenceBreakdown(b.foodPreferenceBreakdown)}
                  </span>
                </div>
              )}
              {b.notes && (
                <div style={{ fontSize: 11.5, color: C.gray, marginTop: 4 }}>Note: {b.notes}</div>
              )}

              <div style={{ display: "flex", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
                {isEvent && b.paymentStatus === "advance_pending" && (
                  <button
                    type="button"
                    onClick={async () => {
                      const amounts = getBookingPaymentAmounts(b);
                      try {
                        await updateDoc(doc(db, "bookings", b.id), {
                          status: "confirmed",
                          paymentStatus: "advance_paid",
                          advancePaidAt: Date.now(),
                          confirmedAt: Date.now(),
                        });
                        toast?.(`✅ Advance ₹${amounts.advanceAmount} Paid & Booking Confirmed!`, "success");
                      } catch (e) {
                        toast?.(e?.message || "Update failed", "error");
                      }
                    }}
                    style={{ background: "#0EA5E9", color: "#fff", border: "none", padding: "7px 12px", borderRadius: 8, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    ✅ Advance Paid (₹{getBookingPaymentAmounts(b).advanceAmount})
                  </button>
                )}
                {isEvent && b.paymentStatus !== "paid" && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await updateDoc(doc(db, "bookings", b.id), {
                          status: "confirmed",
                          paymentStatus: "paid",
                          paidAt: Date.now(),
                          confirmedAt: Date.now(),
                        });
                        toast?.("💰 Payment Paid & Booking Confirmed!", "success");
                      } catch (e) {
                        toast?.(e?.message || "Update failed", "error");
                      }
                    }}
                    style={{ background: C.green, color: "#fff", border: "none", padding: "7px 12px", borderRadius: 8, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    {b.paymentStatus === "advance_paid" ? "💰 Mark Full Paid" : "💰 Mark Paid & Confirm"}
                  </button>
                )}
                <a
                  href={`https://wa.me/91${b.phone}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    updateDoc(doc(db, "bookings", b.id), { status: "confirmed", confirmedAt: Date.now() }).catch(() => {});
                  }}
                  style={{ background: "#25D366", color: "#fff", padding: "7px 14px", borderRadius: 8, textDecoration: "none", fontWeight: 800, fontSize: 12 }}
                >
                  ✅ Confirm / WhatsApp
                </a>
                <button
                  type="button"
                  onClick={async () => {
                    if (window.confirm("Delete booking?")) {
                      try {
                        await deleteDoc(doc(db, "bookings", b.id));
                        toast?.("Deleted", "success");
                      } catch (e) {
                        toast?.(e.message, "error");
                      }
                    }
                  }}
                  style={{ background: "transparent", color: C.red, border: `1.5px solid ${C.red}`, padding: "7px 14px", borderRadius: 8, fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                >
                  Delete
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
