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
