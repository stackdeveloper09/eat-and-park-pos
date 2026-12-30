const nonNeg = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
};

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

export function buildCustomerDiscountReason({
  couponCode = "",
  couponPct = 0,
  couponDiscount = 0,
  loyaltyTier = "",
  loyaltyDiscount = 0,
  vipDiscount = 0,
} = {}) {
  const parts = [];
  if (couponDiscount > 0 || couponPct > 0) {
    const codeLabel = couponCode ? ` ${String(couponCode).toUpperCase().trim()}` : "";
    const pctLabel = couponPct > 0 ? ` ${couponPct}%` : "";
    parts.push(`Coupon${codeLabel}${pctLabel}${couponDiscount > 0 ? ` (-₹${round2(couponDiscount)})` : ""}`);
  }
  if (vipDiscount > 0) {
    parts.push(`VIP Elite (-₹${round2(vipDiscount)})`);
  }
  if (loyaltyDiscount > 0) {
    const tier = loyaltyTier ? ` ${loyaltyTier}` : "";
    parts.push(`Loyalty${tier} (-₹${round2(loyaltyDiscount)})`);
  }
  return parts.join(" + ");
}

export function getCustomerOrderFeatures(order = {}) {
  const o = order && typeof order === "object" ? order : {};
  const items = Array.isArray(o.items) ? o.items : [];
  const itemsSubtotal = round2(items.reduce((sum, it) => sum + nonNeg(it?.price) * nonNeg(it?.qty), 0));
  const subtotal = nonNeg(o.subtotal) > 0 ? round2(nonNeg(o.subtotal)) : itemsSubtotal;

  const couponCode = String(o.couponCode || "").toUpperCase().trim();
  const couponPct = nonNeg(o.discount);
  const couponDiscount = nonNeg(o.couponDiscountAmount) > 0
    ? round2(nonNeg(o.couponDiscountAmount))
    : (couponPct > 0 && subtotal > 0 ? Math.round((subtotal * couponPct) / 100) : 0);
  const loyaltyDiscount = round2(nonNeg(o.loyaltyDiscount));
  const loyaltyTier = String(o.loyaltyTier || "").trim();
  const vipDiscount = round2(nonNeg(o.vipDiscount));
  const isVip = Boolean(o.customer?.isVip || vipDiscount > 0);

  const rawCustomerDiscountSum = round2(Math.min(subtotal || Number.MAX_SAFE_INTEGER, couponDiscount + loyaltyDiscount + vipDiscount));
  const hasManualBillDiscount = Boolean(o.billEditedAt) && (o.billDiscount != null || o.billDiscountPct != null);

  let totalDiscount = 0;
  if (hasManualBillDiscount) {
    if (nonNeg(o.billDiscount) > 0) {
      totalDiscount = round2(nonNeg(o.billDiscount));
    } else if (nonNeg(o.billDiscountPct) > 0 && subtotal > 0) {
      totalDiscount = Math.round((subtotal * nonNeg(o.billDiscountPct)) / 100);
    }
  } else if (nonNeg(o.billDiscount) > 0) {
    totalDiscount = round2(Math.max(nonNeg(o.billDiscount), rawCustomerDiscountSum));
  } else {
    totalDiscount = rawCustomerDiscountSum;
  }

  const effectiveDiscountPct = hasManualBillDiscount
    ? nonNeg(o.billDiscountPct)
    : (nonNeg(o.billDiscountPct) > 0
      ? nonNeg(o.billDiscountPct)
      : (subtotal > 0 && totalDiscount > 0
        ? Math.min(100, round2((totalDiscount / subtotal) * 100))
        : 0));

  const discountReason = String(o.discountReason || "").trim()
    || buildCustomerDiscountReason({
      couponCode,
      couponPct,
      couponDiscount,
      loyaltyTier,
      loyaltyDiscount,
      vipDiscount,
    });

  const gstRate = nonNeg(o.gstRate);
  const gstAmount = round2(nonNeg(o.gstAmount));
  const cgst = round2(nonNeg(o.cgst));
  const sgst = round2(nonNeg(o.sgst));
  const claimedReward = o.claimedReward ? String(o.claimedReward).trim() : "";
  const rewardUsedCoins = nonNeg(o.rewardUsedCoins);
  const stampRewardRequested = /redeem stamp reward/i.test(String(o.notes || ""));
  const customerTip = round2(nonNeg(o.customerTip));
  const cabinPricingApplied = Boolean(o.cabinPricingApplied);
  const cabinPricingLabel = String(o.cabinPricingLabel || "").trim();
  const isScheduled = Boolean(o.isScheduled && (o.scheduledDate || o.scheduledTime));
  const kotCount = Array.isArray(o.kots) ? o.kots.length : 1;
  const hasRunningKots = Array.isArray(o.kots) && o.kots.some((k) => Boolean(k?.isRunning));

  const summaryChips = [];
  if (couponDiscount > 0 || couponCode) {
    summaryChips.push({
      tone: "green",
      label: `🎟 ${couponCode || "Coupon"}${couponDiscount > 0 ? ` -₹${couponDiscount}` : couponPct > 0 ? ` ${couponPct}%` : ""}`,
    });
  }
  if (vipDiscount > 0) {
    summaryChips.push({ tone: "purple", label: `👑 VIP -₹${vipDiscount}` });
  } else if (isVip) {
    summaryChips.push({ tone: "purple", label: "👑 VIP Elite" });
  }
  if (loyaltyDiscount > 0) {
    summaryChips.push({ tone: "blue", label: `🪙 Loyalty${loyaltyTier ? ` (${loyaltyTier})` : ""} -₹${loyaltyDiscount}` });
  }
  if (claimedReward) {
    summaryChips.push({ tone: "amber", label: `🎁 ${claimedReward}${rewardUsedCoins ? ` (${rewardUsedCoins} pts)` : ""}` });
  }
  if (stampRewardRequested) {
    summaryChips.push({ tone: "amber", label: "🎫 Redeem Stamp Reward" });
  }
  if (customerTip > 0) {
    summaryChips.push({ tone: "gold", label: `💛 Tip ₹${customerTip}` });
  }
  if (cabinPricingApplied) {
    summaryChips.push({ tone: "blue", label: cabinPricingLabel || "Cabin Rate" });
  }
  if (gstRate > 0) {
    summaryChips.push({ tone: "slate", label: `GST ${gstRate}%` });
  }
  if (isScheduled) {
    summaryChips.push({ tone: "slate", label: `📅 ${o.scheduledDate || ""} ${o.scheduledTime || ""}`.trim() });
  }
  if (hasRunningKots) {
    summaryChips.push({ tone: "rose", label: `Running · ${kotCount} KOTs` });
  }

  return {
    subtotal,
    couponCode,
    couponPct,
    couponDiscount,
    loyaltyDiscount,
    loyaltyTier,
    vipDiscount,
    isVip,
    totalDiscount,
    effectiveDiscountPct,
    discountReason,
    hasCustomerDiscount: couponDiscount > 0 || loyaltyDiscount > 0 || vipDiscount > 0 || couponPct > 0,
    gstRate,
    gstAmount,
    cgst,
    sgst,
    claimedReward,
    rewardUsedCoins,
    stampRewardRequested,
    customerTip,
    cabinPricingApplied,
    cabinPricingLabel,
    isScheduled,
    kotCount,
    hasRunningKots,
    summaryChips,
  };
}
