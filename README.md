# CrewOS BeatCrew

**Studio de musique du monde fusionné : BeatCrew + CrewOS, agents, THE Brain, bibliothèque, effets, release, runtime et cluster.**
Android et Windows ; la CI GitHub Actions produit des artefacts non signés
(APK/AAB debug, installateur Windows) à chaque run vert — aucune publication
signée ni store pour l'instant ; le même code Electron
peut aussi être empaqueté en local pour Linux et macOS, mais ces deux
plateformes ne sont ni construites ni testées par le CI et aucun artefact
n'en est publié.

![Studio des agents](docs/screenshots/desktop-1-agents.png)

BeatCrew réunit ce qu'on attend d'un logiciel de beatmaking (séquenceur pas
à pas, piano roll, pads, sampler, table de mixage, morceau, exports) et une
**équipe de 12 agents** qui travaillent comme une équipe de production :

- **Visio** (directrice artistique) : fixe la direction avant la première
  note (sous-style, palette, couleur, signature, groove, plan du morceau) et
  rend un verdict d'A&R à la fin.
- **Maestro** (producteur et chef de projet) : planifie, répartit le
  travail, fait passer les contrôles qualité et renvoie ce qui ne tient pas.
- **Kicko** (batteur), **Subby** (bassiste et 808), **Harmo** (harmoniste)
  et **Mélo** (mélodiste) écrivent les parties.
- **Crate** (digger et sampleur) presse des disques, les découpe et les
  retourne.
- **Sona** (sound designer) fabrique les sons.
- **Archi** (arrangeur) construit la structure du morceau.
- **Mixo** (ingé mix) et **Masta** (ingé mastering) mixent et masterisent.
- **Critik** note les versions.

Les dossiers du projet :

| Dossier | Contenu |
| --- | --- |
| [docs/RECHERCHE.md](docs/RECHERCHE.md) | Les logiciels du marché : fonctions, prix, parties payantes |
| [docs/DIRECTION-ARTISTIQUE.md](docs/DIRECTION-ARTISTIQUE.md) | La bible musicale : règles de cohérence, lanes, groove, son, contrôles qualité, métiers |
| [docs/EVALUATION.md](docs/EVALUATION.md) | Le moteur musical mesuré avant / après sur 90 morceaux, et le son comparé à de vraies productions |
| [docs/RECHERCHE-AGENTS.md](docs/RECHERCHE-AGENTS.md) | La recherche pour perfectionner les agents et l'ergonomie : ce que disent les études, les grilles de 680 000 chansons, le juge externe, WCAG 2.2, et ce qui a été appliqué |
| [docs/MAJOR-ET-BUSINESS.md](docs/MAJOR-ET-BUSINESS.md) | La chaîne de valeur d'une major appliquée aux beats et au produit, modèle économique |
| [docs/INGENIERIE.md](docs/INGENIERIE.md) | Qualité, performance, sécurité, livraison, modèles entraînés, feuille de route |
| [docs/JURIDIQUE.md](docs/JURIDIQUE.md) | Licences, AI Act, droit d'auteur, plateformes, magasins d'applications, RGPD |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Le code |
| [docs/CREWOS_BRIDGE.md](docs/CREWOS_BRIDGE.md) | Le pont CrewOS : protocole CrewLink, SampleVault/IdeaCatcher/MindCrew/AgentHub, AI Gateway hybride |
| [docs/AUDIT.md](docs/AUDIT.md) | L'audit complet : ce qui a été demandé et où c'est, sécurité, qualité, son, juridique, ce qui reste à faire |
| [training/README.md](training/README.md) | L'entraînement des agents locaux : de vrais batteurs, et l'oreille qui a écouté de vraies productions |
| [training/CORPUS.md](training/CORPUS.md) | Les 268 productions écoutées (artistes, licences, liens) |

## Ce que fait l'app

**Zéro geste par défaut.** La crew autonome est activée dès l'installation : à l'ouverture de
l'app, les 12 agents créent seuls un morceau complet (composition, arrangement, effets auto
reverb/delay/EQ, mix, mastering/QC), au plus une fois par jour, app ouverte uniquement. Si un
projet est en cours, c'est une proposition séparée — jamais d'écrasement. Lorenzo n'a qu'à
**ouvrir → écouter → garder / retoucher / jeter** (bannière 🤖 sur l'accueil et dans Agents,
pause à tout moment). Même principe dans tous les modules : chaque écran montre d'abord la
proposition déjà paramétrée de la crew (garder en 1 tap, autre proposition, jeter), les
formulaires sont relégués en « Personnaliser (optionnel) » et les réglages ne bloquent rien —
sans compte ni clé, tout le parcours fonctionne en local. Rien n'est jamais publié, vendu,
dépensé, supprimé ou partagé sans validation ; le manuel et les verrous restent toujours
possibles et ne sont jamais écrasés.

**Modules exécuteurs réels (vague 5).** Les modules CrewOS agissent sur le
projet BeatCrew au lieu d'afficher des fiches : DrumLab/BassLab/MelodyLab/
ChordForge génèrent avec les moteurs des agents (application avec undo),
ArrangementMap pose les sections du genre, MixCheck analyse le projet et,
sur demande, rend l'audio pour mesurer LUFS/true-peak/LRA réels (sans rendu,
aucun chiffre inventé), RightsLedger calcule les splits exacts (100,00 %),
HearingGuard cumule une vraie dose d'écoute déclarée, SampleChopLab découpe
avec vrai timestretch WSOLA vers le BPM cible. Les 12 modules phase 7 sont
branchés sur des moteurs locaux réels ou étiquetés « partiel » honnêtement
(signature mesurée sur le projet, originalité = similarité locale au
catalogue de l'app, rendu distribué = plan local tant qu'aucun nœud n'est
appairé). Chaque module affiche son état réel : réel, partiel ou aperçu.

**ResourceHunter réel.** Recherche sans clé sur Openverse et Wikimedia
Commons, licences CC0/CC-BY uniquement (NC/ND/SA écartées avant affichage),
la crew cherche seule à l'ouverture selon le genre/goût, téléchargement en
quarantaine borné (64 Mo, SHA-256, provenance complète), approbation en
1 tap vers SampleVault, attribution tracée dans RightsLedger. Échec réseau
ou 429 : message clair par source, aucun contournement.

**Une seule crew, une seule autonomie, un seul mode d'effets.** Les 12 agents
portent les mêmes noms/rôles partout (Visio, Maestro, Sona, Harmo, Mélo,
Subby, Kicko, Crate, Archi, Mixo, Masta, Critik). Niveau d'autonomie,
pause et coupe-circuit ont une source unique : le coupe-circuit arrête
réellement la crew automatique. Le mode d'effets auto/assisté/manuel est
celui du rack, partout.

**Cloud gratuit automatique, sensible local.** Quotas documentés amorcés
sans saisie (Groq 1000/jour, OpenRouter :free 50/jour…), synchronisation
par les en-têtes rate-limit réels, fallback entre fournisseurs distincts,
renfort consenti réglable (hybride par défaut), données sensibles toujours
locales, budget strictement 0 €. Gemini/Cloudflare, sans quota requêtes
documenté, restent en synchronisation manuelle honnête.

**Microtons éditables.** Piano roll : cents −100..+100 par note, presets
quart de ton ±50, ornements rendus (meend, gamaka, kan, mordent, rolls,
trille, rasgueado…) ; pads mélodiques en quart de ton ; MusicXML en alter
fractionnaire. Notes françaises (Do Ré Mi) par défaut, budgets adaptés à
l'appareil (téléphone puissant, PC faible…), défauts de création choisis
par la crew (goût + rotation musique du monde), accordéons repliés partout,
tempo auto qui suit le blueprint monde choisi.

L'app a cinq destinations, dans la barre du bas sur téléphone et dans le rail de gauche sur PC (Alt+1 à Alt+5) :
**Créer** (les agents), **Studio** (sous-menus : séquenceur, piano roll, pads, sampler), **Morceau**, **Mix**,
**Projet** (sous-menus : projet, CrewOS, réglages).

Accessibilité : navigation complète au clavier (y compris créer, choisir, déplacer et effacer des notes au piano
roll, jouer les pads, et sélectionner la forme d'onde du sampler en secondes dans des champs début/fin), états
annoncés aux lecteurs d'écran (`aria-pressed`, noms de pistes), contrastes de texte d'au moins 4,5:1 (dégradés
compris, vérifiés par calcul), cibles d'au moins 24 × 24 px, focus visible et animations réduites si le système
le demande. Ce qui est vérifié automatiquement, à chaque version en CI : axe-core (règles WCAG 2.2 A et AA plus
bonnes pratiques) sur chaque écran, sur PC et sur téléphone, résultats « incomplete » rapportés et contraste non
vérifié bloquant, plus un parcours clavier dans le smoke test. Ce n'est pas une certification WCAG 2.2 AA : axe
ne couvre qu'une partie des critères, et l'app n'a pas encore été testée avec un lecteur d'écran réel ni au
zoom 400 %. Tout ce qui se fait en glissant se fait aussi sans glisser.

| Écran | Contenu |
| --- | --- |
| **Agents** | Brief (texte libre, 15 styles, 9 ambiances, boucle ou morceau complet, sample oui ou non, énergie, complexité, tempo et tonalité, morceau de référence analysé sur l'appareil), fil de discussion avec l'équipe, demandes de changements, actions rapides. |
| **Séquenceur** | Grille par piste, de 1 à 8 mesures. Tempo au clavier, aux boutons ou en tapant (Tap). Outils : note, accent, ghost, roll ×2, roll ×3, triolet. Mute, solo, patterns, réglages du son de chaque piste, **automation** dessinée (courbes de volume, de panoramique et de filtre, avec des formes toutes faites). |
| **Piano roll** | Dessiner, déplacer, allonger et effacer des notes, au pointeur ou entièrement au clavier (curseur de grille : flèches, Entrée pour créer/choisir, Alt+flèches pour déplacer, Suppr pour effacer). Grille de 1/4 à 1/32, triolets, vélocité, glissés de 808, lignes de la gamme surlignées, nom des accords au-dessus des mesures, autres pistes en filigrane. |
| **Pads** | 16 pads (kit, chops d'un sample ou gamme d'un instrument), enregistrement en direct quantifié avec une mesure de décompte, note repeat (1/8 à 1/32 et triolets), touches du clavier, contrôleurs MIDI (app Windows, Chrome, Edge) avec la vélocité. |
| **Sampler** | Import (WAV, MP3, OGG, FLAC, M4A), enregistrement au micro, digger, forme d'onde avec sélection au pointeur ou en secondes (champs début/fin). Découpe par transitoires, en parts égales ou par temps. Analyse du tempo, de la tonalité et du volume (LUFS). Rogner, normaliser, inverser, fondus, transposer, accélérer façon vinyle, caler au tempo, vieillir au vinyle. Bounce d'un pattern en sample. |
| **Mixeur** | Volume, panoramique, envois reverb et delay, vumètres, mute, solo. Par piste : EQ 3 bandes, coupe-bas et coupe-haut, saturation, compression, sidechain, chorus, phaser, bitcrusher, largeur stéréo compatible mono. Routage : groupes Batterie/Musique/Voix et aux créés en un toucher, sorties, envois multiples pré/post-fader, sidechain depuis la piste choisie, inserts pré/post-fader, gel/bounce réversible. Master : glue, saturation, vinyle, largeur, EQ 4 bandes (graves, bas-médium, présence, aigus), limiteur, volume visé (Streaming, Équilibré, Fort), mesure LUFS. |
| **Morceau** | Sections (intro, refrain, couplet, pont…), pistes coupées par section, transitions (filtre, riser, impact, blanc avant le drop). Piste audio/voix native : micro armé avec décompte, punch-in/out et monitoring casque, import de clips, déplacer/couper/crossfade/rogner, prises notées et comping auto, presets voix originaux (denoise, de-esser, niveau auto, correction douce vers la gamme, harmonies tierce/quinte/octave, vocoder maison — aucun atelier de paroles), proposition d’alignement tempo/tonalité par les agents, audio-to-MIDI monophonique vers une piste éditable. Carte tempo par paliers, carte signature et automation master volume/pan/filtre. |
| **Projet** | Sauvegarde automatique sur l'appareil, liste des projets. Export WAV (morceau, ou pattern joué ×2 + 2 s de queue d'effets — pas une boucle seamless), MP3 320 kbit/s, FLAC et Ogg FLAC sans perte encodés localement avec presets loudness de destination (streaming, social, club, podcast, archive ; gain plafonné true-peak, rapport honnête sans limiteur caché), stems (ZIP, sans traitement master, avec LISEZ-MOI), MIDI (cartes tempo/signature et signatures des cycles monde incluses), fichier projet `.beatcrew` (clips, prises et gels inclus). Import de projet, de sons et de MIDI multi-pistes assigné automatiquement aux rôles avec rapport. Vérification du filigrane IA d'un fichier. |
| **CrewOS** | Pont vers l'écosystème musical CrewOS : export/import `.crewlink.json` (projet, samples SampleVault, idées IdeaCatcher, notes MindCrew, tâches AgentHub, releases, goût/feedback), assistant de brief via l'AI Gateway hybride. Aucun secret dans les bundles. |
| **Réglages** | Clé API Anthropic (chiffrée par le Keystore d'Android ou le coffre de Windows), modèles et réflexion de Claude, AI Gateway IA gratuite locale/cloud hybride, banques de sons SoundFont, métronome, notes en Do Ré Mi. |

Tous les sons sont **fabriqués par l'app** : batterie synthétisée (22 types
de fûts et de percussions, six machines : classique, analogique, numérique,
acoustique, sampler 12 bits, dure ; chaque coup avec ses variantes de timbre et
de force), 42 instruments dont 18 modélisés (piano à cordes et marteau, pianos
électriques Rhodes et Wurlitzer, cloches, célesta, boîte à musique, kalimba,
marimba, vibraphone, steelpan, guitares acoustique, nylon et électrique, harpe,
koto, clavecin, clavinet, pizzicato) et des timbres spectraux pour les cordes,
cuivres, anches, flûtes, chœurs et orgues, 13 basses (808 de quatre sortes,
sub, reese, synthé, analogique, acide, électrique, claquée, contrebasse, log
drum) et des disques samplés. Chaque beat tire son propre kit et ses propres
réglages : deux beats du même style ne sonnent plus pareil. Aucun
échantillon tiers : rien à déclarer. Les fichiers exportés indiquent dans
leurs métadonnées qu'ils ont été faits avec l'assistance d'agents d'IA, et
portent un filigrane inaudible qui résiste au MP3 (voir plus bas).

### Pourquoi BeatCrew pèse quelques Mo, et les autres plusieurs gigaoctets

Un logiciel de beatmaking pèse surtout le poids de ses **sons enregistrés** :
FL Studio, Ableton Live ou Logic installent des bibliothèques d'instruments
joués et enregistrés note par note, à plusieurs nuances (un piano
échantillonné pèse à lui seul de quelques centaines de Mo à plusieurs dizaines
de Go), des milliers de samples de batterie, des boucles, et souvent des
modèles d'IA (séparation de stems). Avec toutes leurs bibliothèques, Ableton
Live Suite ou Logic Pro dépassent 70 Go.
MPC Beats livre 2 Go de sons. Le programme lui-même ne fait que quelques
dizaines de Mo.

BeatCrew fait l'inverse : **il calcule ses sons au lieu de les stocker**.
Une caisse claire, c'est une recette (un bruit filtré, une résonance, une
enveloppe) de quelques lignes de code. Un piano est modélisé (cordes,
marteau, table) et rendu à la volée. Tailles mesurées sur le build web du
2026-12-16 (`npm run build` + `npm run bundle:budget`, qui bloque toute
dérive) : graphe initial du premier écran **453 Ko** (gzip 135 Ko, chunk
d'entrée 377 Ko + CSS), **total JS+CSS embarqué 2 824 Ko** (gzip 864 Ko,
59 fichiers, le reste en chunks paresseux : SDK, lamejs, studio, CrewOS…).
La CI GitHub Actions produit des artefacts APK/AAB Android non signés et
Windows (installateur + portable) ; la signature et la validation sur
appareils réels restent les étapes de release, pas des tailles annoncées
d'avance.

Pour aller plus loin que la synthèse, BeatCrew lit les **banques SoundFont**
(.sf2, .sf3), le format standard des instruments échantillonnés : Réglages →
Banques de sons enregistrés. Une banque General MIDI apporte en une fois
environ 128 instruments enregistrés (pianos, cordes, cuivres, guitares…) et
des kits de batterie. Elle reste sur l'appareil, se choisit dans l'éditeur
de chaque piste, et les agents la prennent pour les instruments acoustiques
quand on les y autorise. C'est là que BeatCrew peut peser des gigaoctets, si
on le veut. Banques libres : FluidR3_GM et MuseScore General (licence MIT),
GeneralUser GS, Salamander Grand Piano (CC BY 3.0).

### Le filigrane IA

Chaque WAV, MP3 et stem exporté porte un filigrane conçu pour être
inaudible (une ondulation de ±0,26 dB du spectre entre 500 Hz et 10 kHz,
propre à BeatCrew, qui change de signe toutes les 1,5 s), en plus de la
mention dans les métadonnées. Sa tenue a été mesurée hors CI, sur
8 morceaux, avec le script d'évaluation `scripts/eval/watermark.ts` :
lisible après un MP3 à 64 kbit/s, un AAC à 96 kbit/s, une coupe, un
changement de volume ou un passage en mono, sur 20 secondes de musique
(scores dans `docs/JURIDIQUE.md`). Ce qui est vérifié automatiquement, en
CI, est plus étroit : un test unitaire de dégradation (coupe, volume, mono,
passe-bas et bruit, sans vrai codec) et, dans le test navigateur, un MP3 à
128 kbit/s relu par le décodeur du navigateur. Projet → Vérifier un fichier
dit si un fichier sort de BeatCrew. C'est la réponse au règlement européen sur l'IA
(article 50 : marquage lisible par machine). Le détail est dans
`docs/JURIDIQUE.md` et `src/audio/dsp/watermark.ts`.

## Les agents

Deux moteurs, au choix (bouton **Local / Claude** dans l'écran Agents).

### Agents locaux : hors ligne, gratuits, en quelques secondes

Chaque agent connaît les 15 styles : trap, drill, boom bap, lo-fi, R&B,
afrobeats, amapiano, afro-trap, reggaeton, house, UK garage, drum & bass,
jersey club, phonk et rage, et 29 sous-styles (« lanes ») : trap sombre,
trap mélodique, plugg, drill UK, boom bap jazzy, afro-love, deep house…

- **Visio** choisit la lane selon l'ambiance et écrit la fiche que tout le
  monde suit : palette, couleur, signature, dosage du groove, plan du
  morceau partie par partie. C'est ce qui rend les parties cohérentes.
- **Sona** monte la palette, fabrique un kit propre au style et l'accorde sur
  la tonalité (kick sur la tonique ou la quinte, snare, toms et congas sur
  des notes de la gamme).
- **Harmo** écrit la grille du refrain, une grille contrastée pour le pont
  et l'accord qui ramène au refrain à la fin de chaque partie. Les voicings
  s'enchaînent au plus près, sans demi-ton serré ni boue dans le grave, et
  restent sous la mélodie.
- **Mélo** écrit un motif, le répète et le développe : question sur 4
  mesures, réponse sur 4. Notes de l'accord sur les temps forts, notes de
  passage prises dans la gamme de l'accord, ossature allégée dans les
  couplets, développement dans le pont, contre-chant qui répond dans les
  silences, dans son propre registre.
- **Kicko** joue avec le groove appris sur **13,6 heures de vrais
  batteurs** (Groove MIDI Dataset) : placement, nuances, ghost notes, et pour
  les styles joués, de vrais grooves et de vrais fills. Un motif de base qui
  revient, une réponse une mesure sur deux, un changement en fin de phrase,
  un fill toutes les 8 mesures, des rolls de hi-hats ; chaque partie a son
  jeu (intro, couplet allégé, pont dépouillé, montée).
- **Subby** suit les accords et le kick de chaque partie, fait glisser la
  808 vers le refrain, tient la basse dans les parties qui respirent, joue
  les lignes de 808 drill, la walking bass, les basses house, dembow ou afro
  et le log drum amapiano.
- **Crate** compose et « presse » un vrai faux disque (soul, jazz, gospel,
  orchestral, rêveur, chœurs ou break de batterie), le vieillit au vinyle,
  l'écoute (tempo, tonalité, transitoires), le découpe et le retourne comme
  sur une MPC : boucle, chops réarrangés ou stabs.
- **Archi** construit le morceau : intro, refrains, couplets, pont, outro
  (ou montée, drop, break en club), avec des transitions (coupure avant le
  refrain, cymbale inversée, impact, montée, filtre, fondu de sortie).
- **Maestro** fait passer un contrôle qualité à chaque partie : une
  mélodie qui frotte avec les accords est réécrite.
- **Mixo** écoute chaque piste seule et règle faders, EQ, panoramique,
  largeur, envois et sidechain, puis compare la courbe tonale du mix à celle
  de vraies productions du style ; **Masta** corrige la couleur et la
  largeur du master vers ces références et monte le volume sans dépasser un
  budget de limiteur (Streaming, Équilibré ou Fort), pour garder le punch.
- **L'oreille** de l'équipe a écouté 527 sorties de netlabels sous licences
  Creative Commons. Elle en a gardé 268, dont elle n'a retenu que des mesures
  (volume, punch, largeur, courbe tonale, mouvement de l'énergie). Ces
  mesures guident le mix, le master et l'arrangement (`training/CORPUS.md`
  pour les crédits).
- **Morceau de référence** : importe un titre dont tu aimes le son ; il est
  analysé sur l'appareil (tempo, tonalité, swing, énergie, couleur du mix) et
  l'équipe s'en inspire sans rien en copier.

  ![Morceau de référence analysé sur l'appareil](docs/screenshots/desktop-1b-reference.png)
- **Critik** écoute le morceau final et note l'harmonie, la basse,
  l'arrangement et le groove ; **Visio** rend son verdict.
- **Tes goûts** : après chaque beat, « J'aime » ou « Pas pour moi » apprend
  à Visio les sous-styles, instruments et tempos que tu préfères, style par
  style, sur ton appareil.

Mesuré sur 90 morceaux, par rapport à la version précédente : les mesures
copiées à l'identique passent de 68 % à 7 %, les notes de mélodie qui
frottent de 1,9 à 0,03 toutes les 8 mesures, et chaque morceau a 5 à 6
parties au lieu de 2 ([docs/EVALUATION.md](docs/EVALUATION.md)).

Dans la discussion, l'équipe locale comprend des demandes en français :
« plus de rolls », « refais la basse avec plus de glissés », « plus
sombre », « mets-le en Sol mineur », « passe à 150 bpm », « digge un
sample », « fais-en un morceau complet », « transforme en house »…

### Mode Claude : des agents qui comprennent tout

Avec ta clé d'API Anthropic (Réglages), **Maestro** devient un agent
Claude. Il lit le projet, fait un plan et délègue aux **7 spécialistes
Claude** (Kicko, Subby, Harmo, Mélo, Crate, Sona, Mixo), chacun avec son
rôle et ses outils :

- écrire des notes ;
- programmer la batterie en grille ;
- régler les sons ;
- digger ;
- arranger ;
- mixer ;
- écouter le mix (mesures LUFS et équilibre spectral).

Ils peuvent aussi lancer les moteurs locaux pour un premier jet, puis le
réécrire. Une demande libre (« un drill sombre façon BO de film avec un
sample de chœur ») part d'un premier jet local que l'équipe Claude
retravaille.

- Par défaut, **Claude Opus 5.5** pour tous, avec réflexion adaptative. Le
  modèle et le niveau de réflexion se règlent pour Maestro et pour les
  spécialistes.
- **Prise en charge** : streaming, cache de prompt, outils validés avant
  exécution. En cas de refus du modèle principal, la requête est relancée
  côté serveur sur un modèle de repli (`fallbacks: "default"`).
- La boucle d'agents tourne **sur l'appareil** : les outils agissent sur le
  projet ouvert, seul le texte part vers l'API.
- Le coût estimé de la session s'affiche dans le studio, et un **plafond de
  coût par demande** (5 $ par défaut, réglable dans les réglages, 0 pour le
  désactiver) arrête proprement Maestro et ses spécialistes avant tout nouvel
  appel dès qu'il est atteint : une demande qui boucle ne peut pas vider la
  clé. L'historique de conversation est aussi allégé entre les demandes pour
  ne pas renchérir chaque tour.

La clé reste sur l'appareil. Elle n'est envoyée qu'à `api.anthropic.com`.
Elle est chiffrée par le système quand c'est possible (Keystore Android,
coffre Windows/macOS, trousseau Linux) ; sans coffre — navigateur, Linux
sans trousseau — l'app le dit explicitement et ne la garde (en clair, ou
simplement obfusquée sous Linux) qu'avec ton consentement coché dans les
réglages, sinon elle ne vit que le temps de la session. Les noms venus de
fichiers importés (projets, pistes, samples, banques) sont présentés aux
agents comme des données, jamais comme des instructions.

## Installer

Guide complet (CI, signature Android/Windows, versionCode, checklist
Xiaomi/Windows, limites) : [docs/PACKAGING.md](docs/PACKAGING.md).

### Android

L'APK est construit par GitHub Actions à chaque run du workflow :
**Actions > CrewOS BeatCrew Unified > dernière exécution > Artifacts**
(`crewos-beatcrew-android-unsigned`). Installe-le sur le téléphone (autoriser
l'installation d'applications inconnues). Android 8.0 minimum.

### Windows

Deux fichiers, construits par GitHub Actions (mêmes artefacts) ou en local
avec `npm run dist:win` :

- `CrewOS-BeatCrew-Setup-1.0.0.exe` : installeur (choix du dossier, raccourcis) ;
- `CrewOS-BeatCrew-1.0.0-portable.exe` : se lance sans installation.

Windows SmartScreen peut avertir parce que l'application n'est pas signée :
**Informations complémentaires > Exécuter quand même**.

### Publier une version

Pas encore de job release ni de signature branchés dans
`.github/workflows/unified.yml` : la CI produit des artefacts non signés
vérifiés (quality, e2e, Android, Windows) ; secrets de signature
Android/Windows et validation appareils réels d'abord (voir
[docs/PACKAGING.md](docs/PACKAGING.md)).

## Développer

Node 24 est requis (la CLI Capacitor 9 l'exige ; le CI tourne sous Node 24 ;
le champ `engines` de `package.json` donne la plage exacte).

```
npm install
npm run dev          # l'app dans le navigateur
npm test             # tests unitaires (DSP, agents, musique, outils Claude…)
npm run build        # version web dans dist/
VITE_BEATCREW_E2E=1 npm run build && node e2e/smoke.mjs   # test complet dans Chromium (build e2e : expose window.__beatcrew, absent du build livré)
npm run eval         # 90 morceaux pour le banc d'évaluation musicale
```

- **Évaluer le moteur musical** : voir [docs/EVALUATION.md](docs/EVALUATION.md).
- **Réentraîner le groove** : `bash training/fetch-gmd.sh /tmp/gmd`, puis
  `node training/train-grooves.mjs /tmp/gmd/groove src/agents/trained/grooves.json`
  ([training/README.md](training/README.md)).

- **Android** : `npm run build && npx cap sync android`, puis ouvrir
  `android/` dans Android Studio. La CLI Capacitor demande Node 24.
- **Windows** : `npm run dist:win` (fichiers dans `release/`).
- **Linux** : `npm run dist:linux` (AppImage empaquetée en local, jamais
  construite ni testée par le CI).
- **macOS** : `npm run build && node scripts/package-desktop.mjs mac` (dmg
  empaqueté en local, jamais construit ni testé par le CI, non notarisé).

Architecture, modèle de données et fonctionnement des agents :
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
