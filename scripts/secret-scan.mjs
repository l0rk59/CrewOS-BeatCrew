// Scan secrets avant push : fichiers sensibles + motifs évidents.
// Ne remplace pas un scanner dédié, mais bloque les accidents fréquents.
// Vague 2 : inclut aussi les fichiers non suivis non ignorés (un nouveau
// fichier avec une clé collée dedans échappait au scan avant `git add`),
// et les formats de clés des fournisseurs gratuits utilisés par l'app
// (Google, Hugging Face, Groq, OpenRouter, xAI, Slack, GitLab, npm).
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
const listed = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard'],
  { encoding: 'utf8' },
).trim().split('\n').filter(Boolean);
const files = [...new Set(listed)];
const badName = /(^|\/)(\.env($|\.(?!example$))|.*\.(pem|key|p12|pfx|keystore|jks|mobileprovision|provisionprofile)|key\.properties|google-services\.json|GoogleService-Info\.plist)$/i;
const patterns = [
  /sk-ant-[A-Za-z0-9_-]{20,}/, /sk-or-[A-Za-z0-9_-]{20,}/, /sk-[A-Za-z0-9]{32,}/,
  /ghp_[A-Za-z0-9]{30,}/, /github_pat_[A-Za-z0-9_]{30,}/, /glpat-[A-Za-z0-9_-]{20,}/,
  /AKIA[0-9A-Z]{16}/, /AIza[0-9A-Za-z_-]{30,}/, /hf_[A-Za-z0-9]{30,}/,
  /gsk_[A-Za-z0-9]{30,}/, /xai-[A-Za-z0-9]{30,}/, /xox[baprs]-[A-Za-z0-9-]{20,}/,
  /npm_[A-Za-z0-9]{30,}/,
  /sk-proj-[A-Za-z0-9_-]{30,}/, /sk_(live|test)_[A-Za-z0-9]{24,}/,
  /SG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/,
  /[0-9]{8,10}:AA[A-Za-z0-9_-]{30,}/, // bot Telegram
  /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/, // JWT signé
  /Bearer\s+[A-Za-z0-9._~+/=-]{32,}/,
  /(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*['"][A-Za-z0-9._~+/=-]{24,}['"]/i,
  /-----BEGIN (RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/,
];
let fail = false;
let scanned = 0;
for (const f of files) {
  if (badName.test(f)) { console.error(`Fichier sensible présent dans l'arbre : ${f}`); fail = true; continue; }
  if (!/\.(ts|tsx|js|jsx|mjs|cjs|json|md|yml|yaml|xml|gradle|properties|txt|html|css|svg|sh|java|kt|plist|toml|ini|cfg)$/.test(f)) continue;
  let text;
  try {
    if (statSync(f).size > 4 * 1024 * 1024) continue;
    text = readFileSync(f, 'utf8');
  } catch { continue; }
  scanned++;
  // Ligne par ligne : un exemple étiqueté comme tel n'est pas un secret,
  // et le motif générique d'affectation ne s'applique pas aux fixtures
  // de test (les motifs fournisseurs, eux, s'appliquent partout).
  const isTest = /\.test\.(ts|tsx|js|mjs)$/.test(f);
  for (const line of text.split('\n')) {
    if (/exemple|example|fake|fixture/i.test(line)) continue;
    for (const p of patterns) {
      if (isTest && p.source.includes('api[_-]?key')) continue;
      if (p.test(line)) { console.error(`Motif secret possible dans ${f} : ${p}`); fail = true; }
    }
  }
}
if (fail) process.exit(1);
console.log(`Secret scan OK (${scanned} fichiers scannés, suivis + non suivis non ignorés).`);
