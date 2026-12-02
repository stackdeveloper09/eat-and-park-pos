export function formatVendorName(name) {
  return String(name || "").trim().toLowerCase()
    .replace(/(^|[\s'’./-])([a-z])/g, (_, separator, letter) => `${separator}${letter.toUpperCase()}`);
}
