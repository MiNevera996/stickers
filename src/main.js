import { removeBackground } from '@imgly/background-removal';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

// ---------- Ajustes ----------
const SIZE = 512;                 // WhatsApp: exactamente 512x512
const MAX_BYTES = 100 * 1000;     // WhatsApp: estático ≤ 100 KB (dejamos margen)
const MAX_INPUT = 1600;           // reducimos fotos grandes antes del recorte (velocidad/memoria)
const QUALITIES = [0.92, 0.85, 0.78, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1];

// Modelo y runtime van dentro de la app (www/bg) → funciona sin internet
const BG_CONFIG = {
  publicPath: new URL('bg/', location.href).href,
  model: 'isnet_quint8',
  output: { format: 'image/png' },
};

// ---------- DOM ----------
const $ = id => document.getElementById(id);
const els = {
  file: $('file'), preview: $('preview'), empty: $('empty'), busy: $('busy'), busyText: $('busyText'),
  controls: $('controls'), useCut: $('useCut'), border: $('border'), borderW: $('borderW'),
  text: $('text'), textPos: $('textPos'), textSize: $('textSize'),
  info: $('info'), save: $('save'), error: $('error'),
};
const ctx = els.preview.getContext('2d');

const state = { original: null, cut: null, lastBlob: null, encodeTimer: 0 };

// ---------- Utilidades ----------
function showBusy(text) { els.busyText.textContent = text; els.busy.hidden = false; }
function hideBusy() { els.busy.hidden = true; }
function showError(msg) { els.error.textContent = msg; els.error.hidden = !msg; }

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// Carga la foto respetando la orientación EXIF y la reduce si es enorme
async function loadImage(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_INPUT / Math.max(bmp.width, bmp.height));
  const c = makeCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c;
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((res, rej) =>
    canvas.toBlob(b => (b ? res(b) : rej(new Error('No se pudo codificar'))), type, quality));
}

// Caja mínima con píxeles visibles (para quitar el aire transparente del recorte)
function opaqueBounds(canvas) {
  const { width: w, height: h } = canvas;
  const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 16) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null; // todo transparente
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// ---------- Recorte con IA ----------
async function cutout(srcCanvas) {
  const input = await canvasToBlob(srcCanvas, 'image/png');
  const blob = await removeBackground(input, {
    ...BG_CONFIG,
    progress: (key, cur, total) => {
      if (key.startsWith('fetch:') && total) showBusy(`Cargando modelo… ${Math.round((cur / total) * 100)}%`);
      else if (key.startsWith('compute:')) showBusy('Recortando…');
    },
  });
  const bmp = await createImageBitmap(blob);
  const c = makeCanvas(bmp.width, bmp.height);
  c.getContext('2d').drawImage(bmp, 0, 0);
  bmp.close?.();
  return c;
}

// ---------- Composición del sticker ----------
function render() {
  const src = els.useCut.checked && state.cut ? state.cut : state.original;
  if (!src) return;

  const text = els.text.value.trim();
  const textSize = +els.textSize.value;
  const bw = els.border.checked ? +els.borderW.value : 0;
  const margin = bw + 6;
  const band = text ? Math.round(textSize * 1.15) : 0;

  // 1) Sujeto recortado y escalado al hueco disponible
  const box = opaqueBounds(src) ?? { x: 0, y: 0, w: src.width, h: src.height };
  const availW = SIZE - 2 * margin;
  const availH = SIZE - 2 * margin - band;
  const s = Math.min(availW / box.w, availH / box.h);
  const dw = box.w * s, dh = box.h * s;
  const dx = (SIZE - dw) / 2;
  const top = text && els.textPos.value === 'top' ? margin + band : margin;
  const dy = top + (availH - dh) / 2;

  const subject = makeCanvas(SIZE, SIZE);
  const sctx = subject.getContext('2d', { willReadFrequently: true });
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(src, box.x, box.y, box.w, box.h, dx, dy, dw, dh);

  ctx.clearRect(0, 0, SIZE, SIZE);

  // 2) Borde: silueta blanca "engordada" dibujándola desplazada en círculo
  if (bw > 0) {
    // Silueta con alfa "duro" (umbral) para que el borde salga limpio y no difuminado
    const sil = makeCanvas(SIZE, SIZE);
    const silCtx = sil.getContext('2d');
    const img = sctx.getImageData(0, 0, SIZE, SIZE);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const on = d[i + 3] > 100;
      d[i] = d[i + 1] = d[i + 2] = 255;
      d[i + 3] = on ? 255 : 0;
    }
    silCtx.putImageData(img, 0, 0);
    const steps = 32;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      ctx.drawImage(sil, Math.cos(a) * bw, Math.sin(a) * bw);
    }
  }

  // 3) Sujeto encima
  ctx.drawImage(subject, 0, 0);

  // 4) Texto estilo meme
  if (text) {
    let size = textSize;
    const font = sz => `900 ${sz}px "Arial Black", Impact, Roboto, system-ui, sans-serif`;
    ctx.font = font(size);
    while (ctx.measureText(text).width > SIZE - 24 && size > 18) ctx.font = font(--size);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(4, size * 0.18);
    ctx.strokeStyle = '#000';
    ctx.fillStyle = '#fff';
    const y = els.textPos.value === 'top' ? margin + band / 2 : SIZE - margin - band / 2;
    ctx.strokeText(text, SIZE / 2, y);
    ctx.fillText(text, SIZE / 2, y);
  }

  scheduleEncode();
}

// ---------- Exportar WebP ≤ 100 KB ----------
async function encodeSticker() {
  for (const q of QUALITIES) {
    const blob = await canvasToBlob(els.preview, 'image/webp', q);
    if (blob.type !== 'image/webp') throw new Error('Este navegador no sabe generar WebP');
    if (blob.size <= MAX_BYTES) return { blob, q };
  }
  throw new Error('No consigo bajar de 100 KB');
}

function scheduleEncode() {
  clearTimeout(state.encodeTimer);
  state.lastBlob = null;
  els.info.textContent = 'Calculando tamaño…';
  state.encodeTimer = setTimeout(async () => {
    try {
      const { blob, q } = await encodeSticker();
      state.lastBlob = blob;
      els.info.textContent = `512×512 · WebP · ${(blob.size / 1000).toFixed(0)} KB (calidad ${Math.round(q * 100)}%)`;
    } catch (e) {
      els.info.textContent = '';
      showError(e.message);
    }
  }, 250);
}

function blobToBase64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });
}

async function saveSticker() {
  showError('');
  const blob = state.lastBlob ?? (await encodeSticker()).blob;
  const name = `sticker-${Date.now()}.webp`;

  if (Capacitor.isNativePlatform()) {
    const { uri } = await Filesystem.writeFile({
      path: name,
      data: await blobToBase64(blob),
      directory: Directory.Cache,
    });
    await Share.share({ title: 'Sticker', files: [uri] });
  } else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
}

// ---------- Eventos ----------
els.file.addEventListener('change', async () => {
  const file = els.file.files?.[0];
  els.file.value = '';
  if (!file) return;
  showError('');
  els.empty.hidden = true;
  els.save.disabled = true;
  showBusy('Preparando foto…');
  try {
    state.original = await loadImage(file);
    state.cut = null;
    els.useCut.checked = true;
    render(); // se ve la foto mientras recorta
    showBusy('Recortando…');
    state.cut = await cutout(state.original);
    render();
  } catch (e) {
    console.error(e);
    els.useCut.checked = false;
    showError('No he podido recortar: ' + (e.message || e));
    if (state.original) render();
  } finally {
    hideBusy();
    els.controls.hidden = !state.original;
    els.save.disabled = !state.original;
  }
});

for (const el of [els.useCut, els.border, els.borderW, els.textPos, els.textSize]) {
  el.addEventListener('input', render);
}
els.text.addEventListener('input', render);

els.save.addEventListener('click', async () => {
  els.save.disabled = true;
  try { await saveSticker(); }
  catch (e) { if (!/cancel/i.test(e.message || '')) showError('No se pudo guardar: ' + (e.message || e)); }
  finally { els.save.disabled = false; }
});

// Expuesto solo para pruebas automáticas
window.__stickers = { state, render, encodeSticker, cutout, loadImage };
