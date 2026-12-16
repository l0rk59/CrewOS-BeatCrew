// The mix engineer and the mastering engineer. Both start from rules of the
// style, then listen (offline renders) and correct with measurements.

import type { ChannelSettings, LoudnessGoal, MasterSettings, Project, TrackRole } from '../../core/types';
import { measureLoudness, spectralBalance } from '../../audio/dsp/analysis';
import { stereoWidth, tonalBalance } from '../../audio/dsp/listen';
import type { GenreId, GenreProfile } from '../genres';
import { referenceFor, referenceFromTrack, type StyleReference } from './references';
import { checkAborted, yieldAndCheckAborted, type AgentContext, type ReferenceTrack } from '../types';
import { Rng } from '../../core/random';
import { blueprintById } from '../../crewos/core/worldMusic';

// width: mono-safe spread above 250 Hz. Kick, bass and snare stay in the centre;
// what surrounds them opens up, as in the productions the crew listened to
const ROLE_RULES: Record<TrackRole, Partial<ChannelSettings>> = {
  kick: { lowCut: 25, eqLow: 1, comp: 0.25 },
  snare: { lowCut: 90, reverb: 0.18, comp: 0.2, eqHigh: 1 },
  clap: { lowCut: 160, reverb: 0.24, width: 0.25 },
  hat: { lowCut: 380, reverb: 0.05, eqHigh: 1.5, width: 0.3 },
  openhat: { lowCut: 320, reverb: 0.08, width: 0.4 },
  perc: { lowCut: 200, reverb: 0.15, width: 0.45 },
  cymbal: { lowCut: 400, reverb: 0.12, width: 0.6 },
  fx: { reverb: 0.35, width: 0.7 },
  bass: { lowCut: 22, comp: 0.2 },
  chords: { lowCut: 170, reverb: 0.28, eqLow: -2, chorus: 0.15, width: 0.5 },
  melody: { lowCut: 220, reverb: 0.3, width: 0.25 },
  counter: { lowCut: 250, reverb: 0.42, width: 0.6 },
  pad: { lowCut: 200, reverb: 0.48, chorus: 0.35, eqLow: -3, width: 0.8 },
  arp: { lowCut: 250, reverb: 0.25, delay: 0.18, width: 0.55 },
  sample: { lowCut: 110, reverb: 0.08, eqLow: -1.5, width: 0.45 },
  chops: { lowCut: 110, reverb: 0.08, eqLow: -1.5, width: 0.4 },
  voice: { lowCut: 80, reverb: 0.22, delay: 0.12, comp: 0.35, eqHigh: 1 },
  audio: { lowCut: 40, reverb: 0.1, comp: 0.15 },
};

/** Loudness of each role relative to the kick, in LU. */
const ROLE_TARGET: Record<TrackRole, number> = {
  kick: 0,
  bass: -1.5,
  snare: -2.5,
  clap: -3.5,
  hat: -10,
  openhat: -12,
  perc: -11,
  cymbal: -14,
  fx: -10,
  chords: -8,
  melody: -6.5,
  counter: -11,
  pad: -12,
  arp: -9,
  sample: -4,
  chops: -4,
  voice: -3,
  audio: -5,
};

const PANS: Partial<Record<TrackRole, number[]>> = {
  hat: [0.18, -0.15],
  openhat: [-0.25, 0.22],
  perc: [0.4, -0.35, 0.3],
  cymbal: [0.3],
  counter: [-0.3, 0.3],
  arp: [0.25, -0.25],
};

function targetFor(role: TrackRole, genre: GenreProfile): number {
  let t = ROLE_TARGET[role];
  if (genre.id === 'lofi' && (role === 'chords' || role === 'melody')) t += 2.5;
  if ((genre.id === 'boombap' || genre.id === 'lofi') && (role === 'chops' || role === 'sample')) t += 1.5;
  if (['house', 'ukg', 'amapiano', 'afrobeats'].includes(genre.id) && role === 'bass') t -= 2.5;
  if (genre.id === 'dnb' && role === 'bass') t -= 1;
  return t;
}

/**
 * Colour effects a style uses now and then, per role: [effect, amount, chance].
 * A lo-fi Rhodes through a bit crusher, a phaser on deep house chords...
 */
const COLOUR: Partial<Record<GenreId, Partial<Record<TrackRole, Array<['phaser' | 'crush', number, number]>>>>> = {
  lofi: { chords: [['crush', 0.3, 0.45]], melody: [['crush', 0.25, 0.3]], pad: [['phaser', 0.3, 0.3]] },
  boombap: { chops: [['crush', 0.22, 0.35]], sample: [['crush', 0.22, 0.35]], chords: [['phaser', 0.25, 0.15]] },
  house: { chords: [['phaser', 0.3, 0.3]], pad: [['phaser', 0.35, 0.3]] },
  ukg: { chords: [['phaser', 0.25, 0.25]] },
  dnb: { pad: [['phaser', 0.35, 0.35]] },
  rnb: { pad: [['phaser', 0.25, 0.2]], chords: [['phaser', 0.2, 0.15]] },
  trap: { pad: [['phaser', 0.2, 0.2]] },
  phonk: { chords: [['crush', 0.3, 0.4]], melody: [['crush', 0.25, 0.3]] },
  rage: { melody: [['crush', 0.2, 0.25]] },
  jerseyclub: { melody: [['crush', 0.25, 0.25]] },
};

/** Applies the style's rules to every channel (no listening). */
export function ruleMix(project: Project, genre: GenreProfile): Project {
  const hasBass = project.tracks.some((t) => t.role === 'bass');
  const rng = new Rng(((project.crew?.seed ?? 1) * 31 + 7) >>> 0);
  const counters: Partial<Record<TrackRole, number>> = {};
  const tracks = project.tracks.map((t) => {
    const k = counters[t.role] ?? 0;
    counters[t.role] = k + 1;
    const rule = ROLE_RULES[t.role];
    const pans = PANS[t.role];
    const m: ChannelSettings = {
      ...t.mixer,
      eqLow: 0,
      eqMid: 0,
      eqHigh: 0,
      reverb: 0,
      delay: 0,
      chorus: 0,
      width: 0,
      comp: 0,
      drive: 0,
      sidechain: 0,
      pan: pans ? pans[k % pans.length] : 0,
      ...rule,
    };
    if (!hasBass && (t.role === 'chords' || t.role === 'pad' || t.role === 'chops' || t.role === 'sample')) m.lowCut = 40;
    if (t.role === 'kick' || t.role === 'snare' || t.role === 'clap') m.drive = genre.mix.drumDrive;
    if (t.role === 'bass') m.sidechain = genre.mix.sidechain;
    if (t.role === 'pad' || t.role === 'chords') m.sidechain = genre.mix.sidechain * (t.role === 'pad' ? 1 : 0.5);
    if (t.role === 'melody' && genre.hatRolls >= 0.3) m.delay = 0.14;
    // a melody whose phrase ends are thrown into the delay needs a send for the throws to be heard
    if (project.patterns.some((p) => p.automation?.[t.id]?.some((l) => l.param === 'delay' && l.points.length))) m.delay = Math.max(m.delay, 0.12);
    if (genre.id === 'lofi' && t.role !== 'kick' && t.role !== 'bass') m.highCut = 9000;
    m.phaser = 0;
    m.crush = 0;
    for (const [fx, amount, chance] of COLOUR[genre.id]?.[t.role] ?? []) if (rng.chance(chance)) m[fx] = amount;
    return { ...t, mixer: m };
  });
  return {
    ...project,
    tracks,
    fx: { ...project.fx, reverbSize: genre.mix.reverbSize, delaySteps: genre.mix.delaySteps },
  };
}

export interface MixReport {
  project: Project;
  lines: string[];
}

/** Paramètres verrouillés d'une piste (verrous de Lorenzo, jamais écrasés). */
export type LockedParamsOf = (track: Project['tracks'][number]) => ReadonlySet<string>;

/**
 * Rules, then levels from what each track actually sounds like.
 * Ordre du pipeline (vague 2) : le rack d'effets auto s'insère entre
 * ruleMix et measuredMix (voir producer.mixMasterMeasured) pour que le
 * mix mesuré, le mastering et la review portent exactement sur le
 * projet livré — aucun paramètre ne change après le master.
 */
export async function autoMix(
  project: Project, genre: GenreProfile, ctx: AgentContext,
  patternId?: string, reference?: ReferenceTrack, lockedOf?: LockedParamsOf,
): Promise<MixReport> {
  const ruled = ruleMix(project, genre);
  const measured = await measuredMix(ruled, genre, ctx, patternId, reference, lockedOf);
  return {
    project: measured.project,
    lines: ['EQ, panoramique, envois et sidechain réglés pour le style.', ...measured.lines],
  };
}

/**
 * Partie mesurée du mix : niveaux piste par piste, balance tonale vs
 * références, gain staging. Ne touche jamais un paramètre verrouillé
 * (volume/lowCut/eqHigh compris) quand lockedOf est fourni.
 */
export async function measuredMix(
  project: Project, genre: GenreProfile, ctx: AgentContext,
  patternId?: string, reference?: ReferenceTrack, lockedOf?: LockedParamsOf,
): Promise<MixReport> {
  let p = project;
  const lines: string[] = [];
  const pattern = p.patterns.find((x) => x.id === patternId) ?? p.patterns[0];
  if (!ctx.render || !pattern) return { project: p, lines };
  const loud = new Map<string, number>();
  const toListen = p.tracks.filter((t) => (pattern.notes[t.id]?.length ?? 0) > 0);
  const span = Math.min(pattern.length, 32);
  // a few renders at a time: each offline context renders on its own thread
  for (let i = 0; i < toListen.length; i += 3) {
    await yieldAndCheckAborted(ctx.signal);
    const batch = toListen.slice(i, i + 3);
    const levels = await Promise.all(
      batch.map(async (t) => {
        const audio = await ctx.render!(p, { mode: 'pattern', patternId: pattern.id, loops: 1, toStep: span, tracks: new Set([t.id]), neutralMaster: true, sampleRate: 22050, tail: 0.3 });
        return [t.id, measureLoudness(audio).lufs] as const;
      }),
    );
    for (const [id, l] of levels) if (l > -69) loud.set(id, l);
  }
  if (loud.size === 0) return { project: p, lines };
  const kick = p.tracks.find((t) => t.role === 'kick' && loud.has(t.id));
  const refId = kick?.id ?? [...loud.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const anchor = loud.get(refId)!;
  // the kick sits at -6 dB: the mix keeps headroom for the master chain
  const refFader = -6;
  const tracks = p.tracks.map((t) => {
    const l = loud.get(t.id);
    if (l === undefined || lockedOf?.(t).has('volume')) return t;
    const target = targetFor(t.role, genre);
    const fader = Math.max(-30, Math.min(6, refFader + target - (l - anchor)));
    lines.push(`${t.name} : ${l.toFixed(1)} LUFS seul → fader ${fader >= 0 ? '+' : ''}${fader.toFixed(1)} dB`);
    return { ...t, mixer: { ...t.mixer, volume: Math.round(fader * 10) / 10 } };
  });
  p = { ...p, tracks };
  // then the whole mix against the references: the faders and filters that cause a gap move
  const ref = reference ? referenceFromTrack(reference) : referenceFor(genre.id);
  if (ref) {
    checkAborted(ctx.signal);
    const audio = await ctx.render!(p, { mode: 'pattern', patternId: pattern.id, loops: 1, toStep: span, neutralMaster: true, sampleRate: 22050, tail: 0.3 });
    const tone = tonalBalance(audio);
    const gap = toneGaps(tone.db, tone.bands, ref);
    const moved = balanceAgainstReference(p, gap, lockedOf);
    p = moved.project;
    if (moved.lines.length) lines.push(`Comparé aux références (${ref.tracks > 1 ? `${ref.tracks} productions ${ref.style}` : ref.style}) :`, ...moved.lines);
  }
  // gain staging: the whole mix peaks at -6 dBFS into the master bus, so the glue
  // and the saturation work on a sane level and the limiter keeps the transients
  checkAborted(ctx.signal);
  const bus = await ctx.render!(p, { mode: 'pattern', patternId: pattern.id, loops: 1, toStep: span, neutralMaster: true, sampleRate: 22050, tail: 0.3 });
  const peak = measureLoudness(bus).peakDb;
  if (peak > -60) {
    const trim = Math.round(Math.max(-24, Math.min(12, BUS_PEAK - peak)) * 10) / 10;
    if (Math.abs(trim) >= 0.5) {
      p = { ...p, tracks: p.tracks.map((t) => (t.mixer.volume <= -59 || lockedOf?.(t).has('volume') ? t : { ...t, mixer: { ...t.mixer, volume: Math.round(Math.max(-40, Math.min(6, t.mixer.volume + trim)) * 10) / 10 } })) };
      lines.push(`Gain staging : le mix culminait à ${peak >= 0 ? '+' : ''}${peak.toFixed(1)} dBFS à l’entrée du master → tous les faders ${trim > 0 ? '+' : ''}${trim.toFixed(1)} dB (crête à ${BUS_PEAK} dBFS : de la place pour la glue, la saturation et le limiteur).`);
    }
  }
  return { project: p, lines };
}

/** Where the mix peaks at the master's input, dBFS. */
const BUS_PEAK = -6;

/** Gaps of a tonal balance against a reference (ours minus theirs, dB), the body of the mix as anchor. */
export function toneGaps(ours: number[], bands: number[], ref: StyleReference): { sub: number; lowMid: number; presence: number; high: number } {
  const diff = ours.map((x, i) => x - ref.spectrum.db[i]);
  const mean = (lo: number, hi: number) => {
    const xs = diff.filter((_, i) => bands[i] >= lo && bands[i] <= hi);
    return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  };
  const body = mean(125, 1600);
  return { sub: mean(40, 100) - body, lowMid: mean(200, 500) - body, presence: mean(2000, 5000) - body, high: mean(6300, 10000) - body };
}

/** What a mix engineer does about each gap: the 808 level, the low cut of the keys, the top of the leads and hats. */
export function balanceAgainstReference(
  p: Project,
  gap: { sub: number; lowMid: number; presence: number; high: number },
  lockedOf?: LockedParamsOf,
): { project: Project; lines: string[] } {
  const lines: string[] = [];
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const tracks = p.tracks.map((t) => {
    const locked = lockedOf?.(t);
    const m = { ...t.mixer };
    if (t.role === 'bass' && Math.abs(gap.sub) > 1.5 && !locked?.has('volume')) m.volume = r1(m.volume - (gap.sub > 0 ? Math.min(4.5, gap.sub * 0.7) : -Math.min(2, -gap.sub * 0.5)));
    if (['chords', 'pad', 'sample', 'chops', 'counter'].includes(t.role) && gap.lowMid > 1.5 && !locked?.has('lowCut')) m.lowCut = Math.round(Math.min(320, m.lowCut * (1 + 0.15 * Math.min(4, gap.lowMid))));
    if (['melody', 'counter', 'arp', 'chords'].includes(t.role) && Math.abs(gap.presence) > 1.5 && !locked?.has('eqHigh')) m.eqHigh = r1(Math.max(-3, Math.min(3, m.eqHigh - Math.sign(gap.presence) * Math.min(2, Math.abs(gap.presence) * 0.5))));
    // the bright machines (digital, hard) can leave the top 4 dB over the style: the hats take most of it
    if (['hat', 'openhat', 'cymbal'].includes(t.role) && Math.abs(gap.high) > 1.5 && !locked?.has('eqHigh')) m.eqHigh = r1(Math.max(-5, Math.min(4, m.eqHigh - Math.sign(gap.high) * Math.min(3.5, Math.abs(gap.high) * 0.7))));
    return { ...t, mixer: m };
  });
  const fmt = (x: number) => `${x > 0 ? '+' : ''}${x.toFixed(1)} dB`;
  if (Math.abs(gap.sub) > 1.5) lines.push(`grave ${fmt(gap.sub)} → basse ${gap.sub > 0 ? 'baissée' : 'remontée'}`);
  if (gap.lowMid > 1.5) lines.push(`bas-médium ${fmt(gap.lowMid)} (boue) → coupe-bas des claviers et samples remontés`);
  if (Math.abs(gap.presence) > 1.5) lines.push(`présence ${fmt(gap.presence)} → aigus des mélodies ${gap.presence > 0 ? 'adoucis' : 'ouverts'}`);
  if (Math.abs(gap.high) > 1.5) lines.push(`extrême aigu ${fmt(gap.high)} → charleys ${gap.high > 0 ? 'adoucis' : 'éclaircis'}`);
  return { project: { ...p, tracks }, lines };
}

export interface MasterReport {
  project: Project;
  lines: string[];
  lufs?: number;
  /** the loudness aimed at (the style's, held back to keep the punch) */
  target?: number;
}

/** Master EQ moves (dB) that bring a tonal balance towards the style's reference, gently. */
export function matchTone(ours: number[], bands: number[], ref: StyleReference, lofi: boolean): { eqLow: number; eqLowMid: number; eqPresence: number; eqHigh: number } {
  const diff = ref.spectrum.db.map((x, i) => x - ours[i]);
  const mean = (lo: number, hi: number) => {
    const xs = diff.filter((_, i) => bands[i] >= lo && bands[i] <= hi);
    return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  };
  // the body of the mix (125 Hz - 1.6 kHz) is the anchor; half of each gap is corrected
  const body = mean(125, 1600);
  const move = (lo: number, hi: number, limit: number) => Math.round(Math.max(-limit, Math.min(limit, 0.5 * (mean(lo, hi) - body))) * 10) / 10;
  const eqHigh = move(6300, 10000, 3);
  return { eqLow: move(40, 100, 3), eqLowMid: move(200, 500, 3), eqPresence: move(2000, 5000, 2.5), eqHigh: lofi ? Math.min(0, eqHigh) : eqHigh };
}

/** Sets the master chain and drives the limiter to the style's loudness. */
export async function autoMaster(project: Project, genre: GenreProfile, ctx: AgentContext, reference?: ReferenceTrack): Promise<MasterReport> {
  // Palette monde complète (vague 3) : quand le projet porte un
  // blueprint, le master suit SA palette (compression, saturation,
  // largeur, plafond, présence/air, loudness) au lieu d'être écrasé
  // par les valeurs du genre de base. La mesure corrige ensuite.
  const blueprint = project.crew?.worldDeep?.blueprintId
    ? blueprintById(project.crew.worldDeep.blueprintId) : undefined;
  const palette = blueprint?.mix;
  const ref = reference ? referenceFromTrack(reference) : palette ? undefined : referenceFor(genre.id);
  const master: MasterSettings = {
    ...project.master,
    glue: palette
      ? Math.max(0.05, Math.min(0.85, (palette.compression.ratio - 1) / 3.2 + (palette.compression.thresholdDb + 18) / 60))
      : genre.mix.glue,
    saturation: palette ? palette.saturationDrive
      : genre.id === 'phonk' || genre.id === 'rage' ? 0.3 : 0.15,
    lofi: palette ? 0 : genre.mix.lofi,
    // the limiter works on samples: 0.4 dB of margin keeps inter-sample peaks under -1 dBTP
    ceiling: palette ? Math.min(-1.2, palette.ceilingDbtpApprox - 0.4) : -1.4,
    width: palette
      ? Math.max(0.85, Math.min(1.3, palette.width + 0.15))
      : genre.id === 'lofi' || genre.id === 'boombap' ? 0.95 : ['house', 'dnb', 'ukg', 'amapiano'].includes(genre.id) ? 1.15 : 1.05,
    drive: 0,
    eqLow: 0,
    eqLowMid: 0,
    eqPresence: palette ? palette.presenceDb : 0,
    eqHigh: palette ? palette.airDb : 0,
    volume: 0,
  };
  let p: Project = { ...project, master };
  const lines: string[] = [`Chaîne master : glue ${Math.round(master.glue * 100)} %, saturation ${Math.round(master.saturation * 100)} %${master.lofi ? `, vinyle ${Math.round(master.lofi * 100)} %` : ''}, plafond ${master.ceiling} dBFS${palette ? `, largeur ×${master.width.toFixed(2)}, présence ${palette.presenceDb >= 0 ? '+' : ''}${palette.presenceDb} dB, air ${palette.airDb >= 0 ? '+' : ''}${palette.airDb} dB — palette du blueprint « ${blueprint!.name} » (compression ${palette.compression.ratio}:1 @ ${palette.compression.thresholdDb} dB, mono sous ${palette.monoBelowHz} Hz, cible ${palette.loudnessTargetLufsApprox} LUFS)` : ''}.`];
  if (!ctx.render) return { project: p, lines };
  // the loudest part (the hook) decides the level; four bars of it are enough to measure
  const hook = p.patterns.find((x) => x.part === 'hook' || x.part === 'drop' || x.part === 'loop') ?? p.patterns[0];
  const patternId = hook?.id;
  const toStep = Math.min(hook?.length ?? 64, 64);
  const measure = async () => {
    const audio = await ctx.render!(p, { mode: 'pattern', patternId, loops: 1, sampleRate: 22050, tail: 0.3, toStep });
    return { loud: measureLoudness(audio), balance: spectralBalance(audio, 80), tone: tonalBalance(audio), stereo: stereoWidth(audio) };
  };
  checkAborted(ctx.signal);
  let m = await measure();
  lines.push(`Écoute avant mastering : ${m.loud.lufs.toFixed(1)} LUFS, crête ${m.loud.truePeakDb.toFixed(1)} dBTP, largeur ${(m.stereo.width * 100).toFixed(1)} %.`);
  if (ref) {
    // tone and width from the productions the crew listened to
    const eq = matchTone(m.tone.db, m.tone.bands, ref, master.lofi > 0.3);
    Object.assign(master, eq);
    const want = ref.width.median;
    master.width = Math.round(Math.max(0.9, Math.min(1.45, master.width * Math.sqrt(want / Math.max(m.stereo.width, 1e-4)))) * 100) / 100;
    lines.push(
      `${ref.tracks > 1 ? `Comparé à ${ref.tracks} productions ${ref.style} écoutées` : `Comparé à ta référence ${ref.style}`} : EQ bas ${fmtDb(eq.eqLow)}, bas-médium ${fmtDb(eq.eqLowMid)}, présence ${fmtDb(eq.eqPresence)}, aigus ${fmtDb(eq.eqHigh)} ; largeur ×${master.width} (référence ${(want * 100).toFixed(1)} %).`,
    );
  } else {
    // tone: tame or lift the extremes
    const lowShare = m.balance.sub + m.balance.low;
    if (lowShare > 0.72) master.eqLow = -1.5;
    else if (lowShare < 0.35) master.eqLow = 1.5;
    if (m.balance.high + m.balance.air < 0.04 && genre.id !== 'lofi') master.eqHigh = 1.5;
    else if (m.balance.high + m.balance.air > 0.3) master.eqHigh = -1;
  }
  // loud, but never at the cost of the punch: the limiter may only shave a few dB
  // off the peaks (the productions the crew listened to keep 9-10 dB between
  // their peaks and their loudest moments)
  const goal = master.loudness ?? 'balanced';
  const budget = LIMITER_BUDGET[goal];
  const target = palette
    ? goal === 'streaming' ? Math.min(palette.loudnessTargetLufsApprox, -13)
      : goal === 'balanced' ? palette.loudnessTargetLufsApprox
        : Math.min(-9, palette.loudnessTargetLufsApprox + 2)
    : goal === 'streaming' ? Math.min(genre.mix.lufs, -13) : goal === 'balanced' ? Math.min(genre.mix.lufs, -9.5) : genre.mix.lufs;
  // where the peaks and the loudness sit before the limiter: measured 12 dB under it
  p = { ...p, master: { ...master, drive: -12 } };
  checkAborted(ctx.signal);
  const probe = await measure();
  const peakPre = probe.loud.truePeakDb + 12;
  const lufsPre = probe.loud.lufs + 12;
  // the limiter starts 2 dB under the ceiling; it may take `budget` dB off the highest peaks
  const maxDrive = Math.round(Math.max(-12, master.ceiling - 2 + budget - peakPre) * 10) / 10;
  const aim = Math.min(target, lufsPre + maxDrive);
  master.drive = Math.round(Math.max(-20, Math.min(maxDrive, aim - lufsPre)) * 10) / 10;
  p = { ...p, master: { ...master } };
  checkAborted(ctx.signal);
  m = await measure();
  for (let i = 0; i < 3; i++) {
    const delta = aim - m.loud.lufs;
    if (Math.abs(delta) < 0.4 || (delta > 0 && master.drive >= maxDrive)) break;
    master.drive = Math.round(Math.max(-20, Math.min(maxDrive, master.drive + delta * 0.85)) * 10) / 10;
    p = { ...p, master: { ...master } };
    checkAborted(ctx.signal);
    m = await measure();
  }
  const psr = m.loud.truePeakDb - m.loud.shortTermMax;
  if (aim < target - 0.4) lines.push(`Je m’arrête à ${aim.toFixed(1)} LUFS au lieu de ${target.toFixed(1)} : plus fort, le limiteur écraserait le punch (${budget} dB de réduction au plus en mode ${GOAL_FR[goal]}).`);
  lines.push(
    `Après : ${m.loud.lufs.toFixed(1)} LUFS (cible ${target.toFixed(1)}), crête ${m.loud.truePeakDb.toFixed(1)} dBTP, punch (crête / 3 s les plus forts) ${psr.toFixed(1)} dB, largeur ${(m.stereo.width * 100).toFixed(1)} %, gain dans le limiteur ${master.drive >= 0 ? '+' : ''}${master.drive.toFixed(1)} dB.`,
  );
  return { project: { ...p, master: { ...master } }, lines, lufs: m.loud.lufs, target: aim };
}

/** dB the limiter may take off the peaks, per loudness goal. */
const LIMITER_BUDGET: Record<LoudnessGoal, number> = { streaming: 1.5, balanced: 3, loud: 6 };
const GOAL_FR: Record<LoudnessGoal, string> = { streaming: 'streaming', balanced: 'équilibré', loud: 'fort' };

function fmtDb(x: number): string {
  return `${x > 0 ? '+' : ''}${x.toFixed(1)} dB`;
}
