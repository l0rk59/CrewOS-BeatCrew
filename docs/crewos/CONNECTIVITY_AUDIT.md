# Audit de connectivité CrewOS

Date : 2026-12-16. Périmètre : CrewOS uniquement (`~/workspace/crewos`), local, aucun push. BeatCrew n'a pas été modifié dans cette mission ; les contrats à valider côté BeatCrew sont listés plus bas.

## Verdict

CrewOS partage un workspace unique, des relations explicites, une inbox, une activité, une recherche universelle et CrewLink. L'audit a trouvé et corrigé des ruptures réelles : fiches modules isolées, relations module renvoyant au Hub, missions AgentOS sans livrables, Spotify sans finalisation OAuth, ressources gratuites sans promotion contrôlée, automation jamais exécutée, goût CrewLink non idempotent, exports ciblés sans dépendances, suppressions laissant des références, recherche sans accents ni fichiers.

Après corrections, les tests d'intégration couvrent les parcours critiques et l'audit d'intégrité ne signale aucune référence cassée sur les parcours testés. Les fiches créées manuellement sans lien restent signalées comme alertes dans le Hub ; l'UI propose maintenant un sélecteur « Relier à un objet existant ».

## Matrice module × flux

| Module | Famille | Entrées | Sorties | Événements | Outils agents | CrewLink |
|---|---|---|---|---|---|---|
| Hub | Système | inbox, activité, recherche | navigation, diagnostics | inbox/read | search | local |
| SampleVault | Capture | audio, FieldRecorder, ResourceHunter, CrewLink | samples, idées, agents, BeatCrew | sample-added | search, chops, kit | lecture+écriture |
| IdeaCatcher | Création | samples, micro, agents, JamRoom | notes, releases, missions, BeatCrew | idea-created | create-idea | lecture+écriture |
| MindCrew | Intelligence | fiches cross-app, missions, notes | briefs agents, contexte BeatCrew | note-created | create-note, search | lecture+écriture |
| AgentHub | Intelligence | contexte entités, AI Gateway, goût | tâches, idées, notes, feedback | task-completed | search, create-task | lecture+écriture |
| ReleaseDeck | Business | idées, projets BeatCrew, droits, mix | checklist, promo, store, sync | release-ready | release, rights, metadata | lecture+écriture |
| EarLab | Système | quiz intervalles | erreurs adaptatives, apprentissage | ear-recorded | — | local |
| SyncBridge | Système | bundle, CrewLink, .beatcrew | fusion workspace, fichiers | workspace-imported | snapshot | lecture+écriture |
| Intelligence (AI Gateway) | Intelligence | fournisseurs, clés session, budget | chat/embeddings, provenance, fallback | cloud-call | search | local |
| MixCheck | Finition | audio, référence, stems | métriques, tâche mix, release | module-created | mixcheck | lecture+écriture |
| GrooveDNA | Création | grille, sample | MIDI, kit, BeatCrew | module-created | midi, kit | lecture+écriture |
| FieldRecorder | Capture | micro, audio | SampleVault, idée | sample-added | chops | lecture+écriture |
| RightsLedger | Business | splits, licences, ressources | alertes release/store/sync | module-created | rights | lecture+écriture |
| LivePad | Performance | kits, MIDI, control surface | scènes, setlist | module-created | kit | lecture+écriture |
| StemVault | Finition | stems, versions | MixCheck, DAW, store | module-created | mixcheck | lecture+écriture |
| CollabRoom | Collaboration | commentaires, votes | tâches, bundle async | module-created | create-task | lecture+écriture |
| BeatStore | Business | release, droits, métadonnées | licences, catalogue | module-created | store | lecture+écriture |
| TimeCapsule | Système | workspace | snapshot, rollback, backup chiffré | snapshot-created | snapshot | lecture+écriture |
| DrumLab / KitBuilder | Création | samples, goût | kit, LivePad, BeatCrew | module-created | kit | lecture+écriture |
| ChordForge | Création | tonalité, goût | MIDI, mélodie, idée | module-created | chords | lecture+écriture |
| SampleChopLab | Capture | sample | slices, kit, idée | module-created | chops | lecture+écriture |
| MIDIForge | Création | groove, accords | MIDI, DAW, BeatCrew | module-created | midi | lecture+écriture |
| PromoClipLab | Business | release, cover, audience | PNG/WebM, publication | module-created | cover | lecture+écriture |
| VersionBattle | Finition | versions A/B | feedback goût, agents | battle-voted | search | lecture+écriture |
| PatchVault | Création | presets, ressources | synthèse, BeatCrew | module-created | texture | lecture+écriture |
| ReferenceDNA | Création | référence autorisée | arrangement, brief | module-created | arrangement | lecture+écriture |
| HearingGuard | Système | sessions écoute | alertes fatigue | module-created | — | lecture+écriture |
| PluginVault | Système | plugins, licences | alternatives gratuites | module-created | — | lecture+écriture |
| JamRoom | Performance | grille, MIDI | idée, réponse agents | module-created | melody | lecture+écriture |
| BassLab | Création | tonalité, kick | 808, patch, BeatCrew | module-created | bass | lecture+écriture |
| ArrangementMap | Création | référence, idée | sections, transitions | module-created | arrangement | lecture+écriture |
| TransitionLab | Création | BPM, arrangement | FX, stems | module-created | transition | lecture+écriture |
| SmartSearch | Système | index workspace | résultats universels, doublons | module-created | search | lecture+écriture |
| ModelLab | Intelligence | fournisseurs, quotas | routage AI Gateway | module-created | — | lecture+écriture |
| BackupMesh | Système | snapshots, appareils | backup chiffré, restauration | snapshot-created | snapshot | lecture+écriture |
| MelodyLab | Création | accords, goût | MIDI, idée | module-created | melody | lecture+écriture |
| TextureLab | Création | patch, sample | pad/drone, arrangement | module-created | texture | lecture+écriture |
| VinylLab | Finition | audio | caractère, mix | module-created | mixcheck | lecture+écriture |
| RepairLab | Finition | audio | WAV nettoyé, SampleVault | module-created | mixcheck | lecture+écriture |
| CoverForge | Business | release, signature | PNG, promo, store | module-created | cover | lecture+écriture |
| MetadataForge | Business | release, droits | métadonnées, store/sync | module-created | metadata | lecture+écriture |
| GenreAtlas | Création | Spotify goût, références | briefs, presets, agents | module-created | search | lecture+écriture |
| AgentOS — missions | Intelligence | brief, mémoire, goût, outils | livrables modules, note, snapshot | mission-completed | search, kit, chords, bass, mixcheck | lecture+écriture |
| Sync LAN / Deep Links | Système | WebSocket, deep links, file offline | sync, conflits | sync-op | search | contrat à valider BeatCrew |
| DAW Bridge | Interop | stems, MIDI, kit | pack DAW, guides | module-created | midi | lecture+écriture |
| Contrôleurs MIDI | Performance | Web MIDI | mappings LivePad/BeatCrew | midi-message | search | contrat à valider BeatCrew |
| Natif Android/Windows | Système | capacités appareil | profil natif, permissions | module-created | search | local |
| Modèles audio locaux | Intelligence | modèles locaux configurés | embeddings, classification | module-created | search | lecture+écriture |
| Automation Studio | Système | événements workspace | snapshot, inbox, tâches | automation-run | snapshot | lecture+écriture |
| Collaboration temps réel | Collaboration | WebSocket relais optionnel | présence, commentaires | sync-op | search | contrat à valider BeatCrew |
| Sync Licensing | Business | catalogue, droits, métadonnées | pitch, placements | module-created | rights, metadata | lecture+écriture |
| Assistant vocal studio | Performance | voix/texte | navigation, snapshot, confirmation sensible | voice-command | search | lecture+écriture |
| Mode Live fiable | Performance | setlist, stems, snapshot | live verrouillé, reprise | module-created | snapshot | lecture+écriture |
| SDK modules/agents | Système | manifestes déclaratifs | registre modules/agents | module-created | search | local |
| TasteBridge Spotify | Intelligence | OAuth Spotify métadonnées | goût, GenreAtlas, Signature, agents | taste-updated | search | lecture+écriture |
| Free Resource Hunter | Capture | sources libres, licences | quarantaine, SampleVault/PatchVault, RightsLedger | resource-approved | search, rights | lecture+écriture |
| Signature sonore | Création | goût Spotify, feedback, battles | signature, presets, agents | module-created | search | lecture+écriture |
| Similarité locale | Finition | similarité locale, droits | alertes, preuves | module-created | rights | lecture+écriture |
| Surface de contrôle Xiaomi | Performance | Xiaomi, WebSocket LAN | pads/mixer/transport BeatCrew | control-message | search | contrat à valider BeatCrew |
| Carrière producteur | Business | clients, sessions, releases | objectifs, factures texte, suivi | module-created | release | lecture+écriture |
| Audience et imports | Business | imports audience, promo | tests extraits, feedback agents | module-created | search | lecture+écriture |
| Visuels canvas/WebGL | Business | release, signature | visuels, promo | module-created | cover | lecture+écriture |
| Rendu distribué | Système | jobs, appareils appairés | rendus, reprise | render-job | search | contrat à valider BeatCrew |
| Bandmates temps réel local | Performance | MIDI/WebAudio | réponses live, idée | midi-message | search | lecture+écriture |
| Simulations d’écoute | Finition | mix, profils écoute | QC approximations | module-created | mixcheck | lecture+écriture |
| Archive long terme | Système | workspace, stems, droits | archive ouverte/chiffrée | module-created | snapshot | lecture+écriture |
| Contrôleurs sur mesure | Performance | mappings, gabarits | profils contrôleurs | module-created | search | contrat à valider BeatCrew |
| Open source et contribution | Système | code public, docs | contributions sans données privées | module-created | search | local |

## Ruptures trouvées et corrections

| Rupture | Correction | Preuve |
|---|---|---|
| `linkedIds` toujours vide à la création module | Sélecteur de lien + relations créées dans le reducer | `connectivity.test.ts` parcours sample/chop/kit |
| Relations vers module ouvraient le Hub | Résolution collection → module propriétaire | `resolveEntityApp` + UI relations |
| Missions AgentOS = rapport seulement | Snapshot + livrables kits/accords/basse/mix + note + relations | `executeMissionState` testé |
| Spotify OAuth ouvert mais jamais finalisé | Échange code PKCE + métadonnées top/récents + propagation goût | mocks Spotify dans `localIntel.test.ts` |
| Goût Spotify isolé | Propagation GenreAtlas + Signature + profil agents | test goût |
| Ressource gratuite bloquée en quarantaine | Approbation contrôlée vers SampleVault/PatchVault + RightsLedger, refus licence ambiguë | test ressource |
| Automation dry-run seulement | Exécution sur release prête/module créé, cooldown, snapshot, inbox | test automation |
| CrewLink ciblé incomplet | Dépendances directes, relations, feedback ciblé | tests CrewLink/connectivité |
| Réimport CrewLink doublait le goût | Marqueur d'export importé, idempotence | test fusion |
| Suppressions laissaient références | Nettoyage relations, linkedIds, ideaId, sampleIds | reducer + audit |
| Recherche globale partielle | Accents, tokens, fichiers, modules, score, limite | test recherche |
| Bundle acceptait collections modules mal formées | Validation schéma modules | `validateBundle` |

## Parcours vérifiés par tests

- Sample → chop/kit → idée → mission agents → arrangement/mix/droits/release/store/promo.
- Spotify goût → GenreAtlas/Signature/agents.
- Ressource gratuite → quarantaine/licence → SampleVault + RightsLedger ; licence ambiguë bloquée.
- Note MindCrew → CrewLink → fusion + goût idempotent.
- Snapshot/bundle/rollback et automation release prête.
- Workflow template → idée/release/modules reliés.
- Autonomous Studio : plan, budgets, garde-fous, run, anti-boucle, kill switch, assisté, reprise.
- Local Intelligence Max : recommandations, ensemble, RAG, distillation, benchmarks, garde téléchargement.

## 30 améliorations globales : état CrewOS

Implémentées ou renforcées côté CrewOS : données unifiées/relations, recherche universelle, undo global, offline local-first, formats ouverts (JSON/CrewLink/WAV/MIDI/MusicXML/CSV/PNG/WebM), dashboard vivant, navigation par intention, bibliothèque paginée/index/doublons, templates workflows, évaluation agents, mémoire explicable, budget IA visible via AI Gateway/autonomie, apprentissage actif A/B, calibration/QC audio, continuité par bundle/CrewLink/deep links, gestes/raccourcis, batterie/thermique dans planificateur, sauvegarde 3-2-1 assistée, confidentialité, diagnostics expurgés, accessibilité, onboarding, aide, bêta/changelog/rollback.

BeatCrew natif non implémenté ici : séquenceur musical, piano roll pro, mixer studio, synthèse signature, rendu intelligent. CrewOS prépare les payloads et contrats ci-dessous.

## Contrats BeatCrew à appliquer après autorisation

- Séquenceur : CrewOS envoie grooves/kits/midiPatterns + steps/bpm/swing ; BeatCrew applique grille/probabilités/ratchets/humanisation avec confirmation/undo ; validation import fixture + lecture + export retour.
- Piano roll : progressions/melodies/basses MIDI + MusicXML ; BeatCrew crée notes/voicings/arpèges/expression ; validation aller-retour notes.
- Mixer : mixChecks/stems/listeningWorlds ; BeatCrew bus/sends/sidechain/snapshots A/B ; validation métriques + mono.
- Synthèse : patches/basses/textures/signature ; BeatCrew charge presets sans écraser projet ; validation audition + rendu déterministe.
- Rendu : releases/stems/metadata/rights ; BeatCrew produit stems/instrumental/preview/pack DAW ; validation fichiers relus par CrewOS.
- Control surface/LAN : controlSurfaces/midiMappings/lanSync ; BeatCrew pads/mixer/transport/appairage/chiffrement/file offline ; validation Xiaomi + PC même Wi-Fi, latence et reprise.

## Autonomous Studio Mode

Niveaux : Manuel, Assisté, Autonome créatif, Autonome studio. Le planificateur choisit un focus selon goût Spotify/Signature, idées/samples, statut, récence, quotas IA, batterie/thermique et qualité. Enchaînement : ressources libres en quarantaine → kit → accords/mélodie → basse → arrangement → critique/itération → mix/QC → droits → pack prêt à publier. Journal explicable, snapshot avant run, cooldown anti-boucle, reprise détectée, pause/kill switch.

Garde-fous permanents : publier, vendre, dépenser, contacter, supprimer, partager sensible et télécharger une licence ambiguë requièrent l'approbation de Lorenzo, quel que soit le niveau.

Arrière-plan honnête : minuteur au premier plan dans web/Electron/Capacitor ; Android peut suspendre l'application, Windows peut fermer Electron. La reprise se fait par journal/cooldown/snapshot. Validation Xiaomi/PC requise pour arrière-plan natif, notifications et LAN.

## Limites restantes

- Validation appareils réels : Xiaomi 15T Pro, PC Windows, DAW, contrôleurs MIDI, LAN/mDNS, deep links natifs, widgets, arrière-plan Android.
- Collaboration temps réel : protocole/client, pas de service déployé.
- Modèles audio lourds/stems : adaptateurs, pas de modèle téléchargé sans consentement.
- Spotify : métadonnées autorisées seulement, aucun audio, aucune ingestion ML du contenu Spotify.
- Qualité sonore subjective : A/B aveugle par Lorenzo.
- Exclusions respectées : paroles, AcousticRoom, ChallengeRoom, Marketplace.

Note intelligence locale : défaut intégré léger sans modèle externe requis ; voir `docs/LOCAL_INTELLIGENCE.md`.
