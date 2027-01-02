#!/usr/bin/env node
/**
 * Eat & Park — Batch Dish Image Generator (Option C)
 *
 * Generates exact 1:1 rustic-wooden-table restaurant photos for every dish in
 * `settings/menu`, uploads them directly to Cloudinary (`eatpark_uploads`) with
 * fast auto-optimized URLs (`f_auto,q_auto,w_640,h_640,c_fill`), and checkpoints
 * after every single image so you can stop & resume safely at any time.
 *
 * Features:
 *   - Deduplicates size/portion variants (e.g. "Mutton Handi 500g" & "1 Kg" share 1 photo)
 *   - Skips items that already have a Cloudinary image (unless --overwrite is passed)
 *   - Always writes a timestamped backup before updating Firestore
 *   - Supports --dry-run, --limit=20, --delay=2500, --input=menu.json, --save-firestore
 *
 * Required env vars:
 *   GEMINI_API_KEY                 (Google AI Studio key with Imagen billing enabled)
 *
 * Optional env vars:
 *   IMAGEN_MODEL                   (default: imagen-3.0-generate-002)
 *   VITE_CLOUDINARY_CLOUD_NAME     (default: nnddxvcn)
 *   CLOUDINARY_UPLOAD_PRESET       (default: eatpark_uploads)
 *   FIREBASE_SERVICE_ACCOUNT_JSON  (or GOOGLE_APPLICATION_CREDENTIALS path — needed for Firestore read/write)
 *
 * Examples:
 *   node scripts/generate-menu-images.mjs --dry-run
 *   node scripts/generate-menu-images.mjs --limit=15
 *   node scripts/generate-menu-images.mjs --limit=50 --save-firestore
 *   node scripts/generate-menu-images.mjs --input=menu.json --out=menu-updated.json
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const args = new Map();
for (const raw of process.argv.slice(2)) {
  if (!raw.startsWith("--")) continue;
  const [key, value = "true"] = raw.slice(2).split("=");
  args.set(key.trim(), value.trim());
}

const DRY_RUN = args.get("dry-run") === "true";
const OVERWRITE = args.get("overwrite") === "true";
const SAVE_FIRESTORE = args.get("save-firestore") === "true";
const LIMIT = Number.isFinite(Number(args.get("limit"))) ? Math.max(1, Number(args.get("limit"))) : Infinity;
const DELAY_MS = Number.isFinite(Number(args.get("delay"))) ? Math.max(500, Number(args.get("delay"))) : 2500;
const INPUT_FILE = args.get("input") || "";
const OUTPUT_FILE = args.get("out") || "scripts/menu-with-images.json";
const CHECKPOINT_FILE = "scripts/.menu-images-checkpoint.json";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const REQUESTED_MODEL = args.get("model") || process.env.IMAGEN_MODEL || "";
const RAW_CLOUD_NAME = args.get("cloud-name") || process.env.VITE_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME || "nnddxvcn";
const CLOUD_NAME = /^[a-f0-9]{24,}$/i.test(RAW_CLOUD_NAME) ? "nnddxvcn" : RAW_CLOUD_NAME;
const UPLOAD_PRESET = process.env.CLOUDINARY_UPLOAD_PRESET || "eatpark_uploads";
let resolvedImageModel = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isRealDishImage(url) {
  const value = String(url || "").trim();
  return /^https?:\/\/res\.cloudinary\.com\//i.test(value);
}

/**
 * Normalizes variant names so "Fish Curry (2 pc)" and "Fish Curry (4 pc)"
 * or "Mutton Handi 500g" and "Mutton Handi 1 Kg" share one exact photo.
 */
function dishBaseKey(item) {
  const cleaned = String(item?.name || "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b\d+\s*(?:pc|pcs|piece|pieces|g|gm|gms|gram|grams|kg|kgs|ml|l|ltr|half|full|reg|regular|large|small|medium|plate|bowl)\b/gi, " ")
    .replace(/\b(?:half|full|regular|large|medium|small|quarter|family|jumbo)\b/gi, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return cleaned || String(item?.id || "").toLowerCase();
}

function optimizeCloudinaryUrl(secureUrl) {
  const url = String(secureUrl || "").trim();
  if (!url.includes("/image/upload/")) return url;
  if (url.includes("/f_auto,q_auto,")) return url;
  return url.replace("/image/upload/", "/image/upload/f_auto,q_auto,w_640,h_640,c_fill/");
}

function buildDishPrompt(item) {
  const name = String(item?.name || "Indian dish").replace(/\([^)]*\)/g, "").trim();
  const category = String(item?.category || "").replace(/^\d+\.\s*/, "").trim();
  const desc = String(item?.desc || item?.description || "").trim();
  const isVeg = item?.veg === true || item?.isVeg === true;
  const dietHint = isVeg ? "pure vegetarian" : item?.veg === false ? "authentic non-vegetarian" : "";
  return [
    `Square 1:1 photorealistic restaurant menu photograph of "${name}"`,
    dietHint ? `(${dietHint})` : "",
    category ? `from the "${category}" section` : "",
    desc ? `— ${desc}.` : ".",
    "Served freshly cooked and steaming in authentic Indian copper/ceramic tableware on a dark rustic wooden restaurant table.",
    "Warm moody natural side lighting, shallow depth of field, appetizing garnish, high-end food photography.",
    "No text, no labels, no prices, no watermarks, no logos.",
  ].filter(Boolean).join(" ");
}

function loadCheckpoint() {
  try {
    if (!fs.existsSync(CHECKPOINT_FILE)) return {};
    return JSON.parse(fs.readFileSync(CHECKPOINT_FILE, "utf8")) || {};
  } catch {
    return {};
  }
}

function saveCheckpoint(data) {
  fs.mkdirSync(path.dirname(CHECKPOINT_FILE), { recursive: true });
  fs.writeFileSync(CHECKPOINT_FILE, JSON.stringify(data, null, 2), "utf8");
}

async function initFirestoreIfNeeded() {
  const { applicationDefault, cert, getApps, initializeApp } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  if (getApps().length > 0) return getFirestore();

  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (rawJson) {
    const parsed = JSON.parse(rawJson);
    if (typeof parsed.private_key === "string") {
      parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
    }
    initializeApp({ credential: cert(parsed) });
    return getFirestore();
  }
  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (credPath) {
    if (!fs.existsSync(credPath)) {
      throw new Error(`Service account file nahi mili: "${credPath}". Asli path dein ya Firebase Console -> Project Settings -> Service Accounts -> Generate new private key se download karein.`);
    }
    initializeApp({ credential: applicationDefault() });
    return getFirestore();
  }
  throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS (or pass --input=menu.json).");
}

async function discoverImageModel() {
  if (resolvedImageModel) return resolvedImageModel;
  if (REQUESTED_MODEL) {
    const mode = /imagen/i.test(REQUESTED_MODEL) ? "predict" : "generateContent";
    resolvedImageModel = { name: REQUESTED_MODEL.replace(/^models\//, ""), mode };
    return resolvedImageModel;
  }

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(GEMINI_API_KEY)}`,
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`ListModels HTTP ${res.status}: ${text.slice(0, 240)}`);
  }
  const data = await res.json();
  const models = Array.isArray(data?.models) ? data.models : [];
  const shortName = (m) => String(m?.name || "").replace(/^models\//, "");

  // 1. Prefer Imagen (:predict) models
  const imagenCandidates = [
    "imagen-4.0-fast-generate-001",
    "imagen-4.0-generate-001",
    "imagen-4.0-ultra-generate-001",
    "imagen-3.0-generate-002",
  ];
  for (const candidate of imagenCandidates) {
    const found = models.find(
      (m) => shortName(m) === candidate && (m.supportedGenerationMethods || []).includes("predict"),
    );
    if (found) {
      resolvedImageModel = { name: candidate, mode: "predict" };
      return resolvedImageModel;
    }
  }
  const anyImagen = models.find(
    (m) => /imagen/i.test(shortName(m)) && (m.supportedGenerationMethods || []).includes("predict"),
  );
  if (anyImagen) {
    resolvedImageModel = { name: shortName(anyImagen), mode: "predict" };
    return resolvedImageModel;
  }

  // 2. Fallback to Gemini native image generation (:generateContent)
  const geminiCandidates = [
    "gemini-2.5-flash-image",
    "gemini-2.5-flash-image-preview",
    "gemini-2.0-flash-exp-image-generation",
    "gemini-2.0-flash-preview-image-generation",
  ];
  for (const candidate of geminiCandidates) {
    const found = models.find(
      (m) => shortName(m) === candidate && (m.supportedGenerationMethods || []).includes("generateContent"),
    );
    if (found) {
      resolvedImageModel = { name: candidate, mode: "generateContent" };
      return resolvedImageModel;
    }
  }
  const anyGeminiImage = models.find(
    (m) => /image/i.test(shortName(m)) && (m.supportedGenerationMethods || []).includes("generateContent"),
  );
  if (anyGeminiImage) {
    resolvedImageModel = { name: shortName(anyGeminiImage), mode: "generateContent" };
    return resolvedImageModel;
  }

  const available = models.map(shortName).filter(Boolean).slice(0, 20).join(", ");
  throw new Error(`Is GEMINI_API_KEY par koi image-generation model available nahi mila. Available: ${available || "none"}`);
}

async function generateImageBase64(prompt) {
  const model = await discoverImageModel();
  if (model.mode === "predict") {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.name)}:predict?key=${encodeURIComponent(GEMINI_API_KEY)}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instances: [{ prompt }],
        parameters: {
          sampleCount: 1,
          aspectRatio: "1:1",
          outputOptions: { mimeType: "image/jpeg" },
        },
      }),
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`Imagen HTTP ${res.status}: ${text.slice(0, 240)}`);
      err.fatal = res.status === 401 || res.status === 403 || res.status === 404;
      throw err;
    }
    const data = JSON.parse(text);
    const b64 = data?.predictions?.[0]?.bytesBase64Encoded;
    if (!b64) throw new Error("Imagen response did not include bytesBase64Encoded.");
    return { b64, mimeType: "image/jpeg" };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.name)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { responseModalities: ["IMAGE", "TEXT"] },
    }),
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`Gemini Image HTTP ${res.status}: ${text.slice(0, 240)}`);
    err.fatal = res.status === 401 || res.status === 403 || res.status === 404;
    throw err;
  }
  const data = JSON.parse(text);
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const imagePart = parts.find((part) => part?.inlineData?.data);
  if (!imagePart) throw new Error("Gemini response did not include inline image data.");
  return {
    b64: imagePart.inlineData.data,
    mimeType: imagePart.inlineData.mimeType || "image/png",
  };
}

async function uploadToCloudinary(base64Data, publicSlug, mimeType = "image/jpeg") {
  const form = new FormData();
  form.append("file", `data:${mimeType};base64,${base64Data}`);
  form.append("upload_preset", UPLOAD_PRESET);
  form.append("folder", "eatpark-menu");
  if (publicSlug) form.append("public_id", publicSlug.slice(0, 80));
  const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(CLOUD_NAME)}/image/upload`, {
    method: "POST",
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.secure_url) {
    throw new Error(`Cloudinary HTTP ${res.status}: ${data?.error?.message || "Upload failed"}`);
  }
  return optimizeCloudinaryUrl(data.secure_url);
}

async function main() {
  let db = null;
  let items = [];

  if (INPUT_FILE) {
    const raw = JSON.parse(fs.readFileSync(INPUT_FILE, "utf8"));
    items = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
  } else {
    db = await initFirestoreIfNeeded();
    const snap = await db.doc("settings/menu").get();
    items = Array.isArray(snap.data()?.items) ? snap.data().items : [];
  }

  if (!items.length) {
    throw new Error("No menu items found. Pass --input=menu.json or configure Firestore credentials.");
  }

  if (!DRY_RUN && !GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is missing. Set it in your terminal or run with --dry-run first.");
  }

  const checkpoint = loadCheckpoint();
  const pendingByKey = new Map();
  let alreadyHasImage = 0;

  for (const item of items) {
    const existing = item.image || item.imageUrl || "";
    const key = dishBaseKey(item);
    if (!OVERWRITE && (isRealDishImage(existing) || checkpoint[key])) {
      alreadyHasImage += 1;
      continue;
    }
    if (!pendingByKey.has(key)) pendingByKey.set(key, item);
  }

  const uniquePending = [...pendingByKey.entries()];
  const toProcess = uniquePending.slice(0, LIMIT);

  const modelInfo = DRY_RUN
    ? { name: REQUESTED_MODEL || "auto-detect via ListModels", mode: "auto" }
    : await discoverImageModel();

  console.log(`\n🍽️  Eat & Park Batch Dish Image Generator`);
  console.log(`   Total menu items       : ${items.length}`);
  console.log(`   Already covered/cached : ${alreadyHasImage}`);
  console.log(`   Unique dishes pending  : ${uniquePending.length}`);
  console.log(`   Will generate this run : ${toProcess.length}${DRY_RUN ? " (DRY RUN)" : ""}`);
  console.log(`   Model                  : ${modelInfo.name} (${modelInfo.mode})`);
  console.log(`   Cloudinary             : ${CLOUD_NAME} / ${UPLOAD_PRESET}\n`);

  if (DRY_RUN) {
    toProcess.slice(0, 25).forEach(([key, item], idx) => {
      console.log(`   ${idx + 1}. [${key}] ${item.name} (${item.category || "Uncategorized"})`);
    });
    if (toProcess.length > 25) console.log(`   ... +${toProcess.length - 25} more unique dishes.`);
    return;
  }

  let generated = 0;
  let failed = 0;

  for (let i = 0; i < toProcess.length; i += 1) {
    const [key, item] = toProcess[i];
    const prompt = buildDishPrompt(item);
    const slug = `dish-${key.replace(/\s+/g, "-")}`;
    process.stdout.write(`[${i + 1}/${toProcess.length}] ${item.name} ... `);
    try {
      const { b64, mimeType } = await generateImageBase64(prompt);
      const url = await uploadToCloudinary(b64, slug, mimeType);
      checkpoint[key] = url;
      saveCheckpoint(checkpoint);
      generated += 1;
      console.log("OK");
    } catch (error) {
      failed += 1;
      console.log(`FAIL (${error?.message || error})`);
      if (error?.fatal) {
        console.error("\n⛔ Stopping early because of a fatal auth/model error.");
        break;
      }
    }
    if (i < toProcess.length - 1) await sleep(DELAY_MS);
  }

  let reused = 0;
  const updatedItems = items.map((item) => {
    const key = dishBaseKey(item);
    const existing = item.image || item.imageUrl || "";
    const checkpointUrl = checkpoint[key];
    if (checkpointUrl && (OVERWRITE || !isRealDishImage(existing))) {
      reused += 1;
      return { ...item, image: checkpointUrl };
    }
    return item;
  });

  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify({ items: updatedItems }, null, 2), "utf8");
  console.log(`\n📄 Saved updated JSON → ${OUTPUT_FILE}`);
  console.log(`✅ Generated: ${generated} | Applied to items: ${reused} | Failed: ${failed}`);

  if (SAVE_FIRESTORE) {
    if (!db) db = await initFirestoreIfNeeded();
    const backupFile = `scripts/.menu-backup-${Date.now()}.json`;
    fs.writeFileSync(backupFile, JSON.stringify({ items }, null, 2), "utf8");
    console.log(`💾 Backup saved → ${backupFile}`);
    await db.doc("settings/menu").set({ items: updatedItems }, { merge: true });
    console.log("🔥 Updated Firestore settings/menu successfully!");
  } else {
    console.log("ℹ️  Run again with --save-firestore to push these image URLs live into Firestore.");
  }
}

main().catch((error) => {
  console.error("\n❌ Error:", error?.message || error);
  process.exit(1);
});
