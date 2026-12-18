// Text recognition on the phone, no server: Tesseract (WebAssembly) in a Web Worker, run from our own files in
// public/ocr/ (copied from node_modules by vite.config.ts). Dutch language data only; ~3 MB, loaded on first use.

import { createWorker, PSM, type Worker } from 'tesseract.js';
import type { Box, OcrLine } from './parse';

let worker: Promise<Worker> | undefined;

function getWorker(onProgress: (pct: number, status: string) => void) {
  const base = new URL(`${import.meta.env.BASE_URL}ocr/`, location.href).href;
  worker ??= createWorker('nld', 1, {
    workerPath: `${base}worker.min.js`,
    corePath: `${base}core`,
    langPath: `${base}lang`,
    logger: (m: { status: string; progress: number }) => progressHandler(Math.round(m.progress * 100), m.status),
  }).then(async (w) => {
    // One block of text: with automatic layout Tesseract splits the price column from the item names.
    await w.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: '1' });
    return w;
  });
  progressHandler = onProgress;
  return worker;
}
let progressHandler: (pct: number, status: string) => void = () => {};

// Grayscale and stretch the contrast so faded thermal paper reads better, and enlarge small crops.
export function prepare(src: HTMLCanvasElement): HTMLCanvasElement {
  const k = src.width < 1400 ? Math.min(2.5, 1800 / src.width) : 1;
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * k);
  c.height = Math.round(src.height * k);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  const img = g.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const y = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    d[i] = d[i + 1] = d[i + 2] = y;
    hist[y]++;
  }
  // Black point at the 1st percentile, white point at the 70th: paper is the bulk of a receipt photo.
  const pixels = d.length / 4;
  const at = (frac: number) => {
    let sum = 0;
    for (let v = 0; v < 256; v++) if ((sum += hist[v]) >= pixels * frac) return v;
    return 255;
  };
  const lo = at(0.01);
  const hi = Math.max(lo + 40, at(0.7));
  for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = Math.max(0, Math.min(255, ((d[i] - lo) * 255) / (hi - lo)));
  g.putImageData(img, 0, 0);
  return c;
}

interface RawLine {
  text: string;
  bbox: Box;
}
interface RawBlocks {
  blocks?: { paragraphs: { lines: RawLine[] }[] }[] | null;
}

export async function readLines(canvas: HTMLCanvasElement, onProgress: (pct: number, status: string) => void): Promise<OcrLine[]> {
  const w = await getWorker(onProgress);
  const { data } = await w.recognize(canvas, {}, { blocks: true });
  const lines = ((data as unknown as RawBlocks).blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
  return lines.map((l) => ({ text: l.text.trim(), box: { x0: l.bbox.x0, y0: l.bbox.y0, x1: l.bbox.x1, y1: l.bbox.y1 } })).sort((a, b) => a.box.y0 - b.box.y0);
}

// Free the memory (the language model is tens of MB in RAM) once the receipt is read.
export async function stopOcr() {
  const w = worker;
  worker = undefined;
  if (w) await (await w).terminate();
}
