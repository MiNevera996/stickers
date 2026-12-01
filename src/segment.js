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
