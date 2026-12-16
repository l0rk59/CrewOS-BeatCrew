# Round 3 de perfectionnement — CrewOS BeatCrew (local, aucun push)

Base : `5174500` (495/495 tests). Branche `zephyr/crewos-beatcrew-unified-v1`.

## Commits round 3

- `aa9eb90` Monde profond : microtons/cycles propagés `produceBeat → playback → render → MIDI`
- `f19f251` Plugins internes branchés temps réel piste/master + reverb noyau normalisée
- `ac354c6` Robustesse session + évaluation 22 briefs monde + alias oud/cloud, drill/cinématique

## 1. Musique du monde profonde fermée de bout en bout

Avant : le candidat deep de THE Brain n'était jamais converti en projet jouable,
et `produceBeat` ignorait `worldMusic` (un brief maqâm tombait en trap 12-TET).

Maintenant, sur intention monde explicite (mot-clé du prompt, `worldBlueprintId`
ou `worldDeep`) — zéro changement pour les briefs ordinaires :

- `Note.cents` (-100..100) + `Note.ornament`, `Pattern.cycle`
  (blueprint, cycleSteps, stepsPerBar, accents, couches), `Section.cycles`,
  `CrewMeta.worldDeep` (échelle en cents, cycle, scores, explications, risques).
  Tous optionnels : anciens projets JSON inchangés, normalisation bornée.
- `applyWorldDeep` réécrit mélodie/contre-chant/accords/basse/drums depuis le
  candidat deep : microtons réels (bayati 150 cents → notes à -50), aroha/avaroha
  raga suivies, basse latine jamais sur le temps 1, clave/shaker/perc en pistes
  dédiées créées si le kit n'en a pas, drums du genre de base absentes du
  blueprint silencées, humanisation figée déterministe (accents exacts),
  longueurs de patterns alignées sur des cycles entiers, sections en cycles,
  palette mix → reverb/delay du projet, swing du blueprint.
- Playback et rendu offline partagent la timeline : les cents sonnent dans les
  deux (synth, basse, sampler chromatique, zones, modèle, drums accordées).
- Export MIDI : pitch-bend par note microtonale (plage GM ±2 demi-tons),
  pool de canaux par bucket de cents en polyphonie, reset après note-off,
  signature rythmique depuis `stepsPerBar`.
- `GeneratedCandidate.deep` expose l'objet deep complet.
- Alias corrigés : « cloud » ne déclenche plus « oud », « drill cinématique »
  reste drill.

Tests bout-en-bout (`worldDeep.test.ts`, 7) : maqâm (microtons survivent
projet → normalize → timeline → bend MIDI 6144), raga/tala (accents 0/4/8/12,
sam), clave 3-2 (0/6/12/20/24, basse hors temps 1), compás (patterns multiples
de 24, `playLength` en cycles), gamelan pelog (cents du système, gong pas 15),
non-régression trap.

## 2. Plugins internes branchés au moteur temps réel

Avant : 29 plugins = registre + noyaux purs + UI locale, rien dans le projet.

Maintenant :

- Instances sérialisables sur les pistes (`Track.plugins`) et le master
  (`Project.masterPlugins`), normalisation bornée à l'import, persistance,
  undo/snapshots via le store existant.
- `ChannelStrip.applyPlugins` branche les effets sur les nœuds temps réel du
  strip (même graphe live/offline) : EQ dynamique (fréquence/Q/gain),
  compresseur (seuil/ratio/attaque/release/makeup), saturation oversamplée 4x,
  exciter, modulation (chorus LFO), spatial/width, transient, sidechain,
  envois reverb/delay. Bypass respecté. `MasterBus.applyPlugins` : mastering
  (glue, largeur M/S, ceiling/limiteur/clip), saturation tape 4x, compresseur.
- Automation des paramètres évaluée au step courant à chaque fenêtre du
  scheduler (live fréquent ; offline valeur de fenêtre, limite documentée).
- UI Plugins internes : attacher/détacher l'effet sélectionné à la piste
  sélectionnée ou au master, édition verrouillée écrite dans le projet,
  état branché/non branché explicite. Instruments : noyaux mesurés + presets
  blueprints, jeu via pistes synth/sampler (documenté dans l'UI).
- Bug audio réel corrigé : la convolution reverb noyau explosait à +13 dB de
  crête ; normalisation d'énergie de l'IR dans `convolveIr`.
- Exemples rendus mesurés pour les 29 plugins en test : 0 échantillon écrêté.

Partiel honnête : gate/de-esser/restauration/pitch-formant restent des noyaux
purs hors-ligne sans nœud strip dédié ; CPU/latence affichés = estimations du
registre, pas des mesures sur Xiaomi ; qualité à valider à l'oreille.

## 3. THE Brain / agents / robustesse

- Évaluation 22 briefs musique du monde (2 par blueprint) en test : candidat
  deep du bon blueprint, scores bornés 0..1, explications + risques (critique
  adverse) présents, déterminisme même brief → même candidat.
- `reviseBeat` : graine injectable (défaut inchangé), transmise au brief de
  redémarrage.
- Session : restauration du dernier projet avec timeout 8 s, bannière d'échec
  explicite (jamais d'écran bloqué ni de perte silencieuse), flush autosave sur
  `pagehide`/`visibilitychange hidden`.
- Benchmark intégré : latence rapportée, plus assertée serrée (anti-intermittent
  sous charge CI), borne grossière anti-blocage seulement.

## Preuves

- **507/507 tests** (55 fichiers ; 506 sur trois runs complets, +1 test import durci ciblé vert), typecheck strict OK.
- Lint 0 erreur (22 warnings préexistants), build OK.
- Bundle budget OK : entrée 362 Ko / gzip 117 Ko. Secret scan OK (399 fichiers).
- E2E core/axe : non rejoués ce round (navigateur Playwright absent de cet
  environnement) ; le job CI `e2e` du round 2 reste la référence, aucun run CI
  réel encore. À ne pas présenter comme verts ce round.

## Matrice implémenté / partiel / simulation (mise à jour)

| Domaine | État |
|---|---|
| Monde profond → projet/playback/render/MIDI | **Implémenté + testé** (5 traditions bout-en-bout) |
| Plugins effets/mastering temps réel | **Implémenté** (10 familles strip + 3 master) |
| Plugins gate/de-esser/restauration/pitch-formant temps réel | Partiel (noyaux purs hors-ligne) |
| Instruments plugins comme pistes dédiées | Partiel (noyaux + presets, jeu via synth/sampler) |
| Automation plugins | Implémenté live, partiel offline (valeur de fenêtre) |
| THE Brain briefs monde | Implémenté + évaluation 22 briefs testée |
| Session boot/flush/bannière | Implémenté |
| Runtime natif llama.cpp/ONNX/LiteRT/ExecuTorch | Simulation/protocole, validation Xiaomi/PC requise |
| Cluster LAN/mDNS réel | Simulation testée, transport natif à valider |
| Cloud gratuit réel (NVIDIA/HF/…) | Catalogue/routeur testés, quotas réels non validés |
| OAuth Spotify personnel | À tester avec l'app de Lorenzo |
| APK/AAB/installateur | Non produits, CI préparée, aucun run réel |
| Qualité sonore subjective | À valider par Lorenzo en A/B aveugle |

## Audits spécialisés intégrés (4 équipes read-only)

Constats P0 traités ce round : chaîne monde cassée (fermée §1), plugins non
branchés (branchés §2), zip-bomb `parseBeatcrewZip` sans quotas + lecture
`doc.project` (corrigés, testés), benchmark `passed` couplé à la latence
(découplé en code : `latencyBudgetOk` séparé), CI sans versionCode croissant
(`github.run_number` → `beatcrewBuildNumber`, `permissions: contents: read`,
artefact Android nommé `-unsigned`).

P0/P1 identifiés, **non traités ce round** (à prioriser ensuite, pas masqués) :
conflits de raccourcis entre les 3 coquilles et contrôles CrewOS masqués en
mode fusionné (undo/a11y/kill switch) ; persistance CrewOS localStorage échec
quota silencieux ; simulation Studio OS présentée comme état réel (nœuds
cluster fictifs à étiqueter) ; identité packaging incohérente
namespace/appId/productName et docs PACKAGING/README périmées ; scores monde
partiellement auto-référentiels et critique adverse sans veto dans
`produceBeat` ; autonomie (timeout par mission, échecs avalés, approbation
destructive niveau ≥3, feedback auto-attribué) ; routage fournisseurs gratuits
non branché au gateway réel (budget 0 € non garanti par le code, distillation
absente du chemin réel) ; mémoire/goût fragmentés et signature rap FR codée en
dur ; recherche sans normalisation d'accents/classement/focus ; onboarding
premier morceau = préremplissage, capture idée non express ; backup/restauration
bout-en-bout et quarantaine données corrompues.

## Limites honnêtes

- THE Brain reste un spécialiste musical intégré, pas un LLM frontière ni une
  écoute subjective humaine. Scores = proxy symboliques.
- LUFS/true-peak/QC/traduction approximatifs non certifiés.
- Aucune API musique gratuite illimitée ; budget 0 €, sensible local.
- Validation Xiaomi 15T Pro / PC / cluster / DAW / MIDI / micro / voix réels
  toujours requise. Aucun push effectué.
- Exclusions respectées : paroles/LyricLab, AcousticRoom, ChallengeRoom,
  Marketplace. Aucun code/preset/sample/interface/marque VST copié.

## Prochaine décision

Pousser sur une nouvelle branche du dépôt existant, créer un nouveau dépôt
`crewos-beatcrew`, ou continuer encore le perfectionnement.
