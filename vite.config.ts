import { cpSync, mkdirSync, readdirSync } from 'node:fs';
import { defineConfig } from 'vite';

// Alle .html-pagina's in de hoofdmap worden gebouwd, ook nieuwe.
const pages = readdirSync('.').filter((f) => f.endsWith('.html'));

// The receipt page's OCR (Tesseract) runs from our own files, not a CDN: worker, WebAssembly core and Dutch language
// data are copied from node_modules into public/ocr/ (git-ignored) whenever Vite starts.
mkdirSync('public/ocr', { recursive: true });
cpSync('node_modules/tesseract.js/dist/worker.min.js', 'public/ocr/worker.min.js');
for (const f of readdirSync('node_modules/tesseract.js-core').filter((f) => f.endsWith('-lstm.wasm.js'))) {
  cpSync(`node_modules/tesseract.js-core/${f}`, `public/ocr/core/${f}`);
}
cpSync('node_modules/@tesseract.js-data/nld/4.0.0_best_int/nld.traineddata.gz', 'public/ocr/lang/nld.traineddata.gz');

export default defineConfig({
  base: '/',
  build: {
    rollupOptions: { input: pages },
  },
});
