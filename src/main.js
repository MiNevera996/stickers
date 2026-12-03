import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { SIZE, makeCanvas, compose, opaqueBounds, unionBox } from './compose.js';
import { cutout, prepare, analyze, checkLastRunCrashed } from './segment.js';
import { openEditor } from './editor.js';
import { detectFlatBackground, cleanFrame } from './cleanup.js';
import { encodeStatic, encodeAnimated, ANIMATED_MAX_MS } from './webp.js';
import { loadVideo, extractFrames } from './video.js';
import * as packs from './packs.js';

const MAX_INPUT = 1600; // reducimos fotos enormes antes del recorte
/* global __APP_VERSION__ */
document.getElementById('ver').textContent = 'v' + __APP_VERSION__;

// ---------- DOM ----------
const $ = id => document.getElementById(id);
const el = Object.fromEntries([
  'preview', 'empty', 'busy', 'busyText', 'filePhoto', 'fileVideo', 'source', 'controls',
  'cutSeg', 'openEditor', 'cutInfo',
  'vStart', 'vStartLbl', 'vDur', 'vDurLbl', 'fpsSeg', 'vCut', 'vGen',
  'borderColors', 'borderW', 'borderWLbl', 'text', 'textPosSeg', 'textSize', 'textSizeLbl', 'textColors',
  'emojiGrid', 'emojiIcon',
  'info', 'packSel', 'newPack', 'addToPack', 'share', 'error', 'packList', 'toast',
  'view-create', 'view-packs',
].map(id => [id, $(id)]));

const EMOJIS = ['😂', '🤣', '😍', '😘', '😎', '🥳', '😭', '😡', '😱', '🤔', '😴', '🙄', '👍', '🙏', '👋', '🔥', '❤️', '💩', '🎉', '💪', '🐱', '🐶', '🍺', '⚽'];

// Estado de las opciones de diseño
const ui = { useCut: true, borderColor: '#ffffff', textPos: 'bottom', textColor: '#ffffff', fps: 10, emojis: ['😂'] };

const state = {
  mode: null,                         // 'photo' | 'video'
  photo: { original: null, cut: null, mask: null, subjects: [] },
  video: { el: null, frames: null, box: null, frameMs: 100 },
  infoTimer: 0, playTimer: 0, playIdx: 0,
};

// ---------- Utilidades UI ----------
const fmt = n => n.toFixed(1).replace('.', ',');
function showBusy(t) { el.busyText.textContent = t; el.busy.hidden = false; }
function hideBusy() { el.busy.hidden = true; }
function showError(m) { el.error.textContent = m || ''; el.error.hidden = !m; }
let toastTimer = 0;
function toast(msg, ms = 3500) {
  el.toast.textContent = msg; el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.toast.hidden = true), ms);
}
const opts = () => ({
  border: ui.borderColor !== 'none', borderW: +el.borderW.value, borderColor: ui.borderColor === 'none' ? '#ffffff' : ui.borderColor,
  text: el.text.value, textPos: ui.textPos, textSize: +el.textSize.value, textColor: ui.textColor,
});

/** Aplica una máscara (su canal alfa) a la foto original. */
function applyMask(original, mask) {
  const c = makeCanvas(original.width, original.height);
  const x = c.getContext('2d');
  x.drawImage(original, 0, 0);
  x.globalCompositeOperation = 'destination-in';
  x.drawImage(mask, 0, 0);
  return c;
}

async function loadImage(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_INPUT / Math.max(bmp.width, bmp.height));
  const c = makeCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c;
}

// ---------- Pestañas ----------
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === b));
  el['view-create'].hidden = b.dataset.tab !== 'create';
  el['view-packs'].hidden = b.dataset.tab !== 'packs';
  if (b.dataset.tab === 'packs') renderPacks();
}));

// ---------- Vista previa ----------
function stopPlay() { clearInterval(state.playTimer); state.playTimer = 0; }

function render() {
  if (state.mode === 'photo') {
    const { original, cut } = state.photo;
    if (!original) return;
    compose(el.preview, ui.useCut && cut ? cut : original, opts());
    scheduleInfo();
  } else if (state.mode === 'video' && state.video.frames) {
    // la animación se reproduce sola; aquí solo refrescamos el fotograma actual
    drawVideoFrame();
  }
}

function drawVideoFrame() {
  const v = state.video;
  compose(el.preview, v.frames[state.playIdx % v.frames.length], opts(), v.box);
}

function startPlay() {
  stopPlay();
  state.playIdx = 0;
  state.playTimer = setInterval(() => { state.playIdx++; drawVideoFrame(); }, state.video.frameMs);
  drawVideoFrame();
}

function scheduleInfo() {
  clearTimeout(state.infoTimer);
  el.info.textContent = 'Calculando tamaño…';
  state.infoTimer = setTimeout(async () => {
    try {
      const { blob, q } = await encodeStatic(el.preview);
      el.info.textContent = `512×512 · WebP · ${Math.round(blob.size / 1024)} KB (calidad ${Math.round(q * 100)}%)`;
    } catch (e) { el.info.textContent = ''; showError(e.message); }
  }, 300);
}

// ---------- Foto ----------
el.filePhoto.addEventListener('change', async () => {
  const file = el.filePhoto.files?.[0];
  el.filePhoto.value = '';
  if (!file) return;
  stopPlay(); showError('');
  state.mode = 'photo';
  state.photo = { original: null, cut: null, mask: null, subjects: [] };
  el.empty.hidden = true;
  showBusy('Preparando foto…');
  try {
    state.photo.original = await loadImage(file);
    setCut(true);
    render();
    showBusy('Recortando…');
    const t0 = performance.now();
    const { cut, subjects } = await analyze(state.photo.original, showBusy);
    console.log(`recorte en ${Math.round(performance.now() - t0)} ms · ${subjects.length} objetos`);
    state.photo.subjects = subjects.map(s => ({ ...s, on: true }));
    state.photo.mask = cut;
    state.photo.cut = cut;
    if (!opaqueBounds(cut)) {
      setCut(false);
      showError('No he encontrado ningún objeto: recórtalo a mano con ✏️');
    }
    updateCutInfo();
    render();
  } catch (e) {
    console.error(e);
    setCut(false);
    showError('No he podido recortar: ' + (e.message || e));
    if (state.photo.original) render();
  } finally {
    hideBusy();
    if (state.photo.original) showControls('photo');
    await refreshPackSelect();
  }
});

// ---------- Vídeo ----------
function updateVideoLabels() {
  const v = state.video.el;
  if (!v) return;
  const maxDur = Math.min(8, ANIMATED_MAX_MS / 1000, v.duration);
  el.vDur.max = String(Math.max(1, Math.floor(maxDur * 2) / 2));
  el.vStart.max = String(Math.max(0, v.duration - +el.vDur.value).toFixed(1));
  if (+el.vStart.value > +el.vStart.max) el.vStart.value = el.vStart.max;
  el.vStartLbl.textContent = `${fmt(+el.vStart.value)} s`;
  el.vDurLbl.textContent = `${fmt(+el.vDur.value)} s`;
}

el.fileVideo.addEventListener('change', async () => {
  const file = el.fileVideo.files?.[0];
  el.fileVideo.value = '';
  if (!file) return;
  stopPlay(); showError('');
  if (state.video.el) URL.revokeObjectURL(state.video.el.src);
  state.mode = 'video';
  state.video = { el: null, frames: null, box: null, frameMs: 100 };
  el.empty.hidden = true;
  showBusy('Abriendo vídeo…');
  try {
    const v = await loadVideo(file);
    state.video.el = v;
    el.vStart.value = '0';
    el.vDur.value = String(Math.min(3, Math.floor(v.duration * 2) / 2 || 1));
    updateVideoLabels();
    // Muestra el primer fotograma tal cual
    const [first] = await extractFrames(v, 0, 0.2, 10, 512);
    compose(el.preview, first, opts(), { x: 0, y: 0, w: first.width, h: first.height });
    showControls('video');
    el.info.textContent = 'Elige el trozo y pulsa «Generar animación»';
    await refreshPackSelect();
  } catch (e) {
    showError(e.message || String(e));
  } finally {
    hideBusy();
  }
});

el.vStart.addEventListener('input', updateVideoLabels);
el.vDur.addEventListener('input', updateVideoLabels);

el.vGen.addEventListener('click', async () => {
  const v = state.video.el;
  if (!v) return;
  stopPlay(); showError('');
  el.vGen.disabled = true;
  try {
    const fps = ui.fps;
    const raw = await extractFrames(v, +el.vStart.value, +el.vDur.value, fps, 512,
      (i, n) => showBusy(`Leyendo fotogramas ${i}/${n}…`));
    let frames = raw, box, bg = null;
    if (el.vCut.checked) {
      frames = [];
      const t0 = performance.now();
      bg = detectFlatBackground(raw[0]); // ¿fondo liso? (blanco, negro, verde…)
      if (bg) console.log('fondo liso detectado', bg.map(Math.round));
      for (let i = 0; i < raw.length; i++) {
        showBusy(`Recortando fotograma ${i + 1}/${raw.length}…`);
        frames.push(cleanFrame(raw[i], await cutout(raw[i], showBusy), bg));
      }
      console.log(`recorte vídeo: ${Math.round(performance.now() - t0)} ms`);
      box = unionBox(frames.map(opaqueBounds));
      if (!box) { frames = raw; showError('No he encontrado sujeto en el vídeo: va sin recortar'); }
    }
    state.video.frames = frames;
    state.video.box = box ?? { x: 0, y: 0, w: raw[0].width, h: raw[0].height };
    state.video.frameMs = Math.round(1000 / fps);
    const bgInfo = !el.vCut.checked ? '' : bg ? ` · fondo liso quitado (${bgName(bg)})` : ' · fondo no liso';
    el.info.textContent = `${frames.length} fotogramas · ${fmt(frames.length * state.video.frameMs / 1000)} s${bgInfo}`;
    startPlay();
  } catch (e) {
    showError(e.message || String(e));
  } finally {
    hideBusy();
    el.vGen.disabled = false;
  }
});

function bgName([r, g, b]) {
  const l = (r + g + b) / 3;
  if (l > 215) return 'blanco';
  if (l < 40) return 'negro';
  if (g > r + 30 && g > b + 30) return 'verde';
  return `rgb ${Math.round(r)},${Math.round(g)},${Math.round(b)}`;
}

// ---------- Controles comunes ----------
function showPanel(name) {
  document.querySelectorAll('.tool').forEach(t => t.classList.toggle('active', t.dataset.panel === name));
  document.querySelectorAll('.panel').forEach(p => (p.hidden = p.dataset.panel !== name));
}
function showControls(mode) {
  el.controls.hidden = false;
  el.source.classList.add('compact');
  document.querySelector('.tool[data-panel="cut"]').hidden = mode !== 'photo';
  document.querySelector('.tool[data-panel="video"]').hidden = mode !== 'video';
  showPanel(mode === 'photo' ? 'cut' : 'video');
}
document.querySelectorAll('.tool').forEach(t => t.addEventListener('click', () => showPanel(t.dataset.panel)));

/** Botones segmentados y muestras de color: marcan uno y avisan del valor. */
function choice(container, attr, onPick) {
  container.addEventListener('click', e => {
    const b = e.target.closest(`button[${attr}]`);
    if (!b) return;
    container.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    onPick(b.getAttribute(attr));
    render();
  });
}
function setCut(on) {
  ui.useCut = on;
  el.cutSeg.querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.v === 'on') === on));
}
choice(el.cutSeg, 'data-v', v => (ui.useCut = v === 'on'));
choice(el.fpsSeg, 'data-v', v => (ui.fps = +v));
choice(el.borderColors, 'data-c', v => (ui.borderColor = v));
choice(el.textPosSeg, 'data-v', v => (ui.textPos = v));
choice(el.textColors, 'data-c', v => (ui.textColor = v));

const sliderLabel = (input, out) => input.addEventListener('input', () => { out.textContent = input.value; render(); });
sliderLabel(el.borderW, el.borderWLbl);
sliderLabel(el.textSize, el.textSizeLbl);
el.text.addEventListener('input', render);

// Emojis: de 1 a 3
function renderEmojis() {
  el.emojiGrid.innerHTML = '';
  for (const e of EMOJIS) {
    const b = document.createElement('button');
    b.textContent = e;
    b.classList.toggle('on', ui.emojis.includes(e));
    b.addEventListener('click', () => {
      if (ui.emojis.includes(e)) {
        if (ui.emojis.length > 1) ui.emojis = ui.emojis.filter(x => x !== e);
        else return toast('El sticker necesita al menos 1 emoji');
      } else {
        if (ui.emojis.length >= 3) ui.emojis.shift();
        ui.emojis.push(e);
      }
      renderEmojis();
    });
    el.emojiGrid.append(b);
  }
  el.emojiIcon.textContent = ui.emojis[0];
}
renderEmojis();

// ---------- Editor de recorte ----------
function updateCutInfo() {
  const subs = state.photo.subjects;
  const on = subs.filter(s => s.on).length;
  el.cutInfo.textContent = subs.length
    ? `${subs.length} ${subs.length === 1 ? 'objeto detectado' : 'objetos detectados'} · ${on} en el sticker`
    : 'Sin objetos detectados: usa el pincel o el lazo';
}

el.openEditor.addEventListener('click', async () => {
  const p = state.photo;
  if (!p.original) return;
  stopPlay();
  // Si aún no hay máscara (no recortó), empezamos con la foto entera
  let mask = p.mask;
  if (!mask) { mask = makeCanvas(p.original.width, p.original.height); mask.getContext('2d').fillRect(0, 0, mask.width, mask.height); }
  const res = await openEditor({ original: p.original, subjects: p.subjects, mask });
  if (!res) return;
  p.mask = res.mask;
  p.subjects.forEach((s, i) => (s.on = res.on[i]));
  p.cut = applyMask(p.original, res.mask);
  if (!opaqueBounds(p.cut)) { showError('El recorte ha quedado vacío'); }
  else showError('');
  setCut(true);
  updateCutInfo();
  render();
});

// ---------- Exportar ----------
async function buildSticker() {
  if (state.mode === 'photo') {
    if (!state.photo.original) throw new Error('Primero elige una foto');
    const { blob } = await encodeStatic(el.preview);
    const preview = makeCanvas(SIZE, SIZE);
    preview.getContext('2d').drawImage(el.preview, 0, 0);
    return { blob, preview, animated: false };
  }
  const v = state.video;
  if (!v.frames) throw new Error('Primero pulsa «Generar animación»');
  const o = opts();
  const composed = v.frames.map(f => compose(makeCanvas(SIZE, SIZE), f, o, v.box));
  const res = await encodeAnimated(composed, v.frameMs, showBusy);
  el.info.textContent = `Animado · ${res.frames} fotogramas · ${Math.round(res.blob.size / 1024)} KB (calidad ${Math.round(res.q * 100)}%)`;
  return { blob: res.blob, preview: composed[0], animated: true };
}

const blobToBase64 = blob => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1]);
  r.onerror = rej;
  r.readAsDataURL(blob);
});

el.share.addEventListener('click', async () => {
  el.share.disabled = true; showError('');
  try {
    showBusy('Preparando…');
    const { blob } = await buildSticker();
    hideBusy();
    const name = `sticker-${Date.now()}.webp`;
    if (Capacitor.isNativePlatform()) {
      const { uri } = await Filesystem.writeFile({ path: name, data: await blobToBase64(blob), directory: Directory.Cache });
      await Share.share({ title: 'Sticker', files: [uri] });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
  } catch (e) {
    if (!/cancel/i.test(e.message || '')) showError(e.message || String(e));
  } finally { hideBusy(); el.share.disabled = false; }
});

// ---------- Packs: selector en el editor ----------
async function refreshPackSelect(selectId) {
  const animated = state.mode === 'video';
  const list = (await packs.listPacks()).filter(p => p.animated === animated);
  const keep = selectId ?? el.packSel.value;
  el.packSel.innerHTML = '';
  for (const p of list) {
    const o = document.createElement('option');
    o.value = p.identifier;
    o.textContent = `${p.name} (${p.stickers.length}/${packs.MAX_STICKERS})`;
    el.packSel.append(o);
  }
  if (!list.length) {
    const o = document.createElement('option');
    o.value = ''; o.textContent = animated ? 'Sin packs animados: crea uno →' : 'Sin packs: crea uno →';
    el.packSel.append(o);
  }
  if (list.some(p => p.identifier === keep)) el.packSel.value = keep;
}

async function askNewPack() {
  const animated = state.mode === 'video';
  const name = prompt(animated ? 'Nombre del pack animado:' : 'Nombre del pack:', animated ? 'Mis animados' : 'Mis stickers');
  if (!name || !name.trim()) return null;
  const p = await packs.createPack(name, animated);
  await refreshPackSelect(p.identifier);
  return p;
}

el.newPack.addEventListener('click', () => askNewPack().catch(e => showError(e.message)));

el.addToPack.addEventListener('click', async () => {
  el.addToPack.disabled = true; showError('');
  try {
    let pack = (await packs.listPacks()).find(p => p.identifier === el.packSel.value);
    if (!pack) pack = await askNewPack();
    if (!pack) return;
    showBusy('Preparando sticker…');
    const { blob, preview, animated } = await buildSticker();
    if (pack.animated !== animated) throw new Error('Ese pack es de otro tipo (estático/animado)');
    await packs.addSticker(pack, blob, [...ui.emojis], preview);
    await refreshPackSelect(pack.identifier);
    const n = pack.stickers.length;
    toast(n < packs.MIN_STICKERS
      ? `Añadido a «${pack.name}» (${n}). Faltan ${packs.MIN_STICKERS - n} para poder pasarlo a WhatsApp`
      : `Añadido a «${pack.name}» (${n}/${packs.MAX_STICKERS}). Ve a «Mis packs» para mandarlo a WhatsApp`);
  } catch (e) {
    showError(e.message || String(e));
  } finally { hideBusy(); el.addToPack.disabled = false; }
});

// ---------- Pestaña "Mis packs" ----------
async function renderPacks() {
  const list = await packs.listPacks();
  el.packList.innerHTML = '';
  if (!list.length) {
    el.packList.innerHTML = '<p class="empty-packs">Aún no tienes packs. Crea un sticker y añádelo a un pack.</p>';
    return;
  }
  for (const p of list) {
    const card = document.createElement('section');
    card.className = 'pack';
    const n = p.stickers.length;
    const st = await packs.waStatus(p);
    card.innerHTML = `
      <h2>${p.stickers.length ? `<img alt="" data-tray>` : ''}<span></span></h2>
      <div class="meta">${p.animated ? '🎬 Animado' : '🖼️ Estático'} · ${n}/${packs.MAX_STICKERS}
        ${st.added ? ' · <span class="ok">✓ En WhatsApp</span>' : ''}</div>
      <div class="grid"></div>
      <button class="btn primary" data-act="wa"></button>
      <button class="btn" data-act="del">🗑️ Borrar pack</button>`;
    card.querySelector('h2 span').textContent = p.name;
    if (n) packs.fileUrl(p, p.tray).then(u => (card.querySelector('[data-tray]').src = u));
    const grid = card.querySelector('.grid');
    for (const s of p.stickers) {
      const img = document.createElement('img');
      img.alt = s.emojis.join('');
      packs.fileUrl(p, s.file).then(u => (img.src = u));
      img.addEventListener('click', async () => {
        if (!confirm('¿Borrar este sticker del pack?')) return;
        await packs.removeSticker(p, s.file);
        renderPacks();
      });
      grid.append(img);
    }
    const wa = card.querySelector('[data-act="wa"]');
    if (n < packs.MIN_STICKERS) {
      wa.disabled = true;
      wa.textContent = `Faltan ${packs.MIN_STICKERS - n} stickers para WhatsApp`;
    } else {
      wa.textContent = st.added ? '🔄 Actualizar en WhatsApp' : '➕ Añadir a WhatsApp';
    }
    wa.addEventListener('click', async () => {
      try {
        const r = await packs.addToWhatsApp(p);
        toast(r.added ? '¡Pack añadido a WhatsApp! 🎉' : 'No se añadió');
        renderPacks();
      } catch (e) {
        toast(e.code === 'VALIDATION' ? 'WhatsApp lo rechazó: ' + e.message : (e.message || String(e)), 6000);
      }
    });
    card.querySelector('[data-act="del"]').addEventListener('click', async () => {
      if (!confirm(`¿Borrar el pack «${p.name}» y sus ${n} stickers?`)) return;
      await packs.deletePack(p);
      renderPacks();
    });
    el.packList.append(card);
  }
}

// Arranque: en la app, que Play Services vaya preparando el modelo en segundo plano
prepare().catch(() => {});

// ¿Petó la última vez? Enseñamos el motivo para poder arreglarlo
(async () => {
  const crashedSplitting = checkLastRunCrashed();
  let log = '';
  if (Capacitor.isNativePlatform()) {
    try {
      log = (await Filesystem.readFile({ path: 'crash.txt', directory: Directory.Data, encoding: Encoding.UTF8 })).data;
      await Filesystem.deleteFile({ path: 'crash.txt', directory: Directory.Data });
    } catch { /* no hubo error */ }
  }
  if (crashedSplitting) toast('La app se cerró separando objetos: he activado el modo sencillo de recorte', 6000);
  if (log) showError('La app se cerró por un error. Pásale esto a tu colega:\n' + log.split('\n').slice(0, 6).join('\n'));
})();

// Solo para pruebas automáticas
window.__stickers = { state, ui, packs, buildSticker, renderPacks, detectFlatBackground, cleanFrame };
