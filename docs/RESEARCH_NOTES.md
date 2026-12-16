# Notes de recherche — perfectionnement avant push

Vérifié le **2026-12-16**. Sources officielles ou primaires quand disponibles ;
aucun code copié depuis ces sources. Les quotas/licences cloud changent vite :
re-vérifier au moment de l'usage et dans RightsLedger.

## Capacitor / Electron / packaging
- Capacitor Android : runtime natif + WebView, API 24+, WebView Chrome 60+.
  Décision : garder le shell léger, surfaces lourdes en chunks paresseux,
  tester sur Xiaomi réel (WebView système) avant tout claim performance.
  Source : https://capacitorjs.com/docs/v8/android
- Electron : `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`
  sont les réglages sûrs ; la signature Windows évite les avertissements OS,
  les certificats EV/HSM ou Azure Artifact Signing sont les voies actuelles.
  Décision : réglages déjà en place dans `electron/app/main.cjs` ; signature =
  étape Lorenzo/CI avec secrets, jamais de certificat dans le dépôt.
  Sources : https://az.electronjs.org/docs/latest/api/structures/web-preferences ·
  https://az.electronjs.org/docs/latest/tutorial/code-signing

## Android arrière-plan, Doze, découverte même réseau (NSD/mDNS)
- NSD Android repose sur DNS-SD/mDNS : `NsdManager` découvre et annonce des
  services sur le réseau local. Multicast Wi-Fi : verrou manuel requis sur les
  anciennes versions, géré par le système au premier plan depuis T extensions 7 ;
  Android 17/API 37 restreint l'accès réseau local (permission ou sélecteur NSD).
  Décision : service `_crewmesh._tcp`, appairage QR/code 5 min, confirmation des
  deux côtés, permissions `INTERNET` + `ACCESS_NETWORK_STATE` +
  `CHANGE_WIFI_MULTICAST_STATE`, pas d'accès automatique sans appairage.
  Source : https://developer.android.com/reference/kotlin/android/net/nsd/NsdManager.html
- Doze/App Standby diffèrent CPU/réseau en arrière-plan.
  Décision : cluster = premier plan ou service au premier plan consenti,
  checkpoints/reprise, exclusion batterie < 25 % et thermique chaud, jamais de
  promesse d'arrière-plan Android illimité.
  Source : https://developer.android.com/training/monitoring-device-state/doze-standby.html

## Runtimes modèles locaux
- ONNX Runtime Web : WASM partout, WebGPU sur Chromium récent (Windows/Android) ;
  WebGPU EP natif via Dawn (D3D12/Vulkan/Metal), XNNPACK pour Android/WASM.
  Décision : ordre d'essai WebGPU → WASM/XNNPACK → CPU intégré, benchmark appareil,
  fallback symbolique toujours disponible hors ligne.
  Sources : https://onnxruntime.ai/docs/execution-providers/WebGPU-ExecutionProvider.html ·
  https://onnxruntime.ai/docs/get-started/with-javascript/web.html ·
  https://onnxruntime.ai/docs/execution-providers/Xnnpack-ExecutionProvider.html
- LiteRT/LiteRT-LM : GPU/NPU Android (OpenCL/OpenGL, MediaTek NeuroPilot,
  Qualcomm QNN selon SoC), orchestration LLM (KV-cache, sessions).
  Décision : adaptateur Android natif optionnel, vérification SoC du Xiaomi et
  des autres téléphones avant activation ; aucun modèle obligatoire.
  Sources : https://ai.google.dev/edge/litert/genai/overview ·
  https://ai.google.dev/edge/litert/next/mediatek?hl=pt-br ·
  https://ai.google.dev/edge/litert/next/qualcomm?authuser=09&hl=ar
- ExecuTorch : export PyTorch `.pte`, backends CPU/GPU/NPU/DSP, AAR Android.
  Décision : voie PyTorch uniquement si un modèle précis le justifie.
  Source : https://docs.pytorch.org/executorch/0.3/llm/llama-demo-android.html
- llama.cpp : GGUF, Android via NDK/JNI, backend RPC expérimental pour répartir
  des couches entre machines. Décision : cluster d'abord par tâches/candidats/
  stems (robuste), split de couches seulement expérimental avec avertissement
  latence LAN ; ne jamais exposer un RPC non authentifié.
  Sources : https://www.kunalganglani.com/blog/phone-as-gpu-local-llm ·
  https://freakyjolly.com/llama-cpp-android/

## Modèles musique cloud / ouverts (licences, quotas)
- ACE-Step 1.5 : MIT (code et poids selon model card), commercial indiqué,
  auto-hébergement sous ~4 Go VRAM annoncés pour les modèles 2B.
  Décision : meilleure option réaliste gratuite, endpoint personnel/auto-hébergé,
  prompt instrumental, provenance RightsLedger.
- Stable Audio : crédits hébergés limités ; poids ouverts sous Community License
  (gratuit sous seuil de revenus, entreprise au-delà).
- ElevenLabs Music : crédits gratuits limités, droits selon plan ; ne pas
  promettre commercial gratuit sans vérifier le plan exact.
- MusicGen : poids CC-BY-NC → bloqué releases monétisées. Suno/Udio : import
  manuel seulement, aucun scraping/API non officielle.
  Décision commune : aucune API gratuite illimitée n'est promise ; budget 0 €
  par défaut, clés personnelles en coffre `keyref://`, quotas affichés.
  Sources de synthèse vérifiées le 2026-12-16 (re-vérifier les pages officielles
  avant usage) : https://soundgen.ai/ai-music-models ·
  https://freakyjolly.com/suno-alternatives/

## TTS voix françaises (Voice Sample Lab)
- Kokoro-82M : Apache-2.0 code et poids, voix française présente, petit modèle.
  Décision : candidat TTS local par défaut via CrewModel Runtime/ONNX.
- Piper : moteur désormais GPL-3.0-or-later, licence par voix/dataset
  (ex. SIWIS CC-BY 4.0, certaines voix plus restrictives).
  Décision : Piper seulement en processus séparé/optionnel avec licence de voix
  affichée et attribution ; ne pas embarquer le moteur GPL dans l'app sans
  décision licence explicite.
  Sources : https://www.assemblyai.com/blog/free-open-source-text-to-speech ·
  https://webdiga.com/local-text-to-speech-models/

## DSP, LUFS, true peak
- EBU R128 : cible programme -23 LUFS (broadcast), true peak max -1 dBTP en
  production, mesure BS.1770 avec gating. Les plateformes musique normalisent
  différemment : ne pas confondre cible broadcast et mastering rap/streaming.
  Décision : QC local étiqueté « approximatif, non certifié », avertissement
  au-dessus de -1 dBTP approximatif, A/B à l'oreille par Lorenzo.
  Source : https://tech.ebu.ch/docs/r/r128v4_0.pdf

## Accessibilité WCAG 2.2
- Critères visés : focus visible/non masqué, taille de cible (24 px min AA,
  44 px renforcé), aide cohérente, contrastes.
  Décision : cibles 44 px dans le shell unifié, focus `:focus-visible` épais,
  skip link, `aria-current`, aide FR, `prefers-reduced-motion`, états
  chargement/vide/erreur annoncés. Validation lecteur d'écran réelle restante.
  Source : https://www.w3.org/TR/wcag/
