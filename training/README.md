# Entraînement des agents locaux

Les agents locaux de BeatCrew combinent des règles de métier (harmonie, mélodie, arrangement : voir `docs/DIRECTION-ARTISTIQUE.md`) et des modèles appris sur des données. Ce dossier contient tout ce qu'il faut pour refaire l'apprentissage.

## Le groove des batteurs

- **Données** : [Groove MIDI Dataset](https://magenta.tensorflow.org/datasets/groove) v1.0.0, Magenta (Google LLC), licence **CC BY 4.0**. 1 150 fichiers MIDI, 13,6 heures de batteurs (dont plus de 80 % de professionnels) jouant au clic sur une batterie électronique Roland TD-11.
- **Crédit** : Jon Gillick, Adam Roberts, Jesse Engel, Mark Gorman, Peter Bamman, *Learning to Groove with Inverse Sequence Transformations*, ICML 2019.
- **Archive** : `groove-v1.0.0-midionly.zip`, SHA-256 `651cbc524ffb891be1a3e46d89dc82a1cecb09a57c748c7b45b844c4841dcc1e`.

```bash
bash training/fetch-gmd.sh /tmp/gmd
node training/train-grooves.mjs /tmp/gmd/groove src/agents/trained/grooves.json
npm test   # vérifie les modèles et ce qu'ils ont appris
```

Le script lit les fichiers en 4/4 (560 fichiers des styles utilisés, 8 859 mesures de groove) et apprend, par famille de styles (hip-hop, funk, soul/gospel, afrobeat/highlife, latin/afro-cubain, reggae, dance, pop), pour chaque fût et chaque double croche :

| Donnée | Signification |
|---|---|
| `p` | probabilité d'un coup sur cette double croche |
| `dt` | décalage moyen par rapport à la grille, en double croches, après avoir retiré le swing et le décalage global de l'enregistrement (le *pocket*) |
| `sd` | écart naturel de placement |
| `v`, `vsd` | vélocité moyenne (0-1) et son écart : accents, ghost notes |

Il garde aussi, pour chaque famille, jusqu'à 40 grooves d'une mesure parmi les plus joués (kick, caisse claire, hi-hat, avec les ghost notes) et jusqu'à 32 vrais fills (caisse claire, toms, kick, crash).

Résultat de l'apprentissage :

| Famille | Mesures | Minutes | Swing mesuré | Écart de placement (kick / snare / hat) |
|---|---|---|---|---|
| funk | 2 348 | 104,5 | 50 % | 24 / 25 / 18 ms |
| latin / afro-cubain | 2 933 | 161,6 | 50 % | 19 / 21 / 18 ms |
| afrobeat / highlife | 1 038 | 44,6 | 50 % | 17 / 21 / 16 ms |
| hip-hop | 817 | 43,8 | 50 % | 21 / 22 / 21 ms |
| soul / gospel | 660 | 29,1 | 55 % | 21 / 23 / 17 ms |
| dance | 524 | 16,5 | 52 % | 15 / 18 / 15 ms |
| pop | 276 | 11,5 | 53 % | 21 / 24 / 21 ms |
| reggae | 263 | 11,0 | 50 % | 20 / 34 / 26 ms |

Le fichier produit (`src/agents/trained/grooves.json`, environ 110 Ko) ne contient que ces statistiques et ces motifs, avec la source, la licence et le crédit. L'attribution est affichée dans l'app (Réglages → Crédits et licences).

## L'oreille et les références de production

L'oreille de l'équipe (`src/audio/dsp/listen.ts`) écoute un morceau entier et en sort un profil :

- tempo au centième (grille ajustée sur tout le morceau) ;
- premier temps (kick, caisse claire sur le contretemps, changements d'accords sur la barre de mesure) ;
- batterie sur la grille des doubles croches, swing ;
- accords mesure par mesure (pics tonaux du spectre, gabarits comparés par cosinus) et tonalité ;
- énergie de chaque mesure et débuts de sections ;
- courbe tonale en tiers d'octave, largeur stéréo, volume, punch (crête / 3 s les plus fortes) et plage de volume (LRA).

`tests/listen.test.ts` la vérifie sur des morceaux synthétiques : tempo, motif de batterie, swing de 62 %, accords et tonalité, intro calme puis beat complet, mono ou large.

Elle a écouté des sorties de netlabels sous licences Creative Commons, publiées sur l'Internet Archive. Seules des mesures sont gardées ; le cadre légal est expliqué dans `docs/JURIDIQUE.md` (§1 bis) et les crédits sont dans `CORPUS.md`.

```bash
# 30 morceaux par style, 4 processus ; reprend là où il s'est arrêté
for w in 0 1 2 3; do npx jiti training/listen-corpus.ts /tmp/corpus 30 $w 4 & done; wait
# réécouter les mêmes morceaux après une amélioration de l'oreille
for w in 0 1 2 3; do npx jiti training/listen-corpus.ts /tmp/corpus2 --relisten /tmp/corpus $w 4 & done; wait
# médianes et quartiles par style, et les crédits
npx jiti training/train-references.ts /tmp/corpus2 src/agents/trained/references.json training/CORPUS.md
```

Le script ne garde que les sorties de netlabels (les envois de la communauté peuvent être des titres commerciaux mal étiquetés), écarte la parole et les morceaux sans pulsation régulière dans la plage de tempo du style (`corpus-rules.ts`), et efface chaque fichier audio après l'analyse.

Résultat : 268 productions retenues sur 527 analysées.

| Style | Morceaux | Tempo | Volume | Punch | Plage de volume | Largeur | Pente tonale | Énergie (10e-90e centile) |
|---|---|---|---|---|---|---|---|---|
| hip-hop | 62 | 96 BPM | -12,0 LUFS | 9,8 dB | 5,1 LU | 6,1 % | -2,65 dB/oct | 6,8 dB |
| drum and bass | 30 | 172 BPM | -12,2 LUFS | 9,3 dB | 6,4 LU | 5,1 % | -2,00 dB/oct | 9,0 dB |
| UK garage | 30 | 134 BPM | -12,2 LUFS | 9,5 dB | 6,6 LU | 4,8 % | -2,10 dB/oct | 8,7 dB |
| lo-fi / trip-hop | 30 | 80 BPM | -12,1 LUFS | 9,3 dB | 5,2 LU | 8,6 % | -2,77 dB/oct | 5,6 dB |
| trap | 30 | 132 BPM | -10,1 LUFS | 8,9 dB | 7,4 LU | 6,4 % | -1,74 dB/oct | 11,3 dB |
| house | 30 | 125 BPM | -12,1 LUFS | 10,6 dB | 5,9 LU | 3,0 % | -3,00 dB/oct | 7,2 dB |
| R&B / soul | 25 | 104 BPM | -13,9 LUFS | 11,1 dB | 4,7 LU | 4,7 % | -2,71 dB/oct | 5,1 dB |
| dancehall / reggae | 19 | 90 BPM | -10,7 LUFS | 9,6 dB | 5,5 LU | 2,4 % | -1,92 dB/oct | 5,5 dB |
| afro | 12 | 118 BPM | -10,9 LUFS | 9,4 dB | 3,7 LU | 5,9 % | -2,38 dB/oct | 2,8 dB |

La largeur est l'énergie du côté (L−R) rapportée au centre (L+R). Le punch est l'écart entre la crête et les 3 secondes les plus fortes. Ce sont des sorties de netlabels, moins fortes que les masters commerciaux : Masta en tient compte (voir `docs/DIRECTION-ARTISTIQUE.md`, mix et mastering).

## Ce qui n'est pas entraîné, et pourquoi

- **Les grilles d'accords** sont écrites à la main à partir de la théorie : le plus grand jeu de données de grilles (Chordonomicon) est sous licence non commerciale.
- **Les mélodies** suivent des règles de composition et une recherche par brouillons notés par le critique : il n'existe pas de corpus de mélodies modernes sous licence libre, et entraîner sur des chansons protégées est exclu.
- **Le timbre** des instruments vient de modèles physiques (`src/audio/dsp/instruments.ts`), pas d'enregistrements.

## Pistes

- Apprendre les goûts de chaque utilisateur sur son appareil, avec son accord.
- Enregistrer des batteurs et des musiciens sous contrat pour des styles absents du jeu de données (trap, drill, amapiano).
