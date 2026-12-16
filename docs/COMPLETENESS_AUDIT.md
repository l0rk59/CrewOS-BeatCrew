# Audit de complétude — application fusionnée CrewOS + BeatCrew

Audits sources conservés : `COMPLETENESS_AUDIT_CREWOS.md` (29 lignes, phases 1-7) et `COMPLETENESS_AUDIT_BEATCREW.md` (41 lignes, 27 implémentées, 14 partielles validation réelle). Cette matrice couvre la fusion.

| Fonctionnalité | Module | Flux | Test | Limite |
|---|---|---|---|---|
| Navigation unifiée 10 destinations | `src/unified/bridge.ts` | Accueil→Studio→Bibliothèque→Agents→Mix→Release→Runtime | `bridge.test.ts` | Validation visuelle appareils |
| Studio BeatCrew complet | `src/ui`, `src/audio`, `src/state` | séquenceur/piano roll/pads/sampler/mixer/mastering/exports | suite BeatCrew 343 | DAW/MIDI physiques |
| Modules CrewOS phases 1-7 | `src/crewos/apps`, `src/crewos/core` | SampleVault→idée→mission→mix→droits→release | suite CrewOS 115 | OAuth Spotify personnel |
| THE Brain v3 + autonomie | `theBrain.ts`, `brainV3.ts`, `integration/the-brain.ts` | brief→génération→critique→plan→action gardée | theBrain + brainV3 | Pas LLM frontière, pas écoute humaine |
| Effets auto/assisté/manuel verrous | `effects-rack.ts`, `completeness.ts` | agent propose, verrou Lorenzo bloque | parcours fusionné | A/B sonore réel |
| Audio réaliste hybride | `realisticAudio.ts` | MIDI→multisample/physique/cluster/cloud | brainV3 + parcours | Réalisme approché |
| Spotify goût → signature | `connectivity.ts` | TasteBridge→GenreAtlas/Signature/agents | parcours fusionné | OAuth personnel |
| Ressources → droits → sample | `connectivity.ts`, RightsLedger | quarantaine→licence→SampleVault | suite CrewOS | Licences par item |
| Runtime/cluster/cloud → rendu | `modelRuntime.ts`, `crewMesh.ts`, `cloudMusic.ts` | local/cluster/cloud selon coût/licence | brainV3 | LAN/mDNS + natif à valider, aucun gratuit illimité |
| Voice Sample Lab | `src/unified/voiceLab.ts` + UI | import/micro/TTS→DSP→pads/séquenceur/SampleVault+RightsLedger | `voiceLab.test.ts` 5 | Micro/voix FR/quotas réels |
| Recherche globale partagée | `unifiedSearch` | workspace + projet + modules | `bridge.test.ts` | — |
| Données/migrations/imports | workspace, projet, CrewLink | `.beatcrew`/`.crewlink`, undo, snapshots, offline | suites sources | Synchro LAN réelle |
| Packaging Android/Windows CI | Capacitor, Electron, `unified.yml` | qualité→APK debug→Windows | build local | Aucun APK/AAB/installateur produit, signature à faire |
| Accessibilité | skip link, aria-current, cibles 44px | navigation clavier | tests a11y | Lecteur d'écran E2E réel |
| Exclusions | — | aucune surface paroles/LyricLab, AcousticRoom, ChallengeRoom, Marketplace | `bridge.test.ts` | — |

Vérifications : 343 + 115 + 3 fusion + 5 Voice Lab = 466 tests attendus, typecheck strict, lint, build. Aucun push, sources non modifiées, bundles conservés.

## Perfectionnement avant push (2026-12-16)

| Amélioration | Preuve | Limite |
|---|---|---|
| Entrée allégée : surfaces lourdes et session/moteur en chunks paresseux | entrée ~359 Ko, gzip ~116 Ko (avant ~853/~284 Ko), `npm run bundle:budget` | Démarrage réel Xiaomi/PC à chronométrer |
| UX/aide/onboarding/états vide-erreur-chargement, Ctrl+K, focus 44px | `UnifiedApp.tsx`, `unified.css` | Lecteur d'écran et visuel appareils réels |
| Garde-fous cluster/QC/cloud purs et testés | `src/unified/perfection.ts` + 5 tests | LAN/mDNS natif, Doze, thermique réels |
| Permissions NSD Android même réseau | manifeste : réseau + multicast | Appairage réel routeur/téléphones |
| Secret scan + budget bundle en CI, APK+AAB artefacts | `scripts/secret-scan.mjs`, `scripts/bundle-budget.mjs`, `unified.yml` | Premier run CI et signature à faire |
| Recherche sourcée et guide test appareils | `docs/RESEARCH_NOTES.md`, `docs/TESTING_XIAOMI_PC_CLUSTER.md` | Quotas/licences à re-vérifier à l'usage |


## Vague 6 — benchmark DAW + correctifs e2e run #11

| Capacité | État livré | Preuve | Limite honnête |
|---|---|---|---|
| E2E run #11 desktop/mobile | Harnais corrigé (autoplay attendu en état terminal, alias chips mobile, arrivée vérifiée) ; état `starting` exposé, lecteur « Préparation… » | typecheck, build e2e | Non exécuté localement faute de Chromium Playwright ; à valider en CI |
| Piste audio/voix | Clips timeline, takes/comping, punch/count-in, monitoring casque, migration, rendu/export/stems | `tests/vague6-audio-track.test.ts` | Micro réel Xiaomi/PC à valider ; recalage de prise manuel possible |
| Voix réelle locale | F0 autocorrélation, correction gamme douce, harmonies, vocoder maison, denoise/de-esser/niveau auto, presets originaux | `tests/vague6-voice.test.ts` | Denoise stationnaire sans pauses limité ; correction WSOLA, pas de moteur formant pro |
| MIDI + cartes + automation master | Import multi-pistes assigné auto (batterie éclatée), cartes tempo/signature lues/écrites, automation master live/export, UI points clavier | `tests/vague6-midi.test.ts` | Signature = repères/export, grille de pas inchangée ; cycles monde conservés |
| Routing mix | Bus groupes/aux, envois pré/post, sidechain routable, inserts pré/post, gel/bounce réversible, repli master anti-cycle | `tests/vague6-routing.test.ts` | Solo/mute bus basique ; pas de sidechain depuis un bus (source piste) |
| Exports + audio-to-MIDI | FLAC local (prédicteur fixe + Rice), Ogg FLAC RFC 9639, presets loudness rapportés, audio-to-MIDI monophonique éditable | `tests/vague6-exports.test.ts` (décodage FLAC aller-retour, CRC Ogg) | Ogg = FLAC sans perte, pas Vorbis/Opus ; audio-to-MIDI monophonique seulement |
