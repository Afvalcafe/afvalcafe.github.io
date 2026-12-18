import { cpSync, mkdirSync, readdirSync } from 'node:fs';
import { defineConfig } from 'vite';

// Alle .html-pagina's in de hoofdmap worden gebouwd, ook nieuwe.
const pages = readdirSync('.').filter((f) => f.endsWith('.html'));

// The receipt page's OCR (PaddleOCR through onnxruntime-web) runs from our own files, not a CDN. The models are in
// public/ocr-models/ (PP-OCRv6 tiny, ~6 MB, from huggingface.co/snowfluke/ppu-paddle-ocr-models); the onnxruntime
// WebAssembly files are copied from node_modules into public/ocr-runtime/ (git-ignored) whenever Vite starts.
mkdirSync('public/ocr-runtime', { recursive: true });
for (const f of readdirSync('node_modules/onnxruntime-web/dist').filter((f) => /^ort-wasm-simd-threaded(\.jsep)?\.(mjs|wasm)$/.test(f))) {
  cpSync(`node_modules/onnxruntime-web/dist/${f}`, `public/ocr-runtime/${f}`);
}

export default defineConfig({
  base: '/',
  build: {
    rollupOptions: { input: pages },
  },
});
