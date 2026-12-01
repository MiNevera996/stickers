// Composición de un sticker 512×512: sujeto encajado + borde blanco + texto.
export const SIZE = 512;

const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const luminance = h => { const [r, g, b] = hexRgb(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

/** Caja mínima con píxeles visibles. null si todo es transparente. */
export function opaqueBounds(canvas) {
  const { width: w, height: h } = canvas;
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 16) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

export function unionBox(boxes) {
  const b = boxes.filter(Boolean);
  if (!b.length) return null;
  const x0 = Math.min(...b.map(r => r.x)), y0 = Math.min(...b.map(r => r.y));
  const x1 = Math.max(...b.map(r => r.x + r.w)), y1 = Math.max(...b.map(r => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Dibuja el sticker en `out` (canvas 512×512).
 * opts: { border, borderW, borderColor, text, textPos, textSize, textColor }
 * box: zona de `src` a encajar (si no, se calcula sola)
 */
export function compose(out, src, opts, box) {
  const ctx = out.getContext('2d', { willReadFrequently: true });
  const text = (opts.text || '').trim();
  const bw = opts.border ? opts.borderW : 0;
  const margin = bw + 6;
  const band = text ? Math.round(opts.textSize * 1.15) : 0;

  box ??= opaqueBounds(src) ?? { x: 0, y: 0, w: src.width, h: src.height };
  const availW = SIZE - 2 * margin;
  const availH = SIZE - 2 * margin - band;
  const s = Math.min(availW / box.w, availH / box.h);
  const dw = box.w * s, dh = box.h * s;
  const dx = (SIZE - dw) / 2;
  const top = text && opts.textPos === 'top' ? margin + band : margin;
  const dy = top + (availH - dh) / 2;

  const subject = makeCanvas(SIZE, SIZE);
  const sctx = subject.getContext('2d', { willReadFrequently: true });
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(src, box.x, box.y, box.w, box.h, dx, dy, dw, dh);

  ctx.clearRect(0, 0, SIZE, SIZE);

  if (bw > 0) {
    // Silueta con alfa "duro" para que el borde salga limpio
    const img = sctx.getImageData(0, 0, SIZE, SIZE);
    const d = img.data;
    const [r, g, b] = hexRgb(opts.borderColor || '#ffffff');
    for (let i = 0; i < d.length; i += 4) {
      const on = d[i + 3] > 100;
      d[i] = r; d[i + 1] = g; d[i + 2] = b;
      d[i + 3] = on ? 255 : 0;
    }
    const sil = makeCanvas(SIZE, SIZE);
    sil.getContext('2d').putImageData(img, 0, 0);
    const steps = 32;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      ctx.drawImage(sil, Math.cos(a) * bw, Math.sin(a) * bw);
    }
  }

  ctx.drawImage(subject, 0, 0);

  if (text) {
    let size = opts.textSize;
    const font = sz => `900 ${sz}px "Arial Black", Impact, Roboto, system-ui, sans-serif`;
    ctx.font = font(size);
    while (ctx.measureText(text).width > SIZE - 24 && size > 18) ctx.font = font(--size);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(4, size * 0.18);
    const fill = opts.textColor || '#ffffff';
    ctx.fillStyle = fill;
    ctx.strokeStyle = luminance(fill) > 0.5 ? '#000' : '#fff'; // contorno que contraste
    const y = opts.textPos === 'top' ? margin + band / 2 : SIZE - margin - band / 2;
    ctx.strokeText(text, SIZE / 2, y);
    ctx.fillText(text, SIZE / 2, y);
  }
  return out;
}

/** Icono del pack: PNG 96×96 (WhatsApp: ≤ 50 KB). */
export async function trayIcon(canvas) {
  const t = makeCanvas(96, 96);
  const c = t.getContext('2d');
  c.imageSmoothingQuality = 'high';
  c.drawImage(canvas, 0, 0, 96, 96);
  return new Promise(r => t.toBlob(r, 'image/png'));
}
