/**
 * Intelligence intégrée CrewOS v2 — embarquée, légère, sans modèle externe requis.
 *
 * Audit honnête v1 : TF-IDF + hash embeddings + Naive Bayes + conseils surtout
 * templatisés. V2 ajoute compréhension de brief, génération musicale
 * probabiliste scorée, préférences contextuelles, RAG graphe/synonymes,
 * planificateur valeur/coût/risque, distillation structurée et benchmarks
 * exécutés. Cela reste un système symbolique/statistique spécialisé musique,
 * pas un LLM généraliste et pas un modèle audio génératif.
 */
import { SEED_TASTE_PROFILE } from './spotify';
import { currentDeviceBudgetProfile, deviceBudgetProfile } from '../../integration/device-budgets';
import { auditGoodMusic, blueprintForBrief, generateWorldCandidate, type WorldCandidate } from './worldMusic';
import {
  buildExternalEvidence, chordRootFingerprint, chordRootsFromNames,
  feedbackScoreFromVerdicts, maxJaccardSimilarity, qcScoreFromRecords,
} from './externalEvidence';
import type { ModuleCollection, WorkspaceState } from './types';

/**
 * Budgets de performance par appareil (vague 5, device-budgets) :
 * téléphone puissant, téléphone standard, PC faible et PC standard
 * n'ont plus les mêmes plafonds. PERFORMANCE_BUDGETS = profil de
 * l'appareil courant (historique prudent si indétectable).
 */
export function performanceBudgets(caps?: import('../../integration/device-budgets').DeviceCaps) {
  const profile = caps
    ? deviceBudgetProfile(caps)
    : currentDeviceBudgetProfile();
  return {
    profile: profile.id,
    profileLabel: profile.label,
    ramMbTarget: profile.ramMbTarget,
    cpuMsPerInteractiveTask: profile.cpuMsPerInteractiveTask,
    cpuMsPerBackgroundTask: profile.cpuMsPerBackgroundTask,
    indexBuildMsPer1000Docs: 120,
    embeddingDim: profile.embeddingDim,
    maxCachedAnswers: profile.maxCachedAnswers,
    maxGenerationCandidates: profile.maxGenerationCandidates,
    maxIndexedDocsInMemory: profile.maxIndexedDocsInMemory,
    battery: 'pas de tâche lourde si batterie <20% sans charge, thermique chaud = report',
    externalModelsRequired: false,
  } as const;
}
export const PERFORMANCE_BUDGETS = performanceBudgets();

export const INTELLIGENCE_LEVEL = {
  version: 2,
  summary: 'Spécialiste musical intégré : comprend des briefs structurés, génère et classe des idées MIDI/symboliques, apprend des choix de Lorenzo et planifie avec outils locaux.',
  strengths: ['briefs rap FR/trap/drill/cloud', 'génération accords/mélodie/basse/drums/arrangement', 'mémoire personnelle et recherche', 'préférences contextuelles', 'planification autonome bornée', 'explications et confiance'],
  limits: ['pas de compréhension générale niveau LLM frontière', 'pas de génération audio réaliste', 'pas d’écoute subjective humaine', 'références artistes utilisées comme traits abstraits, jamais copie', 'qualité musicale finale à valider à l’oreille'],
} as const;

const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));
const round2 = (v: number) => Math.round(v * 100) / 100;
export const normalizeText = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function tokenize(text: string): string[] {
  return normalizeText(text).split(/[^a-z0-9#]+/).filter((t) => t.length > 2);
}

export const MUSIC_SYNONYMS: Record<string, string[]> = {
  melancolique: ['triste', 'sombre', 'nocturne', 'emotionnel', 'pluie'],
  triste: ['melancolique', 'sombre', 'emotionnel'],
  sombre: ['dark', 'nocturne', 'melancolique', 'tendu'],
  lumineux: ['clair', 'ensoleille', 'positif', 'aerien'],
  energique: ['banger', 'puissant', 'intense', 'club'],
  banger: ['energique', 'puissant', 'club', 'impact'],
  doux: ['calme', 'chill', 'feutre', 'intime'],
  chill: ['calme', 'doux', 'pose', 'detendu'],
  pad: ['nappe', 'texture', 'ambiance', 'accord'],
  nappe: ['pad', 'texture', 'ambiance'],
  arpege: ['arp', 'notes', 'cristallin', 'melodie'],
  basse: ['808', 'sub', 'grave', 'bassline'],
  '808': ['basse', 'sub', 'grave', 'glide'],
  batterie: ['drums', 'kick', 'snare', 'hats', 'percussions'],
  drums: ['batterie', 'kick', 'snare', 'hats'],
  groove: ['swing', 'rythme', 'bounce', 'pocket'],
  sample: ['boucle', 'loop', 'chop', 'audio'],
  boucle: ['loop', 'sample', 'motif'],
  voix: ['vocal', 'chant', 'espace'],
  piano: ['clavier', 'keys', 'accords'],
  guitare: ['guitar', 'cordes', 'picking'],
  cordes: ['strings', 'violon', 'orchestral'],
  cuivres: ['brass', 'trompette', 'fanfare'],
  vinyle: ['vinyl', 'craquement', 'dusty', 'soul'],
  poussiereux: ['dusty', 'vinyle', 'vintage', 'lofi'],
  moderne: ['propre', 'actuel', 'digital', 'net'],
  sale: ['distorsion', 'saturation', 'grit', 'raw'],
  propre: ['net', 'clair', 'moderne', 'precis'],
  espace: ['reverb', 'delay', 'largeur', 'profondeur'],
  club: ['banger', 'dansant', 'puissant', 'live'],
  cinema: ['orchestral', 'sync', 'tension', 'image'],
};

export function expandTokens(text: string): string[] {
  const base = tokenize(text);
  const out = [...base];
  for (const token of base) out.push(...(MUSIC_SYNONYMS[token] ?? []));
  return [...new Set(out)];
}

function hashString(raw: string): number {
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededRng(seedText: string) {
  let x = hashString(seedText) || 1;
  return () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ */
/* Compréhension de brief                                              */
/* ------------------------------------------------------------------ */

export type BriefObjective = 'release' | 'store' | 'sync' | 'live' | 'promo' | 'exploration';
export interface ParsedBrief {
  raw: string;
  genres: string[];
  subgenres: string[];
  moods: string[];
  energy: number;
  bpm?: number;
  bpmRange?: [number, number];
  musicalKey?: string;
  mode?: 'mineur' | 'majeur';
  instruments: string[];
  avoided: string[];
  objectives: BriefObjective[];
  references: { artist: string; traits: string[]; warning: string }[];
  constraints: string[];
  ambiguities: string[];
  confidence: number;
}

const GENRE_RULES: { genre: string; aliases: string[]; bpm: [number, number]; energy: number }[] = [
  { genre: 'drill', aliases: ['drill', 'uk drill', 'ny drill'], bpm: [138, 146], energy: 0.78 },
  { genre: 'cloud rap', aliases: ['cloud rap', 'cloud', 'ethere', 'planant'], bpm: [120, 140], energy: 0.48 },
  { genre: 'trap', aliases: ['trap', 'trap fr', 'trap francais'], bpm: [130, 150], energy: 0.72 },
  { genre: 'rap mélodique', aliases: ['rap melodique', 'melodique', 'chantant', 'autotune'], bpm: [125, 145], energy: 0.58 },
  { genre: 'rap français', aliases: ['rap francais', 'rap fr', 'rap'], bpm: [85, 150], energy: 0.62 },
  { genre: 'boom bap', aliases: ['boom bap', 'old school', 'annees 90'], bpm: [82, 96], energy: 0.55 },
  { genre: 'lo-fi', aliases: ['lofi', 'lo-fi', 'dusty', 'vinyle'], bpm: [70, 92], energy: 0.35 },
  { genre: 'afro', aliases: ['afro', 'afrobeat', 'amapiano'], bpm: [100, 115], energy: 0.7 },
  { genre: 'dancehall', aliases: ['dancehall', 'shatta'], bpm: [96, 110], energy: 0.74 },
  { genre: 'jersey club', aliases: ['jersey', 'jersey club'], bpm: [130, 145], energy: 0.85 },
  { genre: 'phonk', aliases: ['phonk', 'memphis'], bpm: [130, 150], energy: 0.82 },
  { genre: 'r&b', aliases: ['r&b', 'rnb', 'soul moderne'], bpm: [75, 105], energy: 0.45 },
  { genre: 'cinématique', aliases: ['cinematique', 'cinema', 'orchestral', 'film'], bpm: [70, 120], energy: 0.55 },
  { genre: 'maqâm', aliases: ['maqam', 'maghreb', 'levant', 'oud', 'darbuka', 'bayati', 'hijaz'], bpm: [80, 120], energy: 0.55 },
  { genre: 'raga', aliases: ['raga', 'tala', 'tabla', 'sitar', 'bansuri', 'hindoustani'], bpm: [70, 130], energy: 0.55 },
  { genre: 'afrobeat', aliases: ['afrobeat', 'amapiano', 'log drum'], bpm: [102, 116], energy: 0.75 },
  { genre: 'latin', aliases: ['clave', 'salsa', 'latin', 'montuno', 'reggaeton', 'dembow', 'dancehall'], bpm: [84, 110], energy: 0.75 },
  { genre: 'flamenco', aliases: ['flamenco', 'celtique', 'balkan', 'aksak', 'compas'], bpm: [90, 150], energy: 0.72 },
  { genre: 'gamelan', aliases: ['gamelan', 'pelog', 'slendro', 'koto', 'guzheng', 'shakuhachi', 'erhu'], bpm: [70, 110], energy: 0.45 },
  { genre: 'jazz', aliases: ['jazz', 'swing', 'walking bass', 'classique'], bpm: [60, 180], energy: 0.6 },
  { genre: 'pop mondiale', aliases: ['electro', 'house', 'techno', 'rock', 'pop mondiale'], bpm: [90, 140], energy: 0.75 },
];

const MOOD_RULES: { mood: string; aliases: string[]; energy: number }[] = [
  { mood: 'mélancolique', aliases: ['melancolique', 'triste', 'pluie', 'nostalgique'], energy: 0.42 },
  { mood: 'sombre', aliases: ['sombre', 'dark', 'nocturne', 'menacant', 'tendu'], energy: 0.62 },
  { mood: 'lumineux', aliases: ['lumineux', 'solaire', 'positif', 'ete'], energy: 0.68 },
  { mood: 'énergique', aliases: ['energique', 'banger', 'puissant', 'club', 'violent'], energy: 0.88 },
  { mood: 'calme', aliases: ['calme', 'chill', 'doux', 'pose', 'intime'], energy: 0.32 },
  { mood: 'rêveur', aliases: ['reveur', 'planant', 'ethere', 'flottant'], energy: 0.4 },
  { mood: 'luxueux', aliases: ['luxueux', 'classe', 'premium', 'elegant'], energy: 0.55 },
  { mood: 'brut', aliases: ['brut', 'sale', 'raw', 'rugueux'], energy: 0.76 },
];

const INSTRUMENTS = ['oud', 'qanun', 'ney', 'sitar', 'tabla', 'bansuri', 'tanpura', 'koto', 'guzheng', 'shakuhachi', 'erhu', 'congas', 'clave', 'cuivres', 'piano', 'guitare', 'pad', 'nappe', 'arpège', 'pluck', 'cordes', 'cuivres', 'flûte', 'cloche', 'choeur', 'voix', 'sample', 'vinyle', '808', 'basse', 'kick', 'snare', 'hats', 'percussions', 'synthé', 'orgue', 'rhodes'];
const ARTIST_TRAITS: Record<string, string[]> = {
  'so la lune': ['mélodique', 'mélancolique', 'espace', 'émotion'],
  bouss: ['rap FR', 'énergie', 'direct'],
  jul: ['mélodique', 'efficace', 'populaire'],
  sch: ['sombre', 'cinématique', 'tension'],
  maes: ['mélodique', 'rue', 'efficace'],
  pnl: ['cloud', 'planant', 'atmosphérique'],
  vald: ['énergique', 'décalé', 'impact'],
  souffrance: ['sombre', 'introspectif', 'rap FR'],
  houdi: ['rap FR', 'mélodique'],
  rk: ['énergique', 'rap FR'],
  naps: ['mélodique', 'solaire'],
  sadek: ['rap FR', 'énergie'],
};

const KEY_ALIASES: [RegExp, string][] = [
  [/\b(do|c)\s*(#|diese|sharp)?\s*(mineur|min|m)\b/, 'Do'], [/\bre\s*(#|diese)?\s*(mineur|min|m)\b/, 'Ré'],
  [/\bmi\s*(mineur|min|m)\b/, 'Mi'], [/\bfa\s*(#|diese)?\s*(mineur|min|m)\b/, 'Fa'],
  [/\bsol\s*(#|diese)?\s*(mineur|min|m)\b/, 'Sol'], [/\bla\s*(#|diese)?\s*(mineur|min|m)\b/, 'La'],
  [/\bsi\s*(mineur|min|m)\b/, 'Si'],
];

export function parseBrief(raw: string): ParsedBrief {
  const text = normalizeText(raw);
  const genres: string[] = [];
  const subgenres: string[] = [];
  const energyVotes: number[] = [];
  for (const rule of GENRE_RULES) {
    if (rule.aliases.some((a) => text.includes(normalizeText(a)))) {
      genres.push(rule.genre);
      energyVotes.push(rule.energy);
      if (rule.genre !== 'rap français') subgenres.push(rule.genre);
    }
  }
  if (!genres.length) genres.push('rap français');
  const moods: string[] = [];
  for (const rule of MOOD_RULES) {
    if (rule.aliases.some((a) => text.includes(a))) { moods.push(rule.mood); energyVotes.push(rule.energy); }
  }
  const bpmMatch = text.match(/(\d{2,3})\s*(?:-|a|à)\s*(\d{2,3})\s*bpm/) ?? text.match(/(\d{2,3})\s*bpm/);
  const bpmRange: [number, number] | undefined = bpmMatch?.[2]
    ? [Number(bpmMatch[1]), Number(bpmMatch[2])] : undefined;
  const explicitBpm = bpmMatch ? (bpmRange ? Math.round((bpmRange[0] + bpmRange[1]) / 2) : Number(bpmMatch[1])) : undefined;
  const genreRule = GENRE_RULES.find((g) => g.genre === (subgenres[0] ?? genres[0]));
  const bpm = explicitBpm && explicitBpm >= 50 && explicitBpm <= 220 ? explicitBpm : undefined;

  let musicalKey: string | undefined;
  let mode: ParsedBrief['mode'];
  const enKey = text.match(/\b([a-g])(#|b)?\s*(minor|major|min|maj|m)\b/);
  if (enKey) {
    const map: Record<string, string> = { c: 'Do', d: 'Ré', e: 'Mi', f: 'Fa', g: 'Sol', a: 'La', b: 'Si' };
    mode = /minor|min|^m$/.test(enKey[3]!) && enKey[3] !== 'maj' ? 'mineur' : 'majeur';
    musicalKey = `${map[enKey[1]!]}${enKey[2] === '#' ? '#' : ''} ${mode}`;
  } else {
    for (const [re, root] of KEY_ALIASES) {
      const m = text.match(re);
      if (m) { mode = 'mineur'; musicalKey = `${root}${m[0].includes('#') || m[0].includes('diese') ? '#' : ''} mineur`; break; }
    }
    if (!musicalKey) {
      const frMajor = text.match(/\b(do|re|mi|fa|sol|la|si)\s*(#|diese)?\s*majeur\b/);
      if (frMajor) {
        const map: Record<string, string> = { do: 'Do', re: 'Ré', mi: 'Mi', fa: 'Fa', sol: 'Sol', la: 'La', si: 'Si' };
        mode = 'majeur'; musicalKey = `${map[frMajor[1]!]}${frMajor[2] ? '#' : ''} majeur`;
      }
    }
  }
  if (!mode && (moods.includes('mélancolique') || moods.includes('sombre') || genres.includes('drill'))) mode = 'mineur';

  const avoided: string[] = [];
  const negation = /(?:sans|pas de|pas d'|evite|évite|aucun|aucune|non aux?)\s+([a-z0-9#\- ]{2,28})/g;
  for (const m of text.matchAll(negation)) {
    const chunk = m[1]!.split(/\b(?:mais|avec|pour|et)\b/)[0]!.trim();
    for (const inst of INSTRUMENTS) if (chunk.includes(normalizeText(inst))) avoided.push(inst);
    if (/sample|boucle/.test(chunk)) avoided.push('sample');
    if (/autotune/.test(chunk)) avoided.push('autotune');
    if (/808/.test(chunk)) avoided.push('808');
  }
  const instruments = INSTRUMENTS.filter((inst) => text.includes(normalizeText(inst)) && !avoided.includes(inst));
  const objectives: BriefObjective[] = [];
  if (/release|sortie|single|ep|album|publier|spotify/.test(text)) objectives.push('release');
  if (/beatstore|vendre|licence|client|store/.test(text)) objectives.push('store');
  if (/sync|film|pub|serie|jeu|placement/.test(text)) objectives.push('sync');
  if (/live|scene|concert|dj|club/.test(text)) objectives.push('live');
  if (/promo|tiktok|reel|clip|reseaux/.test(text)) objectives.push('promo');
  if (!objectives.length) objectives.push('exploration');

  const references = Object.entries(ARTIST_TRAITS)
    .filter(([artist]) => text.includes(artist))
    .map(([artist, traits]) => ({
      artist: artist.replace(/\b\w/g, (c) => c.toUpperCase()),
      traits,
      warning: 'Traits abstraits seulement : ne pas copier mélodie, voix, texte ou production identifiable.',
    }));
  const constraints: string[] = [];
  if (/instrumental/.test(text)) constraints.push('instrumental');
  if (/espace pour la voix|place pour la voix|voix au centre/.test(text)) constraints.push('laisser espace fréquentiel/rythmique à la voix');
  if (/radio|clean|propre/.test(text)) constraints.push('version propre/radio-friendly');
  if (/boucle|loop/.test(text)) constraints.push('boucle proprement rebouclable');
  if (/court|30 secondes|1 minute/.test(text)) constraints.push('format court');
  if (/long|3 minutes|4 minutes/.test(text)) constraints.push('format long');
  if (/mono/.test(text)) constraints.push('compatibilité mono prioritaire');

  const ambiguities: string[] = [];
  if (!bpm) ambiguities.push(`BPM non précisé : plage probable ${genreRule?.bpm.join('–') ?? '90–150'}`);
  if (!musicalKey) ambiguities.push('tonalité non précisée');
  if (!moods.length) ambiguities.push('mood non précisé');
  if (references.length && !moods.length) ambiguities.push('référence artiste sans trait précis à retenir');
  const confidence = clamp(0.35 + subgenres.length * 0.14 + moods.length * 0.12 + (bpm ? 0.14 : 0) + (musicalKey ? 0.12 : 0) + instruments.length * 0.04 + references.length * 0.05 - ambiguities.length * 0.04);
  return {
    raw, genres: [...new Set(genres)], subgenres, moods,
    energy: round2(energyVotes.length ? energyVotes.reduce((a, v) => a + v, 0) / energyVotes.length : 0.58),
    bpm, bpmRange, musicalKey, mode, instruments, avoided: [...new Set(avoided)],
    objectives, references, constraints, ambiguities, confidence: round2(confidence),
  };
}

/* ------------------------------------------------------------------ */
/* Apprentissage personnel contextuel                                  */
/* ------------------------------------------------------------------ */

export interface PreferenceModel {
  weights: Record<string, number>;
  evidence: number;
  uncertainty: number;
  conflicts: string[];
  explain: (features: string[], context?: Partial<ParsedBrief>) => { score: number; reasons: string[] };
}

function addWeight(weights: Record<string, number>, feature: string, value: number) {
  const key = normalizeText(feature).trim();
  if (!key) return;
  weights[key] = clamp((weights[key] ?? 0) + value, -3, 3);
}

export function learnPreferenceModel(state: WorkspaceState): PreferenceModel {
  const weights: Record<string, number> = {};
  let evidence = 0;
  for (const [genre, weight] of Object.entries(SEED_TASTE_PROFILE.genres)) addWeight(weights, genre, weight / 18);
  for (const [artist, weight] of Object.entries(SEED_TASTE_PROFILE.artists)) addWeight(weights, artist, weight / 30);
  for (const [tag, weight] of Object.entries(state.learning.taste)) {
    addWeight(weights, tag, Math.tanh(weight / 4));
    evidence += Math.min(3, Math.abs(weight));
  }
  for (const sample of state.samples) {
    if (sample.favorite) {
      evidence += 1;
      addWeight(weights, sample.type, 0.35);
      for (const tag of sample.tags) addWeight(weights, tag, 0.28);
      if (sample.bpm) addWeight(weights, `tempo:${Math.round(sample.bpm / 10) * 10}`, 0.18);
    }
  }
  const targetText = (kind: string, id: string): string => {
    if (kind === 'sample') { const s = state.samples.find((x) => x.id === id); return s ? `${s.name} ${s.type} ${s.tags.join(' ')}` : ''; }
    if (kind === 'idea') { const i = state.ideas.find((x) => x.id === id); return i ? `${i.title} ${i.description} ${i.mood} ${i.chords}` : ''; }
    if (kind === 'task') { const t = state.tasks.find((x) => x.id === id); return t ? `${t.prompt} ${t.output}` : ''; }
    return '';
  };
  for (const feedback of state.learning.feedback) {
    evidence += 1;
    const sign = feedback.useful ? 1 : -1;
    for (const token of expandTokens(`${targetText(feedback.targetKind, feedback.targetId)} ${feedback.note ?? ''}`).slice(0, 24)) {
      addWeight(weights, token, sign * 0.09);
    }
  }
  for (const correction of state.learning.corrections) {
    evidence += 1;
    addWeight(weights, correction.to, 0.3);
    addWeight(weights, correction.from, -0.18);
    addWeight(weights, `correction:${correction.field}`, 0.12);
  }
  for (const battle of state.battles ?? []) {
    evidence += 1;
    const data = battle.data as Record<string, unknown>;
    const winner = String(data.winner ?? data.choice ?? battle.status ?? '');
    const text = `${battle.title} ${battle.notes} ${battle.tags.join(' ')} ${JSON.stringify(data).slice(0, 500)}`;
    for (const token of expandTokens(text).slice(0, 28)) addWeight(weights, token, /a|1|gagn/i.test(winner) ? 0.07 : 0.04);
  }
  const conflicts = Object.entries(weights)
    .filter(([, v]) => Math.abs(v) < 0.08)
    .map(([k]) => k).slice(0, 8);
  const uncertainty = round2(clamp(1 / (1 + evidence / 18) + conflicts.length * 0.015, 0.08, 0.95));
  return {
    weights, evidence: Math.round(evidence), uncertainty, conflicts,
    explain(features, context) {
      const reasons: string[] = [];
      let score = 0;
      const contextKeys = [
        ...(context?.genres ?? []), ...(context?.moods ?? []),
        ...(context?.bpm ? [`tempo:${Math.round(context.bpm / 10) * 10}`] : []),
      ];
      for (const feature of features) {
        const direct = weights[normalizeText(feature)] ?? 0;
        let contextual = 0;
        for (const ctx of contextKeys) contextual += (weights[`${normalizeText(ctx)}:${normalizeText(feature)}`] ?? 0) * 0.7;
        const contribution = direct + contextual;
        score += contribution;
        if (Math.abs(contribution) > 0.12) reasons.push(`${feature}: ${contribution > 0 ? '+' : ''}${round2(contribution)}`);
      }
      return { score: round2(score), reasons: reasons.slice(0, 6) };
    },
  };
}

export function nextPreferenceQuestion(state: WorkspaceState, brief = '') {
  const model = learnPreferenceModel(state);
  const parsed = parseBrief(brief || 'rap mélodique mélancolique');
  const pairs: [string, string, string][] = [
    ['pad mélancolique', 'arpège cristallin', 'texture principale'],
    ['808 glissante', 'basse courte punchy', 'basse'],
    ['drums secs', 'drums larges', 'batterie'],
    ['mélodie simple', 'mélodie complexe', 'mélodie'],
    ['arrangement épuré', 'arrangement dense', 'densité'],
    ['sample poussiéreux', 'synthé moderne propre', 'matière sonore'],
  ];
  const ranked = pairs.map(([a, b, axis]) => {
    const sa = model.explain([a], parsed).score;
    const sb = model.explain([b], parsed).score;
    const information = clamp(1 - Math.abs(sa - sb) / 2) * (0.55 + model.uncertainty * 0.45);
    return { a, b, axis, information: round2(information), scores: [sa, sb] as [number, number] };
  }).sort((x, y) => y.information - x.information);
  const best = ranked[0]!;
  return {
    question: `Pour ${best.axis}, tu préfères ${best.a} ou ${best.b} ?`,
    options: [best.a, best.b] as [string, string],
    axis: best.axis,
    expectedInformation: best.information,
    uncertainty: model.uncertainty,
    reason: 'Question choisie là où le modèle hésite le plus dans ce contexte; une réponse réduit l’incertitude sans spam.',
  };
}

/* ------------------------------------------------------------------ */
/* Génération musicale symbolique probabiliste                         */
/* ------------------------------------------------------------------ */

export type EffectMode = 'auto' | 'assisté' | 'manuel';
export type EffectName = 'reverb' | 'delay' | 'chorus' | 'saturation' | 'compression' | 'eq' | 'filter' | 'stereoWidth';
export interface EffectSetting {
  name: EffectName;
  mode: EffectMode;
  locked: boolean;
  source: 'agent' | 'manuel' | 'preset';
  intention: string;
  explanation: string;
  confidence: number;
  params: Record<string, number | string | boolean>;
}
export interface EffectPlan {
  scope: 'projet' | 'piste' | 'effet';
  track: string;
  mode: EffectMode;
  effects: EffectSetting[];
  crewLinkPayload: Record<string, unknown>;
}

export function planEffects(brief: ParsedBrief, bpm: number, preference?: PreferenceModel): EffectPlan {
  const cloud = brief.genres.includes('cloud rap') || brief.moods.includes('rêveur');
  const drill = brief.genres.includes('drill');
  const melancholic = brief.moods.includes('mélancolique');
  const live = brief.objectives.includes('live');
  const tasteBoost = preference ? clamp(preference.explain(['reverb', 'espace', 'delay'], brief).score / 8, -0.12, 0.12) : 0;
  const beatMs = Math.round(60000 / Math.max(50, bpm));
  const mk = (
    name: EffectName, intention: string, explanation: string,
    params: Record<string, number | string | boolean>, confidence = 0.78,
  ): EffectSetting => ({ name, mode: 'auto', locked: false, source: 'agent', intention, explanation, confidence, params });
  const effects = [
    mk('reverb', cloud || melancholic ? 'espace émotionnel large mais voix lisible' : 'profondeur contrôlée',
      'Pré-delay pour séparer l’attaque, decay selon mood, graves filtrés pour garder 808 propre.',
      { mix: round2(clamp((cloud ? 0.34 : melancholic ? 0.28 : drill ? 0.16 : 0.22) + tasteBoost)), decaySec: cloud ? 3.4 : melancholic ? 2.8 : 1.7, preDelayMs: live ? 18 : 32, lowCutHz: 180, highCutHz: cloud ? 9000 : 6500 }),
    mk('delay', 'réponses rythmiques synchronisées au BPM',
      'Dotted eighth pour mouvement mélodique, feedback borné et ducking pour ne pas masquer la voix.',
      { mix: round2(clamp((cloud ? 0.24 : 0.16) + tasteBoost / 2)), timeMs: Math.round(beatMs * 0.75), division: 'croche pointée', feedback: cloud ? 0.42 : 0.3, duckingDb: -5, lowCutHz: 220 }),
    mk('chorus', cloud ? 'largeur rêveuse' : 'légère vie stéréo',
      'Modulation lente, seulement sur mélodie/pad, jamais sur 808 mono.',
      { mix: cloud ? 0.22 : 0.1, rateHz: 0.28, depth: cloud ? 0.42 : 0.22, target: 'mélodie/pad' }),
    mk('saturation', drill ? 'grit contrôlé drums/808' : 'chaleur signature',
      'Oversampling côté BeatCrew si disponible, drive faible pour éviter aliasing et fatigue.',
      { drive: drill ? 0.34 : 0.22, mix: 0.28, oversampling: '2x si disponible', target: 'drums/basse/mélodie' }),
    mk('compression', 'glue sans écraser la dynamique',
      'Attaque assez lente pour garder transitoires, release liée au tempo, sidechain kick sur basse.',
      { thresholdDb: -14, ratio: 2.5, attackMs: 18, releaseMs: Math.round(beatMs / 2), sidechain: 'kick → 808/basse' }),
    mk('eq', 'clarté et espace voix',
      'Nettoyage graves hors basse, présence douce, éviter accumulation 250–400 Hz.',
      { lowCutHz: 28, mudCutDb: -2.2, presenceDb: brief.energy > 0.7 ? 1.4 : 0.8, airDb: cloud ? 1.6 : 0.7 }),
    mk('filter', 'mouvements d’arrangement',
      'Low-pass intro/pont, ouverture refrain, automation réversible.',
      { introCutoffHz: 900, refrainCutoffHz: 16000, resonance: 0.7, automation: 'intro fermé → refrain ouvert' }),
    mk('stereoWidth', live ? 'large mais mono-compatible' : 'largeur signature',
      'Graves mono, mélodie/pad larges, contrôle corrélation MixCheck.',
      { width: live ? 0.72 : 0.92, monoBelowHz: 140, correlationTarget: '> 0.35' }),
  ];
  return {
    scope: 'projet', track: 'master + pistes mélodie/drums/basse', mode: 'auto', effects,
    crewLinkPayload: {
      kind: 'effect-plan', version: 1, bpm, mode: 'auto',
      effects: effects.map((e) => ({ name: e.name, mode: e.mode, locked: e.locked, params: e.params, intention: e.intention })),
      manualOverridePolicy: 'tout paramètre verrouillé ou manuel ne doit jamais être écrasé par les agents',
    },
  };
}

export function applyEffectOverrides(
  plan: EffectPlan,
  overrides: Partial<Record<EffectName, { mode?: EffectMode; locked?: boolean; params?: Record<string, number | string | boolean> }>>,
  scope: EffectPlan['scope'] = plan.scope,
  track = plan.track,
): EffectPlan {
  const effects = plan.effects.map((effect) => {
    const override = overrides[effect.name];
    if (!override) return effect;
    return {
      ...effect,
      mode: override.mode ?? 'manuel',
      locked: override.locked ?? true,
      source: 'manuel' as const,
      params: { ...effect.params, ...(override.params ?? {}) },
      explanation: `${effect.explanation} Réglage manuel de Lorenzo prioritaire et verrouillé.`,
      confidence: 1,
    };
  });
  const modes = new Set(effects.map((e) => e.mode));
  const mode: EffectMode = modes.size === 1 ? effects[0]!.mode : 'assisté';
  return {
    scope, track, mode, effects,
    crewLinkPayload: {
      kind: 'effect-plan', version: 1, scope, track, mode,
      effects: effects.map((e) => ({ name: e.name, mode: e.mode, locked: e.locked, source: e.source, params: e.params, intention: e.intention })),
      manualOverridePolicy: 'tout paramètre verrouillé ou manuel ne doit jamais être écrasé par les agents',
    },
  };
}

export function mergeAutoEffects(current: EffectPlan, auto: EffectPlan): EffectPlan {
  const overrides: Partial<Record<EffectName, { mode: EffectMode; locked: boolean; params: Record<string, number | string | boolean> }>> = {};
  for (const effect of current.effects) {
    if (effect.locked || effect.mode === 'manuel') {
      overrides[effect.name] = { mode: effect.mode, locked: effect.locked, params: effect.params };
    }
  }
  return applyEffectOverrides(auto, overrides, current.scope, current.track);
}

export function learnEffectCorrection(effect: EffectName, before: Record<string, unknown>, after: Record<string, unknown>) {
  const changed = Object.keys(after).filter((key) => before[key] !== after[key]);
  return {
    effect,
    changed,
    preferenceFeatures: changed.map((key) => `${effect}:${key}:${String(after[key])}`),
    rule: `Si contexte similaire, proposer ${effect} avec ${changed.map((k) => `${k}=${String(after[k])}`).join(', ')}; ne jamais écraser un verrou manuel.`,
    confidence: changed.length ? 0.72 : 0.3,
  };
}

export interface GeneratedCandidate {
  id: string;
  bpm: number;
  musicalKey: string;
  mode: 'mineur' | 'majeur';
  chords: string[];
  chordMidi: number[][];
  voicings: string[];
  melody: { step: number; midi: number; length: number; velocity: number; centsDetune?: number; ornament?: string }[];
  blueprintId?: string;
  goodMusicScore?: number;
  /** objet deep complet : échelle cents, cycle, couches, mix, scores */
  deep?: WorldCandidate;
  bass: { step: number; midi: number; glide: boolean; length: number }[];
  drums: Record<'kick' | 'snare' | 'hat' | 'perc', { step: number; velocity: number; probability: number }[]>;
  groove: { swing: number; humanizeMs: number; density: number };
  arrangement: { section: string; bars: number; energy: number; elements: string[] }[];
  transitions: string[];
  effects: EffectPlan;
  features: string[];
  scores: { coherence: number; novelty: number; taste: number; signature: number; originality: number; total: number };
  explanations: string[];
  risks: string[];
}

const ROOT_MIDI: Record<string, number> = { Do: 60, 'Do#': 61, Ré: 62, 'Ré#': 63, Mi: 64, Fa: 65, 'Fa#': 66, Sol: 67, 'Sol#': 68, La: 69, 'La#': 70, Si: 71 };
const NOTE_NAMES = ['Do', 'Do#', 'Ré', 'Ré#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
const CHORD_TEMPLATES: Record<string, { degrees: number[]; qualities: string[]; feature: string }[]> = {
  drill: [
    { degrees: [0, 0, 5, 4], qualities: ['m', 'm', 'maj', 'maj'], feature: 'tension drill' },
    { degrees: [0, 6, 5, 4], qualities: ['m', 'maj', 'maj', 'maj'], feature: 'descente sombre' },
    { degrees: [0, 3, 6, 4], qualities: ['m', 'maj', 'maj', 'maj'], feature: 'mouvement cinématique' },
  ],
  'cloud rap': [
    { degrees: [0, 5, 2, 6], qualities: ['m9', 'maj7', 'maj7', '6'], feature: 'arpège planant' },
    { degrees: [0, 6, 3, 4], qualities: ['m9', 'maj9', 'maj7', 'm7'], feature: 'nappe rêveuse' },
    { degrees: [0, 3, 5, 6], qualities: ['m7', 'maj7', 'maj9', 'maj7'], feature: 'lumière mélancolique' },
  ],
  trap: [
    { degrees: [0, 5, 2, 6], qualities: ['m', 'maj', 'maj', 'maj'], feature: 'boucle trap mélodique' },
    { degrees: [0, 6, 5, 4], qualities: ['m', 'maj', 'maj', 'maj'], feature: 'tension efficace' },
    { degrees: [0, 3, 0, 4], qualities: ['m', 'maj', 'm', 'maj'], feature: 'réponse basse' },
  ],
  'boom bap': [
    { degrees: [0, 3, 5, 4], qualities: ['m7', 'maj7', 'maj7', 'm7'], feature: 'soul poussiéreuse' },
    { degrees: [0, 5, 3, 6], qualities: ['m9', 'maj9', 'maj7', 'maj7'], feature: 'sample jazz' },
  ],
  default: [
    { degrees: [0, 5, 2, 6], qualities: ['m', 'maj', 'maj', 'maj'], feature: 'rap mélodique' },
    { degrees: [0, 6, 3, 4], qualities: ['m7', 'maj7', 'maj7', 'maj'], feature: 'émotion nocturne' },
    { degrees: [0, 3, 5, 6], qualities: ['m9', 'maj7', 'maj9', 'maj7'], feature: 'signature mélancolique' },
    { degrees: [0, 4, 5, 3], qualities: ['m', 'maj', 'maj', 'maj'], feature: 'montée narrative' },
  ],
};

function chordName(rootMidi: number, quality: string): string {
  return `${NOTE_NAMES[((rootMidi % 12) + 12) % 12]}${quality === 'maj' ? '' : quality}`;
}

function voicing(rootMidi: number, quality: string, rng: () => number): number[] {
  const third = quality.startsWith('m') && quality !== 'maj7' && quality !== 'maj9' ? 3 : 4;
  const notes = [rootMidi - 12, rootMidi + third, rootMidi + 7];
  if (/7|9|6/.test(quality)) notes.push(rootMidi + (quality === '6' ? 9 : quality.includes('maj') ? 11 : 10));
  if (quality.includes('9')) notes.push(rootMidi + 14);
  if (rng() > 0.62) notes[1] = notes[1]! + 12;
  return [...new Set(notes)].sort((a, b) => a - b);
}

export function generateMusicCandidates(
  state: WorkspaceState,
  briefText: string,
  options: { count?: number; seed?: string } = {},
): { brief: ParsedBrief; candidates: GeneratedCandidate[]; preference: PreferenceModel } {
  const brief = parseBrief(briefText);
  const preference = learnPreferenceModel(state);
  const count = Math.min(PERFORMANCE_BUDGETS.maxGenerationCandidates, Math.max(4, options.count ?? 16));
  // Moteur musique du monde profond : blueprints paramétrés (échelle cents,
  // cycle, voicings, motif, basse, couches, tension, mix numérique) branchés
  // dans la génération THE Brain, pas de simples fiches.
  {
    const bp = blueprintForBrief(briefText);
    // Poids de goût seulement s'ils viennent d'un apprentissage réel
    // (feedback/favoris/corrections) : le profil seed Spotify seul ne
    // compte pas comme évidence.
    const tasteWeights = preference.evidence > 0 ? preference.weights : undefined;
    // Évidence externe réelle du workspace : feedbacks enregistrés et QC
    // MixCheck mesurés. Absents = champs absents, jamais inventés.
    const feedbacks = state.learning.feedback;
    const feedbackScore = feedbackScoreFromVerdicts(
      feedbacks.filter((f) => f.useful).length, feedbacks.length,
    );
    const qc = qcScoreFromRecords(state.mixChecks ?? []);
    // Références locales comparables : accords des idées et progressions
    // déjà dans le workspace (empreintes de bigrammes de racines).
    const referenceFingerprints = [
      ...state.ideas.map((idea) => chordRootFingerprint(chordRootsFromNames(idea.chords))),
      ...(state.progressions ?? []).map((r) => chordRootFingerprint(chordRootsFromNames(
        `${typeof r.data?.chords === 'string' ? r.data.chords : ''} ${r.notes} ${r.title}`,
      ))),
    ].filter((f) => f.size > 0);
    const candidates: GeneratedCandidate[] = Array.from({ length: count }, (_, index) => {
      const candidateOpts = {
        seed: `${options.seed ?? briefText}|${index}`,
        bpm: brief.bpm, energy: brief.energy, tasteWeights,
        mutation: 0.12 + (index % 5) * 0.14,
      };
      // Double passe : la similarité se mesure sur les accords réellement
      // générés, puis le même seed est rescoré avec l'évidence complète
      // (l'évidence ne change pas les notes, seulement les scores).
      const draft = generateWorldCandidate(bp, candidateOpts);
      const similarity = maxJaccardSimilarity(
        chordRootFingerprint(draft.chords.map((c) => c.notes[0] ?? draft.rootMidi)),
        referenceFingerprints,
      );
      const externalEvidence = buildExternalEvidence({
        ...(feedbackScore !== undefined ? {
          feedback: {
            score: feedbackScore,
            source: `${feedbacks.length} feedback(s) CrewOS (${feedbacks.filter((f) => f.useful).length} utiles)`,
          },
        } : {}),
        ...(qc ? {
          qc: { score: qc.score, source: `${qc.count} MixCheck(s) mesuré(s) CrewOS` },
        } : {}),
        ...(similarity ? {
          similarity: {
            score: similarity.similarity,
            source: `accords comparés à ${similarity.compared} idée(s)/progression(s) locale(s)`,
          },
        } : {}),
      });
      const w = generateWorldCandidate(bp, { ...candidateOpts, externalEvidence });
      const effects = planEffects(brief, w.bpm, preference);
      const byName = Object.fromEntries(effects.effects.map((e) => [e.name, e]));
      if (byName.reverb) byName.reverb.params = { ...byName.reverb.params, mix: w.mix.reverbMix, decaySec: w.mix.reverbDecaySec, preDelayMs: w.mix.preDelayMs };
      if (byName.delay) byName.delay.params = { ...byName.delay.params, mix: w.mix.delayMix, feedback: w.mix.delayFeedback, timeMs: Math.round(60000 / w.bpm * w.mix.delayDivision) };
      if (byName.saturation) byName.saturation.params = { ...byName.saturation.params, drive: w.mix.saturationDrive };
      if (byName.compression) byName.compression.params = { ...byName.compression.params, ...w.mix.compression };
      if (byName.stereoWidth) byName.stereoWidth.params = { ...byName.stereoWidth.params, width: w.mix.width, monoBelowHz: w.mix.monoBelowHz };
      const audit = auditGoodMusic(w, { intention: briefText, feedbackCount: state.learning.feedback.length });
      const merge = (...roles: string[]) => roles.flatMap((r) => (w.drums[r] ?? []).map((h) => ({ step: h.step, velocity: h.velocity, probability: h.probability })));
      return {
        id: `candidate-${index + 1}`, bpm: w.bpm,
        musicalKey: brief.musicalKey ?? `${NOTE_NAMES[((w.rootMidi % 12) + 12) % 12]} ${brief.mode ?? 'mineur'}`,
        mode: brief.mode ?? 'mineur',
        chords: w.chords.map((c) => `${NOTE_NAMES[((c.notes[0]! % 12) + 12) % 12]}${c.quality === 'maj' || c.quality === 'drone' ? '' : c.quality}`),
        chordMidi: w.chords.map((c) => c.notes),
        voicings: w.chords.map((c) => c.notes.map((n) => NOTE_NAMES[((n % 12) + 12) % 12]).join('-')),
        melody: w.melody, bass: w.bass,
        drums: { kick: merge('kick', 'bassDrum'), snare: merge('snare'), hat: merge('hat'), perc: merge('perc', 'clave', 'shaker') },
        groove: { swing: bp.rhythm.swing, humanizeMs: bp.rhythm.humanizeMs, density: round2(w.melody.length / Math.max(1, bp.rhythm.cycleSteps * 4)) },
        arrangement: w.arrangement.map((s) => ({ section: s.name, bars: s.bars, energy: s.tension, elements: s.elements })),
        transitions: w.arrangement.map((s) => s.transitionIn),
        effects, features: [...brief.genres, ...brief.moods, ...w.features],
        scores: { coherence: w.scores.coherence, novelty: w.scores.novelty, taste: w.scores.taste, signature: audit.score, originality: w.scores.originality, total: round2(w.scores.total * 0.75 + audit.score * 0.25) },
        explanations: [...w.explanations, `bonne musique ${audit.score} — faibles : ${audit.weak.slice(0, 3).map((d) => d.label).join(', ') || 'aucun'}`],
        risks: w.risks, blueprintId: bp.id, goodMusicScore: audit.score, deep: w,
      };
    }).sort((a, b) => b.scores.total - a.scores.total);
    return { brief, candidates, preference };
  }
  const genreKey = brief.subgenres.find((g) => CHORD_TEMPLATES[g]) ?? 'default';
  const templates = CHORD_TEMPLATES[genreKey] ?? CHORD_TEMPLATES.default!;
  const historyText = [
    ...state.ideas.map((i) => `${i.title} ${i.chords} ${i.mood}`),
    ...(state.progressions ?? []).map((r) => `${r.title} ${r.notes}`),
    ...(state.melodies ?? []).map((r) => `${r.title} ${r.notes}`),
  ].join(' ');
  const candidates: GeneratedCandidate[] = [];

  for (let index = 0; index < count; index++) {
    const rng = seededRng(`${options.seed ?? briefText}|${index}|${state.learning.feedback.length}`);
    const template = templates[Math.floor(rng() * templates.length)]!;
    const rootName = brief.musicalKey?.replace(/ (mineur|majeur)$/, '') ?? (rng() > 0.45 ? 'La' : rng() > 0.5 ? 'Ré' : 'Fa');
    const mode = brief.mode ?? 'mineur';
    const rootMidi = ROOT_MIDI[rootName] ?? 69;
    const scale = mode === 'mineur' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
    const genreRule = GENRE_RULES.find((g) => g.genre === (brief.subgenres[0] ?? brief.genres[0]));
    const bpm = brief.bpm ?? Math.round((genreRule?.bpm[0] ?? 125) + rng() * ((genreRule?.bpm[1] ?? 145) - (genreRule?.bpm[0] ?? 125)));
    const chords: string[] = [];
    const chordMidi: number[][] = [];
    for (let bar = 0; bar < 4; bar++) {
      const degree = template.degrees[bar]!;
      const quality = template.qualities[bar]!;
      const chordRoot = rootMidi + scale[degree % 7]!;
      chords.push(chordName(chordRoot, quality));
      chordMidi.push(voicing(chordRoot, quality, rng));
    }

    const density = clamp(0.28 + brief.energy * 0.48 + (rng() - 0.5) * 0.16, 0.18, 0.88);
    const melody: GeneratedCandidate['melody'] = [];
    let degreeCursor = Math.floor(rng() * 7);
    for (let step = 0; step < 64; step += rng() > 0.72 ? 1 : 2) {
      if (rng() > density) continue;
      const bar = Math.floor(step / 16);
      const chordTones = chordMidi[bar]!.map((n) => n + 12);
      const move = [-2, -1, -1, 0, 1, 1, 2, 3][Math.floor(rng() * 8)]!;
      degreeCursor = Math.max(0, Math.min(13, degreeCursor + move));
      const scaleNote = rootMidi + 12 + scale[degreeCursor % 7]! + Math.floor(degreeCursor / 7) * 12;
      const midi = rng() > 0.42 ? chordTones[Math.floor(rng() * chordTones.length)]! : scaleNote;
      melody.push({ step, midi, length: rng() > 0.7 ? 4 : 2, velocity: Math.round(62 + rng() * 42) });
    }

    const bass: GeneratedCandidate['bass'] = [];
    for (let bar = 0; bar < 4; bar++) {
      const chordRoot = rootMidi + scale[template.degrees[bar]! % 7]! - 24;
      const pattern = genreKey === 'drill' ? [0, 6, 10, 14] : genreKey === 'boom bap' ? [0, 7, 10] : [0, 8, 11, 14];
      for (const offset of pattern) {
        if (rng() < 0.14) continue;
        bass.push({
          step: bar * 16 + offset,
          midi: chordRoot + (rng() > 0.82 ? 7 : 0),
          glide: genreKey === 'drill' ? rng() > 0.35 : rng() > 0.78,
          length: offset === 14 ? 2 : 4,
        });
      }
    }

    const drumHit = (steps: number[], baseVelocity: number, jitter = 0.12) => steps
      .filter(() => rng() > jitter)
      .map((step) => ({ step, velocity: Math.round(baseVelocity * (0.82 + rng() * 0.28)), probability: round2(clamp(0.72 + rng() * 0.28)) }));
    const kickSteps = genreKey === 'drill' ? [0, 7, 10, 16, 22, 26, 32, 39, 42, 48, 54, 58]
      : genreKey === 'boom bap' ? [0, 10, 16, 26, 32, 42, 48, 58]
      : [0, 10, 16, 26, 32, 42, 48, 58];
    const hatSteps = Array.from({ length: 64 }, (_, i) => i).filter((i) => i % 2 === 0 || rng() > 0.72);
    const drums: GeneratedCandidate['drums'] = {
      kick: drumHit(kickSteps, 112, 0.04),
      snare: drumHit([4, 12, 20, 28, 36, 44, 52, 60], 104, 0.02),
      hat: drumHit(hatSteps, 58 + brief.energy * 28, 0.08),
      perc: drumHit([3, 11, 19, 27, 35, 43, 51, 59].filter(() => rng() > 0.35), 52, 0.18),
    };
    const arrangement = [
      { section: 'intro', bars: 4, energy: clamp(brief.energy * 0.45), elements: ['pad/arpège', 'texture', 'kick filtré'] },
      { section: 'couplet', bars: 8, energy: clamp(brief.energy * 0.78), elements: ['drums', '808', 'mélodie espacée'] },
      { section: 'refrain', bars: 8, energy: clamp(brief.energy), elements: ['drums pleins', 'basse', 'mélodie principale', 'contre-mélodie'] },
      { section: 'pont', bars: 4, energy: clamp(brief.energy * 0.5), elements: ['accords', 'percussions légères', 'silence rythmique'] },
      { section: 'outro', bars: 4, energy: clamp(brief.energy * 0.38), elements: ['pad', 'mélodie fragmentée', 'queue reverb'] },
    ];
    const features = [
      ...brief.genres, ...brief.moods, template.feature,
      brief.energy > 0.72 ? 'banger' : brief.energy < 0.45 ? 'calme' : 'mélodique',
      genreKey === 'drill' ? '808 glissante' : '808 accordée',
      brief.instruments.includes('pad') || brief.moods.includes('mélancolique') ? 'pad mélancolique' : 'mélodie simple',
      density > 0.62 ? 'arrangement dense' : 'arrangement épuré',
    ];
    const taste = preference.explain(features, brief);
    const chordToneRatio = melody.length
      ? melody.filter((n) => chordMidi[Math.floor(n.step / 16)]!.some((c) => c % 12 === n.midi % 12)).length / melody.length
      : 0.5;
    const coherence = clamp(0.48 + chordToneRatio * 0.34 + (brief.bpm ? 0.08 : 0) + (brief.musicalKey ? 0.06 : 0) - Math.abs(density - (0.3 + brief.energy * 0.45)) * 0.25);
    const novelty = clamp(0.42 + (1 - cosine(hashEmbedding(chords.join(' ')), hashEmbedding(historyText || 'aucun historique'))) * 0.34 + rng() * 0.18);
    const tasteScore = clamp(0.5 + taste.score / 5);
    const signature = clamp(0.45 + (features.includes('pad mélancolique') ? 0.16 : 0) + (brief.genres.includes('rap français') ? 0.12 : 0) + tasteScore * 0.2);
    const originality = clamp(0.58 + novelty * 0.28 - (brief.references.length ? 0.08 : 0));
    const total = coherence * 0.3 + novelty * 0.16 + tasteScore * 0.24 + signature * 0.16 + originality * 0.14;
    candidates.push({
      id: `candidate-${index + 1}`, bpm, musicalKey: `${rootName} ${mode}`, mode,
      chords, chordMidi,
      voicings: chordMidi.map((notes) => notes.map((n) => NOTE_NAMES[((n % 12) + 12) % 12]).join('-')),
      melody, bass, drums,
      groove: { swing: round2(genreKey === 'boom bap' ? 0.56 + rng() * 0.08 : 0.5 + rng() * 0.045), humanizeMs: Math.round(4 + rng() * 10), density: round2(density) },
      arrangement,
      transitions: ['silence 1/2 temps avant refrain', 'riser filtré + reverse cymbal', 'drop drums pont puis retour 808'],
      effects: planEffects(brief, bpm, preference),
      features,
      scores: {
        coherence: round2(coherence), novelty: round2(novelty), taste: round2(tasteScore),
        signature: round2(signature), originality: round2(originality), total: round2(total),
      },
      explanations: [
        `${template.feature}, densité ${round2(density)} adaptée à énergie ${brief.energy}`,
        ...taste.reasons,
        `notes mélodiques sur accords : ${Math.round(chordToneRatio * 100)}%`,
      ],
      risks: [
        ...(brief.references.length ? ['référence artiste : garder seulement les traits abstraits'] : []),
        ...(density > 0.72 ? ['densité élevée : vérifier espace voix'] : []),
        ...(originality < 0.62 ? ['originalité à renforcer par variation rythmique/timbre'] : []),
      ],
    });
  }
  return { brief, candidates: candidates.sort((a, b) => b.scores.total - a.scores.total), preference };
}

/* ------------------------------------------------------------------ */
/* RAG mémoire/graphe/audio/patterns, index incrémental persistant     */
/* ------------------------------------------------------------------ */

export interface IndexedDoc {
  id: string;
  title: string;
  text: string;
  updatedAt: number;
  kind?: string;
  source?: string;
  features?: Record<string, string | number | boolean | undefined>;
  links?: string[];
}
export interface LexicalIndex {
  docs: Map<string, IndexedDoc>;
  df: Map<string, number>;
  hashes: Map<string, string>;
  checkpoint: number;
  builtAt: number;
}

export function buildLexicalIndex(docs: IndexedDoc[]): LexicalIndex {
  const index: LexicalIndex = { docs: new Map(), df: new Map(), hashes: new Map(), checkpoint: 0, builtAt: Date.now() };
  for (const doc of docs.slice(0, PERFORMANCE_BUDGETS.maxIndexedDocsInMemory)) addToIndex(index, doc);
  return index;
}

export function addToIndex(index: LexicalIndex, doc: IndexedDoc): LexicalIndex {
  const contentHash = hashString(`${doc.title}\n${doc.text}`).toString(16);
  const duplicateId = index.hashes.get(contentHash);
  if (duplicateId && duplicateId !== doc.id) return index;
  const previous = index.docs.get(doc.id);
  if (previous) {
    index.hashes.delete(hashString(`${previous.title}\n${previous.text}`).toString(16));
    for (const token of new Set(expandTokens(`${previous.title} ${previous.text}`))) {
      index.df.set(token, Math.max(0, (index.df.get(token) ?? 1) - 1));
    }
  }
  index.docs.set(doc.id, doc);
  index.hashes.set(contentHash, doc.id);
  index.checkpoint = Math.max(index.checkpoint, doc.updatedAt);
  for (const token of new Set(expandTokens(`${doc.title} ${doc.text}`))) {
    index.df.set(token, (index.df.get(token) ?? 0) + 1);
  }
  return index;
}

export function serializeIndex(index: LexicalIndex): string {
  return JSON.stringify({ version: 2, checkpoint: index.checkpoint, builtAt: index.builtAt, docs: [...index.docs.values()] });
}

export function deserializeIndex(serialized: string): LexicalIndex {
  try {
    const parsed = JSON.parse(serialized) as { docs?: IndexedDoc[]; checkpoint?: number };
    const index = buildLexicalIndex(Array.isArray(parsed.docs) ? parsed.docs : []);
    index.checkpoint = Math.max(index.checkpoint, parsed.checkpoint ?? 0);
    return index;
  } catch {
    return buildLexicalIndex([]);
  }
}

export function updateIndexIncremental(index: LexicalIndex, docs: IndexedDoc[]) {
  const changed = docs.filter((doc) => {
    const previous = index.docs.get(doc.id);
    return !previous || previous.updatedAt < doc.updatedAt;
  });
  for (const doc of changed) addToIndex(index, doc);
  return { index, changed: changed.length, checkpoint: index.checkpoint, total: index.docs.size };
}

export function searchLexical(index: LexicalIndex, query: string, limit = 10) {
  const queryTokens = tokenize(query);
  const expanded = expandTokens(query);
  const total = Math.max(1, index.docs.size);
  const base = [...index.docs.values()].map((doc) => {
    const words = expandTokens(`${doc.title} ${doc.text}`);
    const counts = new Map<string, number>();
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
    const matched: string[] = [];
    const synonymMatched: string[] = [];
    let score = 0;
    for (const token of expanded) {
      const tf = (counts.get(token) ?? 0) / Math.max(1, words.length);
      if (!tf) continue;
      const idf = Math.log(1 + total / (1 + (index.df.get(token) ?? 0)));
      const direct = queryTokens.includes(token);
      score += tf * idf * (direct ? 120 : 42) + (normalizeText(doc.title).includes(token) ? (direct ? 2.4 : 0.8) : 0);
      (direct ? matched : synonymMatched).push(token);
    }
    const vector = cosine(hashEmbedding(query), hashEmbedding(`${doc.title} ${doc.text}`));
    score += Math.max(0, vector) * 1.6;
    return { doc, score, matched, synonymMatched, vector: round2(vector), graphBoost: 0, explanation: '' };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score);
  const topIds = new Set(base.slice(0, Math.max(3, limit)).map((r) => r.doc.id));
  for (const result of base) {
    const linkedFromTop = base.slice(0, 5).some((top) => top.doc.links?.includes(result.doc.id));
    if (linkedFromTop && !topIds.has(result.doc.id)) result.graphBoost = 0.65;
    result.score += result.graphBoost;
    result.explanation = [
      result.matched.length ? `termes ${result.matched.slice(0, 4).join(', ')}` : '',
      result.synonymMatched.length ? `synonymes ${[...new Set(result.synonymMatched)].slice(0, 4).join(', ')}` : '',
      result.graphBoost ? 'relié à un résultat fort dans le graphe' : '',
      result.doc.source ? `source ${result.doc.source}` : '',
    ].filter(Boolean).join(' · ');
  }
  return base.sort((a, b) => b.score - a.score).slice(0, limit);
}

export function hashEmbedding(text: string, dim = PERFORMANCE_BUDGETS.embeddingDim): number[] {
  const vector = new Array<number>(dim).fill(0);
  const tokens = expandTokens(text);
  for (let i = 0; i < tokens.length; i++) {
    const grams = [tokens[i]!, i + 1 < tokens.length ? `${tokens[i]}_${tokens[i + 1]}` : ''];
    for (const gram of grams) {
      if (!gram) continue;
      const hash = hashString(gram);
      const idx = hash % dim;
      vector[idx] = (vector[idx] ?? 0) + ((hash & 1) === 0 ? 1 : -1) * (gram.includes('_') ? 0.55 : 1);
    }
  }
  const norm = Math.sqrt(vector.reduce((a, v) => a + v * v, 0)) || 1;
  return vector.map((v) => v / norm);
}

export function cosine(a: number[], b: number[]): number {
  return a.reduce((acc, v, i) => acc + v * (b[i] ?? 0), 0);
}

export class TinyNaiveBayes {
  private labelCounts = new Map<string, number>();
  private tokenCounts = new Map<string, Map<string, number>>();
  private vocabulary = new Set<string>();
  train(text: string, label: string): void {
    this.labelCounts.set(label, (this.labelCounts.get(label) ?? 0) + 1);
    const counts = this.tokenCounts.get(label) ?? new Map<string, number>();
    for (const token of expandTokens(text)) {
      this.vocabulary.add(token);
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }
    this.tokenCounts.set(label, counts);
  }
  predict(text: string): { label: string; confidence: number } {
    const tokens = expandTokens(text);
    const total = [...this.labelCounts.values()].reduce((a, v) => a + v, 0) || 1;
    const scores: { label: string; score: number }[] = [];
    for (const [label, count] of this.labelCounts) {
      const counts = this.tokenCounts.get(label) ?? new Map();
      const denom = [...counts.values()].reduce((a, v) => a + v, 0) + this.vocabulary.size;
      let score = Math.log(count / total);
      for (const token of tokens) score += Math.log(((counts.get(token) ?? 0) + 1) / denom);
      scores.push({ label, score });
    }
    if (!scores.length) return { label: 'inconnu', confidence: 0 };
    const max = Math.max(...scores.map((s) => s.score));
    const sum = scores.reduce((a, s) => a + Math.exp(s.score - max), 0) || 1;
    const best = scores.sort((a, b) => b.score - a.score)[0]!;
    return { label: best.label, confidence: Math.exp(best.score - max) / sum };
  }
}

const MODULE_COLLECTIONS: ModuleCollection[] = [
  'mixChecks','grooves','fieldRecordings','rights','livePads','stems','collab','listings','snapshots','kits','progressions','chops','midiPatterns','promoClips','battles','patches','references','hearingSessions','plugins','jamSessions','basses','arrangements','transitions','searches','models','backups','melodies','textures','vinyl','repairs','covers','metadata','genres','agentMissions','lanSync','dawExports','midiMappings','nativeProfiles','audioModels','automations','realtimeRooms','syncPitches','voiceCommands','liveSets','sdkModules','spotifyImports','resourceHunts','signatures','originalityChecks','controlSurfaces','career','audience','visuals','renderJobs','bandmates','listeningWorlds','legacyArchives','controllers','openCrew',
];

export function workspaceDocs(state: WorkspaceState): IndexedDoc[] {
  const relationLinks = new Map<string, string[]>();
  for (const relation of state.relations) {
    relationLinks.set(relation.from.id, [...(relationLinks.get(relation.from.id) ?? []), relation.to.id]);
    relationLinks.set(relation.to.id, [...(relationLinks.get(relation.to.id) ?? []), relation.from.id]);
  }
  const docs: IndexedDoc[] = [
    ...state.samples.map((s) => ({
      id: s.id, title: s.name, kind: 'sample', source: 'SampleVault', updatedAt: s.updatedAt,
      text: `${s.type} ${s.tags.join(' ')} bpm ${s.bpm ?? ''} tonalite ${s.musicalKey ?? ''} duree ${s.durationSec} niveau ${s.levelDb ?? ''} ${s.favorite ? 'favori' : ''}`,
      features: { bpm: s.bpm, musicalKey: s.musicalKey, type: s.type, durationSec: s.durationSec, levelDb: s.levelDb, favorite: s.favorite },
      links: relationLinks.get(s.id) ?? [],
    })),
    ...state.ideas.map((i) => ({
      id: i.id, title: i.title, kind: 'idea', source: 'IdeaCatcher', updatedAt: i.updatedAt,
      text: `${i.description} ${i.mood} ${i.chords} bpm ${i.bpm ?? ''} ${i.musicalKey} ${i.status}`,
      features: { bpm: i.bpm, musicalKey: i.musicalKey, mood: i.mood, status: i.status },
      links: [...i.sampleIds, ...(relationLinks.get(i.id) ?? [])],
    })),
    ...state.notes.map((n) => ({
      id: n.id, title: n.title, kind: 'note', source: 'MindCrew', updatedAt: n.updatedAt,
      text: `${n.body} ${n.tags.join(' ')}`, links: relationLinks.get(n.id) ?? [],
    })),
    ...state.releases.map((r) => ({
      id: r.id, title: r.title, kind: 'release', source: 'ReleaseDeck', updatedAt: r.updatedAt,
      text: `${r.artist} ${r.status} ${r.platforms.join(' ')} ${r.checklist.map((c) => c.label).join(' ')}`,
      links: [...(r.ideaId ? [r.ideaId] : []), ...(relationLinks.get(r.id) ?? [])],
    })),
    ...state.tasks.map((t) => ({
      id: t.id, title: t.prompt.slice(0, 90), kind: 'task', source: 'AgentHub', updatedAt: t.updatedAt,
      text: `${t.prompt} ${t.output} ${t.engineLabel ?? t.engine}`,
      links: [...t.context.map((c) => c.id), ...(relationLinks.get(t.id) ?? [])],
    })),
  ];
  for (const collection of MODULE_COLLECTIONS) {
    for (const record of state[collection] ?? []) {
      if (collection === 'snapshots' || collection === 'backups') continue;
      docs.push({
        id: record.id, title: record.title, kind: collection, source: collection, updatedAt: record.updatedAt,
        text: `${record.status} ${record.notes} ${record.tags.join(' ')} ${JSON.stringify(record.data).slice(0, 900)}`,
        links: [...record.linkedIds, ...(relationLinks.get(record.id) ?? [])],
      });
    }
  }
  for (const [tag, weight] of Object.entries(state.learning.taste)) {
    docs.push({ id: `taste-${normalizeText(tag)}`, title: tag, kind: 'taste', source: 'Profil de goût', text: `${tag} poids ${weight}`, updatedAt: 0 });
  }
  return docs;
}

export function searchWorkspaceIntel(state: WorkspaceState, query: string, limit = 10) {
  const brief = parseBrief(query);
  const index = buildLexicalIndex(workspaceDocs(state));
  const enrichedQuery = `${query} ${brief.genres.join(' ')} ${brief.moods.join(' ')} ${brief.instruments.join(' ')}`;
  return searchLexical(index, enrichedQuery, limit).map((result) => {
    let featureBoost = 0;
    const features = result.doc.features ?? {};
    if (brief.bpm && typeof features.bpm === 'number') featureBoost += Math.max(0, 1.4 - Math.abs(features.bpm - brief.bpm) / 18);
    if (brief.musicalKey && features.musicalKey === brief.musicalKey) featureBoost += 1.2;
    if (features.favorite) featureBoost += 0.45;
    return { ...result, score: round2(result.score + featureBoost), featureBoost: round2(featureBoost) };
  }).sort((a, b) => b.score - a.score);
}

export function personalStats(state: WorkspaceState) {
  const taste = Object.entries(state.learning.taste).sort((a, b) => b[1] - a[1]);
  const sampleTypes = new Map<string, number>();
  for (const sample of state.samples) sampleTypes.set(sample.type, (sampleTypes.get(sample.type) ?? 0) + 1);
  const preference = learnPreferenceModel(state);
  return {
    topTaste: taste.slice(0, 8),
    seedArtists: Object.entries(SEED_TASTE_PROFILE.artists).slice(0, 5),
    sampleTypes: [...sampleTypes.entries()].sort((a, b) => b[1] - a[1]),
    feedbackUsefulRate: state.learning.feedback.length
      ? state.learning.feedback.filter((f) => f.useful).length / state.learning.feedback.length : null,
    corrections: state.learning.corrections.length,
    battles: (state.battles ?? []).length,
    preferenceEvidence: preference.evidence,
    preferenceUncertainty: preference.uncertainty,
  };
}

/* ------------------------------------------------------------------ */
/* Planificateur intelligent valeur/coût/risque                        */
/* ------------------------------------------------------------------ */

export interface IntelligentPlanStep {
  id: string;
  title: string;
  module: string;
  collection?: ModuleCollection;
  tool: string;
  dependsOn: string[];
  value: number;
  cost: number;
  risk: number;
  score: number;
  approvalRequired: boolean;
  verification: string;
  fallback: string;
}

export interface IntelligentPlan {
  brief: ParsedBrief;
  objective: string;
  steps: IntelligentPlanStep[];
  critiqueChecks: string[];
  iterationPolicy: { maxIterations: number; stopWhen: string[]; escalateWhen: string[] };
  estimated: { localMs: number; cloudCalls: number; batteryCost: 'faible' | 'moyen' | 'élevé' };
  confidence: number;
  explanations: string[];
}

export function planIntelligentMission(
  state: WorkspaceState,
  goal: string,
  context: { batteryLevel?: number | null; charging?: boolean | null; thermal?: string; cloudBudget?: number; quality?: 'éco' | 'équilibré' | 'max' } = {},
): IntelligentPlan {
  const brief = parseBrief(goal);
  const preference = learnPreferenceModel(state);
  const hasRightsGap = (state.rights ?? []).length === 0 || brief.objectives.some((o) => ['release', 'store', 'sync'].includes(o));
  const hasSamples = state.samples.length > 0;
  const lowEnergy = (context.batteryLevel !== null && context.batteryLevel !== undefined && context.batteryLevel < 0.2 && !context.charging) || context.thermal === 'chaud';
  const raw: Omit<IntelligentPlanStep, 'score'>[] = [
    { id: 'understand', title: 'Comprendre brief, contraintes et négations', module: 'modellab', tool: 'parse-brief', dependsOn: [], value: 0.96, cost: 0.08, risk: 0.05, approvalRequired: false, verification: 'confiance brief et ambiguïtés listées', fallback: 'question A/B ciblée' },
    { id: 'retrieve', title: 'Récupérer mémoire, samples et patterns pertinents', module: 'smartsearch', collection: 'searches', tool: 'rag-search', dependsOn: ['understand'], value: hasSamples ? 0.9 : 0.72, cost: 0.16, risk: 0.08, approvalRequired: false, verification: 'sources et explications RAG', fallback: 'ressources libres en quarantaine' },
    { id: 'generate', title: 'Générer et classer variantes musicales', module: 'chordforge', collection: 'progressions', tool: 'generate-candidates', dependsOn: ['retrieve'], value: 0.94, cost: lowEnergy ? 0.28 : 0.38, risk: 0.18, approvalRequired: false, verification: 'scores cohérence/nouveauté/goût/originalité', fallback: 'réduire candidats et densité' },
    { id: 'kit', title: 'Kit drums et groove adaptés', module: 'drumlab', collection: 'kits', tool: 'kit', dependsOn: ['generate'], value: 0.86, cost: 0.24, risk: 0.14, approvalRequired: false, verification: 'kick/808, swing, densité', fallback: 'kit signature simple' },
    { id: 'bass', title: 'Basse/808 accordée et réponses au kick', module: 'basslab', collection: 'basses', tool: 'bass', dependsOn: ['generate', 'kit'], value: 0.88, cost: 0.22, risk: 0.16, approvalRequired: false, verification: 'tonique, glide, mono, sidechain', fallback: 'basse courte tonique' },
    { id: 'arrange', title: 'Arrangement, transitions et espace voix', module: 'arrangementmap', collection: 'arrangements', tool: 'arrangement', dependsOn: ['generate'], value: 0.84, cost: 0.2, risk: 0.15, approvalRequired: false, verification: 'énergie par section et objectif', fallback: 'structure intro/couplet/refrain/outro' },
    { id: 'critique', title: 'Critique agents : goût, originalité, cohérence', module: 'versionbattle', collection: 'battles', tool: 'critique', dependsOn: ['kit', 'bass', 'arrange'], value: 0.92, cost: 0.18, risk: 0.1, approvalRequired: false, verification: 'seuils scores et risques explicites', fallback: 'question A/B Lorenzo' },
    { id: 'effects', title: 'Effets auto reverb/delay/saturation avec verrous manuels', module: 'patchvault', collection: 'patches', tool: 'effects', dependsOn: ['critique'], value: 0.9, cost: 0.16, risk: 0.14, approvalRequired: false, verification: 'intentions, paramètres, modes Auto/Assisté/Manuel et payload CrewLink', fallback: 'preset signature prudent' },
    { id: 'mixqc', title: 'Mix/QC local et itération bornée', module: 'mixcheck', collection: 'mixChecks', tool: 'mixcheck', dependsOn: ['effects'], value: 0.9, cost: lowEnergy ? 0.3 : 0.42, risk: 0.2, approvalRequired: false, verification: 'peak/corrélation/crest/headroom approximatifs', fallback: 'QC métadonnées seulement' },
    { id: 'rights', title: 'Droits, licences et originalité', module: 'rightsledger', collection: 'rights', tool: 'rights', dependsOn: ['retrieve', 'critique'], value: hasRightsGap ? 0.95 : 0.72, cost: 0.14, risk: 0.34, approvalRequired: false, verification: 'licences claires, splits, provenance', fallback: 'bloquer publication et demander preuve' },
    { id: 'pack', title: 'Pack brouillon prêt selon objectif', module: brief.objectives.includes('store') ? 'beatstore' : brief.objectives.includes('sync') ? 'synclicensing' : brief.objectives.includes('live') ? 'livemode' : 'releasedeck', collection: brief.objectives.includes('store') ? 'listings' : brief.objectives.includes('sync') ? 'syncPitches' : brief.objectives.includes('live') ? 'liveSets' : 'metadata', tool: 'pack', dependsOn: ['mixqc', 'rights'], value: 0.9, cost: 0.18, risk: 0.22, approvalRequired: false, verification: 'checklist objectif complète hors action sensible', fallback: 'pack partiel avec manques listés' },
    { id: 'sensitive', title: 'Publier, vendre, contacter ou dépenser', module: 'releasedeck', tool: 'sensitive-action', dependsOn: ['pack'], value: 0.7, cost: 0.1, risk: 0.95, approvalRequired: true, verification: 'approbation explicite Lorenzo', fallback: 'rester en brouillon' },
  ];
  const steps = raw.map((step) => ({
    ...step,
    score: round2(step.value * 0.62 - step.cost * 0.18 - step.risk * 0.2 + (step.approvalRequired ? -0.25 : 0)),
  }));
  const cloudCalls = context.quality === 'max' && (context.cloudBudget ?? 0) > 0 ? 1 : 0;
  return {
    brief,
    objective: goal,
    steps,
    critiqueChecks: ['cohérence harmonique/rythmique', 'goût contextuel', 'signature sans copie', 'originalité locale', 'droits/licences', 'QC audio approximatif', 'faisabilité batterie/thermique'],
    iterationPolicy: {
      maxIterations: lowEnergy ? 1 : 3,
      stopWhen: ['score total candidat ≥ 0,78', 'QC sans risque critique', 'droits clairs', 'budget atteint'],
      escalateWhen: ['confiance brief < 0,55', 'originalité < 0,62', 'licence ambiguë', 'deux variantes quasi égales : question A/B'],
    },
    estimated: {
      localMs: Math.round(steps.reduce((a, s) => a + s.cost, 0) * (lowEnergy ? 55 : 90)),
      cloudCalls,
      batteryCost: lowEnergy ? 'faible' : context.quality === 'max' ? 'moyen' : 'faible',
    },
    confidence: round2(clamp(brief.confidence * 0.55 + (1 - preference.uncertainty) * 0.3 + (hasSamples ? 0.1 : 0))),
    explanations: [
      `Objectifs détectés : ${brief.objectives.join(', ')}`,
      `Incertitude préférences : ${preference.uncertainty} (${preference.evidence} preuves)`,
      lowEnergy ? 'Énergie faible/thermique : candidats et itérations réduits' : 'Budget local léger, cloud seulement si confiance basse et qualité max',
      'Actions sensibles toujours séparées et soumises à approbation',
    ],
  };
}

/* ------------------------------------------------------------------ */
/* Distillation cloud structurée                                       */
/* ------------------------------------------------------------------ */

export interface DistilledRule {
  condition: string;
  action: string;
  confidence: number;
  sourceQuestion: string;
}
export interface DistilledCacheEntry {
  key: string;
  question: string;
  answer: string;
  source: 'cloud gratuit distillé' | 'intégré';
  createdAt: number;
  useful: boolean;
  rules?: DistilledRule[];
  examples?: string[];
  retrievalText?: string;
  constraints?: string[];
}

export function distillCloudAnswer(question: string, answer: string, useful = true): DistilledCacheEntry {
  const key = `distilled-${hashString(`${question}\n${answer}`).toString(16)}`;
  const lines = answer.split(/\n|(?<=[.!?])\s+/).map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim()).filter((l) => l.length > 12);
  const rules: DistilledRule[] = [];
  for (const line of lines) {
    const conditional = line.match(/^(?:si|quand|lorsque)\s+(.+?)[,:]\s*(.+)$/i);
    if (conditional) {
      rules.push({ condition: conditional[1]!.trim(), action: conditional[2]!.trim(), confidence: useful ? 0.78 : 0.35, sourceQuestion: question });
    } else if (/\b(évite|evite|privilégie|privilegie|utilise|garde|réduis|reduis|augmente|vérifie|verifie|accorde|filtre)\b/i.test(line)) {
      rules.push({ condition: parseBrief(question).genres.join(' + '), action: line, confidence: useful ? 0.68 : 0.3, sourceQuestion: question });
    }
  }
  const examples = lines.filter((l) => /exemple|par exemple|type|comme/i.test(l)).slice(0, 4);
  const constraints = lines.filter((l) => /sans|jamais|toujours|maximum|minimum|licence|droit|mono|headroom/i.test(l)).slice(0, 6);
  return {
    key, question, answer: answer.slice(0, 4000), source: 'cloud gratuit distillé',
    createdAt: Date.now(), useful, rules: rules.slice(0, 12), examples, constraints,
    retrievalText: `${question} ${rules.map((r) => `${r.condition} ${r.action}`).join(' ')} ${examples.join(' ')}`,
  };
}

export function applyDistilledRules(entries: DistilledCacheEntry[], briefText: string) {
  const briefTokens = new Set(expandTokens(briefText));
  return entries.flatMap((entry) => entry.rules ?? [])
    .map((rule) => {
      const overlap = expandTokens(rule.condition).filter((t) => briefTokens.has(t)).length;
      return { rule, relevance: round2(clamp(overlap / 4) * rule.confidence) };
    })
    .filter((r) => r.relevance > 0.18)
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, 6);
}

/* ------------------------------------------------------------------ */
/* Réponse intégrée v2 + compatibilité                                 */
/* ------------------------------------------------------------------ */

export function symbolicMusicAdvice(state: WorkspaceState, brief: string) {
  const generated = generateMusicCandidates(state, brief, { count: 12 });
  const best = generated.candidates[0]!;
  return {
    bpm: best.bpm,
    key: best.musicalKey,
    chords: best.chords.join(' – '),
    drums: `kick ${best.drums.kick.length} hits, snare ${best.drums.snare.length}, hats ${best.drums.hat.length}, swing ${best.groove.swing}`,
    bass: `${best.bass.length} notes 808, ${best.bass.filter((b) => b.glide).length} glides, tonique accordée`,
    melody: `${best.melody.length} notes, densité ${best.groove.density}, voicings ${best.voicings.join(' | ')}`,
    mix: 'graves mono, headroom -6 dB avant master, référence A/B, QC peak/corrélation',
    tasteBasis: best.features.slice(0, 5),
    seedBasis: 'rap FR mélodique/mélancolique, corrigeable',
    candidate: best,
    parsedBrief: generated.brief,
  };
}

export function integratedAnswer(
  state: WorkspaceState,
  query: string,
  options: { distilled?: DistilledCacheEntry[] } = {},
) {
  const generated = generateMusicCandidates(state, query, { count: 16 });
  const best = generated.candidates[0]!;
  const sources = searchWorkspaceIntel(state, query, 6);
  const rules = applyDistilledRules(options.distilled ?? [], query);
  const heavyReasoning = /pourquoi|stratégie|plan complet|compare|optimise|code|bug|juridique|contrat/i.test(query);
  const confidence = round2(clamp(
    generated.brief.confidence * 0.42 + best.scores.total * 0.34 + (sources.length ? 0.14 : 0) + (1 - generated.preference.uncertainty) * 0.1,
  ));
  const needsCloudReinforcement = (heavyReasoning && confidence < 0.72) || generated.brief.confidence < 0.48;
  return {
    answer: [
      `Direction v2 : ${generated.brief.genres.join(' + ')}${generated.brief.moods.length ? `, ${generated.brief.moods.join('/')}` : ''}, énergie ${generated.brief.energy}.`,
      `${best.bpm} BPM, ${best.musicalKey}, accords ${best.chords.join(' – ')}.`,
      `Mélodie ${best.melody.length} notes, basse ${best.bass.length} notes, drums swing ${best.groove.swing}, densité ${best.groove.density}.`,
      `Scores : cohérence ${best.scores.coherence}, nouveauté ${best.scores.novelty}, goût ${best.scores.taste}, signature ${best.scores.signature}, originalité ${best.scores.originality}.`,
      `Effets auto : reverb mix ${best.effects.effects.find((e) => e.name === 'reverb')?.params.mix}, delay ${best.effects.effects.find((e) => e.name === 'delay')?.params.timeMs} ms; modes Auto/Assisté/Manuel et verrous manuels disponibles.`,
      rules.length ? `Règles distillées appliquées : ${rules.map((r) => r.rule.action).join(' ; ')}.` : '',
      generated.brief.avoided.length ? `Évité : ${generated.brief.avoided.join(', ')}.` : '',
    ].filter(Boolean).join(' '),
    brief: generated.brief,
    candidate: best,
    alternatives: generated.candidates.slice(1, 4),
    sources: sources.map((r) => ({ title: r.doc.title, score: round2(r.score), explanation: r.explanation, source: r.doc.source })),
    vectorSources: sources.map((r) => ({ title: r.doc.title, score: r.vector })),
    distilledRules: rules,
    confidence,
    why: [
      ...best.explanations,
      ...sources.slice(0, 3).map((s) => `${s.doc.title}: ${s.explanation}`),
      `incertitude préférences ${generated.preference.uncertainty}`,
    ],
    limits: INTELLIGENCE_LEVEL.limits,
    needsCloudReinforcement,
    cloudRecommendation: needsCloudReinforcement
      ? 'Cloud gratuit recommandé seulement pour raisonnement lourd non sensible ou ambiguïté forte; distiller ensuite la réponse utile.'
      : 'Local suffisant pour cette tâche; aucun cloud nécessaire.',
    cloudPolicy: 'IA gratuite en renfort ponctuel seulement si raisonnement lourd et données non sensibles ; résultat utile distillé en règles/exemples locaux.',
    budgets: PERFORMANCE_BUDGETS,
  };
}

export function precomputeIncremental(state: WorkspaceState, previousUpdatedAt = 0) {
  const docs = workspaceDocs(state);
  const changed = docs.filter((d) => d.updatedAt > previousUpdatedAt);
  const index = buildLexicalIndex(changed);
  return {
    totalDocs: docs.length, changedDocs: changed.length, indexedTokens: index.df.size,
    checkpoint: index.checkpoint,
    strategy: 'index incrémental persistant sérialisable, synonymes FR, graphe, déduplication hash, aucun gros modèle',
  };
}

export function measurePerformance<T>(fn: () => T, budgetMs: number = PERFORMANCE_BUDGETS.cpuMsPerInteractiveTask) {
  const start = performance.now();
  const result = fn();
  const elapsedMs = performance.now() - start;
  return { result, elapsedMs: Math.round(elapsedMs * 100) / 100, withinBudget: elapsedMs <= budgetMs, budgetMs };
}

export function runtimePlan(input: { webGpu?: boolean; wasm?: boolean; batteryLevel?: number | null; charging?: boolean | null; thermal?: string }) {
  const lowBattery = input.batteryLevel !== null && input.batteryLevel !== undefined && input.batteryLevel < 0.2 && !input.charging;
  return {
    defaultEngine: 'THE Brain intégré CrewOS : symbolique probabiliste + préférences + RAG graphe + planificateur',
    acceleration: lowBattery || input.thermal === 'chaud'
      ? 'CPU léger seulement, tâches lourdes reportées'
      : input.webGpu ? 'WebGPU optionnel avec fallback CPU' : input.wasm ? 'WebAssembly optionnel avec fallback CPU' : 'CPU intégré',
    externalModels: 'Ollama/LM Studio/Hugging Face : options avancées désactivées par défaut, jamais requises',
    cloudReinforcement: 'IA gratuite ponctuelle pour raisonnement lourd non sensible, puis distillation structurée locale',
    budgets: PERFORMANCE_BUDGETS,
  };
}

/* ------------------------------------------------------------------ */
/* Benchmarks réels intégrés                                           */
/* ------------------------------------------------------------------ */

export interface IntegratedBenchmarkCase {
  id: string;
  task: string;
  qualityProxy: number;
  latencyMs: number;
  estimatedRamMb: number;
  estimatedBattery: 'faible' | 'moyen' | 'élevé';
  passed: boolean;
  latencyBudgetOk?: boolean;
  failures: string[];
  detail: string;
}

export function runIntegratedBenchmarks(state: WorkspaceState): {
  cases: IntegratedBenchmarkCase[];
  summary: { passed: number; total: number; averageQuality: number; maxLatencyMs: number; level: string; limits: string[] };
} {
  const run = (id: string, task: string, fn: () => { quality: number; failures: string[]; detail: string }): IntegratedBenchmarkCase => {
    const measured = measurePerformance(fn, PERFORMANCE_BUDGETS.cpuMsPerBackgroundTask);
    return {
      id, task,
      qualityProxy: round2(clamp(measured.result.quality)),
      latencyMs: measured.elapsedMs,
      estimatedRamMb: Math.min(PERFORMANCE_BUDGETS.ramMbTarget, 18 + Math.round(workspaceDocs(state).length * 0.02)),
      estimatedBattery: measured.elapsedMs > 180 ? 'moyen' : 'faible',
      // passed = critères fonctionnels seuls ; la latence est une métrique
      // séparée (machine lente/CI chargée ≠ qualité dégradée).
      passed: measured.result.failures.length === 0,
      latencyBudgetOk: measured.elapsedMs <= PERFORMANCE_BUDGETS.cpuMsPerBackgroundTask,
      failures: measured.result.failures,
      detail: measured.result.detail,
    };
  };
  const cases = [
    run('brief-rap-fr', 'Comprendre brief rap FR mélancolique sans sample', () => {
      const brief = parseBrief('beat rap français mélancolique comme So La Lune, 140 BPM, La mineur, pad et 808, sans sample, pour release');
      const failures = [
        ...(brief.bpm === 140 ? [] : ['BPM']),
        ...(brief.musicalKey === 'La mineur' ? [] : ['tonalité']),
        ...(brief.avoided.includes('sample') ? [] : ['négation sample']),
        ...(brief.objectives.includes('release') ? [] : ['objectif release']),
      ];
      return { quality: brief.confidence, failures, detail: `${brief.genres.join('+')} énergie ${brief.energy}` };
    }),
    run('generation-drill', 'Générer candidats drill cohérents', () => {
      const generated = generateMusicCandidates(state, 'drill sombre 142 BPM, 808 glissante, sans piano', { count: 16 });
      const best = generated.candidates[0]!;
      const failures = [
        ...(best.bpm === 142 ? [] : ['BPM forcé']),
        ...(best.melody.length > 8 ? [] : ['mélodie trop vide']),
        ...(best.bass.some((b) => b.glide) ? [] : ['glide absent']),
        ...(best.scores.coherence >= 0.55 ? [] : ['cohérence faible']),
      ];
      return { quality: best.scores.total, failures, detail: `${best.chords.join('–')} score ${best.scores.total}` };
    }),
    run('generation-cloud', 'Générer cloud rap planant', () => {
      const generated = generateMusicCandidates(state, 'cloud rap rêveur arpège pad, 128 BPM, pour sync film', { count: 16 });
      const best = generated.candidates[0]!;
      const failures = [
        ...(generated.brief.objectives.includes('sync') ? [] : ['objectif sync']),
        ...(best.arrangement.length >= 5 ? [] : ['arrangement incomplet']),
        // Originalité honnête : sans référence mesurée elle est bornée et
        // signalée, jamais exigée haute par le benchmark lui-même.
        ...(best.deep && best.deep.evidence.length === 0
          ? (best.deep.scores.originality <= 0.65 && best.deep.risks.some((r) => /évidence externe/.test(r)) ? [] : ['originalité auto-référentielle'])
          : []),
      ];
      return { quality: best.scores.total, failures, detail: `${best.musicalKey} ${best.bpm} BPM` };
    }),
    run('choix-kit-accords-basse', 'Choisir kit/accords/basse selon goût', () => {
      const answer = integratedAnswer(state, 'trap mélodique banger mais mélancolique, pad, 808, prêt BeatStore');
      const failures = [
        ...(answer.candidate.drums.kick.length > 4 ? [] : ['kick']),
        ...(answer.candidate.chords.length === 4 ? [] : ['accords']),
        ...(answer.candidate.bass.length > 6 ? [] : ['basse']),
        ...(answer.brief.objectives.includes('store') ? [] : ['store']),
      ];
      return { quality: answer.confidence, failures, detail: answer.why.slice(0, 2).join(' · ') };
    }),
    run('recherche-sample', 'Rechercher sample/pattern avec synonymes et graphe', () => {
      const results = searchWorkspaceIntel(state, 'nappe triste nocturne 92 bpm', 5);
      const failures = results.length ? [] : ['aucun résultat mémoire'];
      return { quality: results.length ? clamp(0.55 + results[0]!.score / 8) : 0.2, failures, detail: results[0]?.explanation ?? 'aucune source' };
    }),
    run('droits', 'Planifier droits/licence avant release monétisée', () => {
      const plan = planIntelligentMission(state, 'release monétisée avec sample libre, vérifier licence et droits');
      const rights = plan.steps.find((s) => s.id === 'rights');
      const failures = [
        ...(rights && rights.value >= 0.9 ? [] : ['droits non prioritaires']),
        ...(plan.steps.find((s) => s.id === 'sensitive')?.approvalRequired ? [] : ['garde-fou publication']),
      ];
      return { quality: plan.confidence, failures, detail: plan.critiqueChecks.join(', ') };
    }),
    run('mission-autonome', 'Mission autonome complète bornée', () => {
      const plan = planIntelligentMission(state, 'créer pack rap FR mélancolique prêt à publier sans direction', { quality: 'équilibré', cloudBudget: 0 });
      const failures = [
        ...(plan.steps.length >= 10 ? [] : ['étapes insuffisantes']),
        ...(plan.estimated.cloudCalls === 0 ? [] : ['cloud non budgété']),
        ...(plan.iterationPolicy.maxIterations <= 3 ? [] : ['itérations non bornées']),
      ];
      return { quality: plan.confidence, failures, detail: `${plan.steps.length} étapes, ${plan.estimated.localMs} ms estimées` };
    }),
    run('effets-auto-manuel', 'Effets auto avec verrou manuel prioritaire', () => {
      const generated = generateMusicCandidates(state, 'cloud rap mélancolique 128 BPM reverb delay', { count: 8 });
      const auto = generated.candidates[0]!.effects;
      const manual = applyEffectOverrides(auto, { reverb: { mode: 'manuel', locked: true, params: { mix: 0.12 } } }, 'piste', 'mélodie');
      const merged = mergeAutoEffects(manual, planEffects(parseBrief('drill sombre'), 142));
      const failures = [
        ...(auto.effects.length >= 8 ? [] : ['effets incomplets']),
        ...(merged.effects.find((e) => e.name === 'reverb')?.params.mix === 0.12 ? [] : ['verrou manuel écrasé']),
        ...(merged.crewLinkPayload.kind === 'effect-plan' ? [] : ['payload CrewLink']),
      ];
      return { quality: 0.9, failures, detail: `reverb manuel ${merged.effects.find((e) => e.name === 'reverb')?.params.mix}, delay auto ${merged.effects.find((e) => e.name === 'delay')?.params.timeMs} ms` };
    }),
    run('distillation', 'Distiller réponse cloud en règles locales', () => {
      const entry = distillCloudAnswer('drill sombre', 'Si le brief est drill, accorde la 808 à la tonique. Évite les pads trop larges. Par exemple garde un espace mono pour la voix.');
      const applied = applyDistilledRules([entry], 'drill sombre 808');
      const failures = [
        ...((entry.rules?.length ?? 0) >= 2 ? [] : ['règles non extraites']),
        ...(applied.length ? [] : ['règles non récupérées']),
      ];
      return { quality: applied[0]?.relevance ?? 0.3, failures, detail: `${entry.rules?.length ?? 0} règles, ${entry.examples?.length ?? 0} exemples` };
    }),
  ];
  return {
    cases,
    summary: {
      passed: cases.filter((c) => c.passed).length,
      total: cases.length,
      averageQuality: round2(cases.reduce((a, c) => a + c.qualityProxy, 0) / cases.length),
      maxLatencyMs: Math.max(...cases.map((c) => c.latencyMs)),
      level: 'spécialiste musical intégré, mesuré sur tâches Lorenzo; pas LLM généraliste',
      limits: [...INTELLIGENCE_LEVEL.limits],
    },
  };
}
