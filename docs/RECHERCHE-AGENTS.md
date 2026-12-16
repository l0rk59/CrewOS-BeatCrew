# Recherche : perfectionner les agents et l'ergonomie

Ce dossier rassemble ce que la recherche (articles, jeux de données, normes) dit de ce qui fait un bon beat et une bonne app de création, ce que BeatCrew en a appliqué, et ce que les mesures montrent. Chaque affirmation renvoie à sa source.

## 1. Ce que dit la recherche sur la composition par agents

- **Agents spécialisés qui se relisent.** ComposerX ([Deng et al., 2024](https://arxiv.org/abs/2404.18081)) et CoComposer ([Xing, Plaat, van Stein, 2025](https://arxiv.org/abs/2509.00132)) répartissent la composition entre des rôles (chef, mélodie, accompagnement, relecture, revue). Le gain sur un seul agent existe mais reste faible, et les modèles audio entraînés de bout en bout restent devant. Ces travaux notent leurs morceaux avec un juge automatique, Audiobox Aesthetics de Meta. BeatCrew a déjà cette organisation (Maestro et ses spécialistes, et les agents locaux avec leurs contrôles qualité). Ce qui manquait, c'était **une oreille pour se relire** et **un juge externe pour mesurer**.
- **Le plaisir de l'attente déjouée.** Sur 80 000 accords de tubes du Billboard, [Cheung et al. (2019, Current Biology)](https://pubmed.ncbi.nlm.nih.gov/31708393/) montrent que le plaisir est le plus grand quand un contexte prévisible apporte un accord surprenant, ou quand un contexte incertain apporte l'accord attendu. La surprise partout ou nulle part plaît moins.
- **Ce qui reste en tête.** Les airs qui deviennent des « vers d'oreille » ont souvent une première phrase qui monte et une seconde qui descend, et un intervalle qui les distingue (un saut, des notes répétées). En résumé : simple, mais différent ([Jakubowski, Finkel, Stewart et Müllensiefen, 2017](https://www.apa.org/news/press/releases/2016/11/earworms)).
- **Le groove.** L'envie de bouger et le plaisir sont les plus forts pour une syncope moyenne, en U inversé ([Witek et al., 2014, PLoS ONE](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC3989225/)). BeatCrew vise déjà la syncope des vrais batteurs du Groove MIDI Dataset, style par style.

## 2. Les données : ce que jouent les vraies chansons

Le [Chordonomicon](https://huggingface.co/datasets/ailsntua/Chordonomicon) réunit 680 000 chansons dont des musiciens ont relevé les accords, avec leur genre et leurs parties. Sa licence est CC BY-NC 4.0 ; nous n'en gardons que des comptes (`docs/JURIDIQUE.md` §1 ter). Ce que les comptes disent :

| Style (chansons) | En mineur | Boucles les plus jouées (mineur) | Le refrain change de grille |
|---|---|---|---|
| Trap (3 050) | 56 % | i–bVI (deux accords), i–bVI–bIII–bVII, i–bVI–bVII–i, i–bVII–bVI–i, i–v | 50 % des morceaux |
| Rap français (457) | 75 % | i–bVII–bVI–i, bVI–i–bVII–bVI, bVII–bVI–i–bVII | 38 % |
| Rap (13 624) | 53 % | i–bVI–bIII–bVII, i–bVI–bVII–i, bVI–bVII–i–bVI | 55 % |
| R&B et soul (8 212) | 41 % | i–bVII–bVI–i, i–v ; en majeur I–IV | 63 % |
| Drill (220) | 55 % | i–bVII–bVI–i, i–bVI–bIII–bVII, i–bVI | 58 % |
| Reggaeton (1 223) | 57 % | i–bVI–bIII–bVII, i–bVI–bVII–i | 44 % |
| House (2 218) | 53 % | i–bVI–bIII–bVII, bVI–bVII–i–bVI | 61 % |

Ce qu'on en retient pour les agents : la grille que nous trouvions trop présente (i–bVI–bIII–bVII) est en réalité l'une des plus jouées. Le défaut était qu'elle revenait dans plus de la moitié de nos beats de certains styles, au lieu d'une boucle parmi d'autres. En rap, la boucle tient souvent tout le morceau.

## 3. Ce qui a été appliqué aux agents

1. **Les vraies grilles.** La moitié des versions du refrain qu'écrit l'harmoniste prennent une phrase réelle du style, avec sa fréquence réelle ; l'autre moitié, une grille de l'équipe choisie pour l'humeur (`learned.ts`, `grilles.ts`).
2. **L'attente harmonique.** L'oreille musicale entend désormais à quel point chaque accord est attendu pour quelqu'un qui connaît le style (surprise, incertitude, familiarité, plaisir selon Cheung). Les grilles bizarres pour le style sont écartées, la surprise bien placée est récompensée.
3. **Les mélodies qui restent.** La moitié des refrains montent dans leur première phrase et descendent dans la seconde. Les appuis qui frottent puis se résolvent donnent l'émotion, le registre et le contour suivent l'humeur.
4. **Claude écoute aussi.** L'harmoniste et le mélodiste Claude ont un outil `analyze_music` (l'oreille musicale) et connaissent ces résultats.
5. **La complexité de production.** Doublure du refrain à l'octave par un second instrument, « delay throws » en fin de phrase, filtre qui s'ouvre sur l'intro, contre-chant qui se balance dans le pont, fondu de la mélodie sur l'outro (voir §4).

| Mesure (180 beats) | Avant | Après |
|---|---|---|
| Grilles différentes sur 16 beats d'un style | 3 à 10 | 8 à 14 |
| Écart moyen entre l'humeur visée et le ressenti mesuré | 0,22 à 0,42 | 0,11 à 0,17 |
| Ressenti « sombre » (visé -0,56) | — | -0,58 |
| Ressenti « joyeux » (visé +0,38) | +0,04 | +0,37 |

## 4. Le juge externe

[Audiobox Aesthetics](https://huggingface.co/facebook/audiobox-aesthetics) (Meta, 2025, CC BY 4.0) note un audio sur quatre axes, environ de 1 à 10, après un entraînement sur des avis humains : plaisir d'écoute, utilité, complexité de production, qualité de production. Nous l'avons fait écouter à nos démos et à 18 vraies productions sous licence Creative Commons de notre corpus.

| Sur 10 | Vraies productions (18) | BeatCrew, démos livrées (11) | BeatCrew, oreille musicale (13) |
|---|---|---|---|
| Plaisir d'écoute | 6,77 | 6,61 | 6,55 |
| Utilité | 7,39 | 7,74 | 7,72 |
| Complexité de production | **6,06** | 5,23 | **5,17** |
| Qualité de production | 7,55 | 7,72 | 7,68 |

Ce que ça montre :

- **la qualité du son est déjà au niveau** des sorties de netlabels ;
- **l'harmonie ne se voit pas dans ce juge** : il écoute la production plus que les notes ;
- **l'écart est la complexité de production** : moins de couches, moins de détails, moins d'évolution. C'est le chantier du §3.5.

Comparaison A/B des couches de production (doublure, delay throws, nappe d'ambiance), sur 8 beats identiques (mêmes styles, humeurs et graines) :

| Sur 10 | A (sans les couches) | B (avec) |
|---|---|---|
| Plaisir d'écoute | 6,63 | **6,72** (7 beats sur 8 en hausse ; house 6,50 → 6,92) |
| Utilité | 7,75 | 7,75 |
| Complexité de production | 5,27 | 5,35 |
| Qualité de production | 7,78 | 7,80 |

En plaisir d'écoute, BeatCrew arrive presque au niveau des vraies productions du corpus (6,72 contre 6,77). L'écart restant est la complexité (5,35 contre 6,06) : c'est la suite.

Le script de notation est dans `scripts/eval/aesthetics.py`. Il demande Python, PyTorch et le paquet `audiobox_aesthetics`, et ne fait pas partie de l'app.

## 5. Ergonomie et accessibilité

Ce que disent les normes et les guides :

- **Navigation.** Une barre du bas porte de trois à cinq destinations, un rail latéral jusqu'à sept ([Android, navigation adaptative](https://developer.android.com/develop/ui/compose/layouts/adaptive/build-adaptive-navigation)). L'app en avait neuf : la barre du téléphone défilait et cachait des écrans. BandLab, cité en exemple pour sa clarté, met ses fonctions principales dans la barre du bas ([critique du Pratt Institute](https://ixd.prattsi.org/2025/09/design-critique-bandlab-music-making-studio-mobile/)).
- **WCAG 2.2** ([W3C](https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/)). Cibles d'au moins 24 × 24 px (2.5.8). Tout ce qui se fait en glissant doit aussi se faire sans glisser (2.5.7). Le focus du clavier ne doit pas être caché (2.4.11). S'y ajoutent un contraste de 4,5:1 pour le texte et le zoom autorisé.
- **Grilles au clavier.** Une grille est un seul arrêt de tabulation, et les flèches s'y déplacent (« roving tabindex », [WAI-ARIA Authoring Practices](https://www.w3.org/WAI/ARIA/apg/patterns/grid)).

Ce qui a été fait :

| Domaine | Avant | Après |
|---|---|---|
| Navigation | 9 écrans au même niveau | 5 destinations (Créer, Studio, Morceau, Mix, Projet), sous-menus Studio (séquenceur, piano roll, pads, sampler) et Projet (projet, réglages), Alt+1 à Alt+5 |
| Audit axe-core (WCAG 2.2 A et AA) | Des dizaines de problèmes sur les 18 écrans PC et téléphone : zoom bloqué, contrastes, champs sans nom, cibles de 18 à 20 px, zones inaccessibles au clavier | **0 problème sur les 18**, vérifié à chaque version (CI) |
| Sans glisser | Une note se déplaçait seulement en glissant, et la toucher l'effaçait | La toucher la choisit ; boutons et flèches la déplacent ; idem pour les points d'automation |
| Séquenceur au clavier | Un arrêt par pas (jusqu'à 128) | Un seul arrêt, les flèches circulent, l'état de chaque pas est annoncé |
| Téléphone | Pas de 18 px, barre du haut coupée | Pas de 30 px et plus (la grille défile, les noms restent), barre du haut complète |
| Confort | — | Focus visible, lien d'évitement, titre de niveau 1 par écran, réglage « réduire les animations » respecté |

## 6. Suite

- Continuer la complexité de production avec le juge comme mesure : couches de percussions, textures d'ambiance, variations de batterie entre refrains.
- Le son des instruments : le juge et l'oreille humaine s'accordent sur ce point, c'est là que se jouent les derniers points de plaisir d'écoute.
- Tests avec de vrais utilisateurs, dont des personnes qui utilisent un lecteur d'écran.
