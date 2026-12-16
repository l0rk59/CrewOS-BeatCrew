# Pont CrewOS — BeatCrew, studio central

BeatCrew n'est plus une île : il est le studio central de l'écosystème
musical CrewOS de Lorenzo (Windows + Android). SampleVault, IdeaCatcher,
MindCrew, AgentHub, ReleaseDeck et EarLab échangent avec BeatCrew via le
protocole **CrewLink v1**, un fichier `.crewlink.json`.

Écran dans l'app : **Projet → CrewOS**. Réglages IA : **Projet → Réglages →
AI Gateway CrewOS**.

## Ce qui marche dans ce MVP fichier

| Flux | Dans BeatCrew |
| --- | --- |
| BeatCrew → CrewOS | Export du projet courant (titre, BPM, tonalité, genre, direction), des métadonnées de la bibliothèque de samples, du goût partagé et d'une activité d'export. Audio WAV des samples embarquable sur demande explicite, sous plafonds. |
| BeatCrew → fichier projet | Export `.beatcrew` existant, inchangé. |
| SampleVault → BeatCrew | Import des samples qui contiennent de l'audio WAV base64 dans la bibliothèque du sampler (nom, BPM, tonalité). Les samples sans audio restent des références listées : aucun faux sample silencieux. |
| IdeaCatcher → BeatCrew | Une idée devient un **nouveau** projet (nom, BPM, tonalité FR/EN, genre connu, ambiance, samples liés présents ou embarqués) après confirmation et sauvegarde du projet courant, ou un brief prérempli pour les agents. |
| MindCrew → BeatCrew | Notes en inbox : brief agents prérempli ou copie. |
| AgentHub → BeatCrew | Tâches et résultats en inbox : brief agents prérempli. |
| ReleaseDeck → BeatCrew | Releases et statuts visibles dans l'inbox. |
| EarLab / feedback → BeatCrew | Goût partagé et feedback fusionnés une seule fois par bundle (bouton explicite), pour ne pas compter deux fois les mêmes avis. |
| MixCheck → BeatCrew | Mesures (score, LUFS, true peak, dynamique, largeur) et checklist visible dans l'inbox ; bouton « Brief agents + checklist » ou copie. BeatCrew renvoie son propre MixCheck quand des scores d'écoute ou un profil de référence mesuré existent — jamais inventé. |
| GrooveDNA → BeatCrew | Groove reçu applicable au projet actuel (tempo + swing, annulable), ou nouveau projet + brief prérempli, ou brief seul. BeatCrew exporte le groove du projet courant (swing réel, famille de feel). |
| RightsLedger → BeatCrew | Droits affichés avec statut ; tout statut non `cleared` (pending, uncleared, expired, unknown) déclenche une alerte dans l'inbox et une confirmation avant export CrewLink ou `.beatcrew`. Le ledger reçu repart à l'export, revalidé. |
| TimeCapsule ↔ BeatCrew | Snapshot de métadonnées du projet (tempo, tonalité, genre, swing, comptes pistes/patterns/sections/samples) généré à chaque export, visible dans l'inbox, exportable en JSON ou copiable. Aucun audio, aucun contenu de patterns. |
| Field recordings / stems / collab / listings → BeatCrew | Métadonnées reçues affichées dans l'inbox (l'audio des enregistrements passe par SampleVault/samples). Le mapping LivePad d'une collaboration est affiché tel quel : **aucun contrôle distant**, aucune action déclenchée depuis le bundle. |
| Phase 3 → BeatCrew | DrumLab (kits), ChordForge (progressions), SampleChopLab (chops), MIDIForge (midiPatterns), PromoClipLab, VersionBattle, PatchVault, ReferenceDNA, HearingGuard, PluginVault, JamRoom : cartes dans l'inbox avec résumé des données, brief agents prérempli, copie/export des métadonnées. Actions sûres avec confirmation et annulables : appliquer tempo/swing/tonalité/genre connu, ajouter les notes extractibles (MIDI, progression, grille de pas) comme nouveau pattern + section, appliquer un patch à la piste synthé visée, appliquer la structure d'une référence. |
| Phase 4 → BeatCrew | BassLab (patch basse + notes), ArrangementMap (structure applicable, sections converties en mesures), TransitionLab (FX de la dernière section), SmartSearch, ModelLab, BackupMesh (métadonnées seulement : l'état complet embarqué par CrewOS est retiré à la frontière), MelodyLab (notes applicables), TextureLab (patch), VinylLab, RepairLab, CoverForge, MetadataForge (titre applicable au projet, copie/export), GenreAtlas (tempo de fourchette applicable). |
| Phase 5 AgentOS ↔ BeatCrew | Missions reçues affichées avec plan, débat, audit et budget ; bouton « Brief mission BeatCrew » prérempli. À l'export, BeatCrew renvoie un rapport de mission (métriques réelles du projet : tempo, tonalité, pistes, patterns, sections, samples, score d'écoute si mesuré) et un feedback par mission. Aucune exécution automatique de mission n'est prétendue. |
| BeatCrew → phases 3-5 | À chaque export : kit du projet (pistes de batterie réelles), arrangement (sections réelles), métadonnées du projet, plus les collections génériques reçues renvoyées revalidées. |

Rien n'est appliqué automatiquement à l'import : le rapport dit ce qui est
arrivé, et chaque application (samples, goût, projet) est une action
explicite. L'inbox est conservée sur l'appareil sans l'audio embarqué
(les références restent, l'audio importé vit dans la bibliothèque).

## Protocole CrewLink v1

```json
{
  "app": "CrewOS | BeatCrew",
  "kind": "crewlink",
  "format": 1,
  "exportedAt": "ISO 8601",
  "source": { "app": "CrewOS", "version": "0.1.0" },
  "entities": {
    "projects":  [{ "id": "...", "title": "...", "bpm": 140, "key": "Fm", "genre": "trap", "status": "...", "notes": "...", "updatedAt": "ISO" }],
    "samples":   [{ "id": "...", "name": "...", "bpm": 140, "key": "Fm", "type": "loop", "tags": [], "duration": 4.2, "sourceApp": "SampleVault", "updatedAt": "ISO", "audio": { "mime": "audio/wav", "base64": "..." } }],
    "ideas":     [{ "id": "...", "title": "...", "description": "...", "chords": "Fm Db Ab Eb", "bpm": 142, "key": "Fa mineur", "mood": "mélancolique", "status": "...", "sampleIds": [], "updatedAt": "ISO" }],
    "notes":     [{ "id": "...", "title": "...", "body": "...", "tags": [], "links": [], "updatedAt": "ISO" }],
    "agentTasks":[{ "id": "...", "agentId": "melody", "title": "...", "prompt": "...", "status": "todo", "result": "...", "contextRefs": [], "updatedAt": "ISO" }],
    "releases":  [{ "id": "...", "title": "...", "status": "draft", "releaseDate": "2026-12-20", "platforms": [], "updatedAt": "ISO" }],
    "feedback":  [{ "id": "...", "targetType": "genre", "targetId": "trap", "liked": true, "corrections": { "lane": "Trap mélodique", "bpm": 142 }, "createdAt": "ISO" }],
    "mixChecks": [{ "id": "...", "title": "...", "projectId": "...", "status": "...", "score": 72, "loudnessLufs": -11.2, "truePeakDb": -0.8, "dynamicRangeLu": 6.5, "stereoWidth": 0.8, "issues": ["..."], "notes": "...", "updatedAt": "ISO" }],
    "grooves":   [{ "id": "...", "name": "...", "bpm": 142, "swing": 62, "swingUnit": 1, "family": "...", "pocket": 0.7, "humanize": 0.3, "kickDensity": 0.25, "snareDensity": 0.5, "hatDensity": 0.8, "pattern": "x..x....", "tags": [], "notes": "...", "updatedAt": "ISO" }],
    "fieldRecordings": [{ "id": "...", "name": "...", "location": "...", "recordedAt": "ISO", "duration": 42, "sampleRate": 48000, "sampleId": "...", "tags": [], "notes": "...", "updatedAt": "ISO" }],
    "rights":    [{ "id": "...", "title": "...", "projectId": "...", "sampleId": "...", "kind": "sample", "status": "cleared|pending|uncleared|expired|unknown", "rightsHolder": "...", "license": "...", "territory": "...", "expiresAt": "2027-01-01", "notes": "...", "updatedAt": "ISO" }],
    "stems":     [{ "id": "...", "name": "...", "projectId": "...", "role": "drums", "format": "wav", "sampleRate": 48000, "bitDepth": 24, "channels": 2, "duration": 96, "fileRef": "drums.wav", "status": "...", "updatedAt": "ISO" }],
    "collab":    [{ "id": "...", "title": "...", "projectId": "...", "participants": ["nom"], "role": "...", "status": "...", "padMapping": [{ "pad": "A1", "label": "Kick" }], "notes": "...", "updatedAt": "ISO" }],
    "listings":  [{ "id": "...", "title": "...", "projectId": "...", "platform": "...", "status": "...", "priceAmount": 29.99, "currency": "EUR", "url": "https://…", "updatedAt": "ISO" }],
    "snapshots": [{ "id": "...", "title": "...", "projectId": "...", "label": "...", "bpm": 142, "key": "Fm", "genre": "trap", "swing": 62, "trackCount": 12, "patternCount": 4, "sectionCount": 3, "sampleCount": 5, "notes": "...", "createdAt": "ISO", "updatedAt": "ISO" }],
    "kits":      [{ "id": "...", "title": "...", "status": "...", "notes": "...", "tags": [], "linkedIds": [], "data": { "steps": [true, false], "bpm": 92, "swing": 58 }, "updatedAt": 1798000000000 }],
    "agentMissions": [{ "id": "...", "title": "Mission : ...", "status": "...", "notes": "rapport", "tags": [], "linkedIds": [], "data": { "mission": { "brief": "...", "steps": [], "budget": { "tokens": 12000, "minutes": 20 }, "audit": [], "debate": {} } }, "updatedAt": 1798000000000 }]
    // + progressions, chops, midiPatterns, promoClips, battles, patches,
    // references, hearingSessions, plugins, jamSessions, basses,
    // arrangements, transitions, searches, models, backups, melodies,
    // textures, vinyl, repairs, covers, metadata, genres : même forme
    // générique {id,title,status,notes,tags,linkedIds,data,updatedAt}.
  },
  "taste": { "version": 1, "genres": { "trap": { "likes": 3, "dislikes": 1, "lanes": {}, "presets": {}, "bpm": 142 } } },
  "activity": []
}
```

Extension tolérée : `ideas[].genre` (id de style BeatCrew) quand
IdeaCatcher le connaît. Tout le reste hors protocole est abandonné à la
lecture.

**Phase 2 — choix de format** : le format reste **1**, avec les huit
entités ci-dessus optionnelles dans le fichier. Un lecteur phase 1 ignore
ces clés inconnues ; un lecteur phase 2 lit un bundle phase 1 en traitant
les entités absentes comme des listes vides. Pas de format 2 : rien ne
change le sens des champs existants. Un `format` autre que 1 reste refusé
proprement. Les entités phase 2 sont des **métadonnées** : aucun audio
(l'audio passe toujours par `samples`), aucun contenu de projet. Aucune
fonction paroles : le champ historique `ideas[].lyrics` n'est plus lu ni
réexporté.

**Phases 3 à 5 — même format 1** : les 25 collections génériques CrewOS
(`kits` … `agentMissions`) sont optionnelles dans le fichier ; un bundle
phase 1/2 se lit avec des listes vides, un lecteur ancien ignore les clés
inconnues. Ni AcousticRoom ni ChallengeRoom n'existent dans le protocole :
leurs collections éventuelles sont ignorées comme toute clé inconnue.
`data` est du JSON libre côté CrewOS, donc **assaini en profondeur** côté
BeatCrew avant tout usage (voir Sécurité). Les entités phase 2 envoyées par
CrewOS sous la forme générique sont aussi comprises : les champs typés
(bpm/swing d'un groove, clearance d'un droit…) sont lus dans `data` quand
ils sont absents au premier niveau.

**Forme sur le fil à l'export** : le lecteur CrewOS exige des dates en
millisecondes epoch et, pour chaque collection module (phase 2 comprise),
la forme générique complète. La sérialisation BeatCrew émet donc
`updatedAt`/`createdAt` numériques, un miroir générique
`{title,status,notes,tags,linkedIds,data}` à côté des champs typés phase 2,
et les corrections de feedback en texte (la forme objet voyage dans
`correctionsMap` pour le round-trip BeatCrew). Le round-trip
parse ∘ serialize reste stable et testé.

### Sécurité de la frontière

- Validation stricte et reconstruction champ par champ
  (`src/integration/crewos.ts`) : format inconnu ou version non prise en
  charge = refus propre, jamais de devinette.
- Plafonds : fichier 32 Mo ; 100 projets, 256 samples, 500 idées/notes/
  tâches, 200 releases, 1 000 feedbacks ; phase 2 : 200 MixChecks/grooves/
  collab/listings/snapshots, 500 field recordings/droits/stems, 32 points
  par checklist, 64 pads par mapping ; longueurs de texte et nombres
  bornés/clampés ; audio WAV décodé 16 Mo par sample et 24 Mo au total,
  10 minutes et 64 M échantillons×canaux après décodage, 2 canaux maximum.
- Phase 2, fail-safe : un statut de droits illisible devient `unknown`
  (alerte), jamais `cleared` ; les participants de collab sont des noms
  (une adresse e-mail est abandonnée) ; `stems[].fileRef` est réduit au
  nom de fichier seul, jamais un chemin ; `listings[].url` n'est gardée
  qu'en https sans identifiants embarqués.
- Phases 3 à 5, `data` assaini en profondeur : 200 entités par collection
  (100 missions, 50 backups), profondeur 6, 1 500 nœuds, 96 clés par objet,
  256 items par tableau, chaînes de 2 000 caractères, 64 K caractères par
  entité. Retirés à la frontière : clés de secret (`apiKey`, `token`,
  `password`… ; le budget de mission en `tokens` n'est pas un secret),
  paroles (`lyrics`/`paroles`), état complet de workspace
  (`state`/`stateBefore` des snapshots/backups CrewOS, réglages compris),
  blobs (`blobKey`, base64, `data:` URLs, longues chaînes base64), clés
  dangereuses (`__proto__`…), e-mails dans les textes (rédigés), chemins
  (réduits au nom de fichier), URLs non https ou avec identifiants.
  Les textes importés restent des données affichées/préremplies, jamais
  des instructions exécutées ; toute application au projet (tempo, notes,
  structure, patch, transition, titre) demande confirmation et passe par
  l'historique annulable.
- **Aucun secret dans un bundle** : les champs inconnus sont abandonnés,
  les corrections au nom sensible (`apiKey`, `token`, `password`…) sont
  retirées, et l'export BeatCrew ne reçoit même pas les réglages. La
  sérialisation revalide le bundle avant écriture.
- Les ids de samples importés ne deviennent des ids de bibliothèque que
  s'ils sont sûrs comme noms d'entrée zip ; sinon un nouvel id est généré.
- Les textes importés restent des données affichées/préremplies, jamais
  des instructions exécutées.

## AI Gateway — IA gratuite hybride

Réglages : fournisseur OpenAI-compatible (Ollama et LM Studio en local,
Groq et OpenRouter `:free` en cloud gratuit avec clé personnelle, ou
endpoint personnalisé), adresse, modèle, politique de routage.

Politique par défaut, **hybride** (choix de Lorenzo) :

- personnel, notes privées et audio brut : **IA locale uniquement**,
  sinon règles locales — jamais de cloud sans autorisation explicite ;
- tâche lourde non sensible : cloud gratuit ;
- sinon : local d'abord, cloud gratuit en repli pour du non sensible ;
- politiques alternatives : local uniquement, cloud gratuit, demander
  avant chaque envoi cloud.

Garde-fous : https obligatoire hors réseau local, pas de clé dans une URL,
clé cloud stockée dans le même coffre système que la clé Claude
(Keystore Android / safeStorage desktop, noms de secret en liste blanche
côté Electron et Android) ou en mémoire de session sans consentement
explicite hors coffre ; jamais de clé dans CrewLink, les logs ou les
messages d'erreur ; timeout, erreurs 401/429 (quota gratuit) et réponses
illisible gérés proprement ; provenance affichée sur chaque résultat.

**Portée honnête de cette passe** : l'AI Gateway sert un usage réel limité
et étiqueté — l'assistant de brief de l'écran CrewOS. Un **socle de boucle
d'outils** existe désormais côté code (`src/integration/ai-tool-loop.ts` +
`aiChatWithTools`) : function calling OpenAI-compatible, routage hybride
avant tout envoi (sensible = local ou refus), itérations et appels
plafonnés, outil inconnu/arguments illisibles transformés en erreur pour
le modèle, audit de chaque appel, testé en mocks. Il ne pilote **pas**
encore les 12 agents ni le projet : l'exécution des outils est injectée,
et brancher les outils projet des agents demande le même encadrement que
Claude (rôles/permissions par agent, budget de croissance, commit/undo,
annulation, provenance par agent) plus un modèle gratuit qui supporte
réellement les outils. L'équipe locale et le mode Claude gardent leurs
moteurs actuels.

L'apprentissage reste local : goût, feedback et corrections vivent dans
CrewOS/BeatCrew et voyagent par CrewLink. Les IA gratuites fournissent
l'intelligence d'inférence ; elles ne sont pas fine-tunées sur les données
de Lorenzo.

## Limites du MVP et roadmap

1. **Synchro LAN chiffrée** PC ↔ Xiaomi : découverte locale, appairage par
   code/QR, transfert incrémental des entités CrewLink et des fichiers
   samples (reprendre les plafonds et la validation d'ici). Le fichier
   `.crewlink.json` reste le format d'échange et de secours.
2. **Deep links** Android/Windows : ouvrir une idée, un sample ou une
   tâche CrewOS directement dans BeatCrew (et l'inverse), avec la même
   validation à la frontière. Idem pour les associations de fichiers
   `.beatcrew` / `.crewlink.json` : handler d'ouverture d'abord,
   déclaration ensuite (voir [PACKAGING.md](PACKAGING.md)).
3. **AI Gateway dans la boucle d'agents** : l'adaptateur outils borné
   existe (voir AI Gateway) ; reste à le brancher aux outils projet avec
   rôles/permissions, budget de croissance, commit/undo, annulation et
   provenance par agent, sur un modèle gratuit qui supporte les outils.
4. **Conflits et versions** : horodatages par entité déjà présents ;
   ajouter vecteurs de version par appareil quand la synchro LAN arrive.
5. **EarLab** : exercices et progression détaillés via entités dédiées,
   au-delà du feedback/goût actuel.
6. **LivePad / collab temps réel** : le mapping de pads reçu par CrewLink
   est affiché, pas piloté. Un contrôle distant réel suppose la synchro
   LAN (point 1) avec appairage et consentement explicite par session —
   jamais simulé depuis un fichier.
7. **Limites phase 2 assumées** : stems, field recordings et listings
   sont des métadonnées affichées/réexportées, pas des fichiers
   transférés ni des actions (pas d'achat, pas de publication) ; le
   snapshot TimeCapsule ne restaure pas un projet (c'est le rôle du
   `.beatcrew`) ; l'alerte droits est une confirmation, pas un blocage —
   Lorenzo reste décisionnaire de ses exports.
8. **Limites phases 3 à 5 assumées** : les collections génériques sont des
   métadonnées + `data` assaini ; seules les conversions explicites
   (tempo/swing/tonalité, notes, structure, patch, transition, titre)
   touchent le projet, avec confirmation. Chops sans audio (l'audio passe
   par SampleVault), backups sans état restaurable (retiré à la frontière,
   restauration dans CrewOS), plugins/modèles/recherches en métadonnées,
   battles/promo/covers sans action de publication. Les missions AgentOS
   ne sont pas exécutées automatiquement : brief prérempli et retour
   métriques, l'exécution reste aux agents BeatCrew lancés par Lorenzo.
   L'affichage inbox est limité à 20 entités par collection ; l'export
   retour renvoie tout, revalidé, sous quotas.

## Mise à jour phases 6/7, autonomie et intelligence intégrée

Cette section remplace les limites « boucle d'outils non branchée » et
« missions non exécutées automatiquement » ci-dessus.

- **CrewLink phases 6/7** : collections plateforme et signature alignées
  CrewOS (`lanSync`, `dawExports`, `midiMappings`, `nativeProfiles`,
  `audioModels`, `automations`, `realtimeRooms`, `syncPitches`,
  `voiceCommands`, `liveSets`, `sdkModules`, `spotifyImports`,
  `resourceHunts`, `signatures`, `originalityChecks`, `controlSurfaces`,
  `career`, `audience`, `visuals`, `renderJobs`, `bandmates`,
  `listeningWorlds`, `legacyArchives`, `controllers`, `openCrew`),
  revalidées, expurgées des secrets et champs interdits, testées en
  aller-retour.
- **Studio OS** (`Projet → Studio OS`) : dashboard, recherche universelle,
  templates, Autonomous Studio Mode, intelligence intégrée légère,
  stockage Xiaomi 1 To par niveaux, Audio Excellence/QC, phase 6,
  Spotify TasteBridge, Free Resource Hunter, phase 7, diagnostics et
  confidentialité.
- **Autonomous Studio Mode** : niveaux 0 à 4, objectifs persistants,
  planification selon goût Spotify/Signature/projet/samples/qualité,
  missions des 12 agents, critique, itérations et budgets bornés,
  journal explicable, pause, kill switch, snapshot/rollback du cycle.
  Approbation obligatoire pour publier, vendre, dépenser, contacter,
  supprimer, partager du sensible ou télécharger une licence ambiguë.
- **AI Gateway + outils agents** : mode « Cloud gratuit + outils » branché
  à la boucle d'outils permissionnée des 12 agents, approbation des
  actions destructives, audit, provenance, annulation et undo unique.
  Le socle intégré léger reste le défaut ; le cloud gratuit est un
  renfort ponctuel distillé localement.
- **Intelligence intégrée légère** : aucune application Hugging Face,
  Ollama ou LM Studio en parallèle requise sur le PC de Lorenzo. Voir
  [LOCAL_INTELLIGENCE_STORAGE.md](LOCAL_INTELLIGENCE_STORAGE.md).
- **Stockage Xiaomi 1 To** : chaud/tiède/froid, budgets configurables,
  réserve libre, déduplication SHA-256, compression, chiffrement
  AES-GCM, quotas, nettoyage sûr proposé, indexation reprenable et
  synchro sélective PC ↔ Xiaomi.
- **Audio Excellence** : voir [AUDIO_EXCELLENCE.md](AUDIO_EXCELLENCE.md).
- **Deep links natifs** : Electron enregistre `beatcrew://`, instance
  unique, `second-instance`/`open-url`, validation stricte et navigation
  seulement. Android déclare l'intent-filter `beatcrew://`. La livraison
  de l'URL Capacitor et la validation Xiaomi/Windows réelles restent à
  tester sur appareils.
- **Spotify** : PKCE configurable, métadonnées seulement, seed rap FR
  (So La Lune, Bouss, Jul, SCH, Maes, PNL, Vald, Souffrance), aucun
  audio Spotify, aucune extraction stems/patterns, aucune ingestion ML
  du contenu Spotify, tokens jamais exportés ni loggés.
- **Ressources gratuites** : registre, licences, quarantaine et
  provenance ; licence ambiguë ou non commerciale monétisée bloquée par
  défaut.

Exclusions respectées : aucune fonction paroles/LyricLab, pas
d'AcousticRoom, pas de ChallengeRoom, pas de Marketplace CrewOS.

Validations restantes : Xiaomi 15T Pro et PC réels, LAN/mDNS, DAW,
contrôleurs MIDI physiques, OAuth Spotify personnel, quotas cloud
gratuits, benchmarks CPU/RAM/batterie et qualité sonore subjective.

## Phase 8 CrewLink
Collections ajoutées : `realisticAudio`, `cloudMusic`, `modelRuntime`, `crewMesh`, `brainRoutes`, `completenessAudits`. Total : 56 collections génériques phases 3 à 8, format CrewLink 1 rétrocompatible, secrets retirés, exclusions paroles/AcousticRoom/ChallengeRoom/Marketplace respectées.
