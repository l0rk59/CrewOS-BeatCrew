// Matrice fournisseurs IA gratuits OPTIONNELS, vérifiée 2026-12-16.
// Budget 0 € par défaut, aucun illimité promis, aucun contournement
// multi-comptes/quotas, sensible = local, résultats distillés localement.
export interface FreeProvider {
  id: string; name: string; usage: string; quota: string; cardRequired: boolean | 'inconnu';
  dataTraining: string; production: string; region: string; source: string; verified: string;
}
const V = '2026-12-16';
export const FREE_PROVIDERS: FreeProvider[] = [
  {id:'nvidia-nim',name:'NVIDIA NIM (build.nvidia.com)',usage:'LLM/embeddings prototypage agents',quota:'rate limits variables, ~40 rpm rapportés, non publiés officiellement',cardRequired:false,dataTraining:'prompts envoyés à NVIDIA : avertir, jamais sensible',production:'prototypage/recherche/test uniquement ; production = licence NVIDIA AI Enterprise',region:'cloud NVIDIA (DGX Cloud)',source:'build.nvidia.com / docs NVIDIA NIM FAQ',verified:V},
  {id:'gemini',name:'Google Gemini API',usage:'LLM, embeddings, multimodal',quota:'free tier modèles Flash sélectionnés, limites par projet dans AI Studio',cardRequired:false,dataTraining:'free tier : prompts/réponses utilisés pour améliorer les produits, revue humaine possible (hors EEE/UK/CH où conditions payantes)',production:'vérifier conditions EEE : apps servant EEE/UK/CH = services payants selon docs',region:'Google, selon projet',source:'ai.google.dev pricing/terms',verified:V},
  {id:'groq',name:'Groq',usage:'LLM rapide, Whisper',quota:'30 rpm, 1000 req/jour, 200k tokens/jour par modèle (selon modèle)',cardRequired:false,dataTraining:'pas de rétention par défaut annoncée',production:'selon conditions Groq, revérifier',region:'cloud Groq',source:'console.groq.com/docs rate limits',verified:V},
  {id:'openrouter-free',name:'OpenRouter :free',usage:'LLM modèles :free',quota:'20 rpm, 50 req/jour (1000/jour après 10 crédits achetés)',cardRequired:false,dataTraining:'dépend du fournisseur amont, réglage privacy free models',production:'modèles free généralement non adaptés production',region:'fournisseurs amont variés',source:'openrouter.ai/docs',verified:V},
  {id:'cloudflare',name:'Cloudflare Workers AI',usage:'LLM/embeddings edge',quota:'10 000 Neurons/jour partagés',cardRequired:'inconnu',dataTraining:'pas d entraînement annoncé',production:'selon conditions Cloudflare',region:'edge mondial',source:'developers.cloudflare.com workers-ai pricing',verified:V},
  {id:'sambanova',name:'SambaNova Cloud',usage:'LLM open models',quota:'20 rpm, 20 req/jour, 200k tokens/jour par modèle',cardRequired:false,dataTraining:'non précisé clairement : prudence',production:'free tier sans moyen de paiement, revérifier',region:'cloud SambaNova',source:'docs.sambanova.ai',verified:V},
  {id:'cohere-trial',name:'Cohere Trial',usage:'chat/embed/rerank prototypage',quota:'clé trial ~1000 appels/mois, rate limits par endpoint',cardRequired:false,dataTraining:'trial : prudence, pas sensible',production:'interdit production/commercial en trial',region:'cloud Cohere',source:'cohere.com pricing',verified:V},
  {id:'mistral-free',name:'Mistral Studio Free mode',usage:'LLM/embeddings',quota:'mode gratuit rate-limité, limites exactes dans la console (pas de crédits mensuels publiés)',cardRequired:false,dataTraining:'selon conditions Mistral, revérifier',production:'revérifier conditions du mode gratuit avant production',region:'Europe (Mistral)',source:'docs.mistral.ai',verified:V},
  {id:'voyage',name:'Voyage AI embeddings',usage:'embeddings/rerank mémoire',quota:'200M tokens gratuits one-time par modèle récent (rate limits sans carte)',cardRequired:false,dataTraining:'selon conditions Voyage/MongoDB',production:'usage commercial annoncé sur allowance, revérifier',region:'cloud Voyage',source:'docs.voyageai.com pricing',verified:V},
  {id:'jina',name:'Jina embeddings/rerank',usage:'embeddings/rerank/reader',quota:'10M tokens gratuits one-time par clé',cardRequired:false,dataTraining:'prudence',production:'allocation gratuite non commerciale (CC-BY-NC) : prototypage seulement',region:'cloud Jina/Elastic',source:'jina.ai embeddings',verified:V},
  {id:'hf-zerogpu',name:'Hugging Face ZeroGPU/Hub',usage:'modèles/datasets Hub, Spaces ACE-Step',quota:'ZeroGPU 5 min GPU/jour compte gratuit ; Inference Providers aucun crédit gratuit',cardRequired:false,dataTraining:'prompts envoyés au Space : jamais sensible',production:'licence par modèle/Space',region:'cloud HF',source:'huggingface.co/docs hub spaces-api-endpoints + inference-providers/pricing',verified:V},
  {id:'gpu-jobs',name:'Kaggle/Colab/Modal/Lightning',usage:'jobs GPU manuels ACE-Step/entraînement léger',quota:'quotas gratuits variables, sessions limitées, parfois file',cardRequired:'inconnu',dataTraining:'données uploadées chez le fournisseur : jamais sensible',production:'selon ToS de chaque plateforme, usage manuel/optionnel',region:'cloud varié',source:'docs Kaggle/Colab/Modal/Lightning',verified:V},
  {id:'music-cloud',name:'ACE-Step / Stable Audio / ElevenLabs Music',usage:'génération musique instrumentale',quota:'ACE-Step MIT auto-hébergé/Space ; Stable/ElevenLabs crédits gratuits limités',cardRequired:'inconnu',dataTraining:'prompts envoyés : instrumental seulement',production:'ACE-Step MIT commercial ; plans gratuits Stable/ElevenLabs selon licence du plan',region:'cloud varié',source:'pages officielles ACE-Step/Stability/ElevenLabs',verified:V},
  {id:'tts-cloud',name:'Azure/Google TTS',usage:'Voice Sample Lab TTS',quota:'tiers gratuits mensuels limités selon service',cardRequired:true,dataTraining:'texte envoyé : phrases courtes non sensibles',production:'selon plan/licence voix',region:'selon région choisie',source:'docs Azure Speech / Google Cloud TTS pricing',verified:V},
  {id:'stt-credits',name:'Deepgram/AssemblyAI',usage:'transcription voix/idées',quota:'crédits d inscription limités (montants variables)',cardRequired:false,dataTraining:'audio envoyé : jamais sensible sans consentement',production:'selon conditions, crédits épuisables',region:'cloud US/EU selon option',source:'pages pricing Deepgram/AssemblyAI',verified:V},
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
