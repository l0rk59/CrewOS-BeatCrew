// Intelligence locale renforcée, intégrée et sans modèle externe requis.
//
// Honnêteté : ce n'est pas un LLM. C'est un système musical spécialisé :
// compréhension de brief riche, grammaires probabilistes, génération
// symbolique, scoring goût/signature/originalité/QC, apprentissage
// contextuel, planificateur 12 agents avec critique/vérification et
// distillation du cloud en règles/exemples. Sur les tâches de Lorenzo, la
// spécialisation + mémoire + outils peuvent battre un modèle généraliste
// non connecté à ses projets ; sur le raisonnement général, non.

import type { AgentId } from '../agents/types';
import { CREW } from '../agents/types';
import { EMBEDDED_INTELLIGENCE_BUDGET } from './local-intelligence';
import { detectSubgenre } from '../agents/subgenres';

export interface RichBrief {
  raw: string;
  genre: string;
  mood: string;
  /** sous-genre réglable nommé (« rap » seul = rap-neutre, jamais figé) */
  subgenre?: string;
  bpm: number | null;
  key: string | null;
  mode: 'minor' | 'major' | null;
  energy: number;
  density: number;
  instruments: string[];
  avoid: string[];
  references: string[];
  structure: string[];
  constraints: string[];
  confidence: number;
  ambiguities: string[];
}

// Genres reconnus seulement si le brief les nomme : aucun défaut rap.
// L'ordre compte (afro-trap avant trap, maqâm avant génériques…).
const GENRES: Array<[string, string[]]> = [
  ['maqam', ['maqam', 'maqâm', 'maghreb', 'levant', 'bayati', 'hijaz']],
  ['raga', ['raga', 'tala', 'hindoustani', 'carnatique']],
  ['gamelan', ['gamelan', 'pelog', 'slendro']],
  ['salsa', ['salsa', 'clave', 'montuno', 'latin', 'caraibes', 'caraïbes']],
  ['flamenco', ['flamenco', 'compas', 'compás']],
  ['celtique', ['celtique', 'reel', 'jig']],
  ['balkan', ['balkan', 'aksak']],
  ['afrobeat', ['afrobeat', 'afrobeats']],
  ['amapiano', ['amapiano']],
  ['jazz', ['jazz', 'swing', 'bebop', 'bossa']],
  ['classique', ['classique', 'orchestral', 'symphonique', 'chambre']],
  ['drill', ['drill']],
  ['boom-bap', ['boom bap', 'boom-bap', 'boombap', 'old school']],
  ['afro-trap', ['afro trap', 'afro-trap', 'afrotrap']],
  ['trap', ['trap', 'rap fr', 'rap français', 'rap francais', 'rap']],
  ['house', ['house', 'techno', 'electro', 'électro']],
  ['rock', ['rock', 'metal', 'punk']],
  ['pop', ['pop']],
  ['lo-fi', ['lofi', 'lo-fi']],
];
const MOODS: Array<[string, string[]]> = [
  ['mélancolique', ['melancolique', 'mélancolique', 'triste', 'nostalgique', 'pluie']],
  ['sombre', ['sombre', 'dark', 'tendu', 'menacant', 'menaçant']],
  ['énergique', ['energique', 'énergique', 'banger', 'agressif', 'festif', 'dansant']],
  ['joyeux', ['joyeux', 'solaire', 'ete', 'été', 'lumineux']],
  ['rêveur', ['reveur', 'rêveur', 'cloud', 'aérien', 'aerien', 'planant']],
  ['contemplatif', ['contemplatif', 'meditatif', 'méditatif', 'spirituel', 'calme', 'doux']],
  ['épique', ['epique', 'épique', 'cinematique', 'cinématique', 'grandiose']],
];
const INSTRUMENTS = [
  'piano', '808', 'kick', 'snare', 'hats', 'cordes', 'guitare', 'choeur', 'chœur', 'pad',
  'cloche', 'flûte', 'flute', 'orgue', 'cuivres', 'basse', 'oud', 'ney', 'darbuka', 'qanun',
  'sitar', 'tabla', 'bansuri', 'tanpura', 'kora', 'balafon', 'ngoni', 'koto', 'shakuhachi',
  'guzheng', 'erhu', 'metallophone', 'métallophone', 'gong', 'congas', 'clave', 'palmas',
  'cajon', 'cajón', 'violon', 'violoncelle', 'contrebasse', 'saxophone', 'trompette',
  'accordeon', 'accordéon', 'banjo', 'mandoline', 'harmonica', 'synthe', 'synthé', 'rhodes',
  'marimba', 'kalimba', 'harpe', 'clarinette', 'hautbois',
];
const ARTISTS = ['So La Lune', 'Bouss', 'Jul', 'SCH', 'Maes', 'PNL', 'Vald', 'Souffrance'];
const normalize = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function parseRichBrief(rawInput: string): RichBrief {
  const raw = rawInput.replace(/\s+/g, ' ').trim().slice(0, 4000);
  const text = normalize(raw);
  // Neutre musique du monde : genre non nommé = 'libre', jamais trap par défaut.
  const genre = GENRES.find(([, terms]) => terms.some((term) => text.includes(normalize(term))))?.[0] ?? 'libre';
  const mood = MOODS.find(([, terms]) => terms.some((term) => text.includes(normalize(term))))?.[0] ?? 'neutre';
  const bpmMatch = text.match(/\b(6[0-9]|7[0-9]|8[0-9]|9[0-9]|1[0-9]{2}|2[0-2][0-9])\s*(?:bpm)?\b/);
  const bpm = bpmMatch ? Number(bpmMatch[1]) : null;
  const keyMatch = raw.match(/\b(Do|Ré|Re|Mi|Fa|Sol|La|Si|C|D|E|F|G|A|B)(#|b)?\s*(mineur|majeur|minor|major|min|maj)?\b/i);
  const mode = /mineur|minor|\bmin\b/.test(text) ? 'minor' : /majeur|major|\bmaj\b/.test(text) ? 'major' : null;
  const instruments = INSTRUMENTS.filter((instrument) => text.includes(normalize(instrument)));
  const avoid: string[] = [];
  for (const match of text.matchAll(/(?:sans|eviter|éviter|pas de|aucun|aucune)\s+([a-z0-9 -]{2,32})/g)) {
    avoid.push(match[1].trim().replace(/\s+(?:mais|avec|et)\b.*$/, '').slice(0, 48));
  }
  const references = ARTISTS.filter((artist) => text.includes(normalize(artist)));
  const structure = ['intro', 'hook', 'refrain', 'couplet', 'pre-refrain', 'pré-refrain', 'break', 'pont', 'outro', 'theme', 'thème', 'developpement', 'développement', 'drop', 'montee', 'montée', 'respiration', 'coda']
    .filter((section) => text.includes(normalize(section)));
  const constraints: string[] = [];
  if (/mono/.test(text)) constraints.push('compatibilité mono');
  if (/espace pour.*voix|place pour.*voix/.test(text)) constraints.push('espace pour la voix');
  if (/808.*lisible|basse.*lisible/.test(text)) constraints.push('808/basse lisible');
  if (/pas copier|sans copier|original/.test(text)) constraints.push('originalité, aucune copie de référence');
  if (/pret a placer|prêt à placer|placement|sync/.test(text)) constraints.push('droits et stems prêts pour placement');
  const energy = /banger|agressif|energique|énergique|intense/.test(text) ? 0.85
    : /doux|calme|minimal|respir/.test(text) ? 0.35 : 0.6;
  const density = /minimal|epure|épuré|respir|espace/.test(text) ? 0.35
    : /charge|chargé|dense|plein/.test(text) ? 0.85 : 0.58;
  const ambiguities: string[] = [];
  if (genre === 'libre') ambiguities.push('Genre non précisé : direction libre, à confirmer (aucun style imposé par défaut).');
  if (!bpm) ambiguities.push('BPM non précisé : choix selon genre nommé ou tempo médian neutre, à confirmer à l’écoute.');
  if (!keyMatch) ambiguities.push('Tonalité/mode non précisés : explorés sans biais mineur/majeur, à confirmer.');
  if (!instruments.length) ambiguities.push('Instrumentation libre : palette choisie selon le genre nommé, sans instrument imposé.');
  const signals = [bpm, keyMatch, instruments.length, references.length, structure.length, constraints.length]
    .filter(Boolean).length;
  return {
    raw,
    genre,
    mood,
    subgenre: detectSubgenre(raw),
    bpm,
    key: keyMatch ? `${keyMatch[1]}${keyMatch[2] ?? ''}` : null,
    mode,
    energy,
    density,
    instruments: [...new Set(instruments)],
    avoid: [...new Set(avoid)].slice(0, 12),
    references,
    structure: [...new Set(structure)],
    constraints,
    confidence: Math.round(Math.min(0.96, 0.45 + signals * 0.08) * 100) / 100,
    ambiguities,
  };
}

/* ------------------------------------------------ grammaires probabilistes */

function seededRandom(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) % 100000) / 100000;
  };
}

export interface GeneratedCandidate {
  seed: number;
  brief: RichBrief;
  bpm: number;
  keyRoot: number;
  mode: 'minor' | 'major';
  drums: Record<'kick' | 'snare' | 'hat' | 'openHat', boolean[]>;
  bass: Array<{ step: number; degree: number; length: number; glide: boolean }>;
  harmony: number[];
  melody: Array<{ step: number; degree: number; length: number; velocity: number }>;
  arrangement: Array<{ section: string; bars: number; energy: number; density: number }>;
  rationale: string[];
}

const GENRE_BPM: Record<string, number> = {
  trap: 142, drill: 142, 'boom-bap': 92, 'afro-trap': 104, amapiano: 112, house: 124, 'lo-fi': 82,
  maqam: 84, raga: 72, gamelan: 96, salsa: 96, flamenco: 100, celtique: 112, balkan: 120,
  afrobeat: 108, jazz: 110, classique: 84, rock: 120, pop: 108,
};
/** Tempo médian neutre quand ni brief ni genre nommé ne le fixent. */
const NEUTRAL_BPM = 100;
const PROGRESSIONS: Record<string, number[][]> = {
  minor: [[0, 5, 2, 6], [0, 6, 5, 4], [0, 3, 5, 6], [0, 5, 6, 4]],
  major: [[0, 4, 5, 3], [0, 5, 3, 4], [0, 3, 4, 5]],
};

export function generateSymbolicCandidate(brief: RichBrief, seed = 1): GeneratedCandidate {
  const rand = seededRandom(seed * 2654435761);
  const bpm = brief.bpm ?? GENRE_BPM[brief.genre] ?? NEUTRAL_BPM;
  // Mode non précisé : alterné par graine, les deux couleurs sont explorées
  // et le scoring ne favorise ni l'une ni l'autre.
  const mode = brief.mode ?? (seed % 2 === 0 ? 'major' : 'minor');
  const keyRoot = brief.key ? Math.abs([...brief.key].reduce((sum, ch) => sum + ch.charCodeAt(0), 0)) % 12 : 5;
  const steps = 64;
  const density = brief.density;
  const drums: GeneratedCandidate['drums'] = {
    kick: Array.from({ length: steps }, (_, i) => i % 16 === 0 || (i % 16 === 7 && rand() < 0.35 + density * 0.3) || (i % 16 === 10 && rand() < density * 0.45)),
    snare: Array.from({ length: steps }, (_, i) => brief.genre === 'drill'
      ? i % 16 === 8 || (i % 32 === 23 && rand() < 0.5)
      : i % 16 === 8),
    hat: Array.from({ length: steps }, (_, i) => i % 2 === 0 || rand() < density * 0.55),
    openHat: Array.from({ length: steps }, (_, i) => i % 32 === 30 && rand() < 0.7),
  };
  const progressions = PROGRESSIONS[mode];
  const harmony = progressions[Math.floor(rand() * progressions.length)];
  const bass = harmony.flatMap((degree, bar) => [
    { step: bar * 16, degree, length: 6, glide: false },
    ...(rand() < 0.75 ? [{ step: bar * 16 + 7, degree, length: 3, glide: brief.genre === 'drill' }] : []),
    ...(rand() < density ? [{ step: bar * 16 + 11, degree: (degree + 4) % 7, length: 4, glide: true }] : []),
  ]);
  const motifDegrees = [0, 2, 4, 3, 2, 1, 2, 0];
  const melody = Array.from({ length: 4 }, (_, bar) =>
    motifDegrees.flatMap((degree, i) => {
      if (bar === 3 && i > 5) return [];
      const variation = bar > 0 && rand() < 0.28 ? (rand() < 0.5 ? 1 : -1) : 0;
      return [{
        step: bar * 16 + i * 2,
        degree: Math.max(0, Math.min(6, degree + variation)),
        length: i % 4 === 3 ? 3 : 2,
        velocity: Math.round(72 + brief.energy * 28 - (i % 2) * 8),
      }];
    })).flat();
  // Forme neutre par défaut ; hook/couplet seulement si le brief les nomme.
  const songForm = brief.structure.some((section) => ['hook', 'refrain', 'couplet'].includes(section));
  const arrangement = songForm
    ? [
        { section: 'intro', bars: 4, energy: 0.3, density: 0.35 },
        { section: 'hook', bars: 8, energy: Math.min(1, brief.energy + 0.15), density },
        { section: 'couplet', bars: 16, energy: brief.energy * 0.75, density: density * 0.8 },
        { section: 'break', bars: 4, energy: 0.35, density: 0.4 },
        { section: 'hook', bars: 8, energy: Math.min(1, brief.energy + 0.2), density },
        { section: 'outro', bars: 4, energy: 0.25, density: 0.3 },
      ]
    : [
        { section: 'intro', bars: 4, energy: 0.3, density: 0.35 },
        { section: 'thème', bars: 8, energy: Math.min(1, brief.energy + 0.15), density },
        { section: 'développement', bars: 16, energy: brief.energy * 0.8, density: density * 0.85 },
        { section: 'respiration', bars: 4, energy: 0.35, density: 0.4 },
        { section: 'thème', bars: 8, energy: Math.min(1, brief.energy + 0.2), density },
        { section: 'outro', bars: 4, energy: 0.25, density: 0.3 },
      ];
  return {
    seed,
    brief,
    bpm,
    keyRoot,
    mode,
    drums,
    bass,
    harmony,
    melody,
    arrangement,
    rationale: [
      `Grammaire ${brief.genre} à ${bpm} BPM, densité ${density.toFixed(2)}.`,
      `Progression ${mode} degrés ${harmony.join('-')}, motif répété puis varié pour mémorisation.`,
      brief.references.length
        ? `Références ${brief.references.join(', ')} utilisées comme goût seulement, aucune copie.`
        : 'Direction libre : signature apprise des feedbacks, aucun style imposé par défaut.',
    ],
  };
}

/* ------------------------------------------------------------- scoring */

export interface CandidateScore {
  total: number;
  taste: number;
  signature: number;
  originality: number;
  qcProxy: number;
  confidence: number;
  strengths: string[];
  weaknesses: string[];
}

export function scoreCandidate(
  candidate: GeneratedCandidate,
  input: { likedTags?: string[]; dislikedTags?: string[]; referenceSimilarity?: number } = {},
): CandidateScore {
  const brief = candidate.brief;
  // Goût : uniquement des signaux explicites (tags aimés/détestés appris,
  // précision du brief). Aucun bonus de genre, d'ambiance ou d'instrument :
  // un maqâm contemplatif et une trap sombre partent à égalité.
  let taste = 58;
  taste += (input.likedTags ?? []).filter((tag) => brief.raw.toLowerCase().includes(tag.toLowerCase())).length * 4;
  taste -= (input.dislikedTags ?? []).filter((tag) => brief.raw.toLowerCase().includes(tag.toLowerCase())).length * 6;
  if (brief.genre !== 'libre') taste += 4;
  if (brief.instruments.length) taste += 3;
  if (brief.mood !== 'neutre') taste += 3;

  // Signature = fidélité mesurable au brief (mode/BPM demandés, motif
  // présent, basse présente), pas un style maison : ni mineur, ni
  // 135-150 BPM, ni glide ne rapportent de points en soi.
  let signature = 55;
  if (brief.mode && candidate.mode === brief.mode) signature += 10;
  if (brief.bpm && Math.abs(candidate.bpm - brief.bpm) <= 2) signature += 10;
  else if (!brief.bpm && GENRE_BPM[brief.genre] && Math.abs(candidate.bpm - GENRE_BPM[brief.genre]) <= 4) signature += 6;
  if (candidate.melody.length >= 24) signature += 8;
  if (candidate.bass.length >= 4) signature += 5;
  if (brief.structure.length && candidate.arrangement.some((section) => brief.structure.includes(section.section))) signature += 6;

  // Originalité : sans similarité mesurée contre une référence externe,
  // elle n'est pas inventée — valeur neutre basse et faiblesse explicite.
  const measured = input.referenceSimilarity !== undefined;
  const similarity = measured ? Math.max(0, Math.min(1, input.referenceSimilarity!)) : null;
  const originality = similarity === null ? 55 : Math.round((1 - similarity) * 100);
  const hatDensity = candidate.drums.hat.filter(Boolean).length / candidate.drums.hat.length;
  const kickDensity = candidate.drums.kick.filter(Boolean).length / candidate.drums.kick.length;
  let qcProxy = 88;
  if (hatDensity > 0.85) qcProxy -= 10;
  if (kickDensity > 0.35) qcProxy -= 8;
  if (candidate.bass.length > 14) qcProxy -= 6;
  if (brief.constraints.includes('compatibilité mono')) qcProxy += 4;

  const clampScore = (v: number) => Math.max(0, Math.min(100, Math.round(v)));
  const scores = {
    taste: clampScore(taste),
    signature: clampScore(signature),
    originality,
    qcProxy: clampScore(qcProxy),
  };
  const rawTotal = scores.taste * 0.3 + scores.signature * 0.3 + scores.originality * 0.2 + scores.qcProxy * 0.2;
  // Sans évidence externe (similarité mesurée), le total auto-référentiel
  // est ramené vers 50 et plafonné : le générateur ne se décerne pas de 90.
  const total = clampScore(measured ? rawTotal : Math.min(74, 50 + (rawTotal - 50) * 0.7));
  const strengths: string[] = [];
  const weaknesses: string[] = [];
  if (scores.signature >= 80) strengths.push('Fidélité au brief élevée (mode, tempo, motif, forme)');
  if (measured && scores.originality >= 80) strengths.push('Originalité mesurée élevée contre la référence');
  if (scores.qcProxy >= 85) strengths.push('Densités compatibles mix/QC');
  if (brief.ambiguities.length) weaknesses.push(...brief.ambiguities);
  if (!measured) weaknesses.push('Originalité non mesurée : aucune référence externe comparée, score plafonné');
  if (scores.qcProxy < 80) weaknesses.push('Densité à surveiller au mix');
  if (similarity !== null && similarity > 0.45) weaknesses.push('Similarité référence à vérifier avant release');
  return {
    total,
    ...scores,
    confidence: Math.round(Math.min(0.95, brief.confidence * 0.7 + (measured ? 0.25 : 0.1)) * 100) / 100,
    strengths,
    weaknesses,
  };
}

export function generateBestCandidate(
  brief: RichBrief,
  input: { seeds?: number; likedTags?: string[]; dislikedTags?: string[] } = {},
): { candidate: GeneratedCandidate; score: CandidateScore; evaluated: number } {
  const seeds = Math.max(1, Math.min(64, input.seeds ?? 24));
  let best: { candidate: GeneratedCandidate; score: CandidateScore } | null = null;
  for (let seed = 1; seed <= seeds; seed++) {
    const candidate = generateSymbolicCandidate(brief, seed);
    const score = scoreCandidate(candidate, input);
    if (!best || score.total > best.score.total) best = { candidate, score };
  }
  return { ...best!, evaluated: seeds };
}

/* ------------------------------------------ apprentissage contextuel */

export interface ContextualPreferenceModel {
  weights: Record<string, number>;
  observations: number;
}

export function updateContextualPreferences(
  model: ContextualPreferenceModel,
  context: { genre: string; mood: string; bpm: number; instruments: string[] },
  liked: boolean,
): ContextualPreferenceModel {
  const features = [
    `genre:${context.genre}`,
    `mood:${context.mood}`,
    `bpm:${Math.round(context.bpm / 10) * 10}`,
    ...context.instruments.map((instrument) => `instrument:${instrument}`),
  ];
  const weights = { ...model.weights };
  const delta = liked ? 0.18 : -0.22;
  for (const feature of features) {
    weights[feature] = Math.max(-2, Math.min(2, (weights[feature] ?? 0) + delta));
  }
  return { weights, observations: model.observations + 1 };
}

export function predictContextualPreference(
  model: ContextualPreferenceModel,
  context: { genre: string; mood: string; bpm: number; instruments: string[] },
): { score: number; confidence: number; reasons: string[] } {
  const features = [
    `genre:${context.genre}`,
    `mood:${context.mood}`,
    `bpm:${Math.round(context.bpm / 10) * 10}`,
    ...context.instruments.map((instrument) => `instrument:${instrument}`),
  ];
  const known = features.filter((feature) => feature in model.weights);
  const raw = known.reduce((sum, feature) => sum + model.weights[feature], 0);
  const score = Math.round(100 / (1 + Math.exp(-raw)));
  return {
    score,
    confidence: Math.round(Math.min(0.95, known.length / Math.max(1, features.length) * (model.observations / (model.observations + 8))) * 100) / 100,
    reasons: known.map((feature) => `${feature} ${model.weights[feature] >= 0 ? '+' : ''}${model.weights[feature].toFixed(2)}`),
  };
}

/* ------------------------------------------- planificateur 12 agents */

export interface AgentPlanTask {
  agent: AgentId;
  title: string;
  dependsOn: AgentId[];
  verification: string;
  budgetMs: number;
}

export function planTwelveAgents(brief: RichBrief): { tasks: AgentPlanTask[]; gates: string[]; budget: typeof EMBEDDED_INTELLIGENCE_BUDGET } {
  const task = (agent: AgentId, title: string, dependsOn: AgentId[], verification: string, budgetMs = 8): AgentPlanTask =>
    ({ agent, title, dependsOn, verification, budgetMs });
  return {
    tasks: [
      task('director', `Direction ${brief.genre} ${brief.mood}, signature et interdits`, [], 'Brief, ambiguïtés et références-goût relus'),
      task('producer', 'Choisir candidat, arbitrer débats et budgets', ['director'], 'Score total et confiance affichés'),
      task('digger', 'Proposer samples/ressources libres en quarantaine', ['director'], 'Licence/provenance vérifiées'),
      task('harmony', 'Progression et voicings', ['director'], 'Degrés cohérents avec tonalité'),
      task('melody', 'Motif mémorable, répétition/variation', ['harmony'], 'Motif chantable, espace pour l’élément principal'),
      task('drums', 'Grammaire drums probabiliste', ['director'], 'Groove, densité, mono'),
      task('bass', 'Basse accordée au système du brief, glides bornés si le style les demande', ['harmony', 'drums'], 'Basse et percussion sans masquage excessif'),
      task('sound', 'Sound design selon le système musical du brief', ['melody', 'bass'], 'Palette cohérente, aucun preset copié'),
      task('arranger', 'Arrangement respiration et transitions', ['producer', 'melody', 'drums'], 'Sections et dynamique vérifiées'),
      task('mix', 'Mix centre, sidechain, largeur mono-safe', ['arranger'], 'QC proxy puis rendu QC'),
      task('master', 'Master adapté au genre, true-peak approximatif', ['mix'], 'Peak/QC/export 24 bits et 32 float'),
      task('critic', 'Critique, originalité, goût, décision itérer/stopper', ['master'], 'Faiblesses explicites, aucune action protégée auto'),
    ],
    gates: [
      'Aucune publication/vente/contact/dépense/suppression sans approbation.',
      'Licence ressource ambiguë = quarantaine.',
      'Critique et vérificateur peuvent bloquer une itération.',
      'Rollback snapshot avant cycle modificateur.',
    ],
    budget: EMBEDDED_INTELLIGENCE_BUDGET,
  };
}

/* ------------------------------------- distillation cloud en règles */

export interface DistilledRule {
  id: string;
  when: string[];
  then: string;
  source: 'cloud-free' | 'local-success';
  confidence: number;
  examples: string[];
}

export function distillDecisionToRule(input: {
  brief: string;
  decision: string;
  outcomeScore: number;
  liked: boolean;
  source: DistilledRule['source'];
}): DistilledRule | null {
  const text = `${input.brief} ${input.decision}`;
  if (/(api[-_ ]?key|access token|refresh token|password|mot de passe|lyrics|paroles)/i.test(text)) return null;
  if (!input.liked || input.outcomeScore < 70) return null;
  const brief = parseRichBrief(input.brief);
  const when = [
    `genre:${brief.genre}`,
    `mood:${brief.mood}`,
    ...(brief.bpm ? [`bpm:${Math.round(brief.bpm / 10) * 10}`] : []),
    ...brief.instruments.slice(0, 4).map((instrument) => `instrument:${instrument}`),
  ];
  let hash = 2166136261;
  for (const ch of `${when.join('|')}|${input.decision}`) {
    hash ^= ch.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return {
    id: `rule-${(hash >>> 0).toString(16)}`,
    when,
    then: input.decision.replace(/\s+/g, ' ').trim().slice(0, 500),
    source: input.source,
    confidence: Math.round(Math.min(0.95, input.outcomeScore / 100) * 100) / 100,
    examples: [input.brief.slice(0, 240)],
  };
}

/* ------------------------------------------------ benchmarks Lorenzo */

export const LORENZO_BENCHMARK_BRIEFS = [
  'Beat rap FR mélancolique 142 BPM piano sombre 808 lisible, espace pour la voix, sans copier So La Lune',
  'Drill sombre 142 BPM cordes tendues, 808 glissées, snares décalées, transitions propres',
  'Trap cloud rêveur 138 BPM pad large mais mono compatible, hats précis, hook mémorable',
  'Boom-bap poussiéreux 92 BPM sample piano, swing, basse ronde, arrangement respirant',
  'Beat prêt à placer 145 BPM mineur, stems propres, droits vérifiés, originalité élevée',
  // Musique du monde : mêmes exigences, aucun défaut rap attendu.
  'Maqâm bayati contemplatif oud darbuka, quarts de ton respectés, thème et développement',
  'Raga du soir tala tabla sitar, montée et descente distinctes, respiration longue',
  'Salsa clave 3-2 montuno cuivres congas, basse anticipée, thème festif',
  'Gamelan pelog cycle métallophones gong, couches emboîtées, contemplatif',
  'Afrobeat collectif cuivres percussions, groove dansant, thème répété varié',
  'Jazz cinématique cordes feutrées contrebasse, swing doux, harmonie riche',
  'Flamenco compás palmas guitare, tension et respiration, coda nette',
] as const;

export function runLorenzoBenchmarks(): Array<{
  brief: string;
  score: CandidateScore;
  evaluated: number;
  confidence: number;
  limits: string[];
}> {
  return LORENZO_BENCHMARK_BRIEFS.map((briefText) => {
    const brief = parseRichBrief(briefText);
    const best = generateBestCandidate(brief, { seeds: 24 });
    return {
      brief: briefText,
      score: best.score,
      evaluated: best.evaluated,
      confidence: best.score.confidence,
      limits: best.score.weaknesses,
    };
  });
}

export function intelligenceTransparency(brief: RichBrief, score: CandidateScore): {
  confidence: number;
  knows: string[];
  doesNotKnow: string[];
  budget: typeof EMBEDDED_INTELLIGENCE_BUDGET;
  agents: string[];
} {
  return {
    confidence: score.confidence,
    knows: [
      `Brief compris à ${Math.round(brief.confidence * 100)} % : ${brief.genre}, ${brief.mood}, ${brief.bpm ?? 'BPM inféré'}.`,
      `Score candidat ${score.total}/100 : goût ${score.taste}, signature ${score.signature}, originalité ${score.originality}, QC proxy ${score.qcProxy}.`,
      'Mémoire goût/projets/samples et règles distillées réutilisables localement.',
    ],
    doesNotKnow: [
      ...brief.ambiguities,
      'Ne remplace pas un LLM généraliste pour raisonnement ouvert ou connaissances du monde.',
      'Qualité sonore finale à valider à l’écoute et par rendu QC réel.',
      'Originalité locale indicative, pas un avis juridique.',
    ],
    budget: EMBEDDED_INTELLIGENCE_BUDGET,
    agents: (Object.keys(CREW) as AgentId[]).map((agent) => CREW[agent].name),
  };
}
