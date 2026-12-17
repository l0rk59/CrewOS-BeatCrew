// The mix engineer and the mastering engineer. Both start from rules of the
// style, then listen (offline renders) and correct with measurements.

import type { ChannelSettings, LoudnessGoal, MasterSettings, Project, TrackRole } from '../../core/types';
import { bandShares, combineBandShares, measureLoudness, spectralBalance, type BandShares } from '../../audio/dsp/analysis';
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
  clap: { lowCut: 160, reverb: 0.24, width: 0.35 },
  hat: { lowCut: 380, reverb: 0.05, eqHigh: 0.5, width: 0.4 },
  openhat: { lowCut: 320, reverb: 0.08, width: 0.5 },
  perc: { lowCut: 200, reverb: 0.1, width: 0.55 },
  cymbal: { lowCut: 400, reverb: 0.12, width: 0.65 },
  fx: { reverb: 0.35, width: 0.7 },
  bass: { lowCut: 22, comp: 0.2 },
  // sends différenciés (anti-cartoon : tout dans la même reverb = bouillie
  // brillante) : mélodie proche 0,18, accords 0,22, nappe loin 0,30.
  // Largeurs relevées (audit v3 : side/mid énergie 0,015-0,026 hors
  // amapiano, cible 0,04-0,08) : la copie side est passe-haut 250 Hz,
  // le grave reste mono (crossover master 120 Hz en plus).
  chords: { lowCut: 170, reverb: 0.22, eqLow: -2, chorus: 0.15, width: 0.65 },
  melody: { lowCut: 220, reverb: 0.18, width: 0.5 },
  counter: { lowCut: 250, reverb: 0.3, width: 0.8 },
  pad: { lowCut: 200, reverb: 0.3, chorus: 0.35, eqLow: -3, width: 0.85 },
  arp: { lowCut: 250, reverb: 0.25, delay: 0.18, width: 0.75 },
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
  chords: -9,
  melody: -7.5,
  counter: -11,
  pad: -12,
  arp: -9,
  sample: -4,
  chops: -4,
  voice: -3,
  audio: -5,
};

const PANS: Partial<Record<TrackRole, number[]>> = {
  hat: [0.22, -0.2],
  openhat: [-0.28, 0.25],
  perc: [0.42, -0.38, 0.32, -0.46],
  cymbal: [0.32],
  clap: [0.18, -0.18],
  // image quasi mono à l'audit v3 (side/mid 0,02 en trap) : mélodie
  // légèrement décentrée, accords/contre/arpège franchement ouverts,
  // kick/basse/snare au centre (mono <120 Hz conservé au master)
  melody: [0.14, -0.14],
  chords: [-0.3, 0.3],
  counter: [0.42, -0.42],
  arp: [-0.38, 0.38],
  pad: [0.18, -0.18],
};

/** Cible de loudness d'un rôle vs kick (LU), par genre. Exporté (tests). */
export function targetFor(role: TrackRole, genre: GenreProfile): number {
  let t = ROLE_TARGET[role];
  if (genre.id === 'lofi' && (role === 'chords' || role === 'melody')) t += 2.5;
  if ((genre.id === 'boombap' || genre.id === 'lofi') && (role === 'chops' || role === 'sample')) t += 1.5;
  // anti-cartoon, audit mesuré : sub 20-60 Hz ≈70 % de l'énergie contre
  // ~51 % en trap de référence et ~18 % en afro ; aigus afro ≈0 %.
  // Trap/drill : la 808 recule à -3,5 LU sous le kick (avant -1,5).
  if (['trap', 'drill', 'afrotrap', 'phonk', 'rage', 'jerseyclub'].includes(genre.id) && role === 'bass') t = -3.5;
  // Aigus trap mesurés v3 : >6 kHz à 3,6 % de l'énergie (cible ≤1,2),
  // hats métalliques + rolls. La cible hat trap descend à -14 LU (mesuré sur le hook ; le reste de l’excès d’air venait de la snare, voir garde-fou) ;
  // afro/amapiano gardent leur air remonté ci-dessous.
  if (['trap', 'drill', 'afrotrap', 'phonk', 'rage', 'jerseyclub'].includes(genre.id)) {
    if (role === 'hat') t = -14;
    if (role === 'openhat') t = -17;
    if (role === 'cymbal') t = -16;
  }
  // Afro/amapiano : le kick recule de 2 LU par rapport à la basse
  // (écart basse/kick -4 → -2 : log drum et basse électrique portent,
  // le kick ne masque plus tout), shaker/hat remontent à -6,5 et les
  // percussions à -8 pour rendre l'air >6 kHz qui manquait.
  if (['afrobeats', 'amapiano'].includes(genre.id)) {
    if (role === 'bass') t = -2;
    if (role === 'hat') t = -8.5;
    if (role === 'openhat') t = -8.5;
    if (role === 'perc') t = -8;
  }
  if (['house', 'ukg'].includes(genre.id) && role === 'bass') t -= 2.5;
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
    // eqHigh hats par genre : trap-family adoucie d'emblée (aigus v3 en
    // excès), afro/amapiano éclaircies (air revenu en v3, à préserver)
    if (t.role === 'hat' || t.role === 'openhat' || t.role === 'cymbal') {
      m.eqHigh = ['trap', 'drill', 'afrotrap', 'phonk', 'rage', 'jerseyclub'].includes(genre.id) ? -2
        : ['afrobeats', 'amapiano'].includes(genre.id) ? 1.5 : 0.5;
      if (['trap', 'drill', 'phonk', 'rage'].includes(genre.id) && t.role === 'hat') m.highCut = 12000;
    }
    if (t.role === 'kick' || t.role === 'snare' || t.role === 'clap') m.drive = genre.mix.drumDrive;
    if (t.role === 'bass') m.sidechain = genre.mix.sidechain;
    if (t.role === 'pad' || t.role === 'chords') m.sidechain = genre.mix.sidechain * (t.role === 'pad' ? 1 : 0.5);
    if (t.role === 'melody' && genre.hatRolls >= 0.3) m.delay = 0.14;
    // a melody whose phrase ends are thrown into the delay needs a send for the throws to be heard
    if (project.patterns.some((p) => p.automation?.[t.id]?.some((l) => l.param === 'delay' && l.points.length))) m.delay = Math.max(m.delay, 0.12);
    if (genre.id === 'lofi' && t.role !== 'kick' && t.role !== 'bass') m.highCut = 9000;
    // une percussion afro/amapiano reste sèche au premier plan (conga,
    // woodblock) pendant que les autres baignent : profondeur réelle
    if (['afrobeats', 'amapiano'].includes(genre.id) && t.role === 'perc' && k === 0) m.reverb = 0.02;
    m.phaser = 0;
    m.crush = 0;
    for (const [fx, amount, chance] of COLOUR[genre.id]?.[t.role] ?? []) if (rng.chance(chance)) m[fx] = amount;
    return { ...t, mixer: m };
  });
  return {
    ...project,
    tracks,
    // retours anti-cartoon : reverb sombre, pré-delay 45-70 ms selon le
    // genre, delay passe-bas ~3,4 kHz (tone 0,24) feedback 0,28
    fx: {
      ...project.fx,
      reverbSize: genre.mix.reverbSize,
      delaySteps: genre.mix.delaySteps,
      reverbTone: Math.min(project.fx.reverbTone, 0.42),
      reverbPredelayMs: ['trap', 'drill', 'phonk'].includes(genre.id) ? 64 : 52,
      delayFeedback: Math.min(project.fx.delayFeedback, 0.28),
      delayTone: Math.min(project.fx.delayTone, 0.24),
    },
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
  // Niveaux mesurés sur le HOOK (arrangement plein), pas sur le premier
  // pattern : mesuré sur l'intro, un hat épars recevait un fader +1 dB
  // puis écrasait le refrain d'aigus métalliques (audit v3 trap :
  // hat à -4,7 dB, 7 dB au-dessus du kick, >6 kHz à 3,6 %).
  const pattern = p.patterns.find((x) => x.part === 'hook' || x.part === 'drop' || x.part === 'loop')
    ?? p.patterns.find((x) => x.id === patternId) ?? p.patterns[0];
  if (pattern && patternId && pattern.id !== patternId) {
    lines.push(`Niveaux mesurés sur « ${pattern.name} » (arrangement plein), pas sur l’intro.`);
  }
  if (!ctx.render || !pattern) return { project: p, lines };
  const loud = new Map<string, number>();
  const toListen = p.tracks.filter((t) => (pattern.notes[t.id]?.length ?? 0) > 0);
  // 4 mesures mesurées (avant 2) : les cibles LU ne doivent pas dépendre
  // de la seule première boucle ; coût ~×2 sur des rendus 22 kHz courts
  const span = Math.min(pattern.length, 64);
  // a few renders at a time: each offline context renders on its own thread
  for (let i = 0; i < toListen.length; i += 3) {
    await yieldAndCheckAborted(ctx.signal);
    const batch = toListen.slice(i, i + 3);
    const levels = await Promise.all(
      batch.map(async (t) => {
        const audio = await ctx.render!(p, { mode: 'pattern', patternId: pattern.id, loops: 1, toStep: span, tracks: new Set([t.id]), neutralMaster: true, sampleRate: 22050, tail: 0.5 });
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
    // Fader borné à +2, et jamais positif pour une piste éparse dans
    // le hook (<4 notes) : mesurée quasi silencieuse là, elle recevait
    // +6 dB puis écrasait les sections où elle joue vraiment
    // (hat/arpège maqâm à +1 dB mesurés en v3).
    const sparse = (pattern.notes[t.id]?.length ?? 0) < 4;
    const fader = Math.max(-30, Math.min(sparse ? 0 : 2, refFader + target - (l - anchor)));
    lines.push(`${t.name} : ${l.toFixed(1)} LUFS seul → fader ${fader >= 0 ? '+' : ''}${fader.toFixed(1)} dB`);
    return { ...t, mixer: { ...t.mixer, volume: Math.round(fader * 10) / 10 } };
  });
  p = { ...p, tracks };
  // then the whole mix against the references: the faders and filters that cause a gap move
  const ref = reference ? referenceFromTrack(reference) : referenceFor(genre.id);
  if (ref) {
    checkAborted(ctx.signal);
    const audio = await ctx.render!(p, { mode: 'pattern', patternId: pattern.id, loops: 1, toStep: span, neutralMaster: true, sampleRate: 22050, tail: 0.5 });
    const tone = tonalBalance(audio);
    const gap = toneGaps(tone.db, tone.bands, ref);
    const moved = balanceAgainstReference(p, gap, lockedOf);
    p = moved.project;
    if (moved.lines.length) lines.push(`Comparé aux références (${ref.tracks > 1 ? `${ref.tracks} productions ${ref.style}` : ref.style}) :`, ...moved.lines);
  }
  // gain staging: the whole mix peaks at -6 dBFS into the master bus, so the glue
  // and the saturation work on a sane level and the limiter keeps the transients
  checkAborted(ctx.signal);
  const bus = await ctx.render!(p, { mode: 'pattern', patternId: pattern.id, loops: 1, toStep: span, neutralMaster: true, sampleRate: 22050, tail: 0.5 });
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
/**
 * Puissance totale d'une plage de bandes, en dB (somme des parts).
 * Anti-cartoon (audit Welch 2026-12-17) : l'ancien écart en moyenne de
 * dB par bande rendait un sub concentré invisible — 57 % de l'énergie
 * dans le seul tiers d'octave 50 Hz, bandes voisines vides, moyenne
 * « normale », aucune correction, 20-60 Hz à 70 % contre 45-55 % visés.
 * En puissance sommée, la concentration compte pour ce qu'elle pèse.
 */
function bandPowerDb(db: number[], bands: number[], lo: number, hi: number): number {
  let sum = 0;
  db.forEach((x, i) => { if (bands[i] >= lo && bands[i] <= hi) sum += Math.pow(10, x / 10); });
  return 10 * Math.log10(sum + 1e-12);
}

export function toneGaps(ours: number[], bands: number[], ref: StyleReference): { sub: number; lowMid: number; presence: number; high: number } {
  const gap = (lo: number, hi: number) =>
    (bandPowerDb(ours, bands, lo, hi) - bandPowerDb(ours, bands, 125, 1600))
    - (bandPowerDb(ref.spectrum.db, bands, lo, hi) - bandPowerDb(ref.spectrum.db, bands, 125, 1600));
  return { sub: gap(40, 100), lowMid: gap(200, 500), presence: gap(2000, 5000), high: gap(6300, 10000) };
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
    // plafonds relevés (anti-cartoon) : l'ancien -4,5 dB ne pouvait pas
    // corriger un sub à 70 % de l'énergie ; -8 dB max, remontée +2,5 max
    if (t.role === 'bass' && Math.abs(gap.sub) > 1.5 && !locked?.has('volume')) m.volume = r1(m.volume - (gap.sub > 0 ? Math.min(8, gap.sub * 0.85) : -Math.min(2.5, -gap.sub * 0.5)));
    if (['chords', 'pad', 'sample', 'chops', 'counter'].includes(t.role) && gap.lowMid > 1.5 && !locked?.has('lowCut')) m.lowCut = Math.round(Math.min(320, m.lowCut * (1 + 0.15 * Math.min(4, gap.lowMid))));
    if (['melody', 'counter', 'arp', 'chords'].includes(t.role) && Math.abs(gap.presence) > 1.5 && !locked?.has('eqHigh')) m.eqHigh = r1(Math.max(-4, Math.min(4, m.eqHigh - Math.sign(gap.presence) * Math.min(3, Math.abs(gap.presence) * 0.6))));
    // the bright machines (digital, hard) can leave the top 4 dB over the style: the hats take most of it.
    // Plafond +6 dB : en afro/amapiano l'aigu manquait presque entièrement
    // (>6 kHz ≈0 %), l'ancien +3,5 ne pouvait pas le rendre.
    if (['hat', 'openhat', 'cymbal'].includes(t.role) && Math.abs(gap.high) > 1.5 && !locked?.has('eqHigh')) m.eqHigh = r1(Math.max(-6, Math.min(6, m.eqHigh - Math.sign(gap.high) * Math.min(6, Math.abs(gap.high) * 0.85))));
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
  // the body of the mix (125 Hz - 1.6 kHz) is the anchor; half of each
  // power-weighted gap is corrected (voir bandPowerDb : un sub concentré
  // dans un tiers d'octave doit peser, pas se moyenner avec le vide)
  const move = (lo: number, hi: number, limit: number) => {
    const gap = (bandPowerDb(ref.spectrum.db, bands, lo, hi) - bandPowerDb(ref.spectrum.db, bands, 125, 1600))
      - (bandPowerDb(ours, bands, lo, hi) - bandPowerDb(ours, bands, 125, 1600));
    return Math.round(Math.max(-limit, Math.min(limit, 0.5 * gap)) * 10) / 10;
  };
  const eqHigh = move(6300, 10000, 5);
  // garde-fous spectraux asymétriques : on peut couper le sub jusqu'à
  // -6 dB (audit : 70 % d'énergie 20-60 Hz) mais jamais le regonfler
  // au-delà de +2 ; l'air peut monter à +5 (afro sans aigus), couper -3
  return {
    eqLow: Math.max(-6, Math.min(2, move(40, 100, 6))),
    eqLowMid: Math.max(-4, Math.min(2, move(200, 500, 4))),
    eqPresence: move(2000, 5000, 3.5),
    eqHigh: lofi ? Math.min(0, eqHigh) : Math.max(-3, eqHigh),
  };
}

/* ------------------------------------------------------------------ */
/* Garde-fou spectral explicite (anti-cartoon, audit Welch 2026-12-17) */
/* ------------------------------------------------------------------ */

/**
 * Cibles en parts d'énergie (Welch, voir bandShares) et side/mid.
 * Mesures v3 avant garde-fou : trap sub 68,4 % / air 3,60 % /
 * side-mid 0,020 ; afro 52,1 / 1,24 / 0,026 ; amapiano 36,6 / 1,09 /
 * 0,067 (déjà dans les cibles : le garde-fou ne doit pas le toucher) ;
 * maqâm blueprint 42,5 / 0,91 / 0,015 (cibles douces, pans du
 * blueprint intacts). Les références tierces d'octave ne voyaient pas
 * ces écarts : correction directe sur la part mesurée du hook.
 */
export interface SpectralTargets {
  sub: [number, number];
  air: [number, number];
  width: [number, number];
}

const TRAP_FAMILY = ['trap', 'drill', 'afrotrap', 'phonk', 'rage', 'jerseyclub'];

export function spectralTargetsFor(genreId: string, blueprint = false): SpectralTargets {
  if (blueprint) return { sub: [0.15, 0.5], air: [0, 0.012], width: [0.02, 0.09] };
  if (TRAP_FAMILY.includes(genreId)) return { sub: [0.45, 0.55], air: [0, 0.012], width: [0.04, 0.08] };
  if (genreId === 'afrobeats' || genreId === 'amapiano') return { sub: [0.25, 0.4], air: [0.003, 0.014], width: [0.04, 0.08] };
  return { sub: [0.25, 0.55], air: [0, 0.015], width: [0.03, 0.08] };
}

/** dB à appliquer à une bande pour passer de la part s à la part aim. */
function shareDb(s: number, aim: number): number {
  const sc = Math.max(0.0005, Math.min(0.95, s));
  return 10 * Math.log10((aim * (1 - sc)) / (sc * (1 - aim)));
}

const WIDTH_TARGET: Partial<Record<TrackRole, number>> = {
  melody: 0.5, chords: 0.65, counter: 0.8, arp: 0.75, pad: 0.85,
  hat: 0.4, openhat: 0.5, perc: 0.55, cymbal: 0.65, clap: 0.35,
  fx: 0.7, sample: 0.5, chops: 0.5, voice: 0.35,
};
const PAN_TARGET: Partial<Record<TrackRole, number>> = {
  melody: 0.14, chords: -0.3, counter: 0.42, arp: -0.38, pad: 0.18,
  hat: 0.22, openhat: -0.28, perc: 0.42, cymbal: 0.32, clap: 0.18,
};

/**
 * Une passe de correction bornée vers les cibles, depuis les parts
 * mesurées sur le hook rendu. Pur et testable : ne rend que des
 * réglages (faders basse/kick/hats, eqLow/eqHigh pistes et master,
 * highCut hats, pans/widths, largeur master), jamais de notes.
 * Verrous de Lorenzo respectés paramètre par paramètre.
 */
export function spectralGuardrail(
  p: Project,
  genre: GenreProfile,
  shares: BandShares,
  opts: { blueprint?: boolean; lockedOf?: LockedParamsOf; strength?: number } = {},
): { project: Project; lines: string[]; moved: boolean } {
  const targets = spectralTargetsFor(genre.id, opts.blueprint);
  const strength = opts.strength ?? 0.85;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
  const master: MasterSettings = { ...p.master };
  const lines: string[] = [];
  let moved = false;
  const counters: Partial<Record<TrackRole, number>> = {};

  // visée basse dans la fourchette : le morceau complet (couplets
  // épars) concentre plus de sub que le hook mesuré
  const subAim = targets.sub[0] + (targets.sub[1] - targets.sub[0]) * 0.25;
  const airAim = genre.id === 'afrobeats' || genre.id === 'amapiano' ? 0.008 : 0.0075;
  let subCut = 0;
  let subBoost = 0;
  if (shares.sub > targets.sub[1] || (!opts.blueprint && shares.sub > subAim + 0.04)) subCut = Math.min(7, -shareDb(shares.sub, subAim) * strength);
  else if (shares.sub < targets.sub[0] - 0.04) subBoost = Math.min(3, shareDb(shares.sub, subAim) * strength);
  let airCut = 0;
  if (shares.air > targets.air[1] || shares.air > airAim * 1.6) airCut = Math.min(9, -shareDb(shares.air, airAim) * strength);
  const airBoost = shares.air < targets.air[0] ? 1 : 0;
  const widthLow = shares.sideMid < Math.max(targets.width[0], (targets.width[0] + targets.width[1]) / 2 - 0.01);
  const widthHigh = shares.sideMid > targets.width[1] - 0.01;

  const tracks = p.tracks.map((t) => {
    const k = counters[t.role] ?? 0;
    counters[t.role] = k + 1;
    const locked = opts.lockedOf?.(t);
    const m = { ...t.mixer };
    const before = JSON.stringify(m);
    if (subCut > 0.15) {
      if (t.role === 'bass') {
        if (!locked?.has('volume')) m.volume = r1(clamp(m.volume - Math.min(4, 0.45 * subCut), -40, 6));
        if (!locked?.has('eqLow')) m.eqLow = r1(clamp(m.eqLow - Math.min(1.5, 0.2 * subCut), -6, 6));
      }
      if (t.role === 'kick') {
        if (!locked?.has('volume')) m.volume = r1(clamp(m.volume - Math.min(6.5, 1.1 * subCut), -40, 6));
        if (!locked?.has('eqLow')) m.eqLow = r1(clamp(m.eqLow - Math.min(3.5, 0.55 * subCut), -6, 6));
      }
    }
    if (subBoost > 0.15 && t.role === 'bass' && !locked?.has('volume')) {
      m.volume = r1(clamp(m.volume + Math.min(2, 0.5 * subBoost), -40, 6));
    }
    if (airCut > 0.15) {
      if (['hat', 'openhat', 'cymbal'].includes(t.role)) {
        if (!locked?.has('eqHigh')) m.eqHigh = r1(clamp(m.eqHigh - Math.min(8, 1.2 * airCut), -8, 6));
        if (airCut > 1.5 && !locked?.has('highCut')) {
          m.highCut = Math.min(m.highCut, TRAP_FAMILY.includes(genre.id) ? 8000 : airCut > 2 ? 9000 : 11000);
        }
        if (!locked?.has('volume')) {
          m.volume = r1(clamp(m.volume - Math.min(5, 0.5 * airCut), -40, 6));
        }
      }
      if (['snare', 'clap'].includes(t.role)) {
        if (!locked?.has('eqHigh')) m.eqHigh = r1(clamp(m.eqHigh - Math.min(8, 1.2 * airCut), -8, 6));
        if (airCut > 1.5 && !locked?.has('highCut')) m.highCut = Math.min(m.highCut, 9000);
      }
      if (['melody', 'counter', 'arp'].includes(t.role) && !locked?.has('eqHigh')) {
        m.eqHigh = r1(clamp(m.eqHigh - Math.min(5, 0.6 * airCut), -6, 6));
      }
      if (t.role === 'perc') {
        if (!locked?.has('eqHigh')) m.eqHigh = r1(clamp(m.eqHigh - Math.min(6, 0.8 * airCut), -8, 6));
        if (airCut > 1.5 && !locked?.has('highCut')) m.highCut = Math.min(m.highCut, 10000);
      }
    }
    if (airBoost && ['hat', 'openhat'].includes(t.role) && !locked?.has('eqHigh')) {
      m.eqHigh = r1(clamp(m.eqHigh + 2, -7, 6));
    }
    if (widthLow) {
      // les rôles larges remontent un peu : dans l'intro amapiano le
      // pad mesuré sur le drop était inaudible face au kick/hat mono,
      // ouvrir les pans ne suffisait pas (side/mid song 0,030)
      if (['melody', 'chords', 'counter', 'arp', 'pad'].includes(t.role) && !locked?.has('volume')) {
        const boost = clamp(2.5 * Math.log2(0.055 / Math.max(shares.sideMid, 0.004)), 0, 3);
        m.volume = r1(clamp(m.volume + boost, -40, 6));
      }
      const wTarget = WIDTH_TARGET[t.role];
      if (wTarget !== undefined && !locked?.has('width')) {
        m.width = Math.round(Math.max(m.width ?? 0, wTarget) * 100) / 100;
      }
      // pans du blueprint = palette documentée, jamais écrasés ici
      const panBase = PAN_TARGET[t.role];
      if (panBase !== undefined && !opts.blueprint && !locked?.has('pan')) {
        const target = (k % 2 === 1 ? -panBase : panBase);
        if (Math.abs(m.pan) < Math.abs(target)) m.pan = target;
      }
    }
    if (JSON.stringify(m) !== before) moved = true;
    return { ...t, mixer: m };
  });

  if (subCut > 0.15) {
    const before = master.eqLow;
    master.eqLow = r1(clamp(master.eqLow - Math.min(3, 0.35 * subCut), -7, 2));
    // le corps 120-500 remonte un peu : la part sub baisse aussi par
    // le dénominateur, et le mix gagne l'assise qui manquait (60-120
    // trap à 10 % contre 28 % en référence)
    master.eqLowMid = r1(clamp((master.eqLowMid ?? 0) + Math.min(1.5, 0.35 * subCut), -4, 2.5));
    if (master.eqLow !== before) moved = true;
    lines.push(`sub 20-60 Hz à ${(shares.sub * 100).toFixed(1)} % de l’énergie (cible ${Math.round(targets.sub[0] * 100)}-${Math.round(targets.sub[1] * 100)} %) → basse/kick reculés, eqLow master ${master.eqLow >= 0 ? '+' : ''}${master.eqLow.toFixed(1)} dB, corps bas-médium +${Math.min(1.5, 0.35 * subCut).toFixed(1)} dB.`);
  }
  if (subBoost > 0.15) {
    master.eqLow = r1(clamp(master.eqLow + Math.min(1.5, 0.4 * subBoost), -7, 2));
    moved = true;
    lines.push(`sub 20-60 Hz à ${(shares.sub * 100).toFixed(1)} % (cible ${Math.round(targets.sub[0] * 100)}-${Math.round(targets.sub[1] * 100)} %) → basse et eqLow master remontés doucement.`);
  }
  if (airCut > 0.15) {
    master.eqHigh = r1(clamp(master.eqHigh - Math.min(6, 0.7 * airCut), -6, 5));
    moved = true;
    lines.push(`aigus >6 kHz à ${(shares.air * 100).toFixed(2)} % (cible ≤${(targets.air[1] * 100).toFixed(1)} %) → hats adoucis (eqHigh/highCut${TRAP_FAMILY.includes(genre.id) ? '/niveau' : ''}), mélodie/contre/arpège et eqHigh master ${master.eqHigh >= 0 ? '+' : ''}${master.eqHigh.toFixed(1)} dB.`);
  }
  if (airBoost) {
    master.eqHigh = r1(clamp(master.eqHigh + 1.2, -5, 5));
    moved = true;
    lines.push(`aigus >6 kHz à ${(shares.air * 100).toFixed(2)} % (air afro/amapiano à préserver ≥${(targets.air[0] * 100).toFixed(1)} %) → hats et eqHigh master éclaircis.`);
  }
  if (widthLow || widthHigh) {
    const aim = Math.min(0.05, (targets.width[0] + targets.width[1]) / 2);
    const before = master.width;
    master.width = Math.round(clamp(master.width * Math.sqrt(aim / Math.max(shares.sideMid, 0.004)), 0.85, 1.75) * 100) / 100;
    if (master.width !== before) moved = true;
    if (widthLow) {
      lines.push(`largeur side/mid à ${shares.sideMid.toFixed(3)} (cible ${targets.width[0]}-${targets.width[1]}) → pans/widths mélodie-accords-contre-arpège ouverts, largeur master ×${master.width.toFixed(2)} (mono <120 Hz conservé).`);
    } else {
      lines.push(`largeur side/mid à ${shares.sideMid.toFixed(3)} (cible ${targets.width[0]}-${targets.width[1]}) → largeur master ramenée à ×${master.width.toFixed(2)}.`);
    }
  }
  return { project: { ...p, tracks, master }, lines, moved };
}

/** Sets the master chain and drives the limiter to the style's loudness. */
export async function autoMaster(project: Project, genre: GenreProfile, ctx: AgentContext, reference?: ReferenceTrack, lockedOf?: LockedParamsOf): Promise<MasterReport> {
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
      : genre.id === 'phonk' || genre.id === 'rage' ? 0.3 : 0.18,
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
    const audio = await ctx.render!(p, { mode: 'pattern', patternId, loops: 1, sampleRate: 22050, tail: 0.5, toStep });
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
    if (lowShare > 0.72) master.eqLow = -5;
    else if (lowShare > 0.6) master.eqLow = -3;
    else if (lowShare < 0.35) master.eqLow = 1.5;
    if (m.balance.high + m.balance.air < 0.04 && genre.id !== 'lofi') master.eqHigh = 2.5;
    else if (m.balance.high + m.balance.air > 0.3) master.eqHigh = -2;
  }
  // Garde-fou spectral explicite : parts d'énergie Welch rendues à
  // 44,1 kHz (à 22,05 l'air >11 kHz serait invisible), corrections
  // bornées par genre, re-mesure, 2 passes max. C'est lui qui tient
  // les cibles sub/air/largeur que les tiers d'octave ne voyaient pas.
  // Mesuré sur les patterns représentatifs du morceau (les 4 plus
  // joués, pondérés énergie × mesures), pas seulement le hook :
  // l'intro amapiano kick/hat/pad concentrait le sub et l'air hors
  // du drop pourtant dans les cibles (audit v3).
  {
    p = { ...p, master: { ...master } };
    const targets = spectralTargetsFor(genre.id, !!palette);
    const barsByPattern = new Map<string, number>();
    for (const sec of p.sections) {
      barsByPattern.set(sec.patternId, (barsByPattern.get(sec.patternId) ?? 0) + sec.bars);
    }
    const reps = [...barsByPattern.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([id, bars]) => ({ id, bars }))
      .filter(({ id }) => p.patterns.some((x) => x.id === id));
    if (reps.length === 0 && patternId) reps.push({ id: patternId, bars: 8 });
    for (let pass = 0; pass < 2; pass++) {
      checkAborted(ctx.signal);
      const parts: Array<{ shares: BandShares; weight: number }> = [];
      for (const rep of reps) {
        const repPattern = p.patterns.find((x) => x.id === rep.id);
        const audio = await ctx.render!(p, { mode: 'pattern', patternId: rep.id, loops: 1, sampleRate: 44100, tail: 0.5, toStep: Math.min(repPattern?.length ?? toStep, 128) });
        parts.push({ shares: bandShares(audio), weight: rep.bars });
      }
      const shares = combineBandShares(parts);
      lines.push(
        `Garde-fou spectral (patterns représentatifs mesurés) : sub 20-60 ${(shares.sub * 100).toFixed(1)} % (cible ${Math.round(targets.sub[0] * 100)}-${Math.round(targets.sub[1] * 100)}), 60-120 ${(shares.low * 100).toFixed(1)} %, 120-500 ${(shares.lowMid * 100).toFixed(1)} %, >6 kHz ${(shares.air * 100).toFixed(2)} % (cible ≤${(targets.air[1] * 100).toFixed(1)}), side/mid ${shares.sideMid.toFixed(3)} (cible ${targets.width[0]}-${targets.width[1]}).`,
      );
      const g = spectralGuardrail(p, genre, shares, {
        blueprint: !!palette, lockedOf, strength: pass === 0 ? 0.95 : 0.95,
      });
      if (!g.moved) {
        lines.push('Dans les cibles spectrales : aucune correction du garde-fou.');
        break;
      }
      p = g.project;
      Object.assign(master, p.master);
      lines.push(...g.lines);
    }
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
