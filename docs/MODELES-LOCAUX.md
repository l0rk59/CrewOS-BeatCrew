# Modèles locaux — paliers, sources, état branché/préparé

Vérifié le 2026-12-17 via l'API Hugging Face (révisions épinglées,
tailles en octets, sha256 LFS, licences). Aucun poids dans le dépôt.
Téléchargement automatique zéro geste (Wi-Fi, pause, reprise par
fichier), choix du palier selon les capacités sondées (RAM exposée
`deviceMemory`, WebGPU + `shader-f16`, threads, OPFS). Le quota OPFS
estimé par le navigateur ne bloque jamais : il peut annoncer quelques
centaines de Mo sur un téléphone de 1 To ; seul un vrai refus
OPFS/disque compte, et il déclenche le repli.

## Paliers branchés (ONNX, Transformers.js 4.3.2 embarqué)

| Tâche | Palier | Artefact épinglé | Taille | Licence | Conditions |
|---|---|---|---|---|---|
| Embeddings | base | `Xenova/multilingual-e5-small` q8 @761b726 | 135 392 183 o | MIT | WASM |
| Embeddings | plus | `Xenova/multilingual-e5-base` q8 @1ec9243 | 295 731 706 o | MIT | ≥ 4 threads |
| Embeddings | max | `Xenova/multilingual-e5-large` q8 @00fc3ae | 578 852 912 o | MIT | RAM exposée ≥ 4 Go, ≥ 8 threads |
| Discussion | base | `onnx-community/Qwen2.5-0.5B-Instruct` q4f16 @22942cb | 490 045 242 o | Apache-2.0 | WebGPU + shader-f16 |
| Discussion | plus | `onnx-community/Qwen2.5-1.5B-Instruct` q4f16 @d54957e | 1 228 920 731 o | Apache-2.0 | RAM exposée ≥ 4 Go ou inconnue, ≥ 4 threads |
| Discussion | max | `onnx-community/Qwen3.5-4B-ONNX` q4f16 texte @23ac335 | 2 822 904 938 o | Apache-2.0 (base `Qwen/Qwen3.5-4B`) | RAM exposée ≥ 8 Go, ≥ 6 threads |

Qwen3.5-4B ONNX : Transformers.js 4.3.2 connaît l'architecture
`qwen3_5` ; le pipeline `text-generation` charge la classe
ForCausalLM en mode text-only (sessions `embed_tokens` +
`decoder_model_merged`, pas l'encodeur vision), données externes
q4f16 déclarées dans son `config.json`. Même classe 4B que le
« Qwen 3.5 -4B Q4_k_m » déjà tourné par Lorenzo sur son Xiaomi.

Repli propre : échec, timeout ou lenteur mesurée d'un palier
supérieur = pause du palier 7 jours (raison affichée dans le
panneau IA locale) et repli immédiat sur le palier inférieur,
jusqu'à e5-small / Qwen2.5-0.5B. Un test manuel réussi réactive.
Embeddings figés par session (dimensions 384/768/1024 jamais
mélangées ; cosinus inter-dimensions refusé).

## Palier natif préparé, PAS actif par défaut

Artefact de la classe de Lorenzo : `ggml-org/Qwen3.5-4B-GGUF`
(conversion de l'organisation llama.cpp, pas de Qwen ; base
officielle `Qwen/Qwen3.5-4B` Apache-2.0 vérifiée en primaire via
l'API HF), `Qwen3.5-4B-Q4_K_M.gguf` @8d43d97, 3 032 091 584 octets
(plus gros que les conversions communautaires texte-seul
~2,7–2,9 Go : poids vision inclus), sha256 `217002fa…a89c14`.
Contexte natif démarré à 4096 (la RAM suit le contexte : ~4,55 Go
estimés à 8k pour Qwen3-4B Q4_K_M), thinking désactivé par défaut
(template Qwen3.5 : `enable_thinking=false` côté ONNX, bloc
`<think>` vide forcé côté JNI, plafond de tokens + timeout +
pénalité de répétition partout) — piste boucle documentée.

Préparé dans le dépôt : plugin Capacitor `NativeLlm`
(`android/.../NativeLlmPlugin.java` : état sondé, téléchargement
reprenable par Range vers le stockage app-private, taille + sha256
vérifiés, génération bornée), JNI llama.cpp
(`android/app/src/main/cpp/beatcrew_llm.cpp`, API vérifiée dans
`llama.h` au tag épinglé b12948), CMake FetchContent llama.cpp
b12948, branchement JS (`src/localai/runtime.ts`) et UI honnête
(« préparé, pas actif » tant que `nativeCompiled` est faux).

Non prouvé ici : aucune compilation Android ni inférence native
n'a pu être testée dans cet environnement (pas de SDK/NDK ni
d'appareil). La bibliothèque native n'est compilée que si Gradle
reçoit `-PbeatcrewNativeLlm=true` (NDK requis, arm64-v8a). Le
workflow CI actuel (`unified.yml`, non modifiable par les agents)
ne passe pas cette propriété et ne déclare pas de NDK : le build
Android existant reste donc inchangé et le palier natif inactif.
Pour l'activer : ajouter au workflow le setup NDK et la propriété
Gradle (action Lorenzo ou canal autorisé), puis valider sur le
Xiaomi (vitesse, RAM, thermique) avant de le présenter comme actif.
Quand il est compilé et le GGUF présent, le runtime l'utilise en
premier pour la discussion, avec le même repli ONNX en cas d'échec.

Alternatives écartées : ML Kit GenAI (modèles Gemini Nano imposés,
pas de GGUF libre), ExecuTorch (conversion .pte dédiée, pas le
Q4_K_M de Lorenzo), llama.cpp reste la voie directe pour ce fichier.

## Candidats vérifiés puis écartés

- Qwen2.5-3B-Instruct : licence « other » (pas Apache-2.0) et pas
  de dépôt `onnx-community` — écarté, pas de faux palier.
- SmolLM2-1.7B-Instruct (`HuggingFaceTB`, Apache-2.0, q4f16
  1 108 730 338 o vérifié) : artefact réel mais français plus faible
  que Qwen2.5-1.5B à taille égale — non retenu.
- Phi-3.5-mini-instruct-onnx-web (MIT, q4f16 + données externes
  2 319 326 311 o vérifiés) : réel, mais Qwen3.5-4B couvre mieux la
  classe visée par Lorenzo — non retenu pour éviter un double
  téléchargement de ~2,3 Go.
- Llama-3.2-3B / Gemma-3-1B ONNX : licences Llama/Gemma et bases
  gated — écartés.
- SmolLM3-3B : pas d'artefact ONNX vérifié — écarté.

## Limites de validation (Xiaomi/PC réels)

Vitesse et RAM réelles des paliers plus/max inconnues ici : WebGPU
du Xiaomi (shader-f16, buffers de 2,8 Go), WASM mono-thread pour
e5-large, thermique. Le bouton Tester du panneau et les pauses
automatiques après lenteur sont les juges sur l'appareil.
