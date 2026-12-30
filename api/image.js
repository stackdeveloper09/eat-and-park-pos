const UA = { "User-Agent": "EatParkMenu/1.0 (restaurant menu app)" };

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ url: null });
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
    if (!hit) return res.status(200).json({ url: null });

    const imgRes = await fetch(hit.thumbnail.source, { headers: UA, signal: AbortSignal.timeout(8_000) });
    if (!imgRes.ok) return res.status(200).json({ url: null });
    const contentLength = Number(imgRes.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > 5 * 1024 * 1024) {
      return res.status(413).json({ url: null });
    }
    const type = imgRes.headers.get("content-type") || "image/jpeg";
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

    const fd = new FormData();
    fd.append("file", "data:" + type + ";base64," + buf.toString("base64"));
    fd.append("upload_preset", "eatpark_uploads");
    const up = await fetch("https://api.cloudinary.com/v1_1/nnddxvcn/image/upload", {
      method: "POST",
      body: fd,
      signal: AbortSignal.timeout(15_000),
    });
    if (!up.ok) return res.status(502).json({ url: null });
    const u = await up.json();

    res.setHeader("Cache-Control", "s-maxage=86400");
    res.status(200).json({ url: u.secure_url || null });
  } catch (e) {
    res.status(500).json({ url: null });
  }
}
