# Audit de BeatCrew

État au 15 décembre 2026. Ce document vérifie que tout ce qui a été demandé est présent, puis passe en revue la sécurité, la qualité, la performance, la musique, le juridique et la documentation. Il dit aussi ce qui n'est pas fait, et pourquoi.

## 1. Ce qui a été demandé, et où c'est

| Demande | Où c'est | État |
|---|---|---|
| Étudier les logiciels de beatmaking : fonctions, prix, ce qui est payant | `docs/RECHERCHE.md` | Fait |
| Ma propre app Android | `android/` (Capacitor, cible API 37). Le CI construit l'APK, et l'AAB signé quand la clé de publication est configurée | Fait |
| Mon propre logiciel Windows | `electron/` : installeur et version portable construits par le CI | Fait |
| Des agents ultra avancés qui font des beats dans beaucoup de styles | 12 agents locaux (hors ligne, gratuits), 15 styles, 29 sous-styles ; mode Claude : Maestro et 7 spécialistes (Kicko, Subby, Harmo, Mélo, Crate, Sona, Mixo) avec des outils sur le projet | Fait |
| Qu'ils samplent | Le digger presse des disques synthétisés (libres de droits). Le sampler importe, enregistre au micro, découpe (transitoires, parts égales, grille), étire, transpose, inverse. Les chops sont retournés par l'agent | Fait |
| Qu'ils fassent tout ce que fait un beatmaker | Séquenceur pas à pas, piano roll, pads (note repeat, quantification, contrôleurs MIDI), sampler, mixeur (EQ, compression, saturation, chorus, phaser, bitcrusher, largeur, envois, sidechain), mastering, mode morceau, exports WAV, stems, MIDI et projet, tap tempo, métronome, annuler / rétablir | Fait, sauf ce qui est listé au §6 |
| Une musique moins basique, qui ne sonne pas « machine », cohérente | Direction artistique, formes de morceau, motif mélodique, harmonie commune à tous, contrôles qualité, groove appris sur de vrais batteurs ; mesures dans `docs/EVALUATION.md` | Fait, mesuré |
| Entraîner le local | Grooves appris sur le Groove MIDI Dataset (8 859 mesures) ; références de production apprises sur 268 morceaux ; goûts appris sur l'appareil | Fait |
| Agir comme un directeur artistique, un chef de projet, tous les métiers, les majors | `docs/DIRECTION-ARTISTIQUE.md`, `docs/MAJOR-ET-BUSINESS.md`, Visio (DA), Maestro (producteur et chef de projet), un agent par métier | Fait |
| Un logiciel ultra poussé, rien laissé au hasard | `docs/INGENIERIE.md`, `docs/JURIDIQUE.md`, CI, tests unitaires, test de bout en bout, vérification de l'app Windows, ce présent audit | Fait |
| Écouter les productions connues pour apprendre | L'oreille (`src/audio/dsp/listen.ts`) a écouté 527 sorties de netlabels sous Creative Commons (268 gardées). Le **morceau de référence** permet à l'utilisateur d'importer les titres connus qu'il possède : ils sont analysés sur l'appareil. Les catalogues commerciaux ne peuvent pas être fouillés (§5) | Fait, dans les limites légales |
| Comprendre pourquoi tous les sons se ressemblent, et y remédier | Diagnostic chiffré et nouvelle palette : 6 machines de batterie, timbres spectraux, 42 instruments, 13 basses, effets de couleur (§4) | Fait, mesuré |
| Tout en français | Interface, agents, documentation | Fait |

## 2. Sécurité

| Domaine | Constat | Action |
|---|---|---|
| App Windows (Electron) | Isolation du contexte, bac à sable, pas de Node dans la page, navigation verrouillée sur les fichiers de l'app, liens externes ouverts hors de l'app, IPC qui valide ses entrées, clé API chiffrée par le système (DPAPI) | Permissions réduites au strict nécessaire : micro, notes MIDI (accès SysEx retiré), presse-papiers |
| Politique de sécurité du contenu | Il n'y en avait pas | Ajoutée (`index.html`) : seuls les fichiers de l'app s'exécutent, et le réseau se limite à l'API Claude. Vérifiée dans Chromium et dans l'app Windows (beat, rendu, worker, notices, morceau de référence) : aucune violation |
| Android | La clé API était rangée dans le stockage de la WebView sans chiffrement, et la sauvegarde automatique d'Android l'emportait | Fait : la clé est chiffrée en AES-256-GCM par une clé du **Keystore Android** qui ne quitte pas le téléphone (greffon `SecureStorePlugin.java`), migrée automatiquement depuis l'ancien stockage, et le fichier chiffré est exclu des sauvegardes et des transferts. Compilation vérifiée par le CI |
| Texte généré par Claude | Affiché comme du texte (React échappe tout) ; aucun `innerHTML` ni `eval` dans le code | Mention « généré par IA » et bouton « Signaler » |
| Dépendances livrées | Les dépendances directes livrées sont déclarées dans `dependencies` de `package.json` ; la liste exacte des paquets présents dans le bundle, avec versions et licences, est générée à chaque build dans `THIRD-PARTY-NOTICES.txt` (c'est elle qui fait foi, pas un nombre recopié ici). L'encodeur MP3 (LAME) est sous LGPL. Aucune affirmation « zéro vulnérabilité » n'est faite : le CI bloque sur `npm audit --omit=dev --audit-level=high` pour le code livré | Notices générées à chaque build ; LAME reste un fichier séparé et non modifié, les textes complets de la LGPL 3.0 et de la GPL 3.0 et le lien vers son code source sont dans les notices |
| Outils de fabrication | Des alertes connues dans la chaîne electron-builder, qui n'est pas livrée dans l'app (le compte exact change avec les versions et n'est pas recopié ici) | Le CI rapporte `npm audit --audit-level=high` sur l'arbre complet sans bloquer, et bloque sur le périmètre livré ; les alertes restantes demandent un changement de version majeure : à suivre |
| Vie privée | Aucune télémétrie, aucun compte. Le morceau de référence n'est ni envoyé ni gardé. En mode Claude, la demande et l'état du projet vont à l'API d'Anthropic | Documenté (`docs/JURIDIQUE.md` §6) |

## 3. Qualité, tests, performance

- **Code** : TypeScript en mode strict, avec détection du code et des paramètres inutilisés ; aucun reste de débogage. La vérification de types couvre aussi les scripts d'entraînement et d'évaluation.
- **Tests** : les tests unitaires de `tests/` (DSP, oreille, agents, musique, palette sonore, outils et équipe Claude, imports hostiles, cycle de vie, filigrane, SoundFont…) ; leur nombre se lit dans la sortie de `npm test`, il n'est pas recopié ici. Le test de bout en bout dans Chromium couvre les 15 styles, le morceau de référence, la lecture, l'édition et le digger. La vérification de l'app Windows passe par Playwright et Electron.
- **Incident** : le CI du commit `85e719a` a échoué. Sur un beat trap à 153 BPM, l'oreille entendait 102 BPM (rapport 2/3, la confusion des triolets). Cause : seuls la moitié et le double étaient envisagés. Correctif : toute la famille ½, ⅔, ¾, 1, 4/3, 3/2, 2 est comparée par l'alignement de la grille sur les coups. Le même correctif a fait passer notre démo afrobeats de 72 à 108 BPM (sa vraie valeur) et une référence house de 164 à 123 BPM.
- **Performance** : chunk d'entrée de 641 Ko (212 Ko compressés) depuis le code-splitting du 2026-12-15 (avant : 1 474 Ko / 417 Ko) ; les vues secondaires, la crew Claude (SDK Anthropic et zod, 563 Ko), les données entraînées (194 Ko) et l'encodeur MP3 sont des chunks séparés chargés au premier usage, toujours depuis les fichiers locaux de l'appareil, hors ligne. Un son de batterie se calcule en 12 ms et une note d'instrument en 5 ms, une seule fois, puis ils sont mis en cache. Un beat complet se génère en 3 à 7 s selon le style, rendu audio compris.
- **Accessibilité** : libellés ARIA sur les commandes, raccourcis clavier, contrastes de l'interface sombre. Non testé avec un lecteur d'écran (§6).

## 4. Le son

| Mesure | Avant | Après |
|---|---|---|
| Recettes de batterie utilisées | 13 | 59 |
| Grosses caisses de deux beats du même style (distance de timbre) | 1,3 | 6,6 |
| Instruments mélodiques | 18 (dont 5 « acoustiques » faits des quatre mêmes formes d'onde) | 42 (vrais spectres, 18 modèles physiques) |
| Basses | 7 (une par style) | 13 (plusieurs par style) |
| Largeur stéréo des démos | 0,2 à 1,4 % | 2,5 à 4,5 % (références : 3 à 6,4 %) |
| Punch des démos | 4,3 à 5,6 dB | 6,1 à 9,3 dB (références : 8,9 à 11,1 dB) |

Détails dans `docs/DIRECTION-ARTISTIQUE.md` §6 et `docs/EVALUATION.md`.

## 5. Juridique

Le point sensible est l'écoute de vraies productions. Les catalogues commerciaux sont exclus : les plateformes interdisent le téléchargement, et la Sacem, Sony Music et Warner Music se sont opposées à la fouille. Le corpus ne garde que des sorties de netlabels sous Creative Commons, dont seules des mesures sont conservées. Il reste à faire valider ce point par un avocat avant toute vente, notamment pour les licences « NC » et les conditions de l'Internet Archive ; deux solutions de repli sont prévues. Tout est détaillé dans `docs/JURIDIQUE.md` §1 bis. Corrigé pendant cet audit : le SDK Anthropic est sous licence Apache-2.0, pas MIT comme l'indiquait le tableau des licences.

## 6. Ce qui n'est pas fait, et pourquoi

Fait depuis la dernière version de cet audit : banques de sons enregistrés (SoundFont), oreille musicale et grilles par style et par humeur, automation dessinée (aussi écrite dans l'export MIDI : contrôleurs 7, 10 et 74), export MP3, filigrane audio IA, clé API dans le Keystore Android, décompte avant l'enregistrement aux pads, signature de l'installeur Windows préparée dans le CI.

| Manque | Pourquoi | Suite prévue |
|---|---|---|
| Séparation de stems | Il faut un modèle d'IA de plusieurs centaines de Mo | Version PC d'abord (ONNX) |
| Plugins VST | Impossibles sur Android et dans une page web | Version plugin (VST3 / AU) à long terme |
| Signature de l'installeur Windows | Le CI la fait dès que les secrets `WINDOWS_CERT_PFX_BASE64` et `WINDOWS_CERT_PASSWORD` existent ; il faut acheter le certificat de signature de code | Avant la distribution publique |
| Manifeste C2PA signé | Le filigrane et les métadonnées marquent déjà les fichiers ; un manifeste C2PA demande un certificat de signature | Avec le certificat ci-dessus |
| Adresse de réception des signalements | Elle appartient à l'éditeur | Variable `BEATCREW_REPORT_EMAIL` du dépôt, à remplir |
| Test avec un lecteur d'écran, tests sur téléphones réels | Pas d'appareil dans le CI | Firebase Test Lab ou tests manuels |
| Validation juridique du corpus d'écoute | Revient à un avocat | Voir §5 |
