import { verifyFirebaseIdToken } from "./parse-order.js";

const UA = { "User-Agent": "EatParkMenu/1.0 (restaurant menu app)" };
const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 60;
const MAX_RATE_KEYS = 500;
const rateWindows = new Map();

function allowRequest(uid) {
  const now = Date.now();
  for (const [key, entry] of rateWindows) {
    if (now - entry.startedAt >= RATE_WINDOW_MS) rateWindows.delete(key);
  }
  const existing = rateWindows.get(uid);
  if (!existing || now - existing.startedAt >= RATE_WINDOW_MS) {
    if (rateWindows.size >= MAX_RATE_KEYS) {
      const oldestKey = rateWindows.keys().next().value;
      if (oldestKey !== undefined) rateWindows.delete(oldestKey);
    }
    rateWindows.set(uid, { startedAt: now, count: 1 });
    return true;
  }
  if (existing.count >= MAX_REQUESTS_PER_WINDOW) return false;
  existing.count += 1;
  return true;
}

function isAllowedImageUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:"
      && (parsed.hostname.endsWith(".wikimedia.org") || parsed.hostname.endsWith(".wikipedia.org"));
  } catch {
    return false;
  }
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ url: null });
  }

  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID;
  if (!projectId) {
    return res.status(503).json({ url: null, error: "Server config error" });
  }
  const authHeader = String(req.headers?.authorization || req.headers?.Authorization || "");
  const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!idToken) {
    return res.status(401).json({ url: null, error: "Login required" });
  }
  let user;
  try {
    user = await verifyFirebaseIdToken(idToken, projectId);
  } catch (e) {
    if (e?.message === "certs_unavailable") {
      return res.status(503).json({ url: null, error: "Auth temporarily unavailable" });
    }
    return res.status(401).json({ url: null, error: "Invalid session" });
  }
  if (!allowRequest(user.uid)) {
    return res.status(429).json({ url: null, error: "Rate limit exceeded" });
  }

  const q = String(req.query.q || "").trim().slice(0, 80);
  if (!q) return res.status(400).json({ url: null });
  try {
    const api =
      "https://en.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrlimit=6" +
      "&prop=pageimages&piprop=thumbnail&pithumbsize=600&gsrsearch=" +
      encodeURIComponent(q + " food");
    const r = await fetch(api, { headers: UA, signal: AbortSignal.timeout(8_000) });
    if (!r.ok) return res.status(502).json({ url: null });
    const d = await r.json();
    const pages = Object.values((d.query && d.query.pages) || {}).sort((a, b) => a.index - b.index);
    const hit = pages.find((p) => p.thumbnail && !/\.svg|flag|logo|map/i.test(p.thumbnail.source));
    if (!hit || !isAllowedImageUrl(hit.thumbnail.source)) return res.status(200).json({ url: null });

    const imgRes = await fetch(hit.thumbnail.source, { headers: UA, signal: AbortSignal.timeout(8_000) });
    if (!imgRes.ok) return res.status(200).json({ url: null });
    const contentLength = Number(imgRes.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > 5 * 1024 * 1024) {
      return res.status(413).json({ url: null });
    }
    const type = String(imgRes.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!type.startsWith("image/") || type === "image/svg+xml") {
      return res.status(200).json({ url: null });
    }
    const reader = imgRes.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 5 * 1024 * 1024) {
        await reader.cancel();
        return res.status(413).json({ url: null });
      }
      chunks.push(Buffer.from(value));
    }
    const buf = Buffer.concat(chunks, size);

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME || process.env.VITE_CLOUDINARY_CLOUD_NAME || "nnddxvcn";
    const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET || process.env.VITE_CLOUDINARY_UPLOAD_PRESET || "eatpark_uploads";
    const fd = new FormData();
    fd.append("file", "data:" + type + ";base64," + buf.toString("base64"));
    fd.append("upload_preset", uploadPreset);
    const up = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`, {
      method: "POST",
      body: fd,
      signal: AbortSignal.timeout(15_000),
    });
    if (!up.ok) return res.status(502).json({ url: null });
    const u = await up.json();

    res.setHeader("Cache-Control", "s-maxage=86400");
    res.status(200).json({ url: u.secure_url || null });
  } catch {
    res.status(500).json({ url: null });
  }
}
