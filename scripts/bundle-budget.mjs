// Budget bundle avant push : l'entrée doit rester légère pour Xiaomi/PC faible.
// Les gros modules (studio, CrewOS, SDK, lamejs) vivent en chunks paresseux.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
const assets = join(process.cwd(), 'dist', 'assets');
const files = readdirSync(assets).filter((f) => f.endsWith('.js'));
const rows = files.map((f) => {
  const buf = readFileSync(join(assets, f));
  return { f, bytes: statSync(join(assets, f)).size, gzip: gzipSync(buf).length };
}).sort((a, b) => b.bytes - a.bytes);
for (const r of rows.slice(0, 12)) console.log(`${r.f}\t${Math.round(r.bytes/1024)} Ko\tgzip ${Math.round(r.gzip/1024)} Ko`);
const entry = rows.find((r) => /^index-.*\.js$/.test(r.f));
if (!entry) { console.error('Chunk entrée introuvable : lance npm run build avant.'); process.exit(1); }
const ENTRY_MAX = 650_000, ENTRY_GZIP_MAX = 230_000, ANY_MAX = 900_000;
let fail = false;
if (entry.bytes > ENTRY_MAX) { console.error(`Entrée trop lourde: ${entry.bytes} > ${ENTRY_MAX}`); fail = true; }
if (entry.gzip > ENTRY_GZIP_MAX) { console.error(`Entrée gzip trop lourde: ${entry.gzip} > ${ENTRY_GZIP_MAX}`); fail = true; }
for (const r of rows) if (r.bytes > ANY_MAX) { console.error(`Chunk trop lourd: ${r.f} ${r.bytes} > ${ANY_MAX}`); fail = true; }
if (fail) process.exit(1);
console.log(`Budget OK : entrée ${Math.round(entry.bytes/1024)} Ko, gzip ${Math.round(entry.gzip/1024)} Ko.`);
