// Packs guardados en el almacenamiento interno de la app: files/packs/<id>/
//   pack.json + s_xxx.webp + tray.png
// El ContentProvider nativo lee exactamente esto para dárselo a WhatsApp.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { trayIcon } from './compose.js';

const WhatsApp = registerPlugin('WhatsApp');
const DIR = Directory.Data;
const ROOT = 'packs';
export const MIN_STICKERS = 3;
export const MAX_STICKERS = 30;

const blobToBase64 = blob => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1]);
  r.onerror = rej;
  r.readAsDataURL(blob);
});

async function save(pack) {
  pack.version = (pack.version || 0) + 1; // WhatsApp refresca si cambia
  await Filesystem.writeFile({
    path: `${ROOT}/${pack.identifier}/pack.json`, directory: DIR,
    data: JSON.stringify(pack), encoding: Encoding.UTF8, recursive: true,
  });
}

export async function listPacks() {
  let entries;
  try { entries = (await Filesystem.readdir({ path: ROOT, directory: DIR })).files; }
  catch { return []; }
  const packs = [];
  for (const e of entries) {
    const name = typeof e === 'string' ? e : e.name;
    try {
      const r = await Filesystem.readFile({ path: `${ROOT}/${name}/pack.json`, directory: DIR, encoding: Encoding.UTF8 });
      packs.push(JSON.parse(r.data));
    } catch { /* carpeta sin pack.json */ }
  }
  return packs.sort((a, b) => a.name.localeCompare(b.name));
}

export async function createPack(name, animated) {
  const pack = {
    identifier: 'pack_' + Date.now().toString(36),
    name: name.trim().slice(0, 128),
    publisher: 'Hecho con Stickers',
    tray: 'tray.png',
    animated: !!animated,
    version: 0,
    stickers: [],
  };
  await save(pack);
  return pack;
}

/** blob: WebP final. preview: canvas 512 (1er fotograma) para el icono del pack. */
export async function addSticker(pack, blob, emojis, preview) {
  if (pack.stickers.length >= MAX_STICKERS) throw new Error(`El pack ya tiene ${MAX_STICKERS} stickers`);
  const file = `s_${Date.now().toString(36)}.webp`;
  await Filesystem.writeFile({ path: `${ROOT}/${pack.identifier}/${file}`, directory: DIR, data: await blobToBase64(blob), recursive: true });
  if (!pack.stickers.length) {
    await Filesystem.writeFile({ path: `${ROOT}/${pack.identifier}/${pack.tray}`, directory: DIR, data: await blobToBase64(await trayIcon(preview)) });
  }
  pack.stickers.push({ file, emojis });
  await save(pack);
}

export async function removeSticker(pack, file) {
  await Filesystem.deleteFile({ path: `${ROOT}/${pack.identifier}/${file}`, directory: DIR }).catch(() => {});
  pack.stickers = pack.stickers.filter(s => s.file !== file);
  await save(pack);
}

export async function deletePack(pack) {
  await Filesystem.rmdir({ path: `${ROOT}/${pack.identifier}`, directory: DIR, recursive: true });
}

const urlCache = new Map();
export async function fileUrl(pack, file) {
  const path = `${ROOT}/${pack.identifier}/${file}`;
  if (Capacitor.isNativePlatform()) {
    const { uri } = await Filesystem.getUri({ path, directory: DIR });
    return Capacitor.convertFileSrc(uri) + `?v=${pack.version}`;
  }
  if (!urlCache.has(path)) {
    const r = await Filesystem.readFile({ path, directory: DIR });
    urlCache.set(path, `data:image/${file.endsWith('.png') ? 'png' : 'webp'};base64,${r.data}`);
  }
  return urlCache.get(path);
}

// ---------- WhatsApp ----------
export const isNative = () => Capacitor.isNativePlatform();

export async function waStatus(pack) {
  if (!isNative()) return { whatsapp: false, added: false };
  try { return await WhatsApp.status(pack ? { id: pack.identifier } : {}); }
  catch { return { whatsapp: false, added: false }; }
}

export async function addToWhatsApp(pack) {
  if (!isNative()) throw new Error('Solo funciona en la app de Android');
  if (pack.stickers.length < MIN_STICKERS) throw new Error(`WhatsApp pide al menos ${MIN_STICKERS} stickers por pack`);
  return WhatsApp.addPack({ id: pack.identifier, name: pack.name });
}
