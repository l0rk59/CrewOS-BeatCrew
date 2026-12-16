# BeatCrew — Realistic Audio, cloud musique, CrewModel Runtime, CrewMesh, THE Brain v3

## Realistic Audio Engine
Modélisation physique cordes (Karplus-Strong étendu + corps modal) et membranes (modes), multisample player round-robin/vélocités/articulations/legato/humanisation avec licence obligatoire, convolution IR FFT, neural DSP MLP léger intégré, rendu hybride par piste, freeze/bounce réversible, QC A/B réalisme et presets rap FR. Aperçu WAV exportable depuis Studio OS.

Limite : rapprochement acoustique local, pas génération diffusion réaliste. Les multisamples licenciés stockés sur le 1 To et l’écoute A/B de Lorenzo restent la référence.

## Cloud musique gratuit/configurable
Fournisseurs : ACE-Step, Stable Audio, ElevenLabs, endpoint Hugging Face personnel. MusicGen est bloqué pour les releases monétisées (poids non commerciaux). Suno/Udio : import manuel seulement, aucun scraping/automatisation. Chaque job : prompt instrumental sans paroles, quota, licence, provenance, RightsLedger, quarantaine QC/droits/écoute, fallback local/cluster. Les offres gratuites changent : vérifier les conditions au moment de l’usage.

## CrewModel Runtime
Catalogue GGUF/ONNX/LiteRT/ExecuTorch/MLP/symbolique, adaptateurs intégré/WASM/WebGPU/ONNX Web/llama.cpp natif/ONNX natif/LiteRT Android/ExecuTorch Android, benchmark appareil, cache LRU, choix selon RAM/stockage/batterie/thermique/licence. Aucune application externe obligatoire ; les gros modèles passent par pont natif opt-in à valider sur Xiaomi/PC.

## CrewMesh Cluster
PC + Xiaomi 15T Pro + 2 téléphones Android. Appairage, capacités, ordonnancement stems/rendus/candidats/embeddings/inférence/génération audio/QC, pipeline split avec checkpoints, failover, batterie/thermique, enveloppes expurgées de secrets, worker local. Transport LAN/mDNS/WebSocket et arrière-plan Android à valider sur appareils réels.

## THE Brain v3
Routage local intégré / modèle local / CrewMesh / cloud gratuit / import manuel selon qualité, coût, latence, licence, confidentialité, batterie et thermique. Données personnelles : pas de cloud. Effets auto/assisté/manuel : les paramètres verrouillés par Lorenzo ne sont jamais écrasés.

## CrewLink CrewOS
Nouvelles collections phase 8 : `realisticAudio`, `cloudMusic`, `modelRuntime`, `crewMesh`, `brainRoutes`, `completenessAudits` (56 collections génériques au total). Secrets et exclusions retirés/ignorés.
