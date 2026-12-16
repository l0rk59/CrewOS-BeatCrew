// Scan secrets avant push : fichiers sensibles + motifs évidents.
// Ne remplace pas un scanner dédié, mais bloque les accidents fréquents.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
const badName = /(^|\/)(\.env($|\.)|.*\.(pem|key|p12|pfx|keystore|jks)$)/i;
const patterns = [
  /sk-ant-[A-Za-z0-9_-]{20,}/, /sk-[A-Za-z0-9]{32,}/, /ghp_[A-Za-z0-9]{30,}/,
  /github_pat_[A-Za-z0-9_]{30,}/, /AKIA[0-9A-Z]{16}/, /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
];
let fail = false;
for (const f of files) {
  if (badName.test(f)) { console.error(`Fichier sensible suivi par git: ${f}`); fail = true; continue; }
  if (!/\.(ts|tsx|js|jsx|mjs|cjs|json|md|yml|yaml|xml|gradle|properties|txt)$/.test(f)) continue;
  let text = '';
  try { text = readFileSync(f, 'utf8'); } catch { continue; }
  for (const p of patterns) if (p.test(text)) { console.error(`Motif secret possible dans ${f}: ${p}`); fail = true; }
}
if (fail) process.exit(1);
console.log(`Secret scan OK (${files.length} fichiers suivis).`);
