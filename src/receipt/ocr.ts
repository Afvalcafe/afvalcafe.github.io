// Text recognition on the phone, no server: PaddleOCR (PP-OCRv6 tiny, ~6 MB) through onnxruntime-web, in a Web Worker
// (src/receipt/ocr-worker.ts). Tesseract was tried first and was not good enough on real receipts.

import type { Box, OcrLine } from './parse';
import type { WorkerIn, WorkerOut } from './ocr-worker';

let worker: Worker | undefined;

// The photo as it goes to the reader. Grayscale and contrast stretching were tried and made the hard (crumpled, dim) receipt
// worse, since PaddleOCR copes with the light by itself; only a very small crop is enlarged.
export function prepare(src: HTMLCanvasElement): HTMLCanvasElement {
  if (src.width >= 700) return src;
  const c = document.createElement('canvas');
  c.width = src.width * 2;
  c.height = src.height * 2;
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

// Paddle returns text pieces grouped per row; join each row left to right, with spaces roughly as wide as the gap
// (the parser treats a wide gap in front of a word as noise, and a price column as separate from the name).
function toLines(rows: Extract<WorkerOut, { type: 'result' }>['lines']): OcrLine[] {
  return rows
    .filter((row) => row.length > 0)
    .map((row) => {
      const parts = [...row].sort((a, b) => a.x - b.x);
      const chars = parts.reduce((n, p) => n + p.text.length, 0) || 1;
      const charW = parts.reduce((w, p) => w + p.width, 0) / chars;
      let text = '';
      parts.forEach((p, i) => {
        if (i > 0) {
          const gap = p.x - (parts[i - 1].x + parts[i - 1].width);
          text += ' '.repeat(Math.max(1, Math.min(12, Math.round(gap / charW))));
        }
        text += p.text;
      });
      const box: Box = {
        x0: Math.min(...parts.map((p) => p.x)),
        y0: Math.min(...parts.map((p) => p.y)),
        x1: Math.max(...parts.map((p) => p.x + p.width)),
        y1: Math.max(...parts.map((p) => p.y + p.height)),
      };
      return { text: text.trim(), box, parts: parts.map((p) => ({ text: p.text, box: { x0: p.x, y0: p.y, x1: p.x + p.width, y1: p.y + p.height } })) };
    })
    .sort((a, b) => a.box.y0 - b.box.y0);
}

export async function readLines(canvas: HTMLCanvasElement, onStatus: (text: string) => void): Promise<OcrLine[]> {
  const w = (worker ??= new Worker(new URL('./ocr-worker.ts', import.meta.url), { type: 'module' }));
  const image = await createImageBitmap(canvas);
  return new Promise((resolve, reject) => {
    w.onmessage = (e: MessageEvent<WorkerOut>) => {
      if (e.data.type === 'status') onStatus(e.data.text);
      else if (e.data.type === 'result') resolve(toLines(e.data.lines));
      else reject(new Error(e.data.message));
    };
    w.onerror = (e) => reject(new Error(e.message));
    const base = new URL(import.meta.env.BASE_URL, location.href).href;
    w.postMessage({ base, image } satisfies WorkerIn, [image]);
  });
}

// Free the memory (models and the WebAssembly heap are tens of MB) once the receipt is read.
export function stopOcr() {
  worker?.terminate();
  worker = undefined;
}
