# Audio Excellence BeatCrew

## Objectif

Travailler la sonorité de façon mesurable, sans prétendre qu'un score
automatique remplace l'écoute de Lorenzo sur casque, enceintes, Xiaomi
15T Pro, PC et voiture.

## Chaîne auditée

- Synthèse et oscillateurs : helpers DSP purs avec PolyBLEP pour
  square/saw, en complément des oscillateurs WebAudio déjà bandlimités.
- Saturation : sur-échantillonnage 2× borné dans les helpers DSP.
- Anti-clics : fades courts déterministes.
- DC offset : bloqueur DC testé.
- Gain staging : baisse vers un plafond, jamais de relèvement automatique.
- Master signature : presets rap FR mélancolique, trap cloud, drill
  sombre et boom-bap poussiéreux.
- Listening Worlds : simulations approximatives studio, téléphone,
  voiture, club et écouteurs, appliquées de façon annulable.

## Mesures QC

L'écran **Projet → Studio OS** rend le morceau et mesure :

- peak dBFS ;
- true-peak approximatif par interpolation cubique 4×, explicitement
  approximatif et non certifié broadcast ;
- RMS, crest factor, DC offset, échantillons clippés ;
- corrélation stéréo et perte mono ;
- score QC et problèmes détectés.

Ce n'est ni un LUFS certifié ni un true-peak de diffusion. La validation
finale reste l'écoute A/B et, si besoin, un outil de mesure externe.

## Exports

- WAV 16 bits avec dither TPDF.
- WAV 24 bits avec dither TPDF.
- WAV 32 float avec headroom préservé au-dessus de 0 dBFS pour échange
  DAW, valeurs non finies assainies.
- Stems ZIP WAV 24 bits.
- Manifest DAW, MIDI et MusicXML depuis Studio OS.

Les projets et presets existants restent compatibles : les presets
signature ne modifient que le master, de façon annulable.

## Tests

`tests/studio-os-autonomous.test.ts` couvre PolyBLEP/oscillateur, DC,
saturation, anti-clic, QC, true-peak approximatif, gain staging, WAV
24 bits et WAV 32 float avec headroom.

## Validation restante

- A/B aveugle sur les presets signature.
- Écoute Xiaomi 15T Pro, casque, enceintes, PC et voiture.
- DAW réels : FL Studio, Ableton, Reaper.
- Contrôleurs MIDI physiques et latence.

## Rack d'effets auto / assisté / manuel

L'écran Mix contient un rack par piste sélectionnée :

- EQ, compression, saturation, chorus, phaser, flanger, delay
  tempo-sync ping-pong/ducking, reverb convolution légère avec
  pré-delay, largeur stéréo, transient, sidechain et crush ;
- retours reverb/delay et master/limiter réglés par les agents en Auto ;
- modes par projet et par piste : **Auto agents**, **Assisté
  suggestions**, **Manuel total** ;
- verrouillage par paramètre : les agents ne peuvent pas écraser les
  réglages de Lorenzo, restauration des verrous après action agent ;
- bypass rack, snapshots A/B, presets, automation reverb/delay,
  undo global, explications des choix auto ;
- apprentissage depuis les corrections manuelles ;
- MIDI Learn CC par paramètre ;
- budget CPU estimé, effets coûteux seulement quand actifs, sends
  reverb/delay partagés.

En Manuel total, Lorenzo touche tout et les agents n'appliquent pas les
suggestions. En Assisté, ils expliquent sans appliquer. En Auto, ils
appliquent sauf verrous, bypass et mode manuel de piste.

## Realistic Audio Engine
Cordes/membranes modélisées, multisamples licenciés round-robin/vélocités/articulations/legato/humanisation, convolution IR FFT, neural DSP MLP léger, rendu hybride par piste, freeze/bounce réversible et QC A/B réalisme. Presets rap FR mélancolique, guitare cloud, drums acoustiques drill et texture cinématique hybride. Validation finale : écoute A/B de Lorenzo.
