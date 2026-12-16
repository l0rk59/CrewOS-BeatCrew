# Architecture CrewOS

## Principe

Phase 1 : **une coquille commune** (Hub + navigation) et un **noyau partagé**
typé. Chaque module est un dossier `src/apps/*` qui ne parle qu'au noyau via
des actions. Demain, un module pourra devenir une appli autonome : même
schéma de données, transport différent (CrewLink / synchro LAN).

```
src/
  core/
    types.ts       modèle de données partagé (IDs stables, provenance, timestamps)
    workspace.ts   état initial, reducer, actions cross-app, recherche, bundle
    store.tsx      contexte React + persistance localStorage
    audio.ts       WebAudio : lecture, synthèse démo, analyse, BPM expérimental
    idb.ts         blobs audio IndexedDB
    agents.ts      roster des 12 agents + moteur rule-based + interface AgentEngine
    ai.ts          AI Gateway : fournisseurs, politique hybride, client OpenAI-compatible
    aiStore.tsx    réglages IA + clés (hors workspace !)
    crewlink.ts    protocole CrewLink v1 + import .beatcrew
  apps/            un fichier par module (Hub, SampleVault, …)
  App.tsx          coquille + registre de navigation
electron/          processus principal Windows (contextIsolation, sandbox)
capacitor.config.json  configuration Android
```

## Modèle de données

Un seul `WorkspaceState` versionné : `samples, ideas, notes, tasks, releases,
files, inbox, activity, relations, ear, learning`. Chaque entité porte `id`,
`sourceApp`, `createdAt`, `updatedAt`. Les `relations` rendent les liens
cross-app visibles et navigables. Les blobs audio (samples importés,
enregistrements) vivent en **IndexedDB**, jamais dans le JSON du workspace.

## Actions cross-app

Le reducer (`workspace.ts`) est pur et testé. Les actions `cross/*` sont le
bus de l'écosystème : `sampleToIdea`, `sendToAgent`, `sendToMind`,
`ideaToNote`, `ideaToRelease`, `taskToMind`, `taskToIdea`. Chacune crée
l'objet cible, la relation, un message d'inbox et une entrée d'activité.

## Persistance et sécurité des données

- Workspace : `localStorage` (validé au chargement par le même validateur
  strict que l'import de bundle ; état corrompu → démo).
- Audio : IndexedDB.
- Réglages IA : `localStorage` séparé ; clés API : `sessionStorage` par
  défaut. **Rien de tout cela n'entre dans les exports** (bundle, CrewLink,
  dataset) — et les validateurs d'import rejettent tout champ ressemblant à
  un secret.
- Imports (bundle, CrewLink, .beatcrew) : validation de schéma, plafonds de
  taille/nombre, fusion par `updatedAt` avec rapport, jamais d'écrasement
  silencieux.

## Audio : honnêteté technique

- Waveform/peaks, durée, niveau RMS : mesurés via WebAudio.
- BPM : heuristique d'onsets (autocorrélation), **étiquetée « estimé ⚠ »**,
  corrigeable ; la correction alimente l'apprentissage.
- Tonalité : **manuelle** — aucune détection prétendue.
- Samples de démo : synthétisés en direct (kick, snare, hat, clap, basse,
  pad, arpège, pluck), jouables sans aucun fichier.

## Packaging

- Web : Vite, `base: './'` pour fonctionner en `file://` (Electron) et en
  WebView locale (Capacitor).
- Windows : Electron + electron-builder (config NSIS dans `package.json`).
- Android : Capacitor (`appId fr.lorenzo.crewos`, `webDir dist`).
- Non produits dans la VM de développement : installateur Windows et APK
  (voir DELIVERY.md). Les scripts sont prêts pour un PC Windows / Android
  Studio.

## Extension phases 2–5
Collections typées `ModuleRecord` par module, navigation par familles, recherche globale, inbox/activité, actions agent/MindCrew/BeatCrew. AgentOS ajoute mémoire partagée, permissions d’outils, missions bornées, débat, audit, proactivité et rollback snapshot.
