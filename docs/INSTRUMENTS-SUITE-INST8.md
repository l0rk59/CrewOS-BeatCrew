# Lot inst8 — doux/grave dé-clonés, dynamique dé-inversée, bruit de jeu, finder anti-rival dur, harpe/clavecin VCSL

Base `7c9affa`, branche `zephyr/inf12-inst8`, 2026-12-18.
Aucun instrument déclaré au niveau sans l'oreille de Lorenzo ;
modélisation ≠ enregistré, dit honnêtement. Rien n'est prouvé sur
Xiaomi/PC (téléchargement réel du nouveau pack, OPFS, thermique à
valider en réel). Aucun binaire audio commité. README.md non touché
(le distant a avancé, signalé au parent).

## Diagnostic avant (mesuré, 8 prises, MIDI 60 sauf mention)

Moyennes de corrélation à couche 0,66 toutes ≤ 0,49 (marimba pire),
mais trois poches restantes :

- **Doux (couche 0) pincé/monde quasi-clone** : pizzicato 0,62,
  kora 0,53, guitare 0,51, koto 0,48, oud 0,46, guzheng 0,43,
  marimba 0,46, gender 0,38, qanun 0,38. Paires consécutives
  jusqu'à 0,93 (pizzicato doux).
- **Grave (MIDI 36, couche 0,66)** : gong 0,63, kalimba 0,52,
  piano 0,52, saron 0,51, nylon 0,50, steelpan 0,49.
- **Dynamique inversée par pas de couche** (RMS, MIDI 36-84,
  couches 0/⅓/⅔/1) : clav aigu −1,40 dB, musicbox −1,26, epiano
  −0,98, glockenspiel −0,67, guitare −0,62, qanun −0,59, kora
  −0,50, saron −0,47, tubular −0,42, bell −0,27. Causes mesurées :
  le cap `peak×1,25` défaisait la cible RMS dans l'aigu
  (compensation de registre de la crête), et le fort butait sur le
  plafond absolu 0,92 (bark epiano, attaque musicbox) donc sortait
  en RMS sous le moyen. Dynamique doux→fort par prise min : epiano
  2,18 dB, bell 1,50, musicbox 1,81, nylon 2,49-2,80 (le plus plat).
- **Bruit de jeu absent** : énergie HF d'attaque (30 ms) des
  familles lames/claviers en doux ≈ 0,038, soit la valeur d'un sinus
  pur à 261 Hz — maillet/feutre inaudibles dans la mesure, attaque
  de synthèse propre. En fort gender 0,052, epiano 0,055, bell
  0,069 restaient très bas (les pincées, elles, sont à 0,35-0,69).

## Modélisation

- **Dynamique** : cible RMS bornée par le seul plafond absolu 0,92
  (suppression du cap `peak×1,25`) ; quand la crête empêche
  d'atteindre la cible, genou doux sur les seules crêtes, seuil
  proportionnel au déficit (limiteur de prise réelle, une passe,
  uniquement notes plafonnées) ; cibles RMS epiano/bell/musicbox/
  guitare/saron/gender/handpan/glockenspiel/tubular abaissées
  ~1 dB, ratios de registre saron/glockenspiel adoucis, pente
  dynamique cible plafonnée à 4,6 dB, dynamique cible nylon relevée
  2,6→3,4 dB. Après : aucun pas de couche inversé sur les
  familles auditées × MIDI 36-84 (pire pas +0,02 dB, guitare grave ;
  avant −1,40), dynamique par prise min ≥ 2,78 dB (bell ; epiano
  2,18→3,37, musicbox 1,81→3,50, nylon 2,49→3,03).
- **Doux pincé** : dispersion d'excitation élargie en doux
  (point de pincement, dureté chair/onglet, part de bruit, phase de
  relâcher ×~1,55 en doux, 2e polarisation part/phase élargies).
  Après (doux) : pizzicato 0,62→0,28, guitare 0,51→0,33, koto
  0,48→0,27, oud 0,46→0,21, nylon 0,36→0,18, harpe 0,34→0,17.
  Pool round-robin pizzicato 4→8 prises (court, 1 s).
- **Cordes du monde en doux** : désaccord/balance de chœur, point,
  dureté, bruit et phase d'excitation élargis en doux. Après
  (doux) : kora 0,53→0,40, guzheng 0,43→0,24, qanun 0,38→0,21,
  ngoni 0,16→0,01, sitar 0,13→0,11.
- **Lames/modal** : dispersion d'amplitude des modes supérieurs
  renforcée, tube résonateur ±5 %/gain ×0,35-1,8 par prise, phase
  du fondamental élargie (marimba/gender/gong/kalimba/saron/
  tubular/balafon/steelpan), montée du gong seedée (avant enveloppe
  identique à chaque coup). Après : marimba 0,49→0,40 (doux 0,46→0,36), gender
  0,38→0,26 (doux 0,38→0,26), gong 0,13→0,08 (grave
  0,63→0,57, recul assumé : le grave reste la poche la plus
  clone, aucun pack gong chromatique libre trouvé), kalimba
  0,25→0,14 (grave 0,52→0,38), steelpan 0,26→0,18 (doux
  0,11→0,01), saron 0,25→0,13 (grave 0,51→0,35), balafon
  0,08→−0,02. Piano grave inchangé (0,52) : couvert par
  l'enregistré (droit KW dès l'Essentiel, Salamander en Monde),
  comme nylon grave (0,45, Spanish Classical) et kalimba/steelpan
  graves (VCSL lames / jSteelDrum).
- **Wurli** : modes supérieurs désaccordés par prise comme les
  lames, fondamental légèrement dispersé.
- **Bruit de jeu** : thump/tok de geste, clicks de lame/modal et
  mécaniques epiano/wurli relevés franchement (×3-7 en amplitude :
  après filtrage, ils vivaient ~30 dB sous le fondamental, donc
  inaudibles), surtout en doux. Honnête sur la mesure : l'énergie
  HF totale reste dominée par les modes et la saturation douce du
  finish, le bruit se juge à l'oreille sur les démos ; HF des
  3 premières ms après : −28..−23 dB en doux, −23..−15 dB en fort
  selon famille (bell/celesta/marimba/gender/epiano).
- Hauteur vérifiée (Goertzel 50-450 ms, MIDI 48/60/72, 4 prises,
  familles touchées) : moyennes −2,5..+3 cents, extrêmes ±10 cents
  sur une prise gender grave — pas de biais systématique nouveau.

Reculs assumés : niveau moyen ~1 dB plus bas sur les familles à
cible abaissée (dynamique conservée) ; paires de prises
occasionnelles encore > 0,9 quand deux gestes seedés se ressemblent
(moyennes basses, pool 4-8) — c'est la limite du round-robin seedé,
l'enregistré reste la vraie réponse famille par famille ; le genou
doux de crête colore très légèrement les attaques plafonnées
(epiano fort surtout), à juger à l'oreille.

## Finder anti-rival dur + synonymes

Avant, une famille rivale au même programme GM n'était que
pénalisée (+80) : seule ou mieux échantillonnée, elle répondait
quand même (balafon pour marimba, banjo pour oud), puis le filtre
strict de l'appelant rejetait tout et la bonne famille, deuxième
candidate, n'était jamais essayée. Maintenant exclusion dure en
automatique (choix manuel par nom toujours possible), rivales
ajoutées : bell/glockenspiel/celesta/musicbox entre elles,
harp≠harpsichord (« harpsichord » contient « harp »),
accordion≠saxcordion, flute≠pan flute/recorder, koto≠qanun/
guzheng/ngoni/dan tranh, guitar/nylon/eguitar entre elles,
epiano≠wurlitzer/cp80/pianet, pizz≠arco. Et synonymes réels des
noms de presets dans la préférence : epiano→electric piano/rhodes,
nylon→classical guitar/spanish, eguitar→electric guitar/emily,
pizzicato→pizz, strings→string ensemble — avant, ces tokens ne
figuraient dans aucun nom de pack et le bonus ne s'appliquait
jamais.

## Pack enregistré supplémentaire (licence relue à la source)

- **VCSL Harpe et clavecin** (~174 Mo, Essentiel, après le
  Salamander en Monde/Complet) : harpe de concert (76 694 972 o +
  SFZ, tessiture 28+, 2 couches) et clavecin français (sustains
  87 750 528 o + releases 9 398 996 o + SFZ, 24+), même dépôt et
  commit épinglé que VCSL (`dfcf4a4…`). Licence CC0 relue le
  2026-12-18 dans le README au commit épinglé — la branche sfz n'a
  pas de fichier LICENSE, le README dit « open CC0… Creative
  Commons 0 license » et le téléchargeur le conserve sur
  l'appareil. Chemins/tailles mesurés à l'arbre épinglé ; taille
  annoncée approchée (docs de licence gardés par le filtre non
  comptés). Palier Essentiel ~701 Mo, Complet inchangé (sous-
  ensemble soustrait de VCSL, pas de double comptage).
- **Écarté après vérification** : Gong 1 VCSL (31 Mo) — son SFZ
  relu ne couvre que 3 touches non pitchées (60-62) ; le finder
  strict l'exclurait en automatique et le lecteur transposerait un
  gong. Le télécharger aurait été du poids mort.

## Démos

`~/workspace/your_files/beat-instruments8-2026-12-18/` :
`inst8-{pizzicato,kora,guitar,marimba,gender,epiano,musicbox,gong}-{avant,apres}.wav`
+ README — mêmes partitions/graines/gain par paire (8 répétitions
douces MIDI 60 prises 0-7, phrase 60/64/67/72 doux puis fort),
avant rendu depuis `7c9affa`, mono 44,1 kHz, aucun effet. Aucun
binaire audio dans le dépôt.

## Reste à valider en réel (Xiaomi/PC)

Téléchargement réel du pack harpe/clavecin (reprise, OPFS, quota),
finder sur packs déjà installés (rivales exclues en automatique),
thermique du warm (pool pizzicato élargi), verdict d'oreille sur
les démos inst8 et sur l'enregistré installé. Aucune famille
modélisée déclarée au niveau : la modélisation recule partout où
un pack enregistré couvre la famille, elle reste un pis-aller dit
comme tel ailleurs (kora, ngoni, sitar, oud, qanun, guzheng,
gender, saron, handpan…).
