# Revue qualité — perfectionnement avant push (2026-12-16)

Priorité qualité sur quantité : aucun chantier risqué ajouté sans isolation.
Pas de capture navigateur dans cet environnement : audit visuel = code/CSS +
budgets, à confirmer sur Xiaomi/PC réels (voir TESTING_XIAOMI_PC_CLUSTER.md).

## Implémenté et prouvé localement
- Démarrage léger : shell d'abord, studio/CrewOS/Voice Lab/session/moteur en
  chunks paresseux. Entrée ~367 Ko, gzip ~120 Ko (avant ~853/~284 Ko).
  Budget automatisé : `npm run bundle:budget`, en CI.
- UX shell : aide FR, onboarding, Ctrl+K, Alt+1…9, Échap, états
  chargement/vide/erreur, focus visible, cibles 44 px, reduced-motion.
- Identité : héros accueil, visualiseur canvas léger (pause onglet masqué,
  reduced-motion), design tokens documentés.
- Musique du monde : 11 blueprints (3 rap FR mélancolique + 8 monde),
  maqâm/raga/clave/afrobeat/flamenco-celtique-balkan/jazz-classique/électro-pop,
  règles anti-cliché/appropriation sacrée.
- Garde-fous purs testés : cluster (appairage 5 min, batterie/thermique/
  heartbeat, failover), QC export honnête, routage cloud consenti.
- Sécurité/CI : secret scan, permissions NSD Android, CI qualité + APK + AAB +
  Windows, recherche sourcée (`RESEARCH_NOTES.md`).

## Partiel (code présent, validation réelle manquante)
- Boot session après premier rendu : fenêtre courte où le dernier projet se
  recharge ; éviter d'éditer avant la fin du boot sur appareil lent.
  Mitigation future : indicateur « chargement du projet » bloquant l'édition.
- Cluster LAN/mDNS, arrière-plan Android/Doze, thermique/batterie réels.
- Runtime natif modèles (ONNX/WebGPU/LiteRT-LM/llama.cpp), quotas cloud réels,
  OAuth Spotify personnel, micro/TTS français sur Xiaomi.
- Accessibilité lecteur d'écran, visuel Xiaomi/PC, A/B sonore subjectif.
- Premier run CI, signature Android/Windows, installation appareils.

## Simulation / non promis
- THE Brain = spécialiste musical intégré, pas un LLM frontière.
- LUFS/true-peak approximatifs, non certifiés BS.1770/EBU R128.
- Aucune API musique gratuite illimitée ; ACE-Step auto-hébergé = meilleure voie.
- Split de modèle cluster = expérimental ; parallélisme de tâches d'abord.
- Aucun APK/AAB/installateur produit ici ; aucun push effectué.

## Régression
`npm run check:prepush` = secret scan + typecheck + lint (0 erreur) + tests +
build + budget bundle. Tests ajoutés : perfection (5), blueprints (3),
navigation/exclusions (2).
