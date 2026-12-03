// Empaqueta src/ → www/app.js e inyecta la versión real.
// En GitHub Actions: "3.0.<número de build>" (igual que el APK y la release). En local: "3.0.dev".
import { build } from 'esbuild';
import fs from 'node:fs';

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const [major, minor] = pkg.version.split('.');
const run = process.env.GITHUB_RUN_NUMBER || 'dev';
const version = `${major}.${minor}.${run}`;

await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'esm',
  target: 'chrome100',
  outfile: 'www/app.js',
  define: { __APP_VERSION__: JSON.stringify(version) },
  logLevel: 'warning',
});
console.log('app.js listo · versión', version);
