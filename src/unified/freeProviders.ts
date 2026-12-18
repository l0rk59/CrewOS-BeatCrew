// Matrice fournisseurs IA gratuits OPTIONNELS, vérifiée 2026-12-16.
// Budget 0 € par défaut, aucun illimité promis, aucun contournement
// multi-comptes/quotas, sensible = local, résultats distillés localement.
export interface FreeProvider {
  id: string; name: string; usage: string; quota: string; cardRequired: boolean | 'inconnu';
  dataTraining: string; production: string; region: string; source: string; verified: string;
}
const V = '2026-12-16';
// FP(id, name, usage, quota, cardRequired, dataTraining, production,
// region, source) — verified vaut V pour toute la matrice (lot E).
const FP = (id: string, name: string, usage: string, quota: string, cardRequired: FreeProvider['cardRequired'], dataTraining: string, production: string, region: string, source: string): FreeProvider =>
  ({ id, name, usage, quota, cardRequired, dataTraining, production, region, source, verified: V });
export const FREE_PROVIDERS: FreeProvider[] = [
  FP('nvidia-nim', 'NVIDIA NIM (build.nvidia.com)', 'LLM/embeddings prototypage agents', 'rate limits variables, ~40 rpm rapportés, non publiés officiellement', false, 'prompts envoyés à NVIDIA : avertir, jamais sensible', 'prototypage/recherche/test uniquement ; production = licence NVIDIA AI Enterprise', 'cloud NVIDIA (DGX Cloud)', 'build.nvidia.com / docs NVIDIA NIM FAQ'),
  FP('gemini', 'Google Gemini API', 'LLM, embeddings, multimodal', 'free tier modèles Flash sélectionnés, limites par projet dans AI Studio', false, 'free tier : prompts/réponses utilisés pour améliorer les produits, revue humaine possible (hors EEE/UK/CH où conditions payantes)', 'vérifier conditions EEE : apps servant EEE/UK/CH = services payants selon docs', 'Google, selon projet', 'ai.google.dev pricing/terms'),
  FP('groq', 'Groq', 'LLM rapide, Whisper', '30 rpm, 1000 req/jour, 200k tokens/jour par modèle (selon modèle)', false, 'pas de rétention par défaut annoncée', 'selon conditions Groq, revérifier', 'cloud Groq', 'console.groq.com/docs rate limits'),
  FP('openrouter-free', 'OpenRouter :free', 'LLM modèles :free', '20 rpm, 50 req/jour (1000/jour après 10 crédits achetés)', false, 'dépend du fournisseur amont, réglage privacy free models', 'modèles free généralement non adaptés production', 'fournisseurs amont variés', 'openrouter.ai/docs'),
  FP('cloudflare', 'Cloudflare Workers AI', 'LLM/embeddings edge', '10 000 Neurons/jour partagés', 'inconnu', 'pas d entraînement annoncé', 'selon conditions Cloudflare', 'edge mondial', 'developers.cloudflare.com workers-ai pricing'),
  FP('sambanova', 'SambaNova Cloud', 'LLM open models', '20 rpm, 20 req/jour, 200k tokens/jour par modèle', false, 'non précisé clairement : prudence', 'free tier sans moyen de paiement, revérifier', 'cloud SambaNova', 'docs.sambanova.ai'),
  FP('cohere-trial', 'Cohere Trial', 'chat/embed/rerank prototypage', 'clé trial ~1000 appels/mois, rate limits par endpoint', false, 'trial : prudence, pas sensible', 'interdit production/commercial en trial', 'cloud Cohere', 'cohere.com pricing'),
  FP('mistral-free', 'Mistral Studio Free mode', 'LLM/embeddings', 'mode gratuit rate-limité, limites exactes dans la console (pas de crédits mensuels publiés)', false, 'selon conditions Mistral, revérifier', 'revérifier conditions du mode gratuit avant production', 'Europe (Mistral)', 'docs.mistral.ai'),
  FP('voyage', 'Voyage AI embeddings', 'embeddings/rerank mémoire', '200M tokens gratuits one-time par modèle récent (rate limits sans carte)', false, 'selon conditions Voyage/MongoDB', 'usage commercial annoncé sur allowance, revérifier', 'cloud Voyage', 'docs.voyageai.com pricing'),
  FP('jina', 'Jina embeddings/rerank', 'embeddings/rerank/reader', '10M tokens gratuits one-time par clé', false, 'prudence', 'allocation gratuite non commerciale (CC-BY-NC) : prototypage seulement', 'cloud Jina/Elastic', 'jina.ai embeddings'),
  FP('hf-zerogpu', 'Hugging Face ZeroGPU/Hub', 'modèles/datasets Hub, Spaces ACE-Step', 'ZeroGPU 5 min GPU/jour compte gratuit ; Inference Providers aucun crédit gratuit', false, 'prompts envoyés au Space : jamais sensible', 'licence par modèle/Space', 'cloud HF', 'huggingface.co/docs hub spaces-api-endpoints + inference-providers/pricing'),
  FP('gpu-jobs', 'Kaggle/Colab/Modal/Lightning', 'jobs GPU manuels ACE-Step/entraînement léger', 'quotas gratuits variables, sessions limitées, parfois file', 'inconnu', 'données uploadées chez le fournisseur : jamais sensible', 'selon ToS de chaque plateforme, usage manuel/optionnel', 'cloud varié', 'docs Kaggle/Colab/Modal/Lightning'),
  FP('music-cloud', 'ACE-Step / Stable Audio / ElevenLabs Music', 'génération musique instrumentale', 'ACE-Step MIT auto-hébergé/Space ; Stable/ElevenLabs crédits gratuits limités', 'inconnu', 'prompts envoyés : instrumental seulement', 'ACE-Step MIT commercial ; plans gratuits Stable/ElevenLabs selon licence du plan', 'cloud varié', 'pages officielles ACE-Step/Stability/ElevenLabs'),
  FP('tts-cloud', 'Azure/Google TTS', 'Voice Sample Lab TTS', 'tiers gratuits mensuels limités selon service', true, 'texte envoyé : phrases courtes non sensibles', 'selon plan/licence voix', 'selon région choisie', 'docs Azure Speech / Google Cloud TTS pricing'),
  FP('stt-credits', 'Deepgram/AssemblyAI', 'transcription voix/idées', 'crédits d inscription limités (montants variables)', false, 'audio envoyé : jamais sensible sans consentement', 'selon conditions, crédits épuisables', 'cloud US/EU selon option', 'pages pricing Deepgram/AssemblyAI'),
];
export type FreeProviderPurpose = 'prototype' | 'production' | 'commercial';

/** Fournisseurs dont le palier gratuit interdit production/commercial. */
export const PROTOTYPE_ONLY_PROVIDERS: ReadonlySet<string> = new Set([
  'nvidia-nim', 'cohere-trial', 'jina', 'openrouter-free', 'hf-zerogpu', 'gemini',
]);

export interface FreeProviderRouteInput {
  sensitive: boolean;
  consentCloud: boolean;
  budgetEur: number;
  providerId: string;
  keyRef?: string;
  quotaLeft?: number;
  purpose?: FreeProviderPurpose;
  model?: string;
}

export function routeFreeProvider(o: FreeProviderRouteInput): { allowed: boolean; reason: string; fallback: string } {
  const fallback = 'THE Brain local intégré (toujours disponible, hors ligne)';
  const p = FREE_PROVIDERS.find((x) => x.id === o.providerId);
  if (!p) return { allowed: false, reason: 'fournisseur inconnu', fallback };
  if (o.sensitive) return { allowed: false, reason: 'sensible : local uniquement', fallback };
  if (o.consentCloud !== true) return { allowed: false, reason: 'consentement cloud requis', fallback };
  // Budget strictement 0 € : un budget positif n'est pas une autorisation de
  // dépenser ici, c'est une erreur de configuration à signaler.
  if (!Number.isFinite(o.budgetEur) || o.budgetEur !== 0) {
    return { allowed: false, reason: `budget ${o.budgetEur} € refusé : ce routeur est strictement 0 €, aucun repli payant`, fallback };
  }
  if (p.cardRequired === true) {
    return { allowed: false, reason: `${p.name} exige une carte : incompatible budget 0 € sans moyen de paiement`, fallback };
  }
  const purpose = o.purpose ?? 'prototype';
  if (purpose !== 'prototype' && PROTOTYPE_ONLY_PROVIDERS.has(p.id)) {
    return { allowed: false, reason: `${p.name} : palier gratuit réservé au prototypage (${p.production}) ; usage ${purpose} refusé`, fallback };
  }
  if (o.providerId === 'openrouter-free' && o.model !== undefined && !o.model.trim().endsWith(':free')) {
    return { allowed: false, reason: 'OpenRouter budget 0 € : modèle :free obligatoire', fallback };
  }
  if (o.quotaLeft !== undefined && (!Number.isFinite(o.quotaLeft) || o.quotaLeft <= 0)) {
    return { allowed: false, reason: `quota ${p.name} épuisé ou inconnu : attendre reset, aucun multi-compte/contournement`, fallback };
  }
  if (!o.keyRef) return { allowed: false, reason: 'clé requise via le coffre (keyref://…), aucune clé codée en dur', fallback };
  if (!o.keyRef.startsWith('keyref://')) return { allowed: false, reason: 'clé brute refusée : coffre keyref://', fallback };
  if (o.keyRef !== `keyref://${o.providerId}`) return { allowed: false, reason: `keyref refusée : elle doit désigner ce fournisseur (keyref://${o.providerId}), jamais la clé d’un autre`, fallback };
  return { allowed: true, reason: `${p.name} dans quota gratuit, budget 0 €, résultat distillé localement avec provenance`, fallback };
}

/**
 * Quotas documentés amorçables automatiquement (zéro saisie) : seuls les
 * fournisseurs dont la limite requêtes/période est publiée. Gemini
 * (limites par projet) et Cloudflare (Neurons, pas des requêtes) n'ont
 * pas d'amorçage deviné : synchronisation manuelle ou en-têtes.
 */
export const DOCUMENTED_FREE_QUOTAS: Record<string, { requests: number; period: 'jour' | 'mois'; source: string }> = {
  groq: { requests: 1000, period: 'jour', source: 'console.groq.com/docs rate limits (1000 req/jour selon modèle)' },
  'openrouter-free': { requests: 50, period: 'jour', source: 'openrouter.ai/docs (50 req/jour sans crédits)' },
  sambanova: { requests: 20, period: 'jour', source: 'docs.sambanova.ai (20 req/jour par modèle)' },
  'cohere-trial': { requests: 1000, period: 'mois', source: 'cohere.com pricing (clé trial ~1000 appels/mois)' },
};
