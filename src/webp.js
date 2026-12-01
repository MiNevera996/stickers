// Codificación WebP para WhatsApp.
//  - Estático: el navegador lo codifica; bajamos calidad hasta ≤ 100 KB.
//  - Animado: el navegador no sabe hacer WebP animado, así que codificamos cada
//    fotograma como WebP normal y los empaquetamos a mano en el contenedor RIFF
//    animado (chunks VP8X + ANIM + ANMF). Sin librerías.

export const STATIC_MAX = 100 * 1024;
export const ANIMATED_MAX = 500 * 1024;
export const ANIMATED_MAX_MS = 10_000;
const QUALITIES = [0.92, 0.85, 0.78, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1];
const ANIM_QUALITIES = [0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.22];
const MARGIN = 0.97; // pequeño margen bajo los límites oficiales

export function toBlob(canvas, type, q) {
  return new Promise((res, rej) =>
    canvas.toBlob(b => (b ? res(b) : rej(new Error('No se pudo codificar'))), type, q));
}

export async function encodeStatic(canvas, max = STATIC_MAX * MARGIN) {
  for (const q of QUALITIES) {
    const blob = await toBlob(canvas, 'image/webp', q);
    if (blob.type !== 'image/webp') throw new Error('Este navegador no sabe generar WebP');
    if (blob.size <= max) return { blob, q };
  }
  throw new Error('No consigo bajar de 100 KB');
}

// ---------- RIFF helpers ----------
const fourcc = s => [...s].map(c => c.charCodeAt(0));
const u24 = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255];
const u32 = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];

function chunk(id, payload) {
  const pad = payload.length & 1 ? [0] : [];
  const out = new Uint8Array(8 + payload.length + pad.length);
  out.set(fourcc(id), 0);
  out.set(u32(payload.length), 4);
  out.set(payload, 8);
  return out;
}

function concat(parts) {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Extrae los chunks de imagen (ALPH + VP8, o VP8L) de un WebP estático. */
export function frameData(bytes) {
  const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP') throw new Error('WebP no válido');
  const keep = [];
  let o = 12;
  while (o + 8 <= bytes.length) {
    const id = tag(o);
    const size = bytes[o + 4] | (bytes[o + 5] << 8) | (bytes[o + 6] << 16) | (bytes[o + 7] << 24);
    const total = 8 + size + (size & 1);
    if (id === 'ALPH' || id === 'VP8 ' || id === 'VP8L') keep.push(bytes.subarray(o, o + total));
    o += total;
  }
  if (!keep.length) throw new Error('WebP sin datos de imagen');
  return concat(keep);
}

/** Empaqueta fotogramas (Uint8Array de frameData) en un WebP animado. */
export function muxAnimated(frames, w, h, durationMs) {
  const vp8x = chunk('VP8X', [0x10 | 0x02, 0, 0, 0, ...u24(w - 1), ...u24(h - 1)]); // alfa + animación
  const anim = chunk('ANIM', [0, 0, 0, 0, 0, 0]); // fondo transparente, bucle infinito
  const anmfs = frames.map(data => chunk('ANMF', concat([
    new Uint8Array([...u24(0), ...u24(0), ...u24(w - 1), ...u24(h - 1), ...u24(durationMs), 0x02]), // sin mezclar
    data,
  ])));
  const body = concat([new Uint8Array(fourcc('WEBP')), vp8x, anim, ...anmfs]);
  return new Blob([concat([new Uint8Array([...fourcc('RIFF'), ...u32(body.length)]), body])], { type: 'image/webp' });
}

/**
 * canvases: fotogramas 512×512 ya compuestos. frameMs: duración de cada uno.
 * Baja calidad y, si hace falta, quita fotogramas hasta caber en 500 KB.
 */
export async function encodeAnimated(canvases, frameMs, onStatus = () => {}, max = ANIMATED_MAX * MARGIN) {
  let frames = canvases;
  let ms = frameMs;
  while (frames.length >= 2) {
    for (const q of ANIM_QUALITIES) {
      onStatus(`Comprimiendo animación (calidad ${Math.round(q * 100)}%)…`);
      const datas = [];
      let total = 0;
      for (const c of frames) {
        const b = await toBlob(c, 'image/webp', q);
        const d = frameData(new Uint8Array(await b.arrayBuffer()));
        datas.push(d);
        total += d.length + 24;
        if (total > max) break; // ya no cabe con esta calidad
      }
      if (total <= max) {
        const blob = muxAnimated(datas, frames[0].width, frames[0].height, ms);
        if (blob.size <= max) return { blob, q, frames: frames.length, frameMs: ms };
      }
    }
    // Ni a la mínima calidad: quitamos la mitad de los fotogramas
    frames = frames.filter((_, i) => i % 2 === 0);
    ms *= 2;
  }
  throw new Error('La animación no cabe en 500 KB; prueba más corta');
}
