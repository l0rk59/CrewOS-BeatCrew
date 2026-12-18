# Lot inst7 — familles les plus clones dé-clonées, packs FreePats, finder couverture

Base `ed047a3`, branche `zephyr/inst7`, 2026-12-18.
Aucun instrument déclaré au niveau sans l'oreille de Lorenzo ;
rien de ce lot n'est prouvé sur Xiaomi/PC (téléchargements réels,
OPFS, thermique à valider en réel). Aucun binaire audio commité.

## Diagnostic avant (mesuré, MIDI 60, couche 0,66, 8 prises)

Corrélation moyenne entre prises, toutes familles : piano 0,66,
marimba 0,61, ngoni 0,60, pizzicato 0,56, sitar 0,51, nylon 0,50,
tanpura 0,46 — les pires restantes. En doux (couche 0) c'était
pire : pizzicato 0,92, ngoni 0,83, nylon 0,73, piano 0,72,
sitar 0,68, harpe 0,66. Le piano n'avait aucun geste seedé ni
cible RMS (ratio de niveau entre prises 1,13-1,24, plafond crête
atteint en fort) ; les cordes pincées douces étaient verrouillées
par le triangle de déplacement déterministe de l'excitation KS.

## Modélisation

- **Piano** : geste seedé — dureté de feutre (contact ∝ force^-1/4,
  Hall/Askenfelt), point de marteau ±0,016, balance et désaccord
  de chaque corde de l'unisson, balance/décroissance des partiels,
  part lente de la double décroissance, phase du fondamental
  (contact), table d'harmonie jitterée, bruits de jeu en couleur
  seedée, cible RMS (0,052, ~1 dB sous la médiane mesurée pour
  rendre la dynamique sous le plafond crête). Après : 0,20
  (doux 0,12), ratio RMS 1,06, dynamique doux→fort 3,5 dB,
  centroïde ×2,25, biais de hauteur moyen ≤ 1,3 cent (Goertzel,
  MIDI 48/60/72).
- **Cordes pincées** (guitar/nylon/eguitar/harp/koto/harpsichord/
  clav/pizzicato) : excitation seedée indépendante de la
  vélocité — point de pincement dispersé surtout en doux, dureté
  chair/onglet/médiator (coupure ×0,72-1,35), part de bruit
  d'excitation, **phase de relâcher** (rotation de l'excitation
  initiale, ±0,09-0,17 période selon famille : c'est elle qui
  casse le verrouillage du triangle en doux), 2e polarisation
  élargie (part 0,16-0,58, fente 1-7 cents, phase propre), caisse
  jitterée ±4 %, raclement chair/onglet structuré. Après :
  pizzicato 0,30 (doux 0,62), nylon 0,18 (doux 0,36), guitar
  0,18, harp 0,18, eguitar 0,08, clav 0,07.
- **Cordes du monde** : part de bruit et phase d'excitation par
  chœur, sympathiques plus dispersées (accordage ±6 cents, niveau
  ×0,4-1,7, phase, montée 30-190 ms), fondamental jawari en phase
  propre, seuil d'amorçage du buzz seedé, membrane peau du ngoni
  (résonateurs pilotés par la note). Après : ngoni 0,07 (doux
  0,16 — le recul assumé du lot inst6 est résorbé), sitar 0,06,
  tanpura 0,12, oud 0,19, qanun 0,11, kora 0,23, guzheng 0,20.
- **Lames/modal** : modes supérieurs désaccordés par prise
  (±7 cents, fondamental intact), tube résonateur ±3 %/gain
  ×0,5-1,6, phase du fondamental marimba ±2,35 rad et bell
  ±2,6 rad, pente de brillance celesta renforcée. Après :
  marimba 0,49 (doux 0,39), bell 0,13, gender 0,38 inchangé.
  Toutes les 34 familles sont ≤ 0,49 de corrélation moyenne.
- **Cibles RMS** abaissées ~1 dB là où le plafond crête empêchait
  d'atteindre la cible (handpan 0,078→0,064 : ratio fort
  1,32→1,14 ; vibraphone 0,055→0,049 : 1,22→1,03 à 0,66 ;
  guitar/nylon/sitar/ngoni : ratios graves 1,26-1,54 ramenés
  vers 1,16-1,37 — recul résiduel assumé dans le grave ngoni/
  sitar, le buzz relève le facteur de crête).

Reculs assumés : niveau moyen ~1 dB plus bas sur les familles à
cible abaissée (dynamique conservée) ; paires de prises lames
encore jusqu'à 0,96 quand deux gestes seedés se ressemblent
(moyennes basses, pool 8) ; pizzicato doux à 0,62 reste la plus
clone en doux. Coût rendu : aucun balayage pleine longueur ajouté
(rotation bornée à l'anneau d'excitation, bruits bornés à
l'attaque) ; mesures machine partagée non transposables au Xiaomi.

## Packs enregistrés supplémentaires (licences relues à la source)

Vérifiés le 2026-12-18 via l'API GitHub officielle + fichiers
LICENSE/README au commit épinglé, tailles mesurées à l'arbre
filtré par le téléchargeur :

- **FreePats Upright Piano KW** (Kawai droit, salon, Zoom H1,
  2 couches, 21-108) : CC0 1.0, 32 878 894 o, commit
  `570f6c6…`. Essentiel, avant Salamander : la famille piano
  enregistrée arrive dès ~527 Mo de palier, pas ~1,2 Go.
- **FreePats Button Accordion HN** (Hohner, Jeff Stauffer,
  boucles + relâchements) : CC0 1.0, 4 470 533 o, commit
  `d70d164…`. Essentiel, juste après le nylon.
- **Black and Blue Basses mesuré** : 1 124 158 166 o (le forfait
  prudent de 1 Go du lot inst6 sous-estimait de ~124 Mo) ;
  palier Complet ~14,74 Go, Essentiel ~527 Mo, Monde ~3,20 Go.
- **Écartés après vérification** : FreePats Hang D minor (CC0
  mais 10 touches trouées seulement, le reste silencieux ou
  transposé contre l'avis de l'auteur) et Electric Bass YR
  (CC0 mais tessiture 26-45, transposition absurde au-delà).
  Les télécharger en automatique aurait rendu des pistes
  fausses ou muettes.

## Finder strict : couverture clavier

La couverture (touches couvertes par les zones d'attaque
jouables, densité) est mesurée à l'installation et stockée au
manifeste. Le finder exclut du choix automatique mélodique tout
preset troué (densité < 0,8) ou trop étroit (< 24 demi-tons) :
le lecteur transpose la zone la plus proche, donc un hang ou une
basse étroite assignés à une piste chromatique sonneraient faux,
plus faux que la synthèse ou le SF3 pleine tessiture. Ils restent
trouvables par nom (choix manuel). Couverture inconnue (packs
installés avant ce lot) : aucune exclusion prétendue.

## Démos

`~/workspace/your_files/beat-instruments5-2026-12-18/` :
`inst7-{piano,marimba,ngoni,sitar,pizzicato,nylon}-{avant,apres}.wav`
+ section README — mêmes partitions/graines/gain par paire,
avant rendu depuis `ed047a3`. Aucun binaire audio dans le dépôt.

## Sources consultées (aucun code/preset copié)

- Feutre de marteau non linéaire, temps de contact ∝ force^-1/4
  (Hall & Askenfelt) : https://www.acoustics-music-theory.com/essays/a-hammer-is-not-an-impulse/
  et https://tonalux.org/blog/piano-hammer-nonlinear-felt-spectrum
- Excitation pincée : point de pincement = peigne harmonique,
  dureté chair/médiator = largeur d'impulsion, EKS Jaffe & Smith :
  https://maru.audio/plugins/@maru/pluck ,
  https://tonalux.org/blog/karplus-strong-string-synthesis
- Inventaire des bibliothèques libres (licences relues par
  bibliothèque, Karoryfer CC0 ≥ 2022-11-04, FreePats CC0,
  hang/basses) : https://samplestack.app/news/free-multisample-instrument-sources/
  et https://www.vocals.co/credits ; licences elles-mêmes relues
  dans les dépôts FreePats/Karoryfer épinglés (voir ci-dessus).

## Reste à valider en réel (Xiaomi/PC)

Téléchargement réel des 2 nouveaux packs (reprise, OPFS, quota),
finder sur packs déjà installés (couverture absente des anciens
manifestes jusqu'à réinstallation), thermique du warm, verdict
d'oreille sur les démos inst7 et sur l'enregistré installé.
