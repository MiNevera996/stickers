# Stickers 🧩

App Android para crear stickers de WhatsApp a partir de fotos, con recorte automático por IA. El recorte funciona sin internet porque el modelo va dentro del APK.

**v1:** foto → recorte automático → borde blanco + texto → WebP 512×512 de ≤100 KB → compartir.

## Cómo funciona

- **Recorte:** [@imgly/background-removal](https://github.com/imgly/background-removal-js) con el modelo ISNet cuantizado (~44 MB) sobre ONNX Runtime en WebAssembly. Todo se calcula en el móvil.
- **App:** HTML/JS normal (`src/main.js` → `www/app.js` con esbuild) metido en Android con **Capacitor 9**.
- **APK:** lo compila GitHub Actions en cada push a `main` y lo publica en *Releases*.

```
src/main.js              ← lógica del editor (aquí se programa)
www/index.html, style.css
scripts/prepare-bg.mjs   ← copia modelo + runtime a www/bg (no se sube al repo)
android/                 ← proyecto nativo (Capacitor)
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
npm run bg       # modelo a www/bg (solo la primera vez)
npm run build    # src/main.js → www/app.js
npm run serve    # http://localhost:8080 en el navegador
```
En el navegador, "Guardar" descarga el `.webp`; en la app abre el menú de compartir.

## Próximas versiones
- v2: añadir a WhatsApp como pack (ContentProvider nativo), retocar la máscara a mano, varios packs
- v3: vídeo → sticker animado (≤500 KB)
