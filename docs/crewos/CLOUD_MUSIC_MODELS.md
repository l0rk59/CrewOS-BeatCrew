# Cloud musique gratuit — licences et quotas honnêtes

Vérifié le 2026-12-16 sur sources officielles/publiques. **Aucune API gratuite
illimitée n'existe** pour la génération musicale réaliste. Catalogue exécutable :
`src/core/cloudMusic.ts`.

| Fournisseur | Accès | Licence / commercial | Gratuit réel |
|---|---|---|---|
| ACE-Step 1.5 | Endpoint personnel, HF Space/ZeroGPU | MIT (code et poids publiés), commercial oui | Auto-hébergement gratuit ; Space selon quotas/disponibilité |
| Stable Audio | API clé, poids Open Small | Community License (seuil revenus) / conditions API | Crédits d'inscription limités puis payant ; Open Small auto-hébergeable |
| ElevenLabs Music | API clé | Selon plan ; gratuit = personnel, attribution | Crédits mensuels limités, pas de licence commerciale en gratuit |
| MusicGen | Endpoint personnel | Code MIT, **poids CC-BY-NC 4.0** | Gratuit mais **non commercial** : bloqué pour releases monétisées |
| HF Inference/Spaces | Space/Inference | Selon modèle précis | Quotas variables, files d'attente |
| Suno/Udio | **Import manuel uniquement** | Selon plan, gratuit généralement non commercial | Aucun scraping, aucune API non officielle |
| Colab/Kaggle | Guide + export job | Selon modèle exécuté | GPU limité, sessions éphémères, anti-abus |

Règles CrewOS : prompt instrumental uniquement (paroles exclues), clés
personnelles par référence coffre (`keyRef`, jamais en clair), quotas déclarés
et fallback local/cluster, provenance + RightsLedger avant release, re-vérifier
licence/plan le jour de la publication. Sources : dépôt ACE-Step 1.5
(github.com/ACE-Music/ACE-Step-1.5), model card MusicGen Meta, pages
Stability/ElevenLabs/Hugging Face.
