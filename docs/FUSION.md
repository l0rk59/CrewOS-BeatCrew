# Fusion CrewOS + BeatCrew — une seule application

## Décision d'architecture

Base : **BeatCrew** (`beatcrew/` du dépôt d'origine, commit `037a0b8`,
branche préparée `zephyr/crewos-beatcrew-v3`) pour le studio/audio et la
toolchain récente (React 19, Vite 8, Capacitor 9, Electron, 343 tests).
**CrewOS** (commit `f4239f5`, branche préparée `zephyr/crewos-v3`) est intégré
dans la même application sous `src/crewos/` (apps + core + styles scopés),
docs sous `docs/crewos/`. Les dépôts sources n'ont pas été modifiés ;
sauvegardes dans `~/workspace/github-push-prep/`.

Ce n'est ni une iframe ni un lien entre deux apps : un seul bundle, un seul
point d'entrée (`src/main.tsx` → `UnifiedApp`), une navigation unifiée
(`src/unified/bridge.ts`), un état partagé (workspace CrewOS + projet
BeatCrew accessibles à la recherche globale et aux parcours), des surfaces
embarquées sans double navigation (props `embedded` / `embeddedRoute`).

## Navigation unifiée

Accueil/Hub · Studio BeatCrew (séquenceur, piano roll, pads, sampler,
morceau, DrumLab, ChordForge, Arrangement) · Bibliothèque (SampleVault,
SmartSearch, PatchVault, StemVault, **Voice Sample Lab**) · Idées
(IdeaCatcher, MindCrew, TimeCapsule) · Agents/THE Brain (agents BeatCrew,
AgentHub, AgentOS, ModelLab, AI Gateway) · Mix/Effets (mixeur, MixCheck,
EarLab, Signature) · Release/Droits · Spotify/Ressources ·
Runtime/Cluster/Cloud · Réglages/Diagnostics.

## Données

- Workspace CrewOS local-first inchangé (`crewos-workspace-v1`, IndexedDB
  `crewos-blobs`) : migration douce, anciennes données relues.
- Projet BeatCrew inchangé, imports `.beatcrew` / `.crewlink` conservés
  (56 collections CrewLink côté BeatCrew, bundle validé côté CrewOS).
- Recherche globale unifiée, undo des deux côtés, snapshots, offline.

## Voice Sample Lab

Voir `docs/VOICE_SAMPLE_LAB.md`. Import manuel/micro/TTS français,
archétypes originaux, DSP voix, RightsLedger obligatoire, blocage
monétisation extraits protégés / voix clonée sans consentement.
Aucun atelier d'écriture de paroles.

## Packaging

Une seule app : `fr.lorenzo.crewosbeatcrew`, nom « CrewOS BeatCrew »,
Capacitor Android + Electron Windows, CI `.github/workflows/unified.yml`
(qualité, APK debug, Windows). Aucun APK/AAB/installateur produit ici,
aucun push.

## Plan push (branche séparée, sans écraser l'origine)

1. Pousser ce dépôt sur une **nouvelle branche** du dépôt GitHub existant,
   par ex. `zephyr/crewos-beatcrew-unified-v1` (jamais la branche du lien
   d'origine), ou dans un nouveau dépôt `crewos-beatcrew`.
2. Ne pas force-push ; les branches préparées `zephyr/crewos-beatcrew-v3`
   et `zephyr/crewos-v3` et les bundles restent les sauvegardes.
3. Premier run CI, puis installation Xiaomi 15T Pro + PC, test cluster
   même réseau, DAW/MIDI, OAuth Spotify personnel, A/B sonore.

## Limites honnêtes

- Chunk d'entrée ~838 kB (core CrewOS dans le shell) : code-splitting
  supplémentaire possible.
- Styles CrewOS scopés par nesting CSS : à valider visuellement sur
  Android/Windows réels.
- THE Brain reste un spécialiste musical intégré, pas un LLM frontière
  ni une écoute subjective humaine. Aucune API musique gratuite illimitée.
- Runtime natif llama.cpp/ONNX/LiteRT/ExecuTorch, LAN/mDNS cluster,
  arrière-plan Android, quotas cloud réels : validation appareils requise.
