// Configuration ESLint (flat config) de BeatCrew.
//
// Règles : recommandations ESLint + typescript-eslint (sans analyse de types :
// le typecheck strict de `npm run typecheck` couvre déjà ce terrain, et
// l'analyse de types rendrait le lint très lent), plus react-hooks pour
// l'interface. Chaque écart par rapport aux recommandations est documenté
// ci-dessous, règle par règle.
//
// Note TypeScript : typescript-eslint ne sait pas encore lire l'API de
// TypeScript 7 (le compilateur natif n'en expose pas). package.json installe
// donc les deux côte à côte, comme le recommande l'équipe TypeScript :
// `typescript` est l'alias de @typescript/typescript6 (API 6.0, pour ESLint)
// et `@typescript/native` est TypeScript 7, dont le binaire `tsc` reste
// celui du typecheck. À retirer quand typescript-eslint supportera TS 7.1+.
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['dist/**', 'coverage/**', 'node_modules/**', 'android/**', 'release/**', 'e2e/out/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Les variables préfixées par « _ » sont volontairement inutilisées
      // (ex. reste de déstructuration pour retirer un champ).
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      // Règle récente (ESLint 10) : elle signale des initialisations
      // défensives ensuite écrasées sur tous les chemins (scheduler, theory,
      // vite.config). Inoffensives ; en avertissement le temps de les
      // nettoyer sans mélanger ce chantier d'outillage aux correctifs métier.
      'no-useless-assignment': 'warn',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Les règles « React Compiler » de react-hooks 7 signalent des motifs
      // existants et fonctionnels (setState de synchronisation dans un
      // effet, ref mise à jour pendant le rendu, Date.now() dans un useMemo,
      // accumulateur local, mémoïsation manuelle). Le compilateur React
      // n'est pas utilisé par le build ; ces règles restent en avertissement
      // — visibles en CI, à traiter progressivement — plutôt que de bloquer
      // tout correctif sur une refonte de l'interface. rules-of-hooks et
      // exhaustive-deps gardent leur sévérité recommandée.
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
    },
  },
  {
    // Tests, scripts et e2e tournent sous Node ; les e2e et certains scripts
    // d'évaluation contiennent aussi des callbacks exécutés dans la page du
    // navigateur (page.evaluate), d'où les globals des deux mondes.
    files: [
      'tests/**/*.ts',
      'scripts/**/*.{ts,mjs}',
      'training/**/*.{ts,mjs}',
      'e2e/**/*.mjs',
      'vite.config.ts',
      'eslint.config.mjs',
    ],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
  },
  {
    // La coquille Electron et les stubs de dépendances (onnxruntime-node,
    // sharp : voir package.json overrides) sont en CommonJS.
    files: ['electron/**/*.cjs', 'tools/stubs/**/*.js'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
);
