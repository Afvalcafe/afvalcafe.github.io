// Camera photo -> canvas. Lessons from find-my-fiets (CLAUDE.md, "photos on a phone"): a 12-50 MP camera file must
// never be decoded at full size on a phone (seconds, sometimes 13 s), so big files are decoded already shrunk.

const MAX = 2400; // longest side we keep; receipts are long and thin, and OCR wants the detail
const BIG = 1_200_000;

export async function readPhoto(file: File): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(
    file,
    file.size > BIG ? { imageOrientation: 'from-image', resizeWidth: MAX, resizeQuality: 'medium' } : { imageOrientation: 'from-image' },
  );
  const k = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c;
}

export function rotate90(src: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = src.height;
  c.height = src.width;
  const g = c.getContext('2d')!;
  g.translate(c.width, 0);
  g.rotate(Math.PI / 2);
  g.drawImage(src, 0, 0);
  return c;
}

export function cropCanvas(src: HTMLCanvasElement, x: number, y: number, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  c.getContext('2d')!.drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
  return c;
}

// The picture that is stored and shown to the people paying: modest size, JPEG.
export function toJpegDataUrl(src: HTMLCanvasElement, maxSide = 2000, quality = 0.72): string {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * k);
  c.height = Math.round(src.height * k);
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}
