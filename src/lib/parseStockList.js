const UNITS = [
  "kgs?", "kilo", "kilogram", "gm", "gms", "grams?", "g", "quintal", "kwintal",
  "ltr", "ltrs", "litres?", "liters?", "l", "ml",
  "pcs?", "pieces?", "nag", "dozen", "dozens", "dz", "darjan",
  "packets?", "pkt", "pkts", "pct", "pcts", "pouch(?:es)?", "sachet",
  "box(?:es)?", "carton", "peti", "dibba", "dabba",
  "bags?", "bori", "bora", "katta",
  "tray", "trays", "crate", "crates",
  "bottles?", "btl", "jars?", "cans?", "tins?",
  "bundles?", "gaddi", "guchha", "rolls?",
  "किलो", "केजी", "ग्राम", "क्विंटल", "लीटर", "लिटर", "एमएल",
  "पीस", "नग", "गो", "ठो", "दर्जन", "पैकेट", "पाउच",
  "पेटी", "डिब्बा", "डब्बा", "बोरी", "बोरा", "कट्टा",
  "ट्रे", "क्रेट", "बोतल", "जार", "टिन", "कैन", "बंडल", "गड्डी", "गुच्छा", "रोल"
].join("|")

// Pehle match hone wali category jeetegi:
// 1. Compound overrides (sauce, paste, masala powder, milk powder) sabse pehle
const CATS = [
  // 1. COMPOUND GROCERY OVERRIDES (taaki "tomato sauce" veg me aur "chicken masala" chicken me na jaye)
  [
    "grocery",
    [
      "sauce", "sos", "ketchup", "puree", "paste", "vinegar", "sirka",
      "mayonnaise", "mayo", "schezwan", "oregano", "chilli flakes", "seasoning",
      "ginger garlic", "garlic paste", "ginger paste", "tamarind paste", "imli paste",
      "tomato puree", "tomato ketchup", "tomato sauce", "chilli sauce", "green sauce", "soya sauce",
      "chicken masala", "mutton masala", "fish masala", "egg masala", "meat masala",
      "paneer masala", "shahi paneer", "kadai paneer", "butter chicken masala",
      "milk powder", "coconut milk", "peanut butter", "custard powder",
      "rose water", "gulab jal", "kewra", "essence", "food color", "food colour",
      "सॉस", "सास", "ग्रीन सॉस", "टोमैटो सॉस", "केचप", "प्यूरी", "पेस्ट", "सिरका",
      "मेयोनीज", "शेजवान", "अदरक लहसुन पेस्ट", "मिल्क पाउडर", "गुलाब जल", "केवड़ा"
    ]
  ],

  // 2. PACKAGING & DISPOSABLES
  [
    "packag",
    [
      "container", "plastic container", "silver foil", "aluminium foil", "aluminum foil",
      "foil", "butter paper", "wrapping paper", "cling film", "food wrap",
      "tissue", "napkin", "paper napkin", "kitchen roll", "toilet roll",
      "carry bag", "polythene", "panni", "jhola",
      "parcel", "packing", "parcel box", "biryani box", "pizza box", "sweet box",
      "paper plate", "paper cup", "paper glass", "disposable", "thali", "dona", "pattal",
      "spoon", "fork", "knife", "straw", "stirrer", "toothpick", "skewer", "bamboo stick",
      "rubber band", "tape", "cello tape", "stapler", "bill roll", "thermal roll",
      "कंटेनर", "फॉयल", "बटर पेपर", "टिशू", "नैपकिन", "पन्नी", "झोला", "कैरी बैग",
      "पार्सल", "पैकिंग", "डिब्बा", "प्लेट", "गिलास", "दोना", "पत्तल", "चम्मच", "स्ट्रॉ", "टूथपिक"
    ]
  ],

  // 3. CLEANING & HOUSEKEEPING
  [
    "clean",
    [
      "vim", "dishwash", "pril", "surf", "detergent", "wheel", "tide", "rin",
      "harpic", "phenyl", "finail", "lizol", "sanitizer", "handwash", "dettol", "soap", "sabun",
      "scrubber", "juna", "steel wool", "sponge", "jhadu", "broom", "pocha", "mop",
      "garbage bag", "dustbin bag", "clean", "cleaning",
      "विम", "सर्फ", "डिटर्जेंट", "फिनाइल", "हार्पिक", "सैनिटाइजर", "हैंडवाश", "साबुन",
      "जूना", "झाड़ू", "पोछा", "सफाई"
    ]
  ],

  // 4. BEVERAGES & WATER
  [
    "bever",
    [
      "cold drink", "soft drink", "pepsi", "coke", "coca cola", "thums up", "thumbs up",
      "sprite", "fanta", "limca", "maaza", "frooti", "slice", "mountain dew", "mirinda",
      "7up", "appy", "red bull", "energy drink", "soda", "tonic water", "ginger ale",
      "mineral water", "water jar", "bisleri", "aquafina", "kinley", "water bottle", "water",
      "juice", "real juice", "tropicana", "mocktail", "mojito", "syrup", "crush", "squash",
      "ice cube", "baraf", "pani", "thanda",
      "कोल्ड ड्रिंक", "सॉफ्ट ड्रिंक", "पेप्सी", "कोक", "स्प्राइट", "माजा", "फ्रूटी",
      "सोडा", "मिनरल वाटर", "पानी", "जूस", "सिरप", "क्रश", "बरफ", "बर्फ", "ठंडा"
    ]
  ],

  // 5. GAS & FUEL
  [
    "gas",
    [
      "gas", "cylinder", "cylendar", "lpg", "commercial cylinder", "bhatti",
      "charcoal", "coal", "koyla", "koila",
      "गैस", "सिलेंडर", "भट्ठी", "कोयला", "कोइला"
    ]
  ],

  // 6. DAIRY, FROZEN & SOYA
  [
    "dairy",
    [
      "paneer", "panir", "cottage cheese", "chhena", "chena", "khoya", "mawa",
      "doodh", "dudh", "milk", "full cream milk", "toned milk",
      "dahi", "curd", "yogurt", "mattha", "chhachh", "chach", "lassi",
      "butter", "makhan", "makkhan", "white butter", "nainu", "amul butter",
      "ghee", "desi ghee", "cow ghee",
      "cheese", "mozzarella", "cheddar", "cheese slice", "cheese cube", "cheese spread",
      "cream", "fresh cream", "amul cream", "whipping cream", "malai",
      "ice cream", "kulfi", "soya chaap", "chaap", "frozen matar", "frozen peas", "frozen corn",
      "पनीर", "छेना", "खोया", "मावा", "दूध", "दही", "मट्ठा", "छाछ", "लस्सी",
      "मक्खन", "नैनू", "घी", "देसी घी", "चीज", "मोजरेला", "क्रीम", "मलाई",
      "आइसक्रीम", "सोया चाप", "चाप"
    ]
  ],

  // 7. POULTRY (Eggs pehle "Dairy & Poultry" me check honge, na milne par "Chicken" me)
  [
    "poultry",
    [
      "egg", "eggs", "anda", "ande", "dim", "tray anda",
      "अंडा", "अंडे"
    ]
  ],

  // 8. CHICKEN, MEAT, EGGS & SEAFOOD
  [
    "chicken",
    [
      "chicken", "murga", "murg", "broiler", "desi chicken", "boneless chicken", "boneless",
      "chicken leg", "chicken breast", "chicken wings", "lollypop", "lollipop", "chicken keema",
      "mutton", "lamb", "gosht", "khassi", "bakra", "mutton keema", "boti", "nalli",
      "egg", "eggs", "anda", "ande", "dim", "tray anda",
      "fish", "machli", "machhari", "rohu", "katla", "pomfret", "surmai", "boneless fish",
      "prawn", "prawns", "jhinga", "crab", "kekda",
      "चिकन", "मुर्गा", "मुर्ग", "बोनलेस", "मटन", "गोश्त", "खस्सी", "बकरा", "कीमा",
      "अंडा", "अंडे", "मछली", "मछरी", "रोहू", "कतला", "झींगा"
    ]
  ],

  // 9. VEGETABLES, HERBS & FRESH FRUITS (English + Hindi + Bhojpuri)
  [
    "veg",
    [
      // Aloo / Pyaj / Tamatar / Mirch / Adrak / Lahsun (common typos included)
      "pyaj", "pyaz", "pyaaz", "piyaj", "piyaz", "onion", "red onion", "sambar onion",
      "hara pyaj", "sagga pyaj", "spring onion",
      "aloo", "alu", "aalu", "aaloo", "allo", "allu", "alua", "potato", "baby potato", "pahadi aloo",
      "tamatar", "tamater", "tomato", "cherry tomato",
      "mirch", "mirchi", "mircha", "marcha", "chilli", "chili", "green chilli", "hari mirch",
      "lal mirch", "achari mirch", "motki mirch",
      "adrak", "adi", "aadhi", "ginger",
      "lahsun", "lahasun", "lasun", "rasun", "garlic", "peeled garlic", "chhila lahsun",

      // Herbs & Saag
      "dhaniya", "dhania", "dhniya", "dhaniya patta", "hara dhaniya", "coriander", "coriender",
      "pudina", "podina", "mint", "mint leaves",
      "kari patta", "kadi patta", "curry leaves", "meetha neem",
      "palak", "spinach", "saag", "sarson saag", "bathua", "chaulai", "methi saag", "hari methi",

      // Common Sabziyan
      "gobhi", "gobi", "kobi", "phool gobhi", "fulgobhi", "cauliflower",
      "patta gobhi", "band gobhi", "bandha", "cabbage", "red cabbage",
      "bhindi", "ladyfinger", "lady finger", "okra",
      "baingan", "baigan", "bhanta", "brinjal", "eggplant", "bharta baingan",
      "lauki", "ghiya", "doodhi", "bottle gourd",
      "kaddu", "kohra", "kohda", "sitaphal", "pumpkin",
      "karela", "bitter gourd",
      "parwal", "parora", "pointed gourd",
      "nenua", "torai", "turai", "jhingi", "ridge gourd", "sponge gourd",
      "kundru", "kundri", "ivy gourd", "tinda",
      "khira", "kheera", "kakdi", "cucumber",
      "gajar", "carrot",
      "mooli", "muli", "murai", "radish",
      "matar", "hara matar", "chhimi", "peas", "green peas",
      "beans", "french beans", "sem", "bodi", "barbati", "cluster beans", "gawar",
      "nimbu", "nibu", "neebu", "nebu", "nembu", "lembu", "lemon", "lime",
      "capsicum", "capcicum", "shimla mirch", "shimla", "bell pepper", "yellow capsicum", "red capsicum",
      "mushroom", "khumbhi", "button mushroom",
      "baby corn", "sweet corn", "corn", "makai", "bhutta",
      "chukandar", "beetroot",
      "kathal", "jackfruit",
      "sahjan", "munga", "drumstick",
      "ol", "suran", "jimikand", "yam", "arbi", "kachu", "taro",
      "kachcha kela", "kacha kela", "raw banana", "kachcha aam", "kairi", "amla",
      "nariyal", "kachcha nariyal", "coconut",

      // Exotic & Salad Veggies
      "broccoli", "brocoli", "zucchini", "jalapeno", "olive", "black olive", "green olive",
      "lettuce", "iceberg", "celery", "parsley", "basil", "bok choy", "pok choy", "asparagus",

      // Fruits
      "sabji", "sabzi", "vegetable", "vegetables", "veggies", "salad",
      "apple", "seb", "banana", "kela", "pineapple", "ananas", "pomegranate", "anar",
      "mango", "aam", "orange", "santra", "papaya", "papita", "watermelon", "tarbooj",
      "grapes", "angoor", "strawberry", "kiwi", "chikoo",

      // Devanagari (Hindi + Bhojpuri)
      "प्याज", "पियाज", "सग्गा प्याज", "आलू", "अलुआ", "टमाटर", "टमातर",
      "मिर्च", "मिर्चा", "मर्चा", "हरी मिर्च", "अदरक", "आदी", "लहसुन", "रसून",
      "धनिया", "धनिया पत्ता", "पुदीना", "पोदीना", "करी पत्ता", "कड़ी पत्ता",
      "पालक", "साग", "बथुआ", "मेथी साग",
      "गोभी", "कोबी", "फूलगोभी", "पत्तागोभी", "बंदगोभी", "बंधा",
      "भिंडी", "भिन्डी", "बैंगन", "बैगन", "भांटा", "भंटा",
      "लौकी", "घीया", "कद्दू", "कोहड़ा", "कोहरा", "करेला", "करैला",
      "परवल", "नेनुआ", "तोरई", "झिंगी", "कुंदरू", "टिंडा",
      "खीरा", "ककड़ी", "गाजर", "मूली", "मुरई", "मटर", "छीमी",
      "बीन्स", "सेम", "बोदी", "नींबू", "नेबू", "शिमला मिर्च", "शिमला",
      "मशरूम", "बेबी कॉर्न", "स्वीट कॉर्न", "मकई", "भुट्टा", "चुकंदर",
      "कटहल", "सहजन", "मुनगा", "ओल", "सूरन", "अरबी", "कचू", "कच्चा केला", "नारियल",
      "ब्रोकली", "जुकिनी", "जलापेनो", "ऑलिव", "सब्जी", "सलाद",
      "सेब", "केला", "अनानास", "अनार", "आम", "संतरा", "पपीता", "तरबूज", "अंगूर"
    ]
  ],

  // 10. GROCERY, KIRANA, SPICES, OILS, PULSES & DRY FRUITS
  [
    "grocery",
    [
      // Atta, Maida & Flours
      "atta", "aata", "wheat flour", "chakki atta", "maida", "refined flour",
      "besan", "gram flour", "suji", "sooji", "rava", "semolina",
      "cornflour", "corn flour", "ararot", "arrowroot", "makki atta", "bajra", "jowar", "ragi",
      "sattu", "chana sattu", "rice flour", "chawal atta", "bread crumbs", "breadcrumbs",

      // Rice, Poha, Noodles & Pasta
      "chawal", "rice", "basmati", "jeera rice", "steam rice", "sella", "golden sella",
      "arwa", "usna", "katarani", "sonam", "biryani rice", "broken rice", "khuddi",
      "poha", "chura", "chivda", "murmura", "lai", "mudhi",
      "noodles", "chowmein", "hakka noodles", "egg noodles", "maggi", "yippee",
      "pasta", "penne", "macaroni", "spaghetti", "vermicelli", "sewai", "sevai",

      // Dal & Pulses
      "dal", "daal", "arhar", "toor", "tuar", "rahar", "moong", "mung", "masoor",
      "chana", "chana dal", "urad", "urid", "kalai", "rajma", "chole", "chhole",
      "kabuli chana", "kala chana", "safed matar", "matar dal", "lobia",
      "soyabean", "soyabin", "soya chunks", "soya badi", "nutrela",

      // Cooking Oils & Vanaspati
      "tel", "oil", "refined", "refind", "refined oil", "mustard oil", "sarson tel", "karua tel",
      "soya oil", "soyabean oil", "sunflower oil", "palm oil", "palmolein",
      "rice bran", "groundnut oil", "til oil", "sesame oil", "olive oil",
      "dalda", "vanaspati",

      // Spices (Khade & Pise Masale)
      "masala", "haldi", "hardi", "turmeric",
      "mirchi powder", "lal mirch powder", "red chilli powder", "deggi mirch", "kashmiri mirch",
      "dhaniya powder", "coriander powder",
      "jeera", "cumin", "shahi jeera", "jeera powder",
      "kali mirch", "goleki", "golki", "gol mirch", "black pepper", "white pepper",
      "laung", "lavang", "clove",
      "elaichi", "ilaychi", "chhoti elaichi", "badi elaichi", "cardamom",
      "dalchini", "cinnamon", "tejpatta", "tej patta", "bay leaf",
      "javitri", "mace", "jaiphal", "nutmeg", "chakri phool", "star anise",
      "hing", "heeng", "asafoetida",
      "ajwain", "carom", "mangrail", "kalonji", "nigella",
      "saunf", "fennel", "methi", "methi dana", "fenugreek",
      "rai", "sarson", "pili sarson", "mustard seeds",
      "kasuri methi", "kasoori methi",
      "amchur", "aamchur", "mango powder",
      "garam masala", "chat masala", "chaat masala", "kitchen king",
      "pav bhaji masala", "biryani masala", "tandoori masala", "chana masala",
      "sambhar masala", "jaljeera", "pani puri masala", "raita masala",
      "ajinomoto", "azinomoto", "msg", "tasting powder", "citric acid", "nimbu sat", "tartaric",

      // Salt, Sugar, Sweeteners & Baking
      "namak", "noon", "salt", "tata salt", "kala namak", "black salt", "sendha namak", "rock salt",
      "cheeni", "chini", "sugar", "bura", "sugar powder", "mishri",
      "gud", "gur", "mitha", "jaggery", "shahad", "honey",
      "baking soda", "mitha soda", "khane wala soda", "baking powder", "yeast", "eno",
      "custard", "jelly", "cocoa powder", "chocolate", "dark chocolate", "choco chips",
      "tutti frutti", "cherry",

      // Dry Fruits, Seeds & Bakery/Pantry
      "kaju", "cashew", "tukda kaju", "badam", "almond", "kishmish", "raisin",
      "pista", "pistachio", "akhrot", "walnut", "anjeer", "fig", "khajoor", "dates",
      "magaz", "char magaz", "melon seeds", "watermelon seeds", "pumpkin seeds",
      "til", "safed til", "kala til", "sesame", "khus khus", "posta", "poppy seeds",
      "makhana", "fox nut", "gola", "gari", "sukha nariyal", "nariyal burada", "desiccated coconut",
      "moongfali", "mungfali", "peanut", "singdana",
      "papad", "achar", "pickle", "jam", "imli", "tamarind", "kokum",
      "bread", "pav", "bun", "burger bun", "kulcha", "pizza base", "rusk", "toast", "biscuit",
      "tea", "chai", "tea patti", "chai patti", "green tea", "coffee", "nescafe", "bru",
      "matchbox", "machis", "lighter", "agarbatti", "dhoop", "kapoor", "camphor",
      "grocery", "kirana", "ration", "rashan",

      // Devanagari (Hindi + Bhojpuri)
      "आटा", "मैदा", "बेसन", "सूजी", "रवा", "कॉर्नफ्लोर", "अरारोट", "सत्तू",
      "चावल", "बासमती", "अरवा", "उसना", "पोहा", "चूड़ा", "मुरमुरा", "लाई", "नूडल्स", "चाऊमीन", "पास्ता", "सेवई",
      "दाल", "अरहर", "रहर", "तूर", "मूंग", "मसूर", "चना", "उड़द", "राजमा", "छोले", "काबुली", "लोबिया", "सोयाबीन", "बड़ी",
      "तेल", "रिफाइन", "सरसों तेल", "कड़वा तेल", "डालडा", "वनस्पति",
      "मसाला", "हल्दी", "हरदी", "जीरा", "काली मिर्च", "गोलकी", "लौंग", "इलायची",
      "दालचीनी", "तेजपत्ता", "जावित्री", "जायफल", "हींग", "अजवाइन", "मंगरैल", "कलौंजी",
      "सौंफ", "मेथी", "सरसों", "राई", "कसूरी मेथी", "अमचूर", "गरम मसाला", "चाट मसाला", "अजीनोमोटो",
      "नमक", "नून", "काला नमक", "सेंधा नमक", "चीनी", "गुड़", "मीठा", "मिश्री", "शहद",
      "मीठा सोडा", "बेकिंग पाउडर", "यीस्ट", "कस्टर्ड", "पापड़", "अचार", "जैम", "इमली",
      "ब्रेड", "पाव", "बन", "कुलचा", "पिज्जा बेस", "चाय पत्ती", "कॉफी",
      "काजू", "बादाम", "किशमिश", "पिस्ता", "अखरोट", "मगज", "तिल", "पोस्ता", "मखाना", "गरी", "मूंगफली",
      "माचिस", "अगरबत्ती", "कपूर", "किराना", "राशन"
    ]
  ]
]

function cleanWhatsApp(text) {
  return String(text || "")
    .replace(/\[\s*\d{1,2}[:.]\d{2}[^\]]*\][^:\n]*:/g, "\n")
    .replace(/^\d{1,2}\/\d{1,2}\/\d{2,4},?\s*\d{1,2}[:.]\d{2}\s*(?:am|pm)?\s*-\s*[^:\n]*:/gim, "\n")
}

function normalizeMatchText(value) {
  return String(value || "").toLowerCase().replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ")
}

// Chhote shabdon ("ol", "sem", "adi", "egg", "oil") ke liye exact word match,
// aur lambe shabdon ke liye substring + word match taaki galat category na pakde
function matchesKeyword(rawItem, normalizedItem, itemWordSet, keyword) {
  const cleanKey = normalizeMatchText(keyword)
  if (!cleanKey) return false
  if (cleanKey.length <= 3 && !cleanKey.includes(" ")) {
    return itemWordSet.has(cleanKey)
  }
  return normalizedItem.includes(cleanKey) || rawItem.includes(keyword.toLowerCase())
}

function pickBestCandidate(candidates, itemWordSet, history) {
  if (!candidates.length) return null
  if (candidates.length === 1) return candidates[0].id

  // 1. Agar vendor ke naam me item ka shabd ho (jaise "sonu pyaj shop" ya "Deepak paneer")
  const namedVendor = candidates.find(v =>
    normalizeMatchText(v.name).split(" ").some(word => word.length > 2 && itemWordSet.has(word))
  )
  if (namedVendor) return namedVendor.id

  // 2. Agar history me is category ke kisi vendor se zyada order gaya ho
  if (history.length) {
    const counts = {}
    history.forEach(h => { counts[h.vendorId] = (counts[h.vendorId] || 0) + 1 })
    const top = [...candidates].sort((a, b) => (counts[b.id] || 0) - (counts[a.id] || 0))[0]
    if (counts[top.id]) return top.id
  }

  // 3. Default: category ka pehla active vendor auto-select karein
  return candidates[0].id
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

  const normalizedItem = normalizeMatchText(row.item)
  const itemWordSet = new Set(normalizedItem.split(" ").filter(Boolean))
  const normalizedLine = ` ${normalizeMatchText(row.line)} `

  const categoryMatches = act.filter(v => {
    const category = normalizeMatchText(v.category)
    return category && (normalizedItem === category || normalizedLine.includes(` ${category} `))
  })
  if (categoryMatches.length) {
    return {
      vendorId: pickBestCandidate(categoryMatches, itemWordSet, history),
      candidates: categoryMatches.map(v => v.id)
    }
  }

  const past = history.filter(h => String(h.item).toLowerCase() === row.item)
  if (past.length) {
    const c = {}; past.forEach(h => (c[h.vendorId] = (c[h.vendorId] || 0) + 1))
    const best = Object.keys(c).sort((a, b) => c[b] - c[a])[0]
    return { vendorId: best, candidates: [best] }
  }

  for (const [cat, words] of CATS) {
    if (words.some(w => matchesKeyword(row.item, normalizedItem, itemWordSet, w))) {
      const c = act.filter(v => String(v.category).toLowerCase().includes(cat))
      if (c.length) {
        return {
          vendorId: pickBestCandidate(c, itemWordSet, history),
          candidates: c.map(v => v.id)
        }
      }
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