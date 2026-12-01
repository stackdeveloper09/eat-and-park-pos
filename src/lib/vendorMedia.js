const MAX_IMAGE_FILE_BYTES = 12 * 1024 * 1024;
const MAX_COMPRESSED_IMAGE_BYTES = 450 * 1024;

function canvasBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not process this image."));
    }, "image/jpeg", quality);
  });
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not open this image."));
    };
    image.src = url;
  });
}

export async function compressVendorPhoto(file) {
  if (!file || !file.type.startsWith("image/")) {
    throw new Error("Choose an image file.");
  }
  if (file.size > MAX_IMAGE_FILE_BYTES) {
    throw new Error("Choose an image smaller than 12 MB.");
  }

  let source;
  let closeSource = false;
  if (typeof createImageBitmap === "function") {
    source = await createImageBitmap(file);
    closeSource = true;
  } else {
    source = await loadImage(file);
  }

  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1280 / source.width, 1280 / source.height);
    let quality = 0.78;
    let dimensionScale = scale;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      canvas.width = Math.max(1, Math.round(source.width * dimensionScale));
      canvas.height = Math.max(1, Math.round(source.height * dimensionScale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Image processing is unavailable in this browser.");
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      const blob = await canvasBlob(canvas, quality);
      if (blob.size <= MAX_COMPRESSED_IMAGE_BYTES) {
        return {
          dataUrl: await blobToDataUrl(blob, "image/jpeg"),
          mimeType: "image/jpeg",
          name: String(file.name || "bill-photo.jpg").slice(0, 100),
        };
      }
      if (quality > 0.48) quality -= 0.1;
      else {
        quality = 0.62;
        dimensionScale *= 0.8;
      }
    }
    throw new Error("This photo is still too large. Choose a smaller image.");
  } finally {
    if (closeSource) source.close();
  }
}

export function blobToDataUrl(blob, mimeType = blob?.type?.split(";")[0] || "application/octet-stream") {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const base64 = result.slice(result.indexOf(",") + 1);
      if (!base64) {
        reject(new Error("Could not prepare this attachment."));
        return;
      }
      resolve(`data:${mimeType};base64,${base64}`);
    };
    reader.onerror = () => reject(new Error("Could not read this attachment."));
    reader.readAsDataURL(blob);
  });
}
