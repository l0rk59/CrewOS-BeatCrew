#!/usr/bin/env node
// État de la signature (point 8) : dit ce qui est configuré et ce qui
// manque, SANS jamais afficher une valeur de secret (présence seulement).
// Usage : node scripts/signing-check.mjs
import { access, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const present = (name) => (process.env[name] ? 'présent (valeur masquée)' : 'absent');

let keyProps = false;
try {
  const text = await readFile(join(root, 'android/key.properties'), 'utf8');
  keyProps = /storeFile\s*=\s*\S+/.test(text);
} catch { /* absent */ }
let keystoreFile = false;
const storePath = process.env.ANDROID_KEYSTORE_PATH;
if (storePath) {
  try { await access(storePath); keystoreFile = true; } catch { /* introuvable */ }
}

const androidReady = keyProps
  || (storePath && keystoreFile && process.env.ANDROID_KEYSTORE_PASSWORD
    && process.env.ANDROID_KEY_ALIAS && process.env.ANDROID_KEY_PASSWORD);
const windowsReady = !!(process.env.WIN_CSC_LINK || process.env.CSC_LINK);

console.log('Signature CrewOS BeatCrew — état (aucune valeur de secret affichée)');
console.log('');
console.log(`Android : ${androidReady ? '✅ configurée' : '❌ non configurée (build release non signé)'}`);
console.log(`  android/key.properties : ${keyProps ? 'présent avec storeFile' : 'absent ou incomplet'}`);
console.log(`  ANDROID_KEYSTORE_PATH : ${present('ANDROID_KEYSTORE_PATH')}${storePath ? (keystoreFile ? ', fichier trouvé' : ', fichier INTROUVABLE') : ''}`);
console.log(`  ANDROID_KEYSTORE_PASSWORD : ${present('ANDROID_KEYSTORE_PASSWORD')}`);
console.log(`  ANDROID_KEY_ALIAS : ${present('ANDROID_KEY_ALIAS')}`);
console.log(`  ANDROID_KEY_PASSWORD : ${present('ANDROID_KEY_PASSWORD')}`);
console.log('');
console.log(`Windows : ${windowsReady ? '✅ certificat configuré' : '❌ non configurée (installateur non signé, SmartScreen avertira)'}`);
console.log(`  WIN_CSC_LINK : ${present('WIN_CSC_LINK')}`);
console.log(`  WIN_CSC_KEY_PASSWORD : ${present('WIN_CSC_KEY_PASSWORD')}`);
console.log('');
console.log('Actions de Lorenzo : docs/PUBLICATION.md (créer le keystore, certificat Windows, secrets GitHub, première release).');
process.exit(androidReady && windowsReady ? 0 : 1);
