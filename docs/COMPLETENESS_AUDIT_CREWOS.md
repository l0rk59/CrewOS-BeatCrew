# Audit de complétude — ensemble de CrewOS (phases 1-7)

Audit explicite demandé par Lorenzo : toutes les fonctionnalités qui vont avec
ce qui est développé/discuté, pas seulement les nouveautés. Exclusions
respectées partout : paroles/LyricLab, AcousticRoom, ChallengeRoom, Marketplace.

## Manques corrigés dans cette passe (`src/core/completeness.ts`)
- Onboarding 8 étapes avec progression persistée et prochain pas.
- Cycle de vie modèles : installer/mettre à jour/supprimer, consentement,
  licence, taille, RAM, hash SHA-256, snapshot/rollback, jamais suppression auto.
- Clés API : références coffre `keyref://` uniquement, secret brut rejeté.
- Quotas/coûts : budget 0 € par défaut, suivi par fournisseur, fallback local.
- File de jobs : priorités, idempotence, annulation, reprise checkpoint,
  pause offline et reprise automatique.
- Stockage 1 To : quotas par niveaux, alertes 70/85/95 %, déduplication par
  hash et nettoyage proposé (confirmation requise, protégés exclus).
- Provenance/droits : blocage licence inconnue/non commerciale, attribution CC BY.
- Exports DAW : manifest mix 24 bits/32 float, stems, MIDI, MusicXML, droits, presets.
- Presets/A/B/undo/snapshots : pile undo/redo, garde verrous effets.
- Accessibilité : check texte/contraste/cibles tactiles, aide FR recherchable.
- Diagnostics expurgés : secrets, emails, chemins utilisateur.
- Backup/restauration (checksum, secrets exclus), migrations idempotentes,
  mise à jour avec rollback, jamais forcée.
- UI ModelLab : onboarding, offline, quotas 1 To, matrice, aide FR, export audit.

## Matrice fonctionnalité → module → flux → test → limite

| Fonctionnalité | Module | Flux | Test | Limite |
|---|---|---|---|---|
| Onboarding | completeness | étapes → progression → prochain pas | completeness.test | UI guidée complète à valider sur appareils |
| Modèles install/update/remove/hash/licence/RAM | modelRuntime+completeness | catalogue → consentement → hash → cache 1 To | brainV3+completeness | plugins natifs à valider Xiaomi/PC |
| Clés API sécurisées | cloudMusic+completeness | keyRef coffre → job → provenance | completeness.test | coffre natif Android/Windows à brancher |
| Quotas/coûts | cloudMusic+completeness | quota → budget 0 € → fallback local | brainV3+completeness | quotas réels selon comptes Lorenzo |
| File jobs priorités/annulation/reprise/offline | completeness+crewMesh | enqueue idempotent → pause offline → reprise checkpoint | completeness.test | arrière-plan Android réel à valider |
| Cluster appairage/sécurité/batterie/thermique/failover | crewMesh | QR/code → heartbeat → scheduling → failover | brainV3.test simulation | LAN/mDNS/TLS réels à valider |
| Stockage 1 To quotas/dédup/nettoyage | storageIntel+completeness | tiers → alertes → proposition nettoyage | storageIntel+completeness | jamais suppression automatique |
| Provenance/droits/RightsLedger | cloudMusic+completeness | source → licence → blocage NC/inconnu | completeness.test | pas un avis juridique |
| Import/export DAW/MIDI/stems/WAV | platform+completeness | manifest pack → guides DAW → checks | platform+completeness | DAW réels à valider |
| Presets/A/B/undo/snapshots | completeness+integratedIntel | snapshot stack undo/redo, A/B effets | completeness.test | undo global cross-module partiel |
| Effets auto/assisté/manuel verrous | integratedIntel+theBrain | plan auto → overrides → verrous prioritaires | integratedIntel+theBrain | écoute subjective Lorenzo |
| Accessibilité/mobile/PC | completeness+UI | préférences → check cibles/contraste/texte | completeness.test | E2E lecteur écran à faire |
| Diagnostics expurgés | platform+completeness | logs → redaction secrets/emails/chemins | completeness.test | revue avant envoi toujours |
| Backup/restauration/migrations/rollback | completeness+workspace | manifest checksum → snapshot → migration idempotente | completeness+workspace | packages signés CI à produire |
| Aide FR | completeness | recherche aide intégrée | completeness.test | aide contextuelle à enrichir |
| Audio réaliste + THE Brain v3 | realisticAudio+brainV3 | MIDI → moteur hybride → QC → A/B apprentissage | brainV3.test | pas un enregistrement humain |
| Phase 1 Hub/SampleVault/IdeaCatcher/MindCrew/AgentHub/ReleaseDeck/EarLab/SyncBridge/Intelligence | apps phase 1 | sample/idée/note → agents → release → sync CrewLink | workspace+connectivity | validation Xiaomi/PC réelle |
| Phase 2 MixCheck/GrooveDNA/FieldRecorder/RightsLedger/LivePad/StemVault/CollabRoom/BeatStore/TimeCapsule | PhaseModules p2 | mix/groove/capture/droits/live/stems/collab/store/snapshot | phase+connectivity | micro/live réels à valider, aucun paiement réel |
| Phase 3 DrumLab/ChordForge/SampleChopLab/MIDIForge/PromoClipLab/VersionBattle/PatchVault/ReferenceDNA/HearingGuard/PluginVault/JamRoom | PhaseModules p3 | kit/accords/chop/MIDI/promo/A-B/patch/référence/santé/plugins/jam | phase+connectivity | plugins tiers non hébergés, santé non médicale |
| Phase 4 BassLab/ArrangementMap/TransitionLab/SmartSearch/ModelLab/BackupMesh/MelodyLab/TextureLab/VinylLab/RepairLab/CoverForge/MetadataForge/GenreAtlas | PhaseModules p4 | basse/arrangement/transition/recherche/modèles/backup/mélodie/texture/finition/cover/metadata/genre | phase+integratedIntel | réparation audio simple, pas restauration pro |
| Phase 5 AgentOS/THE Brain/autonomie | agentos+theBrain+brainV3 | objectif → plan → outils permissionnés → critique → apprentissage | agentos+theBrain+brainV3 | spécialiste musical, pas LLM frontière |
| Phase 6 LAN/DAW/MIDI/natif/modèles audio/automation/collab temps réel/sync licensing/voix/live/SDK | platform+PhaseModules p6 | deep links, packs DAW, MIDI Learn, automation, SDK validé | platform+connectivity | LAN/mDNS, DAW, MIDI, temps réel réels à valider |
| Phase 7 Spotify/ressources/Signature/Originality/Xiaomi Control/Career/Audience/Visual/Distributed/Bandmates/Listening/Legacy/Controller/OpenCrew | spotify+PhaseModules p7 | goût → signature/agents; ressource → quarantaine → droits → vault | spotify+connectivity | OAuth personnel, similarité non juridique, simulations approximatives |
| Spotify TasteBridge | spotify | OAuth PKCE → métadonnées → goût → GenreAtlas/Signature/agents | spotify.test | aucun audio Spotify, OAuth réel à tester |
| Free Resource Hunter | spotify/connectivity | registre → licence → quarantaine → SampleVault/PatchVault+RightsLedger | connectivity.test | licence par item à re-vérifier |
| Sync CrewLink BeatCrew | crewlink | export/import validé, secrets retirés, collections phases 1-7 | crewlink+connectivity | aller-retour appareils réels à valider |
| Packaging Android/Windows | electron/capacitor/CI | APK/AAB debug/release, NSIS/portable, checksums | build web OK | aucun APK/AAB/installateur produit, signature à faire |
| Sécurité/données | workspace+platform+completeness | validation bundle, redaction, keyRef, garde-fous sensibles | workspace+completeness | audit sécurité externe non fait |
| Accessibilité | UI+completeness | labels FR, clavier, contraste, cibles tactiles | completeness.test | E2E lecteur écran réel à faire |

## Validations réelles restantes (honnêtes)
- Xiaomi 15T Pro + PC + 2-3 Android : installation, LAN/mDNS, deep links,
  arrière-plan, batterie/thermique, cluster, runtime natif (LiteRT-LM/ONNX/llama.cpp).
- DAW réels (FL Studio/Ableton/Reaper), contrôleurs MIDI physiques, latence.
- OAuth Spotify personnel, comptes/quotas cloud réels, coffre de clés natif.
- Packaging : premier run CI APK/AAB/NSIS, signature, mise à jour par-dessus.
- Qualité sonore subjective A/B aveugle par Lorenzo ; accessibilité lecteur d'écran E2E.
- Aucun paiement réel BeatStore/sync licensing ; similarité non juridique.
