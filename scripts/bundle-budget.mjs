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
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
const assets = join(process.cwd(), 'dist', 'assets');
const files = readdirSync(assets).filter((f) => f.endsWith('.js'));
const rows = files.map((f) => {
  const buf = readFileSync(join(assets, f));
  return { f, bytes: statSync(join(assets, f)).size, gzip: gzipSync(buf).length };
}).sort((a, b) => b.bytes - a.bytes);
for (const r of rows.slice(0, 12)) console.log(`${r.f}\t${Math.round(r.bytes / 1024)} Ko\tgzip ${Math.round(r.gzip / 1024)} Ko`);
const entry = rows.find((r) => /^index-.*\.js$/.test(r.f));
if (!entry) { console.error('Chunk entrée introuvable : lance npm run build avant.'); process.exit(1); }
const ENTRY_MAX = 420_000, ENTRY_GZIP_MAX = 140_000, ANY_MAX = 550_000, ENTRY_CSS_MAX = 90_000;
let fail = false;
if (entry.bytes > ENTRY_MAX) { console.error(`Entrée trop lourde : ${entry.bytes} > ${ENTRY_MAX}. Split lazy requis avant de relever le plafond.`); fail = true; }
if (entry.gzip > ENTRY_GZIP_MAX) { console.error(`Entrée gzip trop lourde : ${entry.gzip} > ${ENTRY_GZIP_MAX}. Split lazy requis avant de relever le plafond.`); fail = true; }
for (const r of rows) if (r.bytes > ANY_MAX) { console.error(`Chunk trop lourd : ${r.f} ${r.bytes} > ${ANY_MAX}`); fail = true; }
const entryCss = readdirSync(assets).filter((f) => /^index-.*\.css$/.test(f));
for (const f of entryCss) {
  const bytes = statSync(join(assets, f)).size;
  console.log(`${f}\t${Math.round(bytes / 1024)} Ko (CSS entrée)`);
  if (bytes > ENTRY_CSS_MAX) { console.error(`CSS d'entrée trop lourd : ${f} ${bytes} > ${ENTRY_CSS_MAX}`); fail = true; }
}
if (fail) process.exit(1);
console.log(`Budget OK : entrée ${Math.round(entry.bytes / 1024)} Ko, gzip ${Math.round(entry.gzip / 1024)} Ko.`);
