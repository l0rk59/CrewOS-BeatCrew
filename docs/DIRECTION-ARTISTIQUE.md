# Direction artistique : la bible de BeatCrew

Ce document est la référence musicale de l'équipe d'agents. Il dit comment un beat de BeatCrew doit sonner, et pourquoi. Chaque règle est appliquée dans le code : le fichier qui l'applique est indiqué.

## 1. Pourquoi une direction artistique

Un beat sonne « fait par une machine » pour des raisons précises, toujours les mêmes :

| Symptôme | Cause | Réponse de BeatCrew |
|---|---|---|
| La même boucle de 4 mesures tourne pendant 3 minutes | Une seule idée, copiée | Chaque partie du morceau a son propre pattern de 8 ou 16 mesures (intro, refrain, couplets, pont, outro) |
| Batterie raide | Tous les coups sur la grille, à la même force | Placement et nuances appris sur de vrais batteurs ; chaque coup a ses variantes de timbre |
| Batterie qui part dans tous les sens | Variations au hasard à chaque mesure | Un motif de base qui revient, une réponse une mesure sur deux, un changement en fin de phrase, un fill toutes les 8 mesures |
| Mélodie qui ne « tombe » pas juste | Notes choisies dans la gamme sans regarder l'accord | Notes de l'accord sur les temps forts, gamme de l'accord pour les notes de passage |
| Mélodie sans identité | Notes nouvelles à chaque mesure | Un motif rythmique et mélodique, répété puis développé (question / réponse) |
| Parties qui se marchent dessus | Chaque agent travaillait seul | Une fiche commune, des registres séparés, des accords qui laissent de la place à la mélodie |
| Pas de début, pas de fin, pas de surprise | Aucune dramaturgie | Un plan d'énergie, des transitions (coupures, montées, cymbales inversées, fondu) |
| Son « jouet » | Oscillateurs simples | Instruments modélisés (piano à cordes et marteau, piano électrique, cloches, guitare, harpe, mallets) |

La règle d'or : **une direction avant la première note**. Visio, la directrice artistique, écrit une fiche que tous les agents suivent. C'est ce qui rend les parties cohérentes entre elles.

## 2. La fiche DA

Code : `src/agents/music/direction.ts`. Elle est enregistrée dans le projet (`project.crew.vision`) pour que les révisions et le mode Claude la respectent.

| Champ | Exemple | Effet |
|---|---|---|
| Lane (sous-style) | Trap mélodique, Drill UK, Boom bap jazzy, Afro-love, Deep house… | Choix de la palette, du style de mélodie, du rythme des accords, du tempo |
| Couleur | « mélancolique, aérien, émotionnel » | Richesse des accords (septièmes, neuvièmes), choix des presets |
| Signature | « une mélodie qui chante, et un contre-chant qui lui répond au refrain » | Le détail dont on se souvient |
| Palette | accords : piano · mélodie : guitare · contre-chant : cordes | Les instruments de Sona |
| Groove | famille hip-hop, 90 % du placement des batteurs, swing sur les croches | Le jeu de Kicko |
| Rythme harmonique | 1 accord par mesure (ou 1 toutes les 2) | La grille de Harmo |
| Plan du morceau | Intro filtrée → Refrain plein → Couplet allégé → … → Outro en fondu | Le travail d'Archi |
| Règles pour l'équipe | voir §3 | Les contrôles de Maestro et de Critik |

Il y a 29 lanes réparties sur les 15 styles. Elles sont choisies selon l'ambiance demandée.

## 3. Les règles de cohérence (ce que tout le monde respecte)

### Harmonie (Harmo, `harmony.ts`)

- **Une seule grille pour tout le monde.** La mélodie, la basse, le contre-chant, les accords et le sample suivent la même progression, partie par partie.
- **Les vraies grilles du style, choisies pour l'humeur.** Harmo écrit ses progressions comme un musicien, en chiffres romains avec leur couleur (`i9 bVImaj7 V7b9`, `iiø7`, `i/b7` pour une basse qui descend sous un accord tenu). Chaque style en a une douzaine (`grilles.ts`), chacune étiquetée par ce qu'elle fait ressentir : sombre, tendue, triste, épique, chaude, rêveuse, lumineuse. L'humeur du beat choisit parmi elles. Une humeur sombre, mélancolique, agressive ou épique écarte les tonalités majeures et les grilles lumineuses, et la joie les appelle.
- **Fini la grille pop déguisée.** L'ancienne version jouait presque partout i–bVI–bIII–bVII (La m, Fa, Do, Sol) : trois accords majeurs sur quatre, la progression pop la plus connue en habit mineur. Elle reste là où elle appartient (reggaeton, humeurs épiques), parmi les autres.
- **La couleur du style.** Les accords reçoivent des septièmes et des neuvièmes dans la proportion que l'oreille a mesurée sur les vraies productions du style : beaucoup en lo-fi, R&B, house et afro, peu en drill et en phonk, qui restent sur des triades orchestrales. Les accords s'écrivent dans la tonalité (Sib m, Solb, Mib m7, pas La# m, Fa#, Ré# m7).
- **Le refrain porte la grille principale.** Le pont prend une autre grille du même style et de la même humeur, jamais celle du refrain, et finit sur l'accord qui ramène au refrain.
- **Turnaround.** La dernière mesure d'une partie qui mène au refrain devient l'accord de retour : la dominante (V) dans les styles fonctionnels (R&B, boom bap, lo-fi, afro, house), le VII dans les styles modaux (trap, drill, phonk, rage).
- **Voicings.** Les accords sont reliés par le plus petit mouvement possible. On évite les secondes dans le grave (son boueux) et les demi-tons serrés (son dur). Les accords de septième et de neuvième sont ouverts en *drop 2*, comme le font les pianistes.
- **Les accords restent sous la mélodie** et choisissent, parmi les rythmes du style, celui qui tape le moins en même temps qu'elle.

### Mélodie (Mélo, `melody.ts`)

- **Un motif d'abord.** Une cellule rythmique d'une mesure (ou deux pour les styles aérés), tirée d'un vocabulaire de rythmes de refrains (3-3-2, contretemps, triolets en trap et drill).
- **Phrasé question / réponse.** Mesures 1-4 : la question, qui finit sur une note ouverte (quinte, seconde). Mesures 5-8 : le début revient, la fin résout (tonique, tierce).
- **Répéter, puis développer.** La mesure 2 est une séquence du motif (même dessin, déplacé avec l'accord) ou le même rythme sur d'autres notes. La mesure 3 reprend la mesure 1 telle quelle si elle sonne juste sur le nouvel accord. C'est ce qui rend un refrain mémorisable.
- **Squelette puis remplissage.** Les temps forts reçoivent une note de l'accord, une de ses couleurs (neuvième, onzième) ou un appui. Les notes faibles relient ces points de quatre façons : marche conjointe, note répétée, arpège de l'accord, broderie. Chaque mélodie a son propre dosage, sa personnalité.
- **L'expression de l'humeur.** Une mélodie sombre s'appuie sur la sixte mineure et la tierce mineure, se tient dans le bas de l'instrument et descend. Une mélodie joyeuse chante tierces majeures et sixtes, plus haut, en montant. La mélancolie aime le soupir, la seconde qui tombe.
- **Les appuis qui frottent puis se résolvent.** Sur un temps fort, la mélodie peut poser une note étrangère à l'accord (la sixte mineure sur l'accord de tonique, la quarte sur un accord majeur) qui tombe ensuite d'un degré sur l'accord : c'est l'appoggiature, la note qui serre le cœur. L'ancienne version n'en faisait jamais (100 % de notes de l'accord sur les temps forts), d'où une mélodie juste mais plate.
- **Chaque refrain a ses notes.** Avant d'écrire, Mélo tire trois degrés de la tonalité qui seront l'identité du refrain. Deux beats du même style ne chantent plus les mêmes notes.
- **Au-dessus des accords.** La mélodie chante une octave au-dessus du bas des accords, comme la main droite d'un pianiste au-dessus de la gauche, et les accords laissent tomber leur septième ou leur neuvième quand elle frotterait d'un demi-ton contre une note tenue de la mélodie.
- **La gamme de l'accord.** Les notes de passage viennent de la gamme de l'accord qui sonne à ce moment. Si l'accord contient une note étrangère à la tonalité (la sensible d'un accord de dominante, un accord emprunté), elle remplace la note de la gamme à un demi-ton. Les notes situées un demi-ton au-dessus d'une note de l'accord sont évitées sur les croches.
- **Lâcher avant le changement d'accord.** Une note tenue par-dessus un changement d'accord doit appartenir au nouvel accord ; sinon elle est relâchée juste avant, comme le ferait un musicien. Une note qui commence entre deux temps mais sonne encore sur le temps suivant est jugée comme une note de temps fort.
- **Couplet et pont.** Le couplet garde l'ossature du refrain (les notes sur les temps), plus douce, pour laisser la place à une voix. Le pont développe le motif sur la grille contrastée, en descendant.
- **Contre-chant.** Il répond dans les silences de la mélodie, en notes longues sur les notes-guides des accords (tierces, septièmes), à une quinte au moins d'écart de registre, et reste consonant (tierces, sixtes) avec ce que la mélodie tient.

### Basse (Subby, `bass.ts`)

- **La basse tombe avec le kick** dans les styles 808 (trap, R&B, afro-trap, phonk, rage, jersey club) et dembow (reggaeton).
- **Notes de l'accord sur les temps**, y compris pour la 808 drill qui marche dans la gamme entre deux temps : toute note de basse qui commence sur un temps, ou qui sonne encore sur le temps suivant, est une note de l'accord ; entre les temps, une note de la gamme de l'accord.
- **Couplet allégé, pont tenu.** Le couplet perd quelques notes ; dans les parties qui respirent (pont, break, intro), la basse tient une fondamentale par accord.
- **Fin de partie.** La 808 monte d'une octave et glisse vers la note du refrain ; les autres basses jouent une note d'approche chromatique.

### Batterie (Kicko, `drums.ts` et `groove.ts`)

- **Un motif de base** d'une mesure (ou du pattern de deux mesures du style) se répète : c'est l'identité du groove.
- **Une réponse** : la deuxième mesure de chaque paire peut changer un seul détail, décidé une fois, qui revient à chaque fois.
- **Fin de phrase** : la mesure 4 bouge un peu, la mesure 8 a un vrai fill. Dans les styles organiques, les fills viennent de vrais batteurs (snare, toms, kick). La fin d'une partie est toujours marquée sur le kick ou la caisse claire, même dans un beat « simple ».
- **Mesure de contrôle** : entre 20 % et 60 % des mesures de kick et caisse claire changent par rapport à deux mesures avant. Moins, c'est une machine ; plus, le groove n'a plus d'identité.
- **Les hi-hats** : rolls à la fin des unités de deux mesures, changement de motif à mi-partie (couplet 2, drops).
- **Le placement et les nuances** viennent des modèles appris sur de vrais batteurs (voir §5).
- **Par partie** : intro (hi-hats seulement dans la deuxième moitié, ou kick et hats en club), couplet allégé, pont dépouillé en demi-temps, montée (roulement de caisse claire qui accélère), outro sans batterie ou en fondu.

### Arrangement (Archi, `direction.ts` et `compose.ts`)

- **Le refrain est la partie la plus dense** : contre-chant, open hats, percussions.
- **Le couplet laisse la place à la voix** : batterie allégée, mélodie réduite à son ossature.
- **Transitions** : coupure sur le dernier temps avant un refrain, cymbale inversée qui gonfle dans le premier temps du refrain, impact, montée de bruit, filtre qui s'ouvre sur l'intro, fondu de sortie.
- **Formes** : hip-hop (intro 8, refrain 8, couplet 16, refrain, couplet 16, pont 8, refrain final, outro 8), sample (intro 4, couplets de 16, refrains de 8, pont 4, outro 4), pop (intro, couplet, refrain…), club (intro 16, montée 8, drop 16, break 8, montée, drop 2, outro 16), jersey club (forme courte).
- **Le contraste suit les vraies productions** : l'oreille a mesuré de combien l'énergie bouge entre les mesures calmes et les mesures fortes (voir §5 bis). En afro, R&B et dancehall (3 à 5 dB), le groove ne s'arrête jamais : le pont et l'outro gardent la basse et un peu de batterie. En hip-hop sur sample (7 dB), les couplets allègent la batterie pour respirer sous le refrain.

### Mix et mastering (Mixo et Masta, `mixing.ts`)

- Chaque rôle a son espace : coupe-bas sur tout ce qui n'est pas kick ou basse, réverbe et délai selon le rôle, panoramique des percussions, sidechain de la basse et des nappes sur le kick selon le style.
- **Largeur** : le kick, la basse et la caisse claire restent au centre. Tout ce qui les entoure s'ouvre avec un réglage de largeur par piste (de 15 % sur les charleys à 80 % sur les nappes). Ce réglage ajoute un côté décorrélé au-dessus de 250 Hz, qui s'annule quand on écoute en mono : rien ne disparaît sur un téléphone ou en club.
- Les niveaux se règlent à l'écoute (rendus par piste, mesure de la loudness) par rapport au kick. Puis Mixo compare la courbe tonale du mix à celle des productions du style. Trop de grave : la basse baisse. Trop de bas-médium (la « boue ») : les coupe-bas des claviers et des samples montent. Pas assez de présence : les aigus des mélodies s'ouvrent. Extrême aigu en excès : les charleys s'adoucissent.
- **Mastering** : Masta compare le refrain aux références sur quatre bandes (graves, bas-médium vers 350 Hz, présence vers 3 kHz, aigus) et corrige la moitié de chaque écart, jamais plus de 3 dB. Il ajuste la largeur du master vers celle du style.
- **Volume** : le limiteur n'a droit qu'à un budget de réduction sur les crêtes, parce que les productions écoutées gardent 9 à 11 dB entre leurs crêtes et leurs 3 secondes les plus fortes. Trois réglages : *Streaming* (vers -13 LUFS, 1,5 dB de réduction au plus), *Équilibré* (par défaut, vers -9,5 LUFS sur le refrain, 3 dB au plus) et *Fort* (la loudness du style, de -13 LUFS en lo-fi à -7 en rage, 6 dB au plus). Si le budget est atteint avant la cible, Masta s'arrête et le dit. Le plafond du limiteur est à -1,4 dBFS pour que la crête vraie reste sous -1 dBTP.

## 4. Les contrôles qualité et l'écoute A&R

Maestro, producteur et chef de projet, fait passer un contrôle à chaque étape (`compose.ts`) :

1. **Mélodie du refrain** : au moins 85 % de notes de l'accord sur les temps forts et au plus un frottement. Sinon, Mélo réécrit (trois essais).
2. **Chaque partie** : si deux parties frottent (demi-ton ou neuvième mineure hors de l'accord) plus d'une fois toutes les 4 mesures, la mélodie de la partie est réécrite avec ses vrais accords, puis les accords sont recalés.

À la fin, Critik écoute le morceau entier et Visio rend un verdict d'A&R (`critic.ts`, `reviewProject`) :

| Critère | Ce qui est mesuré |
|---|---|
| Harmonie | Part des notes fortes (mélodie, contre-chant, basse) qui appartiennent à l'accord, moins les frottements entre parties |
| Basse (styles 808 et dembow) | Part des notes de basse qui tombent avec un kick |
| Arrangement | Mouvement du groove (cible 20-60 %) et écart de densité entre refrain et couplet |
| Groove | Part des coups de batterie placés hors grille, rapportée à ce que le style demande |

Le verdict est affiché dans le fil des agents. En dessous de 70 sur un critère, Visio indique quoi redemander (« refais la mélodie », « refais la batterie »).

## 5. Le groove appris sur de vrais batteurs

Les modèles de `src/agents/trained/grooves.json` viennent du **Groove MIDI Dataset** (Magenta, Google LLC, licence CC BY 4.0) : 13,6 heures de batteurs professionnels jouant au clic sur une batterie électronique. Le script `training/train-grooves.mjs` les a appris sur 560 fichiers en 4/4 et 8 859 mesures de groove, en 8 familles : hip-hop, funk, soul/gospel, afrobeat/highlife, latin/afro-cubain, reggae, dance, pop.

Pour chaque famille, chaque fût et chaque double croche de la mesure, le modèle sait :

- **la probabilité d'un coup** (l'empreinte du style) ;
- **le décalage moyen** par rapport à la grille, une fois le swing et le décalage global retirés (le *pocket*). En hip-hop, la caisse claire des temps 2 et 4 arrive légèrement après le kick, ce qui donne le jeu « en arrière du temps » ;
- **l'écart naturel** de placement ;
- **la vélocité moyenne et son écart** : accents sur les temps, ghost notes deux fois plus faibles sur les doubles croches.

Il contient aussi, pour chaque famille, jusqu'à 40 grooves d'une mesure parmi les plus joués (avec leurs ghost notes) et jusqu'à 32 vrais fills.

Chaque style dose ces trois apports (`FEELS` dans `direction.ts`) :

| Style | Famille | Placement | Écart | Nuances | Vrais grooves | Vrais fills |
|---|---|---|---|---|---|---|
| Boom bap | hip-hop | 90 % | 55 % | 90 % | 50 % | 70 % |
| Lo-fi | soul | 100 % | 60 % | 90 % | 35 % | 50 % |
| Afrobeats | afro | 70 % | 35 % | 80 % | 25 % | 50 % |
| R&B | soul | 55 % | 30 % | 70 % | 10 % | 20 % |
| House, UK garage | dance | 35-45 % | 15-20 % | 70 % | 0 | 20-25 % |
| Drum & bass | funk | 50 % | 25 % | 80 % | 0 | 40 % |
| Trap, drill, rage | hip-hop | 5-15 % | 5-10 % | 45-55 % | 0 | 0 |

La trap et la drill sont des musiques programmées : elles restent presque sur la grille, mais leurs hi-hats prennent les nuances d'une main. Le boom bap et le lo-fi sont joués : ils prennent presque tout. Le swing peut porter sur les croches (boom bap, lo-fi), comme sur une MPC réglée en croches.

En plus, **chaque coup de batterie est un peu différent** (`drums.ts` de l'audio) : quatre variantes de timbre en alternance, et trois forces de frappe (un coup doux est plus sourd et moins claquant). Sur un sample importé, chaque coup est très légèrement désaccordé et dosé.

## 5 bis. L'oreille : ce que l'équipe a appris des vraies productions

L'oreille (`src/audio/dsp/listen.ts`) écoute un morceau entier comme un ingénieur le ferait avec ses outils de mesure : tempo, premier temps, batterie sur la grille, swing, accords et tonalité, énergie mesure par mesure, sections, courbe tonale, largeur, volume, punch, plage de volume. Elle a écouté 527 sorties de netlabels publiées sous licences Creative Commons et en a retenu 268. Leurs médianes par style sont dans `src/agents/trained/references.json` ; les chiffres, la méthode et les crédits sont dans `training/README.md` et `training/CORPUS.md`.

Ce qu'elle a appris, et que nos beats ne faisaient pas :

| Mesure | Vraies productions | Nos beats avant | Nos beats après |
|---|---|---|---|
| Largeur stéréo (côté / centre) | 3,0 à 6,4 % | 0,2 à 1,4 % (presque mono) | 2,5 à 4,5 % |
| Écart de courbe tonale au style (trap) | — | 3,3 dB | 2,1 dB |
| Punch (crête / 3 s les plus fortes) | 8,9 à 11,1 dB | 4,3 à 5,6 dB | 6,1 à 9,3 dB |

Le détail par style est dans `docs/EVALUATION.md`. Le punch était l'écart le plus grand. Sa cause : une saturation de master qui remontait les passages calmes de 5 dB et un mix trop chaud qui l'écrêtait. C'est corrigé. Les références sont des sorties de netlabels, moins compressées que les masters commerciaux : c'est pour cela que le volume visé reste un choix de l'utilisateur (*Streaming*, *Équilibré*, *Fort*).

**Le morceau de référence.** Dans l'écran Agents, l'utilisateur peut importer un titre dont il aime le son. L'oreille le mesure sur l'appareil, et l'équipe en reprend le tempo (ou son double ou sa moitié, pour rester dans le style), la tonalité, le swing, la courbe tonale, la largeur et le punch. Aucune note ni aucun son n'en est copié, et le fichier n'est jamais envoyé.

## 5 ter. L'oreille musicale : ce que ça fait ressentir

Le contrôle qualité vérifiait qu'aucune note n'était fausse. Une mélodie peut être juste et plate, une grille correcte et trop gaie pour une drill. L'oreille musicale (`src/agents/music/ear.ts`) écoute comme un musicien :

- **le ressenti**, de -1 (sombre) à +1 (joyeux), à partir des indices que la psychologie de la musique a mesurés (Gabrielsson et Lindström, 2010 ; Eerola et al., 2013) : le mode, la nature des accords entendus le plus longtemps (les triades majeures sonnent gaies, les mineures et les diminuées sombres, les septièmes adoucissent), les tierces que chante la mélodie, les degrés sombres du mineur (seconde et sixte mineures), le registre, l'articulation, le soupir ;
- **la tension** : les notes qui frottent et se résolvent, les accords diminués et de dominante, les notes empruntées hors de la tonalité ;
- **la couleur** : la part d'accords enrichis (septièmes, neuvièmes, sus), comparée à celle des vraies productions du style ;
- **l'intérêt** de la mélodie (notes, intervalles, rythmes variés, un motif qui revient et se développe) et sa **cohérence** (les frottements se résolvent, les sauts sont rattrapés, la phrase finit à la maison).

Chaque style et chaque humeur ont leur cible : une trap sans humeur vise -0,45, une drill -0,65, une trap sombre -0,64, un afrobeats joyeux +0,52. Harmo et Mélo écrivent **six versions du refrain** (grille et mélodie), l'oreille les écoute et garde l'une de celles qui sonnent juste pour l'intention. Le hasard départage les versions presque aussi bonnes, sinon chaque style finirait sur la même grille. Le journal des agents montre ce que l'oreille a entendu de chaque version.

| Mesuré sur 180 beats (12 par style) | Avant | Après | Vraies productions |
|---|---|---|---|
| Temps passé sur des accords majeurs, en tonalité mineure (trap) | 56 % | 47 % | — |
| Notes de l'accord sur les temps forts de la mélodie | 100 % | 87 % (le reste : couleurs et appuis résolus) | — |
| La progression la plus fréquente d'un style (afrotrap, rage, jersey club) | 50 à 58 % des beats | 19 à 38 % | — |
| Ressenti d'une drill sans humeur donnée (cible -0,65) | -0,07 | -0,47 à -0,54 | — |
| Ressenti des beats « sombre » (cible -0,56) | — | -0,55 | — |
| Démos entendues en mineur par l'oreille audio | 4 sur 11 | 8 sur 13 (3 des 5 majeures voulues) | 60 à 68 % |
| Part de m7 / 7 / mineurs dans les accords entendus | 40 / 16 / 9 % | 35 / 19 / 12 % | 35 / 18 / 14 % |

Les deux dernières lignes viennent de l'oreille audio, celle qui a écouté les 268 productions : elle a écouté nos démos de la même façon. Le script est `scripts/eval/harmony-audio.ts` ; les mesures sur les notes, `scripts/eval/harmony-stats.ts`.

## 6. Le son des instruments

### Pourquoi tout sonnait pareil, et ce qui a changé

Mesure faite avec les mêmes descripteurs de timbre pour tous les sons (`scripts/eval/sound-variety.ts` et `scripts/eval/timbres.ts`). Une distance sous 2 veut dire « le même son retouché » ; au-delà de 5, deux sons nettement différents.

| | Avant | Après |
|---|---|---|
| Recettes de batterie réellement utilisées | 13 | 59 (6 machines × types de fûts, et 4 percussions de plus) |
| Grosse caisse : distance entre deux beats du même style | 1,3 | 6,6 |
| Grosse caisse : distance entre deux styles | 2,3 | 7,6 |
| Charleys / percussions entre deux beats du même style | 3,2 / 1,3 | 5,3 / 5,3 |
| Instruments mélodiques | 18, dont cordes, cuivres, chœur, orgue, flûte faits des quatre mêmes formes d'onde | 42, avec leurs vrais spectres et 10 instruments modélisés de plus |
| Distance moyenne entre deux instruments | 9,2 (cordes et cuivres à 1,4 : le même son) | 11,0 |
| Basses | 7, une seule par style | 13, plusieurs par style (distance moyenne 4,8 → 6,2) |

Les causes étaient trois. Chaque type de fût n'avait qu'une recette et Sona n'en variait que la longueur (±12 %) et l'accord (±1,5 demi-ton). Les instruments tenus étaient tous faits avec un sinus, une scie, un carré ou un triangle passés dans un filtre. Et chaque style avait une seule basse.

### Les machines de batterie

Chaque fût peut venir de six machines (`DrumSound.model`), qui le fabriquent chacune à sa façon :

| Machine | Comment elle fait les sons | Styles qui la préfèrent |
|---|---|---|
| Classique | Les recettes d'origine de BeatCrew | Tous, de temps en temps |
| Analogique | Grosse caisse sinus ronde et longue, caisse claire faite de deux corps accordés et d'un souffle fin, charleys en accord de six carrés métalliques, clap à trois éclats | Trap, R&B, reggaeton, phonk |
| Numérique | Grosse caisse sinus mise en forme avec un clic, caisse claire très bruitée, charleys en bruit filtré par trois résonances | House, UK garage, amapiano |
| Acoustique | Membranes (modes de Bessel), coquille, timbre de caisse claire qui frise, cymbales à 28 modes, petite pièce ; percussions à la main (congas, bongos, tambourin, triangle, claves, shaker grain par grain) | Afro, drum and bass, boom bap |
| Sampler 12 bits | Le son acoustique repassé dans un vieux sampler : échantillons tenus (repliement), 12 bits, haut adouci, bande | Boom bap, lo-fi |
| Dure | Couches et écrêtage : grosse caisse avec un « knock » aigu, caisse claire doublée d'un clap, brillante, charleys très aigus | Trap, drill, rage |

Un beat tire la machine de son kit selon le style ; un fût sur cinq environ vient d'une autre machine du style (une grosse caisse analogique sous une caisse claire acoustique, c'est du hip-hop). Chaque son est ensuite tiré au sort dans des plages plus larges : accord à ±2,5 demi-tons, longueur à ±25 %, brillance, attaque et bruit. La machine se change à la main dans l'éditeur de piste.

### Les timbres des instruments tenus

Les cordes, violoncelles, trompettes, cors, saxophones, clarinettes, flûtes, sifflements, chœurs (« ah » et « ou »), accordéons, harmonicas et orgues jouent leurs vrais spectres (`src/audio/dsp/timbres.ts`). Ce sont des harmoniques façonnées par les résonances fixes de l'instrument : caisse du violon et « colline » du chevalet vers 2,5 kHz, pavillon de la trompette vers 1,2 kHz, harmoniques impaires de la clarinette, formants des voyelles du chœur, tirettes d'un orgue (16', 8', 5 1/3'...). L'unisson, le vibrato, le souffle et le filtre s'ajoutent par-dessus.

### Les instruments modélisés

Les instruments acoustiques sont modélisés (`src/audio/dsp/instruments.ts`) plutôt que joués par des oscillateurs :

| Instrument | Modèle |
|---|---|
| Piano | 2 ou 3 cordes par note légèrement désaccordées (chorus naturel), partiels étirés par la raideur des cordes (plus dans l'aigu), partiels aigus qui meurent plus vite, point de frappe du marteau, bruit du marteau et de la table, spectre plus brillant quand on frappe fort |
| Piano électrique | Lame et micro (synthèse FM), « aboiement » des attaques fortes, harmonique de lame qui disparaît vite |
| Cloches | Modes d'une lame métallique (1, 2,76, 5,40, 8,93) et octave de cloche, chacun avec sa durée |
| Boîte à musique | Lame d'acier pincée |
| Kalimba | Lame sur caisse de bois |
| Marimba | Lame de palissandre accordée 1:4:10 sur son tube |
| Guitare | Corde pincée (Karplus-Strong avec position du médiator et accord fractionnaire exact), caisse en bois |
| Harpe | Corde pincée au milieu, longue tenue |
| Wurlitzer | Lame d'acier devant un micro : plus d'harmoniques impaires, grogne quand on frappe fort |
| Célesta | Plaques d'acier frappées sur résonateurs en bois : une cloche plus douce et plus courte |
| Vibraphone | Lames d'aluminium 1:4:10, longue tenue, trémolo du moteur |
| Steelpan | Zone martelée d'un tambour d'acier : partiels presque harmoniques, attaque brillante |
| Guitare nylon, guitare électrique, koto | Corde pincée avec sa caisse (nylon : doigts, plus sombre), son micro (électrique : longue tenue) ou son plectre près du chevalet (koto) |
| Clavecin, clavinet | Corde pincée très brillante ; le clavecin double d'une corde à l'octave (le 4'), le clavinet sonne court avec la résonance de son micro |
| Cordes pizzicato | Corde pincée courte dans la caisse d'un violon |

Chaque note est calculée une fois tous les trois demi-tons, en deux nuances, puis jouée comme un sampler (décalage maximal d'un tiers de ton). Le filtre, l'attaque, la relâche et le volume restent réglables. Les instruments sont justes à moins de 6 cents (test `modelled instruments`).

### Les basses

Treize basses : plusieurs 808 (classique, profonde, courte et sèche, saturée), sub, reese, basse de synthé, basse analogique (deux scies et un carré à l'octave dans un filtre raide), basse acide (une scie dans un filtre résonant qui claque), basse électrique (au doigt, avec le grognement du micro) et basse claquée (le pouce et la note fantôme), contrebasse, log drum (avec son « toc » de bois). Chaque style en a plusieurs : 808 de quatre sortes en trap ; basse électrique, synthé ou analogique en afrobeats ; contrebasse ou basse électrique en lo-fi.

### Effets de couleur

Chaque piste a un phaser et un bitcrusher (de 16 à 4 bits), en plus de l'EQ, du compresseur, de la saturation, du chorus et de la largeur. Mixo s'en sert parfois, selon le style : Rhodes lo-fi passé au bitcrusher, phaser sur les accords en house ou les nappes en drum and bass.

**La grosse caisse.** Sa hauteur tombe sur la fondamentale en 10 à 25 ms (30 ms pour une 808) : l'attaque claque et le grave arrive avec elle. Avant, la chute durait 30 à 60 ms ; l'oreille l'a repérée, parce que le grave arrivait avec 70 ms de retard, ce qui donnait un kick mou, presque « laser ».

**La saturation du master** est une saturation de bande : elle garde le gain des passages calmes et n'arrondit que les crêtes (environ 1 dB à -6 dBFS). L'ancienne courbe montait les passages calmes de 5 dB et plafonnait les crêtes : c'était un compresseur caché, et la première cause du manque de punch. De plus, Mixo règle maintenant les faders pour que le mix culmine à -6 dBFS à l'entrée du master (gain staging).

## 7. Les métiers et les agents

| Métier | Ce qu'il apporte | Dans BeatCrew |
|---|---|---|
| Directeur artistique | Une vision, une couleur, une signature, un public | Visio : la fiche DA |
| A&R | Écoute critique, décision de sortie | Visio : le verdict final |
| Producteur / chef de projet | Le plan, les étapes, la qualité, les délais | Maestro : plan de production, contrôles qualité, reprises |
| Compositeur, toplineur | Grille, motif, refrain | Harmo et Mélo |
| Arrangeur | Rôle de chaque partie, entrées et sorties, transitions | Archi |
| Beatmaker / batteur | Groove, variations, fills | Kicko |
| Bassiste | Le lien entre le kick et l'harmonie | Subby |
| Sound designer | Le kit, les instruments, l'accord des fûts sur la tonalité | Sona |
| Digger / sampleur | Trouver, découper et retourner un disque | Crate (disques synthétisés, libres de droits) |
| Ingénieur du son | Équilibre, espace, dynamique | Mixo |
| Ingénieur de mastering | Loudness, plafond, couleur | Masta |

## 8. Ce que l'équipe ne fait pas (encore)

- Écrire des paroles ou chanter.
- Imiter un artiste nommé (aucun « type beat » au nom d'un artiste n'est produit : voir `docs/JURIDIQUE.md`).
- Séparer les pistes d'un morceau existant (stems) ou jouer des plugins VST.
- Reproduire un morceau de référence : l'équipe n'en reprend que des mesures (tempo, tonalité, swing, couleur du mix), jamais ses notes ni ses sons.

## 9. Vos goûts

Après chaque beat, « J'aime » ou « Pas pour moi » met à jour, pour le style, un score par lane et par instrument, et le tempo des beats gardés (`src/agents/taste.ts`). Visio s'en sert pour les beats suivants : une lane aimée six fois devient environ quinze fois plus probable, une lane rejetée devient rare, et le tempo se rapproche de vos tempos préférés. Tout reste sur l'appareil ; Réglages → Tes goûts permet de tout effacer.
