# Cerveau / « QI musical » mesurable — lot F (2026-12-17)

Demande de Lorenzo : améliorer le cerveau de tout, palier type « QI
130 ». Traduction honnête : **aucun QI humain n'est revendiqué** (un
test de QI mesure des humains normés, pas un pipeline musical). Le
palier visé est décrit concrètement et mesuré : raisonnement
multi-étapes sous contraintes, mémoire décision → résultat exploitée,
anticipation bornée, prédictions calibrées contre les verdicts réels,
erreurs plantées détectées et réparées de façon ciblée.

## Ce qui est branché (réel, pas simulé)

- **Délibération avant chaque production** (`src/integration/brain-deliberation.ts`,
  appelée par `state/session.ts:produceProposal`, donc génération,
  crew autonome, album, radio et anticipation) : 4 hypothèses
  concurrentes (fidèle au brief, penchée mémoire/goût, exploration
  bornée, contraste/arc), débat structuré des rôles de la crew (chaque
  vote cite son critère et son évidence), plan multi-étapes avec
  dépendances/vérifications journalisé dans le fil d'activité,
  prédiction de garde annoncée **avant** écoute. Brief ajusté borné
  (±0,14 énergie/complexité, verrou de style ×0,35) ; genre, humeur,
  BPM, clé et verrous jamais touchés ; libre par défaut préservé. Le
  budget du tournoi notes (lot libre2) est réglé par interface
  `Brief.tournament` : grand décalage adossé à l'évidence ou
  exploration = recherche élargie, mode eco = réduite. Goût/tournoi/
  scorer ne sont pas réécrits.
- **Mémoire épisodique + profil explicite** (`src/integration/brain-memory.ts`,
  clé locale `beatcrew.brain-memory.v1`) : chaque production enregistre
  l'épisode décision (hypothèse, traits, prédiction) ; garder/jeter/
  j'aime (proposition, morceau ouvert, titre sauvegardé) le résout par
  le verdict réel, avec leçon dérivée et habitudes (compteurs, heures,
  thèmes de correction). Récupération pertinence + récence (demi-vie
  14 j) + importance ; réflexion synthétisée seulement avec évidence
  (n ≥ 3) ; calibration Brier/ECE/biais sur les seules prédictions
  annoncées avant verdict. Profil explicite corrigeable en phrase dans
  la discussion (« je préfère… », « plus jamais de… », « oublie le
  dernier/tout ») et récap visible « Ce que le cerveau retient de toi »
  dans le panneau discussion (onglet Créer, 5 onglets inchangés,
  aucune fonction perdue). Exclusion déclarée retrouvée dans les
  pistes → réparation palette ciblée.
- **Auto-réflexion + réparation ciblée** : après production, review
  mesurée + diagnostic notes réelles (batterie/basse/mélodie muettes,
  densité excessive) ; faute dure (< 50) → une réparation ciblée par
  rôle via `reviseBeat` (même pipeline mesuré, verrous restaurés),
  gardée seulement si la review remesurée est meilleure, écartée et
  dite sinon. Le veto borné du producteur reste maître de ses motifs.
- **Anticipation automatique** (`src/integration/brain-anticipation.ts`
  + exécuteur session) : après garder/jeter, album ouvert incomplet
  (boot) ou prise forte, préparation idle (8 s) du prochain morceau
  libre / suite d'album (BPM/clé hérités) / variante, en proposition
  séparée sauvegardée (même bannière écouter/garder/jeter). Bornes :
  autonomie ≥ 2 + autoCrew, kill switch/pause, batterie < 30 % non
  branchée = report, proposition en attente = jamais d'empilement,
  fenêtre 6 h, tournoi eco, annulable (bouton discussion + pause crew
  autonome). Projet ouvert et verrous jamais écrasés (production
  stagée existante).
- **Discussion Qwen** : contexte = résumé réel du morceau + page de
  mémoire bornée (profil, exclusions, réflexions mesurées, épisodes
  proches, ≤ 900 caractères) ; garde anti-boucle et provenance
  étiquetée préservées ; repli règles locales enrichi des mêmes faits,
  toujours étiqueté « pas le modèle ». Aucune action projet depuis le
  modèle, pas de paroles.

## Harnais et mesures (mêmes graines, mutants discriminants)

`npx jiti scripts/eval/cerveau.ts` — verdicts **synthétiques étiquetés**
(calm/simple gardé, fort/chargé jeté, n=16), review = proxy mesuré du
critique, pas l'oreille de Lorenzo. Résultats du 2026-12-17 :

- **Avant/après mêmes graines** (6 graines, libre sombre, énergie/
  complexité brief 0,65) : adhérence à la préférence apprise
  (distance énergie+complexité à la cible calme/simple)
  **0,55 → 0,31** ; review proxy **83,07 → 80,96** (arbitrage assumé :
  le proxy récompense mouvement/densité, la préférence mesurée demande
  calme/simple ; aucun veto des deux côtés). Hypothèse retenue :
  « penchée mémoire/goût », garde prédite 62 % avant écoute.
- **Transfert** : même penchant appliqué en libre et afrobeats
  (−0,12/−0,12), verrou drill borné (−0,03/−0,02), genre/humeur
  intacts. **Mutant discriminant** (mémoire inversée) : penchant
  inversé (+0,12) — le harnais distingue bien les deux mémoires.
- **Erreurs plantées** (3 graines × batterie/basse/mélodie vidées,
  harmonie transposée +6) : **100 % détectées** par le diagnostic
  réel, **0 faux positif dur** sur les originaux.
- **Cohérence longue** : suite d'album anticipée sur 8 titres, BPM et
  tonique constants, dérive d'énergie 0, prédiction de garde qui monte
  avec les verdicts (48 % → 79 % sur verdicts synthétiques).
- **Contraintes anticipation** : 9/9 scénarios (kill, pause, batterie,
  attente, fenêtre, autonomie).
- **Calibration synthétique** : Brier 0,106 (constante 0,5 : 0,25),
  ECE 0,325, biais +0,025, n=16 — l'ECE élevé dit honnêtement que des
  prédictions 0,7/0,35 sur des verdicts déterministes sont
  sous-confiantes ; la calibration réelle se mesurera sur les verdicts
  de Lorenzo, affichée dans le récap dès n ≥ 3.

Tests ciblés : `tests/cerveau-memoire.test.ts`,
`tests/cerveau-deliberation.test.ts` (dont mutant notes réelles via
`produceBeat`), `tests/crew-chat.test.ts` inchangé vert.

## Niveau concret (ce que « plus intelligent » veut dire ici)

Le cerveau sait désormais : comparer des stratégies avant d'agir et
dire pourquoi ; annoncer une probabilité puis se faire corriger par le
verdict réel ; se souvenir de ce qui a marché pour Lorenzo (pas d'un
genre moyen) et le montrer/corriger ; préparer la suite sans geste
dans des bornes de ressources explicites ; détecter ses fautes dures
et ne garder une réparation que si la remesure la justifie. Il ne sait
pas : juger le goût à la place de Lorenzo (le proxy review n'est pas
une oreille), raisonner en langage ouvert au niveau d'un grand modèle
cloud (Qwen local 4B reste borné, repli règles honnête), ni prouver
quoi que ce soit sur le Xiaomi/PC de Lorenzo tant que ce n'est pas
testé dessus (batterie réelle, thermique, latence Qwen, qualité
sonore subjective en A/B mêmes graines).

## Recherches internet (systématiques, citées)

Architectures d'agents, mémoire, évaluation — consultées le 2026-12-17,
mécanismes adaptés en déterministe local (aucun code repris) :

- Yao et al., *Tree of Thoughts: Deliberate Problem Solving with Large
  Language Models* (NeurIPS 2023) — exploration de plusieurs chemins,
  auto-évaluation, retour arrière → hypothèses concurrentes notées
  avant production. https://arxiv.org/abs/2305.10601
- Du et al., *Improving Factuality and Reasoning in Language Models
  through Multiagent Debate* (ICML 2024) — propositions indépendantes,
  critique mutuelle en rounds → débat structuré des rôles, votes
  argumentés et recomputables.
  https://raw.githubusercontent.com/mlresearch/v235/main/assets/du24e/du24e.pdf
- Shinn et al., *Reflexion: Language Agents with Verbal Reinforcement
  Learning* (NeurIPS 2023) — réflexion verbale stockée en mémoire
  épisodique pour l'essai suivant → leçons décision → verdict.
  https://arxiv.org/abs/2303.11366v2
- Park et al., *Generative Agents: Interactive Simulacra of Human
  Behavior* (UIST 2023) — flux de mémoire, récupération pertinence +
  récence + importance, réflexion synthétisée, planification.
  https://ar5iv.labs.arxiv.org/html/2304.03442
- Packer et al., *MemGPT: Towards LLMs as Operating Systems* (2023) —
  contexte de travail borné paginé depuis un stock externe → page de
  mémoire ≤ 900 caractères pour Qwen. https://ar5iv.labs.arxiv.org/html/2310.08560
- Wang et al., *Voyager: An Open-Ended Embodied Agent with Large
  Language Models* (2023) — curriculum automatique, bibliothèque de
  compétences, auto-vérification → anticipation bornée + réparation
  gardée seulement si vérifiée. https://arxiv.org/abs/2305.16291
- Calibration (ECE/Brier) : une confiance n'est honnête que si sa
  fréquence de réussite la suit ; Brier = règle de score propre,
  ECE = écart pondéré par tranches — d'où prédictions annoncées avant
  verdict et mesurées ensuite. https://www.thethinkloop.com/guides/llm-calibration-metrics
- Évaluation musique générée : les métriques automatiques ne capturent
  pas tout (fidélité ≠ cohérence ≠ goût) ; combiner mesures, erreurs
  plantées et écoute humaine — d'où proxy étiqueté et A/B oreille
  réservé à Lorenzo. https://arxiv.org/html/2511.05550v1

## Lot A « cerveau suite » (2026-12-18) — calibration, dissent, angles morts

Suite du lot F, même honnêteté : aucun QI humain revendiqué, verdicts
synthétiques étiquetés, review = proxy. Le prédicteur a changé (Beta +
recalibration) : les comparaisons avant/après ci-dessous ne sont donc
**pas un A/B pur du même scorer**, elles comparent le pipeline inf5 au
pipeline actuel sur mêmes graines/flux.

### Ce qui est branché

- **Calibration sur verdicts réels, bornée** (`brain-memory.ts`) :
  changement d'avis = ancien verdict décompté des habitudes et un seul
  épisode (avant : double comptage possible, y compris verdict sans
  décision préalable dupliqué) ; retouche de Lorenzo = épisode
  correction directionnel (« plus simple » → −complexité, plafond
  ±0,04/axe, dédoublonné par projet+direction, jamais un verdict
  inventé) branché dans `session.learnFromCorrection` ; penchant et
  réflexions pondérés récence (demi-vie 45 j) pour suivre la dérive du
  goût sans l'effacer ; garde anti-dépassement (brief déjà dans la zone
  gardée = pas poussé plus loin) ; récap visible enrichi (« ce que tes
  verdicts m'ont appris », dernière leçon, log-loss).
- **Prédiction mieux calibrée** : postérieur Beta(1,1) sur les poids de
  récupération (petit effectif = tiré vers 50 %) + recalibration type
  Platt bornée (intercept ±1,2, pente 0,4..2,2, prior identité, identité
  sous 8 verdicts prédits) ajustée sur les seules prédictions passées
  jugées. Remplace l'ancienne correction de biais (pas d'empilement).
- **Délibération** : avocat du diable borné (le Critik attaque le leader
  provisoire sur sa fragilité mesurable — épisodes proches, biais de
  calibration, gros décalage sans évidence ; base quasi nulle pour ne
  pas renverser un leader adossé à une forte évidence, mesuré au
  harnais) ; contexte de séquence (série garder/jeter, monotonie des
  énergies récentes) dans le vote arrangeur ; arc/tension anticipés
  journalisés et confrontés aux sections livrées ; scores exactement
  recomputables (`BRAIN_VOTE_WEIGHT` exporté).
- **Diagnostic angles morts fermés** (`diagnoseProjectNotes`) : mélodie
  monotone, batterie incomplète (kick seul), notes hors-gamme massives
  (microtonal monde exclu du jugement), vélocités plates, boucle figée
  en morceau complet, collision de registre, densité effondrée —
  seuils durs, scores 42-54 (réparation auto seulement si < 50).
- **Qwen ancré** : contexte mémoire = épisode du morceau ouvert
  (prédiction annoncée + verdict réel) d'abord, penchant appris,
  réflexions ; résumé projet enrichi (énergie/complexité/structure,
  sources libres, point faible mesuré) ; garde post-modèle BPM inventé
  contredisant les faits → repli factuel étiqueté ; historique ancien
  résumé en ancre de demandes ; repli avec suggestion d'action ciblée
  sur le point faible. Anti-boucle inf4 inchangée.

### Mesures (harnais `scripts/eval/cerveau.ts`, durci)

- Mêmes graines (6, libre sombre) : adhérence préférence **0,56 → 0,32**
  (inf5 : 0,32 — tenu, pas dégradé par le dissent après dosage), review
  proxy 82,96 → 81,47 (arbitrage assumé, comme inf5), garde prédite
  62 % → **68 %** (mieux calibrée vers le verdict déterministe du flux).
- **Calibration préquentielle** (nouveau, flux synthétique étiqueté
  n=60, prédire → verdict → mesurer, bruit 1/7) : Brier **0,235**
  (constante 0,5 : 0,25), log-loss 0,663 (constante 0,693), ECE final
  0,059, biais +0,029 ; première moitié Brier 0,25 → seconde **0,22**
  (apprentissage mesuré dans le flux, pas seulement en moyenne).
- **Erreurs plantées** : 8 types de mutants × 3 graines = **24/24
  détectés** (avant 12/12 sur 4 types), 0 faux positif dur sur originaux.
- **Transfert élargi** (6 briefs) : libre/afro/house −0,12, drill
  verrouillé −0,04, morceau complet contraste, brief déjà calme =
  fidèle (anti-dépassement) ; mutant mémoire inversée toujours inverse.
- **Dérive** (synthétique) : penchant ancien calme −0,12 → récent fort
  +0,12 suivi ; retouches 6 projets = 6 épisodes, lean −0,04 borné,
  doublon même projet non recompté ; inversion de verdict : habitudes
  exactes, 1 épisode.

### Recherches consultées pour ce lot (2026-12-18)

- Calibration petit échantillon : Platt stable sur petit n, isotonic
  surajuste sous ~1 000 lignes, Brier/log-loss règles propres, ECE
  sensible au binning → Beta + Platt borné, pas d'isotonic.
  https://dswok.com/Metrics-and-losses/Calibration
- Dérive des préférences : oubli uniforme vs sélectif, stabilité vs
  plasticité → pondération récence douce (45 j), pas d'effacement.
  https://arxiv.org/html/2611.05842v1
- Débat multi-agents : le gain vient du désaccord structuré et de la
  vérification, pas du consensus mou → avocat du diable cité/borné.
  https://aitoaihub.com/guides/multi-agent-ai-debate-systems
- Attente musicale : tension/relâchement et anticipation structurent
  l'écoute → arc anticipé journalisé et vérifié sur les sections.
  https://link.springer.com/article/10.3758/s13423-026-03020-4
- Goodhart/proxy : métriques en tension et mutants discriminants plutôt
  qu'un score unique optimisé → harnais mutants élargi, proxy étiqueté.
  https://vandit.dev/blogs/goodharts-law-examples
- Ancrage petit modèle : faits fournis + abstention + vérification des
  chiffres → garde BPM et repli étiqueté.
  https://verna.one/guides/reduce-hallucinations

### Limites restantes (honnêtes)

La calibration réelle ne se prouvera que sur les verdicts de Lorenzo
(n≥8 prédits pour la recalibration, affichée dans le récap) ; le flux
préquentiel est synthétique et sa règle de verdict est un proxy de
goût, pas son oreille. Le dissent est dosé sur ce harnais, pas sur des
écoutes. Qwen réel (latence, boucle, ancrage) et tout le vécu
Xiaomi/PC restent à valider sur son matériel.

## Lot cerveau suite 2 (2026-12-18) — apprendre des verdicts, pas les répéter

Même honnêteté : aucun QI humain, verdicts synthétiques étiquetés au
harnais, calibration réelle seulement sur les verdicts de Lorenzo.
Base `078c164` (cerveau + cerveau2 déjà fusionnés) : ce lot ferme les
angles morts restants plutôt que refaire.

### Ce qui est branché

- **Intégrité calibration** (`brain-memory.ts`) : prédiction datée
  (`predicted.at`, posé à la délibération dans `session.ts`) ; une
  prédiction postérieure au verdict (import, horloge) est exclue de
  toutes les stats/recalibrations (anti-fuite). Import dédoublonné par
  id. « Oublie le dernier » décompte habitudes/heure (plus de fantôme).
- **Calibration par segment** : biais/Brier par ambiance/genre/forme
  (n ≥ 6), récap visible si biais ≥ 0,15 ; recalibration hiérarchique
  = Platt global borné + résidu de segment rétréci n/(n+12), plafonné
  ±0,6 logit. Un biais global nul ne cache plus deux biais opposés.
  Stats enrichies : taux de base, skill Brier vs taux de base.
- **Consolidation mémoire** : au plafond 400 épisodes, les prédictions
  jugées oubliées passent en archive d'agrégats (bins) — l'historique
  de calibration survit à l'oubli ; la recalibration ne lit que le
  vivant récent. Corrigé au passage : au plafond, la nouvelle décision
  non jugée était jetée (mémoire figée sur les 400 premiers) ; le rang
  de récence prime désormais, jugé = +20 rangs.
- **Délibération qui apprend** : snapshot du débat persisté dans
  l'épisode (hypothèse retenue + votes, sans arguments) ; fiabilité
  des rôles apprise sur les verdicts réels (vote pour l'hypothèse
  retenue → probabilité implicite notée au Brier, multiplicateur
  0,75..1,25 rétréci n/(n+8), avocat du diable exclu) ; bonus
  d'incertitude UCB borné (≤ 0,35) pour les hypothèses rarement
  retenues+jugeées, nul sans historique. Poids effectifs exposés :
  scores toujours exactement recomputables. Limite dite : seul le
  morceau retenu est jugé, pas de contrefactuel par rôle.
- **Exploration orthogonale** : quadrant énergie/complexité le moins
  couvert par les verdicts et qui n'amplifie pas le penchant connu
  (avant : elle répétait le penchant en plus fort). **Intervalle de
  prédiction** annoncé (effectif effectif Beta) et confiance pénalisée
  par l'ECE passé et la largeur de fourchette.
- **Anticipation** : prochain morceau sur le centroïde mesuré des
  gardés (borné) ; arc d'album anticipé (ouverture contenue → sommet
  ~70 % → relâchement, ±0,08, BPM/clé hérités) ; variante contrastée
  en complexité (±0,08). Libre par défaut et bornes inchangés.
- **Diagnostic angles morts** : section jouée vide (20), groove figé
  sur les temps (50), mélodie dispersée en sauts (52), arc plat en
  morceau complet (52) — seuils durs, réparation auto seulement < 50.
- **Qwen ancré suite** (préparé, jamais simulé) : garde post-modèle
  étendue à tous les chiffres structurés tracés dans les faits (BPM,
  %, scores /100, pistes/sections, durée, tolérance d'arrondi ±1),
  fausse action accomplie (« j'ai modifié… »), paroles proposées
  (exclues), verdict inventé (« tu l'as gardé » sans verdict dans les
  faits) → repli factuel étiqueté. Prompt : tout chiffre recopie les
  faits ou aucun chiffre. Récupération mémoire MMR diversifiée pour
  la page de contexte Qwen (la prédiction garde le classement brut).

### Mesures (harnais `scripts/eval/cerveau.ts`, avant = base 078c164)

- Mêmes graines : adhérence préférence **0,56 → 0,32 tenue**, review
  proxy 82,96 → 81,47 (arbitrage assumé, inchangé), garde prédite
  67 % avec fourchette annoncée.
- Préquentiel synthétique n=60 : Brier **0,24** (constante 0,25),
  1re moitié 0,25 → 2e **0,22**, skill vs taux de base 0,054 — tenu,
  pas dégradé par segments/UCB/fiabilité (inactifs sans historique).
- **Simpson synthétique** : biais global 0, segments sombre −0,5 /
  joyeux +0,5 (n=12 chacun) ; recalibration segmentée 0,5 → **0,634
  sombre / 0,366 joyeux** (avant : 0,5 des deux côtés).
- **Fiabilité critique** : juste sur 16 verdicts synthétiques →
  multiplicateur **1,246** ; mutant inversé → **0,75** (plafonds).
- **Erreurs plantées : 30/30** (10 mutants × 3 graines, +section-vide
  +groove-fige), 0 faux positif dur sur originaux.
- **Ancrage Qwen planté : 9/9** réponses (chiffres inventés, fausse
  action, paroles, verdict inventé détectés ; conformes gardées).
  C'est la garde réelle mesurée, pas un modèle simulé.
- **Cohérence album** : BPM/tonique constants, énergie délibérée
  0,46 → 0,58 (sommet) → 0,44 (relâchement) sur 8 titres anticipés.
- Transfert/mutants mémoire inversée, contraintes anticipation 9/9,
  dérive/retouches : inchangés verts.

### Recherches consultées pour ce lot (2026-12-18)

- Bandits contextuels / exploration bornée par l'incertitude (UCB,
  feedback humain épars) → exploration orthogonale + bonus UCB cités.
  https://AI.INFO/literacy/recommendation-systems/exploration-contextual-bandits-online-learning
- Débat multi-agents : le consensus ne vaut pas calibration ; pondérer
  par la fiabilité observée et garder du désaccord structuré →
  fiabilité des rôles sur verdicts + avocat du diable conservé.
  https://kdd-eval-workshop.github.io/agenticai-evaluation-kdd2026/assets/papers/49_When_Consensus_Is_Not_Corre.pdf
- Ancrage petit modèle : chiffres tracés dans la source, abstention,
  vérification déterministe post-génération → garde chiffres/actions.
  https://aliahmed.si/blog/stop-llm-inventing-numbers/

### Limites restantes (honnêtes)

Fiabilité des rôles et UCB ne s'activeront qu'avec des snapshots jugés
par Lorenzo (n croissant, rétrécissement) ; leur effet réel sur son
oreille n'est pas prouvé par le harnais synthétique. La calibration
segmentée exige n ≥ 6 par segment. Qwen réel (latence, boucle,
ancrage en conditions) et tout le vécu Xiaomi/PC restent à valider
sur son matériel ; aucun verdict de Lorenzo n'a été inventé ici.

## Lot cerveau suite 3 (2026-12-18) — boucle prête pour les vrais verdicts

Même honnêteté : aucun QI humain, aucun verdict de Lorenzo inventé.
Tout ce qui suit est mesuré sur verdicts **synthétiques étiquetés** ;
le système est prêt à absorber les vrais verdicts quand ils arriveront
(garder/jeter/retoucher/choix aveugle → mémoire + goût → délibération
→ génération suivante, prouvé de bout en bout au harnais).

### Angles morts mesurés avant, fermés

- **Goût bimodal du cerveau** : gardé calme/simple (0,3) ET fort/chargé
  (0,85), milieu (0,58) jeté → lean ≈ 0, centroïde gardé = 0,573 (le
  milieu rejeté) : l'hypothèse goût poussait un brief calme de +0,04
  vers le milieu, et l'anticipation préparait ce milieu. Le goût libre
  avait corrigé ça par exemplaires (libre3), pas le cerveau.
- **Retouches apprises à l'envers** : « pas plus simple » apprenait
  « plus simple » (goût ET cerveau, deux lectures divergentes),
  « pas de rolls » apprenait « plus de rolls », « moins énergique » /
  « trop chargé » / « plus de silence » n'apprenaient rien.
- **Boucle incomplète** : retouche qui redémarre la production
  (« plus simple, refais ») retournait avant l'apprentissage et
  recevait le biais du genre d'ancre au lieu du goût libre ; choix
  A/B aveugle appris par le goût mais invisible pour le cerveau ;
  sources libres non namespacées dans les épisodes (collision
  `amapiano` genre/monde, déjà corrigée côté goût en libre3).
- **Diagnostic aveugle** : kick/snare échangés et mélodie au rythme
  figé (onsets strictement périodiques) non détectés. Candidat rejeté
  après mesure : harmonie en notes seules = faux positifs jazz/libre
  (2/28 originaux), c'est un style, pas une faute.
- **Ancrage Qwen contournable** : chiffres en lettres (« quatorze
  pistes », « quatre-vingt-douze BPM »), décimales (« 92,5 BPM »,
  « énergie 0,72 »), conversions (« 97 sur 100 », « 4 minutes »),
  verdict inversé (« tu l'as jeté » passait si les faits disaient
  gardé), fausse action passive/promesse, couplet proposé.

### Ce qui est branché

- **Modes gardés** (`episodicLean.modes`, 2-moyennes déterministe
  pondérée récence, séparation ≥ 0,38, vallée réelle autour du
  centroïde exigée) : délibération vise le mode le plus proche du
  brief (penchant borné ±0,12 vers ce mode), anticipation alterne les
  deux zones par fenêtre de 6 h, récap visible « deux zones gardées ».
  Goût linéaire : aucun mode inventé.
- **Lecture de retouche unique** (`correctionLeans`, réutilisée par le
  cerveau) : modificateur lu avant le concept — plus = sens du
  concept, moins/sans/pas de/trop = inverse, « pas plus » = refus,
  aucune direction inventée. Sombre/lumineux (demi-pas) et rolls
  unifiés goût/cerveau.
- **Boucle fermée** : restart de retouche apprend la direction et
  reçoit le goût libre ; choix aveugle = épisode comparatif borné
  (gagnante − perdante, dédoublonné, aucun verdict garder/jeter
  inventé) dans les deux chemins A/B ; sources d'épisodes
  namespacées `kind:id`.
- **Diagnostic** : `backbeat-inverse` (temps 1 porté par la snare,
  kick déserté ; originaux snare@0 ≈ 3 %, mutant échange ≈ 26-38 %)
  et `melodie-rythme-fige`, scores 52/54 = dits, jamais de réparation
  automatique.
- **Ancrage Qwen** : nombres français en lettres (0..199,
  quatre-vingt-dix compris), décimales, fractions d'énergie, scores
  sur 100 / sur 10, durées minutes/secondes converties, polarité de
  verdict confrontée aux faits, fausse action passive/promesse,
  couplet/refrain chanté. Discours sans chiffre structuré toujours
  non jugé.

### Mesures (harnais `scripts/eval/cerveau.ts`, avant = base 4f489be)

- **Boucle complète synthétique** (12 verdicts règle calme/simple via
  génération réelle, prédiction annoncée avant chaque verdict,
  retouches + refus + choix aveugle) : génération suivante mêmes
  graines (6, libre 0,65) adhérence préférence **0,56 → 0,21**,
  gardés selon la règle **0/6 → 6/6**, review proxy 82,96 → 79,39
  (arbitrage assumé, comme avant), refus « pas plus simple » non
  appris, Brier préquentiel de la boucle 0,26 (n=12, début sans
  évidence : pas mieux que la constante, dit tel quel).
- **Diversité libre après apprentissage** (400 plans mêmes graines) :
  entropie ancres 3,88 → 3,55 bits, ancres 15/15, ensembles de
  sources 262 → 227 — l'exploitation du goût coûte de la diversité,
  sans verrouillage.
- **Bimodal** : modes 0,3/0,85 détectés (centroïde rejeté 0,573),
  brief milieu penché +0,12 vers un mode (garde prédite 0,40 → 0,50),
  brief sur un mode delta 0, anticipation sur une zone gardée.
- **Négations** : 8/8 cas goût = cerveau = attendu.
- **Erreurs plantées : 36/36** (12 mutants × 3 graines, +backbeat
  +rythme figé), 0 faux positif dur ; nouveaux critères 0 faux
  positif sur 28 originaux multi-genres sondés.
- **Ancrage Qwen planté : 23/23** (avant 9/9 sur un jeu plus facile).
- Tenu sans dégradation : adhérence 0,56 → 0,32, préquentiel Brier
  0,24, Simpson, dérive, contraintes anticipation 9/9.

### Recherches consultées pour ce lot (2026-12-18)

- Préférences multimodales : un modèle de récompense unique écrase
  des pics de goût distincts en une moyenne que personne ne veut ;
  représenter plusieurs modes/personas et situer le cas courant par
  rapport à eux → modes gardés + mode le plus proche.
  https://www.inquiringlines.com/inquiring-lines/can-latent-variable-reward-models-capture-multimodal-preference-distributions/
- Ancrage numérique déterministe : les chiffres (digits, décimales,
  pourcentages, nombres en lettres) se vérifient contre la source
  sans second modèle, conversions d'unité comprises → garde étendue.
  https://dev.to/devildev/catch-hallucinated-numbers-in-rag-answers-with-no-model-calls-13a2

### Limites restantes (honnêtes)

La boucle est prouvée sur une règle synthétique, pas sur l'oreille de
Lorenzo : ses vrais verdicts diront si l'adhérence mesurée vaut
quelque chose musicalement, et la calibration réelle exige ses
verdicts prédits (n ≥ 8 pour la recalibration). Le Brier de boucle
(0,26, n=12) rappelle que les premières prédictions sont sans
évidence. Les modes exigent ≥ 6 gardés séparés avec vallée : un goût
bimodal plus doux restera lu comme un penchant moyen. Qwen réel et
vécu Xiaomi/PC toujours à valider sur son matériel.

## Lot cerveau4 (2026-12-18) — chemin des vrais verdicts audité de bout en bout

Priorité : prêt pour les **vrais** verdicts de Lorenzo. Aucun verdict
inventé, aucune calibration fictive ; tous les chiffres ci-dessous
sont sur verdicts **simulés étiquetés tests**
(`tests/cerveau4-verdicts.test.ts`). Audit du chemin complet
garder/retoucher/jeter + A/B aveugle → mémoire → goût → génération
suivante, ruptures mesurées avant correction puis fermées :

### Ruptures mesurées et corrigées

- **Écouter comptait comme garder** : sur un morceau autonome déjà
  ouvert, le bouton « Écouter » de la bannière enregistrait un verdict
  garder (goût + mémoire + anticipation). Écouter joue, point.
- **A/B aveugle : verdict absolu inventé + cerveau aveugle** : choisir
  une version écrivait garder gagnante / jeter perdante dans le goût
  (un garder explicite du champion était retourné en jeté, le récap
  comptait des jetés jamais dits), et le cerveau n'apprenait rien des
  duels réels (challenger refait à énergie/complexité de brief
  identiques → delta nul → 0 épisode mesuré). Désormais comparatif
  pur des deux côtés : scores par paire (densité mesurée comprise,
  étiquetée sur l'axe complexité côté cerveau), aucun garder/jeter
  absolu, garder explicite préservé. Idempotent par paire de versions
  (clé stable dérivée de l'événement) : re-choisir ne recompte pas
  (avant : duels 1→2, score densité 1→2 sur la même paire), changer
  d'avis défait les pas appliqués sans gonfler le compteur.
- **Retouche perdue en libre** : les penchants de retouche par genre
  et les scores A/B énergie/complexité/densité n'existaient que pour
  un genre imposé ; en libre (défaut), « plus simple et plus calme »
  donnait un goût libre à penchant nul (mesuré). `freeBiasFor` agrège
  désormais retouches (borné ±0,12) et A/B (±0,18) en plus des
  verdicts ; sans genre, bucket « libre » au lieu de perdre la retouche.
- **Préférence déclarée notée puis ignorée** : « je préfère le calme »
  décalait l'hypothèse goût de −7 pts mais la fidélité au brief
  gagnait toujours (mesuré : fidèle retenue). La déclaration compte
  comme évidence du penchant (vote cité « préférence déclarée »,
  décalage toujours borné, verrou respecté) ; casse/accents
  insensibles, sombre/lumineux/rolls compris. Hors mots-clés
  (« je préfère les cloches ») : la réponse dit honnêtement profil/
  discussion sans réglage automatique, et que le morceau ouvert
  n'est pas retouché. Parse étendu : « souviens-toi que je déteste… »
  (polarité), « je ne veux plus de… », « plus jamais les cloches »
  (article retiré, exclusion retrouvable), « oublie mon dernier verdict ».
- **Perte/double comptage persistance** : régénérer la même graine
  (id projet déterministe) remplaçait l'épisode déjà jugé (calibration
  perdue, habitudes fantômes, récap incohérent) → id de décision
  unique par production. Verdict après retouche attribué aux anciens
  traits → traits de la version jugée. Goût sauvegardé mais mémoire
  perdue sur quota : re-taper le même avis réparait rien (bloqué
  « déjà enregistré ») → réparation mémoire. Duel A/B sur quota :
  round conservé et réessayable, rien compté à moitié. Épisode
  décision/anticipation non sauvegardé : dit dans le fil au lieu
  d'être avalé. Mémoire JSON valide mais forme méconnaissable :
  quarantaine comme le goût. Import de goût : le journal des verdicts
  était jeté à la fusion (compteurs montaient, goût libre n'apprenait
  rien) → journal fusionné, local prioritaire.
- **Récap « ce que la crew a appris » fidèle** : comptes d'épisodes
  conservés et total historique séparés quand ils divergent (plafond/
  import), sources lisibles (« source trap (genre) », plus
  « source genre:trap »), signaux directionnels nommés retouches/choix
  aveugles, récap accueil = goût + mémoire cerveau combinés.
  « Effacer mes goûts » dit que la mémoire cerveau est conservée et
  comment l'effacer ; la sauvegarde totale dit que verdicts/goût/
  mémoire restent sur l'appareil (ils n'y sont pas).
- **Anticipation vérifiable** : dernier verdict prime sur un timer
  déjà armé (garder puis jeter ne prépare plus la suite du gardé) ;
  horloge future ne bloque plus 6 h ; après un jeté sans aucun gardé
  de référence, direction opposée bornée aux traits du jeté et
  étiquetée, au lieu du neutre 0,6/0,55 prétendu « autre direction ».

### Mesures

- Tests bout en bout simulés étiquetés : 8/8
  (`tests/cerveau4-verdicts.test.ts`) — garder/jeter → persistance
  aller-retour → délibération et goût libre penchés dans le sens de
  la règle simulée ; retouche phrase ; A/B densité seule ;
  préférence déclarée ; régénération même graine ; import ;
  anticipation ; récap.
- Harnais cerveau tenu sans dégradation : adhérence préférence
  0,56 → 0,32, boucle synthétique 0,56 → 0,21 (gardés règle 0/6 →
  6/6), erreurs plantées 100 %, Brier préquentiel synthétique 0,23
  (constante 0,25), négations 8/8.

### Recherches consultées pour ce lot (2026-12-18)

- Préférence par paire vs étiquette absolue : un choix comparatif
  identifie une différence de récompense latente (Bradley-Terry),
  pas un niveau absolu — d'où comparatif pur, jamais garder/jeter
  déduit d'un duel.
  https://huggingface.co/datasets/rl-llm-wiki/knowledge-base/blob/main/topics/preference-data/human-preference-collection.md
- Consommateur idempotent : clé de déduplication stable dérivée de
  l'événement lui-même, effet exactement-une-fois malgré les
  réessais et les échecs partiels — d'où clé de paire de versions
  et round conservé sur quota.
  https://vabs.github.io/2026/06/14/idempotent-consumers-in-event-streams/

### Limites restantes (honnêtes)

La calibration réelle, la fiabilité des rôles et l'UCB attendent les
verdicts de Lorenzo (n croissant, rétrécissement) ; rien ici ne les
simule. Énergie/complexité d'un verdict restent les cibles de brief
du morceau (la densité, elle, est mesurée sur les notes) : une
retouche manuelle profonde sans passer par la crew peut donc encore
être attribuée à des cibles anciennes, borné par le signal
directionnel de la retouche quand elle est demandée en phrase.
Verdicts/goût/mémoire vivent en stockage local de l'appareil et ne
sont pas dans la sauvegarde totale chiffrée (dit dans l'UI) : changer
d'appareil sans autre transfert les perd. Qwen réel et vécu
Xiaomi/PC toujours à valider sur son matériel.

## Lot cerveau5 (2026-12-18) — sauvegarde totale du cerveau, prêt pour les vrais verdicts

Priorité : aucun verdict de Lorenzo ne doit pouvoir se perdre, et
aucun n'est inventé. Tous les chiffres ci-dessous sont sur verdicts
**simulés étiquetés tests** (`tests/cerveau5-sauvegarde.test.ts`, 15
tests). La limite cerveau4 — « verdicts/goût/mémoire vivent en
stockage local et ne sont pas dans la sauvegarde totale chiffrée :
changer d'appareil les perd » — est fermée.

### Audit de bout en bout et ruptures fermées

- **Sauvegarde totale du cerveau** (`integration/brain-backup.ts` +
  `sync/total-backup.ts` v2) : le fichier chiffré embarque désormais
  le snapshot cerveau complet — journal des verdicts garder/jeter
  (datés), goût libre + sous-genres, retouches, duels A/B et
  historique d'axes, mémoire épisodique + archive de calibration,
  préférences déclarées, exclusions, habitudes, miroir
  learning.taste, signature. Hash SHA-256 au manifeste, validation
  avant toute écriture. Les sauvegardes **v1 restent lisibles** et
  leur résumé dit que le cerveau n'y est pas. Restauration =
  **fusion union idempotente** (restaurer deux fois ne change rien,
  rapport à zéro la 2e fois) : journaux fusionnés par identité
  stable, conflit d'avis à clé égale = plus récent daté, sinon local
  conservé et conflit compté ; agrégats sans journal complet en max
  conservateur + plancher journal (disjoint au-delà des plafonds
  sous-compté, jamais compté double). Écriture atomique avec
  rollback sur quota, cerveau restauré avant historique/workspace
  (échec = rien d'autre appliqué). Appareil neuf : restauration
  exacte, mesurée (comptes, penchants goût libre et cerveau,
  exclusions, seed).
- **Corruption réparable, aucune perte silencieuse** : entrées
  illisibles écartées et **comptées** (salvage), reste sauvé ;
  version future refusée franchement ; migration v0 lue et
  signalée ; cerveau altéré détecté au hash. Au chargement local,
  perte **partielle** à la normalisation = quarantaine de
  l'original (avant : seul le vide total était quarantiné, le
  partiel disparaissait à la sauvegarde suivante) ; quarantaine
  dédupliquée pour ne pas spammer à chaque lecture. Clé corrompue à
  l'export : nommée dans le message, pas exportée « vide » en
  silence.
- **Pertes à la relecture fermées** : la densité des épisodes
  (signal A/B et texture) était jetée par la normalisation mémoire ;
  le penchant « plus sombre » (−0,5) était arrondi à 0 et perdu ;
  les ids longs (projets importés) tronquaient clés de verdict,
  duels et épisodes en collisions possibles. Caps de préférences/
  exclusions alignés « plus récents ».
- **Quota** : compaction dite avant échec — vieux épisodes non jugés
  sacrifiés avant le verdict qu'on vient d'enregistrer, journal de
  goût compacté par les plus anciens (compteurs/penchants intacts) ;
  seed Spotify : drapeau posé seulement si le goût est sauvegardé ;
  import CrewLink non sauvegardé = non marqué appliqué, réessayable ;
  effacement des goûts dit s'il a échoué. Choix A/B déjà compté côté
  goût mais mémoire perdue sur quota : re-choisir répare la mémoire
  (idempotent), comme garder/jeter.
- **Double comptage goût + cerveau** : le penchant délibération et
  le penchant goût (mêmes verdicts) s'additionnaient sans plafond
  commun (jusqu'à ±0,38) et pouvaient dépasser la zone gardée.
  Plafond commun ±0,24/axe, cible jugée sur traits effectifs
  (brief + goût), prédiction annoncée sur les traits que le
  producteur livrera réellement. Étiquettes libre : exemplaires XOR
  centroïde déjà en place, genre/sous-genre hiérarchiques bornés.
- **Anticipation jamais intrusive** : re-taper « garder » sur un
  morceau déjà gardé ne relance plus de préparation ; déclencheur
  « prise forte » décrit depuis le lot F mais jamais branché —
  branché avec seuil strict mesuré (review ≥ 88, aucun critère
  < 70 ; typique 81-83), toutes bornes existantes au tir
  (autonomie, batterie, fenêtre 6 h, proposition en attente,
  annulable).
- **Auto-correction mesurée** : une réparation à review moyenne
  **égale** et fautes inchangées était gardée et présentée comme
  amélioration — désormais gardée seulement si remesure meilleure
  ou faute dure résolue sans régression (`repairKeepDecision`,
  testée) ; exclusion déclarée vérifiée aussi sur le nom de piste.
- **Qwen, verdicts réels seulement** : toutes les affirmations de
  verdict de la réponse sont vérifiées (avant : la première), les
  comptes de verdicts/épisodes/duels doivent se retrouver dans les
  faits ; contexte mémoire tronqué à une frontière de phrase, pas
  en plein mot ; épisode du morceau ouvert limité décision/verdict.

### Mesures (simulées étiquetées, harnais existant)

- Tests cerveau5 : 15/15 — aller-retour chiffré v2 exact sur
  appareil neuf + idempotence, v1 dite sans cerveau, fusion deux
  appareils disjoints (journal union 12, compteurs 6/6, duels 2,
  2e fusion à zéro), conflits datés/non datés, corruption comptée,
  hash altéré refusé, rollback quota, clé corrompue nommée,
  densité/demi-pas/longs ids, quarantaine dédupliquée, plafond
  double penchant, réparation mesurée, ancrage Qwen, anticipation.
- Harnais cerveau (`scripts/eval/cerveau.ts`, boucle alignée sur le
  chemin réel session : goût dans le brief avant délibération) :
  adhérence préférence 0,56 → 0,32 tenue, boucle synthétique
  0,56 → **0,23** (0,21 avant plafond commun : l'arbitrage
  anti-dépassement coûte 0,02 d'adhérence synthétique, gardés règle
  0/6 → 6/6 tenus), erreurs plantées 100 %, Brier préquentiel
  synthétique 0,23, ancrage Qwen 100 %, négations 8/8.

### Recherches consultées pour ce lot (2026-12-18)

- Fusion offline-first par type de donnée : journaux par identité +
  idempotence des réessais, last-writer-wins seulement daté et pour
  les champs qui s'y prêtent, horloge d'appareil non fiable d'où
  conflits non datés conservés localement et comptés plutôt que
  tranchés par l'horloge. https://www.commonsaltx.com/blog/offline-first-sync-conflicts
  et https://sysdesignprep.com/guides/offline-first-sync
- Quota localStorage (~5 Mio/origine, échec par exception, ancienne
  valeur conservée) : écriture protégée, compaction/éviction bornée
  puis réessai, échec visible jamais silencieux — d'où compaction
  dite + rollback de restauration.
  https://www.browser-storage.com/browser-storage-fundamentals-quotas/understanding-web-storage-apis/how-to-handle-localstorage-quota-exceeded-errors/

### Limites restantes (honnêtes)

La fusion d'agrégats au-delà des plafonds (compteurs, habitudes,
archive de calibration, penchants de retouche) est conservatrice :
deux appareils ayant chacun dépassé les plafonds en disjoint
seront sous-comptés, jamais doubles — les journaux, eux, sont
exacts jusqu'aux plafonds (500 verdicts, 400 épisodes, 32 duels).
« Oublie tout » puis restauration d'une ancienne sauvegarde fait
revenir le cerveau d'alors : c'est le sens d'une restauration, dit
dans la confirmation (fusion, rien écrasé). L'export reste manuel
(passphrase + endroit où ranger le fichier, dit dans l'UI) : pas
d'export automatique possible sans passphrase stockée. Calibration
réelle, fiabilité des rôles, UCB et qualité sonore attendent
toujours les vrais verdicts et le vécu Xiaomi/PC de Lorenzo ; rien
ici ne les simule.

## Lot cerveau6 (2026-12-18) — boucle verdicts réels durcie bout en bout

Contexte : Lorenzo teste en ce moment sur Xiaomi ; ses garder/jeter
réels alimentent goût + mémoire. Aucun verdict inventé : tout est
prouvé sur synthétique étiqueté (`tests/cerveau6-boucle-verdicts.test.ts`,
21 tests, mutants plantés), jamais présenté comme son oreille.

### Ruptures sondées puis fermées

- **Correction en phrase apprise à l'envers** : « je préfère pas les
  cloches » (négation orale sans « ne ») donnait une préférence +1.
  Fermé, avec « j'aime pas », « je veux pas de », « je veux plus de X
  du tout » (exclusion), formes naturelles génériques (« j'aime le
  sombre », « j'adore les 808 » ; « j'aime ce morceau » reste un avis
  sur le titre, routage normal), rétractation (« oublie que je
  préfère… », « je ne préfère plus… » sans « de »), phrases composées
  (« je préfère le calme mais plus jamais de cloches » = 2 commandes,
  une seule sauvegarde), et contradiction profil/exclusion résolue
  « dernière instruction gagne », dite dans la ligne de retour et au
  récap si héritée d'un import.
- **« Oublie le dernier » oubliait le mauvais épisode** après fusion/
  restauration (dernier du tableau ≠ plus récent daté). Corrigé au
  plus récent daté, habitudes décomptées comme avant.
- **Divergence goût ↔ cerveau silencieuse** : les deux stocks sont
  écrits séparément ; un quota entre les deux, une restauration
  partielle ou un oubli côté cerveau laissaient un verdict d'un seul
  côté. Nouvel audit de cohérence (`brain-verdict-loop.ts`) : comptes
  des deux stocks, projets goût-seul / cerveau-seul / conflits /
  multi-versions (divergence expliquée : journal par version, un
  épisode cerveau par projet). Réparation automatique au démarrage,
  idempotente : épisode récupéré depuis le journal de goût (traits
  mesurés au verdict, date du journal, **aucune prédiction
  inventée**) ; conflit tranché seulement au daté le plus récent,
  sinon cerveau conservé et conflit compté. L'inverse (réécrire les
  scores de goût depuis un épisode) n'est pas fait : compté et dit.
  Ligne de cohérence au récap seulement quand il y a divergence ;
  « Dernier verdict capturé : gardé/jeté le … » ajouté au récap pour
  vérification d'un coup d'œil après un tap sur Xiaomi.
- **Sauvegarde totale encore incomplète** : le rack d'effets (verrous
  posés à la main, corrections manuelles apprises) et la mémoire THE
  Brain Studio OS restaient hors snapshot. Ajoutés en champs
  optionnels du snapshot v1 (anciens snapshots lisibles, local intact
  si absents) : normalisation légère bornée
  (`brain-backup-extras.ts`, sans tirer effects-rack/the-brain dans
  le chunk sauvegarde), fusion union idempotente (verrous au daté le
  plus récent, corrections/épisodes par identité, tags aimés/évités
  en conflit = local gagne et compté, agrégats en max), snapshots A/B
  du rack préservés localement et hors fichier (déjà dans
  l'historique projets), rollback quota sur les 7 clés, comptes dans
  résumé et ligne de fusion.
- **Garde Qwen anti-invention trouée** (sondée) : verdict inversé au
  plus-que-parfait (« tu l'avais jeté »), forme nominale (« ton
  verdict : jeté », « ce morceau est jeté »), négation orale (« tu
  l'as pas gardé »), comptes en lettres (« douze verdicts »),
  préférence/exclusion inventées (« tu préfères le fort », « tu as
  exclu les violons ») passaient. Fermés : l'étiquette affirmée doit
  se retrouver dans le profil/exclusions des faits fournis ; sans
  profil dans les faits, toute préférence affirmée = repli factuel.
- **Anticipation sur le mauvais morceau** : suite d'album/variante
  préparées après un changement de projet pendant le délai idle
  héritaient de l'univers du nouveau projet ; un verdict sur titre
  sauvegardé contrastait sur les traits du projet ouvert. Projet du
  déclencheur capturé à la programmation : album/variante reportés
  si projet différent, prochain libre préparé sans contraste sur le
  mauvais morceau. Bornes existantes inchangées (6 h, batterie,
  proposition en attente, kill/pause, eco).

### Mesures (synthétique étiqueté)

- Harnais cerveau6 : 21/21. Boucle complète 60 verdicts simulés :
  capture → persistance JSON → snapshot → restauration appareil neuf
  → audit 60/60 concordants, récap « 60 jugé(s) (40 gardé(s),
  20 jeté(s)) » exact.
- Réparation : 1 verdict goût-seul récupéré, seconde passe strictement
  identique (idempotence vérifiée par égalité JSON) ; conflit daté
  résolu, conflit cerveau-plus-récent conservé et compté.
- Sauvegarde : aller-retour rack+THE Brain exact, seconde restauration
  rapport à zéro, fusion 2 appareils (verrou daté gagné, union
  corrections/épisodes, conflit de tag compté), ancien snapshot sans
  les champs = local intact, quota = rollback complet.
- Garde Qwen : 7 formes de verdict inversé + 5 inventions
  profil/comptes plantées toutes détectées ; formes fidèles laissées
  passer. Correction en phrase : 6 mutants de négation/ambiguïté
  tranchés dans le bon sens.
- Non-régression ciblée : cerveau mémoire/délibération/4/5 (66),
  crew-chat + sauvegarde totale + autonomie (46), typecheck complet,
  lint des fichiers touchés.

### Recherches consultées pour ce lot (2026-12-18)

- Négation orale française sans « ne » : en corpus parlé, 71 % des
  négations sans « ne » (Meisner, C-ORAL-ROM, 2 432 négations), 89 %
  en conversation privée ; rétention moyenne ~12,7 % chez l'adulte
  (Sankoff & Vincent, cité par Chen & Schuler 2023). D'où la lecture
  « je préfère pas X » comme négation, pas comme préférence.
  https://www.frenchee.online/en/blog/where-french-negation-goes et
  https://par.nsf.gov//servlets/purl/10628088
- Hallucination intrinsèque (contradiction avec le contexte fourni,
  Ji et al. 2023) vs extrinsèque : la première se vérifie par
  contrôles déterministes contre les faits de référence, sans modèle
  juge — d'où l'extension de la garde Qwen aux affirmations
  atomiques verdict/profil/comptes plutôt qu'un juge LLM.
  https://hexproxies.com/blog/llm-hallucination-detection-realtime-web
  et http://dev.to/shubhampalriwala/llm-hallucination-detection-in-production-what-works-5cgl
- Fusion offline-first par type de donnée (journaux par identité,
  LWW seulement daté, idempotence des réessais) : même règle appliquée
  au rack/THE Brain et à la réparation goût→cerveau.
  https://sysdesignprep.com/guides/offline-first-sync et
  https://www.archman.dev/docs/frontend-and-mobile-architecture/mobile-architecture/offline-sync-and-conflict-resolution

### Limites restantes (honnêtes)

La réparation ne reconstruit pas le goût depuis le cerveau (scores
par genre/lane/preset non déductibles d'un épisode) : ces cas sont
comptés au récap, pas maquillés. Un verdict de goût sans date
(ancien journal) récupéré dans le cerveau porte une date inconnue
(poids récence ~0, dit au récap). La garde Qwen reste lexicale :
discours sans affirmation structurée (« tu gardes toujours ce
style ») non jugé, paraphrases exotiques possibles — le repli
factuel étiqueté reste le filet. Anticipation : pas de signal
thermique/édition en cours disponible, bornes inchangées par
ailleurs. Calibration, fiabilité des rôles et qualité sonore
attendent les vrais verdicts Xiaomi/PC de Lorenzo ; rien ici ne les
simule ni ne les déclare au niveau.

## Lot cerveau7 / inf12 (2026-12-18) — verdicts en discussion, versions, dérive

Même honnêteté : aucun QI humain, aucun verdict de Lorenzo inventé.
Sondes avant correction, mesures sur synthétique étiqueté
(`tests/cerveau7-verdicts-discussion.test.ts`, 11 tests).

### Trous mesurés puis fermés

- **Verdict dit en phrase perdu** : « je garde ce morceau », « jette-le »,
  « pas pour moi » tombaient en discussion Qwen et n'apprenaient ni au
  goût ni au cerveau ; « je choisis la version 2 » pendant un duel A/B
  idem (et polluait le profil via « je préfère… »). Désormais verdict
  verbal = même apprentissage qu'au bouton (proposition en aperçu ou
  morceau autonome ouvert → garder/jeter la proposition ; proposition
  en attente non ouverte → verdict sur le morceau ouvert écouté),
  choix A/B verbal tranche le duel actif (simple et série) avant la
  lecture profil. Action niée (« ne crée pas… », « pas plus sombre »)
  et question sur le passé (« pourquoi tu as créé ça ? ») ne déclenchent
  plus création/retouche ; déclaration de profil (« j'aime le sombre »)
  n'est plus une retouche.
- **Verdict multi-versions mal attribué** : le goût distingue les
  versions (`id@updatedAt`), pas le cerveau — changer d'avis sur une
  ancienne version résolvait la décision de la nouvelle (prédiction
  calibrée contre le mauvais morceau, traits écrasés, habitudes des
  deux comptées, mesuré). `resolveOutcome` cible désormais la version
  jugée exacte, sinon la décision non jugée de la même lignée
  (retouche), jamais une décision postérieure au verdict (réparation
  d'un vieux verdict de goût comprise, version lue dans la clé du journal).
- **Calibration écrasée par l'historique** : 40 verdicts vieux de
  180 j contraires à 12 récents donnaient une recalibration inverse du
  goût actuel (0,8 → 0,35 alors que les 12 derniers à 0,8 étaient tous
  gardés ; inverse 0,77). Platt et résidu de segment pondérés récence
  (demi-vie 45 j, comme le penchant) : mêmes flux → 0,81 et < 0,45.
- **Garde Qwen** : synonymes de verdict (conservé/rejeté/validé/
  « verdict positif »), scores en points/note, « battements par
  minute », durée « 2 min 30 », fraction 3 décimales, énergie nue,
  tonalité/genre/ambiance affirmés contre les faits, genre en toutes
  lettres (« un bel afrobeat » sur un trap), fausse action au présent/
  passif, préférence « ta préférence va au… », comptes de morceaux et
  d'agents (invariant 12) — plantés et écartés. Faux positif fermé :
  la liste « scores agents sur 100 : groove 84 » n'était pas tracée,
  citer fidèlement « groove 84/100 » rejetait la réponse.
- **Anticipation intrusive par les bords** : second verdict à 7,9 s
  laissait le timer tirer 0,1 s plus tard (délai idle non relancé) ;
  échec/annulation ne consommaient pas la fenêtre de 6 h (production
  relancée au verdict suivant) ; décision sur état périmé après
  l'attente batterie ; verdict pendant une préparation fondu dans le
  déclencheur global. Désormais : timer relancé au dernier verdict,
  tentative qui consomme la fenêtre dès le départ, état relu après
  batterie (timeout 1,5 s), déclencheur capturé et pending re-décidé
  après la préparation. Proposition : goût d'abord comme `rateBeat`
  (avant, cerveau résolu + anticipation même si le goût échouait quota).

### Mesures

- Harnais cerveau mêmes graines : adhérence 0,56 → 0,32 tenue, review
  proxy 82,96 → 81,47 (arbitrage assumé inchangé), erreurs plantées
  100 %, préquentiel Brier synthétique 0,23, boucle 0,56 → 0,24
  (gardés règle 0/6 → 6/6), ancrage planté 100 %, négations 8/8.
  Simpson segmenté 0,634/0,366 → 0,626/0,379 (pondération récence :
  direction tenue, magnitude légèrement réduite, dit tel quel).
- Tests ciblés cerveau7 + crew-chat + cerveau4/5/6 + mémoire/
  délibération : verts (voir rapport de lot pour le compte exact).
  Typecheck complet vert.

### Recherches consultées pour ce lot (2026-12-18)

- Calibration sous dérive de distribution : le Platt statique suppose
  des données i.i.d. ; sous dérive, il faut adapter la recalibration
  aux observations récentes (Online Platt Scaling, ICML 2023) — d'où
  la pondération récence bornée plutôt qu'un historique uniforme.
  https://ar5iv.labs.arxiv.org/html/2305.00070

### Limites restantes (honnêtes)

La garde Qwen reste lexicale : genre suggéré pour la suite (« essaie
un afrobeat ») laissé passer à dessein, paraphrases exotiques
possibles, repli factuel étiqueté en filet. Le verdict verbal ne
couvre que les formes bornées au morceau ouvert ; une phrase composée
(« je garde mais plus sombre ») garde le routage retouche. Calibration
réelle, fiabilité des rôles, anticipation vécue (batterie/thermique)
et qualité sonore attendent toujours les vrais verdicts et le vécu
Xiaomi/PC de Lorenzo ; rien ici ne les simule ni ne les déclare au niveau.
