# Stickers 🧩

App Android para crear stickers de WhatsApp a partir de fotos y vídeos, con recorte automático por IA y packs que se añaden a WhatsApp.

**v2:**
- Foto → recorte → borde + texto → WebP estático 512×512 ≤100 KB
- Vídeo → trozo de hasta 8 s → recorte fotograma a fotograma (opcional) → WebP animado ≤500 KB
- Packs (3–30 stickers, estáticos o animados) → «Añadir a WhatsApp»

**v3:** editor de recorte (tocar objetos para añadir, mantener para quitar, pincel, goma, lazo, deshacer), colores de borde y texto, selector de emojis.

## Cómo funciona

- **Recorte:** ML Kit Subject Segmentation de Google (nativo y rápido; Play Services descarga el modelo la primera vez). Plan B y modo navegador: [@imgly/background-removal](https://github.com/imgly/background-removal-js) en WebAssembly.
- **WebP animado:** cada fotograma se codifica como WebP normal y se empaquetan a mano en el contenedor RIFF animado (`src/webp.js`).
- **WhatsApp:** `StickerContentProvider` (nativo) sirve a WhatsApp los packs guardados en `files/packs/<id>/`; `WhatsAppPlugin` lanza el diálogo «Añadir pack».
- **App:** HTML/JS normal (`src/main.js` → `www/app.js` con esbuild) metido en Android con **Capacitor 9**.
- **APK:** lo compila GitHub Actions en cada push a `main` y lo publica en *Releases*.

```
src/main.js              ← interfaz y flujo
src/compose.js           ← dibuja el sticker (borde, texto)
src/segment.js           ← recorte y objetos por separado (ML Kit / IMG.LY)
src/editor.js            ← editor de recorte a mano
src/webp.js              ← WebP estático y animado
src/video.js             ← fotogramas de vídeo
src/packs.js             ← packs en el almacenamiento de la app
www/index.html, style.css
scripts/prepare-bg.mjs   ← modelo IMG.LY local para desarrollo (opcional)
android/app/src/main/java/com/alfredo/stickers/
    SegmenterPlugin.java, WhatsAppPlugin.java, StickerContentProvider.java
.github/workflows/       ← build del APK
```

## Puesta en marcha (una sola vez)

### 1. Repo en GitHub (público)
La librería de recorte es **AGPL-3.0**. Si repartes la app, el código tiene que estar disponible, así que el repo debe ser **público**. No pasa nada: no hay secretos en el código.

```bash
cd stickers
git init -b main
git add .
git commit -m "Stickers v1"
gh repo create stickers --public --source=. --push
```

### 2. Clave de firma (¡guárdala como oro!)
Siempre la misma clave. Si la pierdes, nadie podrá actualizar la app sin desinstalarla.

En Termux:
```bash
pkg install openjdk-21      # si no existe: openjdk-17
keytool -genkeypair -v -keystore ~/stickers.jks -alias stickers \
  -keyalg RSA -keysize 2048 -validity 10000
```
Te pedirá una contraseña y unos datos (nombre, etc.; da igual lo que pongas).

👉 Copia `stickers.jks` y la contraseña a un sitio seguro (gestor de contraseñas, USB…). **Nunca al repo.**

### 3. Secrets en GitHub
```bash
gh secret set KEYSTORE_BASE64 --body "$(base64 -w0 ~/stickers.jks)"
gh secret set KEY_ALIAS --body "stickers"
gh secret set KEYSTORE_PASSWORD     # te pide la contraseña
gh secret set KEY_PASSWORD          # la misma contraseña
```

### 4. Lanzar el build
Cualquier push a `main` lo lanza. Si no, ve a **Actions → Build APK → Run workflow**.
Tarda unos 5 minutos. El APK aparece en **Releases** (`stickers-v1.0.N.apk`).

## Instalar en el móvil (tú y tus amigos)
1. Abre `https://github.com/<tu-usuario>/stickers/releases/latest` y descarga el APK.
2. Android pedirá permiso para "instalar apps de origen desconocido" → permitir.
3. Para actualizar, instala el APK nuevo encima. Los datos se conservan porque la clave es la misma.

## Desarrollo en local (opcional)
Requiere Node 24.
```bash
npm ci
npm run build    # src/*.js → www/app.js
npm run serve    # http://localhost:8080 en el navegador
```
En el navegador, "Guardar" descarga el `.webp`; en la app abre el menú de compartir.

## Próximas ideas
- Zoom con dos dedos en el editor
- Stickers con sonido: cuando WhatsApp publique el formato para apps externas
