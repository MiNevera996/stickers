// Extraer fotogramas de un vídeo con <video> + canvas.
import { makeCanvas } from './compose.js';

export function loadVideo(file) {
  return new Promise((res, rej) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = URL.createObjectURL(file);
    v.onloadeddata = () => res(v);
    v.onerror = () => rej(new Error('No puedo abrir ese vídeo'));
  });
}

function seek(v, t) {
  return new Promise((res, rej) => {
    const done = () => { clearTimeout(timer); v.removeEventListener('seeked', done); res(); };
    const timer = setTimeout(() => { v.removeEventListener('seeked', done); rej(new Error('El vídeo no responde al avanzar')); }, 8000);
    v.addEventListener('seeked', done);
    v.currentTime = t;
  });
}

/** Devuelve canvases (lado mayor = maxSide) desde `start` durante `dur` segundos a `fps`. */
export async function extractFrames(v, start, dur, fps, maxSide = 512, onProgress = () => {}) {
  const n = Math.max(2, Math.round(dur * fps));
  const scale = Math.min(1, maxSide / Math.max(v.videoWidth, v.videoHeight));
  const w = Math.round(v.videoWidth * scale), h = Math.round(v.videoHeight * scale);
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = Math.min(start + i / fps, v.duration - 0.01);
    await seek(v, t);
    const c = makeCanvas(w, h);
    c.getContext('2d').drawImage(v, 0, 0, w, h);
    out.push(c);
    onProgress(i + 1, n);
  }
  return out;
}
