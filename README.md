# CrewOS BeatCrew

**Un studio musical où une équipe de 12 agents IA compose un morceau de A à Z, toute seule — l'utilisateur ouvre, écoute, garde, retouche ou jette.**

CrewOS BeatCrew fusionne BeatCrew (beatmaking : séquenceur, piano roll, pads,
sampler, mixage, arrangement, exports) et CrewOS (modules de production,
bibliothèque, intelligence) en une seule application **Android et Windows**.
Le but n'est pas un catalogue de réglages à piloter : c'est une crew autonome
qui fait la musique, apprend des verdicts de l'utilisateur, et laisse le
manuel toujours possible sans jamais l'imposer.

La CI GitHub Actions produit des artefacts **non signés** (APK/AAB Android,
installateur Windows). Aucune publication signée ni store pour l'instant.
Le même code Electron peut être empaqueté en local pour Linux et macOS, mais
ces plateformes ne sont ni construites ni testées par la CI et aucun artefact
n'en est publié.

## Le principe : automatique partout, libre par défaut

- **Ouvrir → écouter → garder / retoucher / jeter.** La crew autonome est
  activée par défaut : à l'ouverture, les agents créent seuls un morceau
  complet (composition, arrangement, effets, mix, mastering/QC), au plus une
  fois par jour et app ouverte uniquement. Si un projet est en cours, c'est
  une proposition séparée, jamais un écrasement.
- **Libre par défaut, genres en option.** Pas de catalogue de genres devant :
  les agents composent librement en piochant et mélangeant leurs grammaires
  internes — musique du monde au sens large (rap et ses sous-genres,
  afrobeat, amapiano, maqâm, raga, flamenco, house, salsa, jazz, gamelan,
  lo-fi, R&B, drum & bass…). Le pilotage reste possible en un tap ou une
  phrase ; genre, sous-genre, humeur et fusion de genres vivent dans les
  réglages avancés. Le goût est appris sur les verdicts garder/jeter.
- **Chaque module propose d'abord.** Les écrans montrent la proposition déjà
  paramétrée de la crew (garder en 1 tap, autre proposition, jeter) ; les
  formulaires sont relégués en « Personnaliser (optionnel) ».
- **Manuel et verrous toujours possibles**, jamais écrasés par l'automatique.
  Rien n'est publié, vendu, dépensé, supprimé ou partagé sans validation.
- **Pas de fonctions liées aux paroles** : ce n'est pas le but de l'app.

## La crew : 12 agents et THE Brain

| Agent | Rôle |
| --- | --- |
| **Visio** | Direction artistique : direction avant la première note, verdict d'A&R à la fin |
| **Maestro** | Producteur : planifie, répartit, fait passer les contrôles qualité |
| **Kicko** | Batterie et groove |
| **Subby** | Basse et 808, verrouillée sur le kick |
| **Harmo** | Harmonie et grilles d'accords |
| **Mélo** | Mélodie, motif, contre-chant |
| **Crate** | Sampling : digger, découpage, retournement |
| **Sona** | Sound design et palette sonore |
| **Archi** | Arrangement et structure du morceau |
| **Mixo** | Mix mesuré |
| **Masta** | Mastering mesuré |
| **Critik** | Critique et notation des versions |

Au-dessus des rôles, **THE Brain** coordonne : délibération entre hypothèses
concurrentes, débat structuré des agents, mémoire des goûts et des verdicts
de l'utilisateur (corrigeable en phrase : « je préfère… », « plus jamais
de… », « oublie… »), anticipation bornée et annulable, auto-correction
gardée seulement si la remesure est meilleure, calibration des prédictions
sur les verdicts réels. Le harnais de mesure est documenté dans
[docs/CERVEAU-QI-MUSICAL.md](docs/CERVEAU-QI-MUSICAL.md) et
[docs/THE_BRAIN.md](docs/THE_BRAIN.md) — des mesures internes honnêtes, pas
un « QI » humain.

Les agents locaux fonctionnent **hors ligne, gratuitement, en quelques
secondes**, sans compte ni clé. Un mode Claude optionnel (clé API Anthropic
de l'utilisateur, stockée chiffrée sur l'appareil quand le système le
permet, plafond de coût par demande) peut retravailler un premier jet local.

## Sonorité avant tout

- **Plugins internes originaux** développés dans l'application : instruments
  modélisés/physiques (piano à cordes et marteau, guitares, cordes frottées,
  vents, lames, percussions du monde…), batterie synthétisée articulée,
  basses/808, et suite d'effets (EQ, compression, saturation, reverb, delay,
  sidechain, mastering…). Pas d'hébergement de plugins externes type VST :
  les équivalents sont internes. Les effets sont réglés automatiquement par
  les agents et touchables en manuel.
- **Instruments enregistrés libres en packs.** Le socle de l'app reste léger ;
  des packs de contenu se téléchargent **automatiquement** sur le stockage de
  l'appareil (reprise après coupure, progression honnête, état
  téléchargement/installation distingué), par paliers de taille annoncés.
  Banques libres de droits vérifiées (CC0/CC-BY) : Salamander Grand Piano,
  VCSL, Karoryfer, MuseScore General, et d'autres kits épinglés par commit
  avec attribution. Quand un pack installé couvre une famille, les agents
  préfèrent l'enregistré ; chaque piste affiche sa « source du son ».
  L'import manuel reste possible (SF2/SF3, SFZ + échantillons, en 1 tap).
- **Entraînement uniquement sur ressources libres vérifiées** (CC0/CC-BY,
  provenance et licence par ressource, quarantaine avant usage, extraction de
  grammaires générales sans copier d'œuvre). Pas d'entraînement sur de
  l'audio protégé, même étiqueté « free ».

## Intelligence locale et hybride gratuit

- **Modèles locaux téléchargés automatiquement** selon l'appareil sondé
  (WebGPU, RAM, stockage) : embeddings e5 pour la recherche et la mémoire,
  modèles Qwen par paliers pour la discussion « Parler à la crew » et l'aide
  au brief — réponses avec provenance affichée, génération bornée et
  anti-boucle, repli factuel étiqueté quand le modèle n'est pas prêt. Le
  modèle ne compose jamais les notes : ce sont les agents.
- **Hybride gratuit par défaut, budget 0 €** : le personnel et le sensible
  restent en local ; le cloud gratuit (quotas documentés, synchronisation
  par en-têtes réels, fallback entre fournisseurs) ne sert qu'avec
  consentement, pour les tâches lourdes ou non sensibles.
- **Cluster PC + téléphones** préparé dans l'app (nœuds appairés, file de
  jobs) ; la validation sur matériel réel est en cours.
- Honnêteté : **pas de gros modèle génératif type Suno en local** — poids
  propriétaires fermés et mur GPU/RAM sur téléphone/PC modeste. Le moteur
  natif GGUF (classe Qwen 4B Q4_K_M) est préparé mais **inactif** tant que le
  workflow NDK ne l'active pas. Détails :
  [docs/MODELES-LOCAUX.md](docs/MODELES-LOCAUX.md),
  [docs/FOURNISSEURS_IA_GRATUITS.md](docs/FOURNISSEURS_IA_GRATUITS.md).

## L'interface : 5 onglets, lecteur premier

Cinq destinations — **Écouter / Créer / Studio / Bibliothèque / Plus** — en
barre du bas sur téléphone, en rail sur PC, sans chips de navigation. Le
lecteur musical est la première chose visible (pochette générée, sections
tappables, garder/retoucher/jeter), les 12 agents sont visibles et actifs,
et aucune fonction n'est perdue derrière les menus : recherche et entrées
directes en 1 tap vers les modules.

Accessibilité : navigation clavier complète (y compris piano roll et pads),
états annoncés aux lecteurs d'écran, contrastes vérifiés par calcul, cibles
tactiles d'au moins 40 px, animations réduites si le système le demande,
axe-core (WCAG 2.2 A/AA + bonnes pratiques) en CI sur chaque écran, PC et
téléphone. Ce n'est pas une certification WCAG : l'app n'a pas encore été
testée avec un lecteur d'écran réel ni au zoom 400 %.

## Le studio complet

- **Séquenceur** par piste (accents, ghosts, rolls, triolets, automation
  volume/pan/filtre), **piano roll** avec microtons éditables en cents
  (maqâm, raga, quart de ton) et ornements rendus, **pads** quantifiés avec
  contrôleurs MIDI, **sampler** (import, micro, découpe par transitoires,
  timestretch, analyse tempo/tonalité/LUFS).
- **Mixeur** complet : EQ, dynamique, saturation, sidechain, routage
  groupes/aux, gel/bounce réversible, master mesuré (LUFS/true-peak
  approximatifs, non certifiés).
- **Arrangement** par sections avec transitions, **piste audio/voix native**
  (prises, comping, punch, harmonies, vocoder maison — sans atelier de
  paroles), import MIDI assigné automatiquement aux rôles, audio-to-MIDI
  monophonique.
- **Exports** : WAV, MP3 320 kbit/s, FLAC/Ogg FLAC, stems ZIP, MIDI,
  partition MusicXML, fichier projet ; **export un tap** vérifié par
  relecture et remesure ; presets loudness par destination.
- **Album automatique**, **radio personnelle**, **A/B aveugle** qui apprend
  de l'oreille, **live/performance** quantifié, signature sonore dosable,
  santé auditive (dose d'écoute), cours intégrés depuis le journal réel.
- **Collaboration et synchro** par bundle fichier (versions immuables, fusion
  sans perte) ; relais chiffré préparé et branché côté interface, mais
  **aucun serveur déployé** — dit dans l'app
  ([docs/RELAIS-SECURITE-SORTIE.md](docs/RELAIS-SECURITE-SORTIE.md)).
- **Sauvegarde totale chiffrée** : projets, samples, goût, verdicts, mémoire
  du cerveau et préférences.
- **Modules CrewOS** (DrumLab, ChordForge, SampleChopLab, MixCheck,
  RightsLedger, HearingGuard, etc.) branchés sur des moteurs réels ou
  étiquetés honnêtement « réel / partiel / aperçu » dans l'interface.

## Filigrane IA

Chaque export audio porte, en plus de la mention dans les métadonnées, un
filigrane conçu pour être inaudible et mesuré résistant au MP3, à la coupe,
au changement de volume et au passage en mono. L'app sait vérifier si un
fichier en provient. C'est la réponse au marquage lisible par machine du
règlement européen sur l'IA (article 50). Détail :
[docs/JURIDIQUE.md](docs/JURIDIQUE.md).

## État honnête du projet

- Artefacts CI **non signés** Android/Windows, pas de publication store ;
  signature et publication préparées
  ([docs/PUBLICATION.md](docs/PUBLICATION.md),
  [docs/PACKAGING.md](docs/PACKAGING.md)).
- **2061/2061 tests** unitaires verts au commit de référence de cette
  version — une preuve de fonctionnement, pas de qualité vécue.
- La **qualité sonore est jugée à l'oreille de l'utilisateur**, en A/B mêmes
  graines ; aucun univers ni instrument n'est déclaré « au niveau » tant
  qu'il ne l'a pas dit. Validations terrain (téléphone, PC, cluster, micro,
  MIDI, téléchargements réels de packs et modèles) en cours.

## Installer

Guide complet : [docs/PACKAGING.md](docs/PACKAGING.md).

- **Android** : GitHub Actions → *CrewOS BeatCrew Unified* → dernière
  exécution → Artifacts → `crewos-beatcrew-android-unsigned` (autoriser
  l'installation d'applications inconnues ; Android 8.0 minimum).
- **Windows** : même endroit, artefact Windows (installeur + portable), ou
  `npm run dist:win` en local. SmartScreen peut avertir car l'application
  n'est pas signée : *Informations complémentaires → Exécuter quand même*.

## Développer

Node 24 requis (voir `engines` dans `package.json`).

```
npm install
npm run dev            # l'app dans le navigateur
npm test               # tests unitaires
npm run check:prepush  # secret-scan, typecheck, lint, tests, build, budget bundle
npm run build          # version web dans dist/
npm run e2e            # parcours navigateur (build e2e dédié)
npm run eval           # banc d'évaluation musicale
```

- **Android** : `npm run build && npx cap sync android`, puis ouvrir
  `android/` dans Android Studio.
- **Windows** : `npm run dist:win` (fichiers dans `release/`).
- **Linux / macOS** : empaquetage local possible (`npm run dist:linux`,
  `node scripts/package-desktop.mjs mac`), jamais construit ni testé en CI.

## Documentation

| Document | Contenu |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Le code et le modèle de données |
| [docs/DIRECTION-ARTISTIQUE.md](docs/DIRECTION-ARTISTIQUE.md) | La bible musicale : cohérence, groove, son, contrôles qualité |
| [docs/THE_BRAIN.md](docs/THE_BRAIN.md) | Le cerveau partagé des agents |
| [docs/CERVEAU-QI-MUSICAL.md](docs/CERVEAU-QI-MUSICAL.md) | Le harnais de mesure du cerveau, avant/après |
| [docs/EVALUATION.md](docs/EVALUATION.md) | Le moteur musical mesuré |
| [docs/MODELES-LOCAUX.md](docs/MODELES-LOCAUX.md) | Modèles locaux, paliers, limites |
| [docs/FOURNISSEURS_IA_GRATUITS.md](docs/FOURNISSEURS_IA_GRATUITS.md) | IA gratuites, quotas, hybride |
| [docs/CREWOS_BRIDGE.md](docs/CREWOS_BRIDGE.md) | Le pont CrewOS (CrewLink) |
| [docs/RELAIS-SECURITE-SORTIE.md](docs/RELAIS-SECURITE-SORTIE.md) | Relais collab/synchro, sécurité, sortie |
| [docs/JURIDIQUE.md](docs/JURIDIQUE.md) | Licences, AI Act, droit d'auteur, RGPD |
| [docs/PACKAGING.md](docs/PACKAGING.md) | CI, artefacts, signature, checklist appareils |
| [docs/PUBLICATION.md](docs/PUBLICATION.md) | Préparation signature/publication |
| [training/README.md](training/README.md) | Entraînement des agents sur ressources libres |
| [training/CORPUS.md](training/CORPUS.md) | Corpus écouté : crédits et licences |
