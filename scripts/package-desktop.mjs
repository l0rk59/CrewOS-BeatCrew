// Packages the desktop app with electron-builder.
// Usage: node scripts/package-desktop.mjs [win|linux|mac]  (after `npm run build`)
import { cp, rm, access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
// rcedit (icon and version info in the .exe) needs Windows or Wine
const editExe = process.platform === 'win32' || process.env.BEATCREW_EDIT_EXE === '1';

// Signature Windows (point 8) : certificat de Lorenzo via variables
// d'environnement (WIN_CSC_LINK = chemin ou URL du .pfx, WIN_CSC_KEY_PASSWORD),
// jamais dans le dépôt. Sans certificat : build non signé dit franchement,
// SmartScreen avertira « éditeur inconnu » mais l'app fonctionne.
const winCert = process.env.WIN_CSC_LINK || process.env.CSC_LINK;
const winCertPassword = process.env.WIN_CSC_KEY_PASSWORD || process.env.CSC_KEY_PASSWORD;
if (!winCert) {
  console.log('CrewOS BeatCrew : signature Windows NON configurée (WIN_CSC_LINK absent) — installateur non signé. Voir docs/PUBLICATION.md.');
}
// Publication/mises à jour : manifeste latest.json généré par
// scripts/release-manifest.mjs et lu par l'app (src/platform/update.ts).
const updateUrl = process.env.CREWOS_UPDATE_URL;

const config = {
  appId: 'fr.lorenzo.crewosbeatcrew',
  productName: 'CrewOS BeatCrew',
  copyright: 'CrewOS BeatCrew',
  electronVersion,
  directories: { app, output: join(root, 'release'), buildResources: join(root, 'build') },
  files: ['**/*'],
  asar: true,
  win: {
    // the NSIS installer builds its uninstaller by running itself: Windows (or Wine) only
    target: process.platform === 'win32' || process.env.BEATCREW_NSIS === '1'
      ? [{ target: 'nsis', arch: ['x64'] }, { target: 'portable', arch: ['x64'] }]
      : [{ target: 'portable', arch: ['x64'] }, { target: 'zip', arch: ['x64'] }],
    icon: join(root, 'build', 'icon.png'),
    // Avec certificat, l'exe est signé + métadonnées éditées (rcedit).
    signAndEditExecutable: editExe || !!winCert,
    publisherName: 'Lorenzo',
    ...(winCert ? { certificateFile: winCert, certificatePassword: winCertPassword } : {}),
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    // Paquet différentiel : mises à jour plus légères quand le manifeste
    // de release le permet (génère le .blockmap à côté de l'installateur).
    differentialPackage: true,
    artifactName: 'CrewOS-BeatCrew-Setup-${version}.exe',
    shortcutName: 'CrewOS BeatCrew',
  },
  portable: { artifactName: 'CrewOS-BeatCrew-${version}-portable.exe' },
  ...(updateUrl ? { publish: [{ provider: 'generic', url: updateUrl }] } : {}),
  linux: { target: [{ target: 'AppImage', arch: ['x64'] }], category: 'Audio', icon: join(root, 'build', 'icon.png'), artifactName: 'CrewOS-BeatCrew-${version}.AppImage' },
  mac: { target: [{ target: 'dmg' }], category: 'public.app-category.music', icon: join(root, 'build', 'icon.png'), artifactName: 'CrewOS-BeatCrew-${version}.dmg' },
};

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
