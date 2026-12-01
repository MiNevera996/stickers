// Copia el modelo de recorte (ISNet cuantizado, ~44 MB) y el runtime ONNX a www/bg/
// para que la app funcione sin internet y sin depender del CDN de IMG.LY.
import fs from 'node:fs';
import path from 'node:path';

const DATA = 'node_modules/@imgly/background-removal-data/dist/';
const ORT = 'node_modules/onnxruntime-web/dist/';
const OUT = 'www/bg/';

fs.mkdirSync(OUT, { recursive: true });

// 1) Modelo: en el paquete de datos viene troceado; lo juntamos en un solo archivo
const meta = JSON.parse(fs.readFileSync(DATA + 'resources.json', 'utf8'));
const small = meta['/models/small'];
if (!small) throw new Error('No encuentro /models/small en background-removal-data');
const parts = small.chunks.map(c => fs.readFileSync(DATA + c.hash));
fs.writeFileSync(OUT + 'isnet_quint8.onnx', Buffer.concat(parts));

// 2) Runtime ONNX (misma versión que usa la librería)
for (const f of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) {
  fs.copyFileSync(ORT + f, OUT + f);
}

// 3) Índice que la librería lee para saber dónde está cada cosa
const entry = (name, mime) => {
  const size = fs.statSync(OUT + name).size;
  return { size, mime, chunks: [{ name, offsets: [0, size] }] };
};
const resources = {
  '/models/isnet_quint8': entry('isnet_quint8.onnx', 'application/octet-stream'),
  '/onnxruntime-web/ort-wasm-simd-threaded.wasm': entry('ort-wasm-simd-threaded.wasm', 'application/wasm'),
  '/onnxruntime-web/ort-wasm-simd-threaded.mjs': entry('ort-wasm-simd-threaded.mjs', 'text/javascript'),
};
if (resources['/models/isnet_quint8'].size !== small.size) throw new Error('Tamaño del modelo incorrecto');
fs.writeFileSync(OUT + 'resources.json', JSON.stringify(resources, null, 1));
console.log('bg listo en', path.resolve(OUT));
