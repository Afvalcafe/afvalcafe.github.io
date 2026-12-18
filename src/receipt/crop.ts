// The photo of the receipt, with an optional crop rectangle (8 handles: corners and edges) and a rotate action, so a sideways
// photo can be straightened and the table around the receipt cut off before reading it. The rectangle is only there between
// start() and apply()/cancel(); applying replaces the photo by the cut-out. Coordinates are fractions of the photo.

import { cropCanvas, rotate90 } from './photo';

export interface CropEditor {
  setPhoto(canvas: HTMLCanvasElement): void;
  rotate(): void;
  start(): void; // show the crop rectangle
  apply(): void; // cut the photo down to the rectangle
  cancel(): void; // hide the rectangle, keep the photo as it was
  photo(): HTMLCanvasElement; // the photo as it is now (cropped and rotated so far)
}

const MIN = 0.08; // smallest crop side, as a fraction

export function cropEditor(host: HTMLElement): CropEditor {
  host.classList.add('crop');
  const view = document.createElement('div');
  view.className = 'crop-view';
  const shown = document.createElement('canvas');
  const box = document.createElement('div');
  box.className = 'crop-box';
  box.hidden = true;
  view.append(shown, box);
  host.append(view);

  let photo = document.createElement('canvas');
  let r = { x0: 0, y0: 0, x1: 1, y1: 1 };

  const handles: [string, number, number][] = [
    ['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0], ['e', 1, 0.5], ['se', 1, 1], ['s', 0.5, 1], ['sw', 0, 1], ['w', 0, 0.5],
  ];
  for (const [name] of handles) {
    const h = document.createElement('div');
    h.className = `crop-handle ${name}`;
    h.dataset.h = name;
    h.setAttribute('role', 'presentation');
    box.append(h);
  }

  function draw() {
    box.style.left = `${r.x0 * 100}%`;
    box.style.top = `${r.y0 * 100}%`;
    box.style.width = `${(r.x1 - r.x0) * 100}%`;
    box.style.height = `${(r.y1 - r.y0) * 100}%`;
  }

  function show(c: HTMLCanvasElement) {
    photo = c;
    // The canvas shown is a copy at screen size: cheap to paint, and the full-size photo stays untouched.
    const k = Math.min(1, 1400 / Math.max(c.width, c.height));
    shown.width = Math.round(c.width * k);
    shown.height = Math.round(c.height * k);
    shown.getContext('2d')!.drawImage(c, 0, 0, shown.width, shown.height);
    view.style.setProperty('--ar', String(c.width / c.height)); // the view is as wide as the photo can be shown at 70vh high, so the rectangle lines up
    r = { x0: 0, y0: 0, x1: 1, y1: 1 };
    box.hidden = true;
    draw();
  }

  let drag: { h: string; sx: number; sy: number; r0: typeof r } | null = null;
  box.addEventListener('pointerdown', (e) => {
    const h = (e.target as HTMLElement).dataset.h ?? 'move';
    drag = { h, sx: e.clientX, sy: e.clientY, r0: { ...r } };
    box.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const b = view.getBoundingClientRect();
    const dx = (e.clientX - drag.sx) / b.width;
    const dy = (e.clientY - drag.sy) / b.height;
    const n = { ...drag.r0 };
    const { h } = drag;
    if (h === 'move') {
      const w = n.x1 - n.x0;
      const hh = n.y1 - n.y0;
      n.x0 = Math.min(1 - w, Math.max(0, n.x0 + dx));
      n.y0 = Math.min(1 - hh, Math.max(0, n.y0 + dy));
      n.x1 = n.x0 + w;
      n.y1 = n.y0 + hh;
    } else {
      if (h.includes('w')) n.x0 = Math.min(n.x1 - MIN, Math.max(0, n.x0 + dx));
      if (h.includes('e')) n.x1 = Math.max(n.x0 + MIN, Math.min(1, n.x1 + dx));
      if (h.includes('n')) n.y0 = Math.min(n.y1 - MIN, Math.max(0, n.y0 + dy));
      if (h.includes('s')) n.y1 = Math.max(n.y0 + MIN, Math.min(1, n.y1 + dy));
    }
    r = n;
    draw();
  });
  const end = () => (drag = null);
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);

  return {
    setPhoto: show,
    rotate: () => show(rotate90(photo)),
    start() {
      r = { x0: 0.03, y0: 0.03, x1: 0.97, y1: 0.97 };
      box.hidden = false;
      draw();
    },
    apply() {
      show(cropCanvas(photo, r.x0 * photo.width, r.y0 * photo.height, (r.x1 - r.x0) * photo.width, (r.y1 - r.y0) * photo.height));
    },
    cancel() {
      box.hidden = true;
    },
    photo: () => photo,
  };
}
