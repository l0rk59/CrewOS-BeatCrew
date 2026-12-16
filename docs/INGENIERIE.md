# Ingénierie : comment BeatCrew est construit, testé, livré et sécurisé

Ce document décrit les pratiques d'ingénierie du projet, telles qu'une équipe produit exigeante les appliquerait, et ce qui reste à faire. L'architecture détaillée du code est dans `docs/ARCHITECTURE.md`.

## 1. Principes

1. **Le musical est du code testable.** Chaque règle de la direction artistique (`docs/DIRECTION-ARTISTIQUE.md`) est appliquée par une fonction et vérifiée par un test ou par le banc d'évaluation.
2. **Hors ligne d'abord.** Les agents locaux font tout sans réseau ; Claude est une option.
3. **Déterministe.** Une graine donne le même beat : on peut reproduire un bug, comparer deux versions, écrire des tests.
4. **Le projet est du JSON.** Tout ce qu'un agent ou l'utilisateur change vit dans `Project` : annulation, sauvegarde, envoi à Claude et comparaison sont gratuits.
5. **Le son se calcule.** Batterie, instruments, disques du digger : tout est synthétisé par le code, donc libre de droits et léger à distribuer.

## 2. Qualité

### Les tests

| Niveau | Où | Ce qui est vérifié |
|---|---|---|
| Unitaires DSP | `tests/dsp.test.ts` | Filtres, synthèse de batterie, analyse (tempo, tonalité, LUFS), WAV (avec métadonnées), MIDI |
| Agents | `tests/agents.test.ts` | Les 15 styles produisent un morceau valide (notes, parties, sections), revues ≥ 75 en harmonie et ≥ 50 en arrangement, révisions, digger, qualité des grilles (2 000 accords), morceau de référence (tempo, tonalité, swing repris ; réglages manuels respectés) |
| Musique | `tests/music.test.ts` | Modèles de groove appris, fiche DA, formes de morceaux, cohérence mélodie / accords (> 90 % de notes d'accord sur les temps forts, < 2 % de frottements), registre du contre-chant, turnaround, round-robin, swing en croches, fondu, justesse des instruments modélisés (< 6 cents) |
| Claude | `tests/claude-tools.test.ts`, `tests/claude-crew.test.ts` | Outils sur le projet, boucle de l'agent avec un client simulé (délégation, réflexion, erreurs) |
| Oreille | `tests/listen.test.ts` | Sur des morceaux synthétiques : tempo, motif de batterie et densités, swing de 62 %, accords et tonalité, sections (intro calme puis beat), largeur stéréo, punch et plage de volume |
| Navigateur | `e2e/smoke.mjs` | Dans Chromium : génération par l'interface, morceau de référence importé et analysé dans un worker puis suivi par l'équipe, lecture, rendu audio des 15 styles, révision, digger, édition, annulation, mode morceau, aucune erreur console, captures desktop et mobile |

`npm test` et `npm run e2e` tournent dans le CI à chaque push (le nombre de tests se lit dans la sortie de la commande ; il n'est pas recopié dans la documentation, pour ne pas devenir faux). `npm run typecheck` vérifie aussi les scripts d'entraînement et d'évaluation (`tsconfig.scripts.json`).

### Le banc d'évaluation musicale

`docs/EVALUATION.md` compare objectivement deux versions du moteur sur 90 morceaux (15 styles × 6 graines) : notes dans l'accord, frottements, reprise du motif, mesures copiées, mouvement du groove, placement humain, transitions. C'est le **test de non-régression musicale** : une modification du moteur qui fait baisser un indicateur doit être justifiée.

### Ce qui reste à faire

- Lancer le banc d'évaluation dans le CI et publier le tableau à chaque version.
- Tests de rendu audio en « golden files » tolérants (spectre et loudness à ± 1 dB) pour détecter une régression du son.
- Tests de propriétés (fast-check) sur la théorie : tout accord généré est dans la tonalité ou emprunté de façon contrôlée, toute note est dans la tessiture de l'instrument.
- Tests d'interface sur Android réel (Firebase Test Lab ou appareil) et sur Windows (Electron sous Playwright).

## 3. Performance

| Budget | Cible | Mesure actuelle (conteneur de CI, lent) |
|---|---|---|
| Génération d'un morceau complet, agents locaux | < 10 s sur un téléphone milieu de gamme | 4 à 8 s dans Chromium du CI, mix et mastering compris |
| Composition seule (sans écoute) | < 200 ms | 10 à 150 ms selon le style |
| Note d'instrument modélisé | < 20 ms | 1 à 15 ms (piano le plus coûteux) |
| Démarrage de la lecture | < 300 ms | les notes d'instruments sont calculées avant le premier temps, puis mises en cache |
| Export WAV d'un morceau de 2 min 30 | < 30 s sur PC | 40 à 60 s dans le conteneur de CI (6 min avant la programmation progressive) |

Décisions qui tiennent ces budgets : caches globaux (batterie, notes d'instruments), rendus de mesure à 22 050 Hz, mastering mesuré sur 4 mesures du refrain, inserts d'effets créés seulement quand ils servent, nappes jamais grattées (une règle musicale qui divise aussi par deux le temps de rendu), et surtout **programmation progressive des rendus hors ligne** : les notes sont posées deux mesures à l'avance pendant que le rendu avance (`suspend` / `resume` de l'`OfflineAudioContext`), au lieu de charger tout le morceau dans le graphe audio. Résultat identique à -66 dB près, 6,5 fois plus rapide sur un morceau chargé.

À faire : moteur de lecture dans un AudioWorklet (lecture sans à-coups même quand l'interface est occupée), rendu des exports dans un Web Worker avec barre de progression.

## 4. Fiabilité

- Sauvegarde automatique dans IndexedDB, annulation et rétablissement sur les 80 derniers états (plafond du store, avec regroupement des gestes).
- Chaque agent vérifie l'arrêt demandé par l'utilisateur ; une erreur d'un agent est affichée sans perdre le projet.
- Les projets lus depuis un fichier ou écrits par Claude passent par `normalizeProject` (valeurs bornées, références vérifiées).

À faire : rapport de plantage opt-in (Sentry auto-hébergé ou équivalent), export de diagnostic (journal des agents + projet) depuis l'app.

## 5. Sécurité

L'audit du 14 décembre 2026 (`docs/AUDIT.md` §2) a ajouté une politique de sécurité du contenu (seuls les fichiers de l'app s'exécutent, et le réseau se limite à l'API Claude), réduit les permissions de l'app Windows (accès SysEx retiré) et exclu la clé API des sauvegardes Android.


| Sujet | État |
|---|---|
| Clé API Claude | Fournie par l'utilisateur. Sur PC : **chiffrée par le système** (`safeStorage` d'Electron : DPAPI sous Windows, trousseau sous macOS et Linux). Sur Android : **chiffrée en AES-256-GCM par une clé du Keystore Android** qui ne quitte pas le téléphone (`SecureStorePlugin.java`), le texte chiffré rangé dans des préférences privées exclues des sauvegardes. Si le système ne sait pas chiffrer (Linux sans trousseau, démo web), l'app le dit explicitement et ne garde la clé en clair (ou simplement obfusquée sous Linux) qu'avec le consentement coché de l'utilisateur ; sans consentement, elle ne vit que le temps de la session, et un coffre qui cesse de fonctionner ne fait jamais rebasculer en clair en silence. Vérifié dans Electron (pont IPC et repli) ; la compilation Android du greffon est vérifiée par le CI. |
| Electron | `contextIsolation`, `sandbox`, pas de `nodeIntegration`, pont minimal (`preload.cjs` : enregistrer un fichier, ouvrir un lien, secrets), permissions limitées au micro et au MIDI |
| Contenu venant de Claude | Validé par des schémas (zod) avant d'agir sur le projet ; aucun code exécuté |
| Fichiers importés | Décodés par le navigateur ou par le lecteur WAV de l'app ; les projets `.beatcrew` sont normalisés |
| Chaîne de dépendances | `package-lock.json` versionné ; les dépendances livrées sont déclarées dans `dependencies` de `package.json` et leurs licences sont générées à chaque build dans `THIRD-PARTY-NOTICES.txt`. Le CI bloque sur `npm audit --omit=dev --audit-level=high` (code livré) et rapporte sans bloquer l'audit de l'arbre complet (chaîne electron-builder) |
| Signature | Android : clé de publication injectée par le CI depuis les secrets (jamais dans le dépôt). Windows : à ajouter |

Fait : la clé Android dans le Keystore et la politique de sécurité du contenu (CSP) dans `index.html`, vérifiée sous Electron et dans Chromium.

À faire :

1. **Signature Windows** (Azure Trusted Signing ou certificat ; le CI signe dès que les secrets existent) et mise à jour automatique signée (electron-updater).
2. **SBOM** (CycloneDX) et audit des dépendances à chaque version ; Dependabot.

## 6. Données et vie privée

Aucune collecte : pas de compte, pas de télémétrie. Le mode Claude envoie les demandes et l'état du projet à l'API d'Anthropic avec la clé de l'utilisateur. Détails et obligations : `docs/JURIDIQUE.md`.

## 7. Accessibilité et langues

- Interface en français, navigation complète au clavier (piano roll et pads compris), états annoncés (`aria-pressed`, noms de pistes), contrastes de texte d'au moins 4,5:1 vérifiés par calcul, cibles d'au moins 24 × 24 px ; axe-core (WCAG 2.2 A et AA) tourne en CI sur chaque écran, PC et téléphone, et le smoke test fait un parcours clavier. Le détail et les limites (pas de certification, pas encore de test avec un lecteur d'écran réel ni au zoom 400 %) sont dans le README.
- À faire : test avec un lecteur d'écran réel, zoom 400 %, mode contraste élevé, traduction anglaise (les textes sont déjà regroupés par écran).

## 8. Livraison

| Étape | Outil |
|---|---|
| Intégration continue | GitHub Actions (`.github/workflows/beatcrew.yml`) : typecheck, tests unitaires, build, test navigateur, puis APK, AAB et installeurs Windows |
| Android | Capacitor 9, API cible 37 (Google Play exige 36 depuis le 31 août 2026), APK pour l'installation directe et **App Bundle (AAB) signé** pour Google Play |
| Windows | Electron 45 et electron-builder : installeur NSIS et version portable |
| Version | `beatcrew-vX.Y.Z` : tag Git → le CI publie la release avec les fichiers |
| Démo web | Build `VITE_DEMO=1` publiée comme artefact Claude |

À faire : versionnement sémantique et journal des modifications (CHANGELOG), canal bêta (piste de test interne de Google Play), mises à jour automatiques sur Windows, macOS et iOS (Capacitor iOS, notarisation Apple).

## 9. Les modèles entraînés (MLOps)

- **Données** : Groove MIDI Dataset v1.0.0 (CC BY 4.0), somme SHA-256 de l'archive notée dans `training/README.md`.
- **Entraînement reproductible** : `training/fetch-gmd.sh` puis `node training/train-grooves.mjs` → `src/agents/trained/grooves.json` (source, licence et crédit inclus dans le fichier).
- **Validation** : `tests/music.test.ts` vérifie la présence et la forme des modèles et ce qu'ils ont appris (accents du backbeat, ghost notes).
- **Évaluation** : le banc d'évaluation mesure l'effet sur la musique produite.
- **Références de production** : `training/listen-corpus.ts` écoute des sorties de netlabels sous licences Creative Commons (téléchargement partiel, analyse, suppression de l'audio), `training/train-references.ts` en tire les médianes par style → `src/agents/trained/references.json` (12 Ko) et les crédits → `training/CORPUS.md`. Les règles de tri (netlabels seulement, pas de parole, pulsation régulière dans la plage du style) sont dans `training/corpus-rules.ts`. Une amélioration de l'oreille se propage avec `--relisten` : les mêmes morceaux sont réécoutés.

À faire : version du modèle dans le fichier, comparaison automatique entre deux entraînements, nouvelles données sous licence claire (enregistrements de batteurs commandés, contributions d'utilisateurs avec consentement explicite).

## 10. Feuille de route

| Horizon | Musique | Produit | Technique |
|---|---|---|---|
| Court terme | Étendre l'apprentissage des goûts (fait : lanes, instruments, tempo) à la densité et à l'énergie ; « refais seulement le refrain » ; voix stéréo (unisson désaccordé) pour les nappes | Bouton « Signaler » sur le texte de Claude ; fiche de métadonnées ; extraits de 30 s | C2PA signé ; signature Windows (filigrane, Keystore et CSP faits) |
| Moyen terme | Plus de lanes par style ; topline vocale assistée ; la référence importée guide aussi l'arrangement (sections, énergie) | Packs payants (lanes, instruments) ; mode éducation | AudioWorklet ; rendu en Web Worker ; tests sur appareils ; iOS |
| Long terme | Modèles mélodiques entraînés sur des données sous licence | Collaboration en temps réel, synchronisation | Séparation de stems locale (ONNX) sur PC ; version plugin VST3 / AU |

## 11. Risques techniques

| Risque | Parade |
|---|---|
| Lenteur sur les vieux téléphones | Budgets de performance, caches, AudioWorklet à venir |
| Évolution de Chromium / WebView (Web Audio) | Test navigateur dans le CI, versions épinglées |
| Changements de l'API Claude | Client officiel, modèle par défaut configurable, tests avec client simulé |
| Régression musicale silencieuse | Banc d'évaluation, seuils dans les tests |
| Fuite de clé API | Chiffrement système sur PC, Keystore sur Android, aucune clé côté éditeur |
