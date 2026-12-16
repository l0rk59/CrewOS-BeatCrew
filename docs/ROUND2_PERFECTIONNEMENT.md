# Perfectionnement round 2 — preuves et limites

## Fait et prouvé localement
- Test intermittent 481/482 : cause timeout scan Goertzel, correction
  coarse-to-fine même résolution demi-cent (~5,5x moins de calcul).
- Boot session : restauration dernier projet avant coffre, surfaces BeatCrew
  bloquées jusqu'à sessionReady, garde anti-écrasement, E2E reload vérifié.
- Musique du monde profonde : 11 blueprints paramétrés (échelles en cents/
  microtons, cycles rythmiques, progressions/voicings, motifs, basses,
  drums par couches, instruments/articulations, arrangement tension,
  MixPalette numérique, QC par blueprint) branchés THE Brain/génération/
  effets ; mutations, croisements, feedback borné, évaluation multi-briefs.
- Audit bonne musique 16 dimensions + traduction casque/enceintes/téléphone/
  voiture + A/B référence à niveau égal (approximatif non certifié).
- Suite plugins internes : 29 plugins originaux, paramètres typés,
  automation/MIDI Learn/A-B/bypass/verrous, presets 11 blueprints, noyaux
  DSP mesurés. Matrice références VST/licences : PLUGINS_INTERNES_VST_REFERENCES.md.
- Hugging Face optionnel honnête : HUGGING_FACE_OPTIONNEL.md (ZeroGPU
  5 min/jour gratuit, Inference Providers aucun crédit gratuit).
- Fournisseurs IA gratuits : FOURNISSEURS_IA_GRATUITS.md (NVIDIA NIM
  prototypage seulement, Gemini/Groq/OpenRouter/Cloudflare/SambaNova/
  Cohere/Mistral/Voyage/Jina/HF/GPU jobs/musique/TTS/STT), routeur budget 0 €.
- E2E réparés sur shell unifié : parcours cœur desktop+mobile (premier
  morceau, studio, verrou Reverb 0,37 respecté par Auto, export WAV
  déclenché, droits, reload), axe 51 écrans/états desktop+phone+zoom320
  reduced-motion sans échec. CI job e2e ajouté (dry-run statique).
- Accessibilité corrigée : landmarks uniques, aria-controls conditionnel,
  cibles >=24px, noms accessibles pads/sections, contrastes summary.

## Partiel / simulation
- Export WAV : octets non lisibles dans Chromium sandboxé local (événement
  et nom réels) ; contrôle strict RIFF+taille actif en CI Playwright normale,
  pas encore exécuté en CI réelle.
- Plugins internes : noyaux purs mesurés, pas tous branchés au moteur temps
  réel de production, pas validés à l'oreille ; CPU/latence estimés.
- QC/LUFS/true-peak/traduction : approximatifs non certifiés.
- THE Brain : spécialiste musical intégré, pas LLM frontière, pas d'écoute
  subjective ; scores proxy symboliques.
- Runtime/cluster/cloud : protocoles et garde-fous testés, transport
  LAN/mDNS natif, arrière-plan Android, quotas réels non validés sur appareils.
- Aucun APK/AAB/installateur produit, aucun push.

## À valider par Lorenzo / sur appareils
Xiaomi 15T Pro + PC + 2-3 Android : installation, micro/TTS FR, exports,
LAN/mDNS cluster même réseau, batterie/thermique, DAW/MIDI, OAuth Spotify,
quotas cloud réels, lecteur d'écran, A/B sonore aveugle, premier run CI,
signature Android/Windows.
