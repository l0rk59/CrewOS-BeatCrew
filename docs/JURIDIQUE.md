# Juridique et conformité

État au 8 décembre 2026. Ce document n'est pas un avis juridique : il recense ce que BeatCrew fait déjà et ce qu'il faut faire valider par un avocat (propriété intellectuelle, numérique) avant une commercialisation.

## 1. Licences de ce que l'app embarque

| Élément | Licence | Conséquence |
|---|---|---|
| Code de BeatCrew | MIT (`package.json`) | À confirmer si l'app devient commerciale : une licence propriétaire est possible pour les versions payantes |
| React, React DOM, scheduler, Zustand, Immer, fflate, @stablelib/base64 | MIT | Copyrights et textes de licence dans les notices |
| Client API Anthropic | Code interne (`src/agents/claude/client.ts`, lot E marge bundle : le SDK `@anthropic-ai/sdk` n'est plus embarqué) | Aucune licence tierce ; l'usage de l'API reste soumis aux conditions d'Anthropic et à la clé de l'utilisateur |
| Capacitor (core, filesystem, share) | MIT ; `@capacitor/synapse` : ISC | idem |
| `fast-sha256` | Unlicense (domaine public) | Rien d'obligatoire, cité par courtoisie |
| Encodeur MP3 LAME (`@breezystack/lamejs` 1.2.7) | **LGPL-3.0** | Utilisé sans modification et chargé comme un fichier séparé (`assets/lamejs-*.js`), remplaçable par une autre version, comme le recommande l'équipe de LAME. Les notices citent LAME (lame.sourceforge.io), donnent le lien vers son code source et contiennent les textes complets de la GNU LGPL 3.0 et de la GNU GPL 3.0 (dossier `licenses/`). Le reste de l'app garde sa propre licence |
| Banques SoundFont importées par l'utilisateur | Celle de chaque banque | Rien n'est livré avec l'app. L'écran des banques rappelle de vérifier la licence avant de publier un morceau (FluidR3_GM et MuseScore General : MIT ; GeneralUser GS : utilisable pour sa musique, même commerciale, avec une provenance de certains échantillons que son auteur ne peut pas garantir ; Salamander Grand Piano : CC BY 3.0) |
| Electron | MIT (Chromium : BSD et autres) | Les notices de Chromium sont fournies par Electron dans le paquet |
| **Groove MIDI Dataset** (Magenta, Google LLC) | **CC BY 4.0** | Usage commercial permis **avec attribution**. Faite dans l'app (Réglages → Crédits et licences), dans `src/agents/trained/grooves.json` (champs `source`, `url`, `credit`) et dans ce dépôt. Seules des statistiques sont embarquées, aucun enregistrement |
| Sons de batterie, instruments, disques du digger | Générés par le code de l'app | Aucun échantillon tiers, rien à déclarer ni à « clearer » |

Les notices sont **générées à chaque build** à partir de ce qui est réellement embarqué (`vite.config.ts`, greffon `third-party-notices`) : `THIRD-PARTY-NOTICES.txt` à côté de l'app, et dans l'app (Réglages → Crédits et licences → Licences des bibliothèques).

### Données écartées

- **Chordonomicon** (666 000 grilles d'accords) : sa fiche Hugging Face indique aujourd'hui **CC BY-NC 4.0** (usage non commercial). L'entraîner dans l'app rendrait la commercialisation fragile : il n'est pas utilisé. Les grilles d'accords de BeatCrew sont écrites à la main à partir de la théorie musicale (une suite d'accords n'est pas protégeable en soi).
- **Mélodies de chansons existantes** : jamais utilisées pour entraîner ou générer. Une mélodie est protégée par le droit d'auteur.
- **Voix et timbres d'artistes** : aucun clonage.

## 1 bis. L'écoute de vraies productions (fouille de textes et de données)

Pour apprendre à quoi ressemble une production réelle, l'oreille de l'équipe (`src/audio/dsp/listen.ts`) a écouté des morceaux publiés en ligne et n'en a gardé que des **mesures** : tempo, swing, volume (LUFS), punch (écart crête / passages forts), plage de volume, largeur stéréo, courbe tonale en tiers d'octave, mouvement de l'énergie, longueur des sections, densité de la batterie. Ces mesures sont résumées par style (médianes et quartiles) dans `src/agents/trained/references.json`. Aucun son, aucune note, aucune mélodie ni aucune grille d'accords d'un morceau n'est gardé ou reproduit.

**Base légale.** L'exception de fouille de textes et de données de l'article 4 de la directive (UE) 2019/790, transposée à l'article L122-5-3 du code de la propriété intellectuelle (ordonnance n° 2021-1518) : toute personne peut analyser des œuvres auxquelles elle a accès de façon licite, quelle que soit la finalité, sauf si le titulaire des droits s'y est opposé (pour un contenu en ligne, par un procédé lisible par machine). Le décret n° 2022-928 précise que l'opposition n'a pas à être justifiée. Les copies ne servent que le temps de l'analyse : le script télécharge les 4 premiers Mo d'un fichier, le décode, le mesure et l'efface aussitôt.

**Ce que nous avons écouté.** 268 productions retenues (527 analysées), toutes publiées par des **netlabels** sur l'Internet Archive sous licences Creative Commons ; la liste complète, avec les artistes, les licences et les liens, est dans `training/CORPUS.md`. Les licences Creative Commons précisent qu'elles ne restreignent pas ce qu'une exception au droit d'auteur permet déjà.

**Ce que nous n'avons pas fait, exprès.**

- Pas de tubes commerciaux depuis YouTube, Spotify ou les plateformes : leurs conditions d'utilisation interdisent le téléchargement, et la Sacem (octobre 2023), Sony Music (mai 2024) et Warner Music (2024) se sont opposées à la fouille de leurs catalogues.
- Pas de ccMixter : le site a refusé nos téléchargements automatisés (HTTP 403) ; ce refus a été respecté, sans chercher à le contourner.
- Pas d'envois de la communauté de l'Internet Archive : n'importe qui peut y déposer un titre commercial en l'étiquetant « Creative Commons » (nous y avons trouvé des morceaux de Burna Boy ou de Liquideep ainsi étiquetés). Seules les sorties de netlabels sont gardées (`training/corpus-rules.ts`) ; les adresses e-mail tapées à la place d'un nom d'artiste ne sont pas republiées.
- Pas de parole : les livres audio et podcasts remontés par les recherches sont écartés.

**Le risque qui reste, à faire trancher.** La plupart de ces morceaux sont sous licence NC (pas d'usage commercial) et/ou ND (pas d'œuvre dérivée), et les conditions de l'Internet Archive demandent un usage non commercial et non contrefaisant. Notre lecture : de simples statistiques de mixage ne sont ni une copie ni une œuvre dérivée, et l'exception de l'article 4 s'applique quelle que soit la licence. Elle reste à confirmer par un avocat avant la commercialisation (§8). Si l'avocat demande plus de prudence, il y a deux solutions de repli :

1. réentraîner les références sur les seules licences permissives (`--permissive` : CC0, BY, BY-SA). Aujourd'hui, cela ne laisse que 15 productions, ce qui est trop peu ; il faudrait les compléter avec le jeu de données Free Music Archive, qui compte des milliers de titres sous CC BY ;
2. ou les dériver d'un catalogue sous licence.

**Le morceau de référence de l'utilisateur.** Dans l'app, l'utilisateur peut importer un titre qu'il aime. Le fichier est décodé et mesuré **sur l'appareil** (dans un worker) : il n'est ni envoyé, ni copié, ni stocké. Seules ses mesures sont gardées dans le projet. Elles orientent le tempo, la tonalité, le swing et la couleur du mix, et aucune note ni aucun son n'en est repris. C'est à l'utilisateur d'avoir un accès licite au fichier (titre acheté, copie privée), comme pour n'importe quel lecteur audio.

## 1 ter. Ce que jouent les vraies chansons (grilles d'accords)

Pour que l'harmoniste joue les progressions que les musiciens jouent vraiment, nous avons compté, style par style, les enchaînements d'accords du jeu de données **Chordonomicon** (Kantarelis, Thomas, Lyberatos, Dervakos et Stamou, 2024, arXiv:2410.22046) : 680 000 chansons dont des musiciens ont relevé les accords, avec leur genre et leurs parties (couplet, refrain). Le script en tire, pour chaque style, la part de morceaux en mineur, la part de chaque type d'accord, les phrases de quatre accords les plus jouées et les enchaînements d'un accord à l'autre, écrits en degrés de la tonalité. Seuls ces comptes sont embarqués (`src/agents/trained/progressions.json`, 67 ko) : aucune chanson, aucune grille d'une chanson donnée.

**Licence et base légale.** Le jeu de données est publié sous **CC BY-NC 4.0** (vérifié sur sa fiche officielle ; un résumé de recherche l'annonçait à tort sous MIT). Comme pour le corpus d'écoute (§1 bis), nous nous appuyons sur l'exception de fouille de textes et de données (directive 2019/790, art. 4 ; CPI, art. L122-5-3) : les licences Creative Commons 4.0 précisent qu'elles ne restreignent pas ce qu'une exception permet, et de simples comptes ne sont ni une copie ni une œuvre dérivée. Les grilles d'accords, faits musicaux d'usage courant, ne sont pas en elles-mêmes protégées. La source est citée dans le fichier, dans `src/agents/music/learned.ts` et ici. Comme pour le corpus d'écoute, **à faire confirmer par un avocat avant la commercialisation** ; en repli, les grilles faites à la main de `grilles.ts` suffisent à elles seules : il suffit de vider la liste des styles du fichier, et l'harmoniste ne joue plus que ses propres grilles.

## 2. AI Act européen (règlement 2024/1689)

**Article 50(2), marquage des contenus générés.** Les fournisseurs de systèmes d'IA qui génèrent du son doivent marquer ces contenus dans un format lisible par machine et détectable comme généré par une IA. Cette obligation s'applique depuis le 2 août 2026 aux systèmes mis sur le marché à partir de cette date ; le « Digital Omnibus » adopté en 2026 n'a laissé qu'un délai jusqu'au 2 décembre 2026 aux systèmes déjà sur le marché avant le 2 août. BeatCrew sort après : **l'obligation s'applique dès la première version publique**.

Ce que fait BeatCrew :

- chaque WAV exporté (morceau et stems) contient un bloc de métadonnées `LIST/INFO` : titre, logiciel (`BeatCrew`), date, et un commentaire « composition générée avec l'assistance d'agents d'IA (AI-generated content) » (`src/state/files.ts`, `wavInfo`) ;
- chaque MP3 exporté porte les mêmes informations en étiquettes ID3 (titre, logiciel, commentaire) et une étiquette `TXXX:AI_GENERATED=yes` (`src/audio/mp3.ts`) ;
- **filigrane audio imperceptible** dans chaque WAV, MP3 et stem (`src/audio/dsp/watermark.ts`) : une ondulation de ±0,26 dB du spectre entre 500 Hz et 10 kHz, propre à une clé, dont le signe change toutes les 1,5 s. Il est conçu pour survivre à ce qui efface les métadonnées : réencodage MP3 ou AAC, coupe, changement de volume, passage en mono. Il se lit sur 20 secondes de musique. Mesures faites hors CI, sur 8 morceaux, avec `scripts/eval/watermark.ts` (qui réencode en MP3 320/128/64 kbit/s et en AAC 96 kbit/s, coupe, baisse le volume et passe en mono) : score de 23 à 30 sur les fichiers marqués, de 11 à 19 après un MP3 à 64 kbit/s, de 1 à 3 sur les fichiers non marqués, pour un seuil de détection de 6. Ces mesures sont celles de l'auteur, pas un contrôle automatique : en CI, seul un test unitaire de dégradation sans vrai codec (coupe, volume, mono, passe-bas, bruit) et un MP3 à 128 kbit/s relu dans le navigateur sont vérifiés à chaque version. L'app vérifie un fichier dans Projet → Vérifier un fichier. Ce filigrane ne résiste pas à quelqu'un qui veut l'enlever exprès : aucun filigrane ouvert et inaudible ne le fait. Le code de bonnes pratiques de la Commission recommande justement de combiner plusieurs techniques, ici les métadonnées et le filigrane ;
- l'app l'explique dans Réglages → Crédits et licences et sous les boutons d'export.

À faire avant une publication grand public :

1. ajouter des **Content Credentials (C2PA)** signés aux exports : il faut un certificat de signature (le même que pour l'installeur Windows) ;
2. publier la clé et le détecteur du filigrane (ou un service de vérification), pour que les plateformes puissent le lire ;
3. faire valider par un avocat l'exception éventuelle : quand l'utilisateur réécrit lui-même l'essentiel, le contenu n'est plus « généré » au sens strict. Par prudence, BeatCrew marque tout.

**Article 50(4)** (hypertrucages) : ne concerne pas BeatCrew tant qu'aucune voix ni aucun artiste réel n'est imité.

## 3. Droit d'auteur sur un beat fait avec des agents

- **France et Union européenne** : une œuvre est protégée si elle porte l'empreinte de la personnalité de son auteur, une personne physique. Un beat généré sans choix humains créatifs n'est probablement pas protégeable ; un beat que l'utilisateur dirige (brief, choix, réécriture, arrangement, mix) peut l'être pour sa part créative. Conseil à donner aux utilisateurs : garder les projets `.beatcrew` (ils montrent les étapes et les modifications), retravailler les parties.
- **Sacem** : les œuvres créées avec l'assistance d'une IA peuvent être déclarées si la part essentielle du processus créatif est humaine ; un contenu généré à 100 % ne l'est pas. La Sacem s'oppose depuis octobre 2023 à la fouille de son répertoire par les IA (sans rapport avec BeatCrew, qui n'utilise aucun répertoire). Une proposition de loi sur la présomption d'utilisation des œuvres par les IA était en discussion en 2026 : à suivre.
- **États-Unis** : l'Office du copyright refuse la protection des éléments générés sans contrôle humain suffisant, et l'accepte pour la sélection, l'arrangement et les modifications humaines.

À écrire dans les conditions d'utilisation : l'utilisateur est titulaire de ce qu'il crée avec l'app dans la mesure permise par la loi ; BeatCrew ne revendique rien sur les beats ; aucune garantie que tout beat soit protégeable.

## 4. Plateformes de diffusion

- **Spotify** (politique de septembre 2025) : l'usage de l'IA n'est pas pénalisé en soi ; mentions d'IA optionnelles dans les crédits via le standard DDEX ; filtre anti-spam (uploads massifs, doublons, morceaux artificiellement courts) ; clonage de voix interdit sans l'accord de l'artiste. Conseil aux utilisateurs : déclarer l'assistance IA à leur distributeur, ne pas publier des dizaines de variantes quasi identiques.
- **Deezer** détecte les morceaux **entièrement** générés par IA (depuis juin 2025), étiquette les albums qui en contiennent, les retire des playlists éditoriales et des recommandations algorithmiques, et a annoncé en octobre 2026 un réglage pour les masquer de la recherche. Un beat retravaillé par l'utilisateur dans BeatCrew n'est pas un audio généré d'un bloc, mais la prudence reste de mise.
- **YouTube** demande de signaler les contenus synthétiques réalistes ; pour un instrumental, la mention en description suffit en pratique.
- **Distributeurs** (DistroKid, TuneCore, Believe…) : chacun a ses règles sur l'IA ; elles évoluent vite. À vérifier au moment de la sortie.

## 5. Magasins d'applications

- **Google Play** : depuis le 31 août 2026, les nouvelles apps et mises à jour doivent cibler Android 16 (API 36) ou plus. BeatCrew cible l'API 37. Les nouvelles apps doivent être publiées en **App Bundle (AAB)** : le CI produit désormais un `.aab` signé quand la clé de publication est configurée. La politique « contenu généré par IA » de Google Play exige un moyen, **dans l'app**, de signaler aux développeurs un contenu offensant généré : chaque message écrit par Claude porte la mention « généré par IA » et un bouton « Signaler » (motifs : offensant ou haineux, dangereux ou illégal, faux ou trompeur, autre). Le signalement part par e-mail à l'adresse de l'éditeur fixée au build (`VITE_REPORT_EMAIL`) ; c'est un prérequis à la publication sur le Play Store. Remplir aussi le formulaire « Sécurité des données » (voir §6).
- **Windows** : un exécutable non signé déclenche SmartScreen. Signature recommandée (Azure Trusted Signing ou certificat de signature de code), puis Microsoft Store ou winget.

## 6. Données personnelles (RGPD)

- BeatCrew ne collecte rien : pas de compte, pas d'analytics, pas de télémétrie. Les projets restent sur l'appareil (IndexedDB).
- **Mode Claude** : l'utilisateur fournit sa propre clé API. Ses demandes et l'état du projet sont envoyés à l'API d'Anthropic pour ce traitement uniquement ; l'app doit le dire au moment où l'utilisateur active le mode (à ajouter dans l'écran Réglages) et dans une politique de confidentialité. Les conditions d'Anthropic s'appliquent à l'utilisateur et à l'éditeur.
- La clé API est stockée sur l'appareil : sous Windows (et macOS, Linux avec trousseau), chiffrée par le système (`safeStorage`) ; sous Android, chiffrée en AES-256-GCM par une clé du Keystore Android ; sans coffre (démo web, Linux sans trousseau), elle n'est gardée en clair qu'avec le consentement explicite de l'utilisateur, sinon elle ne vit que le temps de la session. Voir `docs/INGENIERIE.md`.
- Si un jour des statistiques d'usage sont collectées : opt-in, anonymisées, finalité écrite, durée de conservation, registre des traitements.

## 7. Ce que BeatCrew s'interdit

- Produire un « type beat » au nom d'un artiste ou imiter une voix réelle.
- Utiliser des enregistrements, des samples ou des mélodies de tiers sans licence.
- Prétendre qu'un beat est « 100 % original et protégé » : la loi ne le garantit pas pour un contenu généré.

## 8. Avant la commercialisation : la liste

1. Choisir la licence du code des versions payantes (MIT, double licence ou propriétaire).
2. Rédiger les conditions d'utilisation, la politique de confidentialité et les mentions légales (éditeur, hébergeur de la page web).
3. Filigrane audio et C2PA (§2).
4. ~~Bouton « Signaler » sur le texte généré par Claude (§5).~~ Fait : il reste à fixer l'adresse qui reçoit les signalements (`VITE_REPORT_EMAIL` au build de la version publiée), sans quoi le signalement est copié pour que l'utilisateur l'envoie.
5. ~~Notices des licences tierces générées automatiquement dans l'app (§1).~~ Fait.
6. Vérifier la marque « BeatCrew » (INPI, EUIPO) et le nom de domaine.
7. Faire valider l'usage des statistiques du corpus d'écoute (§1 bis) et des grilles comptées sur le Chordonomicon (§1 ter) ; au besoin, les réentraîner sur une source permissive ou sous licence.
8. Faire relire le tout par un avocat.

## Sources

- [Groove MIDI Dataset, Magenta](https://magenta.tensorflow.org/datasets/groove) · [fiche de Chordonomicon](https://huggingface.co/datasets/ailsntua/Chordonomicon)
- Fouille de textes et de données : [directive (UE) 2019/790, art. 4](https://eur-lex.europa.eu/eli/dir/2019/790/oj), [WIPO Lex, code de la propriété intellectuelle](https://wipolex-resources-eu-central-1-358922420655.s3.amazonaws.com/edocs/lexdocs/laws/fr/fr/fr607fr_1.pdf), [Kohen Avocats sur l'article L122-5-3](https://kohenavocats.fr/?p=2045117), [Numeum, PI et IA générative (décret 2022-928)](https://numeum.fr/system/files/2024-06/Numeum%20-%20IP%20in%20the%20age%20of%20GenAI%20-%20June%202024.pdf)
- Opposition de la Sacem : [Kluwer Copyright Blog](https://legalblogs.wolterskluwer.com/copyright-blog/ai-data-mining-french-music-collecting-society-sacem-opts-out-with-what-consequences/), [Complete Music Update](https://completemusicupdate.com/sacem-formally-opts-out-of-european-data-mining-exception-so-permission-must-be-sought-for-ai-training)
- Oppositions des majors : [Sony Music (Music Business Worldwide)](https://www.musicbusinessworldwide.com/sony-music-sends-letters-to-700-ai-music-streaming-companies-declaring-its-opting-out-of-ai-training), [Warner Music (Music Business Worldwide)](https://www.musicbusinessworldwide.com/warner-music-group-tells-ai-developers-they-need-permission-to-use-its-content/)
- Creative Commons et exceptions : [Understanding CC licenses and generative AI](https://creativecommons.org/2023/08/18/understanding-cc-licenses-and-generative-ai/), [Should CC-licensed content be used to train AI? It depends](https://creativecommons.org/2021/03/04/should-cc-licensed-content-be-used-to-train-ai-it-depends/)
- Internet Archive : [politique d'accès](https://help.archive.org/help/internet-archive-access-policy/), [droits](https://help.archive.org/help/rights/)
- AI Act et Digital Omnibus : [CMS](https://cms.law/en/gbr/publication/digital-omnibus-on-ai-adjusted-timelines-and-transitional-provisions-explained), [Goodwin](https://www.goodwinlaw.com/en/insights/publications/2026/08/alerts-technology-dpc-eu-ai-act-transparency-obligations-now-in-force), [Gibson Dunn](https://www.gibsondunn.com/eu-ai-act-omnibus-agreement-postponed-high-risk-deadlines-and-other-key-)
- Spotify : [« Fighting impersonation, spam, and deception »](https://newsroom.spotify.com/2025-09-25/spotify-strengthens-ai-protections/), [TechCrunch](https://techcrunch.com/2025/09/25/spotify-updates-ai-policy-to-label-tracks-cut-down-on-spam)
- Sacem et IA : [Paperjam](https://paperjam.lu/article/-29), [Music in Africa](https://www.musicinafrica.net/node/393275)
- Deezer : [annonce du marquage IA](https://newsroom-deezer.com/2025/06/deezer-launches-worlds-first-ai-tagging-system-for-music-streaming/), [TechRadar sur le réglage de recherche](https://techradar.com/audio/audio-streaming/youtube-music-adds-ai-labels-to-warn-you-about-slop-as-deezer-goes-further-with-new-on-off-toggle-for-millions-of-ai-generated-songs)
- Google Play : [exigences de niveau d'API cible](https://developer.android.com/google/play/requirements/target-sdk), [aide Play Console](https://support.google.com/googleplay/android-developer/answer/11926878), [politique sur le contenu généré par IA](https://support.google.com/googleplay/android-developer/answer/14094294)
