// Usages bornés du LLM local (paliers Qwen3.5-4B / Qwen2.5
// 1.5B/0.5B, natif GGUF si compilé : voir manifest.ts/runtime.ts).
//
// Périmètre strict, décidé avec Lorenzo : reformuler un brief en
// JSON validé et critique courte. Jamais les notes, jamais les
// outils projet : même un 4B n'est pas fiable pour ça, le producteur
// déterministe et les 12 agents restent maîtres. Toute sortie est
// parsée/validée avant usage ; en cas d'échec, l'appelant retombe
// sur les règles locales ou le cloud gratuit consenti.
import { isDegenerateText } from './degenerate';
import { generateLocal, localLlmReady, LocalAiError } from './runtime';

/** Sortie texte libre saine ou erreur dite : jamais de boucle affichée.
 *  Marqueurs d'arrêt texte : l'API transformers 4.3.2 n'a pas de
 *  stop_strings, donc coupe au premier marqueur de tour suivant /
 *  écho de prompt avant tout affichage. */
function checkedFreeText(raw: string, maxChars: number): string {
  const text = raw.split(/<\|im_end\|>|<\|endoftext\|>|\nLorenzo|\nUser:|\nFaits du projet :/)[0]
    .trim().slice(0, maxChars);
  if (!text || isDegenerateText(text)) {
    throw new LocalAiError('runtime', text
      ? 'Qwen a bouclé : sortie écartée, repli règles locales.'
      : 'Qwen a répondu vide : repli règles locales.');
  }
  return text;
}

/** Paramètres texte libre partagés (avis/critique) : anti-boucle. */
const FREE_TEXT = { temperature: 0.4, repetitionPenalty: 1.15, noRepeatNgramSize: 4 };
type TaskOpts = { signal?: AbortSignal; timeoutMs?: number };
const jobOpts = (opts: TaskOpts) => ({ signal: opts.signal, timeoutMs: opts.timeoutMs });

export async function embeddedQwenReady(): Promise<boolean> {
  return localLlmReady();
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
  opts: TaskOpts = {},
): Promise<BriefJsonResult> {
  const clean = brief.trim().slice(0, 2_000);
  if (!clean) throw new LocalAiError('unavailable', 'Brief vide.');
  const result = await generateLocal(
    [
      {
        role: 'system',
        content:
          'Brief musical en JSON uniquement, sans texte autour, clés déductibles parmi : ' +
          `${BRIEF_KEYS.join(', ')}. Valeurs courtes en français.`,
      },
      { role: 'user', content: clean },
    ],
    // JSON : no-repeat-ngram coupé (la syntaxe répète ses motifs),
    // pénalité légère seulement ; la validation stricte ci-dessous
    // reste la garde, une boucle JSON échoue au parse = repli dit.
    { maxNewTokens: 160, temperature: 0.1, repetitionPenalty: 1.05, noRepeatNgramSize: 0, ...jobOpts(opts) },
  );
  const fail = (message: string): never => { throw new LocalAiError('runtime', `Qwen : ${message}, repli règles locales.`); };
  const start = result.text.indexOf('{');
  const end = result.text.lastIndexOf('}');
  if (start < 0 || end <= start) fail('pas de JSON');
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.text.slice(start, end + 1));
  } catch {
    fail('JSON illisible');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    fail('JSON de forme inattendue');
  }
  const out: Record<string, string> = {};
  for (const key of BRIEF_KEYS) {
    const value = (parsed as Record<string, unknown>)[key];
    const text = typeof value === 'string' ? value.trim()
      : typeof value === 'number' && Number.isFinite(value) ? String(value)
        : Array.isArray(value) ? value.filter((v) => typeof v === 'string').join(', ')
          : '';
    if (text) out[key] = text.slice(0, 240);
  }
  if (!Object.keys(out).length) fail('JSON sans champ utile');
  return { brief: out, model: result.model, provenance: 'local' };
}

/** Critique courte d'un résumé de morceau (texte, jamais de notes). */
export async function localShortCritique(
  summary: string,
  opts: TaskOpts = {},
): Promise<{ text: string; model: string; provenance: 'local' }> {
  const clean = summary.trim().slice(0, 3_000);
  if (!clean) throw new LocalAiError('unavailable', 'Résumé vide.');
  const result = await generateLocal(
    [
      {
        role: 'system',
        content:
          'Critique concis : français, 3 phrases max (fort, faible, suggestion), uniquement les faits, fait absent = le dire, rien inventer ni répéter.',
      },
      { role: 'user', content: clean },
    ],
    { ...FREE_TEXT, maxNewTokens: 128, ...jobOpts(opts) },
  );
  return { text: checkedFreeText(result.text, 1_200), model: result.model, provenance: 'local' };
}

/**
 * Discussion avec la crew via le modèle local (palier le plus haut prêt) : contexte =
 * résumé réel du projet + derniers échanges. Réponse texte bornée,
 * provenance 'local' ; l'appelant affiche l'étiquette modèle local et
 * retombe honnêtement sur les règles locales si le modèle est
 * absent ou en erreur. Aucune action projet depuis le modèle :
 * créer/changer passe par les agents déterministes (askCrew).
 */
export async function localCrewChat(
  history: Array<{ role: 'user' | 'crew'; text: string }>,
  projectSummary: string,
  opts: TaskOpts = {},
  /** contexte mémoire Lorenzo borné (profil/exclusions/réflexions mesurées) */
  memoryContext = '',
): Promise<{ text: string; model: string; provenance: 'local' }> {
  const messages = [
    {
      role: 'system' as const,
      content:
        'Maestro, chef de crew BeatCrew. Français, 3-5 phrases courtes, aucune répétition. ' +
        'UNIQUEMENT les faits ci-dessous, rien inventer (titre, genre, sous-genre, BPM, tonalité, ' +
        'section, score, verdict, goût de Lorenzo) ; fait absent = « je ne l’ai pas dans les faits ». ' +
        'Tu ne modifies rien, ne prétends jamais l’avoir fait : créer/changer se demande, les ' +
        'agents appliquent. Pas de paroles. Tout chiffre (BPM, %, score, durée) doit recopier ' +
        'exactement les faits ci-dessous, sinon ne donne aucun chiffre.\n' +
        `Faits du projet : ${projectSummary.slice(0, 1_600)}` +
        (memoryContext ? `\nFaits de mémoire Lorenzo : ${memoryContext.slice(0, 900)}` : ''),
    },
    // Historique ancien résumé en une ancre (demandes de Lorenzo
    // seulement) : le modèle garde le fil sans relire 100 messages.
    ...(history.length > 6 ? [{
      role: 'system' as const,
      content: `Demandes précédentes de Lorenzo : ${history.slice(0, -6)
        .filter((m) => m.role === 'user').map((m) => m.text.slice(0, 90)).join(' ; ').slice(0, 360)}`,
    }] : []),
    // Une réponse crew dégénérée (ancien bug) ne rentre jamais dans
    // le contexte : elle réamorcerait la boucle au tour suivant.
    ...history.filter((m) => m.role === 'user' || !isDegenerateText(m.text)).slice(-6).map((m) => ({
      role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
      content: m.text.slice(0, 800),
    })),
  ];
  const result = await generateLocal(messages, { ...FREE_TEXT, maxNewTokens: 160, ...jobOpts(opts) });
  return { text: checkedFreeText(result.text, 1_200), model: result.model, provenance: 'local' };
}
