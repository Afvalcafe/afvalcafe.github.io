// Bon delen (hidden page, not in the menu): photograph a receipt, read it on the phone, correct the rows, share a secret
// link. Whoever opens the link ticks their own rows and pays through the pasted payment request link.
// bon.html = make one; bon.html#<id> = pay one. Stored through src/storage.ts as receipts/<id>.json (+ .img).

import '@fontsource/press-start-2p';
import './bon.css';
import { storage } from './storage';
import { cropEditor } from './receipt/crop';
import { cropCanvas, readPhoto, toJpegDataUrl } from './receipt/photo';
import { prepare, readLines, stopOcr } from './receipt/ocr';
import { parseReceipt, type Box, type OcrLine, type Parsed } from './receipt/parse';
import { euro, parseCents, serviceOn } from './receipt/money';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const show = (ids: string[], only: string) => ids.forEach((id) => ($(id).hidden = id !== only));

interface Receipt {
  v: 1;
  title: string;
  createdAt: number;
  servicePct: number;
  paymentUrl: string;
  items: { id: string; text: string; cents: number }[];
  claims: Record<string, { by: string; at: number }>;
}

const ID = /^[A-Za-z0-9_-]{22}$/;
const jsonPath = (id: string) => `receipts/${id}.json`;
const imgPath = (id: string) => `receipts/${id}.img`;
const safeUrl = (u: string) => /^https?:\/\/\S+$/i.test(u.trim());

function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function parseReceiptJson(text: string | undefined): Receipt | null {
  if (!text) return null;
  try {
    const r = JSON.parse(text) as Receipt;
    return r && r.v === 1 && Array.isArray(r.items) ? { ...r, claims: r.claims ?? {} } : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Making a bon
// ---------------------------------------------------------------------------------------------------------------

function create() {
  $('create').hidden = false;
  const steps = ['step-photo', 'step-crop', 'step-read', 'step-boxes', 'step-review', 'step-done'];
  const crop = cropEditor($('crop-host'));
  let tapAt = 0;
  let timing = '';
  let cropped: HTMLCanvasElement | null = null;
  let prepared: HTMLCanvasElement | null = null;

  interface Row {
    text: string;
    price: string; // as typed
    strip?: string;
  }
  let rows: Row[] = [];

  // --- 1. photo ---
  // The camera app takes over the screen; the time from the tap to the photo is not our code, so it is measured from the tap.
  $('take').addEventListener('click', () => {
    tapAt = performance.now();
    $('cam').click();
  });
  $('pick').addEventListener('click', () => {
    tapAt = performance.now();
    $('gallery').click();
  });
  for (const input of [$<HTMLInputElement>('cam'), $<HTMLInputElement>('gallery')]) {
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      $('photo-error').textContent = '';
      try {
        const t0 = performance.now();
        crop.setPhoto(await readPhoto(file));
        setCropping(false);
        timing = `Camera ${((t0 - tapAt) / 1000).toFixed(1)} s · foto ${((performance.now() - t0) / 1000).toFixed(1)} s`;
        show(steps, 'step-crop');
      } catch {
        $('photo-error').textContent = 'Deze foto kon niet worden geopend. Probeer een andere.';
      }
    });
  }

  // --- 2. look at the photo: rotate, crop (with a clear "done" button), or read it as it is ---
  const setCropping = (on: boolean) => {
    $('photo-buttons').hidden = on;
    $('crop-buttons').hidden = !on;
    $('crop-help').textContent = on
      ? 'Sleep de gele hoeken en randen zodat alleen de bon overblijft. Druk daarna op "Klaar met uitsnijden".'
      : 'Staat de bon rechtop en vult hij het beeld? Dan kun je hem lezen. Anders draai je hem eerst of snij je hem uit.';
  };
  $('crop-start').addEventListener('click', () => {
    crop.start();
    setCropping(true);
  });
  $('crop-ok').addEventListener('click', () => {
    crop.apply();
    setCropping(false);
  });
  $('crop-cancel').addEventListener('click', () => {
    crop.cancel();
    setCropping(false);
  });
  $('rotate').addEventListener('click', () => crop.rotate());
  $('retake').addEventListener('click', () => show(steps, 'step-photo'));
  $('read').addEventListener('click', () => void readReceipt());

  // --- 3. read ---
  let lines: OcrLine[] = [];
  let parsed: Parsed = { rows: [] };

  async function readReceipt() {
    show(steps, 'step-read');
    $('read-status').textContent = 'Voorbereiden…';
    const t0 = performance.now();
    cropped = crop.photo();
    prepared = prepare(cropped);
    try {
      lines = await readLines(prepared, (text) => ($('read-status').textContent = text));
      console.debug('ocr lines', JSON.stringify(lines.map((l) => l.text)));
      parsed = parseReceipt(lines);
      timing += ` · lezen ${((performance.now() - t0) / 1000).toFixed(1)} s (${lines.length} regels)`;
    } catch (e) {
      console.error(e);
      lines = [];
      parsed = { rows: [] };
      timing += ' · lezen mislukt';
    }
    stopOcr();
    if (parsed.servicePct !== undefined) $<HTMLInputElement>('service').value = String(parsed.servicePct).replace('.', ',');
    $<HTMLInputElement>('bon-total').value = parsed.totalCents !== undefined ? (parsed.totalCents / 100).toFixed(2).replace('.', ',') : '';
    $('boxes-host').replaceChildren(drawBoxes(prepared, lines, parsed));
    plainUrl = boxesUrl = '';
    show(steps, 'step-boxes');
  }

  // The whole photo with a box around everything that was read: green = became a row, orange = the total, grey = rest.
  function drawBoxes(src: HTMLCanvasElement, all: OcrLine[], p: Parsed) {
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    const g = c.getContext('2d')!;
    g.drawImage(src, 0, 0);
    const rowLines = new Set(p.rows.map((r) => r.line));
    g.lineWidth = Math.max(2, src.width / 300);
    all.forEach((l, i) => {
      g.strokeStyle = i === p.totalLine ? '#f08c00' : rowLines.has(i) ? '#2f9e44' : 'rgba(110,110,110,0.7)';
      for (const part of l.parts ?? [{ box: l.box }]) g.strokeRect(part.box.x0, part.box.y0, part.box.x1 - part.box.x0, part.box.y1 - part.box.y0);
    });
    return c;
  }
  // The whole photo in a dialog while editing, to check that no line was missed (with or without the boxes).
  let plainUrl = '';
  let boxesUrl = '';
  const dialog = $<HTMLDialogElement>('photo-dialog');
  const dialogImg = $<HTMLImageElement>('dialog-img');
  const showDialogImg = () => (dialogImg.src = $<HTMLInputElement>('dialog-boxes').checked ? boxesUrl : plainUrl);
  document.querySelectorAll('.view-photo').forEach((b) =>
    b.addEventListener('click', () => {
      plainUrl ||= toJpegDataUrl(prepared!, 2400, 0.8);
      boxesUrl ||= toJpegDataUrl($('boxes-host').querySelector('canvas')!, 2400, 0.8);
      showDialogImg();
      dialogImg.classList.remove('zoomed');
      dialog.showModal();
    }),
  );
  $('dialog-boxes').addEventListener('change', showDialogImg);
  dialogImg.addEventListener('click', () => dialogImg.classList.toggle('zoomed'));
  $('dialog-close').addEventListener('click', () => dialog.close());
  $('boxes-back').addEventListener('click', () => show(steps, 'step-crop'));
  $('boxes-ok').addEventListener('click', () => {
    rows = parsed.rows.map((r) => ({ text: r.text, price: (r.cents / 100).toFixed(2).replace('.', ','), strip: r.box ? strip(prepared!, r.box) : undefined }));
    if (rows.length === 0) rows = [{ text: '', price: '' }];
    $('timing').textContent = timing;
    renderRows();
    show(steps, 'step-review');
  });

  // A slice of the photo around one text line (cut to the line's own width, so the text is as big as it can be), shown above
  // its row so you can compare by eye.
  function strip(src: HTMLCanvasElement, b: Box) {
    const h = b.y1 - b.y0;
    const padY = Math.round(h * 0.45) + 2;
    const padX = Math.round(h * 0.6);
    const x0 = Math.max(0, b.x0 - padX);
    const x1 = Math.min(src.width, b.x1 + padX);
    const y0 = Math.max(0, b.y0 - padY);
    const y1 = Math.min(src.height, b.y1 + padY);
    const k = Math.min(1, 900 / (x1 - x0));
    const out = document.createElement('canvas');
    out.width = Math.round((x1 - x0) * k);
    out.height = Math.round((y1 - y0) * k);
    out.getContext('2d')!.drawImage(src, x0, y0, x1 - x0, y1 - y0, 0, 0, out.width, out.height);
    return out.toDataURL('image/jpeg', 0.75);
  }

  // --- 4. review ---
  const list = $('rows');
  function renderRows() {
    list.replaceChildren(
      ...rows.map((row, i) => {
        const li = document.createElement('li');
        li.className = 'row';
        if (row.strip) {
          const img = document.createElement('img');
          img.className = 'strip';
          img.src = row.strip;
          img.alt = `Uitsnede van regel ${i + 1} op de bon`;
          li.append(img);
        }
        const fields = document.createElement('div');
        fields.className = 'row-fields';
        const text = document.createElement('input');
        text.value = row.text;
        text.placeholder = 'Wat';
        text.setAttribute('aria-label', `Omschrijving regel ${i + 1}`);
        text.addEventListener('input', () => (row.text = text.value));
        const price = document.createElement('input');
        price.className = 'price';
        price.value = row.price;
        price.placeholder = '0,00';
        price.inputMode = 'decimal';
        price.setAttribute('aria-label', `Prijs regel ${i + 1}`);
        price.addEventListener('input', () => {
          row.price = price.value;
          price.classList.toggle('bad', price.value.trim() !== '' && parseCents(price.value) === null);
          updateSum();
        });
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'del';
        del.textContent = '×';
        del.setAttribute('aria-label', `Verwijder regel ${i + 1}`);
        del.addEventListener('click', () => {
          rows.splice(i, 1);
          renderRows();
        });
        fields.append(text, price, del);
        li.append(fields);
        return li;
      }),
    );
    updateSum();
  }
  $('add-row').addEventListener('click', () => {
    rows.push({ text: '', price: '' });
    renderRows();
    (list.lastElementChild?.querySelector('input') as HTMLInputElement | null)?.focus();
  });

  const sumOf = () => rows.reduce((s, r) => s + (parseCents(r.price) ?? 0), 0);
  function updateSum() {
    const sum = sumOf();
    const typed = $<HTMLInputElement>('bon-total').value.trim();
    const total = typed ? parseCents(typed) : null;
    let text = `De regels samen: ${euro(sum)}`;
    if (total !== null) text += sum === total ? ' ✓ klopt met het totaal op de bon' : ` – het totaal op de bon is ${euro(total)}, verschil ${euro(total - sum)}`;
    $('sum').textContent = text;
    $('sum').classList.toggle('bad', total !== null && sum !== total);
  }
  $('bon-total').addEventListener('input', updateSum);

  // --- 5. share ---
  $('share').addEventListener('click', async () => {
    const err = $('share-error');
    err.textContent = '';
    const items = rows
      .filter((r) => r.text.trim() || r.price.trim())
      .map((r, i) => ({ id: String(i + 1), text: r.text.trim() || '(zonder naam)', cents: parseCents(r.price) }));
    if (items.length === 0) return void (err.textContent = 'Er staan geen regels op de bon.');
    if (items.some((it) => it.cents === null)) return void (err.textContent = 'Bij een regel staat een prijs die ik niet snap. Die is rood.');
    const payUrl = $<HTMLInputElement>('payurl').value.trim();
    if (payUrl && !safeUrl(payUrl)) return void (err.textContent = 'Het betaalverzoek moet een link zijn die met https:// begint.');
    const pct = parseCents($<HTMLInputElement>('service').value || '0');
    if (pct === null || pct < 0 || pct > 10000) return void (err.textContent = 'Zet bij service een percentage, zoals 10 of 12,5.');

    const receipt: Receipt = {
      v: 1,
      title: $<HTMLInputElement>('title').value.trim() || 'Bon',
      createdAt: Date.now(),
      servicePct: pct / 100,
      paymentUrl: payUrl,
      items: items.map((it) => ({ id: it.id, text: it.text, cents: it.cents! })),
      claims: {},
    };
    const id = randomId();
    const image = toJpegDataUrl(cropped!);
    const button = $<HTMLButtonElement>('share');
    button.disabled = true;
    try {
      await storage.modify(
        [jsonPath(id)],
        () => ({ changes: { [jsonPath(id)]: JSON.stringify(receipt) + '\n', [imgPath(id)]: image }, result: null }),
        `bon: ${id.slice(0, 6)}`,
      );
    } catch (e) {
      console.error(e);
      err.textContent = 'Opslaan lukt nu niet. Probeer het zo nog eens; je regels blijven staan.';
      button.disabled = false;
      return;
    }
    button.disabled = false;
    const url = new URL(location.href);
    url.search = '';
    url.hash = id;
    $<HTMLInputElement>('link').value = url.href;
    $<HTMLAnchorElement>('open').href = url.href;
    $('send').hidden = !('share' in navigator);
    show(steps, 'step-done');
  });
  $('copy').addEventListener('click', async () => {
    const input = $<HTMLInputElement>('link');
    try {
      await navigator.clipboard.writeText(input.value);
    } catch {
      input.select();
      document.execCommand('copy');
    }
    $('copied').textContent = 'Gekopieerd.';
  });
  $('send').addEventListener('click', () => {
    void navigator.share({ title: 'Bon', text: 'Vink aan wat jij hebt gehad:', url: $<HTMLInputElement>('link').value }).catch(() => {});
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Paying a bon
// ---------------------------------------------------------------------------------------------------------------

function pay(id: string) {
  $('pay').hidden = false;
  const NAME_KEY = 'afvalcafe-bon-name';
  const nameInput = $<HTMLInputElement>('name');
  nameInput.value = localStorage.getItem(NAME_KEY) ?? '';
  let receipt: Receipt | null = null;
  const sel = new Set<string>();

  const who = () => nameInput.value.trim();
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  // Claimed by somebody else = locked for me.
  const takenByOther = (itemId: string) => {
    const c = receipt?.claims[itemId];
    return c && !same(c.by, who()) ? c.by : undefined;
  };

  async function load(first: boolean) {
    const text = (await storage.read([jsonPath(id)]))[jsonPath(id)];
    const r = parseReceiptJson(text);
    if (!r) throw new Error('missing');
    receipt = r;
    if (first) for (const it of r.items) if (r.claims[it.id] && same(r.claims[it.id].by, who())) sel.add(it.id);
  }

  function render() {
    const r = receipt!;
    $('pay-title').textContent = r.title;
    for (const it of r.items) if (takenByOther(it.id)) sel.delete(it.id);
    $('items').replaceChildren(
      ...r.items.map((it) => {
        const li = document.createElement('li');
        const label = document.createElement('label');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = sel.has(it.id);
        const other = takenByOther(it.id);
        box.disabled = !!other;
        box.addEventListener('change', () => {
          if (box.checked) sel.add(it.id);
          else sel.delete(it.id);
          totals();
        });
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = it.text;
        const price = document.createElement('span');
        price.className = 'amount';
        price.textContent = euro(it.cents);
        label.append(box, name, price);
        li.append(label);
        if (other) {
          li.classList.add('taken');
          const by = document.createElement('small');
          by.textContent = `van ${other}`;
          label.append(by);
        }
        return li;
      }),
    );
    totals();
  }

  function totals() {
    const r = receipt!;
    const mine = r.items.filter((it) => sel.has(it.id)).reduce((s, it) => s + it.cents, 0);
    const service = serviceOn(mine, r.servicePct);
    const open = r.items.filter((it) => !r.claims[it.id] && !sel.has(it.id));
    $('left').textContent = open.length ? `Nog van niemand: ${open.length} ${open.length === 1 ? 'regel' : 'regels'} (${euro(open.reduce((s, it) => s + it.cents, 0))}).` : 'Alles is van iemand.';
    $('total').textContent =
      sel.size === 0
        ? 'Je hebt nog niets aangevinkt.'
        : r.servicePct > 0
          ? `Jouw deel: ${euro(mine)} + ${r.servicePct}% service ${euro(service)} = ${euro(mine + service)}`
          : `Jouw deel: ${euro(mine)}`;
    $('save').textContent = r.paymentUrl && sel.size > 0 ? `Opslaan en betalen (${euro(mine + service)})` : 'Opslaan';
  }

  $('save').addEventListener('click', async () => {
    const note = $('pay-note');
    note.textContent = '';
    if (!who()) {
      note.textContent = 'Vul eerst je naam in.';
      nameInput.focus();
      return;
    }
    localStorage.setItem(NAME_KEY, who());
    const me = who();
    const wanted = new Set(sel);
    const button = $<HTMLButtonElement>('save');
    button.disabled = true;
    try {
      const out = await storage.modify(
        [jsonPath(id)],
        (cur) => {
          const r = parseReceiptJson(cur[jsonPath(id)]);
          if (!r) throw new Error('missing');
          const claims = { ...r.claims };
          const lost: string[] = [];
          for (const it of r.items) {
            const c = claims[it.id];
            if (c && !same(c.by, me)) {
              if (wanted.has(it.id)) lost.push(it.id);
            } else if (wanted.has(it.id)) {
              claims[it.id] = c ?? { by: me, at: Date.now() };
            } else if (c) {
              delete claims[it.id];
            }
          }
          const next = { ...r, claims };
          const changed = JSON.stringify(claims) !== JSON.stringify(r.claims);
          return { changes: changed ? { [jsonPath(id)]: JSON.stringify(next) + '\n' } : {}, result: { next, lost } };
        },
        `bon ${id.slice(0, 6)}: ${me}`,
      );
      receipt = out.next;
      out.lost.forEach((l) => sel.delete(l));
      render();
      if (out.lost.length) {
        const names = out.lost.map((l) => receipt!.items.find((it) => it.id === l)!.text).join(', ');
        note.textContent = `Net voor je was al genomen door een ander: ${names}. Die heb ik van je lijst gehaald. Controleer je deel en druk nog eens.`;
      } else if (receipt.paymentUrl && sel.size > 0) {
        const a = $<HTMLAnchorElement>('pay-link');
        a.href = receipt.paymentUrl;
        $('pay-fallback').hidden = false;
        location.assign(receipt.paymentUrl);
      } else {
        note.textContent = 'Opgeslagen.';
      }
    } catch (e) {
      console.error(e);
      note.textContent = 'Opslaan lukt nu niet. Probeer het zo nog eens.';
    } finally {
      button.disabled = false;
    }
  });

  nameInput.addEventListener('input', () => receipt && render());

  async function showPhoto() {
    const data = (await storage.read([imgPath(id)]))[imgPath(id)]?.trim();
    if (!data || !data.startsWith('data:image/jpeg;base64,')) return;
    const img = $<HTMLImageElement>('photo');
    img.src = data;
    img.hidden = false;
    img.addEventListener('click', () => $('photo-wrap').classList.toggle('zoomed'));
  }

  const refresh = async () => {
    if (document.visibilityState !== 'visible' || !receipt) return;
    try {
      await load(false);
      render();
    } catch {
      // keep what is on screen
    }
  };

  (async () => {
    try {
      await load(true);
    } catch {
      $('pay-error').textContent = 'Deze bon bestaat niet (meer) of de link klopt niet.';
      return;
    }
    $('pay-main').hidden = false;
    render();
    void showPhoto();
    document.addEventListener('visibilitychange', () => void refresh());
    setInterval(() => void refresh(), 20_000);
  })();
}

const id = location.hash.slice(1);
if (id) {
  if (ID.test(id)) pay(id);
  else {
    $('pay').hidden = false;
    $('pay-error').textContent = 'Deze link klopt niet.';
  }
} else {
  create();
}
window.addEventListener('hashchange', () => location.reload());
