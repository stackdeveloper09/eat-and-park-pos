import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  buildEventUpiUrl,
  buildEventWhatsAppText,
  computeEventBill,
  downloadBookingReceipt,
  normalizeEventGuests,
  parseFoodPreferenceOptions,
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
  const foodOptions = event?.foodPreferenceEnabled === false
    ? []
    : parseFoodPreferenceOptions(event?.foodPreferenceOptions);
  const [step, setStep] = useState("details"); // "details" | "pay" | "done"
  const [name, setName] = useState(defaultName);
  const [phone, setPhone] = useState(defaultPhone);
  const [guests, setGuests] = useState(2);
  const [time, setTime] = useState(event?.time || "08:00 PM");
  const [foodPreference, setFoodPreference] = useState(() => foodOptions[0] || "");
  const [notes, setNotes] = useState("");
  const [utr, setUtr] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [savedBooking, setSavedBooking] = useState(null);

  const selectedFoodPreference = foodOptions.includes(foodPreference)
    ? foodPreference
    : (foodOptions[0] || "");

  const bill = computeEventBill({ pricePerGuest: event?.pricePerGuest, guests });
  const upiId = restaurant?.upiId || "";
  const upiUrl = savedBooking
    ? buildEventUpiUrl({
        upiId,
        restaurantName: restaurant?.name,
        amount: savedBooking.totalAmount,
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

    const wantUpi = mode === "upi" && bill.totalAmount > 0;
    const bookingId = `ev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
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
      table: null,
      pricePerGuest: bill.pricePerGuest,
      totalAmount: bill.totalAmount,
      paymentMethod: wantUpi ? "upi" : "venue",
      paymentStatus: wantUpi ? "payment_initiated" : "pay_at_venue",
      notes: String(notes || "").trim().slice(0, 200),
      status: "pending",
      createdAt: Date.now(),
    };
    if (foodOptions.length > 0 && selectedFoodPreference) {
      payload.foodPreference = selectedFoodPreference.slice(0, 40);
    }

    setSubmitting(true);
    try {
      await onSaveBooking(payload);
      setSavedBooking(payload);
      if (wantUpi) {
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
    const msg = `Event Paid ₹${savedBooking.totalAmount} (${savedBooking.phone} · ${savedBooking.guests}G)${utrPart}`.slice(0, 80);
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

  return (
    <div style={{ fontFamily: "Poppins, system-ui, -apple-system, sans-serif", color: "#111827" }}>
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
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          style={{ width: 34, height: 34, borderRadius: "50%", border: "1px solid #E5E7EB", background: "#F9FAFB", fontSize: 18, fontWeight: 700, cursor: "pointer", color: "#374151" }}
        >
          ×
        </button>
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

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div>
              <label style={labelStyle}>Guests / Passes *</label>
              <div style={{ display: "flex", alignItems: "center", border: "1px solid #D1D5DB", borderRadius: 12, overflow: "hidden", background: "#fff" }}>
                <button
                  type="button"
                  onClick={() => setGuests((g) => normalizeEventGuests(g - 1))}
                  style={{ width: 38, height: 42, border: 0, background: "#F3F4F6", fontSize: 18, fontWeight: 800, cursor: "pointer", color: "#111827" }}
                >
                  −
                </button>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={guests}
                  onChange={(e) => setGuests(e.target.value)}
                  onBlur={() => setGuests((g) => normalizeEventGuests(g))}
                  style={{ width: "100%", textAlign: "center", border: 0, outline: "none", fontSize: 15, fontWeight: 800, color: "#111827" }}
                />
                <button
                  type="button"
                  onClick={() => setGuests((g) => normalizeEventGuests(Number(g) + 1))}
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

          {foodOptions.length > 0 && (
            <div>
              <label style={labelStyle}>🍽️ Food Preference</label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                {foodOptions.map((opt) => {
                  const active = selectedFoodPreference === opt;
                  const low = opt.toLowerCase();
                  const isNonVeg = low.includes("non");
                  const isVeg = !isNonVeg && (low.includes("veg") || low.includes("jain"));
                  const accent = isNonVeg ? "#DC2626" : isVeg ? "#15803D" : "#C2410C";
                  const tint = isNonVeg ? "#FEF2F2" : isVeg ? "#F0FDF4" : "#FFF7ED";
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setFoodPreference(opt)}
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
              placeholder="e.g. Veg preference, cake, seating request"
              style={fieldStyle}
            />
          </div>

          {/* Live Bill Card */}
          <div style={{ background: "linear-gradient(135deg, #FFF7ED 0%, #FFF1F2 100%)", border: "1.5px solid #FED7AA", borderRadius: 16, padding: 14 }}>
            <div style={{ fontSize: 11.5, fontWeight: 800, color: "#9A3412", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 6 }}>
              🧾 Event Bill Summary
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#374151" }}>
              <span>{bill.pricePerGuest > 0 ? `₹${bill.pricePerGuest} × ${bill.guests} guest${bill.guests > 1 ? "s" : ""}` : `${bill.guests} Free Pass${bill.guests > 1 ? "es" : ""}`}</span>
              <span style={{ fontWeight: 700 }}>₹{bill.totalAmount}</span>
            </div>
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

          <button
            type="button"
            disabled={submitting}
            onClick={() => submitBooking("venue")}
            style={{
              width: "100%",
              height: 44,
              borderRadius: 13,
              border: bill.totalAmount > 0 && upiId ? "1.5px solid #C2410C" : "none",
              background: bill.totalAmount > 0 && upiId ? "#FFF7ED" : "#C2410C",
              color: bill.totalAmount > 0 && upiId ? "#C2410C" : "#FFFFFF",
              fontSize: 13.5,
              fontWeight: 800,
              cursor: submitting ? "wait" : "pointer",
            }}
          >
            {submitting
              ? "Saving..."
              : bill.totalAmount > 0
                ? "Reserve Now · Pay at Venue"
                : "Confirm Free Event Pass"}
          </button>
        </div>
      )}

      {step === "pay" && savedBooking && (
        <div style={{ background: "#F0FDF4", border: "1.5px solid #86EFAC", borderRadius: 18, padding: 16, textAlign: "center" }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: "#15803D" }}>
            Booking Saved · ID: {savedBooking.id}
          </div>
          <div style={{ fontSize: 22, fontWeight: 900, color: "#111827", marginTop: 4 }}>
            Pay ₹{savedBooking.totalAmount}
          </div>
          <div style={{ fontSize: 12, color: "#4B5563", marginBottom: 12 }}>
            {savedBooking.name} · {savedBooking.guests} guests · {savedBooking.date}
          </div>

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
            onClick={() => onOpenUpi?.(savedBooking.totalAmount, `EVT${savedBooking.id.slice(-4)}`)}
            style={{ marginTop: 12, width: "100%", height: 48, border: 0, borderRadius: 12, background: "#1C9D49", color: "#fff", fontSize: 14, fontWeight: 800, cursor: "pointer" }}
          >
            📱 Pay ₹{savedBooking.totalAmount} via GPay / PhonePe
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
            Payment confirm hote hi staff aapki booking Staff Panel me PAID mark kar denge.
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
