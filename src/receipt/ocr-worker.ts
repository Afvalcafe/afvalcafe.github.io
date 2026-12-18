// Runs PaddleOCR (PP-OCRv6 tiny, through onnxruntime-web) in a Web Worker so a slow read never freezes the page.
// Models and WebAssembly files are our own (public/ocr-models/, public/ocr-runtime/), see vite.config.ts.

import * as ort from 'onnxruntime-web';
import { PaddleOcrService } from 'ppu-paddle-ocr/web';

export interface WorkerIn {
  base: string; // site root, e.g. https://afvalcafe.github.io/
  image: ImageBitmap;
}
export type WorkerOut =
  | { type: 'status'; text: string }
  | { type: 'result'; lines: { text: string; x: number; y: number; width: number; height: number; confidence: number }[][] }
  | { type: 'error'; message: string };

const send = (m: WorkerOut) => (self as unknown as Worker).postMessage(m);
let service: PaddleOcrService | undefined;

self.onmessage = async (e: MessageEvent<WorkerIn>) => {
  const { base, image } = e.data;
  try {
    if (!service) {
      send({ type: 'status', text: 'Model laden…' });
      ort.env.wasm.wasmPaths = `${base}ocr-runtime/`;
      const s = new PaddleOcrService({
        model: { detection: `${base}ocr-models/det.ort`, recognition: `${base}ocr-models/rec.ort`, charactersDictionary: `${base}ocr-models/dict.txt` },
      });
      await s.initialize();
      service = s;
    }
    send({ type: 'status', text: 'Tekst lezen…' });
    const canvas = new OffscreenCanvas(image.width, image.height);
    canvas.getContext('2d')!.drawImage(image, 0, 0);
    image.close();
    const res = await service.recognize(canvas);
    send({
      type: 'result',
      lines: res.lines.map((line) => line.map((w) => ({ text: w.text, x: w.box.x, y: w.box.y, width: w.box.width, height: w.box.height, confidence: w.confidence }))),
    });
  } catch (err) {
    send({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
