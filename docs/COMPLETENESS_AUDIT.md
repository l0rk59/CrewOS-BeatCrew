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
