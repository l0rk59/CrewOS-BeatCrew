# CrewModel Runtime — modèles dans CrewOS (PC + Android)

Objectif : faire tourner des modèles **dans** CrewOS, sans application
Hugging Face/Ollama obligatoire. Défaut = moteurs intégrés légers.

## Socle livré (`src/core/modelRuntime.ts`)
- Catalogue musique/LLM/embeddings/neural-DSP : formats GGUF, ONNX, LiteRT,
  ExecuTorch, safetensors-endpoint ; taille, RAM, quantification, licence,
  commercial oui/non.
- Installation opt-in : consentement explicite, licence affichée, hash SHA-256
  requis, stockage/RAM vérifiés, blocage non-commercial pour releases.
- Recommandation automatique selon appareil, benchmark réel borné, cache
  1 To par niveaux (chaud/tiède/froid, garde libre).
- Adaptateurs déclaratifs : WASM/CPU intégré, WebGPU/ONNX Runtime Web,
  llama.cpp (GGUF), ONNX Runtime Mobile, LiteRT-LM (.litertlm, GPU/NPU
  Android), ExecuTorch (.pte), endpoint personnel (ACE-Step/Stable Audio).

## Intégration native à valider (précise)
- Android/Capacitor : plugin Kotlin par runtime (LiteRT-LM prioritaire sur
  Xiaomi 15T Pro MediaTek, ONNX Runtime Mobile, ExecuTorch, llama.cpp JNI),
  modèles en stockage app, téléchargement reprenable + hash, mesure
  tokens/s, RAM, batterie, thermique sur appareil réel.
- Windows/Electron : binaires natifs llama.cpp/ONNX Runtime Desktop signés,
  WebGPU si disponible, fallback CPU.
- Aucun modèle lourd n'est bundlé ni téléchargé silencieusement.
