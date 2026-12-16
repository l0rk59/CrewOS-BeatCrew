# CrewOS 🎛️

Écosystème d'applications musicales interconnectées pour **Windows et Android**
(+ web), local-first, en français. Une coquille commune, un noyau partagé,
des modules qui échangent fichiers, idées, second cerveau et agents — et un
pont **CrewLink v1** vers **BeatCrew**.

## Modules

| Module | Rôle |
|---|---|
| 🎛️ **Hub** | Vue d'ensemble, recherche globale, inbox cross-app, activité partagée |
| 🎚️ **SampleVault** | Banque de sons : import audio, waveform, BPM (estimé ⚠/manuel), tonalité, tags, favoris, suggestions étiquetées, samples de démo synthétisés |
| 💡 **IdeaCatcher** | Idées : accords, tap tempo, enregistrement micro, samples rattachés |
| 🧠 **MindCrew** | Second cerveau : notes, tags, `[[liens]]`, backlinks, mini-graphe |
| 🤖 **AgentHub** | 12 agents musicaux, contexte partagé, moteur affiché, feedback |
| 🚀 **ReleaseDeck** | Releases : checklist, progression, dates, plateformes |
| 👂 **EarLab** | Quiz d'intervalles adaptatif selon tes erreurs |
| 🔗 **SyncBridge** | Fichiers partagés, bundle workspace, **BeatCrew Bridge (CrewLink)** |
| ✨ **Intelligence** | AI Gateway : IA gratuites locales/cloud, **mode hybride par défaut** |

## Interconnexions (le cœur du produit)

- Sample → idée / agent / MindCrew / **BeatCrew** (export CrewLink ciblé)
- Idée → note / release / tâche agent / BeatCrew
- Réponse d'agent → MindCrew / idée / BeatCrew, avec feedback 👍/👎
- Journal d'activité commun, inbox cross-app, relations visibles entre objets
- Goût et feedback partagés avec BeatCrew via CrewLink

## Démarrage

```bash
npm install
npm run dev        # développement web (http://localhost:5173)
npm test           # tests unitaires (noyau, IA, CrewLink, audio)
npm run typecheck  # TypeScript strict
npm run build      # build de production dans dist/
npm run preview    # servir le build
```

## Windows (Electron) et Android (Capacitor)

La configuration est prête (`electron/`, `electron-builder.yml`,
`capacitor.config.json`, scripts, workflows GitHub Actions), mais
**aucun installateur Windows ni APK n'a encore été produit** : le chemin
recommandé est le CI (Actions → CrewOS Android / CrewOS Windows →
artefacts téléchargeables), ou le local ci-dessous.
Guide complet : [docs/PACKAGING.md](docs/PACKAGING.md).

```bash
# Windows (sur un PC Windows, ou CI Windows)
npm install
npm run pack:win          # build + NSIS + portable → release/

# Android (Android Studio + SDK requis)
npm install
npm run android:add       # une fois : génère android/ + permissions/version
npm run android:apk:debug # APK debug installable sur le Xiaomi
npm run cap:android       # sync + ouvre Android Studio
```

Sur ton Xiaomi 15T Pro (1 To), les samples importés vivent en IndexedDB :
la place ne sera pas le problème.

## Intelligence (résumé)

Mode **hybride par défaut** : IA locale (Ollama/LM Studio) pour le sensible,
cloud gratuit avec ta clé (Groq, OpenRouter `:free`, Cloudflare) en escalade
pour le non-sensible. Aucune clé codée en dur, aucun appel sans configuration.
Détails : [docs/AI.md](docs/AI.md).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — noyau, modules, modèle de données
- [docs/AI.md](docs/AI.md) — fournisseurs gratuits, hybride, vie privée, apprentissage
- [docs/BEATCREW_BRIDGE.md](docs/BEATCREW_BRIDGE.md) — protocole CrewLink v1
- [docs/PACKAGING.md](docs/PACKAGING.md) — APK Android, installateur Windows, signature, CI
- [docs/ROADMAP.md](docs/ROADMAP.md) — phases suivantes
- [DELIVERY.md](DELIVERY.md) — rapport de livraison du MVP et limites connues

## Phases 2 à 5
- Phase 2 : MixCheck, GrooveDNA, FieldRecorder, RightsLedger, LivePad, StemVault, CollabRoom, BeatStore, TimeCapsule.
- Phase 3 : DrumLab, ChordForge, SampleChopLab, MIDIForge, PromoClipLab, VersionBattle, PatchVault, ReferenceDNA, HearingGuard, PluginVault, JamRoom.
- Phase 4 : BassLab, ArrangementMap, TransitionLab, SmartSearch, ModelLab, BackupMesh, MelodyLab, TextureLab, VinylLab, RepairLab, CoverForge, MetadataForge, GenreAtlas.
- Phase 5 : AgentOS — mémoire partagée, outils permissionnés, missions bornées, débat, apprentissage du goût, agents personnalisables, proactivité réglable, audit et rollback par snapshot.
- Aucune fonction paroles, pas d’AcousticRoom ni ChallengeRoom.

## Phase 6 plateforme
Sync LAN/deep links, DAW Bridge, contrôleurs MIDI, natif, modèles audio, Automation Studio, collaboration temps réel (protocole/client), Sync Licensing, assistant vocal, Mode Live, SDK. Pas de Marketplace.

## Connectivité, autonomie, intelligence locale

- Audit complet : `docs/CONNECTIVITY_AUDIT.md` (matrice module × flux, ruptures corrigées, contrats BeatCrew).
- Autonomous Studio Mode : Manuel / Assisté / Autonome créatif / Autonome studio, planificateur goût/projets, budgets, journal, snapshot/rollback, kill switch. Publication/vente/dépense/contact/suppression/partage sensible toujours avec approbation.
- Local Intelligence Max : `docs/LOCAL_INTELLIGENCE.md` (matériel, catalogue modèles, ensemble local, RAG, distillation, benchmarks). Aucun modèle téléchargé sans consentement explicite.

Correction intelligence locale : moteur intégré léger par défaut, aucun Hugging Face/Ollama requis ; options externes avancées désactivées par défaut.
Stockage intelligence 1 To : `docs/STORAGE_INTELLIGENCE.md` (chaud/tiède/froid, garde libre, déduplication, quotas, reprise indexation, synchro sélective).
