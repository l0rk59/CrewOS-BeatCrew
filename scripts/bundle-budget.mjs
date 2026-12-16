// Budget bundle avant push : l'entrée doit rester légère pour Xiaomi/PC faible.
// Les gros modules (studio, CrewOS, SDK, lamejs) vivent en chunks paresseux.
//
// Ratchet vague 2 (2026-12-16) : l'ancien plafond (650 Ko / gzip 230 Ko)
// laissait l'entrée regrossir de 70 % sans alerte — c'est exactement ce qui
// s'est passé entre le round 3 (362 Ko) et la vague 1 (391 Ko). Après le
// split lazy de la persistance CrewOS, l'entrée mesure ~387 Ko / gzip
// ~125 Ko ; les plafonds ci-dessous gardent ~8 % de marge pour du vrai
// code d'entrée, et tout dépassement doit se justifier par un nouveau
// split, pas par un relèvement silencieux.
//
// Vague 4 : le budget couvre aussi le GRAPHE INITIAL (entrée + imports
// statiques transitifs + CSS d'entrée + modulepreload de index.html —
// ce que le premier écran télécharge vraiment, pas seulement le chunk
// index) et le TOTAL JS+CSS de dist/assets (ce que l'APK/installateur
// embarque). Un split qui déplace du poids de l'entrée vers un import
// statique ne peut plus contourner le budget.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { basename, join } from 'node:path';

const dist = join(process.cwd(), 'dist');
const assets = join(dist, 'assets');
if (!existsSync(assets)) { console.error('dist/assets introuvable : lance npm run build avant.'); process.exit(1); }
const files = readdirSync(assets).filter((f) => /\.(js|css)$/.test(f));
const rows = files.map((f) => {
  const buf = readFileSync(join(assets, f));
  return { f, bytes: statSync(join(assets, f)).size, gzip: gzipSync(buf).length, text: f.endsWith('.js') ? buf.toString('utf8') : '' };
}).sort((a, b) => b.bytes - a.bytes);
for (const r of rows.slice(0, 12)) console.log(`${r.f}\t${Math.round(r.bytes / 1024)} Ko\tgzip ${Math.round(r.gzip / 1024)} Ko`);

const byName = new Map(rows.map((r) => [r.f, r]));
const entry = rows.find((r) => /^index-.*\.js$/.test(r.f));
if (!entry) { console.error('Chunk entrée introuvable : lance npm run build avant.'); process.exit(1); }

// Graphe initial : fermeture des imports statiques depuis l'entrée
// (import ... from "./x.js" / import "./x.js"), hors import() dynamique,
// + assets référencés par index.html (script, CSS, modulepreload).
const initial = new Set([entry.f]);
const queue = [entry.f];
const staticImport = /(?:^|[;\n])\s*import\s*(?:[^('"]*?\sfrom\s*)?["']\.\/([^"']+\.js)["']/g;
while (queue.length) {
  const current = byName.get(queue.pop());
  if (!current) continue;
  for (const match of current.text.matchAll(staticImport)) {
    const name = basename(match[1]);
    if (byName.has(name) && !initial.has(name)) { initial.add(name); queue.push(name); }
  }
}
const indexHtml = existsSync(join(dist, 'index.html')) ? readFileSync(join(dist, 'index.html'), 'utf8') : '';
for (const match of indexHtml.matchAll(/(?:src|href)="\.\/assets\/([^"]+\.(?:js|css))"/g)) {
  if (byName.has(match[1])) initial.add(match[1]);
}
const sum = (list) => list.reduce(
  (acc, r) => ({ bytes: acc.bytes + r.bytes, gzip: acc.gzip + r.gzip }),
  { bytes: 0, gzip: 0 },
);
const initialRows = rows.filter((r) => initial.has(r.f));
const initialTotal = sum(initialRows);
const grandTotal = sum(rows);
console.log(`Graphe initial (${initialRows.length} fichiers) : ${Math.round(initialTotal.bytes / 1024)} Ko, gzip ${Math.round(initialTotal.gzip / 1024)} Ko — ${initialRows.map((r) => r.f).join(', ')}`);
console.log(`Total JS+CSS (${rows.length} fichiers) : ${Math.round(grandTotal.bytes / 1024)} Ko, gzip ${Math.round(grandTotal.gzip / 1024)} Ko.`);

const ENTRY_MAX = 420_000, ENTRY_GZIP_MAX = 140_000, ANY_MAX = 550_000, ENTRY_CSS_MAX = 90_000;
// Plafonds vague 4, mesurés sur le build du 2026-12-16 : graphe initial
// 441 Ko / gzip 138 Ko, total 2 662 Ko / gzip 819 Ko (voir README).
// ~10 % de marge, ratchet ensuite.
// Vague 6 (2026-12-16) : graphe initial 490 -> 500 Ko, mesuré 494 Ko /
// gzip 144 Ko. Justifié par le modèle initial incompressible (piste
// audio/voix, routage, cartes tempo/signature, automation master dans
// la normalisation/migration du projet restauré au boot) ; toutes les
// surfaces lourdes restent paresseuses (Vague6Panel ~42 Ko, voix/FLAC/
// import MIDI en chunks lazy). Gzip initial inchangé sous le plafond.
const INITIAL_MAX = 500_000, INITIAL_GZIP_MAX = 155_000;
// Vague 5 (2026-12-16) : total gzip 910 → 945 Ko, justifié par du code
// fonctionnel réel en chunks paresseux (exécuteurs modules ~49 Ko,
// ResourceHunter, crew/autonomie sources uniques, cloud auto,
// microtons) ; graphe initial inchangé (472 Ko / gzip 141 Ko mesurés),
// entrée inchangée. Ratchet ensuite : tout nouveau dépassement doit
// d'abord chercher un split ou une suppression.
// Vague 6 : total 2 950 -> 3 010 Ko, gzip 945 -> 965 Ko, mesurés
// 2 989 Ko / gzip 954 Ko. Justifié par du code fonctionnel réel en
// chunks paresseux : piste audio/voix + DSP voix locale, import MIDI,
// routage/gel, encodeur FLAC/Ogg FLAC, presets loudness,
// audio-to-MIDI et leurs surfaces UI. Aucune dépendance ajoutée.
// Ratchet ensuite.
// Vécu réel (2026-12-16 soir) : total 3 010 -> 3 030 Ko, mesuré
// 3 017 Ko / gzip 941 Ko. Justifié par les panneaux packs de contenu
// et IA locale (catalogue, téléchargeur, sonde) en chunks paresseux ;
// graphe initial et entrée inchangés sous leurs plafonds.
const TOTAL_MAX = 3_030_000, TOTAL_GZIP_MAX = 965_000;
let fail = false;
const check = (label, value, max, hint) => {
  if (value > max) { console.error(`${label} trop lourd : ${value} > ${max}. ${hint}`); fail = true; }
};
check('Entrée', entry.bytes, ENTRY_MAX, 'Split lazy requis avant de relever le plafond.');
check('Entrée gzip', entry.gzip, ENTRY_GZIP_MAX, 'Split lazy requis avant de relever le plafond.');
check('Graphe initial', initialTotal.bytes, INITIAL_MAX, 'Un import statique a grossi le premier écran : repasser en lazy.');
check('Graphe initial gzip', initialTotal.gzip, INITIAL_GZIP_MAX, 'Un import statique a grossi le premier écran : repasser en lazy.');
check('Total JS+CSS', grandTotal.bytes, TOTAL_MAX, 'Le poids embarqué (APK/installateur) dérive : auditer les chunks paresseux.');
check('Total JS+CSS gzip', grandTotal.gzip, TOTAL_GZIP_MAX, 'Le poids embarqué (APK/installateur) dérive : auditer les chunks paresseux.');
for (const r of rows) if (r.bytes > ANY_MAX) { console.error(`Chunk trop lourd : ${r.f} ${r.bytes} > ${ANY_MAX}`); fail = true; }
for (const r of rows.filter((x) => /^index-.*\.css$/.test(x.f))) {
  console.log(`${r.f}\t${Math.round(r.bytes / 1024)} Ko (CSS entrée)`);
  check('CSS d’entrée', r.bytes, ENTRY_CSS_MAX, 'Split CSS requis.');
}
if (fail) process.exit(1);
console.log(`Budget OK : entrée ${Math.round(entry.bytes / 1024)} Ko (gzip ${Math.round(entry.gzip / 1024)} Ko), graphe initial ${Math.round(initialTotal.bytes / 1024)} Ko (gzip ${Math.round(initialTotal.gzip / 1024)} Ko), total ${Math.round(grandTotal.bytes / 1024)} Ko (gzip ${Math.round(grandTotal.gzip / 1024)} Ko).`);
