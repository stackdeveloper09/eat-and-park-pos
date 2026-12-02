const UNITS = "kgs?|kilo|gm|gms|grams?|g|ltr|litres?|liters?|l|ml|pcs?|pieces?|dozen|dz|packets?|pkt|box(?:es)?|bags?|bori|tray|किलो|ग्राम|लीटर|पैकेट|पीस"

// pehle match hone wali category jeetegi (sauce pehle, taaki "tomato sauce" sabzi me na jaye)
const CATS = [
  ["grocery", ["sauce","sos","ketchup","vinegar","सॉस","सास","सिरका","केचप"]],
  ["veg", ["pyaj","pyaz","pyaaz","onion","aloo","potato","tamatar","tomato","mirch","adrak","lahsun","dhaniya","palak","gobhi","bhindi","nimbu","gajar","matar","sabji","jalapeno","capsicum","shimla","khira","प्याज","आलू","टमाटर","मिर्च","अदरक","लहसुन","धनिया","पालक","गोभी","भिंडी","नींबू","गाजर","मटर","सब्जी","शिमला","खीरा","जलापेनो","पत्ता","फूल"]],
  ["dairy", ["paneer","doodh","milk","dahi","curd","butter","makhan","cheese","cream","ghee","पनीर","दूध","दही","मक्खन","चीज","क्रीम","घी"]],
  ["meat", ["chicken","murga","mutton","egg","anda","fish","machli","चिकन","मटन","अंडा","मछली"]],
  ["gas", ["gas","cylinder","cylendar","गैस","सिलेंडर"]],
  ["grocery", ["atta","maida","chawal","rice","dal","tel","oil","namak","salt","sugar","cheeni","masala","besan","suji","आटा","मैदा","चावल","दाल","तेल","नमक","चीनी","मसाला","बेसन","सूजी"]],
  ["packag", ["container","foil","tissue","carry","parcel","packing","कंटेनर","फॉयल"]],
  ["bever", ["cold drink","pepsi","coke","water","soda","juice","pani","पानी","जूस"]],
]

function cleanWhatsApp(text) {
  return String(text || "")
    .replace(/\[\s*\d{1,2}[:.]\d{2}[^\]]*\][^:\n]*:/g, "\n")
    .replace(/^\d{1,2}\/\d{1,2}\/\d{2,4},?\s*\d{1,2}[:.]\d{2}\s*(?:am|pm)?\s*-\s*[^:\n]*:/gim, "\n")
}

export function parseStockList(text, defaultUnit = "kg") {
  return cleanWhatsApp(text).split(/\n|;|,(?!\d{3})/).map(raw => {
    let s = raw.trim().replace(/^\s*(\d+[.)]|[-*•])\s+/, "")
    if (!s) return null
    s = s.replace(/[–—]/g, "-")
    if (!/[A-Za-z\u0900-\u097F]/.test(s)) return null          // sirf number/phone
    if (/^\+?\d[\d\s-]{8,}$/.test(s)) return null               // phone number
    if (/:\s*$/.test(s)) return null                            // heading
    if (/^(total|thanks?|thank you|dhanyawad|ok|hi|hello)\b/i.test(s)) return null
    const q = "(\\d+(?:\\.\\d+)?)", u = `(${UNITS})?`
    let m = s.match(new RegExp(`^${q}\\s*${u}\\s*[-:x]?\\s*(.+)$`, "i"))
    let item, qty, unit
    if (m && isNaN(m[3])) { qty = m[1]; unit = m[2]; item = m[3] }
    else if ((m = s.match(new RegExp(`^(.+?)\\s*[-:x]?\\s*${q}\\s*${u}$`, "i")))) { item = m[1]; qty = m[2]; unit = m[3] }
    else { item = s; qty = "1" }
    item = item.replace(/[-:x]+$/i, "").trim().toLowerCase()
    return { line: raw.trim(), item, qty: Number(qty), unit: (unit || defaultUnit).toLowerCase() }
  }).filter(r => r && r.item)
}

// vendors: [{id,name,category,active}], history: [{item, vendorId}]
export function matchVendor(row, vendors, history = []) {
  const act = vendors.filter(v => v.active !== false)
  try {
    const choices = JSON.parse(localStorage.getItem("vendorItemChoice") || "{}")
    const storedId = choices && typeof choices === "object" && !Array.isArray(choices)
      ? choices[String(row.item || "").trim().toLowerCase()]
      : ""
    const chosen = act.find(v => v.id === storedId)
    if (chosen) return { vendorId: chosen.id, candidates: [chosen.id] }
  } catch {}
  const named = act.find(v => row.line.toLowerCase().includes(String(v.name).toLowerCase()))
  if (named) return { vendorId: named.id, candidates: [named.id] }
  const past = history.filter(h => String(h.item).toLowerCase() === row.item)
  if (past.length) {
    const c = {}; past.forEach(h => (c[h.vendorId] = (c[h.vendorId] || 0) + 1))
    const best = Object.keys(c).sort((a, b) => c[b] - c[a])[0]
    return { vendorId: best, candidates: [best] }
  }
  for (const [cat, words] of CATS) {
    if (words.some(w => row.item.includes(w))) {
      const c = act.filter(v => String(v.category).toLowerCase().includes(cat))
      if (c.length === 1) return { vendorId: c[0].id, candidates: [c[0].id] }
      const itemWords = row.item.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
      const namedVendor = c.find(v => String(v.name).toLowerCase()
        .split(/[^\p{L}\p{N}]+/u).some(word => word.length > 2 && itemWords.includes(word)))
      return namedVendor
        ? { vendorId: namedVendor.id, candidates: c.map(v => v.id) }
        : { vendorId: null, candidates: c.map(v => v.id) }
    }
  }
  return { vendorId: null, candidates: [] }
}

export function rememberVendor(item, vendorId) {
  try {
    const key = String(item || "").trim().toLowerCase()
    if (!key || !vendorId) return
    const stored = JSON.parse(localStorage.getItem("vendorItemChoice") || "{}")
    const choices = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {}
    choices[key] = vendorId
    localStorage.setItem("vendorItemChoice", JSON.stringify(choices))
  } catch {}
}