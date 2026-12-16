# Évaluation du moteur musical : avant / après

## Méthode

- **Corpus** : 90 morceaux complets par version (15 styles × 6 graines), énergie et complexité 0,6, sans sample, générés par les agents locaux.
- **Avant** : le moteur de la version 1.0 (commit `5d908bb`), deux patterns de 4 mesures (refrain et couplet) répétés dans les sections.
- **Après** : le moteur actuel (direction artistique, parties de 8 et 16 mesures, groove appris sur de vrais batteurs, mélodie à motif, contrôles qualité).
- **Mesures** : les mêmes fonctions d'analyse pour les deux versions (`src/agents/music/critic.ts` et le script ci-dessous). Ce sont des indicateurs objectifs de ce qui fait « machine » ou « incohérent », pas une note de goût. L'écoute reste indispensable : des démos audio accompagnent chaque version.

## Résultats

| Mesure | Avant | Après | Lecture |
|---|---|---|---|
| Notes fortes (mélodie, basse, contre-chant) dans l'accord | 97,9 % | 99,3 % | Déjà bon avant, encore mieux |
| **Frottements entre deux parties (par 8 mesures)** | **0,38** | **0,05** | **-87 %** : notes tenues relâchées au changement d'accord, basse sur les notes de l'accord |
| Mélodie : notes d'accord sur les temps forts | 100 % | 100 % | Tenu |
| **Mélodie : notes qui frottent avec l'accord (par 8 mesures)** | **1,95** | **0,06** | **-97 %** : la gamme de chaque accord est respectée |
| Mélodie : reprise du motif d'une mesure à l'autre | 76 % | 88 % | Mélodies plus mémorisables |
| Mélodie : mouvements conjoints | 56 % | 57 % | Proche : les notes répétées, arpèges et broderies remplacent les gammes |
| Accords avec deux notes à un demi-ton (son dur) | 18 % | 10 % | Voicings ouverts en *drop 2* |
| Écart de registre mélodie / contre-chant | 7,7 demi-tons | 10,9 demi-tons | Deux lignes distinctes au lieu d'une bouillie |
| **Mesures copiées à l'identique de 4 mesures avant** | **68 %** | **7 %** | **La boucle qui tourne en rond a disparu** |
| Mesures différentes dans le morceau | 22 % | 60 % | Presque trois fois plus de matière |
| Batterie : mesures de kick et caisse claire qui varient (cible 20-60 %) | 68 % | 30 % | Avant : variations au hasard, sans identité ; après : un groove qui revient et respire |
| Coups de batterie placés hors grille | 62 % | 76 % | Placement de vrais batteurs (dosé selon le style) |
| Notes de basse avec un kick | 64 % | 63 % | Inchangé en moyenne (la house et la drill ne le demandent pas ; en trap, R&B, phonk, rage : 84-97 %) |
| Parties différentes par morceau | 2,0 | 5,6 | Intro, refrain, couplets, pont, outro (ou montée, drop, break en club) |
| Transitions par morceau | 7,1 | 10,9 | Cymbale inversée, impact, montée, coupure, filtre, fondu |
| Durée moyenne | 2 min 58 | 2 min 37 | Formes plus serrées (refrains de 8 mesures) |

Test d'endurance (`tests` et balayage de 240 briefs : 15 styles × 8 combinaisons d'énergie, de complexité et d'ambiance × boucle et morceau, plus 75 révisions) : aucune note invalide, aucune erreur, harmonie minimale 93/100, arrangement minimal 53/100.

À cela s'ajoutent des améliorations que ces chiffres ne mesurent pas : quatre variantes de timbre et trois forces de frappe pour chaque coup de batterie, instruments modélisés (piano, piano électrique, cloches, guitare, harpe, mallets), nappes et cordes qui tiennent leurs accords au lieu d'être grattées.

## Le son face à de vraies productions

L'oreille de l'équipe (`src/audio/dsp/listen.ts`) mesure nos démos et 268 productions de netlabels sous licences Creative Commons (`training/CORPUS.md`) de la même façon. Comparaison des six mêmes démos (mêmes styles, mêmes graines) avant cette version et après. La référence est la médiane des productions du style (hip-hop pour le boom bap, trap pour la drill).

| Style | Largeur stéréo (réf. / avant / après) | Punch, crête / 3 s les plus fortes (réf. / avant / après) | Écart de courbe tonale (avant → après) | Volume intégré (réf. / avant / après) |
|---|---|---|---|---|
| Trap | 6,4 % / 1,0 % / 3,8 % | 8,9 / 4,9 / 7,7 dB | 3,3 → 2,1 dB | -10,1 / -8,8 / -10,7 LUFS |
| Drill | 6,4 % / 1,4 % / 3,4 % | 8,9 / 4,7 / 8,6 dB | 2,3 → 2,1 dB | -10,1 / -8,4 / -11,6 LUFS |
| Boom bap | 6,1 % / 0,2 % / 3,6 % | 9,8 / 4,8 / 6,3 dB | 1,8 → 1,9 dB | -12,0 / -9,6 / -9,9 LUFS |
| R&B | 4,7 % / 0,2 % / 2,5 % | 11,1 / 5,6 / 9,3 dB | 2,7 → 3,1 dB | -13,9 / -10,3 / -12,5 LUFS |
| Afrobeats | 5,9 % / 1,1 % / 4,5 % | 9,4 / 4,9 / 8,9 dB | 2,4 → 3,5 dB | -10,9 / -10,0 / -11,8 LUFS |
| House | 3,0 % / 0,4 % / 4,0 % | 10,6 / 4,3 / 6,1 dB | 1,9 → 2,0 dB | -12,1 / -8,6 / -10,4 LUFS |

Lecture :

- **Largeur** : nos beats étaient presque mono ; ils sont 3 à 18 fois plus larges, à la moitié ou aux deux tiers des références (la house les dépasse).
- **Punch** : il a presque doublé partout. La cause principale était une « saturation » de master qui remontait les passages calmes de 5 dB (un compresseur caché) et un mix trop chaud qui l'écrêtait. Trap, drill, R&B et afro sont maintenant dans la plage des références ; boom bap et house restent en dessous (glue et saturation des fûts propres au style).
- **Courbe tonale** : meilleure en trap. En R&B et en afro, le grave reste trop fort (+3,6 dB) : la basse de ces styles est une 808 presque pure, quand les vraies productions ont une basse plus riche en médium. C'est un défaut de son de l'instrument, pas du mix (voir la palette sonore).
- **Volume** : plus bas de 1 à 2 dB en mode *Équilibré*, au profit du punch ; le mode *Fort* garde l'ancien niveau.

## Le juge externe (Audiobox Aesthetics)

Un modèle de Meta entraîné sur des avis humains ([Audiobox Aesthetics](https://huggingface.co/facebook/audiobox-aesthetics), CC BY 4.0) note un audio de 1 à 10 sur quatre axes. Nous l'avons fait écouter à 18 vraies productions sous licence Creative Commons de notre corpus et à nos démos (`scripts/eval/aesthetics.py`).

| Sur 10 | Vraies productions (18) | Démos livrées avant l'oreille musicale (11) | Couches de production, A puis B (8) |
|---|---|---|---|
| Plaisir d'écoute | 6,77 | 6,61 | 6,63 → **6,72** |
| Utilité | 7,39 | 7,74 | 7,75 → 7,75 |
| Complexité de production | 6,06 | 5,23 | 5,27 → 5,35 |
| Qualité de production | 7,55 | 7,72 | 7,78 → 7,80 |

La qualité du son égale celle des sorties de netlabels ; le plaisir d'écoute s'en approche ; la complexité de production reste l'écart principal. Le détail et la démarche sont dans `docs/RECHERCHE-AGENTS.md`.

## Reproduire

```bash
# l'ancienne version du moteur dans un dossier à part
git worktree add /tmp/avant 5d908bb
ln -s "$PWD/node_modules" /tmp/avant/beatcrew/node_modules
# 90 morceaux par version, puis la comparaison
npx jiti scripts/eval/dump.ts /tmp/avant/beatcrew /tmp/avant.json 6
npx jiti scripts/eval/dump.ts . /tmp/apres.json 6
npx jiti scripts/eval/compare.ts /tmp/avant.json /tmp/apres.json
```

`dump.ts` appelle `produceBeat` pour chaque style et chaque graine ; `compare.ts` passe chaque morceau dans `reviewPattern`, `scoreMelody` et `collectEvents` et imprime le tableau.

Pour le son face aux vraies productions (Chromium et ffmpeg nécessaires) :

```bash
npm run build
node scripts/eval/demos.mjs dist /tmp/demos apres trap:11 boombap:7:on drill:3 rnb:9 afrobeats:5 house:4
npx jiti scripts/eval/compare-refs.ts src/agents/trained/references.json /tmp/demos avant apres
```

## Limites

- Les indicateurs mesurent la cohérence et la variété, pas l'émotion ni l'originalité. Ils servent à éviter les régressions et à repérer les défauts ; le jugement final se fait à l'oreille.
- Le groove appris vient de batteurs jouant de la batterie acoustique : il convient aux styles joués (boom bap, lo-fi, afro, soul, funk). Les styles programmés (trap, drill, rage) n'en prennent que les nuances.
- Les mélodies restent écrites par des règles : elles sont justes et cohérentes, mais moins surprenantes qu'un compositeur humain. Le mode Claude et les retouches à la main sont là pour ça.

## ScoreCard v1 et suite reproductible (vague 1 entraînement, 2026-12-16)

Réponse à l'audit « scores Critik saturés » (médianes à 100, veto 0/138,
aucun score global ni par rôle, évaluation manuelle non reproductible) :

- **`src/agents/music/scoring.ts`** (`scorecard-v1`) : score global, scores
  des 12 agents, sous-métriques, couverture, hard gates, confiance et
  provenance. Chaque métrique est notée par **distance à une bande cible**
  (bord de bande = 78, centre = 100, décroissance continue hors bande) :
  rien ne sature par construction et « plus » n'est pas toujours « mieux ».
  Une métrique non mesurable vaut **null** et réduit la couverture — jamais
  un 0 ni un 100 inventé ; une partie attendue mais vide est en revanche
  une mesure (présence 0). Le digger sans sample est **non applicable**
  (exclu de la couverture). Mix/master/effets ne sont notés que depuis un
  rapport audio mesuré (`AudioEvidence`, adaptateur
  `audioEvidenceFromMaster`) ; sans rapport, null honnête et confiance
  plafonnée. Réutilise `critic.reviewProject/scoreMelody/syncopation`,
  `ear.musicalEar/earTarget`, `drums.drumReference` et les mesures de
  `mixing.ts`/`dsp/analysis.ts`/`dsp/listen.ts` quand elles sont fournies.
  Nouveaux scores calculables en notes : basse (lock par style, fit,
  registre, densité, glides), arrangement (arc d'énergie mesuré par
  section, lift, transitions, densité du sommet), sound (séparation des
  registres, masquage symbolique, diversité de timbres, kit, placement).
  **Monde jugé sur son blueprint** : fidélité au cycle (précision sur les
  pas des couches, accents, périodicité), échelle en cents microtons
  inclus, registre/densité/ornements du blueprint, basse sur les accents
  du cycle (aucun lock kick), aucune valence de genre de base.
- **`scripts/eval/briefs.ts` + `harness.ts`** (`eval-notes-v1`) : suite
  versionnée reproductible — 15 genres × 4 graines, 16 blueprints monde
  × 3 graines (genre de base en rotation), 13 cas limites — sortie JSON +
  Markdown (médiane/p10 par genre, par blueprint, par rôle et en global,
  couverture/confiance, saturation, hard gates), mutants dégradés en
  deltas appariés, et `--baseline <rapport.json>` pour comparer deux runs
  brief par brief. Lancer : `npm run eval:notes -- --out /tmp/eval`
  (~20 s, aucun rendu audio, rien écrit dans le dépôt par défaut hors
  `eval-out/`).

### Baseline avant entraînement (moteur `80262c3`, 121 briefs, notes seules)

Score global : **médiane 88,3, p10 84,3, min 77,7, max 92,7**.
Couverture médiane 80,0 %, confiance médiane 70,0 % (mix/master à null).
Saturation : 0 % des globaux ≥ 95, 0 % des scores de rôle à 100 — contre
des médianes Critik à 100 avant.

| Groupe | n | Médiane | p10 |
|---|---:|---:|---:|
| Genres (15 × 4) | 60 | 89,5 | 86,9 |
| Monde (16 × 3) | 48 | 85,4 | 83,1 |
| Cas limites | 13 | 90,8 | 87,5 |

| Rôle | Médiane | p10 | Lecture |
|---|---:|---:|---|
| Directeur | 91,8 | 83,1 | intention suivie, valence parfois loin |
| Producteur | 92,6 | 90,6 | livraison intègre, peu discriminant (intégrité) |
| Sound | 85,0 | 70,9 | masquage/registres : vrai point faible monde |
| Harmonie | 89,4 | 80,1 | couleur vs références en retrait |
| Mélodie | 90,3 | 74,7 | forte en genre, clairsemée/faible sur certains blueprints |
| Basse | 88,3 | 82,5 | lock/fit solides, registre parfois hors bande |
| Batterie | 94,2 | 89,7 | le plus fort, déjà optimisé sur ses références |
| Digger | — | — | non applicable (sampling off dans la suite) |
| Arrangeur | 79,2 | 71,8 | **plus faible** : arc/lift monde quasi plats (tuilage) |
| Mix | — | — | null sans rapport audio (honnête) |
| Master | — | — | null sans rapport audio (honnête) |
| Critik | 83,5 | 65,0 | discrimination encore faible sur le monde |

Par genre (médiane globale) : trap 90,8 · phonk 90,7 · reggaeton 90,4 ·
afrotrap 90,1 · boombap 90,1 · rage 90,0 · lofi 89,8 · drill 89,7 ·
jerseyclub 89,4 · rnb 89,1 · ukg 88,6 · afrobeats 88,3 · amapiano 88,1 ·
house 87,1 · dnb 83,5.
Par blueprint : afrobeat 87,8 · celtique 87,1 · cinematique 86,9 ·
jazz-classique 86,8 · piano-nuit 86,8 · flamenco-celtique-balkan 85,8 ·
gamelan 85,7 · amapiano 85,4 · maghreb-levant 85,3 · latin-caraibes 85,1 ·
guitare-cloud 85,0 · balkan-aksak 84,7 · electro-rock-pop 84,6 ·
drill-sombre 84,4 · inde 83,4 · asie-est 82,3.

Discrimination (mutants, deltas appariés médians sur le rôle visé) :
mélodie mélangée **−10,8** (67 % perdent ≥ 3 pts ; les mélodies monde
déjà clairsemées/faibles bougent peu), basse retirée **−88,5** (100 %),
cycle monde cassé **−38,2** (100 %), densité effondrée **−13,7** sur
l'arrangeur (100 %).

Hard gates : 4 échecs `notes-valides`, tous sur
`flamenco-celtique-balkan` — l'humanisation monde pousse des notes du
pas 0 en négatif (step −0,033) quand le pas 0 n'est pas un accent du
compás. Trouvaille réelle de la baseline, à corriger dans une vague
génération (hors périmètre vague 1).

Limites : notation symbolique (notes) — elle ne prouve ni le son ni le
goût ; les bandes cibles sont des choix documentés dans `scoring.ts`, à
recalibrer quand l'écoute/feedback de Lorenzo fournira une évidence
externe ; producteur/directeur mesurent surtout le respect du brief et
l'intégrité, donc discriminent moins que les rôles musicaux.

## Vague 2 entraînement (2026-12-16) : pipeline mesuré, verrous, monde, goût

Périmètre : ordre du pipeline, verrous persistants, auto-crew monde,
pont goût Spotify/CrewOS, bug flamenco, templates-briefs. Pas de
changement de composition des notes (hors flamenco) : les deltas notes
ci-dessous sont donc quasi nuls, et c'est le résultat honnête attendu —
la vague corrige ce qui était livré après mesure, pas les notes.

### Mesure avant/après (`npm run eval:notes`, deltas appariés, 121 briefs)

| Mesure | Avant (`35ba3dd`) | Après | Delta apparié |
|---|---|---|---|
| Global médiane / p10 | 88,3 / 84,3 | 88,3 / 84,3 | médiane 0,0, p10 0,0 |
| Monde médiane / p10 | 85,4 / 83,1 | 85,4 / 83,1 | 0,0 |
| Flamenco médiane | 85,8 | 86,2 | producteur max +6,7 |
| Producteur médiane / p10 | 92,6 / 90,6 | 92,7 / 90,7 | — |
| Hard gates `notes-valides` | 4 échecs (flamenco) | **0 échec, exit 0** | — |
| Arrangeur (plus faible) | 79,2 / 71,8 | 79,2 / 71,8 | 0,0 (vague suivante) |

### Ce qui a changé (hors notes, donc hors ScoreCard)

- **Ordre pipeline** : règles genre → rack d'effets auto → goût → mix
  mesuré → mastering mesuré → review (`producer.mixMasterMeasured`).
  Avant, la session appliquait le rack générique après le master :
  le projet livré n'était pas celui mesuré. Retouches Claude/gateway/
  locale : rack + verrous puis remaster/review si un paramètre audio a
  bougé. Régression testée par rendus de mesure capturés
  (`tests/pipeline-order.test.ts`).
- **Rack genre/blueprint-aware** : sidechain/drives/retours viennent du
  profil du genre ou de la palette du blueprint ; les retours FX ne
  proposent que les champs définis par le contexte (tone/ducking/
  ping-pong monde/genre jamais écrasés) ; confiances inventées
  supprimées, la raison cite la source.
- **Verrous persistants par rôle+genre/blueprint** (`roleLocks`, valeurs
  exactes, mode manuel inclus) : posés dans le Mixer, restaurés à la
  génération suivante malgré les nouveaux `track.id`, respectés par le
  mix mesuré et le goût.
- **Auto-crew monde** : rotation 31 emplacements (15 genres + 16
  blueprints profonds via `worldBlueprintId`) + emplacement goût,
  énergie/complexité tournantes, énergie bornée à la plage blueprint,
  ambiance apprise au lieu de « mélancolique » imposée.
- **Pont goût unique** : `learning.taste` CrewOS miroité et mappé en
  affinités genre/blueprint/ambiance bornées dans le `Taste` de
  génération ; seed Spotify appliqué une fois au premier lancement
  avec provenance, artistes ignorés, aucun verdict fabriqué.
- **Templates = briefs complets** (genre/ambiance/énergie/complexité/
  structure/sampling/BPM cohérent/blueprint/sections/palette) ;
  podcast/DJ/film incohérents retirés ; parcours 5 min en
  valider/écouter/garder.

Limites : mix/master toujours à null dans la suite notes (pas de rendu
audio) — l'ordre mesuré est prouvé par test unitaire à rendus capturés,
pas par la ScoreCard ; l'arrangeur monde reste le rôle le plus faible ;
validation réelle Xiaomi/PC et écoute A/B toujours en attente.

## Vague 3 entraînement itératif (2026-12-16) : tournoi, arrangeur monde, groove, goût

Périmètre : tournoi/itération automatique bornée, arrangeur monde
depuis le blueprint, WorldDeep complet (presets/palette/contre-chant),
groove systématique, goût bandit + features + récompense. Automatique
partout, verrous inchangés, pas de paroles, monde d'abord.

### Mesure avant/après (`npm run eval:notes`, 121 briefs, deltas appariés)

| Mesure | Avant (`d969c1d`) | Après | Delta apparié |
|---|---|---|---|
| Global médiane / p10 / min | 88,3 / 84,3 / 77,7 | **90,0 / 87,8 / 84,4** | médiane **+1,2**, moyenne +2,1, max +10,7 |
| Monde médiane / p10 | 85,4 / 83,1 | **90,1 / 87,4** | — |
| Genres médiane / p10 | 89,5 / 86,9 | 89,7 / 87,8 | — |
| Arrangeur médiane / p10 | 79,2 / 71,8 | **90,9 / 79,3** | moyenne +7,0 |
| Mélodie médiane / p10 | 90,3 / 74,7 | 91,7 / 84,1 | moyenne +3,4 |
| Critik médiane / p10 | 83,5 / 65,0 | 90,1 / 79,5 | médiane +1,7 |
| Sound médiane | 85,0 | 86,6 | moyenne +1,6 |
| Batterie médiane | 94,2 | 93,7 | −0,8 (métrique pocket plus stricte, honnête) |
| Hard gates | 0 échec | **0 échec** | — |
| Saturation | 0 % | 0 % | — |

Discrimination mutants (deltas médians rôle visé) : mélodie mélangée
−10,8 → **−15,8**, densité effondrée −13,7 → **−18,1**, basse retirée
−89,7, cycle cassé −32,3. Durée suite : ~16 s → ~30 s (tournoi au
stade notes, budget 3 s/beat borné).

### Ce qui a changé

- **Tournoi borné** (`tournament.ts`, branché dans `produceBeat` avant
  le mix/master mesurés) : 3 candidats par graines filles
  déterministes, ScoreCard, réparation ciblée du rôle musical le plus
  faible (redo*, opérateurs arrangement/sound, reseed blueprint en
  monde), max 2 rounds, budget 3 s, arrêt seuil 91,5/plateau/budget,
  annulable entre candidats, motifs veto pénalisés au classement
  (jamais échangés contre du global), journal persisté
  `crew.tournament`, variante Pareto-diverse conservée en session
  pour A/B (`swapParetoVariant`, remaster mesuré, réversible).
- **Arrangeur monde** : forme `bp.arrangement` réalisée (section +
  pattern par section, graine fille par section, densité des couches
  suit la section, transitions `transitionIn`, outro de résolution si
  le blueprint finit au sommet, durée ~2 min proportions gardées).
  Groove template répété + dernier cycle varié (mouvement ~0,5 au
  lieu de 1), densification 1:2:4 aux sommets des traditions
  concernées, phrase A A' B B' fins ancrées, ancrage
  tonique/bourdon sur les accents, basse ancrée au cycle (clave
  exceptée : tumbao respecté).
- **WorldDeep complet** : presets internes par instrument du
  blueprint (koto/guzheng→koto, oud/sitar→nylon, ney/bansuri→flûte,
  métallophones→vibraphone, cuivres→brass/horns, log drum, upright…),
  registre/pan du blueprint, contre-chant réel (réponses dans les
  respirations, mouvement contraire, cents du système), sample/chops
  incompatibles retirés, palette mix complète dans le pipeline
  mesuré (rack : pan, monoBelow, présence/air, ducking, retours
  tone/ping-pong/ducking ; `autoMaster` blueprint : glue, saturation,
  largeur, plafond, EQ, loudness cible — plus d'écrasement par le
  genre de base).
- **Groove** : fin du « % hors grille » récompensé. `analyzePocket`
  mesure l'offset systématique borné par rôle×position après retrait
  du swing MPC (cohérence, bornes, magnitude vs pocket attendu du
  style — droit excellent en programmé, insuffisant en joué —,
  retard des subdivisions vs courbe de swing). Critic et métrique
  ScoreCard `pocket` (genre + monde) branchés dessus ; humanisation
  monde systématique par rôle×position, accents exacts.
- **Goût** : features mesurées du candidat dans chaque verdict
  garder/jeter ; bandit léger par genre (bras lane/preset/buckets
  énergie-complexité/structure/world, décroissance 0,98) avec
  exploration UCB bornée ±0,06 journalisée ; modèle de récompense
  logistique seulement sur ≥16 verdicts réels des deux classes,
  bonus borné ±0,8 pt au classement du tournoi. AUC validée sur
  données **synthétiques étiquetées comme telles** (test) — elle
  valide le code, pas le goût de Lorenzo.

Limites : mix/master toujours à null dans la suite notes (palette
prouvée par tests unitaires sur les réglages livrés, pas par rendu
audio) ; le tournoi optimise la ScoreCard notes — risque Goodhart
mitigé par variante Pareto, motifs veto et écoute de Lorenzo, pas
éliminé ; directeur médiane en léger retrait (90,1 vs 91,8, delta
apparié médian 0) ; budget bundle : entrée/graphe déjà au-dessus des
plafonds à la baseline, total JS+CSS franchi par la vague (+~68 Ko)
— split lazy à faire, plafonds non relevés en silence ; validation
réelle Xiaomi/PC et A/B à l'oreille toujours en attente.
