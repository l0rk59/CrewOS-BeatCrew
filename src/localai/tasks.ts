// Usages bornés du petit LLM local (Qwen2.5 0.5B q4f16).
//
// Périmètre strict, décidé avec Lorenzo : reformuler un brief en
// JSON validé et critique courte. Jamais les notes, jamais les
// outils projet : un 0.5B n'est pas fiable pour ça, le producteur
// déterministe et les 12 agents restent maîtres. Toute sortie est
// parsée/validée avant usage ; en cas d'échec, l'appelant retombe
// sur les règles locales ou le cloud gratuit consenti.
import { generateLocal, isLocalModelReady, LocalAiError } from './runtime';

export async function embeddedQwenReady(): Promise<boolean> {
  return isLocalModelReady('qwen25-05b');
}

export interface BriefJsonResult {
  /** Objet JSON parsé et borné (clés/valeurs texte uniquement). */
  brief: Record<string, string>;
  model: string;
  provenance: 'local';
}

const BRIEF_KEYS = ['genre', 'ambiance', 'tempo', 'tonalite', 'instruments', 'structure', 'references', 'contraintes'] as const;

/**
 * Brief libre → JSON structuré validé. La sortie du modèle n'est
 * jamais crue : extraction du premier objet JSON, clés filtrées
 * sur une liste blanche, valeurs texte bornées. JSON invalide =
 * erreur dite, pas de réparation devinée.
 */
export async function localBriefToJson(
  brief: string,
  opts: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<BriefJsonResult> {
  const clean = brief.trim().slice(0, 2_000);
  if (!clean) throw new LocalAiError('unavailable', 'Brief vide : rien à structurer.');
  const result = await generateLocal(
    [
      {
        role: 'system',
        content:
          'Tu structures des briefs musicaux. Réponds UNIQUEMENT avec un objet JSON, sans texte autour, ' +
          `avec parmi ces clés celles qui sont déductibles : ${BRIEF_KEYS.join(', ')}. Valeurs courtes en français.`,
      },
      { role: 'user', content: clean },
    ],
    { maxNewTokens: 192, temperature: 0.1, signal: opts.signal, timeoutMs: opts.timeoutMs },
  );
  const start = result.text.indexOf('{');
  const end = result.text.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new LocalAiError('runtime', 'Le modèle local n’a pas renvoyé de JSON : repli sur les règles locales.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.text.slice(start, end + 1));
  } catch {
    throw new LocalAiError('runtime', 'JSON du modèle local illisible : repli sur les règles locales.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new LocalAiError('runtime', 'JSON du modèle local de forme inattendue : repli sur les règles locales.');
  }
  const out: Record<string, string> = {};
  for (const key of BRIEF_KEYS) {
    const value = (parsed as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.trim()) out[key] = value.trim().slice(0, 240);
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = String(value);
    else if (Array.isArray(value)) {
      const joined = value.filter((v): v is string => typeof v === 'string').join(', ').slice(0, 240);
      if (joined) out[key] = joined;
    }
  }
  if (!Object.keys(out).length) {
    throw new LocalAiError('runtime', 'JSON du modèle local sans champ utile : repli sur les règles locales.');
  }
  return { brief: out, model: result.model, provenance: 'local' };
}

/** Critique courte d'un résumé de morceau (texte, jamais de notes). */
export async function localShortCritique(
  summary: string,
  opts: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<{ text: string; model: string; provenance: 'local' }> {
  const clean = summary.trim().slice(0, 3_000);
  if (!clean) throw new LocalAiError('unavailable', 'Résumé vide : rien à critiquer.');
  const result = await generateLocal(
    [
      {
        role: 'system',
        content:
          'Tu es un critique musical concis. En 3 phrases maximum, en français : un point fort, ' +
          'un point faible, une suggestion concrète. Ne propose aucune note ni accord précis.',
      },
      { role: 'user', content: clean },
    ],
    { maxNewTokens: 160, temperature: 0.4, signal: opts.signal, timeoutMs: opts.timeoutMs },
  );
  return { text: result.text.slice(0, 1_200), model: result.model, provenance: 'local' };
}
