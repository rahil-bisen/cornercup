// Menu tiles show photos about 170px wide (so ~340px on sharp screens): an owner's 1 MB camera photo is shrunk in
// their browser before upload: shortest side 360px, WebP. Guests on slow data then fetch ~20-40 KB, not 1 MB.
// Anything that can't be shrunk (old browser, odd file) is uploaded as it was; the server still checks it.
export const PHOTO_EDGE = 360;

// The size to draw at: shortest side PHOTO_EDGE, never enlarged.
export function shrinkSize(width, height, edge = PHOTO_EDGE) {
  const scale = Math.min(1, edge / Math.min(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export async function shrinkPhoto(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = shrinkSize(bitmap.width, bitmap.height);
    if (width === bitmap.width && file.size < 150 * 1024) return file; // already small
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.82));
    // Safari before 14 returns PNG for webp requests; only use the result if it really is smaller.
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".webp", { type: blob.type });
  } catch {
    return file;
  }
}
