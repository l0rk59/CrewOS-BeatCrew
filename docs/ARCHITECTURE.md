# Architecture de BeatCrew

Une seule base de code TypeScript (React + Web Audio) tourne partout :

- **Android** : dans une WebView, via Capacitor (construit par le CI) ;
- **Windows** : dans Electron (construit par le CI) ;
- **Linux et macOS** : dans Electron aussi, mais seulement empaquetés en
  local (`dist:linux`, `scripts/package-desktop.mjs mac`) : le CI ne les
  construit ni ne les teste, et aucun artefact n'en est publié ;
- **un navigateur** : directement.

```
src/
  core/          modèle du projet, théorie musicale, ligne de temps (sans audio)
  audio/
    dsp/         DSP en TypeScript pur : synthèse de batterie, filtres, analyse
                 (transitoires, tempo, tonalité, LUFS), étirement, vinyle, WAV
    engine/      moteur Web Audio : voix, graphe de mixage, scheduler,
                 lecture en direct, rendu hors ligne
    midi.ts      export MIDI
    samples.ts   bibliothèque de samples du projet
    io.ts        import de fichiers, micro
  agents/
    genres.ts    ce que l'équipe sait des 15 styles
    music/       batteur, harmoniste, mélodiste, bassiste, digger, sound designer,
                 arrangeur, mix et mastering, critique
    producer.ts  Maestro : orchestration, modifications en langage naturel (hors ligne)
    claude/      mode Claude : outils, prompts, boucle d'agents, modèles et coût
  state/         store (Zustand + Immer, annuler / rétablir sur 80 étapes), sauvegarde IndexedDB,
                 exports, session (lien entre agents, moteur et interface)
  ui/            écrans React
electron/app/    fenêtre Electron (sauvegarde native, micro, MIDI)
android/         projet Android (Capacitor)
```

## Le projet

Tout ce que l'utilisateur ou un agent peut changer est du JSON
(`src/core/types.ts`) :

- **pistes** de quatre sortes :
  - `drum` : un son de batterie synthétisé, ou un sample ;
  - `synth` : synthé soustractif ou FM ;
  - `bass` : 808, sub, reese, log drum, contrebasse ;
  - `sampler` : one-shot, chromatique ou chops ;
- **patterns** : des boucles de notes ;
- **sections** : le morceau, chacune jouant un pattern avec des pistes
  coupées et des transitions ;
- **réglages** : la table de mixage, le master et les retours d'effets.

L'audio des samples est rangé à part (`samples.ts`) et sauvegardé dans
IndexedDB.

Le temps se compte en doubles croches (16 par mesure). Une note a un début
et une longueur, éventuellement fractionnaires (rolls, triolets), une
hauteur MIDI, une vélocité et un éventuel glissé.

## Le son

- `core/timeline.ts` transforme patterns et sections en événements datés. Il
  applique le swing façon MPC (une déformation continue du temps, compatible
  avec les rolls) et regroupe les notes glissées.
- `engine/scheduler.ts` joue ces événements sur un contexte audio :
  - choke des hi-hats ouvert et fermé ;
  - pistes monophoniques ;
  - sidechain déclenché par le kick ;
  - transitions de section (filtre, riser, impact, blanc).
- La lecture en direct (`engine.ts`) programme les événements 140 ms à
  l'avance (look-ahead) et relit le projet à chaque passage : une
  modification s'entend au tour de boucle suivant.
- L'export et l'écoute des agents (`render.ts`) construisent **le même
  graphe** sur un `OfflineAudioContext`. Ce qu'on entend est donc ce qu'on
  exporte.
- Le graphe de mixage (`graph.ts`) comprend :
  - par piste : coupe-bas, EQ 3 bandes, saturation, compression, coupe-haut,
    sidechain, panoramique, chorus, volume, envois ;
  - reverb à convolution (réponse impulsionnelle générée) et delay
    ping-pong ;
  - master : glue, EQ, saturation, filtre de transition, vinyle, largeur
    stéréo, limiteur et soft-clipper.
- La saturation, la compression, le chorus et la reverb ne sont branchés
  que s'ils servent. Cela allège les téléphones et les rendus.

## Les agents locaux

Chaque agent est une fonction déterministe pour une graine donnée. Les
règles musicales qu'ils appliquent sont dans
[DIRECTION-ARTISTIQUE.md](DIRECTION-ARTISTIQUE.md) ; voici où elles vivent.

| Fichier | Rôle |
| --- | --- |
| `agents/producer.ts` | Maestro : pipeline, révisions en français, `songFromLoop` (un morceau construit autour d'une boucle) |
| `agents/music/direction.ts` | Visio : les 29 lanes, le dosage du groove par style, les formes de morceau, la fiche DA (`planDirection`) |
| `agents/music/compose.ts` | La composition partie par partie avec contrôles qualité (`composeSong`) |
| `agents/music/groove.ts` | Les modèles appris sur de vrais batteurs (`trained/grooves.json`) : placement, nuances, grooves et fills |
| `agents/music/drums.ts` | Kicko : motif de base, réponse, fins de phrase, fills, modes par partie, prises notées |
| `agents/music/harmony.ts` | Harmo : grilles, grille contrastée, turnaround, gamme de l'accord, comping qui laisse la place à la mélodie |
| `agents/music/melody.ts` | Mélo : motif, question / réponse, séquences, ossature des couplets, contre-chant, registres |
| `agents/music/bass.ts` | Subby : basse par style, couplet allégé, tenue, glissé de fin de partie |
| `agents/music/critic.ts` | Critik : notes des prises et des brouillons, revue de chaque partie et du morceau (`reviewProject`) |
| `agents/music/mixing.ts` | Mixo et Masta |
| `agents/music/digger.ts` | Crate |
| `agents/music/sounds.ts` | Sona |

Le projet garde la fiche DA (`crew.vision`) et les notes de l'écoute finale
(`crew.review`). Chaque pattern sait quelle partie il joue (`part` : intro,
hook, verse, bridge, outro, build, drop, break, loop) et son énergie : les
révisions (« refais la batterie ») réécrivent chaque partie selon son rôle,
et respectent ce que l'utilisateur a vidé à la main.

Ordre de travail de Maestro :

1. décision du sample (il change toute la direction) ;
2. fiche DA de Visio, tempo, swing, tonalité ;
3. sound design (palette, kit accordé, toms si le style joue de vrais fills) ;
4. sample (si demandé) ;
5. composition partie par partie (`composeSong`) : grilles, mélodie du
   refrain avec contrôle qualité, puis pour chaque partie batterie, basse,
   mélodie, contre-chant, accords, sample, et contrôle de cohérence ;
6. sections et transitions ;
7. mix, puis master ;
8. écoute finale et verdict d'A&R.

Les agents qui « écoutent » utilisent le rendu hors ligne et les mesures de
`dsp/analysis.ts` : l'ingé mix mesure chaque piste seule en LUFS, l'ingé
mastering ajuste le limiteur sur 4 mesures du refrain, le digger analyse le
disque qu'il vient de presser.

## Le son des instruments

- **Instruments modélisés** (`audio/dsp/instruments.ts`) : piano (cordes
  désaccordées, partiels étirés, marteau), piano électrique (FM), cloches,
  boîte à musique, kalimba, marimba (modes de lames), guitare et harpe
  (Karplus-Strong à accord fractionnaire). Une note est rendue tous les trois
  demi-tons et en deux forces, une fois pour toutes (`buffers.ts`,
  `warmInstruments` avant la lecture et les rendus), puis jouée comme un
  sampler à travers le filtre et l'enveloppe du preset (`voices.ts`,
  `playModel`).
- **Batterie** : chaque coup choisit une variante de timbre (round robin
  déterministe selon sa position) et une force (`dsp/drums.ts`,
  `drumVariant`).
- **Swing** sur les doubles croches ou sur les croches (`swingUnit`), et
  transitions de section : cymbale inversée (`swell`) et fondu (`fadeOut`).

## Le mode Claude

- **Outils** (`agents/claude/tools.ts`) : chacun a un schéma Zod. Il est
  converti en JSON Schema pour l'API et sert aussi à valider l'entrée avant
  l'exécution, car les entrées arrivent en streaming (`eager_input_streaming`).
  Un outil lit ou modifie le projet, ou lance un moteur local.
- **Boucle** (`agents/claude/crew.ts`) :
  - écrite à la main, pour journaliser chaque étape dans le studio et
    pouvoir arrêter ;
  - streaming, réflexion adaptative (résumée), cache de prompt automatique ;
  - repli serveur en cas de refus (`fallbacks: "default"`, sauf Haiku) ;
  - tous les résultats d'outils d'un tour renvoyés dans un seul message.
- **Délégation** : l'outil `delegate` de Maestro lance un sous-agent
  parmi les 7 spécialistes (batteur, bassiste, harmoniste, mélodiste,
  sampleur, sound designer, ingé mix). Le sous-agent a son propre prompt, ses propres outils et sa
  propre boucle, puis renvoie un résumé.
- **Annulation** : chaque modification met à jour l'interface en direct.
  Une session Claude compte pour une seule étape d'annulation.
- **Pourquoi la boucle tourne sur l'appareil** : les outils agissent sur le
  projet ouvert (mémoire de l'app, audio local, rendu hors ligne). Il n'y a
  rien à héberger, et rien d'autre que le texte ne quitte l'appareil.

## Tests

- `npm test` : les tests unitaires de `tests/` (dont `tests/music.test.ts` :
  groove appris, fiche DA, formes, cohérence, moteur, justesse des
  instruments). Leur nombre n'est pas recopié ici : il se lit dans la sortie
  de la commande, pour ne pas devenir faux.
- `scripts/eval/` : le banc d'évaluation musicale avant / après
  ([EVALUATION.md](EVALUATION.md)).
- Détail des tests : [INGENIERIE.md](INGENIERIE.md).
  - DSP : synthèse des 22 types de batterie et percussions (le test de rendu
    en couvre 18 ; le test des 6 machines en couvre 14, rendus par chaque
    machine), WAV, transitoires, tempo, tonalité, LUFS, étirement, vinyle.
  - Ligne de temps et MIDI.
  - Les 15 styles produits par les agents, et les modifications en
    français.
  - Composition des disques du digger.
  - Outils Claude, et la boucle des agents Claude avec un faux client :
    délégation, erreurs d'outils, refus, conversation qui reste valide.
- `node e2e/smoke.mjs` : l'app compilée dans Chromium.
  - Génération par l'interface, lecture, modification, digger, séquenceur,
    annuler.
  - Les 15 styles rendus en audio : pas de NaN, crête sous le plafond.
  - Aucune erreur console, sur PC et sur mobile, avec les captures
    d'écran.
