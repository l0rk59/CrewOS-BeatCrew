# Hugging Face optionnel — ce qui est gratuit, ce qui ne l'est pas

Vérifié le 2026-12-16 sur la documentation Hugging Face (revérifier avant
usage, les quotas changent). HF est **optionnel, jamais requis** ; aucune
donnée sensible n'y part par défaut ; aucun contournement de quotas/ToS.

| Voie | Gratuit ? | Limites | Usage CrewOS BeatCrew |
|---|---|---|---|
| Hub modèles/datasets | Oui, téléchargement sous licence de chaque repo | licence par modèle (MIT/Apache/CC-BY/CC-BY-NC…), gated parfois, rate limits Hub | télécharger vers le stockage 1 To, hash + licence + provenance, puis CrewModel Runtime local/cluster |
| Spaces ZeroGPU | Oui, quota limité | **5 min GPU/jour** compte gratuit (2 min non authentifié, 40 min PRO), reset 24 h après premier usage, file d'attente | essais ponctuels type ACE-Step, import du résultat + RightsLedger, fallback local quand quota épuisé |
| Inference Providers API | **Non, pas de crédits gratuits** | compte gratuit : aucun crédit mensuel inclus ; achat de crédits ou PRO ($2/mois inclus) nécessaire | désactivé par défaut, budget 0 € ; seulement si Lorenzo achète des crédits/PRO |
| Inference Endpoints / hardware Spaces | Non | facturé à l'heure | hors périmètre gratuit |

Règles intégrées (`src/unified/huggingFace.ts`, testé) : licence vérifiée
avant téléchargement, non-commercial bloqué pour releases monétisées, taille
vs garde libre 1 To, consentement explicite, token uniquement en coffre
`keyref://`, sensible ⇒ cloud interdit, quota épuisé ⇒ fallback THE Brain
local / runtime cluster / import manuel, provenance complète (repo,
révision, licence, quota, prompt instrumental, hash, date).

Sources : huggingface.co/docs/hub/spaces-api-endpoints (quotas ZeroGPU),
huggingface.co/docs/inference-providers/pricing (crédits : Free = None).
