#!/usr/bin/env node
// Génère latest.json, le manifeste de mise à jour lu par l'app
// (src/platform/update.ts) : version, notes, artefacts avec SHA-256 et
// taille. À joindre à la release GitHub avec les binaires signés.
//
// Usage :
//   node scripts/release-manifest.mjs [--notes "…"] [--base-url https://github.com/l0rk59/CrewOS-BeatCrew/releases/download/v1.0.0]
// Cherche les artefacts dans release/ (Windows/Linux/mac) et
// android/app/build/outputs/ (APK/AAB). Écrit latest.json à la racine
// (ou --out chemin). Refuse de générer un manifeste sans aucun artefact.
import { createHash } from 'node:crypto';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const version = pkg.version;
const baseUrl = (argValue('--base-url')
  ?? `https://github.com/l0rk59/CrewOS-BeatCrew/releases/download/v${version}`).replace(/\/+$/, '');
const notes = argValue('--notes') ?? '';
const out = argValue('--out') ?? join(root, 'latest.json');

async function findFiles(dir, depth = 0) {
  if (depth > 4) return [];
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return []; }
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await findFiles(full, depth + 1));
    else files.push(full);
  }
  return files;
}

const candidates = [
  ...await findFiles(join(root, 'release')),
  ...await findFiles(join(root, 'android/app/build/outputs')),
];
const pick = (pattern) => candidates
  .filter((f) => pattern.test(basename(f)))
  .sort((a, b) => basename(b).localeCompare(basename(a)))[0];

const wanted = {
  windows: pick(/Setup.*\.exe$/i),
  android: pick(/\.apk$/i),
  linux: pick(/\.AppImage$/i),
  mac: pick(/\.dmg$/i),
};

const artifacts = {};
for (const [platform, file] of Object.entries(wanted)) {
  if (!file) continue;
  const bytes = await readFile(file);
  const info = await stat(file);
  artifacts[platform] = {
    url: `${baseUrl}/${encodeURIComponent(basename(file))}`,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: info.size,
    fileName: basename(file),
  };
  console.log(`${platform} : ${basename(file)} (${Math.round(info.size / 1024 / 1024)} Mo, sha256 ${artifacts[platform].sha256.slice(0, 12)}…)`);
}
if (!Object.keys(artifacts).length) {
  console.error('Aucun artefact trouvé (release/ et android/app/build/outputs/ vides) : manifeste refusé. Construis d’abord les binaires signés.');
  process.exit(1);
}
const manifest = {
  format: 'crewos-update',
  version,
  releasedAt: new Date().toISOString(),
  notes,
  artifacts,
};
await writeFile(out, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Manifeste écrit : ${out} (version ${version}, ${Object.keys(artifacts).length} artefact(s)).`);
console.log('À joindre à la release GitHub avec les binaires : l’app le lira à …/releases/latest/download/latest.json');
