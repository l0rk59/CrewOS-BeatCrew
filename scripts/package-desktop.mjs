// Packages the desktop app with electron-builder.
// Usage: node scripts/package-desktop.mjs [win|linux|mac]  (after `npm run build`)
import { cp, rm, access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDesktopConfig } from './desktop-config.mjs';

const require = createRequire(import.meta.url);
const builder = require('electron-builder');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = join(root, 'electron', 'app');
const target = process.argv[2] ?? 'win';

await access(join(root, 'dist', 'index.html')).catch(() => {
  throw new Error('Run `npm run build` first.');
});
await rm(join(app, 'dist'), { recursive: true, force: true });
await cp(join(root, 'dist'), join(app, 'dist'), { recursive: true });
await cp(join(root, 'build', 'icon.png'), join(app, 'icon.png'));

const electronVersion = require('electron/package.json').version;
const version = require(join(app, 'package.json')).version;
// Signature Windows (point 8) : certificat via WIN_CSC_LINK, jamais dans
// le dépôt. Sans certificat : build non signé dit franchement.
if (!process.env.WIN_CSC_LINK && !process.env.CSC_LINK) {
  console.log('CrewOS BeatCrew : signature Windows NON configurée (WIN_CSC_LINK absent) — installateur non signé. Voir docs/PUBLICATION.md.');
}
const config = buildDesktopConfig({ root, app, electronVersion, platform: process.platform, env: process.env });

// Garde-fou CI Windows (run #14) : @huggingface/transformers ne doit
// jamais revenir en dépendance de production. Il n'est importé que par
// le worker renderer (src/localai/worker.ts) et Vite le bundle déjà
// (chunk worker + ort-wasm ~27 Mo dans dist) ; en production,
// electron-builder collecte ses dépendances Node (onnxruntime-node,
// stubbé par overrides, absent de node_modules en CI Windows) et le
// packaging meurt sur « production dependency not found ».
const rootPkg = require(join(root, 'package.json'));
if (rootPkg.dependencies?.['@huggingface/transformers']) {
  const msg = '@huggingface/transformers est en dependencies : le déplacer en devDependencies (bundlé par Vite, sinon electron-builder cherche onnxruntime-node et le job windows échoue).';
  console.error(`::error title=package-desktop::${msg}`);
  throw new Error(msg);
}

const platform = target === 'linux' ? builder.Platform.LINUX : target === 'mac' ? builder.Platform.MAC : builder.Platform.WINDOWS;
let out;
try {
  out = await builder.build({ targets: platform.createTarget(), config, publish: 'never' });
} catch (err) {
  // Annotation GitHub Actions lisible sans ouvrir les logs (le job
  // windows du run #14 n'affichait que « exit code 1 »).
  const detail = String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 900);
  console.error(`::error title=package-desktop (${target})::electron-builder a échoué : ${detail}`);
  throw err;
}
console.log(`CrewOS BeatCrew ${version}:`);
for (const f of out) console.log(`  ${f}`);
