# Libre2 — entraînement libre (lot C, vague infinité)

Base `edf5bbd`, branche `zephyr/libre2`. Périmètre : agents libre par
défaut, goût garder/jeter, tournoi/scorer, harnais. Aucun DSP
instruments/mix touché (seule interface scoring : une métrique
batterie). Genres en option respectés, aucune parole.

## Angles morts mesurés avant (mêmes graines)

Plans libres, 2000 graines (`planFree`, steer 0,6/0,55) :

- Diversité d'étiquettes réelle (entropie ancres 3,892/3,907 bits,
  710 ensembles de sources) mais **incohérence de fusion** : écart BPM
  ancre/partenaire moyen 31,4, p90 61, **12,5 % > 60 BPM**.
- Complexité des plans quasi figée : écart-type **0,076**.
- **Garder = jeter** : les sources des 3 derniers verdicts partaient
  en `avoid` ×0,1 quel que soit le verdict ; l'ancre comptait double
  dans `seen` (genre + freeSources).
- **Goût figé** : 20 gardés rapides anciens + 8 verdicts récents
  inverses → plans à 124,5 BPM contre 123,8 sans goût (centroïde BPM
  gardé 0,306 vs jeté 0,333).
- **Récompense fantôme** : le modèle logistique apprenait un poids de
  1,08 sur le global ScoreCard du gagnant, absent au classement des
  candidats (décalage train/serve + double comptage Goodhart).
- **Tournoi** : 5/12 morceaux libres s'arrêtaient au seuil sans
  variante Pareto (8/12 avec variante) ; réparations acceptées à
  −0,2/round sans plancher cumulé.
- **Harnais** : aucun brief « libre » dans la suite d'évaluation —
  le chemin par défaut n'était jamais traversé.
- **Scorer aveugle** : nouveau mutant `dynamique-inversee` (accents
  batterie en miroir) → delta médian drums **0,0 pt** (l'écart-type
  des vélocités est invariant par miroir).

## Changements

- `free.ts` : cohérence douce du partenaire de fusion et de l'ancre
  monde (pénalité bornée sur écarts BPM/swing, diversité de famille
  conservée) ; caractéristiques devant l'étiquette (±0,9 vs ±0,65,
  avant ±0,7 vs ±1,1) ; rotation douce `recent` ×0,55 vs évitement
  `avoid` ×0,08 ; jitter énergie/complexité élargi.
- `taste.ts` : récence demi-vie 8 verdicts (centroïdes, penchants,
  récompense pondérée, `seen` dédupliqué et décayé) ; `avoid` =
  derniers jetés, `recent` = derniers gardés ; exploration bandit
  UCB agrégée en libre ; `rewardVector` sans global ScoreCard.
- `tournament.ts` : sonde diversité même au seuil (qualité-diversité,
  gagnant monotone) ; Pareto sur descripteur musical en plus des
  rôles (dominée de peu mais loin = conservée) ; plancher cumulé des
  réparations (meilleur vu −0,2). `producer.ts` fournit le descripteur.
- `scoring.ts` (scorecard-v2) : métrique `accents-temps` (lift de
  vélocité temps vs contretemps ; lift réel mesuré +0,03 à +0,29).
- Harnais `eval-notes-v5` : groupe `libre` (12 graines, morceau
  complet), mutants étendus au libre, 3 mutants nouveaux
  (`basse-transposee`, `contre-transposee`, `dynamique-inversee`).

## Mesures après (mêmes graines)

- Plans (2000 graines) : écart BPM fusion moyen 31,4 → **25,1**,
  p90 61 → **49**, part > 60 BPM 12,5 % → **5,5 %** ; entropie
  ancres 3,892 → 3,888 bits, ensembles de sources 710 → 692
  (coût de cohérence assumé, −2,5 %) ; écart-type complexité
  0,076 → **0,105**, énergie 0,108 → 0,122.
- Goût simulé étiqueté : gardés rapides plans 129,6 BPM vs gardés
  lents 114,8 ; scénario de dérive : centroïde BPM gardé 0,071 vs
  jeté 0,262 (direction corrigée, amplitude bornée — 20 anciens
  verdicts ne sont pas effacés par 8 récents, c'est voulu).
- 12 morceaux libres mêmes graines (boucle) : global médian
  91,3 → **91,9**, min 87,3 → 87,8 (plans modifiés par la cohérence,
  pas un effet tournoi pur) ; variante Pareto **8/12 → 12/12**.
- Mutants sur ces morceaux : `dynamique-inversee` drums 0,0 →
  **−11,4** médian (part perdant ≥3 pts 12 % → 88 %) ;
  `basse-transposee` harmony −23,1 ; `contre-transposee` −7,1 (n=3).
- Harnais groupe libre (12 morceaux complets, mutants) : global
  médian 91,6, p10 90,0 ; tous les mutants discriminent
  (plus faible : mélodie quantifiée −4,2, registre −5,9).

## Sources (recherches du 2026-12-17)

- Qualité-diversité / MAP-Elites / novelty search : garder le meilleur
  par niche de comportement plutôt qu'un seul optimum —
  https://wiki.wfmlabs.org/wiki/Quality-diversity_optimization
- Dérive des préférences et décroissance temporelle des signaux —
  https://continualai.dev/project/online-learning-for-ai-that-adapts-to-my-changing-preferences-over-time/
- Reward hacking / Goodhart : le proxy optimisé se découple de la
  préférence réelle, surtout hors distribution —
  https://arxiv.org/html/2604.13602v1
- Évaluation musicale : distinguer cohérence, diversité et fidélité,
  aucune métrique seule ne suffit — https://arxiv.org/html/2506.05104v1

## Limites honnêtes

- Scores = ScoreCard interne (notes), pas un jugement d'oreille ;
  aucun WAV produit dans ce lot, qualité subjective à valider par
  Lorenzo sur Xiaomi/PC.
- Goût mesuré sur verdicts **simulés** étiquetés, pas ses verdicts
  réels ; la demi-vie de 8 verdicts est un choix borné, à recalibrer
  sur son usage réel.
- La sonde diversité au seuil coûte une génération de variante de
  plus quand la prise initiale est déjà au seuil (budget tournoi
  inchangé, vérifié avant génération).
- `contre-transposee` ne s'applique qu'aux morceaux avec
  contre-mélodie (n faible) ; le scorer monde gardait déjà sa
  métrique d'accents de cycle.
