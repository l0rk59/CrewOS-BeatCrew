# BeatCrew — Realistic Audio, cloud musique, CrewModel Runtime, CrewMesh, THE Brain v3

## Realistic Audio Engine
Modélisation physique cordes (Karplus-Strong étendu + corps modal) et membranes (modes), multisample player round-robin/vélocités/articulations/legato/humanisation avec licence obligatoire, convolution IR FFT, neural DSP MLP léger intégré, rendu hybride par piste, freeze/bounce réversible, QC A/B réalisme et presets rap FR. Aperçu WAV exportable depuis Studio OS.

Limite : rapprochement acoustique local, pas génération diffusion réaliste. Les multisamples licenciés stockés sur le 1 To et l’écoute A/B de Lorenzo restent la référence.

## Cloud musique gratuit/configurable
Fournisseurs : ACE-Step, Stable Audio, ElevenLabs, endpoint Hugging Face personnel. MusicGen est bloqué pour les releases monétisées (poids non commerciaux). Suno/Udio : import manuel seulement, aucun scraping/automatisation. Chaque job : prompt instrumental sans paroles, quota, licence, provenance, RightsLedger, quarantaine QC/droits/écoute, fallback local/cluster. Les offres gratuites changent : vérifier les conditions au moment de l’usage.

## CrewModel Runtime
Catalogue GGUF/ONNX/LiteRT/ExecuTorch/MLP/symbolique, adaptateurs intégré/WASM/WebGPU/ONNX Web/llama.cpp natif/ONNX natif/LiteRT Android/ExecuTorch Android, benchmark appareil, cache LRU, choix selon RAM/stockage/batterie/thermique/licence. Garde-fous : consentement, licence affichée, hash SHA-256 au format strict, licence « selon modèle » = non commerciale tant que non vérifiée, capacités navigateur inconnues jamais inventées. Aucune application externe obligatoire ; les gros modèles passent par pont natif opt-in à valider sur Xiaomi/PC.

Vague 3 — états honnêtes (`src/integration/native-runtime.ts`, `native-bridges.ts`) : aucun plugin natif `CrewModelRuntime` n'est enregistré (Android : `SecureStore` seul), donc les adaptateurs natifs sont affichés `bridge-absent`, `canLoadModel: false`, aucun modèle chargé. WASM/WebGPU détectés = `capability-detected-no-engine` tant qu'aucun moteur ONNX embarqué n'est initialisé. Un modèle n'est « chargé » que si un pont sondé prêt le déclare pour un adaptateur prêt ; l'exécution sans pont prêt échoue explicitement, sans sortie fabriquée. Seul le socle symbolique embarqué est `ready-embedded`.

## CrewMesh Cluster
PC + Xiaomi 15T Pro + 2 téléphones Android. Ordonnancement stems/rendus/candidats/embeddings/inférence/QC, pipeline split avec checkpoints, failover borné (3 tentatives), batterie/thermique/heartbeat, enveloppes expurgées de secrets : logique testée en simulation étiquetée (`simulated: true`, aucun appareil détecté).

Vague 3 — client transport réel (`src/integration/cluster-transport.ts`, UI Studio OS « transport LAN réel », distincte de la simulation) : WebSocket LAN vers IP privée/loopback/`*.local` uniquement, enveloppes v2 signées HMAC-SHA256 avec secret d'appairage partagé hors bande (16+ caractères, jamais transmis ni persisté ; le code court seul ne suffit pas), expiration (TTL ≤ 5 min), anti-replay (id + séquence monotone par session), heartbeat 10 s / timeout pair 30 s, file bornée dédupliquée avec coalescence des checkpoints, ack des tâches/résultats, remise en file des non-ackés, reconnexion bornée (5 par défaut, backoff plafonné). Socket ouverte ≠ appairé : `paired-online` seulement après enveloppe signée valide du pair. Testé en mocks (`tests/cluster-transport-runtime.test.ts`), pas sur appareils.

Restent absents/non validés : aucun serveur/pair CrewMesh livré dans l'app, découverte mDNS seulement via pont natif `CrewMeshDiscovery` (non enregistré → statut `absent` affiché, aucun pair inventé), arrière-plan Android. `ws://` est signé mais en clair et peut être bloqué par Android/WebView (cleartext/mixed content, aucun cleartext global activé) ; `wss://` avec certificat valide pour la confidentialité. Permissions Android vérifiées : `INTERNET`, `ACCESS_NETWORK_STATE`, `CHANGE_WIFI_MULTICAST_STATE` ; ni localisation, ni `NEARBY_WIFI_DEVICES`, ni `ACCESS_LOCAL_NETWORK` (targetSdk 37 : à déclarer/demander, ou picker système, quand le pont mDNS existera). Protocole appareil : docs/TESTING_XIAOMI_PC_CLUSTER.md.

## THE Brain v3
Routage local intégré / modèle local / CrewMesh / cloud gratuit / import manuel selon qualité, coût, latence, licence, confidentialité, batterie et thermique. Données personnelles : pas de cloud. Effets auto/assisté/manuel : les paramètres verrouillés par Lorenzo ne sont jamais écrasés.

## CrewLink CrewOS
Nouvelles collections phase 8 : `realisticAudio`, `cloudMusic`, `modelRuntime`, `crewMesh`, `brainRoutes`, `completenessAudits` (56 collections génériques au total). Secrets et exclusions retirés/ignorés.

## Datasets embarqués et licences

Registre testé contre les JSON : `src/unified/datasetProvenance.ts`. Grooves = CC BY 4.0 (attribution). Progressions Chordonomicon = CC BY-NC 4.0 et références de mix = CC majoritairement NC/ND, statistiques agrégées seulement : le gate commercial bloque la revendication « libre commercial » tant qu'une validation juridique (ou la désactivation pour le commercial) n'a pas eu lieu. BackupMesh chiffré embarque désormais le backup complet (audio inclus), aligné sur SyncBridge.
