// Fusion de genres au curseur (points 1-4, 2026-12-17).
//
// Deux familles, un seul dosage `mix` = part de la source B (0..1) :
// - genre × genre : interpolation RÉELLE des profils (tempo, swing,
//   gammes et progressions pondérées, pools de patterns de batterie
//   dosés, basse/accords/mélodie du côté dominant avec presets fusionnés,
//   paramètres de mix interpolés). Le profil fusionné passe ensuite dans
//   le pipeline ordinaire : direction, composition, tournoi, mix/master
//   mesurés. Aucun chemin parallèle, aucune simulation.
// - lot A « infinité » (2026-12-17, harnais scripts/eval/inf-son.ts) :
//   les extrémités fuitaient (voix propres à B présentes à 15 % à
//   mix=0, presets/dig/moods de B dans les pools dès mix=0) et le
//   timbre restait celui de la lane A quel que soit le dosage.
//   Présences propres dosées en courbe de puissance (γ entraîné par
//   balayage du harnais, voir FUSION_PRESENCE_GAMMA), pools dosés par
//   duplication pondérée, palette B injectée dans la direction
//   (GenreProfile.paletteBlend). À mix=0/1, le profil est pur.
// - monde × genre (flamenco×trap, raga×drill…) : le système monde profond
//   existant (échelle/cycle/forme du blueprint) porte la part B ; la part
//   A réinjecte le kit et la 808/basse du genre, dosés en densité
//   déterministe (1-mix) dans les patterns monde. À mix=1 on retrouve le
//   monde pur actuel, bit pour bit côté notes monde ; à mix bas, le kit
//   du genre domine sous la mélodie/forme monde — dit tel quel dans l'UI,
//   ce n'est pas un « flamenco à 10 % » qui effacerait le compás.

import type { Note, Project, Track } from '../../core/types';
import type { DrumSpec, GenreProfile } from '../genres';
import { hash01 } from '../../core/util';

export interface FusionSpec {
  /** second genre (fusion genre×genre) */
  genreB?: string;
  /** blueprint monde (fusion monde×genre) ; prioritaire sur genreB */
  worldBlueprintId?: string;
  /** part de la source B, 0..1 (0,5 = moitié-moitié) */
  mix: number;
}

export const clampMix = (mix: number): number =>
  Number.isFinite(mix) ? Math.max(0, Math.min(1, mix)) : 0.5;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpRange = (a: [number, number], b: [number, number], t: number): [number, number] => [
  Math.round(lerp(a[0], b[0], t)),
  Math.round(lerp(a[1], b[1], t)),
];

/** Pool de patterns dosé : sur 8 emplacements, round(8·mix) viennent de B. */
function dosedPatterns(a: string[], b: string[], mix: number): string[] {
  if (!a.length) return [...b];
  if (!b.length) return [...a];
  const slots = 8;
  const fromB = Math.round(slots * mix);
  const out: string[] = [];
  for (let i = 0; i < slots; i++) {
    // répartition régulière (pas un bloc A puis un bloc B) : le tirage
    // uniforme du générateur de batterie voit la proportion demandée.
    const takeB = Math.floor(((i + 1) * fromB) / slots) > Math.floor((i * fromB) / slots);
    const pool = takeB ? b : a;
    out.push(pool[i % pool.length]!);
  }
  return out;
}

/**
 * Exposant des courbes de présence des voix propres à un genre :
 * présence_B = p · mix^γ, présence_A = p · (1−mix)^γ. γ < 1 garde les
 * voix signature audibles dès les dosages faibles, γ > 1 les réserve
 * aux dosages francs. Valeur entraînée par balayage du harnais inf-son
 * (6 paires × 3 dosages × 4 graines = 72 beats, score médian profil
 * effectif) : γ 0,5 → 90,4 ; 0,75 → 90,5 ; 1 → 90,8 ; 1,25 → 90,9 ;
 * 1,5 → 90,8. Plateau 1–1,5, optimum mesuré 1,25 (écarts faibles,
 * n=4 graines : ne pas sur-interpréter, l'oreille de Lorenzo tranche).
 */
export const FUSION_PRESENCE_GAMMA = 1.25;

function mergeDrums(a: GenreProfile, b: GenreProfile, mix: number): DrumSpec[] {
  const out: DrumSpec[] = [];
  const usedB = new Set<number>();
  for (const specA of a.drums) {
    const idxB = b.drums.findIndex((s, i) => !usedB.has(i) && s.role === specA.role && s.type === specA.type);
    if (idxB >= 0) {
      usedB.add(idxB);
      const specB = b.drums[idxB]!;
      out.push({
        ...specA,
        patterns: dosedPatterns(specA.patterns, specB.patterns, mix),
        presence: lerp(specA.presence ?? 1, specB.presence ?? 1, mix),
        accentByBeat: specA.accentByBeat || specB.accentByBeat,
      });
    } else {
      // Voix propre à A : elle s'efface en courbe de puissance quand B
      // domine, et disparaît à mix=1 (avant : 15 % de fuite résiduelle).
      out.push({ ...specA, presence: (specA.presence ?? 1) * Math.pow(1 - mix, FUSION_PRESENCE_GAMMA) });
    }
  }
  b.drums.forEach((specB, i) => {
    if (usedB.has(i)) return;
    // Voix propre à B (conga afro, cowbell phonk…) : elle entre au
    // dosage, absente à mix=0 (avant : 15 % dès le curseur à zéro).
    out.push({ ...specB, presence: (specB.presence ?? 1) * Math.pow(mix, FUSION_PRESENCE_GAMMA) });
  });
  return out;
}

/**
 * Pool dosé par duplication pondérée : le tirage pondéré de la
 * direction voit la proportion demandée (copies 4·(1−mix) contre
 * 4·mix, arrondies). À mix=0/1 le pool est pur — avant, les presets
 * de B fuitait dans le pool dès mix=0.
 */
function dosedPool<T>(a: T[] | undefined, b: T[] | undefined, mix: number): T[] {
  const copies = (share: number) => Math.round(4 * share);
  const expand = (xs: T[] | undefined, n: number) =>
    Array.from({ length: n }, () => [...new Set(xs ?? [])]).flat();
  const pool = [...expand(a, copies(1 - mix)), ...expand(b, copies(mix))];
  return pool.length ? pool : [...new Set([...(a ?? []), ...(b ?? [])])];
}

/**
 * Profil fusionné genre×genre. `id` reste celui de A : les lanes, le feel,
 * le goût appris et le cap de registre du genre de base continuent de
 * s'appliquer (la fusion est une variante du genre A, pas un 16e genre
 * fantôme que le reste de l'app ne connaîtrait pas).
 */
export function fuseGenreProfiles(a: GenreProfile, b: GenreProfile, rawMix: number): GenreProfile {
  const mix = clampMix(rawMix);
  const L = (x: number, y: number) => lerp(x, y, mix);
  const dom = mix >= 0.5 ? b : a;
  const R = (x: number, y: number) => Math.round(L(x, y));
  const weighted = <T,>(xs: Array<[T, number]>, ys: Array<[T, number]>): Array<[T, number]> => {
    const map = new Map<T, number>();
    for (const [k, w] of xs) map.set(k, (map.get(k) ?? 0) + w * (1 - mix));
    for (const [k, w] of ys) map.set(k, (map.get(k) ?? 0) + w * mix);
    return [...map.entries()].filter(([, w]) => w > 0.01);
  };
  return {
    ...dom,
    id: a.id,
    name: `${a.name} × ${b.name}`,
    description: `Fusion dosée : ${Math.round((1 - mix) * 100)} % ${a.name}, ${Math.round(mix * 100)} % ${b.name}.`,
    bpm: lerpRange(a.bpm, b.bpm, mix),
    swing: lerpRange(a.swing, b.swing, mix),
    scales: weighted(a.scales, b.scales) as GenreProfile['scales'],
    progressions: [
      ...a.progressions.map((p) => ({ ...p, weight: p.weight * (1 - mix) })),
      ...b.progressions.map((p) => ({ ...p, weight: p.weight * mix })),
    ].filter((p) => p.weight > 0.01),
    chordSize: [R(a.chordSize[0], b.chordSize[0]), R(a.chordSize[1], b.chordSize[1])],
    drums: mergeDrums(a, b, mix),
    hatRolls: L(a.hatRolls, b.hatRolls),
    rollKinds: weighted(a.rollKinds, b.rollKinds) as GenreProfile['rollKinds'],
    pitchedRolls: L(a.pitchedRolls, b.pitchedRolls),
    ghostSnares: L(a.ghostSnares, b.ghostSnares),
    fills: L(a.fills, b.fills),
    humanize: L(a.humanize, b.humanize),
    bass: {
      ...dom.bass,
      glide: L(a.bass.glide, b.bass.glide),
      octaveJumps: L(a.bass.octaveJumps, b.bass.octaveJumps),
      low: R(a.bass.low, b.bass.low),
      high: R(a.bass.high, b.bass.high),
    },
    chords: a.chords || b.chords ? {
      ...(dom.chords ?? a.chords ?? b.chords)!,
      presets: dosedPool(a.chords?.presets, b.chords?.presets, mix),
      presence: L(a.chords?.presence ?? 0, b.chords?.presence ?? 0),
    } : null,
    melody: a.melody || b.melody ? {
      ...(dom.melody ?? a.melody ?? b.melody)!,
      presets: dosedPool(a.melody?.presets, b.melody?.presets, mix),
      density: L(a.melody?.density ?? 0.3, b.melody?.density ?? 0.3),
      triplets: L(a.melody?.triplets ?? 0, b.melody?.triplets ?? 0),
      presence: L(a.melody?.presence ?? 0, b.melody?.presence ?? 0),
    } : null,
    counter: a.counter || b.counter ? {
      presets: dosedPool(a.counter?.presets, b.counter?.presets, mix),
      presence: L(a.counter?.presence ?? 0, b.counter?.presence ?? 0),
    } : null,
    sampling: L(a.sampling, b.sampling),
    digStyles: dosedPool(a.digStyles, b.digStyles, mix),
    paletteBlend: mix <= 0.02 ? undefined : {
      share: mix,
      chords: [...new Set(b.chords?.presets ?? [])],
      melody: [...new Set(b.melody?.presets ?? [])],
      counter: [...new Set(b.counter?.presets ?? [])],
    },
    structure: dom.structure,
    mix: Object.fromEntries(Object.keys(a.mix).map((k) => {
      const key = k as keyof GenreProfile['mix'];
      const v = L(a.mix[key], b.mix[key]);
      return [k, key === 'delaySteps' ? Math.round(v) : v];
    })) as GenreProfile['mix'],
    moods: dosedPool(a.moods, b.moods, mix),
  };
}


export interface FusionDosageReport {
  /** notes du kit/basse du genre réinjectées */
  injectedNotes: number;
  /** pistes du genre ajoutées (kit absent du projet monde) */
  addedTracks: string[];
  message: string;
}

const GENRE_LAYER_ROLES = new Set(['kick', 'snare', 'clap', 'hat', 'openhat', 'perc', 'cymbal', 'bass']);

/**
 * Dosage monde×genre : réinjecte kit + basse du projet pré-monde dans les
 * patterns monde, densité (1-mix), vélocités légèrement retenues quand le
 * monde domine. Les notes monde ne sont jamais touchées. Déterministe par
 * graine : le tournoi et le veto régénèrent la même fusion.
 */
export function applyFusionDosage(
  preWorld: Project,
  world: Project,
  rawMix: number,
  seed: string,
  labels: { genreName: string; worldName: string },
): { project: Project; report: FusionDosageReport } {
  const mix = clampMix(rawMix);
  const genreShare = 1 - mix;
  if (genreShare <= 0.02) {
    return {
      project: world,
      report: {
        injectedNotes: 0, addedTracks: [],
        message: `Fusion ${labels.worldName} × ${labels.genreName} à ${Math.round(mix * 100)} % monde : système monde pur, kit du genre non réinjecté.`,
      },
    };
  }
  // Pattern source du genre : le plus dense (le hook), tuilé sur la
  // longueur de chaque pattern monde.
  const source = [...preWorld.patterns].sort((x, y) => {
    const count = (p: typeof x) => Object.values(p.notes).flat().length;
    return count(y) - count(x);
  })[0];
  if (!source) {
    return { project: world, report: { injectedNotes: 0, addedTracks: [], message: 'Fusion : aucun pattern genre source, dosage sans effet.' } };
  }
  const tracks: Track[] = [...world.tracks];
  const addedTracks: string[] = [];
  // Correspondance piste genre → piste du projet monde (même rôle, sinon
  // piste ajoutée telle quelle : la 808 trap sous le compás, c'est le but).
  const targetOf = new Map<string, Track>();
  for (const gt of preWorld.tracks) {
    if (!GENRE_LAYER_ROLES.has(gt.role)) continue;
    const sameRole = tracks.find((t) => t.role === gt.role && !addedTracks.includes(t.id)
      && ![...targetOf.values()].includes(t));
    if (gt.role === 'bass' || !sameRole) {
      // La basse monde a son preset (mutedbass…) : la 808 du genre vit sur
      // sa propre piste, dosée, sans écraser la basse du blueprint.
      const clone: Track = { ...gt, name: `${gt.name} (${labels.genreName})` };
      tracks.push(clone);
      addedTracks.push(clone.id);
      targetOf.set(gt.id, clone);
    } else {
      targetOf.set(gt.id, sameRole);
    }
  }
  let injected = 0;
  const velScale = 0.55 + genreShare * 0.45;
  const densityOf = (notes: number, length: number) => notes / Math.max(1, length);
  const sourceTotalDensity = densityOf(Object.values(source.notes).flat().length, source.length);
  const patterns = world.patterns.map((pattern, pi) => {
    // Marge globale : un rôle absent du monde (hat sous compás) a une
    // marge par rôle infinie alors que le cycle est déjà chargé —
    // le budget total borne l'empilement toutes couches confondues.
    const worldTotalDensity = densityOf(world.tracks
      .reduce((a, t) => a + (pattern.notes[t.id]?.length ?? 0), 0), pattern.length);
    const globalHeadroom = Math.max(0.15, Math.min(1,
      1 - worldTotalDensity / Math.max(1e-6, sourceTotalDensity * 1.3)));
    const notes: Record<string, Note[]> = { ...pattern.notes };
    for (const t of tracks) notes[t.id] = notes[t.id] ?? [];
    // Sections calmes du monde : le kit du genre y entre plus doucement.
    const sectionShare = genreShare * (0.45 + 0.55 * (pattern.energy ?? 0.7));
    for (const [genreTrackId, target] of targetOf) {
      const srcNotes = source.notes[genreTrackId] ?? [];
      if (!srcNotes.length) continue;
      const existing = new Set((notes[target.id] ?? []).map((n) => Math.round(n.step * 4)));
      // Dosage par marge de densité (inf4) : le kit du genre ne
      // s'empile plus sur un cycle déjà plein. Mesuré harnais v2 :
      // afrobeats×latin à 25 % monde = 105 attaques/mesure au sommet
      // (cible ≤ 65), deux basses pleines en parallèle, drums
      // 69,9/cycle pour ≈34 attendues. Budget d'injection ≈ densité
      // du genre moins ce que le monde joue déjà sur ce rôle (piste
      // ajoutée comprise : la 808 ne double pas un tumbao plein) ;
      // plancher 8 % pour garder la signature audible. Les notes
      // monde ne sont jamais touchées.
      const worldRoleNotes = tracks
        .filter((t) => t.role === target.role && !addedTracks.includes(t.id))
        .reduce((a, t) => a + (pattern.notes[t.id]?.length ?? 0), 0);
      const existingDensity = densityOf(worldRoleNotes, pattern.length);
      const sourceDensity = densityOf(srcNotes.length, source.length);
      const headroom = Math.max(0.08, Math.min(1,
        1 - existingDensity / Math.max(1e-6, sourceDensity * 1.15)));
      const added: Note[] = [];
      for (let tile = 0; tile * source.length < pattern.length; tile++) {
        for (const n of srcNotes) {
          const step = tile * source.length + n.step;
          if (step >= pattern.length) continue;
          // Les temps forts du genre passent presque toujours ; le reste
          // est dosé. C'est ce qui garde le groove lisible à 30 %.
          const strong = Math.round(step) % 8 === 0;
          const keepP = (strong ? Math.min(1, sectionShare * 1.8) : sectionShare)
            * (strong ? Math.max(headroom, 0.3) : headroom) * globalHeadroom;
          if (hash01(`${seed}|fusion|${pi}|${target.role}|${Math.round(step * 4)}|${n.pitch}`) > keepP) continue;
          if (existing.has(Math.round(step * 4))) continue; // pas de doublon sur la frappe monde
          added.push({
            step, len: Math.min(n.len, pattern.length - step), pitch: n.pitch,
            vel: Math.round(Math.min(1, n.vel * velScale) * 1000) / 1000,
            ...(n.slide ? { slide: true } : {}),
            ornament: `fusion ${labels.genreName}`,
          });
          injected++;
        }
      }
      if (added.length) {
        notes[target.id] = [...(notes[target.id] ?? []), ...added].sort((x, y) => x.step - y.step);
      }
    }
    return { ...pattern, notes };
  });
  return {
    project: { ...world, tracks, patterns },
    report: {
      injectedNotes: injected,
      addedTracks: tracks.filter((t) => addedTracks.includes(t.id)).map((t) => t.name),
      message: `Fusion ${labels.worldName} × ${labels.genreName} : ${Math.round(mix * 100)} % monde, ${injected} frappes kit/basse réinjectées sous le système monde.`,
    },
  };
}

