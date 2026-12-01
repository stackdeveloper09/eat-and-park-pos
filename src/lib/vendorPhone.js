export function normalizeIndianPhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  const phone = digits.length === 12 && digits.startsWith("91")
    ? digits.slice(2)
    : digits.length === 11 && digits.startsWith("0")
      ? digits.slice(1)
      : digits;
  return /^[6-9]\d{9}$/.test(phone) ? phone : "";
}
