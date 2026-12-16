# Intelligence intégrée v2 + THE Brain — CrewOS

## Correction prioritaire : intégré et léger par défaut

Le PC de Lorenzo n'est pas assez puissant pour faire tourner une application ou un modèle Hugging Face en parallèle. L'intelligence locale par défaut est donc **intégrée directement dans CrewOS**, sans dépendance obligatoire à Ollama, LM Studio, Hugging Face ou un gros modèle externe.

Audit v1 : TF-IDF, hash embeddings, Naive Bayes et conseils templatisés, donc modeste. Moteur v2 (`src/core/integratedIntel.ts`) : compréhension de brief riche, génération musicale probabiliste scorée, préférences contextuelles, RAG synonymes/graphe/features, index incrémental persistant sérialisable, planificateur valeur/coût/risque, effets auto/manuels, distillation cloud en règles/exemples et benchmarks exécutés. Architecture complète : voir `docs/THE_BRAIN.md`. WebAssembly/WebGPU seulement optionnels avec fallback CPU.

Budgets visés : RAM cible 150 Mo pour le moteur intégré, tâche interactive 50 ms, tâche arrière-plan 250 ms, index 120 ms/1000 docs, embeddings 64 dims, cache 500 réponses, pas de tâche lourde batterie <20% sans charge ou thermique chaud. Mesure UI : `measurePerformance()` affiche le temps réel de la réponse intégrée sur l'appareil.

Les IA en ligne gratuites servent de renfort ponctuel pour raisonnement lourd non sensible. Les résultats utiles sont distillés en règles, exemples, contraintes et texte de récupération (`distillCloudAnswer`, `applyDistilledRules`), pas seulement en cache texte. Ollama/LM Studio/HF ci-dessous sont des options avancées désactivées par défaut, jamais requises.

Objectif : être aussi intelligent que possible en local pour l'usage musical de Lorenzo, idéalement au niveau ou au-dessus des IA en ligne **sur ses tâches personnelles**. CrewOS ne prétend pas battre les modèles cloud frontière en général. L'avantage local vient de la mémoire, du goût Spotify/Signature, des projets/samples, du RAG, des outils déterministes, de l'ensemble multi-modèles et de la distillation des succès.

## Détection matériel

`detectHardware()` lit ce que la plateforme expose : RAM approximative (`deviceMemory`), threads CPU, WebGPU, batterie. Limites honnêtes : NPU non exposé de façon fiable sans plugin natif, thermique réelle non mesurée par le web, RAM navigateur approximative. Validation Xiaomi/PC requise.

## Catalogue modèles

Le catalogue `LOCAL_MODEL_CATALOG` couvre raisonnement, code, embeddings, audio, vision, transcription, musique et agents, avec taille, quantization, RAM minimale, licence et caution. Exemples : Qwen, Llama, Mistral, Phi, Gemma, DeepSeek distill, Nomic/BGE embeddings, Whisper, CLAP, MusicGen. Licence et taille doivent être revérifiées sur la fiche du modèle avant tout téléchargement.

Aucun téléchargement automatique : `modelDownloadGuard()` exige consentement explicite, taille affichée, licence affichée et stockage suffisant. CrewOS prépare l'action dans Ollama/LM Studio/llama.cpp/ONNX, il ne télécharge pas en silence.

## Adaptateurs

- Ollama : `http://localhost:11434/v1`, chat/embeddings.
- LM Studio : `http://localhost:1234/v1`, chat/embeddings.
- llama.cpp : `http://localhost:8080/v1`, GGUF, contrôle CPU/GPU.
- ONNX Runtime : embeddings/audio/vision/transcription, adaptateur natif à valider Android/Windows.

## Ensemble et routage

`ensembleRoute()` choisit primaire + critique + vérificateur selon sensibilité, lourdeur, cloud configuré, batterie et qualité. Données sensibles = local uniquement. Batterie faible = petit modèle/règles. Qualité max non sensible = ensemble local d'abord, cloud gratuit seulement en vérification si budget OK.

## RAG, outils, cache

`ragContext()` récupère mémoire/goût/projets avec raisons explicables. Outils déterministes : recherche universelle, QC audio, droits/splits, MIDI, MusicXML, audit connectivité, snapshot/rollback, licences, budget, benchmarks. `cacheKey()` fournit une clé stable pour éviter de recalculer.

## Distillation et LoRA

`distillSuccesses()` exporte un dataset JSONL depuis les tâches réussies/feedback utile, avec préparation LoRA locale : déduplication, retrait secrets, équilibrage agents/tâches, benchmark avant/après. Aucun entraînement cloud des données personnelles.

## Benchmarks

`runIntegratedBenchmarks()` exécute réellement brief rap FR, drill, cloud, kit/accords/basse, recherche sample, droits, mission autonome, effets auto/manuel et distillation, avec qualité proxy, latence mesurée, RAM/batterie estimées et échecs. `MUSIC_BENCHMARKS`/`scoreBenchmark()` restent un comparateur local vs cloud à alimenter par mesures réelles.

## Choix automatique

Recommandation = tâche + RAM + GPU + taille + batterie/thermique. Le meilleur modèle n'est pas le plus gros : c'est celui qui répond juste, vite, sans vider la batterie, avec les bonnes données personnelles et les bons outils.

## Stockage 1 To

Voir `docs/STORAGE_INTELLIGENCE.md` : le Xiaomi 15T Pro 1 To stocke index, goût, cache distillé, features, patterns, samples, stems et archives par niveaux, avec garde libre de sécurité. Cela augmente la mémoire disponible, pas la puissance de calcul.


## Effets automatiques et contrôle manuel

Reverb, delay, chorus, saturation, compression, EQ, filtre et largeur sont générés par intention selon genre/mood/énergie/BPM/objectif. Modes Auto/Assisté/Manuel par effet/piste/projet, verrous manuels prioritaires, A/B, apprentissage depuis corrections et payload CrewLink `effect-plan` vers BeatCrew. Aucun réglage manuel verrouillé ne doit être écrasé par un agent.
