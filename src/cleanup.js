// Limpieza del recorte de cada fotograma de vídeo.
//  1. Si el vídeo tiene un fondo liso (típico de stickers/memes: blanco, negro, verde…),
//     detectamos ese color en los bordes y borramos lo que sea de ese color y esté
//     conectado con el borde, aunque el recorte de IA lo haya dejado.
//  2. Quitamos islas sueltas pequeñas comparadas con el objeto principal.

const TOLERANCE = 42;        // distancia RGB máxima para considerar "fondo"
const BORDER_SHARE = 0.6;    // % del borde que debe ser de un mismo color para llamarlo fondo liso
const MIN_ISLAND = 0.04;     // islas por debajo del 4 % del objeto mayor se quitan

/** Color de fondo liso del fotograma, o null si el fondo no es uniforme. */
export function detectFlatBackground(raw) {
  const { width: w, height: h } = raw;
  const d = raw.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const buckets = new Map();
  const sample = (x, y) => {
    const i = (y * w + x) * 4;
    const key = (d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4);
    const b = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    b.n++; b.r += d[i]; b.g += d[i + 1]; b.b += d[i + 2];
    buckets.set(key, b);
  };
  let total = 0;
  for (let x = 0; x < w; x += 2) { sample(x, 0); sample(x, h - 1); total += 2; }
  for (let y = 0; y < h; y += 2) { sample(0, y); sample(w - 1, y); total += 2; }
  let best = null;
  for (const b of buckets.values()) if (!best || b.n > best.n) best = b;
  if (!best || best.n / total < BORDER_SHARE) return null;
  return [best.r / best.n, best.g / best.n, best.b / best.n];
}

/**
 * raw: fotograma original. cut: recorte (mismo tamaño). bg: color de fondo o null.
 * Modifica `cut` en el sitio y lo devuelve.
 */
export function cleanFrame(raw, cut, bg) {
  const { width: w, height: h } = raw;
  const src = raw.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const cctx = cut.getContext('2d', { willReadFrequently: true });
  const img = cctx.getImageData(0, 0, w, h);
  const a = img.data;
  const n = w * h;

  // 1) Relleno desde los bordes por el color de fondo
  if (bg) {
    const [br, bgc, bb] = bg;
    const t2 = TOLERANCE * TOLERANCE;
    const isBg = p => {
      const i = p * 4;
      const dr = src[i] - br, dg = src[i + 1] - bgc, db = src[i + 2] - bb;
      return dr * dr + dg * dg + db * db <= t2;
    };
    const seen = new Uint8Array(n);
    const stack = [];
    const push = p => { if (!seen[p] && isBg(p)) { seen[p] = 1; stack.push(p); } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (stack.length) {
      const p = stack.pop();
      const x = p % w;
      if (x > 0) push(p - 1);
      if (x < w - 1) push(p + 1);
      if (p >= w) push(p - w);
      if (p < n - w) push(p + w);
    }
    // Borramos el fondo y 1 px de margen (el halo claro del antialiasing)
    for (let p = 0; p < n; p++) {
      if (!seen[p]) continue;
      a[p * 4 + 3] = 0;
      const x = p % w;
      if (x > 0) a[(p - 1) * 4 + 3] = 0;
      if (x < w - 1) a[(p + 1) * 4 + 3] = 0;
      if (p >= w) a[(p - w) * 4 + 3] = 0;
      if (p < n - w) a[(p + w) * 4 + 3] = 0;
    }
  }

  // 2) Islas sueltas
  const label = new Int32Array(n).fill(-1);
  const sizes = [];
  for (let p = 0; p < n; p++) {
    if (label[p] !== -1 || a[p * 4 + 3] < 64) continue;
    const id = sizes.length;
    let size = 0;
    const stack = [p];
    label[p] = id;
    while (stack.length) {
      const q = stack.pop();
      size++;
      const x = q % w;
      const nb = [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q >= w ? q - w : -1, q < n - w ? q + w : -1];
      for (const r of nb) {
        if (r >= 0 && label[r] === -1 && a[r * 4 + 3] >= 64) { label[r] = id; stack.push(r); }
      }
    }
    sizes.push(size);
  }
  if (sizes.length > 1) {
    const max = Math.max(...sizes);
    for (let p = 0; p < n; p++) {
      const id = label[p];
      if (id >= 0 && sizes[id] < max * MIN_ISLAND) a[p * 4 + 3] = 0;
    }
  }
  // Restos casi transparentes fuera de cualquier objeto
  for (let p = 0; p < n; p++) if (label[p] === -1 && a[p * 4 + 3] < 64) a[p * 4 + 3] = 0;

  cctx.putImageData(img, 0, 0);
  return cut;
}
