# Libre3 + Ux3 — entraînement libre approfondi, fiabilité vécue

Base `dc26c1f`, branche `zephyr/libre-ux3`. Libre par défaut, genres
en option, automatique partout, zéro fonction perdue, aucune parole,
aucun DSP touché (le goût change *quels* mélanges sont tirés, pas le
rendu). Aucun plafond bundle relevé.

## Angles morts mesurés avant (mêmes graines)

- **Goût bimodal invisible** : verdicts simulés étiquetés gardés
  lent/clairsemé (82 BPM) ET rapide/dense (152 BPM), milieu jeté.
  Le centroïde gardé tombait au milieu rejeté ; plans libres
  (600 graines) part BPM 100–135 = 45,0 % contre 46,3 % sans goût,
  écart-type BPM inchangé (23,1). Récompense linéaire : AUC hold-out
  simulée 0,44 (pire que le hasard), p(gardé) ≈ 0,5 partout.
- **Goût « milieu » invisible** : extrêmes jetés, centre gardé.
  AUC linéaire hold-out 0,54 ; plans quasi inchangés.
- **Collision d'id `amapiano`** : genre ET blueprint monde. En id nu
  dans les verdicts, jeter le monde évitait le genre (et l'inverse),
  le détail du mélange affichait deux fois le même nom, parts
  arrondies somme jusqu'à 101 %.
- **Graine auto-crew du jour unique** : après Jeter, « Demander un
  morceau » régénérait quasi le même morceau le même jour ; un échec
  déterministe se répétait à l'identique au Réessayer.
- **Clics muets** : transport mini (lecture/mode/pattern) et bannière
  téléchargements avalaient les échecs d'import dynamique en silence.
- **Étiquettes genre en libre** : le lecteur d'Écouter affichait le
  genre d'ancre en tête de meta, les récents affichaient `· trap` ;
  l'état vide de Créer disait « Choisis un style ».
- **Bannière mise à jour** : « Plus tard » non mémorisé (re-harcèle à
  chaque ouverture), bouton Mettre à jour encore actif après succès.
- **Tactile PC < 40 px** : densité Créer ≥ 1100 px à 36/38/32 px,
  pas BPM du transport 32 px de large.
- **Avis persisté invisible** : rouvrir Créer redemandait J'aime /
  Pas pour moi comme si le verdict n'avait pas été appris.
- Recherche : curseur pouvant viser hors liste si les résultats
  rétrécissent ; surfaces désactivées pendant la restauration sans
  raison affichée ; date récente invalide possible (« Invalid Date »).

## Changements

- `taste.ts` : exemplaires caractéristiques gardés/jetés bornés
  (24/classe, poids de récence) dans le signal libre ; récompense
  quadratique bornée (carrés énergie/complexité/BPM/densité +
  interactions, dimension fantôme toujours à poids 0) ; sources
  libres namespacées `kind:id` (anciens verdicts en id nu toujours
  lus en repli).
- `free.ts` : pondération par proximité noyau aux exemplaires
  (σ = 0,7, force bornée par la récence, centroïde en repli) ;
  lookup goût namespacé par type ; détail « amapiano (monde) » ;
  parts du mélange renormalisées à 100 % exact.
- `auto-crew.ts` + `session.ts` : variante de tentative persistée
  (compteur survivant à garder/jeter), autre graine et autre point
  de rotation à chaque tentative ; même (jour, variante) = même
  proposition.
- UX : toasts sur échecs de chunk (transport, téléchargements),
  étiquette libre au lecteur, récents sans genre, état vide Créer
  cohérent, avis persisté réaffiché, « Plus tard » par version +
  état terminé, tactile ≥ 40 px PC, curseur recherche borné,
  raisons sur surfaces désactivées, date invalide dite.
- Harnais `eval:libre` : cohérence/diversité plans (4000 graines),
  distributions goût bimodal/milieu simulées étiquetées.

## Mesures après (mêmes graines, verdicts simulés étiquetés)

- Bimodal (600 plans) : part BPM 100–135 45,0 % → **34,3 %**
  (base 46,3 %), > 140 BPM 24,5 % → 33,5 %, écart-type BPM
  23,1 → 24,7, ancres 15/15 (pas de verrouillage).
- Milieu (600 plans) : part 100–135 47,2 % → **51,0 %**,
  > 140 BPM 20,3 % → 12,5 %, écart-type 23,2 → 21,6.
- Récompense : p(gardé) bimodal 0,73 / 0,24 / 0,76 (lent/milieu/
  rapide) contre ≈ 0,5 partout avant ; AUC hold-out simulée
  bimodal 0,44 → 0,74–0,80, milieu 0,54 → 0,72–0,81, goûts
  linéaires inchangés (≈ 0,95).
- Goûts linéaires toujours bornés : gardés rapides plans
  131,9 BPM moyen, gardés lents 109,3, swing gardé 54,6 → 56,6,
  ancres 15/15 dans tous les cas.
- Plans sans goût (4000 graines) : entropie ancres 3,893 bits,
  912 ensembles de sources, écart BPM de fusion moyen 25,4,
  part > 60 BPM 4,9 % (cohérence libre2 préservée).
- Libre vs imposé mêmes graines (harnais, 6 graines boucle,
  coupé par timeout pendant les WAV) : score effectif médian
  libre 91,9, trap imposé 92,9, genre tournant 91,7 — le trap
  imposé garde un léger avantage de score interne, dit tel quel.
- WAV A/B mêmes graines sans goût vs goût bimodal simulé +
  morceau libre complet : `~/workspace/your_files/libre3-2026-12-18/`
  (README avec limites du rendu Node simplifié).

## Sources (recherches du 2026-12-18)

- Évaluation musique générative : cohérence, diversité, fidélité
  sont des dimensions distinctes, aucun score unique ne suffit —
  https://arxiv.org/pdf/2506.05104v4.pdf
- Exploration/exploitation et boucle de rétroaction des
  recommandeurs (le goût exploité seul se confirme lui-même) —
  https://dl.acm.org/doi/fullHtml/10.1145/3383313.3412214
- Cibles tactiles : WCAG 2.2 AA 24 px minimum, AAA 44 px, Android
  48 dp / Apple 44 pt — le cap maison ≥ 40 px est le plancher vécu —
  https://windware.dev/blog/touch-target-size-for-mobile-service-pages/

## Limites honnêtes

- Goût mesuré sur verdicts **simulés** étiquetés, pas les verdicts
  réels de Lorenzo ; σ du noyau et termes quadratiques sont des
  choix bornés à recalibrer sur son usage.
- Scores = ScoreCard interne, pas un jugement d'oreille ; les WAV
  du harnais sont rendus par le pipeline Node simplifié (voir
  README généré), le rendu de référence reste l'export de l'app.
- Aucune capture : pas de navigateur/Xiaomi ici, aucune inventée.
  À valider sur Xiaomi/PC : parcours ouvrir → écouter →
  garder/retoucher/jeter, bannières, tactile réel, goût vécu.
