import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  adjustFoodBreakdownOption,
  buildEventShareMessage,
  buildEventUpiUrl,
  buildEventWhatsAppText,
  computeEventBill,
  computeEventPassBill,
  computeVenueAdvance,
  createDefaultFoodBreakdown,
  downloadBookingReceipt,
  formatFoodPreferenceBreakdown,
  formatPassSummary,
  getBookingPaymentAmounts,
  getEventBookingShareUrl,
  mergeFoodBreakdowns,
  normalizeEventGuests,
  normalizeEventPassTiers,
  parseFoodPreferenceOptions,
  reconcileFoodBreakdown,
  sanitizeFoodBreakdown,
  sumFoodBreakdown,
} from "../lib/eventBooking";

const fieldStyle = {
  width: "100%",
  boxSizing: "border-box",
  padding: "11px 12px",
  borderRadius: 12,
  border: "1px solid #D1D5DB",
  background: "#FFFFFF",
  color: "#111827",
  fontSize: 14,
  outline: "none",
  fontFamily: "inherit",
};

const labelStyle = {
  display: "block",
  fontSize: 11.5,
  fontWeight: 700,
  color: "#374151",
  marginBottom: 4,
};

export default function EventBookingModal({
  event,
  defaultName = "",
  defaultPhone = "",
  restaurant,
  table = 1,
  onSaveBooking,
  onUpdateLocalBooking,
  onAlertStaff,
  onOpenUpi,
  onToast,
  onClose,
}) {
  const usePassPricing = event?.passPricingEnabled !== false;
  const passTiers = usePassPricing ? normalizeEventPassTiers(event?.passTiers) : [];
  const foodOptions = event?.foodPreferenceEnabled === false
    ? []
    : parseFoodPreferenceOptions(event?.foodPreferenceOptions);
  const [step, setStep] = useState("details"); // "details" | "pay" | "done"
  const [name, setName] = useState(defaultName);
  const [phone, setPhone] = useState(defaultPhone);
  const [guests, setGuests] = useState(2);
  const [passSelection, setPassSelection] = useState(() => (
    passTiers.length > 0 ? { [passTiers[0].id]: 1 } : {}
  ));
  const [time, setTime] = useState(event?.time || "08:00 PM");
  const [foodBreakdown, setFoodBreakdown] = useState(() => createDefaultFoodBreakdown(foodOptions, 2));
  const [flexFoodBreakdown, setFlexFoodBreakdown] = useState(() => createDefaultFoodBreakdown(foodOptions, 2));
  const [notes, setNotes] = useState("");
  const [utr, setUtr] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [savedBooking, setSavedBooking] = useState(null);

  const passBill = usePassPricing ? computeEventPassBill(passSelection, passTiers) : null;
  const guestCount = usePassPricing
    ? passBill.guests
    : normalizeEventGuests(guests);
  const foodTargetGuests = usePassPricing ? passBill.flexGuests : guestCount;
  const activeFlexFoodBreakdown = foodOptions.length > 0 && foodTargetGuests > 0
    ? reconcileFoodBreakdown(usePassPricing ? flexFoodBreakdown : foodBreakdown, foodOptions, foodTargetGuests)
    : {};
  const activeFoodBreakdown = usePassPricing
    ? mergeFoodBreakdowns(passBill.fixedFoodBreakdown, activeFlexFoodBreakdown)
    : activeFlexFoodBreakdown;
  const assignedFoodGuests = sumFoodBreakdown(activeFlexFoodBreakdown);
  const remainingFoodGuests = Math.max(0, foodTargetGuests - assignedFoodGuests);
  const foodSummaryText = formatFoodPreferenceBreakdown(activeFoodBreakdown, foodOptions);

  const updatePassQty = (tierId, nextQty) => {
    const clamped = Math.max(0, Math.min(50, Math.floor(Number(nextQty) || 0)));
    setPassSelection((prev) => {
      const next = { ...prev };
      if (clamped > 0) next[tierId] = clamped;
      else delete next[tierId];
      const nextFlexGuests = computeEventPassBill(next, passTiers).flexGuests;
      if (foodOptions.length > 0 && nextFlexGuests > 0) {
        setFlexFoodBreakdown((prevFood) => {
          const clean = sanitizeFoodBreakdown(prevFood, foodOptions);
          if (sumFoodBreakdown(clean) === 0) return createDefaultFoodBreakdown(foodOptions, nextFlexGuests);
          return reconcileFoodBreakdown(clean, foodOptions, nextFlexGuests);
        });
      }
      return next;
    });
  };

  const updateGuestsAndFood = (rawNext, commitNormalized = false) => {
    const prevCount = normalizeEventGuests(guests);
    if (!commitNormalized && String(rawNext ?? "").trim() === "") {
      setGuests(rawNext);
      return;
    }
    const nextVal = commitNormalized ? normalizeEventGuests(rawNext) : rawNext;
    const nextCount = normalizeEventGuests(nextVal);
    setGuests(nextVal);
    if (foodOptions.length === 0) return;

    setFoodBreakdown((prev) => {
      const clean = sanitizeFoodBreakdown(prev, foodOptions);
      const entries = Object.entries(clean);
      if (entries.length === 0) {
        return createDefaultFoodBreakdown(foodOptions, nextCount);
      }
      if (entries.length === 1 && entries[0][1] === prevCount) {
        return { [entries[0][0]]: nextCount };
      }
      return reconcileFoodBreakdown(clean, foodOptions, nextCount);
    });
  };

  const getFoodAccent = (opt) => {
    const low = String(opt).toLowerCase();
    const isNonVeg = low.includes("non");
    const isVeg = !isNonVeg && (low.includes("veg") || low.includes("jain"));
    return {
      isNonVeg,
      isVeg,
      accent: isNonVeg ? "#DC2626" : isVeg ? "#15803D" : "#C2410C",
      tint: isNonVeg ? "#FEF2F2" : isVeg ? "#F0FDF4" : "#FFF7ED",
    };
  };

  const bill = usePassPricing
    ? { pricePerGuest: 0, guests: passBill.guests, totalAmount: passBill.totalAmount }
    : computeEventBill({ pricePerGuest: event?.pricePerGuest, guests });
  const passSummaryText = usePassPricing ? formatPassSummary(passSelection, passTiers) : "";
  const venueAdvance = computeVenueAdvance({ event, totalAmount: bill.totalAmount, guests: bill.guests || 1 });
  const upiId = restaurant?.upiId || "";
  const requiresVenueAdvance = Boolean(upiId) && bill.totalAmount > 0 && venueAdvance.required && venueAdvance.advanceAmount < bill.totalAmount;
  const fullPaymentRequired = Boolean(upiId) && bill.totalAmount > 0 && venueAdvance.required && venueAdvance.advanceAmount >= bill.totalAmount;
  const savedPayAmounts = savedBooking ? getBookingPaymentAmounts(savedBooking) : null;
  const upiPayAmount = savedPayAmounts ? savedPayAmounts.payNowAmount : 0;
  const upiUrl = savedBooking
    ? buildEventUpiUrl({
        upiId,
        restaurantName: restaurant?.name,
        amount: upiPayAmount,
        bookingId: savedBooking.id,
      })
    : "";

  const submitBooking = async (mode) => {
    const cleanName = String(name || "").trim();
    const cleanPhone = String(phone || "").replace(/\D/g, "").slice(-10);
    if (!cleanName) {
      onToast?.("⚠️ Apna naam enter karein", "error");
      return;
    }
    if (cleanPhone.length !== 10) {
      onToast?.("⚠️ Valid 10-digit phone number enter karein", "error");
      return;
    }
    if (usePassPricing && passBill.totalPasses <= 0) {
      onToast?.("⚠️ Kam se kam 1 entry pass select karein", "error");
      return;
    }
    if (foodOptions.length > 0 && foodTargetGuests > 0 && assignedFoodGuests !== foodTargetGuests) {
      onToast?.(
        usePassPricing
          ? `⚠️ Couple entry ke sabhi ${foodTargetGuests} guests ki food preference select karein (${assignedFoodGuests}/${foodTargetGuests})`
          : `⚠️ Sabhi ${bill.guests} guests ki food preference select karein (${assignedFoodGuests}/${bill.guests} selected)`,
        "error",
      );
      return;
    }

    const wantFullUpi = mode === "upi" && bill.totalAmount > 0;
    const wantVenueAdvance = mode === "venue" && requiresVenueAdvance;
    const bookingId = `ev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    // Note: Keep Firestore booking create payload <= 20 keys (matches firestore.rules)
    const payload = {
      id: bookingId,
      type: "event",
      eventId: event?.id || "featured",
      eventTitle: event?.title || "Special Event",
      name: cleanName.slice(0, 80),
      phone: cleanPhone,
      date: event?.date || new Date().toISOString().slice(0, 10),
      time: String(time || event?.time || "08:00 PM").slice(0, 20),
      guests: bill.guests,
      totalAmount: bill.totalAmount,
      paymentMethod: wantVenueAdvance ? "venue_advance" : (wantFullUpi ? "upi" : "venue"),
      paymentStatus: wantVenueAdvance
        ? "advance_pending"
        : (wantFullUpi ? "payment_initiated" : "pay_at_venue"),
      status: "pending",
      createdAt: Date.now(),
    };
    const cleanNotes = String(notes || "").trim().slice(0, 200);
    if (cleanNotes) payload.notes = cleanNotes;
    if (usePassPricing) {
      payload.passSummary = passSummaryText.slice(0, 140);
      payload.passBreakdown = { ...passBill.selection };
    } else {
      payload.pricePerGuest = bill.pricePerGuest;
    }
    if (wantVenueAdvance) {
      payload.advanceAmount = venueAdvance.advanceAmount;
    }
    if (foodSummaryText && Object.keys(activeFoodBreakdown).length > 0) {
      payload.foodPreference = foodSummaryText.slice(0, 120);
      payload.foodPreferenceBreakdown = activeFoodBreakdown;
    }

    setSubmitting(true);
    try {
      await onSaveBooking(payload);
      setSavedBooking(payload);
      if (wantVenueAdvance) {
        setStep("pay");
        onToast?.(`✅ Booking save ho gayi! Ab ₹${venueAdvance.advanceAmount} minimal advance pay karein.`, "success");
      } else if (wantFullUpi) {
        setStep("pay");
        onToast?.("✅ Booking save ho gayi! Ab UPI se pay karein.", "success");
      } else {
        setStep("done");
        onToast?.("🎉 Event booking request bhej di gayi!", "success");
      }
    } catch (err) {
      console.error("Event booking failed:", err);
      onToast?.("⚠️ Booking save nahi hui. Internet check karein.", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAlertStaffPaid = async () => {
    if (!savedBooking) return;
    const safeTable = Number(table) >= 1 && Number(table) <= 20 ? Number(table) : 1;
    const utrPart = utr.trim() ? ` UTR:${utr.trim().slice(0, 24)}` : "";
    const amounts = getBookingPaymentAmounts(savedBooking);
    const msg = amounts.isVenueAdvance
      ? `Event Adv ₹${amounts.advanceAmount}/₹${amounts.totalAmount} (${savedBooking.phone} · ${savedBooking.guests}G)${utrPart}`.slice(0, 80)
      : `Event Paid ₹${savedBooking.totalAmount} (${savedBooking.phone} · ${savedBooking.guests}G)${utrPart}`.slice(0, 80);
    const ok = await onAlertStaff?.(safeTable, msg);
    if (ok) {
      const updated = utr.trim() ? { ...savedBooking, utr: utr.trim().slice(0, 40) } : savedBooking;
      setSavedBooking(updated);
      onUpdateLocalBooking?.(updated);
      setStep("done");
      onToast?.("✅ Staff ko payment alert bhej diya!", "success");
    } else {
      onToast?.("⚠️ Alert nahi gaya — WhatsApp Proof bhej dein.", "warning");
    }
  };

  const handleDownloadReceipt = () => {
    if (!savedBooking) return;
    try {
      const fileName = downloadBookingReceipt(savedBooking, restaurant, { utr: utr.trim() });
      onToast?.(`🧾 Receipt downloaded: ${fileName}`, "success");
    } catch (err) {
      console.error("Receipt download failed:", err);
      onToast?.("⚠️ Receipt download nahi hui. Dobara try karein.", "error");
    }
  };

  const openWhatsAppProof = () => {
    if (!savedBooking || !restaurant?.whatsapp) return;
    const text = buildEventWhatsAppText(savedBooking, utr.trim());
    window.open(
      `https://wa.me/${restaurant.whatsapp}?text=${encodeURIComponent(text)}`,
      "_blank",
      "noopener,noreferrer",
    );
  };

  const handleShareEventLink = async () => {
    const shareUrl = getEventBookingShareUrl(typeof window !== "undefined" ? window.location.origin : "");
    const shareText = buildEventShareMessage(event, shareUrl);
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: event?.title || "Event Booking",
          text: shareText,
          url: shareUrl,
        });
        return;
      } catch (err) {
        if (err?.name === "AbortError") return;
      }
    }
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(shareUrl);
      onToast?.("🔗 Booking link copy ho gaya! WhatsApp par share karein.", "success");
    } catch {
      onToast?.(shareUrl, "info");
    }
  };

  return (
    <div style={{ fontFamily: "Poppins, system-ui, -apple-system, sans-serif", color: "#111827" }}>
      <style>{`
        .ep-customer-ui .ep-event-stepper input[type="number"],
        .ep-event-stepper input[type="number"] {
          min-height: 0 !important;
          height: 32px !important;
          padding: 0 !important;
          border: 0 !important;
          border-radius: 0 !important;
          background: transparent !important;
          outline: none !important;
          box-shadow: none !important;
        }
        .ep-event-stepper input[type="number"]::-webkit-outer-spin-button,
        .ep-event-stepper input[type="number"]::-webkit-inner-spin-button {
          -webkit-appearance: none;
          margin: 0;
        }
        .ep-customer-ui .ep-event-stepper button,
        .ep-event-stepper button {
          min-height: 0 !important;
          padding: 0 !important;
        }
      `}</style>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: "0.05em", color: "#C2410C", textTransform: "uppercase" }}>
            {event?.badge || "TONIGHT'S EVENT"}
          </div>
          <h3 style={{ margin: "2px 0 0", fontSize: 19, fontWeight: 800, color: "#111827" }}>
            🎉 {event?.title || "Event Booking"}
          </h3>
          <div style={{ fontSize: 12, color: "#6B7280", marginTop: 2 }}>
            📅 {event?.date} · {event?.time}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            aria-label="Share booking link"
            title="Share direct booking link"
            onClick={handleShareEventLink}
            style={{ width: 34, height: 34, borderRadius: "50%", border: "1px solid #FED7AA", background: "#FFF7ED", fontSize: 15, fontWeight: 700, cursor: "pointer", color: "#C2410C" }}
          >
            🔗
          </button>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            style={{ width: 34, height: 34, borderRadius: "50%", border: "1px solid #E5E7EB", background: "#F9FAFB", fontSize: 18, fontWeight: 700, cursor: "pointer", color: "#374151" }}
          >
            ×
          </button>
        </div>
      </div>

      {step === "details" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
          <div>
            <label style={labelStyle}>Full Name *</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Aapka naam"
              style={fieldStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Phone Number *</label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
              placeholder="10-digit mobile number"
              style={fieldStyle}
            />
          </div>

          {usePassPricing ? (
            <>
              <div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
                  <label style={{ ...labelStyle, marginBottom: 0 }}>🎟️ Select Entry Passes *</label>
                  <span style={{ fontSize: 11, fontWeight: 800, color: guestCount > 0 ? "#15803D" : "#B45309", background: guestCount > 0 ? "#DCFCE7" : "#FEF3C7", padding: "2px 8px", borderRadius: 999 }}>
                    {guestCount > 0 ? `${guestCount} guest${guestCount > 1 ? "s" : ""} total` : "Select pass"}
                  </span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {passTiers.map((tier) => {
                    const qty = passBill.selection[tier.id] || 0;
                    const { accent, tint } = getFoodAccent(tier.foodType || tier.label);
                    return (
                      <div
                        key={tier.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 10,
                          padding: "10px 12px",
                          borderRadius: 13,
                          border: `1.5px solid ${qty > 0 ? accent : "#E5E7EB"}`,
                          background: qty > 0 ? tint : "#FFFFFF",
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            {tier.foodType && (
                              <span
                                style={{
                                  width: 11,
                                  height: 11,
                                  borderRadius: 3,
                                  border: `1.5px solid ${accent}`,
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  background: "#fff",
                                  flexShrink: 0,
                                }}
                              >
                                <span style={{ width: 5, height: 5, borderRadius: "50%", background: accent }} />
                              </span>
                            )}
                            <span style={{ fontSize: 13.5, fontWeight: 800, color: "#111827" }}>
                              {tier.label}
                            </span>
                          </div>
                          <div style={{ fontSize: 12, fontWeight: 700, color: qty > 0 ? accent : "#6B7280", marginTop: 2 }}>
                            ₹{tier.price} {tier.guests > 1 ? `· ${tier.guests} Guests` : "· 1 Guest"}
                          </div>
                        </div>
                        <div className="ep-event-stepper" style={{ display: "flex", alignItems: "center", border: "1px solid #D1D5DB", borderRadius: 10, overflow: "hidden", background: "#FFFFFF", flexShrink: 0 }}>
                          <button
                            type="button"
                            className="ep-z-compact"
                            aria-label={`Decrease ${tier.label}`}
                            disabled={qty <= 0}
                            onClick={() => updatePassQty(tier.id, qty - 1)}
                            style={{ width: 34, height: 34, border: 0, background: qty <= 0 ? "#F3F4F6" : "#FFFFFF", color: qty <= 0 ? "#9CA3AF" : "#111827", fontSize: 18, fontWeight: 800, cursor: qty <= 0 ? "not-allowed" : "pointer" }}
                          >
                            −
                          </button>
                          <span style={{ width: 30, textAlign: "center", fontSize: 14, fontWeight: 800, color: "#111827" }}>
                            {qty}
                          </span>
                          <button
                            type="button"
                            className="ep-z-compact"
                            aria-label={`Increase ${tier.label}`}
                            onClick={() => updatePassQty(tier.id, qty + 1)}
                            style={{ width: 34, height: 34, border: 0, background: "#FFFFFF", color: "#111827", fontSize: 18, fontWeight: 800, cursor: "pointer" }}
                          >
                            +
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div>
                <label style={labelStyle}>Arrival Time</label>
                <input
                  type="text"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  placeholder="08:00 PM"
                  style={fieldStyle}
                />
              </div>
            </>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div>
                <label style={labelStyle}>Guests / Passes *</label>
                <div className="ep-event-stepper" style={{ display: "flex", alignItems: "center", border: "1px solid #D1D5DB", borderRadius: 12, overflow: "hidden", background: "#fff", height: 42 }}>
                  <button
                    type="button"
                    className="ep-z-compact"
                    onClick={() => updateGuestsAndFood(Number(guests) - 1, true)}
                    style={{ width: 38, height: 42, border: 0, background: "#F3F4F6", fontSize: 18, fontWeight: 800, cursor: "pointer", color: "#111827" }}
                  >
                    −
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={guests}
                    onChange={(e) => updateGuestsAndFood(e.target.value, false)}
                    onBlur={() => updateGuestsAndFood(guests, true)}
                    style={{ width: "100%", textAlign: "center", border: 0, outline: "none", fontSize: 15, fontWeight: 800, color: "#111827" }}
                  />
                  <button
                    type="button"
                    className="ep-z-compact"
                    onClick={() => updateGuestsAndFood(Number(guests) + 1, true)}
                    style={{ width: 38, height: 42, border: 0, background: "#F3F4F6", fontSize: 18, fontWeight: 800, cursor: "pointer", color: "#111827" }}
                  >
                    +
                  </button>
                </div>
              </div>
              <div>
                <label style={labelStyle}>Arrival Time</label>
                <input
                  type="text"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  placeholder="08:00 PM"
                  style={fieldStyle}
                />
              </div>
            </div>
          )}

          {foodOptions.length > 0 && foodTargetGuests > 0 && (
            <div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
                <label style={{ ...labelStyle, marginBottom: 0 }}>
                  🍽️ {usePassPricing ? "Couple Entry Food Preference" : `Food Preference ${guestCount > 1 ? "(per guest)" : ""}`}
                </label>
                {foodTargetGuests > 1 && foodOptions.length > 1 && (
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 800,
                      padding: "2px 8px",
                      borderRadius: 999,
                      background: remainingFoodGuests === 0 ? "#DCFCE7" : "#FEF3C7",
                      color: remainingFoodGuests === 0 ? "#15803D" : "#B45309",
                    }}
                  >
                    {remainingFoodGuests === 0
                      ? `✓ ${assignedFoodGuests}/${foodTargetGuests} selected`
                      : `${remainingFoodGuests} baaki (${assignedFoodGuests}/${foodTargetGuests})`}
                  </span>
                )}
              </div>

              {foodTargetGuests === 1 || foodOptions.length === 1 ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                  {foodOptions.map((opt) => {
                    const active = (activeFlexFoodBreakdown[opt] || 0) > 0;
                    const { accent, tint } = getFoodAccent(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => (usePassPricing ? setFlexFoodBreakdown({ [opt]: foodTargetGuests }) : setFoodBreakdown({ [opt]: foodTargetGuests }))}
                        style={{
                          padding: "8px 13px",
                          borderRadius: 999,
                          border: `1.5px solid ${active ? accent : "#D1D5DB"}`,
                          background: active ? tint : "#FFFFFF",
                          color: active ? accent : "#374151",
                          fontSize: 12.5,
                          fontWeight: 800,
                          cursor: "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        {active ? "✓ " : ""}{opt}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 7, background: "#F9FAFB", border: "1px solid #E5E7EB", borderRadius: 12, padding: 9 }}>
                  {foodOptions.map((opt) => {
                    const count = activeFlexFoodBreakdown[opt] || 0;
                    const maxForOpt = count + remainingFoodGuests;
                    const { accent, tint } = getFoodAccent(opt);
                    const setTargetFood = usePassPricing ? setFlexFoodBreakdown : setFoodBreakdown;
                    return (
                      <div
                        key={opt}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          background: count > 0 ? tint : "#FFFFFF",
                          border: `1.5px solid ${count > 0 ? accent : "#E5E7EB"}`,
                          borderRadius: 10,
                          padding: "7px 9px",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                          <span
                            style={{
                              width: 11,
                              height: 11,
                              borderRadius: 3,
                              border: `1.5px solid ${accent}`,
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                              background: "#fff",
                            }}
                          >
                            <span style={{ width: 5, height: 5, borderRadius: "50%", background: accent }} />
                          </span>
                          <span style={{ fontSize: 13, fontWeight: 800, color: count > 0 ? accent : "#1F2937" }}>
                            {opt}
                          </span>
                          {count !== foodTargetGuests && (
                            <button
                              type="button"
                              className="ep-z-compact"
                              onClick={() => setTargetFood({ [opt]: foodTargetGuests })}
                              style={{
                                height: 22,
                                minHeight: 22,
                                padding: "0 9px",
                                borderRadius: 999,
                                border: "1px solid #D1D5DB",
                                background: "#FFFFFF",
                                color: "#4B5563",
                                fontSize: 10.5,
                                fontWeight: 700,
                                cursor: "pointer",
                                fontFamily: "inherit",
                                whiteSpace: "nowrap",
                                lineHeight: 1,
                              }}
                            >
                              All {foodTargetGuests}
                            </button>
                          )}
                        </div>
                        <div className="ep-event-stepper" style={{ display: "flex", alignItems: "center", border: "1px solid #D1D5DB", borderRadius: 9, overflow: "hidden", background: "#FFFFFF", flexShrink: 0, height: 32 }}>
                          <button
                            type="button"
                            className="ep-z-compact"
                            aria-label={`Decrease ${opt}`}
                            disabled={count <= 0}
                            onClick={() => setTargetFood((prev) => adjustFoodBreakdownOption(prev, foodOptions, opt, count - 1, foodTargetGuests))}
                            style={{
                              width: 32,
                              height: 32,
                              border: 0,
                              background: count <= 0 ? "#F3F4F6" : "#FFF",
                              color: count <= 0 ? "#9CA3AF" : "#111827",
                              fontSize: 17,
                              fontWeight: 800,
                              cursor: count <= 0 ? "not-allowed" : "pointer",
                            }}
                          >
                            −
                          </button>
                          <input
                            type="number"
                            aria-label={`${opt} guest count`}
                            min={0}
                            max={maxForOpt}
                            value={count}
                            onChange={(e) => {
                              const raw = e.target.value === "" ? 0 : Number(e.target.value);
                              setTargetFood((prev) => adjustFoodBreakdownOption(prev, foodOptions, opt, raw, foodTargetGuests));
                            }}
                            style={{ width: 34, height: 32, textAlign: "center", border: 0, outline: "none", fontSize: 13.5, fontWeight: 800, color: "#111827", background: "transparent" }}
                          />
                          <button
                            type="button"
                            className="ep-z-compact"
                            aria-label={`Increase ${opt}`}
                            disabled={remainingFoodGuests <= 0}
                            onClick={() => setTargetFood((prev) => adjustFoodBreakdownOption(prev, foodOptions, opt, count + 1, foodTargetGuests))}
                            style={{
                              width: 32,
                              height: 32,
                              border: 0,
                              background: remainingFoodGuests <= 0 ? "#F3F4F6" : "#FFF",
                              color: remainingFoodGuests <= 0 ? "#9CA3AF" : "#111827",
                              fontSize: 17,
                              fontWeight: 800,
                              cursor: remainingFoodGuests <= 0 ? "not-allowed" : "pointer",
                            }}
                          >
                            +
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {foodSummaryText && (
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: remainingFoodGuests === 0 ? "#15803D" : "#4B5563", padding: "2px 4px 0" }}>
                      {usePassPricing ? "Total Meal Split (all passes): " : "Selected: "}
                      {foodSummaryText}
                    </div>
                  )}
                </div>
              )}

              {event?.foodPreferenceNote && (
                <div style={{ marginTop: 4, fontSize: 11, color: "#6B7280" }}>
                  {event.foodPreferenceNote}
                </div>
              )}
            </div>
          )}

          <div>
            <label style={labelStyle}>Special Note (Optional)</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. cake, seating request"
              style={fieldStyle}
            />
          </div>

          {/* Live Bill Card */}
          <div style={{ background: "linear-gradient(135deg, #FFF7ED 0%, #FFF1F2 100%)", border: "1.5px solid #FED7AA", borderRadius: 16, padding: 14 }}>
            <div style={{ fontSize: 11.5, fontWeight: 800, color: "#9A3412", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 6 }}>
              🧾 Event Bill Summary
            </div>
            {usePassPricing ? (
              passBill.lines.length === 0 ? (
                <div style={{ fontSize: 12.5, color: "#6B7280" }}>Koi pass select nahi kiya hai</div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {passBill.lines.map((l) => (
                    <div key={l.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#374151" }}>
                      <span>{l.qty}× {l.label} (₹{l.price})</span>
                      <span style={{ fontWeight: 700 }}>₹{l.lineAmount}</span>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#374151" }}>
                <span>{bill.pricePerGuest > 0 ? `₹${bill.pricePerGuest} × ${bill.guests} guest${bill.guests > 1 ? "s" : ""}` : `${bill.guests} Free Pass${bill.guests > 1 ? "es" : ""}`}</span>
                <span style={{ fontWeight: 700 }}>₹{bill.totalAmount}</span>
              </div>
            )}
            <div style={{ height: 1, background: "#FED7AA", margin: "8px 0" }} />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 16, fontWeight: 800, color: "#111827" }}>
              <span>Total Payable</span>
              <span style={{ color: "#E23744", fontSize: 19 }}>₹{bill.totalAmount}</span>
            </div>
            {event?.note && (
              <div style={{ marginTop: 6, fontSize: 11, color: "#6B7280" }}>{event.note}</div>
            )}
          </div>

          {bill.totalAmount > 0 && upiId && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => submitBooking("upi")}
              style={{ width: "100%", height: 48, border: 0, borderRadius: 13, background: "#1C9D49", color: "#fff", fontSize: 14.5, fontWeight: 800, cursor: submitting ? "wait" : "pointer", boxShadow: "0 6px 16px rgba(28,157,73,0.28)" }}
            >
              {submitting ? "Saving..." : `💳 Pay ₹${bill.totalAmount} & Book Now`}
            </button>
          )}

          {!fullPaymentRequired && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => submitBooking("venue")}
              style={{
                width: "100%",
                height: requiresVenueAdvance ? 50 : 44,
                borderRadius: 13,
                border: bill.totalAmount > 0 && upiId ? "1.5px solid #C2410C" : "none",
                background: bill.totalAmount > 0 && upiId ? "#FFF7ED" : "#C2410C",
                color: bill.totalAmount > 0 && upiId ? "#C2410C" : "#FFFFFF",
                fontSize: 13.5,
                fontWeight: 800,
                cursor: submitting ? "wait" : "pointer",
                lineHeight: 1.25,
              }}
            >
              {submitting
                ? "Saving..."
                : bill.totalAmount > 0
                  ? requiresVenueAdvance
                    ? `Pay at Venue · Pay ₹${venueAdvance.advanceAmount} Advance Now`
                    : "Reserve Now · Pay at Venue"
                  : "Confirm Free Event Pass"}
            </button>
          )}
          {fullPaymentRequired && (
            <div style={{ fontSize: 11.5, color: "#9A3412", background: "#FFF7ED", border: "1px solid #FED7AA", borderRadius: 10, padding: "7px 10px", lineHeight: 1.4 }}>
              🛡️ <strong>Minimum Advance Rule:</strong> Is booking ke liye minimum <strong>₹{venueAdvance.advanceAmount}</strong> abhi pay karna zaroori hai, isliye full payment upfront lag raha hai.
            </div>
          )}
          {requiresVenueAdvance && (
            <div style={{ fontSize: 11.5, color: "#9A3412", background: "#FFF7ED", border: "1px solid #FED7AA", borderRadius: 10, padding: "7px 10px", lineHeight: 1.4 }}>
              🛡️ <strong>Pay at Venue Rule:</strong> Fake booking rokne ke liye <strong>₹{venueAdvance.advanceAmount}</strong> minimal advance abhi pay karna zaroori hai
              {event?.venueAdvanceType === "per_guest" ? ` (₹${event?.venueAdvanceAmount} × ${bill.guests} guests)` : ""}. Baaki <strong>₹{venueAdvance.balanceAmount}</strong> venue par dena hoga.
            </div>
          )}
        </div>
      )}

      {step === "pay" && savedBooking && savedPayAmounts && (
        <div style={{ background: "#F0FDF4", border: "1.5px solid #86EFAC", borderRadius: 18, padding: 16, textAlign: "center" }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: "#15803D" }}>
            Booking Saved · ID: {savedBooking.id}
          </div>
          <div style={{ fontSize: 22, fontWeight: 900, color: "#111827", marginTop: 4 }}>
            {savedPayAmounts.isVenueAdvance
              ? `Pay Advance ₹${savedPayAmounts.payNowAmount}`
              : `Pay ₹${savedPayAmounts.payNowAmount}`}
          </div>
          <div style={{ fontSize: 12, color: "#4B5563", marginBottom: savedPayAmounts.isVenueAdvance ? 6 : 12 }}>
            {savedBooking.name} · {savedBooking.guests} guests · {savedBooking.date}
          </div>
          {savedPayAmounts.isVenueAdvance && (
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "#9A3412", background: "#FFF7ED", border: "1px solid #FED7AA", borderRadius: 10, padding: "5px 10px", marginBottom: 12, display: "inline-block" }}>
              Total ₹{savedPayAmounts.totalAmount} · Balance at Venue: ₹{savedPayAmounts.balanceAmount}
            </div>
          )}

          <div style={{ display: "inline-block", padding: 10, borderRadius: 14, border: "1px solid #D1D5DB", background: "#fff" }}>
            <QRCodeSVG value={upiUrl} size={156} />
          </div>

          <div style={{ marginTop: 8, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, fontSize: 11.5, color: "#374151" }}>
            <span style={{ fontWeight: 700 }}>{upiId}</span>
            <button
              type="button"
              onClick={async () => {
                try { if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(upiId); } catch {}
                onToast?.(`📋 UPI ID copied: ${upiId}`, "success");
              }}
              style={{ padding: "2px 8px", borderRadius: 8, border: "1px solid #D1D5DB", background: "#fff", fontSize: 10.5, fontWeight: 700, cursor: "pointer" }}
            >
              Copy
            </button>
          </div>

          <button
            type="button"
            onClick={() => onOpenUpi?.(savedPayAmounts.payNowAmount, `EVT${savedBooking.id.slice(-4)}`)}
            style={{ marginTop: 12, width: "100%", height: 48, border: 0, borderRadius: 12, background: "#1C9D49", color: "#fff", fontSize: 14, fontWeight: 800, cursor: "pointer" }}
          >
            {savedPayAmounts.isVenueAdvance
              ? `📱 Pay ₹${savedPayAmounts.payNowAmount} Advance via GPay / PhonePe`
              : `📱 Pay ₹${savedPayAmounts.payNowAmount} via GPay / PhonePe`}
          </button>

          <input
            type="text"
            value={utr}
            onChange={(e) => setUtr(e.target.value)}
            placeholder="Optional: UTR / Transaction Ref No."
            style={{ ...fieldStyle, marginTop: 10, textAlign: "center", fontSize: 13 }}
          />

          <div style={{ marginTop: 10, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <button
              type="button"
              onClick={handleAlertStaffPaid}
              style={{ height: 42, borderRadius: 10, border: "1px solid #1C9D49", background: "#fff", color: "#14532D", fontSize: 12, fontWeight: 800, cursor: "pointer" }}
            >
              ✅ I Paid · Alert Staff
            </button>
            <button
              type="button"
              onClick={openWhatsAppProof}
              style={{ height: 42, borderRadius: 10, border: "1px solid #BFDBFE", background: "#EEF4FF", color: "#1D4ED8", fontSize: 12, fontWeight: 800, cursor: "pointer" }}
            >
              WhatsApp Proof
            </button>
          </div>
          <button
            type="button"
            onClick={handleDownloadReceipt}
            style={{ marginTop: 8, width: "100%", height: 42, borderRadius: 10, border: "1.5px solid #C2410C", background: "#FFF7ED", color: "#C2410C", fontSize: 12.5, fontWeight: 800, cursor: "pointer" }}
          >
            🧾 Download Receipt (PDF)
          </button>
          <div style={{ marginTop: 8, fontSize: 10.5, color: "#6B7280" }}>
            {savedPayAmounts.isVenueAdvance
              ? `Advance verify hote hi booking confirm ho jayegi. Baaki ₹${savedPayAmounts.balanceAmount} venue par dena hoga.`
              : "Payment confirm hote hi staff aapki booking Staff Panel me PAID mark kar denge."}
          </div>
        </div>
      )}

      {step === "done" && savedBooking && (
        <div style={{ textAlign: "center", padding: "18px 8px" }}>
          <div style={{ fontSize: 52 }}>🎉</div>
          <h4 style={{ margin: "8px 0 6px", fontSize: 21, fontWeight: 800, color: "#111827" }}>
            Booking Request Received!
          </h4>
          <div style={{ fontSize: 13, color: "#4B5563", lineHeight: 1.5 }}>
            <strong>{savedBooking.eventTitle}</strong><br />
            {savedBooking.name} · {savedBooking.guests} guests · ₹{savedBooking.totalAmount}<br />
            {savedBooking.passSummary && (
              <>
                <span style={{ color: "#1F2937", fontWeight: 700 }}>🎟️ {savedBooking.passSummary}</span>
                <br />
              </>
            )}
            {savedPayAmounts?.isVenueAdvance && (
              <>
                <span style={{ color: "#9A3412", fontWeight: 700 }}>
                  Advance: ₹{savedPayAmounts.advanceAmount} · Balance at Venue: ₹{savedPayAmounts.balanceAmount}
                </span>
                <br />
              </>
            )}
            {savedBooking.foodPreference && (
              <>
                <span style={{ color: "#15803D", fontWeight: 700 }}>🍽️ Food Pref: {savedBooking.foodPreference}</span>
                <br />
              </>
            )}
            <span style={{ fontSize: 11.5, color: "#6B7280" }}>ID: {savedBooking.id}</span>
          </div>
          <button
            type="button"
            onClick={handleDownloadReceipt}
            style={{ marginTop: 14, width: "100%", height: 44, border: 0, borderRadius: 12, background: "#C2410C", color: "#fff", fontSize: 13.5, fontWeight: 800, cursor: "pointer", boxShadow: "0 4px 12px rgba(194,65,12,0.25)" }}
          >
            🧾 Download Receipt (PDF)
          </button>
          <button
            type="button"
            onClick={openWhatsAppProof}
            style={{ marginTop: 8, width: "100%", height: 44, border: 0, borderRadius: 12, background: "#25D366", color: "#fff", fontSize: 13.5, fontWeight: 800, cursor: "pointer" }}
          >
            📲 Send Confirmation on WhatsApp
          </button>
          <button
            type="button"
            onClick={onClose}
            style={{ marginTop: 8, width: "100%", height: 42, border: "1px solid #D1D5DB", borderRadius: 12, background: "#F9FAFB", color: "#111827", fontSize: 13.5, fontWeight: 800, cursor: "pointer" }}
          >
            Done
          </button>
        </div>
      )}
    </div>
  );
}
