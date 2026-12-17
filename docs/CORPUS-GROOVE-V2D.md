# Corpus Groove MIDI — priors branchés, mesure avant/après (lot D)

## Ce qui a été branché

Le Groove MIDI Dataset (Magenta, Google LLC, **CC BY 4.0**) était déjà
entraîné hors ligne en statistiques (`src/agents/trained/grooves.json` :
8 familles, 8 859 mesures, 422,6 minutes, 289 grooves de vocabulaire,
220 fills — index explicite dans `src/integration/groove-corpus.ts`).
Pocket (micro-timing), dynamiques, grooves et fills servaient déjà.
Les **probabilités de placement `p[16]`** par rôle/famille, entraînées
mais inutilisées, guident maintenant la génération batterie :

- positions des ghost notes (souvent frappé, doucement) ;
- variations de mesure pondérées vers les syncopes de la famille ;
- sélection des prises : bonus borné ±0,025 × priors selon la
  log-vraisemblance Bernoulli du placement (le critique reste juge).

Styles joués seulement : boombap/lofi 0,8, rnb 0,6, dnb/ukg 0,5,
afrobeats 0,45, house 0,35, reggaeton 0,3. **Priors 0** pour
trap/drill/rage/jerseyclub/phonk/afrotrap (grille programmée = signature)
et amapiano (log drum absent du corpus). Univers monde
(maqâm/raga/flamenco…) : priors forcés à 0 dans le producer, cycles
du blueprint intacts.

## Licences, provenance, quarantaine

- Attribution CC BY conservée (crédits + index) ; statistiques
  générales seulement, aucun enregistrement, aucun groove copié.
- Import d'un `.mid` de groove supplémentaire : uniquement via
  `indexGrooveMidi`, quarantaine d'abord (licence vérifiée utilisable
  CC0/CC BY/MIT/Apache, provenance, attribution, accès officiel),
  extraction de caractéristiques générales ensuite. NC/SA/ND refusés.
- **YouTube : rien n'est téléchargé ni entraîné dessus.** Seule une
  vidéo explicitement CC BY, vérifiée au cas par cas et récupérée par
  voie officielle/autorisée, peut passer la quarantaine — sinon refus
  dit, aucun contournement des conditions de la plateforme.
- Aucun audio protégé dans le corpus, à aucun moment.

## Mesure 1 — placement des batteries générées (direct)

24 graines × 8 genres joués, 8 mesures, mêmes graines priors off/on.
Log-vraisemblance moyenne du placement sous les priors de la famille
(plus haut = placement plus proche des vrais batteurs) :

| Genre | Avant | Après | Delta |
|---|---:|---:|---:|
| boombap | −0,4296 | −0,4218 | +0,0079 |
| lofi | −0,3115 | −0,3098 | +0,0017 |
| rnb | −0,3935 | −0,3900 | +0,0035 |
| afrobeats | −0,8445 | −0,8437 | +0,0008 |
| dnb | −0,3584 | −0,3553 | +0,0031 |
| ukg | −0,3981 | −0,3958 | +0,0022 |
| house | −0,4639 | −0,4627 | +0,0012 |
| reggaeton | −0,6441 | −0,6276 | +0,0165 |

Amélioration sur les 8 genres. C'est la mesure directe de l'objectif
(placement appris), pas une note de goût : l'écoute reste juge.

## Mesure 2 — harnais d'évaluation (121 briefs, avant/après apparié)

`scripts/eval/harness.ts`, baseline HEAD `6885ff6`, après lot D,
deltas appariés brief par brief :

- Global : médiane 89,2 → 89,1, p10 86,9 → 86,9, delta médian 0,0.
- Rôle drums : médiane 93,2 → 93,2, p10 89,4 → 89,4.
- 12 briefs sur 121 changent (genres à priors, certaines graines) ;
  aucun hard gate en échec avant ni après.
- Lecture honnête : le harnais notes est **neutre** — il ne récompense
  pas directement le placement appris, et quelques prises choisies
  pour leur placement perdent un peu chez le critique (drums min
  −3,4 sur un brief rnb). Le gain prouvé est le placement (mesure 1),
  pas un score global inventé.

## Non-régression des univers validés

Scores globaux identiques brief par brief : trap 4/4, amapiano 4/4,
**monde 48/48** (maqâm/maghreb-levant, inde/raga, flamenco, gamelan,
afrobeat, amapiano monde…). Afrobeats : 3/4 identiques, 1 brief
−0,2 (priors afro actifs, famille afrobeat/highlife du corpus).

## Limites

- Le corpus ne couvre pas trap/amapiano/log drum ni les cycles monde :
  priors volontairement inactifs là, pas d'extrapolation.
- Familles inégales (latin 2 933 mesures, reggae 263) : priors plus
  bruités sur les petites familles, d'où des forces bornées.
- Aucune validation à l'oreille dans ce lot : WAV A/B mêmes graines
  à écouter par Lorenzo avant de monter les forces.
