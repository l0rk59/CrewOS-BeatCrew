// Suite d'évaluation versionnée des agents (notes seules, reproductible).
//
// Même suite + même moteur = mêmes morceaux = mêmes ScoreCards : chaque
// brief porte sa graine, l'énergie/complexité varient de façon déterministe
// selon l'indice de graine, aucun tirage n'est laissé au hasard de
// l'horloge. Changer un brief, une graine ou un mutant = nouvelle version
// de suite (EVAL_SUITE_VERSION), sinon les deltas appariés ne veulent
// plus rien dire.
//
// Couverture v2 (inf3) : 15 genres × 4 graines, 16 blueprints monde
// × 3 graines (genre de base en rotation, pour ne pas juger le monde
// qu'en hip-hop), 33 sous-genres réglables × 2 graines, fusions dosées
// (genre×genre et monde×genre, mix 0,25/0,5/0,75), goût appris simulé
// (bias déterministes, jamais le goût réel de Lorenzo), cas limites, et
// mutants dégradés déterministes pour mesurer la discrimination de la
// ScoreCard (un mutant doit perdre des points sur le rôle visé, sinon
// la notation ne voit pas la dégradation). Les briefs v1 gardent leurs
// ids : les deltas appariés contre une baseline v1 restent lisibles
// sur le sous-ensemble commun.

import type { Project } from '../../src/core/types';
import { GENRE_IDS } from '../../src/agents/genres';
import type { Brief } from '../../src/agents/types';
import { WORLD_BLUEPRINTS_DEEP } from '../../src/crewos/core/worldMusic';
import { SUBGENRES } from '../../src/agents/subgenres';

export const EVAL_SUITE_VERSION = 'eval-notes-v2';

export type EvalGroup = 'genre' | 'world' | 'subgenre' | 'fusion' | 'taste' | 'edge';

export interface EvalBrief {
  id: string;
  group: EvalGroup;
  label: string;
  brief: Brief;
}

export const GENRE_SEEDS = [11, 101, 2027, 31337];
export const WORLD_SEEDS = [11, 2027, 31337];

/** Énergie/complexité par indice de graine : calme, moyen, dense, complexe. */
const PROFILES: Array<{ energy: number; complexity: number }> = [
  { energy: 0.6, complexity: 0.6 },
  { energy: 0.35, complexity: 0.45 },
  { energy: 0.85, complexity: 0.75 },
  { energy: 0.5, complexity: 0.9 },
];

/** Genres de base en rotation pour les blueprints monde. */
const WORLD_BASE_GENRES = ['trap', 'house', 'rnb', 'afrobeats'];

function genreBriefs(): EvalBrief[] {
  const out: EvalBrief[] = [];
  for (const genre of GENRE_IDS) {
    GENRE_SEEDS.forEach((seed, i) => {
      out.push({
        id: `genre:${genre}:${seed}`,
        group: 'genre',
        label: `${genre} graine ${seed}`,
        brief: {
          genre, mood: '', structure: 'song', sampling: 'off',
          energy: PROFILES[i].energy, complexity: PROFILES[i].complexity, seed,
        },
      });
    });
  }
  return out;
}

function worldBriefs(): EvalBrief[] {
  const out: EvalBrief[] = [];
  WORLD_BLUEPRINTS_DEEP.forEach((bp, index) => {
    WORLD_SEEDS.forEach((seed, i) => {
      out.push({
        id: `world:${bp.id}:${seed}`,
        group: 'world',
        label: `${bp.name} (${bp.id}) graine ${seed}`,
        brief: {
          genre: WORLD_BASE_GENRES[(index + i) % WORLD_BASE_GENRES.length],
          mood: '', structure: 'song', sampling: 'off',
          energy: PROFILES[i].energy, complexity: PROFILES[i].complexity,
          seed, worldBlueprintId: bp.id,
        },
      });
    });
  });
  return out;
}

function edgeBriefs(): EvalBrief[] {
  const base: Brief = {
    genre: 'trap', mood: '', structure: 'song', sampling: 'off',
    energy: 0.6, complexity: 0.6, seed: 11,
  };
  const cases: Array<[string, string, Partial<Brief>]> = [
    ['boucle', 'Boucle au lieu de morceau complet', { structure: 'loop' }],
    ['energie-min', 'Énergie quasi nulle', { energy: 0.05 }],
    ['energie-max', 'Énergie et complexité au maximum', { energy: 0.98, complexity: 0.98 }],
    ['complexite-min', 'Complexité quasi nulle', { complexity: 0.05 }],
    ['tempo-hors-plage', 'Tempo forcé hors plage du style (60 BPM en trap)', { bpm: 60 }],
    ['tonalite-forcee', 'Tonalité forcée (Ré mineur)', { key: { root: 2, scale: 'minor' } }],
    ['sampling-sans-audio', 'Sampling demandé sans moteur audio (doit dégrader honnêtement)', { sampling: 'on' }],
    ['graine-zero', 'Graine 0', { seed: 0 }],
    ['mood-contraire', 'Ambiance joyeuse sur drill', { genre: 'drill', mood: 'joyeux' }],
    ['mood-sombre-afro', 'Ambiance sombre sur afrobeats', { genre: 'afrobeats', mood: 'sombre' }],
    ['monde-boucle', 'Blueprint monde en boucle (compás)', { structure: 'loop', worldBlueprintId: 'flamenco-celtique-balkan' }],
    ['monde-prompt', 'Monde déclenché par mot-clé du prompt (maqâm)', { prompt: 'un maqâm bayati avec oud et darbuka' }],
    ['genre-inconnu', 'Genre inconnu (repli documenté du moteur)', { genre: 'genre-inexistant' }],
  ];
  return cases.map(([slug, label, patch]) => ({
    id: `edge:${slug}`,
    group: 'edge' as const,
    label,
    brief: { ...base, ...patch },
  }));
}


/** 33 sous-genres réglables × 2 graines : la grammaire de chacun est notée. */
function subgenreBriefs(): EvalBrief[] {
  const out: EvalBrief[] = [];
  SUBGENRES.forEach((sub, index) => {
    [11, 2027].forEach((seed, i) => {
      const profile = PROFILES[(index + i) % PROFILES.length]!;
      out.push({
        id: `subgenre:${sub.id}:${seed}`,
        group: 'subgenre',
        label: `${sub.label} (${sub.id}) graine ${seed}`,
        brief: {
          genre: sub.genre, mood: sub.mood, structure: 'song', sampling: 'off',
          energy: profile.energy, complexity: profile.complexity, seed,
          subgenre: sub.id, subgenreIntensity: 0.7,
        },
      });
    });
  });
  return out;
}

/** Fusions dosées : genre×genre et monde×genre, trois dosages. */
function fusionBriefs(): EvalBrief[] {
  const pairs: Array<[string, string, { genreB?: string; worldBlueprintId?: string }]> = [
    ['trap', 'house', { genreB: 'house' }],
    ['drill', 'rnb', { genreB: 'rnb' }],
    ['afrobeats', 'amapiano', { genreB: 'amapiano' }],
    ['dnb', 'lofi', { genreB: 'lofi' }],
    ['trap', 'flamenco-celtique-balkan', { worldBlueprintId: 'flamenco-celtique-balkan' }],
    ['house', 'maghreb-levant', { worldBlueprintId: 'maghreb-levant' }],
    ['rnb', 'gamelan', { worldBlueprintId: 'gamelan' }],
    ['afrobeats', 'latin-caraibes', { worldBlueprintId: 'latin-caraibes' }],
  ];
  const out: EvalBrief[] = [];
  for (const [genre, other, source] of pairs) {
    for (const mix of [0.25, 0.5, 0.75]) {
      out.push({
        id: `fusion:${genre}x${other}:${mix}`,
        group: 'fusion',
        label: `Fusion ${genre} × ${other} à ${Math.round(mix * 100)} %`,
        brief: {
          genre, mood: '', structure: 'song', sampling: 'off',
          energy: 0.6, complexity: 0.6, seed: 2027,
          fusion: { ...source, mix },
        },
      });
    }
  }
  return out;
}

/**
 * Goût appris SIMULÉ (déterministe, aucun verdict réel) : penchants
 * énergie/complexité/swing, lanes/presets pondérés, exploration bandit
 * et modèle de récompense — le chemin brief.taste du producteur, que la
 * suite v1 ne traversait jamais. Le goût ne doit ni casser la qualité
 * ni être ignoré (le harnais compare aux briefs genre mêmes graines).
 */
function tasteBriefs(): EvalBrief[] {
  const cases: Array<[string, string, Partial<Brief>]> = [
    ['calme-simple', 'Goût calme et simple appris (trap)', {
      genre: 'trap', taste: { lanes: {}, presets: {}, energyLean: -0.2, complexityLean: -0.2 },
    }],
    ['dense-energique', 'Goût dense et énergique appris (house)', {
      genre: 'house', taste: { lanes: {}, presets: {}, energyLean: 0.2, complexityLean: 0.2 },
    }],
    ['swing', 'Swing appris en A/B aveugle (boombap)', {
      genre: 'boombap', taste: { lanes: {}, presets: {}, swingLean: 3 },
    }],
    ['exploration', 'Exploration bandit bornée (rnb)', {
      genre: 'rnb',
      taste: {
        lanes: {}, presets: {},
        explore: { arm: 'energy:high', energyOffset: 0.06, complexityOffset: 0, reason: 'bras sous-exploré (simulé)' },
      },
    }],
    ['fx-appris', 'Envois reverb/delay appris des verrous manuels (lofi)', {
      genre: 'lofi', taste: { lanes: {}, presets: {}, fx: { reverb: 0.55, delay: 0.3 } },
    }],
    ['recompense', 'Modèle de récompense entraîné simulé (drill)', {
      genre: 'drill',
      taste: { lanes: {}, presets: {}, reward: { weights: [0.4, -0.2, 0.1, 0, 0.3, -0.1], bias: 0, samples: 24 } },
    }],
  ];
  return cases.map(([slug, label, patch]) => ({
    id: `taste:${slug}`,
    group: 'taste' as const,
    label,
    brief: {
      genre: 'trap', mood: '', structure: 'song', sampling: 'off',
      energy: 0.6, complexity: 0.6, seed: 2027, ...patch,
    } as Brief,
  }));
}

/** La suite complète, dans un ordre stable. */
export function evalBriefs(): EvalBrief[] {
  return [...genreBriefs(), ...worldBriefs(), ...subgenreBriefs(), ...fusionBriefs(), ...tasteBriefs(), ...edgeBriefs()];
}

// ------------------------------------------------------------------ mutants

export type MutantId =
  | 'melodie-melangee' | 'basse-retiree' | 'cycle-casse' | 'densite-effondree'
  | 'accords-retires' | 'melodie-quantifiee' | 'harmonie-transposee'
  | 'velocites-aplaties' | 'sections-aplaties' | 'bpm-decoupe';

export interface MutantSpec {
  id: MutantId;
  label: string;
  /** rôle qui doit perdre des points */
  targetRole: 'melody' | 'bass' | 'drums' | 'arranger' | 'harmony' | 'director';
  /** groupes auxquels le mutant s'applique */
  groups: EvalGroup[];
}

export const MUTANTS: MutantSpec[] = [
  { id: 'melodie-melangee', label: 'Hauteurs de mélodie mélangées (rythme conservé)', targetRole: 'melody', groups: ['genre', 'world'] },
  { id: 'basse-retiree', label: 'Basse retirée', targetRole: 'bass', groups: ['genre', 'world'] },
  { id: 'cycle-casse', label: 'Cycle monde décalé d’un pas (batterie + basse)', targetRole: 'drums', groups: ['world'] },
  { id: 'densite-effondree', label: 'Densité effondrée (1 note sur 10 gardée)', targetRole: 'arranger', groups: ['genre', 'world'] },
  // inf3 : angles morts mesurés par sonde (accords retirés AMÉLIORAIT
  // harmony, mélodie quantifiée au temps ne coûtait rien) + rôles
  // faibles du rapport v1 (director, arranger) enfin visés directement.
  { id: 'accords-retires', label: 'Accords/pad/arp retirés (grille conservée)', targetRole: 'harmony', groups: ['genre', 'subgenre'] },
  { id: 'melodie-quantifiee', label: 'Mélodie quantifiée au temps (respiration retirée)', targetRole: 'melody', groups: ['genre', 'subgenre'] },
  { id: 'harmonie-transposee', label: 'Accords transposés d’un triton', targetRole: 'harmony', groups: ['genre', 'subgenre'] },
  { id: 'velocites-aplaties', label: 'Vélocités aplaties (tout à 0,8)', targetRole: 'drums', groups: ['genre', 'world'] },
  { id: 'sections-aplaties', label: 'Sections aplaties (même pattern partout)', targetRole: 'arranger', groups: ['genre', 'world'] },
  { id: 'bpm-decoupe', label: 'Tempo découpé (+45 % hors plage du style)', targetRole: 'director', groups: ['genre', 'subgenre'] },
];

/** RNG déterministe des mutants (jamais Math.random). */
function mutantRng(seed: number): () => number {
  let s = (seed ^ 0x9e3779b9) >>> 0;
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Applique un mutant dégradé à une copie profonde du projet. Déterministe
 * pour un même projet d'entrée.
 */
export function applyMutant(project: Project, mutant: MutantId): Project {
  const p: Project = JSON.parse(JSON.stringify(project)) as Project;
  const rng = mutantRng(p.crew?.seed ?? 1);
  if (mutant === 'melodie-melangee') {
    for (const pattern of p.patterns) {
      for (const track of p.tracks.filter((t) => t.role === 'melody')) {
        const notes = pattern.notes[track.id] ?? [];
        const pitches = notes.map((n) => n.pitch);
        for (let i = pitches.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          [pitches[i], pitches[j]] = [pitches[j], pitches[i]];
        }
        notes.forEach((n, i) => { n.pitch = pitches[i]; });
      }
    }
  } else if (mutant === 'basse-retiree') {
    for (const pattern of p.patterns) {
      for (const track of p.tracks.filter((t) => t.role === 'bass')) {
        pattern.notes[track.id] = [];
      }
    }
  } else if (mutant === 'cycle-casse') {
    for (const pattern of p.patterns) {
      for (const track of p.tracks.filter((t) => t.kind === 'drum' || t.role === 'bass')) {
        for (const n of pattern.notes[track.id] ?? []) {
          n.step = (n.step + 1) % pattern.length;
        }
      }
    }
  } else if (mutant === 'densite-effondree') {
    for (const pattern of p.patterns) {
      for (const id of Object.keys(pattern.notes)) {
        pattern.notes[id] = pattern.notes[id].filter((_, i) => i % 10 === 0);
      }
    }
  } else if (mutant === 'accords-retires') {
    for (const pattern of p.patterns) {
      for (const track of p.tracks.filter((t) => ['chords', 'pad', 'arp'].includes(t.role))) {
        pattern.notes[track.id] = [];
      }
    }
  } else if (mutant === 'melodie-quantifiee') {
    for (const pattern of p.patterns) {
      for (const track of p.tracks.filter((t) => t.role === 'melody')) {
        for (const n of pattern.notes[track.id] ?? []) {
          n.step = (Math.round(n.step / 4) * 4) % pattern.length;
        }
      }
    }
  } else if (mutant === 'harmonie-transposee') {
    for (const pattern of p.patterns) {
      for (const track of p.tracks.filter((t) => ['chords', 'pad', 'arp'].includes(t.role))) {
        for (const n of pattern.notes[track.id] ?? []) n.pitch += 6;
      }
    }
  } else if (mutant === 'velocites-aplaties') {
    for (const pattern of p.patterns) {
      for (const notes of Object.values(pattern.notes)) {
        for (const n of notes) n.vel = 0.8;
      }
    }
  } else if (mutant === 'sections-aplaties') {
    const first = p.sections[0];
    if (first) p.sections = p.sections.map((sec) => ({ ...sec, patternId: first.patternId }));
  } else if (mutant === 'bpm-decoupe') {
    p.bpm = Math.round(p.bpm * 1.45);
  }
  return p;
}
