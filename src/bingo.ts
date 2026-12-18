// Afvalpaspoort: 5x5 bingo card. Tap a cell to cross it off; a full row, column or diagonal gives confetti.
// The state is kept in this browser's localStorage. With a username it is also stored on the server (src/storage.ts),
// so the same card shows up on every device that enters that name. No password: anyone can type a name (accepted).

import '@fontsource/press-start-2p';
import './bingo.css';
import { confetti } from './confetti';
import { storage } from './storage';

const SIZE = 5;
const STORAGE_KEY = 'afvalcafe-bingo';
// Order of the card, row by row. The photos live in public/bingo/ (tools/maak_bingo_afbeeldingen.py).
const CELLS = [
  'LACHGAS-TANK', 'KLEDINGSTUK', 'ZAKJE (HONDEN)POEP', 'PLASTIC ZAKJE', 'FRUIT',
  'IETS MET STATIEGELD', 'PIEPSCHUIM', 'CONDOOM', 'SCHROEF', 'KNUFFELTJE',
  'ELEKTRONISCH APPARAAT', 'CHIPSZAK', 'FEESTSPULLEN', 'WIETZAKJE', 'GLAZEN FLES',
  'WINTERKLEDING', 'PASJE/KAART', 'IETS MET HANDSCHRIFT', 'BATTERIJ', 'PEUK',
  'BAL', 'GEBRUIKTE ZAKDOEK/WC-PAPIER :(', 'TOUW', 'BESTEK/SERVIES', 'MAKE-UP',
];

// All lines as lists of cell indices: rows, columns and the two diagonals.
const LINES: number[][] = [];
for (let i = 0; i < SIZE; i++) {
  LINES.push(Array.from({ length: SIZE }, (_, j) => i * SIZE + j));
  LINES.push(Array.from({ length: SIZE }, (_, j) => j * SIZE + i));
}
LINES.push(Array.from({ length: SIZE }, (_, i) => i * (SIZE + 1)));
LINES.push(Array.from({ length: SIZE }, (_, i) => (i + 1) * (SIZE - 1)));

const card = document.getElementById('card')!;
const message = document.getElementById('message')!;
const crossedOut = new Set<number>();

function load() {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (Array.isArray(list)) for (const n of list) if (Number.isInteger(n) && n >= 0 && n < CELLS.length) crossedOut.add(n);
  } catch {
    // no localStorage (e.g. private browsing): the card then only works until the page is closed
  }
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...crossedOut]));
  } catch {
    // see load()
  }
  push();
}

// --- Server copy, per username ---
const USER_KEY = 'afvalcafe-bingo-user';
const form = document.getElementById('who') as HTMLFormElement;
const nameInput = document.getElementById('username') as HTMLInputElement;
const syncStatus = document.getElementById('sync')!;
let user = '';
let pushTimer: number | undefined;

// "Éva Jansen" and "eva-jansen" are the same card.
const normalizeName = (raw: string) =>
  raw.trim().toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
const pathOf = (name: string) => `bingo/${name}.json`;

function parseCells(text: string | undefined): number[] | null {
  if (!text) return null;
  try {
    const cells = (JSON.parse(text) as { cells?: unknown }).cells;
    if (!Array.isArray(cells)) return null;
    return cells.filter((n): n is number => Number.isInteger(n) && n >= 0 && n < CELLS.length);
  } catch {
    return null;
  }
}

function push() {
  if (!user) return;
  clearTimeout(pushTimer);
  pushTimer = window.setTimeout(async () => {
    const name = user;
    const text = JSON.stringify({ v: 1, cells: [...crossedOut].sort((a, b) => a - b), updatedAt: Date.now() }) + '\n';
    syncStatus.textContent = 'Opslaan…';
    pushTimer = undefined;
    try {
      await storage.modify([], () => ({ changes: { [pathOf(name)]: text }, result: null }), `bingo: ${name}`);
      syncStatus.textContent = `Opgeslagen voor ${name}.`;
    } catch {
      syncStatus.textContent = 'Opslaan lukt nu niet. Je kaart blijft op dit apparaat staan.';
    }
  }, 600);
}

// Replace the card with the server's copy. A name without a server copy yet adopts this device's ticks.
async function pull(announce: boolean) {
  const name = user;
  if (!name || pushTimer !== undefined) return;
  try {
    const remote = parseCells((await storage.read([pathOf(name)]))[pathOf(name)]);
    if (name !== user || pushTimer !== undefined) return;
    if (remote) {
      crossedOut.clear();
      remote.forEach((n) => crossedOut.add(n));
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify([...crossedOut]));
      } catch {
        // see load()
      }
      updateCelebrated();
      render();
      syncStatus.textContent = announce ? `Kaart van ${name} geladen.` : syncStatus.textContent;
    } else {
      syncStatus.textContent = `Nieuw: je vakjes staan nu onder ${name}.`;
      push();
    }
  } catch {
    syncStatus.textContent = 'Laden lukt nu niet. Je kaart blijft op dit apparaat staan.';
  }
}

function startForm() {
  // Without a server (local fallback, e.g. tests and dev) the card stays as it always was, unless ?opslag is in the URL.
  if (storage.kind === 'local' && !new URLSearchParams(location.search).has('opslag')) return;
  form.hidden = false;
  user = localStorage.getItem(USER_KEY) ?? '';
  nameInput.value = user;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = normalizeName(nameInput.value);
    if (!name) return;
    user = name;
    nameInput.value = name;
    localStorage.setItem(USER_KEY, name);
    void pull(true);
  });
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void pull(false));
  void pull(true);
}

const isComplete = (line: number[]) => line.every((n) => crossedOut.has(n));

// Lines that are already complete, so they don't trigger confetti again. Filled with the saved state on load.
const celebrated = new Set<number>();
const updateCelebrated = () => LINES.forEach((line, i) => (isComplete(line) ? celebrated.add(i) : celebrated.delete(i)));

const buttons = CELLS.map((label, n) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'cell';
  const img = document.createElement('img');
  img.src = `${import.meta.env.BASE_URL}bingo/${String(n + 1).padStart(2, '0')}.webp`;
  img.alt = '';
  const text = document.createElement('span');
  text.textContent = label;
  button.append(img, text);
  button.addEventListener('click', () => toggle(n));
  card.appendChild(button);
  return button;
});

function render() {
  buttons.forEach((button, n) => button.setAttribute('aria-pressed', String(crossedOut.has(n))));
}

function toggle(n: number) {
  if (!crossedOut.delete(n)) crossedOut.add(n);
  render();
  save();

  const newlyCompleted = LINES.filter((line, i) => isComplete(line) && !celebrated.has(i)).length;
  updateCelebrated();
  if (crossedOut.size === CELLS.length) {
    message.textContent = 'Volle kaart! Wat een afvalkampioen!';
    confetti(160);
  } else if (newlyCompleted > 0) {
    message.textContent = 'Bingo!';
    confetti(60 + 30 * newlyCompleted);
  } else {
    message.textContent = '';
  }
}

document.getElementById('reset')!.addEventListener('click', () => {
  if (crossedOut.size > 0 && !confirm('Alle vakjes weer leegmaken?')) return;
  crossedOut.clear();
  celebrated.clear();
  message.textContent = '';
  render();
  save();
});

load();
updateCelebrated();
render();
startForm();
