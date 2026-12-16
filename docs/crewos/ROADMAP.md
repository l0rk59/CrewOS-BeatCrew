# Roadmap CrewOS

## Phase 1 — MVP actuel ✅

Coquille commune + noyau partagé, 9 modules fonctionnels (Hub, SampleVault,
IdeaCatcher, MindCrew, AgentHub, ReleaseDeck, EarLab, SyncBridge,
Intelligence), interconnexions cross-app, AI Gateway hybride avec
fournisseurs gratuits, pont BeatCrew CrewLink v1 par fichier, import
`.beatcrew`, apprentissage local (feedback/corrections/goût/dataset),
tests unitaires, build web.

## Phase 2 — Synchro LAN chiffrée

- Découverte locale (mDNS/QR d'appairage) entre PC Windows, Xiaomi et BeatCrew.
- Canal chiffré de bout en bout sur le réseau local ; fusion CrewLink en
  continu (mêmes règles `id` + `updatedAt` + rapport).
- Audio à la demande (streaming local) plutôt que base64.
- Deep links `crewos://` / `beatcrew://` pour ouvrir un objet dans l'autre appli.

## Phase 3 — Packaging Android / Windows

- Android : projet Capacitor généré, APK/AAB signé, test réel sur Xiaomi
  15T Pro (micro, IndexedDB, arrière-plan, permissions).
- Windows : installateur NSIS via electron-builder, signature, auto-update.
- Stockage sécurisé natif des clés IA (Keystore Android, safeStorage/DPAPI).
- Icônes, splash, fiches stores si publication.

## Phase 4 — Agents LLM avancés

- Embeddings locaux (Ollama) + index sémantique MindCrew/SampleVault (RAG
  privé, jamais cloud en hybride).
- Transcription locale Whisper (idées chantées → texte/MIDI).
- Classification audio locale (type de sample, tags) avec validation humaine.
- Orchestration multi-agents (la crew se répond, tu arbitres), historique
  et évaluation par feedback.
- Fine-tuning **local** optionnel à partir du dataset exporté.

## Phase 5 — Séparation en applis autonomes

- Chaque module devient installable seul (SampleVault, IdeaCatcher…) tout
  en gardant le noyau/CrewLink : installation à la carte, écosystème intact.
- SDK d'extensions pour modules tiers (même modèle, mêmes permissions).

## Phases 2–5 livrées localement
Modules interconnectés ci-dessus dans README. Limites : synchro LAN/temps réel distant, séparation de stems, paiement, contrôle LivePad distant et entraînement de modèle ne sont pas simulés ; socles locaux et adaptateurs documentés.

## Après audit connectivité

1. Valider sur Xiaomi/PC : LAN, deep links, arrière-plan, MIDI, DAW, batterie/thermique.
2. Appliquer les contrats BeatCrew natifs après autorisation : séquenceur, piano roll, mixer, synthèse, rendu, control surface.
3. Remplacer benchmarks intelligence locale mocks par mesures sur modèles réellement installés.
4. Tester Spotify OAuth avec l'app Spotify de Lorenzo et ses redirect URIs.
