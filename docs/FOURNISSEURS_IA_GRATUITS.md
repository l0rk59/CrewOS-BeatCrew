# Fournisseurs IA gratuits optionnels — matrice honnête

Vérifié le 2026-12-16 (sources officielles citées par ligne dans
`src/unified/freeProviders.ts`, testé). Budget **0 € par défaut**, aucun
illimité promis, aucun contournement multi-comptes/quotas, sensible =
local uniquement, clés en coffre `keyref://`, résultats distillés
localement avec provenance, fallback THE Brain local.

| Fournisseur | Gratuit réel | Piège principal |
|---|---|---|
| NVIDIA NIM build.nvidia.com | prototypage/recherche/test, ~40 rpm rapportés (non publiés) | production = licence NVIDIA AI Enterprise ; prompts envoyés à NVIDIA |
| Gemini | free tier Flash, limites en AI Studio | free tier entraînement/revue humaine hors EEE ; EEE = conditions payantes |
| Groq | 30 rpm / 1000 j / 200k tok j par modèle | quotas par modèle |
| OpenRouter :free | 20 rpm / 50 j | fournisseur amont variable, privacy à régler |
| Cloudflare Workers AI | 10 000 Neurons/jour | partagé tous modèles |
| SambaNova | 20 rpm / 20 j / 200k tok j | très petit quota journalier |
| Cohere Trial | ~1000 appels/mois | interdit production/commercial |
| Mistral Free mode | rate-limité, sans carte, limites en console | pas de chiffres publics stables |
| Voyage embeddings | 200M tokens one-time/modèle | rate limits sans carte |
| Jina | 10M tokens one-time | non commercial |
| HF ZeroGPU/Hub | 5 min GPU/jour ; Hub sous licence | Inference Providers : aucun crédit gratuit |
| Kaggle/Colab/Modal/Lightning | jobs GPU manuels quotas variables | sessions limitées, ToS, manuel |
| ACE-Step/Stable/ElevenLabs | ACE-Step MIT ; crédits limités autres | licence plan gratuit à vérifier |
| Azure/Google TTS | tiers gratuits limités | carte/compte cloud souvent requis |
| Deepgram/AssemblyAI | crédits inscription limités | épuisables, audio envoyé |

Détail par fournisseur (usage CrewOS, quota, carte, données/entraînement,
production, région, source, date) : `FREE_PROVIDERS` dans le code, affiché
par l AI Gateway. Revérifier avant chaque activation : les offres changent.
