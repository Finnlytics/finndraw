/**
 * Reading a picture to trace over. Everything happens in the browser: the file is decoded, scaled
 * down if it's very large and turned into a data: URL kept in the layout. Nothing is uploaded.
 */

/** Longest side kept, in pixels. A screenshot of a site at this size is plenty to trace. */
export const MAX_SIDE_PX = 4096;
/** The most a picture adds to a layout file, in characters of base64 (about 1.1 MB of picture). */
export const MAX_DATA_CHARS = 1_500_000;

export interface Picture {
  dataUrl: string;
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
  widthPx: number;
  heightPx: number;
  fileName: string;
  /** The size of the file as picked, and whether it was scaled down to fit. */
  originalBytes: number;
  reduced: boolean;
}

const typeOf = (url: string): Picture['mediaType'] => {
  const m = url.match(/^data:(image\/(?:png|jpeg|webp))/);
  return (m?.[1] as Picture['mediaType']) ?? 'image/png';
};

/**
 * Decode a picture file and encode it small enough to keep in the layout: WebP (or JPEG where the
 * browser can't write WebP), or PNG when that's smaller, as it often is for line drawings.
 */
export async function readPicture(file: File): Promise<Picture> {
  if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) {
    throw new Error(`${file.name} isn't a picture FinnDraw can read. Use a PNG, JPEG or WebP; save a PDF plan as an image first.`);
  }
  const bitmap = await createImageBitmap(file);
  let k = Math.min(1, MAX_SIDE_PX / Math.max(bitmap.width, bitmap.height));
  try {
    for (let attempt = 0; attempt < 8; attempt++) {
      const w = Math.max(1, Math.round(bitmap.width * k)), h = Math.max(1, Math.round(bitmap.height * k));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h);
      const lossy = canvas.toDataURL('image/webp', 0.82);
      const candidates = [lossy.startsWith('data:image/webp') ? lossy : canvas.toDataURL('image/jpeg', 0.82)];
      if (file.type === 'image/png' || file.type === 'image/gif') candidates.push(canvas.toDataURL('image/png'));
      const best = candidates.sort((a, b) => a.length - b.length)[0];
      if (best.length <= MAX_DATA_CHARS) {
        return { dataUrl: best, mediaType: typeOf(best), widthPx: w, heightPx: h, fileName: file.name, originalBytes: file.size, reduced: k < 1 };
      }
      k *= 0.75;
    }
    throw new Error(`${file.name} is too big to keep in the layout, even scaled down`);
  } finally {
    bitmap.close();
  }
}

/** Ask for a picture file. Resolves null if the person cancels. */
export function pickPictureFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/gif,.dxf';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}
