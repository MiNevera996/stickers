// Recorte de fondo: ML Kit nativo (rápido) en la app; IMG.LY (WebAssembly) como plan B y en el navegador.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { removeBackground } from '@imgly/background-removal';

const Segmenter = registerPlugin('Segmenter');
const native = Capacitor.isNativePlatform();
let mlkit = native ? null : false; // null = sin comprobar, true = listo, false = no disponible
let preparing = null;

const IMGLY_CONFIG = {
  model: 'isnet_quint8',
  output: { format: 'image/png' },
  // En pruebas/desarrollo se puede apuntar a una copia local del modelo
  ...(globalThis.BG_PUBLIC_PATH ? { publicPath: globalThis.BG_PUBLIC_PATH } : {}),
};

/** Prepara el motor (la 1ª vez Play Services puede tener que descargar el modelo). */
export function prepare(onStatus = () => {}) {
  if (mlkit !== null) return Promise.resolve(mlkit);
  preparing ??= (async () => {
    let sub;
    try {
      sub = await Segmenter.addListener('modelProgress', e =>
        onStatus(`Descargando motor de recorte de Google… ${e.percent}%`));
      await Segmenter.ensureModel();
      mlkit = true;
    } catch (e) {
      console.warn('ML Kit no disponible, uso el plan B', e);
      mlkit = false;
    } finally {
      sub?.remove();
    }
    return mlkit;
  })();
  return preparing;
}

export const usingNative = () => mlkit === true;

function canvasFromImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      res(c);
    };
    img.onerror = () => rej(new Error('No se pudo leer el recorte'));
    img.src = src;
  });
}

/** Devuelve un canvas del mismo tamaño con el fondo transparente. */
export async function cutout(srcCanvas, onStatus = () => {}) {
  if (native) await prepare(onStatus);

  if (mlkit) {
    const jpeg = srcCanvas.toDataURL('image/jpeg', 0.92).split(',')[1];
    try {
      const { image } = await Segmenter.segment({ image: jpeg });
      return await canvasFromImage('data:image/png;base64,' + image);
    } catch (e) {
      if (e.code === 'NO_SUBJECT') {
        // Nada que recortar: devolvemos un lienzo vacío para que el llamador decida
        const c = document.createElement('canvas');
        c.width = srcCanvas.width; c.height = srcCanvas.height;
        return c;
      }
      throw e;
    }
  }

  // Plan B: IMG.LY en WebAssembly (descarga el modelo la 1ª vez, ~44 MB)
  const png = await new Promise(r => srcCanvas.toBlob(r, 'image/png'));
  const blob = await removeBackground(png, {
    ...IMGLY_CONFIG,
    progress: (key, cur, total) => {
      if (key.startsWith('fetch:') && total) onStatus(`Descargando modelo… ${Math.round((cur / total) * 100)}%`);
    },
  });
  const url = URL.createObjectURL(blob);
  try { return await canvasFromImage(url); } finally { URL.revokeObjectURL(url); }
}

// ---------- Objetos por separado (para elegir qué entra en el sticker) ----------

const loadCanvas = b64 => canvasFromImage('data:image/png;base64,' + b64);

/**
 * Divide una máscara en "islas" (componentes conectados) cuando el motor no
 * separa objetos (plan B / navegador). Trabaja a baja resolución para ir rápido.
 */
function splitIslands(cut) {
  const W = cut.width, H = cut.height;
  const s = Math.min(1, 256 / Math.max(W, H));
  const w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s));
  const small = document.createElement('canvas');
  small.width = w; small.height = h;
  const sctx = small.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(cut, 0, 0, w, h);
  const a = sctx.getImageData(0, 0, w, h).data;
  const label = new Int32Array(w * h).fill(-1);
  const comps = [];
  for (let i = 0; i < w * h; i++) {
    if (label[i] !== -1 || a[i * 4 + 3] < 64) continue;
    const id = comps.length;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0;
    const stack = [i];
    label[i] = id;
    while (stack.length) {
      const p = stack.pop();
      const x = p % w, y = (p / w) | 0;
      n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const q of [p - 1, p + 1, p - w, p + w]) {
        if (q < 0 || q >= w * h) continue;
        if ((q === p - 1 && x === 0) || (q === p + 1 && x === w - 1)) continue;
        if (label[q] === -1 && a[q * 4 + 3] >= 64) { label[q] = id; stack.push(q); }
      }
    }
    comps.push({ id, n, x0, y0, x1, y1 });
  }
  const total = comps.reduce((t, c) => t + c.n, 0);
  return comps
    .filter(c => c.n >= total * 0.02) // ignoramos motas
    .map(c => {
      // Recorte de cada isla a resolución completa usando su etiqueta como máscara
      const m = document.createElement('canvas');
      m.width = w; m.height = h;
      const mctx = m.getContext('2d');
      const img = mctx.createImageData(w, h);
      for (let i = 0; i < w * h; i++) if (label[i] === c.id) img.data[i * 4 + 3] = 255;
      mctx.putImageData(img, 0, 0);
      const x = Math.max(0, Math.floor((c.x0 - 1) / s)), y = Math.max(0, Math.floor((c.y0 - 1) / s));
      const x2 = Math.min(W, Math.ceil((c.x1 + 2) / s)), y2 = Math.min(H, Math.ceil((c.y1 + 2) / s));
      const out = document.createElement('canvas');
      out.width = x2 - x; out.height = y2 - y;
      const o = out.getContext('2d');
      o.drawImage(cut, x, y, out.width, out.height, 0, 0, out.width, out.height);
      o.globalCompositeOperation = 'destination-in';
      o.imageSmoothingEnabled = true;
      o.drawImage(m, x * s, y * s, out.width * s, out.height * s, 0, 0, out.width, out.height);
      return { x, y, w: out.width, h: out.height, canvas: out };
    });
}

/**
 * Analiza una foto: devuelve el primer plano recortado y la lista de objetos.
 * { cut: canvas, subjects: [{x, y, w, h, canvas}] }
 */
// Red de seguridad: si la app se cerró mientras separaba objetos, la próxima vez
// usamos el modo sencillo (como en la v2) en vez de volver a petar.
const PENDING = 'multiPending', DISABLED = 'multiDisabled';
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } },
  del: k => { try { localStorage.removeItem(k); } catch { /* sin almacenamiento */ } },
};
/** Llamar al arrancar. Devuelve true si la última vez petó separando objetos. */
export function checkLastRunCrashed() {
  if (!store.get(PENDING)) return false;
  store.del(PENDING);
  store.set(DISABLED, '1');
  return true;
}

function applyAlpha(src, mask) {
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const x = c.getContext('2d');
  x.drawImage(src, 0, 0);
  x.globalCompositeOperation = 'destination-in';
  x.drawImage(mask, 0, 0, src.width, src.height);
  return c;
}

export async function analyze(srcCanvas, onStatus = () => {}) {
  if (native) await prepare(onStatus);
  if (mlkit && !store.get(DISABLED)) {
    const jpeg = srcCanvas.toDataURL('image/jpeg', 0.92).split(',')[1];
    store.set(PENDING, '1');
    try {
      // masks: true → el nativo manda siluetas ligeras; el color lo ponemos aquí
      const r = await Segmenter.segment({ image: jpeg, subjects: true, masks: true });
      const cut = applyAlpha(srcCanvas, await loadCanvas(r.image));
      const subjects = [];
      for (const s of r.subjects || []) subjects.push({ x: s.x, y: s.y, w: s.w, h: s.h, canvas: await loadCanvas(s.image) });
      return { cut, subjects: subjects.length ? subjects : splitIslands(cut) };
    } catch (e) {
      if (e.code === 'NO_SUBJECT') {
        const c = document.createElement('canvas');
        c.width = srcCanvas.width; c.height = srcCanvas.height;
        return { cut: c, subjects: [] };
      }
      console.warn('Separar objetos falló, uso el modo sencillo', e);
      // sigue abajo con el recorte normal
    } finally {
      store.del(PENDING);
    }
  }
  const cut = await cutout(srcCanvas, onStatus);
  return { cut, subjects: splitIslands(cut) };
}
