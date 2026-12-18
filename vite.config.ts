import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
process.env.VITE_APP_VERSION = pkg.version;

/**
 * Writes THIRD-PARTY-NOTICES.txt next to the app: the name, version, licence
 * and licence text of every package that ends up in the bundle (the app
 * shows it in Settings, as the MIT and BSD licences ask).
 */
function thirdPartyNotices(): Plugin {
  return {
    name: 'third-party-notices',
    apply: 'build',
    generateBundle() {
      const dirs = new Map<string, string>();
      for (const id of this.getModuleIds()) {
        const m = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(id.replace(/^\0/, ''));
        if (m && !dirs.has(m[1])) dirs.set(m[1], m[1]);
      }
      // Le sous-build worker (runtime ONNX, src/localai/worker.ts)
      // n'apparaît pas dans getModuleIds du build principal : ses
      // paquets sont ajoutés explicitement, licences lues dans
      // node_modules comme les autres.
      for (const name of [
        '@huggingface/transformers',
        '@huggingface/tokenizers',
        '@huggingface/jinja',
        'onnxruntime-web',
        'onnxruntime-common',
      ]) {
        const dir = fileURLToPath(new URL(`./node_modules/${name}`, import.meta.url));
        if (existsSync(join(dir, 'package.json'))) dirs.set(dir, dir);
      }
      const entries: string[] = [];
      let copyleft = false;
      for (const dir of [...dirs.keys()].sort()) {
        let info: { name?: string; version?: string; license?: string | { type?: string }; author?: string | { name?: string } };
        try {
          info = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
        } catch {
          continue;
        }
        const licence = typeof info.license === 'string' ? info.license : info.license?.type ?? 'voir le paquet';
        const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f));
        const text = file && existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8').trim() : '';
        // LGPL components (the LAME MP3 encoder): where their source is, and the licence texts in full
        const lgpl = /LGPL/i.test(licence);
        if (lgpl) copyleft = true;
        const repo = (info as { repository?: string | { url?: string } }).repository;
        const source = typeof repo === 'string' ? repo : repo?.url;
        const extra = lgpl
          ? `\nComposant sous LGPL, utilisé sans modification et chargé comme un fichier séparé (assets/lamejs-*.js), que l'on peut remplacer par une autre version. Code source : ${source?.replace(/^git\+/, '') ?? 'voir le paquet npm'} (version ${info.version}). LAME : https://lame.sourceforge.io. Les textes complets de la GNU LGPL 3.0 et de la GNU GPL 3.0 suivent à la fin de ce fichier.\n`
          : '';
        entries.push(`${info.name ?? dirname(dir)} ${info.version ?? ''} — ${licence}\n${text ? `\n${text}\n` : ''}${extra}`);
      }
      const texts = copyleft
        ? ['LGPL-3.0', 'GPL-3.0'].map((l) => `${'='.repeat(72)}\n${l}\n${'='.repeat(72)}\n\n${readFileSync(new URL(`./licenses/${l}.txt`, import.meta.url), 'utf8')}`).join('\n')
        : '';
      const text = `BeatCrew ${pkg.version} contient les bibliothèques suivantes, sous leurs licences.\n\n${entries.join('\n' + '-'.repeat(72) + '\n\n')}${texts ? `\n\n${texts}` : ''}`;
      this.emitFile({ type: 'asset', fileName: 'THIRD-PARTY-NOTICES.txt', source: text });
      // the same text as a script: a page loaded from file:// (Electron) cannot fetch a file
      this.emitFile({ type: 'asset', fileName: 'third-party-notices.js', source: `window.__beatcrewNotices = ${JSON.stringify(text)};\n` });
    },
  };
}

// base './' : the same build is loaded from file:// (Electron) and from
// https://localhost (Capacitor on Android). Les chunks paresseux (vues
// secondaires, crew Claude + SDK Anthropic + zod, JSON entraînés, lamejs)
// sont émis à côté du chunk d'entrée dans dist/assets/ et importés en
// chemin relatif : ils se chargent donc depuis les fichiers locaux, sans
// réseau, sur les deux plateformes (même mécanisme que lamejs, déjà livré
// ainsi).
export default defineConfig({
  base: './',
  plugins: [react(), thirdPartyNotices()],
  build: {
    target: 'es2022',
    // Mesuré le 2026-12-15 après le code-splitting (audit P2) : chunk
    // d'entrée 641 Ko (212 Ko gzip), SDK Anthropic 422 Ko, lamejs 162 Ko,
    // crew 141 Ko, grooves entraînés 114 Ko, vues 5 à 19 Ko. La limite est
    // juste au-dessus du plus gros chunk légitime : si elle se déclenche,
    // c'est qu'un chunk a regrossi, pas qu'il faut la relever en silence.
    chunkSizeWarningLimit: 1200,
    // Lot E marge bundle (2026-12-17) : lectures de propriétés et accès
    // aux globaux inconnus sans effet de bord — hypothèse standard
    // (webpack/terser), mesurée -1,4 Ko total / -0,6 Ko gzip. Aucun
    // plafond relevé pour autant.
    rolldownOptions: { treeshake: { propertyReadSideEffects: false, unknownGlobalSideEffects: false } },
  },
  test: {
    environment: 'node',
    // Lot fiab2 : parallélisme borné à la cause. Par défaut Vitest
    // lance autant de workers que de cœurs logiques ; sur une
    // machine à quota CPU inférieur (cellule 1,5 CPU / 4 cœurs
    // logiques, lots parallèles), les tests DSP lourds se disputent
    // le CPU et dépassent leurs timeouts muraux sans qu'aucune
    // assertion échoue (3 runs check:prepush : 3, 1 puis 3 échecs,
    // tous TestTimeoutError). Mesuré : défaut 18-23 min avec
    // échecs, maxWorkers=2 -> 1842/1842 verts en 8 min 34. Même
    // borne que test:coverage, qui la portait déjà pour la même
    // raison. Les timeouts et assertions ne sont pas relâchés.
    maxWorkers: 2,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      // Tout src/ compte, y compris l'interface et le moteur audio que les
      // tests unitaires n'atteignent pas encore : le chiffre doit rester
      // honnête, pas flatteur. Mesure du 2026-12-15, après les tests des
      // correctifs top 5 : lignes 62,5 %, instructions 61,1 %,
      // fonctions 45,3 %, branches 55,3 %. Les seuils
      // sont posés environ 2 points sous cette mesure et ne doivent monter
      // qu'avec de vrais tests (voir le rapport d'audit, T1). Le script
      // test:coverage limite les workers et relève le timeout par défaut :
      // sous instrumentation, les tests DSP lourds dépassent sinon leurs
      // délais sur une machine chargée.
      include: ['src/**/*.{ts,tsx}'],
      reporter: ['text', 'lcov', 'json-summary'],
      reportOnFailure: true,
      thresholds: {
        lines: 60,
        statements: 59,
        functions: 43,
        branches: 53,
      },
    },
  },
});
