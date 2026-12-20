// Sound sources: sample playback, the polyphonic synth, the bass / 808 voice.
// Every function schedules a note at an exact context time and returns a
// Voice, which the scheduler uses for choke groups and monophonic tracks.

import type { BassPatch, InternalPluginInstance, SynthPatch, Timbre } from '../../core/types';
import { automationSegments, effectiveParamValue, INSTRUMENT_PLUGIN_FAMILIES } from '../plugins/realtime';
import { TIMBRES, timbrePerformance, timbreWaveform } from '../dsp/timbres';
import { zoneRate, type SfZone } from '../soundfont';
import { dbToGain, midiToFreq } from '../../core/theory';
import { hash32 } from '../../core/util';
import { driveCurve, holdAt } from './graph';
import { disconnectNodes, disconnectWhenEnded } from './disconnect';

export { disconnectNodes, disconnectWhenEnded, type DisconnectableNode, type EndableSource } from './disconnect';

/** Custom waveforms of the spectral timbres, per audio context, timbre and root (every three semitones). */
const timbreWaves = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>();

function timbreWave(
  ctx: BaseAudioContext, timbre: Timbre, pitch: number, vel = 0.65, seed = 0,
): { wave: PeriodicWave; ratio: number } {
  const root = Math.round(pitch / 3) * 3;
  // vélocité spectrale quantifiée en 5 couches + phases seedées en
  // pool de 4 prises : doux et fort n'ont plus le même spectre, et
  // deux répétitions ne rejouent pas la même forme d'onde en phase.
  const layer = Math.round(Math.max(0, Math.min(1, vel)) * 4) / 4;
  const take = ((Math.floor(seed) % 4) + 4) % 4;
  let byKey = timbreWaves.get(ctx);
  if (!byKey) {
    byKey = new Map();
    timbreWaves.set(ctx, byKey);
  }
  const key = `${timbre}|${root}|${layer}|${take}`;
  let wave = byKey.get(key);
  if (!wave) {
    const { real, imag } = timbreWaveform(timbre, midiToFreq(root), ctx.sampleRate, {
      velocity: layer, seed: take * 2654435761 + root,
    });
    wave = ctx.createPeriodicWave(real, imag);
    if (byKey.size >= 384) byKey.delete(byKey.keys().next().value!);
    byKey.set(key, wave);
  }
  return { wave, ratio: TIMBRES[timbre].ratio };
}


/** Constantes anti-cartoon 808/log drum (exportées pour tests ciblés).
 * Itération v3 mesurée : fondamental ~49 Hz = 57 % de l'énergie du mix,
 * 60-120 Hz à 10 % contre 28 % en référence trap. Les harmoniques 2/3
 * deviennent de vraies composantes (sinus 0,36/0,18, fondamental 0,80)
 * pour répartir l'énergie vers 60-500 Hz au lieu de la concentrer
 * sous 60 Hz ; tau resserré 0,25-0,36 s. */
export const BASS_808 = { gritHighpassHz: 150, tauMin: 0.25, tauMax: 0.36, fund: 0.8, harm2: 0.36, harm3: 0.18 } as const;
export const LOG_DRUM = { dropSemitones: 4, dropTau: 0.035, knockHz: 580, knockGain: 0.45, bodyHz: 250 } as const;

/**
 * Couche sub-octave du log drum (suite v11, stems base 078c164) :
 * le log FM seul mesurait 0,1 % d'énergie en 20-60 Hz et 96 % en
 * corps 60-120 — sa fondamentale (65-104 Hz sur le hook) ne peut
 * pas porter le sub visé (25-40 %), seul le kick le portait et le
 * bodyCut le reculait. Le log réel empile une queue sub 30-60 Hz
 * de 400-600 ms sous la note (pratique documentée, voir README
 * preuves) : sinus à f/2, gain plein quand f/2 tombe en 45-60 Hz,
 * éteint quand la fondamentale est déjà grave (f/2 < 30 Hz =
 * infra inaudible qui mange le headroom sans porter le sub).
 */
export function logSubGain(freq: number): number {
  const t = Math.max(0, Math.min(1, (freq - 55) / 35));
  return Math.round(0.55 * t * 1000) / 1000;
}

/**
 * Brillance continue selon la vélocité (v4) : un instrument réel
 * s'ouvre quand on le joue plus fort, sans saut de couche. Facteur de
 * cutoff borné 0,62 (vel 0, sombre) → 1,37 (vel 1, ouvert), ≈1,0 à
 * vel 0,65 (le niveau de jeu habituel garde l'équilibre v3). Même
 * courbe pour synthé, zones échantillonnées et modèles : la dynamique
 * de phrase posée par l'interprétation devient timbre, en continu.
 */
export function velocityBrightness(vel: number): number {
  const v = Math.max(0, Math.min(1, Number.isFinite(vel) ? vel : 0.6));
  return 0.62 + 0.75 * Math.pow(v, 1.6);
}

/** Cutoff effectif : patch × suivi de clavier doux × brillance vélocité. */
export function brightnessCutoff(cutoff: number, pitch: number, vel: number): number {
  return Math.min(18000, cutoff * Math.pow(midiToFreq(pitch) / 261.6, 0.3) * velocityBrightness(vel));
}

export interface Voice {
  /** scheduled end of the sound (context time) */
  end: number;
  /** quick fade-out at time t (choke, mono cut, stop) */
  choke(t: number): void;
  /** normal release at time t (key released) */
  release(t: number): void;
}

export interface NotePlay {
  when: number;
  end: number;
  pitch: number;
  vel: number;
  chain?: Array<{ when: number; end: number; pitch: number; vel: number }>;
  /** ornement rendu : courbe de hauteur en cents (t s depuis l'attaque) */
  pitchCurve?: Array<{ t: number; cents: number }>;
  /** ornement rendu : tremolo AM */
  tremolo?: { hz: number; depth: number };
  /** ornement rendu : vibrato tardif */
  lateVibrato?: { delay: number; cents: number; hz: number };
  /**
   * Variante d'exécution par note (v6) : micro-désaccord, brillance,
   * niveau et attaque légèrement différents à chaque répétition,
   * déterministes (même projet = même rendu). C'est le round-robin
   * des instruments modélisés/synthé, qui rejouaient le même buffer
   * ou la même phase d'oscillateur à l'identique.
   */
  variant?: { cents: number; bright: number; gain: number; attack: number; seed?: number };
}

/** Variante déterministe d'une note : hash piste/pas/hauteur. */
export function noteVariant(trackId: string, step: number, pitch: number): NonNullable<NotePlay['variant']> {
  const h = hash32(`${trackId}|${Math.round(step * 4)}|${pitch}`) | 0;
  const u = (salt: number) => {
    let x = (h ^ Math.imul(salt, 2654435761)) >>> 0;
    x ^= x >> 13; x = Math.imul(x, 1274126177); x ^= x >> 16;
    return (x >>> 0) / 4294967295;
  };
  return {
    cents: (u(1) - 0.5) * 9,
    bright: 0.9 + u(2) * 0.22,
    gain: 0.96 + u(3) * 0.08,
    attack: 0.8 + u(4) * 0.5,
    seed: h >>> 0,
  };
}

/** Courbe d'ornement sur le detune des oscillateurs (cents). */
function applyOrnamentDetune(oscs: Array<{ node: OscillatorNode }>, n: NotePlay): void {
  if (n.pitchCurve?.length) {
    for (const o of oscs) {
      const base = o.node.detune.value;
      o.node.detune.setValueAtTime(base + n.pitchCurve[0].cents, n.when);
      for (const pt of n.pitchCurve.slice(1)) {
        o.node.detune.linearRampToValueAtTime(base + pt.cents, n.when + pt.t);
      }
    }
  }
}

/** Vibrato tardif + tremolo : LFO créés seulement si l'ornement les demande. */
function ornamentLfos(
  ctx: BaseAudioContext, n: NotePlay,
  detuneTargets: OscillatorNode[], tremTarget: GainNode | null,
  nodes: AudioNode[], sources: AudioScheduledSourceNode[],
): void {
  if (n.lateVibrato && detuneTargets.length) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = n.lateVibrato.hz;
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(0, n.when);
    depth.gain.linearRampToValueAtTime(n.lateVibrato.cents, n.when + n.lateVibrato.delay + 0.25);
    lfo.connect(depth);
    for (const o of detuneTargets) depth.connect(o.detune);
    nodes.push(lfo, depth);
    sources.push(lfo);
  }
  if (n.tremolo && tremTarget) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = n.tremolo.hz;
    const depth = ctx.createGain();
    depth.gain.value = n.tremolo.depth * 0.5;
    tremTarget.gain.value = 1 - n.tremolo.depth * 0.5;
    lfo.connect(depth).connect(tremTarget.gain);
    nodes.push(lfo, depth);
    sources.push(lfo);
  }
}

/** Passe-haut de choke (aigus d'abord) inséré entre voix et sortie. */
function chokeFilter(ctx: BaseAudioContext, dest: AudioNode): BiquadFilterNode {
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 120;
  hp.Q.value = 0.5;
  hp.connect(dest);
  return hp;
}
function chokeRamp(hp: BiquadFilterNode, t: number, fade: number): void {
  hp.frequency.setValueAtTime(Math.max(120, hp.frequency.value), t);
  hp.frequency.exponentialRampToValueAtTime(9000, t + fade);
}

function safeStop(node: AudioScheduledSourceNode, t: number): void {
  try {
    node.stop(t);
  } catch {
    /* not started or already stopped */
  }
}

export interface BufferPlay {
  when: number;
  rate: number;
  gain: number;
  /** seconds into the buffer */
  offset?: number;
  /** context time at which the note ends (release starts) */
  endAt?: number;
  attack?: number;
  release?: number;
  loop?: boolean;
  loopStart?: number;
  loopEnd?: number;
  /** called once the source has ended (the chain disconnects right after) */
  onEnded?: () => void;
  /** ornement : courbe de hauteur en cents -> playbackRate */
  pitchCurve?: Array<{ t: number; cents: number }>;
  tremolo?: { hz: number; depth: number };
  /** enveloppe sampler plugin : decay vers sustain après l'attaque */
  decay?: number;
  sustain?: number;
  /** fondu entrant égal-puissance (clips audio/crossfade), secondes */
  fadeInSec?: number;
  /** fondu sortant égal-puissance finissant à endAt, secondes */
  fadeOutSec?: number;
  /**
   * Choke musical (hat fermé qui étouffe l'ouvert) : fondu de cette
   * durée, aigus d'abord (passe-haut qui monte pendant le fondu),
   * au lieu de la coupure 5 ms qui cliquait et sonnait « gate ».
   */
  chokeFadeSec?: number;
  /** panoramique de cette prise (section de cordes étalée) */
  pan?: number;
  /** glide de chaîne : taux de lecture visés aux temps donnés */
  chainRates?: Array<{ when: number; rate: number }>;
  glideSec?: number;
}

export function playBuffer(ctx: BaseAudioContext, dest: AudioNode, buffer: AudioBuffer, p: BufferPlay): Voice {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const rate = Math.max(0.05, Math.min(16, p.rate));
  src.playbackRate.value = rate;
  if (p.pitchCurve?.length) {
    src.playbackRate.setValueAtTime(rate * Math.pow(2, p.pitchCurve[0].cents / 1200), p.when);
    for (const pt of p.pitchCurve.slice(1)) {
      src.playbackRate.linearRampToValueAtTime(rate * Math.pow(2, pt.cents / 1200), p.when + pt.t);
    }
  }
  if (p.chainRates?.length) {
    let prev = rate;
    for (const c of p.chainRates) {
      src.playbackRate.setValueAtTime(prev, c.when);
      src.playbackRate.exponentialRampToValueAtTime(
        Math.max(0.05, Math.min(16, c.rate)), c.when + Math.max(0.01, p.glideSec ?? 0.05));
      prev = c.rate;
    }
  }
  const offset = Math.max(0, Math.min(buffer.duration - 0.001, p.offset ?? 0));
  if (p.loop) {
    src.loop = true;
    src.loopStart = p.loopStart ?? offset;
    src.loopEnd = p.loopEnd ?? buffer.duration;
  }
  const g = ctx.createGain();
  const att = Math.max(0.0005, p.attack ?? 0.0008);
  const rel = Math.max(0.003, p.release ?? 0.02);
  const natural = p.loop ? Infinity : p.when + (buffer.duration - offset) / rate;
  let endAt = p.endAt ?? natural;
  if (!Number.isFinite(endAt)) endAt = p.when + 8;
  endAt = Math.max(p.when + att + 0.002, endAt);
  const peak = Math.max(0, p.gain);
  const fadeIn = Math.max(0, p.fadeInSec ?? 0);
  if (fadeIn > att) {
    // égal-puissance : sin, le crossfade de deux clips garde l'énergie
    const curve = new Float32Array(33);
    for (let i = 0; i < curve.length; i++) curve[i] = peak * Math.sin((i / (curve.length - 1)) * Math.PI / 2);
    g.gain.setValueCurveAtTime(curve, p.when, fadeIn);
  } else {
    g.gain.setValueAtTime(0, p.when);
    g.gain.linearRampToValueAtTime(peak, p.when + att);
  }
  if (p.sustain !== undefined && p.sustain < 0.999) {
    g.gain.setTargetAtTime(peak * Math.max(0, p.sustain), p.when + att,
      Math.max(0.005, (p.decay ?? 0.4) / 3));
  }
  let stopAt = natural;
  const fadeOut = Math.max(0, p.fadeOutSec ?? 0);
  if (fadeOut > rel && endAt - fadeOut > p.when) {
    const curve = new Float32Array(33);
    for (let i = 0; i < curve.length; i++) curve[i] = peak * Math.cos((i / (curve.length - 1)) * Math.PI / 2);
    g.gain.setValueCurveAtTime(curve, endAt - fadeOut, fadeOut);
    stopAt = endAt + 0.01;
  } else if (endAt < natural) {
    g.gain.setValueAtTime(peak, endAt);
    g.gain.linearRampToValueAtTime(0, endAt + rel);
    stopAt = endAt + rel + 0.01;
  }
  // choke aigus d'abord : passe-haut inséré seulement si demandé
  let chokeHp: BiquadFilterNode | null = null;
  let outNode: AudioNode = dest;
  if (p.chokeFadeSec) {
    chokeHp = chokeFilter(ctx, dest);
    outNode = chokeHp;
  }
  if (p.pan) {
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, p.pan));
    panner.connect(outNode);
    outNode = panner;
  }
  let tremNode: GainNode | null = null;
  if (p.tremolo) {
    tremNode = ctx.createGain();
    const lfo = ctx.createOscillator();
    lfo.frequency.value = p.tremolo.hz;
    const depth = ctx.createGain();
    depth.gain.value = p.tremolo.depth * 0.5;
    tremNode.gain.value = 1 - p.tremolo.depth * 0.5;
    lfo.connect(depth).connect(tremNode.gain);
    g.connect(tremNode).connect(outNode);
    lfo.start(p.when);
    lfo.stop((p.endAt ?? p.when + 8) + 0.1);
    src.addEventListener('ended', () => disconnectNodes(chokeHp ? [tremNode!, lfo, depth, chokeHp] : [tremNode!, lfo, depth]));
  } else {
    g.connect(outNode);
  }
  src.connect(g);
  src.start(p.when, offset);
  src.stop(stopAt + 0.01);
  if (p.onEnded) src.onended = () => p.onEnded?.();
  disconnectWhenEnded([src], chokeHp ? [src, g, chokeHp] : [src, g]);
  const voice: Voice = {
    end: stopAt,
    choke(t: number) {
      if (t >= voice.end) return;
      holdAt(g.gain, t);
      const fade = p.chokeFadeSec ?? 0;
      if (fade > 0.008 && chokeHp) {
        // les aigus partent d'abord (la cymbale s'étouffe sous la main),
        // le corps suit en fondu 20-40 ms : pas de clic, pas de gate
        chokeRamp(chokeHp, t, fade);
        g.gain.setTargetAtTime(0, t, fade / 3);
        safeStop(src, t + fade * 2.4 + 0.01);
        voice.end = t + fade * 2.4 + 0.01;
      } else {
        g.gain.setTargetAtTime(0, t, 0.005);
        safeStop(src, t + 0.04);
        voice.end = t + 0.04;
      }
    },
    release(t: number) {
      if (t >= voice.end) return;
      holdAt(g.gain, t);
      g.gain.setTargetAtTime(0, t, rel / 3);
      safeStop(src, t + rel * 2.5 + 0.02);
      voice.end = t + rel * 2.5 + 0.02;
    },
  };
  return voice;
}

/**
 * A modelled instrument note: the rendered sample (nearest root, shifted by
 * at most 1.5 semitones), through the patch's filter, envelope and gain.
 */
/**
 * One zone of a SoundFont preset: the recorded sample at the note's pitch,
 * its loop for long notes, its own volume envelope and level, the track's
 * brightness (filter) and gain on top.
 */
/** What a track sets on top of a recorded zone: brightness, level, release. */
export type ZoneTone = Pick<SynthPatch, 'cutoff' | 'filterType' | 'reso' | 'gain' | 'attack' | 'release'>;

export function playZone(ctx: BaseAudioContext, dest: AudioNode, patch: ZoneTone, n: NotePlay, buffer: AudioBuffer, z: SfZone, keyTrack = true, chokeFadeSec = 0): Voice {
  const nodes: AudioNode[] = [];
  let input: AudioNode = dest;
  let chokeHp: BiquadFilterNode | null = null;
  if (chokeFadeSec > 0.008) {
    chokeHp = chokeFilter(ctx, dest);
    input = chokeHp;
    nodes.push(chokeHp);
  }
  if (patch.cutoff < 17000) {
    const filt = ctx.createBiquadFilter();
    filt.type = patch.filterType;
    filt.Q.value = patch.reso;
    filt.frequency.value = keyTrack
      ? brightnessCutoff(patch.cutoff, n.pitch, n.vel)
      : Math.min(18000, patch.cutoff * velocityBrightness(n.vel));
    filt.connect(input);
    input = filt;
    nodes.push(filt);
  }
  if (Math.abs(z.pan) > 0.01) {
    const pan = ctx.createStereoPanner();
    pan.pan.value = z.pan;
    pan.connect(input);
    input = pan;
    nodes.push(pan);
  }
  const sr = buffer.sampleRate;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = Math.max(0.05, Math.min(16, zoneRate(z, n.pitch)));
  const start = Math.max(0, Math.min(buffer.length - 2, z.start)) / sr;
  const endFrame = z.end < 0 ? buffer.length : Math.max(z.start + 2, Math.min(buffer.length, z.end));
  // loopEnd 0 (SFZ sans loop_end) = boucler jusqu'à la fin du sample
  const loopEndFrame = z.loopEnd > z.loopStart + 8 ? Math.min(z.loopEnd, buffer.length) : buffer.length;
  const looped = z.loop && loopEndFrame > z.loopStart + 8;
  if (looped) {
    src.loop = true;
    src.loopStart = z.loopStart / sr;
    src.loopEnd = loopEndFrame / sr;
  }
  const env = ctx.createGain();
  // SFZ : gain signé (volume + calibration) et courbe amp_veltrack ;
  // SF2/SF3 : atténuation et courbe historique, inchangées
  const velCurve = z.velTrack !== undefined
    ? Math.pow(Math.max(0.001, Math.min(1, n.vel)), 1.5 * z.velTrack)
    : 0.15 + 0.85 * n.vel * n.vel;
  const level = dbToGain(patch.gain - z.attenuation + (z.gainDb ?? 0)) * velCurve * 0.7;
  const when = n.when;
  const end = Math.max(when + 0.01, n.end);
  // the track can soften the attack (swells), never sharpen the recording
  const attack = Math.max(0.001, Math.min(4, Math.max(z.attack, patch.attack)));
  const hold = Math.min(4, z.hold);
  // release SFZ non clampée à 6 s (releaseCap=30) : la relâche longue
  // d'un instrument enregistré fait partie du son adulte
  const release = Math.max(0.02, Math.min(z.releaseCap ?? 6, Math.max(z.release, patch.release * 0.5)));
  env.gain.setValueAtTime(0, when);
  env.gain.linearRampToValueAtTime(level, when + attack);
  env.gain.setValueAtTime(level, when + attack + hold);
  env.gain.setTargetAtTime(level * z.sustain, when + attack + hold, Math.max(0.005, z.decay / 3));
  // a sample without a loop ends when it ends ; one_shot (SFZ) ignore
  // la fin de note et va au bout du sample, comme un coup de batterie.
  // loop_sustain : WebAudio ne sait pas sortir de la boucle à la
  // relâche (loop n'est pas un AudioParam) ; la boucle continue sous
  // le fondu de release, différence inaudible sous le fondu, dite ici.
  const natural = looped && !z.oneShot ? Infinity : when + (endFrame / sr - start) / src.playbackRate.value;
  const releaseAt = z.oneShot ? natural : Math.min(end, natural);
  env.gain.setTargetAtTime(0, releaseAt, release / 3);
  const stopAt = Math.min(natural, releaseAt + release * 2.5) + 0.02;
  src.connect(env).connect(input);
  src.start(when, start);
  src.stop(stopAt);
  nodes.push(src, env);
  disconnectWhenEnded([src], nodes);
  const voice: Voice = {
    end: stopAt,
    choke(t: number) {
      if (t >= voice.end) return;
      holdAt(env.gain, t);
      if (chokeHp) {
        chokeRamp(chokeHp, t, chokeFadeSec);
        env.gain.setTargetAtTime(0, t, chokeFadeSec / 3);
        safeStop(src, t + chokeFadeSec * 2.4 + 0.01);
        voice.end = t + chokeFadeSec * 2.4 + 0.01;
      } else {
        env.gain.setTargetAtTime(0, t, 0.006);
        safeStop(src, t + 0.05);
        voice.end = t + 0.05;
      }
    },
    release(t: number) {
      if (t >= voice.end) return;
      holdAt(env.gain, t);
      env.gain.setTargetAtTime(0, t, release / 3);
      safeStop(src, t + release * 2.5 + 0.02);
      voice.end = t + release * 2.5 + 0.02;
    },
  };
  return voice;
}

export interface ModelPlayOptions {
  loopStart?: number;
  loopEnd?: number;
  detuneCents?: number;
  gainScale?: number;
  attackSec?: number;
  releaseSec?: number;
  chainRates?: Array<{ when: number; rate: number }>;
  glideSec?: number;
}

export function playModel(
  ctx: BaseAudioContext, dest: AudioNode, patch: SynthPatch, n: NotePlay,
  buffer: AudioBuffer, root: number, opts: ModelPlayOptions = {},
): Voice {
  const nodes: AudioNode[] = [];
  let input: AudioNode = dest;
  if (patch.cutoff < 17000) {
    const filt = ctx.createBiquadFilter();
    filt.type = patch.filterType;
    filt.Q.value = patch.reso;
    // brillance continue selon la vélocité (pas de saut de couche)
    filt.frequency.value = Math.min(18000, brightnessCutoff(patch.cutoff, n.pitch, n.vel) * (n.variant?.bright ?? 1));
    filt.connect(dest);
    input = filt;
    nodes.push(filt);
  }
  // inf23 : pas de gain « out » en série — le gain du patch est
  // replié dans l'enveloppe de playBuffer (linéaire, même produit,
  // un nœud de moins par note modélisée).
  return playBuffer(ctx, input, buffer, {
    when: n.when,
    rate: Math.pow(2, (n.pitch - root) / 12 + ((n.variant?.cents ?? 0) + (opts.detuneCents ?? 0)) / 1200),
    gain: (0.25 + 0.75 * n.vel) * 0.62 * (n.variant?.gain ?? 1) * (opts.gainScale ?? 1)
      * dbToGain(patch.gain),
    endAt: Math.max(n.when + 0.01, n.end),
    attack: Math.max(0.0008, (opts.attackSec ?? patch.attack) * (n.variant?.attack ?? 1)),
    release: Math.max(0.02, opts.releaseSec ?? patch.release),
    loop: opts.loopEnd !== undefined,
    loopStart: opts.loopStart,
    loopEnd: opts.loopEnd,
    chainRates: opts.chainRates,
    glideSec: opts.glideSec,
    pitchCurve: n.pitchCurve,
    tremolo: n.tremolo,
    onEnded: () => disconnectNodes(nodes),
  });
}

/**
 * Calibration de niveau des buffers soutenus (archet/vent) face aux
 * wavetables qu'ils remplacent, mesurée sur démos A/B mêmes partitions
 * (2026-12-17) : cordes/violoncelle sortaient 5,1 dB sous l'ancien
 * rendu, vents à +0,4 dB — corrigé ici plutôt que dans le modèle
 * (le mix/ear a été calibré sur l'ancien niveau).
 */
export const SUSTAINED_GAIN: Partial<Record<Timbre, number>> = {
  // lot inst2 : rayonnement archet 2 pôles = RMS cordes +~2 dB mesuré
  // (même crête normalisée), gain compensé 1,9 -> 1,55 ; violoncelle
  // RMS inchangé mesuré, vents inchangés (souffle seul retouché)
  strings: 1.55, cello: 1.75, flute: 0.95, sax: 0.9, clarinet: 0.95, brass: 0.85, horn: 0.9,
};

export interface SustainedPart {
  buffer: AudioBuffer;
  loopStart: number;
  loopEnd: number;
  detuneCents: number;
}

/**
 * Note soutenue physique : 1 à 3 prises bouclées désaccordées
 * (section de cordes / pupitre) à travers le filtre du patch, avec
 * son enveloppe de filtre (le cuivre s'ouvre à l'attaque) et le
 * glide de chaîne des vents mono en taux de lecture.
 */
export function playSustained(
  ctx: BaseAudioContext, dest: AudioNode, patch: SynthPatch, n: NotePlay,
  parts: SustainedPart[], root: number,
): Voice {
  const perf = patch.timbre ? timbrePerformance(patch.timbre) : null;
  const nodes: AudioNode[] = [];
  let input: AudioNode = dest;
  if (patch.cutoff < 17000) {
    const filt = ctx.createBiquadFilter();
    filt.type = patch.filterType;
    filt.Q.value = patch.reso;
    const base = Math.min(18000, brightnessCutoff(patch.cutoff, n.pitch, n.vel) * (n.variant?.bright ?? 1));
    if (patch.envAmt > 0.01) {
      const top = Math.min(19000, base * Math.pow(2, patch.envAmt));
      const sus = Math.min(19000, base * Math.pow(2, patch.envAmt * patch.fSustain));
      filt.frequency.setValueAtTime(base, n.when);
      filt.frequency.linearRampToValueAtTime(top, n.when + Math.max(0.001, patch.fAttack));
      filt.frequency.setTargetAtTime(sus, n.when + Math.max(0.001, patch.fAttack), Math.max(0.003, patch.fDecay / 3));
    } else {
      filt.frequency.value = base;
    }
    filt.connect(dest);
    input = filt;
    nodes.push(filt);
  }
  // inf23 : gain du patch replié dans l'enveloppe de chaque prise
  // (voir playModel), pas de gain « out » partagé en série.
  const baseRate = Math.pow(2, (n.pitch - root) / 12);
  const chainRates = n.chain?.map((c) => ({
    when: c.when, rate: baseRate * Math.pow(2, (c.pitch - n.pitch) / 12),
  }));
  let remaining = parts.length;
  const voices = parts.map((part, i) => playBuffer(ctx, input, part.buffer, {
    when: n.when,
    rate: baseRate * Math.pow(2, ((n.variant?.cents ?? 0) + part.detuneCents) / 1200),
    gain: (0.25 + 0.75 * n.vel) * 0.62 * (n.variant?.gain ?? 1)
      * (patch.timbre ? SUSTAINED_GAIN[patch.timbre] ?? 1 : 1) / Math.sqrt(parts.length)
      * dbToGain(patch.gain),
    endAt: Math.max(n.when + 0.01, n.end),
    // l'attaque du geste est dans le buffer ; le patch garde son swell
    attack: Math.max(0.001, Math.min(patch.attack, Math.max(patch.attack * 0.6, (perf?.attackMs ?? 30) / 1000))),
    release: Math.max(0.03, patch.release, (perf?.releaseMs ?? 0) / 1000),
    loop: true, loopStart: part.loopStart, loopEnd: part.loopEnd,
    chainRates, glideSec: Math.max(0.015, patch.glide || 0.05),
    pitchCurve: n.pitchCurve, tremolo: n.tremolo,
    // section étalée comme l'unison wavetable qu'elle remplace
    // (side/mid mesuré effondré 0,112 -> 0,008 sans panoramique)
    pan: parts.length > 1 ? (i / (parts.length - 1) - 0.5) * 1.1 : 0,
    onEnded: () => { if (--remaining <= 0) disconnectNodes(nodes); },
  }));
  const voice: Voice = {
    end: Math.max(...voices.map((v) => v.end)),
    choke(t: number) { for (const v of voices) v.choke(t); voice.end = Math.min(voice.end, t + 0.06); },
    release(t: number) { for (const v of voices) v.release(t); },
  };
  return voice;
}

interface Osc {
  node: OscillatorNode;
  /** frequency multiplier relative to the note */
  mult: number;
}

function glideChain(oscs: Osc[], n: NotePlay, glide: number): void {
  if (!n.chain) return;
  let prev = midiToFreq(n.pitch);
  let prevPitch = n.pitch;
  for (const c of n.chain) {
    const f = midiToFreq(c.pitch);
    // glide réaliste : un grand saut prend plus de temps qu'un pas
    // conjoint, et la hauteur dépasse légèrement puis se pose
    // (doigt/archet qui arrive), au lieu d'une exponentielle de synthé
    const semis = Math.abs(c.pitch - prevPitch);
    const time = glide * Math.min(2.2, 0.65 + semis * 0.16);
    const overshoot = Math.sign(c.pitch - prevPitch) * Math.min(28, semis * 3.5);
    for (const o of oscs) {
      o.node.frequency.setValueAtTime(prev * o.mult, c.when);
      if (semis > 1.5) {
        o.node.frequency.exponentialRampToValueAtTime(
          Math.max(1, f * Math.pow(2, overshoot / 1200) * o.mult), c.when + time * 0.78);
        o.node.frequency.exponentialRampToValueAtTime(Math.max(1, f * o.mult), c.when + time * 1.25);
      } else {
        o.node.frequency.exponentialRampToValueAtTime(Math.max(1, f * o.mult), c.when + time);
      }
    }
    prev = f;
    prevPitch = c.pitch;
  }
}

export function playSynth(ctx: BaseAudioContext, dest: AudioNode, patch: SynthPatch, n: NotePlay, noise: AudioBuffer): Voice {
  const f = midiToFreq(n.pitch);
  const when = n.when;
  const end = Math.max(when + 0.01, n.end);
  const env = ctx.createGain();
  const filt = ctx.createBiquadFilter();
  filt.type = patch.filterType;
  filt.Q.value = patch.reso;
  // inf22 : pas de gain « mixer » identité — les voix se somment
  // directement à l'entrée du filtre (même somme, un nœud de moins
  // par note) ; le gain tremolo n'existe que si un ornement le
  // pilote (avant : gain 1 traversé par chaque note synthé).
  // inf23 : pas de gain « out » en série non plus — le gain du
  // patch est replié dans le pic d'enveloppe (linéaire après le
  // filtre, même produit).
  const mixer: AudioNode = filt;
  const trem = n.tremolo ? ctx.createGain() : null;
  if (trem) filt.connect(env).connect(trem).connect(dest);
  else filt.connect(env).connect(dest);
  const nodes: AudioNode[] = trem ? [filt, env, trem] : [filt, env];

  const oscs: Osc[] = [];
  const sources: AudioScheduledSourceNode[] = [];
  const u = Math.max(1, Math.min(7, Math.round(patch.unison)));
  const unisonGain = 1 / Math.sqrt(u);
  const osc1s: OscillatorNode[] = [];
  // a spectral timbre: the instrument's own harmonics (an organ sounds from its 16' foot)
  const perf = patch.timbre ? timbrePerformance(patch.timbre) : null;
  const timbre = patch.timbre ? timbreWave(ctx, patch.timbre, n.pitch, n.vel, n.variant?.seed ?? 0) : null;
  const ratio = timbre ? timbre.ratio : 1;
  // morphing de voyelle (choirmorph) : ah -> ou (morph<0.5) -> ee, fondu
  // temps réel entre deux jeux de formants, posé par les agents/macros
  const morph = patch.timbre?.startsWith('choir') ? Math.max(0, Math.min(1, patch.morph ?? 0)) : 0;
  const morphTimbre = morph > 0.01
    ? timbreWave(ctx, morph < 0.5 ? 'choir-oo' : 'choir-ee', n.pitch, n.vel, n.variant?.seed ?? 0) : null;
  for (let i = 0; i < u; i++) {
    const o = ctx.createOscillator();
    if (timbre) o.setPeriodicWave(timbre.wave);
    else o.type = patch.wave1;
    o.frequency.value = f * ratio;
    o.detune.value = (n.variant?.cents ?? 0) + (u > 1 ? (i / (u - 1) - 0.5) * 2 * Math.max(patch.spread, perf?.ensembleDetuneCents ?? 0) : 0);
    const g = ctx.createGain();
    g.gain.value = unisonGain * (morphTimbre ? 1 - morph * 0.75 : 1);
    if (morphTimbre) {
      const om = ctx.createOscillator();
      om.setPeriodicWave(morphTimbre.wave);
      om.frequency.value = f * morphTimbre.ratio;
      if (u > 1) om.detune.value = (i / (u - 1) - 0.5) * 2 * patch.spread;
      const gm = ctx.createGain();
      gm.gain.value = unisonGain * morph * 0.85;
      om.connect(gm).connect(mixer);
      nodes.push(om, gm);
      oscs.push({ node: om, mult: morphTimbre.ratio });
      sources.push(om);
    }
    if (u > 1) {
      const p = ctx.createStereoPanner();
      p.pan.value = (i / (u - 1) - 0.5) * 1.2;
      o.connect(g).connect(p).connect(mixer);
      nodes.push(p);
    } else {
      o.connect(g).connect(mixer);
    }
    nodes.push(o, g);
    osc1s.push(o);
    oscs.push({ node: o, mult: ratio });
    sources.push(o);
  }

  if (patch.fm > 0.001 || patch.mix2 > 0.001) {
    const o2 = ctx.createOscillator();
    o2.type = patch.fm > 0.001 ? 'sine' : patch.wave2;
    const mult = patch.fm > 0.001 ? patch.fmRatio : Math.pow(2, patch.oct2);
    o2.frequency.value = f * mult;
    o2.detune.value = patch.fm > 0.001 ? 0 : patch.detune2;
    if (patch.fm > 0.001) {
      const mod = ctx.createGain();
      const dev = patch.fm * f * patch.fmRatio;
      mod.gain.setValueAtTime(dev, when);
      mod.gain.setTargetAtTime(dev * 0.12, when, Math.max(0.005, patch.fmDecay / 3));
      o2.connect(mod);
      for (const o of osc1s) mod.connect(o.frequency);
      nodes.push(mod);
    } else {
      const g2 = ctx.createGain();
      g2.gain.value = patch.mix2;
      o2.connect(g2).connect(mixer);
      nodes.push(g2);
    }
    nodes.push(o2);
    oscs.push({ node: o2, mult });
    sources.push(o2);
  }

  if (patch.sub > 0.001) {
    const s = ctx.createOscillator();
    s.type = 'sine';
    s.frequency.value = f / 2;
    const g = ctx.createGain();
    g.gain.value = patch.sub * 0.8;
    s.connect(g).connect(mixer);
    nodes.push(s, g);
    oscs.push({ node: s, mult: 0.5 });
    sources.push(s);
  }

  // bruit de jeu du timbre (archet, souffle, anche, mécanique) :
  // bandpass sur la bande du geste, niveau suivant la vélocité,
  // départ seedé — remplace le bruit blanc générique du patch
  const startOffsets = new Map<AudioScheduledSourceNode, number>();
  if (perf && perf.noise.level > 0.001) {
    const ns = ctx.createBufferSource();
    ns.buffer = noise;
    ns.loop = true;
    startOffsets.set(ns, ((n.variant?.seed ?? 0) % 997) / 997 * Math.max(0, noise.duration - 0.05));
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = Math.sqrt(perf.noise.bandHz[0] * perf.noise.bandHz[1]);
    bp.Q.value = Math.max(0.4, Math.min(1.6, bp.frequency.value / (perf.noise.bandHz[1] - perf.noise.bandHz[0])));
    const g = ctx.createGain();
    const level = perf.noise.level * 0.16 * (0.35 + 0.65 * Math.max(0, Math.min(1, n.vel)));
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(level, when + Math.max(0.005, perf.attackMs / 1000));
    if (perf.noise.kind === 'key') g.gain.setTargetAtTime(level * 0.15, when + perf.attackMs / 1000, 0.03);
    ns.connect(bp).connect(g).connect(mixer);
    nodes.push(ns, bp, g);
    sources.push(ns);
  } else if (patch.noise > 0.001) {
    const ns = ctx.createBufferSource();
    ns.buffer = noise;
    ns.loop = true;
    startOffsets.set(ns, ((n.variant?.seed ?? 0) % 997) / 997 * Math.max(0, noise.duration - 0.05));
    const g = ctx.createGain();
    g.gain.value = patch.noise * 0.6;
    ns.connect(g).connect(mixer);
    nodes.push(ns, g);
    sources.push(ns);
  }

  // vibrato retardé du geste (cordes/vents/choeur) ; orgue/string
  // machine gardent le vibrato immédiat du patch (Leslie/ensemble)
  const vibTarget = perf && perf.vibrato.cents > 0
    ? Math.max(patch.vibDepth, perf.vibrato.cents * 0.75) : patch.vibDepth;
  if (vibTarget > 0.01) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = perf && perf.vibrato.cents > 0 ? perf.vibrato.hz : patch.vibRate;
    const depth = ctx.createGain();
    if (perf && perf.vibrato.cents > 0) {
      depth.gain.setValueAtTime(0, when);
      depth.gain.linearRampToValueAtTime(vibTarget, when + perf.vibrato.delayMs / 1000 + 0.3);
    } else {
      depth.gain.value = vibTarget;
    }
    lfo.connect(depth);
    for (const o of oscs) depth.connect(o.node.detune);
    nodes.push(lfo, depth);
    sources.push(lfo);
  }

  // amplitude envelope ; l'attaque se resserre quand on joue fort,
  // s'adoucit quand on joue doux (borné 0,82–1,12×, neutre ~vel 0,4)
  const peak = (0.25 + 0.75 * n.vel) * 0.5 * (n.variant?.gain ?? 1) * dbToGain(patch.gain);
  const attack = Math.max(0.001,
    patch.attack * (n.variant?.attack ?? 1) * (1.12 - 0.3 * Math.max(0, Math.min(1, n.vel))),
    perf ? Math.min(0.09, (perf.attackMs / 1000) * (1.15 - 0.35 * Math.max(0, Math.min(1, n.vel)))) : 0);
  const attEnd = Math.min(when + attack, end - 0.002);
  const attPeak = peak * Math.min(1, (attEnd - when) / attack);
  env.gain.setValueAtTime(0, when);
  env.gain.linearRampToValueAtTime(Math.max(0, attPeak), Math.max(when + 0.0005, attEnd));
  env.gain.setTargetAtTime(attPeak * patch.sustain, Math.max(when + 0.0005, attEnd), Math.max(0.003, patch.decay / 3));
  const releaseSec = Math.max(patch.release, (perf?.releaseMs ?? 0) / 1000);
  const relTau = Math.max(0.004, releaseSec / 3);
  env.gain.setTargetAtTime(0, end, relTau);

  // filter envelope : base et ouverture suivent la vélocité en continu
  // (avant, le synthé ne bougeait que de 0,8→1,2× pendant que les
  // zones bougeaient de 0,65→1,35× : deux instruments, deux logiques)
  const base = Math.min(18000, brightnessCutoff(patch.cutoff, n.pitch, n.vel) * (n.variant?.bright ?? 1));
  // évolution spectrale du geste : l'archet mord puis se pose, le
  // cuivre brille à l'attaque puis rentre — le filtre la joue
  const evo = perf?.spectralEvolution;
  filt.frequency.setValueAtTime(Math.min(19000, base * (evo?.attackBright ?? 1)), when);
  if (patch.envAmt > 0.01) {
    const envScale = 0.7 + 0.5 * Math.max(0, Math.min(1, n.vel));
    const top = Math.min(19000, base * Math.pow(2, patch.envAmt * envScale) * (evo?.attackBright ?? 1));
    const sus = Math.min(19000, base * Math.pow(2, patch.envAmt * patch.fSustain * envScale) * (evo?.sustainBright ?? 1));
    const fa = Math.max(0.001, patch.fAttack);
    filt.frequency.linearRampToValueAtTime(top, when + fa);
    filt.frequency.setTargetAtTime(sus, when + fa, Math.max(0.003, patch.fDecay / 3));
    filt.frequency.setTargetAtTime(base, end, Math.max(0.004, patch.fRelease / 3));
  } else if (evo) {
    filt.frequency.setTargetAtTime(
      Math.min(19000, base * evo.sustainBright), when, Math.max(0.01, evo.tauMs / 1000));
  }

  glideChain(oscs, n, Math.max(0.01, patch.glide || 0.06));
  applyOrnamentDetune(oscs, n);
  ornamentLfos(ctx, n, oscs.map((o) => o.node), trem, nodes, sources);

  const stopAt = end + releaseSec * 2.3 + 0.05;
  for (const s of sources) {
    const offset = startOffsets.get(s);
    if (offset !== undefined) (s as AudioBufferSourceNode).start(when, offset);
    else s.start(when);
    s.stop(stopAt);
  }
  disconnectWhenEnded(sources, nodes);
  const voice: Voice = {
    end: stopAt,
    choke(t: number) {
      if (t >= voice.end) return;
      holdAt(env.gain, t);
      env.gain.setTargetAtTime(0, t, 0.006);
      for (const s of sources) safeStop(s, t + 0.05);
      voice.end = t + 0.05;
    },
    release(t: number) {
      if (t >= voice.end) return;
      holdAt(env.gain, t);
      env.gain.setTargetAtTime(0, t, relTau);
      const st = t + releaseSec * 2.3 + 0.05;
      for (const s of sources) safeStop(s, st);
      voice.end = st;
    },
  };
  return voice;
}

export function playBass(ctx: BaseAudioContext, dest: AudioNode, patch: BassPatch, n: NotePlay, noise: AudioBuffer): Voice {
  const f = midiToFreq(n.pitch);
  const when = n.when;
  const end = Math.max(when + 0.02, n.end);
  const out = ctx.createGain();
  out.gain.value = dbToGain(patch.gain);
  const env = ctx.createGain();
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 0.7;
  let chainIn: AudioNode = env;
  // 808 : pas de saturation série du sub (le grit parallèle suffit).
  // Avant : shaper créé puis curve=null pour le neutraliser — identité
  // en navigateur, mais les moteurs qui refusent curve=null gardent la
  // courbe de drive en série. Ne pas créer le nœud dit la même chose
  // partout, sans dépendre de la sémantique de curve=null.
  if (patch.drive > 0.01 && patch.type !== '808' && patch.type !== '808par') {
    const sh = ctx.createWaveShaper();
    sh.curve = driveCurve(patch.drive);
    sh.oversample = '2x';
    env.connect(sh);
    chainIn = sh;
  }
  chainIn.connect(lp).connect(out).connect(dest);
  // inf22 : sommation directe dans l'enveloppe (gain identité retiré)
  const mix: AudioNode = env;
  const nodes: AudioNode[] = [env, lp, out];
  if (chainIn !== env) nodes.push(chainIn);

  const oscs: Osc[] = [];
  const sources: AudioScheduledSourceNode[] = [];
  const startOffsets = new Map<AudioScheduledSourceNode, number>();
  // variation seedée par note (round-robin basse) : même projet = même
  // prise, deux répétitions = doigt/médiator/clic légèrement autres
  const seed = n.variant?.seed ?? 0;
  const u = (salt: number) => {
    let x = (seed ^ Math.imul(salt, 2654435761)) >>> 0;
    x ^= x >> 13; x = Math.imul(x, 1274126177); x ^= x >> 16;
    return (x >>> 0) / 4294967295;
  };
  const jit = (salt: number, amount: number) => 1 + (u(salt) - 0.5) * 2 * amount;
  /** Bruit de geste (doigt, médiator, paume, knock) seedé par note. */
  const gesture = (
    type: BiquadFilterType, freq: number, gain: number, tau: number,
    salt: number, destNode: AudioNode = mix, q = 0.9,
  ) => {
    const ns = ctx.createBufferSource();
    ns.buffer = noise;
    startOffsets.set(ns, u(salt + 50) * Math.max(0, noise.duration - 0.05));
    const bp = ctx.createBiquadFilter();
    bp.type = type;
    bp.frequency.value = freq * jit(salt, 0.16);
    bp.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain * jit(salt + 1, 0.28), when);
    g.gain.setTargetAtTime(0, when, tau * jit(salt + 2, 0.2));
    ns.connect(bp).connect(g).connect(destNode);
    nodes.push(ns, bp, g);
    sources.push(ns);
  };
  const addOsc = (type: OscillatorType, mult: number, level: number, detune = 0) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f * mult;
    o.detune.value = detune + (n.variant?.cents ?? 0);
    const g = ctx.createGain();
    g.gain.value = level;
    o.connect(g).connect(mix);
    nodes.push(o, g);
    oscs.push({ node: o, mult });
    sources.push(o);
    return o;
  };
  // Couche sub v19 : sinus une octave sous la fondamentale, mono,
  // seulement quand elle tombe dans le sub (f 56-128 Hz -> 28-64)
  // et pour les types sans oscillateur sub propre. Même enveloppe
  // que la basse (mix -> env), glide suivi via mult 0,5.
  if ((patch.subLayer ?? 0) > 0.01 && f >= 56 && f <= 128
    && ['finger', 'pick', 'upright', 'muted', 'synth', 'acid'].includes(patch.type)) {
    addOsc('sine', 0.5, Math.min(0.75, patch.subLayer!));
  }
  const peak = (0.3 + 0.7 * n.vel) * (n.variant?.gain ?? 1);
  // brillance basse selon la vélocité : neutre à vel 0,5, bornée ±15 %
  const bassBright = (0.85 + 0.3 * Math.max(0, Math.min(1, n.vel))) * (n.variant?.bright ?? 1);
  let relTau = 0.02;

  switch (patch.type) {
    case '808':
    case '808par': {
      // anti-cartoon : sub propre intact + copie saturée en parallèle
      // passe-haut 150 Hz (le grit vit au-dessus du sub, mono et net en
      // dessous) + harmoniques 2/3 discrètes pour exister sur petit
      // haut-parleur sans gonfler le 20-60 Hz. Tau borné 0,28-0,40 s :
      // avant decay/3,2 tenait ~0,47 s et le sub écrasait la mesure.
      const o = addOsc('sine', 1, BASS_808.fund);
      addOsc('sine', 2, BASS_808.harm2);
      addOsc('sine', 3, BASS_808.harm3);
      o.frequency.setValueAtTime(f * (1 + patch.punch * 1.2 * jit(3, 0.18)), when);
      o.frequency.setTargetAtTime(f, when, 0.012 * jit(4, 0.25));
      // clic d'attaque de la 808 mélodique, seedé (pas le même transitoire en boucle)
      gesture('highpass', 1700, 0.055 * n.vel * (0.4 + patch.punch), 0.004, 10);
      const grit = ctx.createOscillator();
      grit.type = 'sawtooth';
      grit.frequency.value = f;
      const shaper = ctx.createWaveShaper();
      shaper.curve = driveCurve(Math.min(1, 0.3 + patch.drive * 0.7));
      shaper.oversample = '2x';
      const gritHp = ctx.createBiquadFilter();
      gritHp.type = 'highpass';
      gritHp.frequency.value = BASS_808.gritHighpassHz;
      const gritGain = ctx.createGain();
      gritGain.gain.value = ((patch.type === '808par' ? 0.16 : 0.08) + patch.drive * 0.32) * (0.7 + 0.5 * Math.max(0, Math.min(1, n.vel))) * jit(5, 0.15);
      grit.connect(shaper).connect(gritHp).connect(gritGain).connect(mix);
      nodes.push(grit, shaper, gritHp, gritGain);
      oscs.push({ node: grit, mult: 1 });
      sources.push(grit);
      lp.frequency.value = (900 + patch.tone * 5000) * bassBright;
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak, when + 0.004);
      env.gain.setTargetAtTime(0, when + 0.06, Math.max(BASS_808.tauMin, Math.min(BASS_808.tauMax, patch.decay / 4.2)) * jit(6, 0.07));
      relTau = 0.025;
      break;
    }
    case 'log': {
      // anti-cartoon : chute de 4 demi-tons en tau ~35 ms (avant ×1,9 en
      // 8 ms = laser de jeu vidéo), knock bois 580 Hz gain 0,45, corps
      // résonant 250 Hz — un tronc creux frappé, pas un bip
      const o = addOsc('sine', 1, 1);
      addOsc('sine', 0.5, logSubGain(f));
      addOsc('triangle', 2, 0.22);
      addOsc('sine', 3.01, 0.08);
      gesture('bandpass', LOG_DRUM.knockHz, LOG_DRUM.knockGain * n.vel, 0.014, 20, mix, 1.8);
      const body = ctx.createOscillator();
      body.type = 'sine';
      body.frequency.value = LOG_DRUM.bodyHz;
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(0.22 * n.vel * jit(23, 0.2), when);
      bg.gain.setTargetAtTime(0, when, 0.05);
      body.connect(bg).connect(mix);
      nodes.push(body, bg);
      sources.push(body);
      o.frequency.setValueAtTime(f * Math.pow(2, (LOG_DRUM.dropSemitones + (u(24) - 0.5) * 0.8) / 12), when);
      o.frequency.setTargetAtTime(f, when, LOG_DRUM.dropTau * jit(25, 0.2));
      lp.frequency.value = (1100 + patch.tone * 2600) * bassBright;
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak, when + 0.002);
      env.gain.setTargetAtTime(0, when + 0.01, Math.max(0.03, patch.decay / 3.5));
      relTau = 0.03;
      break;
    }
    case 'sub': {
      addOsc('sine', 1, 1);
      lp.frequency.value = (400 + patch.tone * 1500) * bassBright;
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak, when + 0.008);
      relTau = 0.03;
      break;
    }
    case 'reese': {
      addOsc('sawtooth', 1, 0.5, -14);
      addOsc('sawtooth', 1, 0.5, 14);
      addOsc('sine', 0.5, 0.7);
      lp.Q.value = 1.4;
      const c = 250 + patch.tone * 1800;
      lp.frequency.value = c;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.25;
      const depth = ctx.createGain();
      depth.gain.value = c * 0.4;
      lfo.connect(depth).connect(lp.frequency);
      nodes.push(lfo, depth);
      sources.push(lfo);
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak * 0.8, when + 0.01);
      relTau = 0.04;
      break;
    }
    case 'synth': {
      addOsc('sawtooth', 1, 0.7);
      addOsc('square', 1, 0.35, 5);
      const c = 150 + patch.tone * 700;
      lp.Q.value = 2;
      lp.frequency.setValueAtTime(c * (3 + patch.punch * 6), when);
      lp.frequency.setTargetAtTime(c, when, Math.max(0.01, patch.decay / 3));
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak * 0.8, when + 0.003);
      env.gain.setTargetAtTime(peak * 0.5, when + 0.003, 0.15);
      relTau = 0.03;
      break;
    }
    case 'finger': {
      // electric bass played with the fingers: a bright pluck that darkens, the
      // growl of the pickup around 700 Hz, a little thump of the finger
      addOsc('sawtooth', 1, 0.55);
      addOsc('triangle', 1, 0.6);
      addOsc('sine', 1, 0.35);
      lp.Q.value = 0.9;
      const top = 1400 + patch.tone * 2600;
      lp.frequency.setValueAtTime(top, when);
      lp.frequency.setTargetAtTime(380 + patch.tone * 500, when + 0.005, 0.09 + patch.decay * 0.12);
      const growl = ctx.createBiquadFilter();
      growl.type = 'peaking';
      growl.frequency.value = 700;
      growl.Q.value = 1.2;
      growl.gain.value = 3 + patch.drive * 6;
      lp.disconnect();
      lp.connect(growl).connect(out);
      nodes.push(growl);
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak, when + 0.004);
      env.gain.setTargetAtTime(peak * 0.55, when + 0.004, 0.12);
      env.gain.setTargetAtTime(peak * 0.2, when + 0.3, Math.max(0.2, patch.decay));
      // bruit de doigt sur la corde, seedé par note
      gesture('bandpass', 1200, 0.12 * n.vel, 0.006, 30);
      if (patch.punch > 0.7) {
        // slapped: the thumb hits the string against the frets, a bright pop
        gesture('highpass', 2200, 0.5 * n.vel, 0.012, 34, out);
        addOsc('square', 2, 0.18);
      }
      relTau = 0.035;
      break;
    }
    case 'moog': {
      // two saws and a square an octave down through a steep, enveloped low-pass
      addOsc('sawtooth', 1, 0.5, -6);
      addOsc('sawtooth', 1, 0.5, 6);
      addOsc('square', 0.5, 0.45);
      const lp2 = ctx.createBiquadFilter();
      lp2.type = 'lowpass';
      lp2.Q.value = 0.6;
      lp.disconnect();
      lp.connect(lp2).connect(out);
      nodes.push(lp2);
      lp.Q.value = 3.2;
      const c = 180 + patch.tone * 900;
      for (const fl of [lp, lp2]) {
        fl.frequency.setValueAtTime(c * (4 + patch.punch * 8), when);
        fl.frequency.setTargetAtTime(c, when, Math.max(0.02, patch.decay / 3));
      }
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak * 0.85, when + 0.004);
      env.gain.setTargetAtTime(peak * 0.65, when + 0.004, 0.2);
      relTau = 0.03;
      break;
    }
    case 'acid': {
      // a single saw into a resonant filter that snaps shut: the squelch
      addOsc('sawtooth', 1, 0.8);
      lp.Q.value = 9 + patch.tone * 8;
      const c = 220 + patch.tone * 500;
      const accent = 0.6 + n.vel * 0.8;
      lp.frequency.setValueAtTime(c * (5 + patch.punch * 10) * accent, when);
      lp.frequency.setTargetAtTime(c, when, Math.max(0.02, patch.decay / 4));
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak * 0.7, when + 0.003);
      env.gain.setTargetAtTime(peak * 0.5, when + 0.003, 0.15);
      relTau = 0.02;
      break;
    }
    case 'upright': {
      addOsc('triangle', 1, 0.9);
      addOsc('sine', 2, 0.2);
      lp.frequency.value = (600 + patch.tone * 1400) * bassBright;
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak, when + 0.006);
      env.gain.setTargetAtTime(peak * 0.25, when + 0.006, Math.max(0.03, patch.decay / 3));
      // pincement contrebasse : bruit de doigt + touche, seedé
      gesture('bandpass', 900, 0.25 * n.vel, 0.01, 40);
      relTau = 0.04;
      break;
    }
    case 'pick': {
      // médiator : attaque brillante et dure, harmoniques impaires, corps sec
      addOsc('sawtooth', 1, 0.6);
      addOsc('square', 1, 0.3);
      addOsc('sine', 1, 0.4);
      const top = 2600 + patch.tone * 4200;
      lp.Q.value = 1.1;
      lp.frequency.setValueAtTime(top, when);
      lp.frequency.setTargetAtTime(700 + patch.tone * 900, when + 0.004, 0.07 + patch.decay * 0.1);
      // attaque médiator seedée : angle/force du coup varient par note
      gesture('highpass', 2800, 0.4 * n.vel * (0.4 + patch.punch), 0.004, 44);
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak, when + 0.002);
      env.gain.setTargetAtTime(peak * 0.45, when + 0.002, 0.09);
      env.gain.setTargetAtTime(peak * 0.12, when + 0.25, Math.max(0.12, patch.decay));
      relTau = 0.03;
      break;
    }
    case 'muted': {
      // paume sur les cordes : thump grave court. Harmoniques 2/3
      // réelles (audit v3 afro : sub 52 % contre cible 25-40, corps
      // 60-120 famélique) : la corde mutée chante quand même à
      // l'octave, sinon tout son poids tombe sous 60 Hz.
      addOsc('sine', 1, 0.85);
      addOsc('triangle', 1, 0.3);
      addOsc('sine', 2, 0.32);
      addOsc('sine', 3, 0.13);
      lp.frequency.value = (320 + patch.tone * 700) * bassBright;
      gesture('bandpass', 240, 0.5 * n.vel, 0.012, 48, mix, 1.4);
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak, when + 0.003);
      env.gain.setTargetAtTime(0, when + 0.02, Math.max(0.04, patch.decay / 3));
      relTau = 0.02;
      break;
    }
    case 'logfm': {
      // log drum FM : modulateur inharmonique qui tombe, bois qui chante
      const carrier = addOsc('sine', 1, 1);
      addOsc('sine', 0.5, logSubGain(f));
      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.value = f * 3.97;
      const modGain = ctx.createGain();
      const dev = f * (1.2 + patch.tone * 2.4);
      modGain.gain.setValueAtTime(dev, when);
      modGain.gain.setTargetAtTime(dev * 0.08, when, 0.045);
      mod.connect(modGain).connect(carrier.frequency);
      nodes.push(mod, modGain);
      oscs.push({ node: mod, mult: 3.97 });
      sources.push(mod);
      carrier.frequency.setValueAtTime(f * Math.pow(2, (4.5 + (u(52) - 0.5) * 0.7) / 12), when);
      carrier.frequency.setTargetAtTime(f, when, 0.032 * jit(53, 0.2));
      gesture('bandpass', 640, 0.3 * n.vel, 0.012, 54, mix, 1.6);
      lp.frequency.value = (1500 + patch.tone * 3200) * bassBright;
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak, when + 0.002);
      env.gain.setTargetAtTime(0, when + 0.01, Math.max(0.03, patch.decay / 3.4));
      relTau = 0.03;
      break;
    }
  }
  env.gain.setTargetAtTime(0, end, relTau);
  glideChain(oscs, n, Math.max(0.015, patch.glide) * jit(60, 0.22));
  applyOrnamentDetune(oscs, n);
  const stopAt = end + relTau * 7 + 0.02;
  for (const s of sources) {
    const offset = startOffsets.get(s);
    if (offset !== undefined) (s as AudioBufferSourceNode).start(when, offset);
    else s.start(when);
    s.stop(stopAt);
  }
  disconnectWhenEnded(sources, nodes);
  const voice: Voice = {
    end: stopAt,
    choke(t: number) {
      if (t >= voice.end) return;
      holdAt(env.gain, t);
      env.gain.setTargetAtTime(0, t, 0.008);
      for (const s of sources) safeStop(s, t + 0.06);
      voice.end = t + 0.06;
    },
    release(t: number) {
      voice.choke(t);
    },
  };
  return voice;
}

/* ------------------------------------------------------------------ */
/* Instruments internes jouables par le moteur                         */
/* ------------------------------------------------------------------ */

export interface PluginInstrumentOptions {
  /** step de la note (automation évaluée à l'attaque, cutoff en rampe) */
  step?: number;
  endStep?: number;
  stepToTime?: (step: number) => number;
}

const PLUGIN_PARAM_DEFAULTS: Record<string, number> = {
  attack: 0.01, decay: 0.4, sustain: 0.6, release: 0.8, cutoff: 6000, resonance: 0.3,
  wave: 2, detune: 6, ratio: 2, index: 3.2, feedback: 0.15, position: 0.35, unison: 3,
  spread: 0.4, partials: 24, brightness: 0.55, inharmonicity: 0.08, grainMs: 90,
  density: 24, spray: 0.35, freeze: 0, damping: 0.4, body: 0.45, breath: 0.25,
  tune: 0, punch: 0.6, decay808: 1.4, glideMs: 40, sub: 0.7, drive: 0.25,
  hammer: 0.55, pedal: 0.35, bow: 0.5, pick: 0.5, slide: 0.3, vibrato: 0.3,
  growl: 0.1, skin: 0.55, room: 0.3, accent: 0.6, formant: 0, pitch: 0, emotion: 0.5,
};

/**
 * Joue une note d'un instrument interne (registre plugins) avec des nœuds
 * natifs : mêmes familles que le registre, paramètres/automation/verrous
 * respectés, microtons via pitch fractionnaire, glide de chaîne.
 * Renvoie null pour le sampler (pas de sample dans l'instance : le
 * scheduler retombe sur la voix sampler de la piste, paramètres appliqués).
 * Aucun son/preset externe : synthèse et modélisation originales.
 */
export function playPluginInstrument(
  ctx: BaseAudioContext,
  dest: AudioNode,
  inst: InternalPluginInstance,
  n: NotePlay,
  noise: AudioBuffer,
  opts: PluginInstrumentOptions = {},
): Voice | null {
  const family = INSTRUMENT_PLUGIN_FAMILIES[inst.pluginId];
  if (!family || family === 'sampler' || inst.bypass) return null;
  const step = opts.step ?? 0;
  const param = (id: string) => {
    const value = effectiveParamValue(inst, id, step);
    return Number.isFinite(value) && (id in inst.params || inst.automation.some((a) => a.param === id))
      ? value
      : PLUGIN_PARAM_DEFAULTS[id] ?? value;
  };
  const f = midiToFreq(n.pitch + param('pitch') / (family === 'voice' ? 1 : 1000));
  const when = n.when;
  const end = Math.max(when + 0.01, n.end);
  const nodes: AudioNode[] = [];
  const sources: AudioScheduledSourceNode[] = [];
  const oscs: Osc[] = [];

  const env = ctx.createGain();
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.Q.value = 0.7 + Math.max(0, Math.min(0.95, param('resonance'))) * 8;
  const cutoffBase = Math.max(60, Math.min(18000,
    (inst.params.cutoff !== undefined ? param('cutoff') : family === 'bass' ? 900 : 9000)
    * Math.pow(f / 261.6, 0.25) * (0.75 + 0.5 * n.vel)));
  filt.frequency.value = cutoffBase;
  // automation cutoff en rampe pendant la note (lane non verrouillée)
  if (opts.stepToTime && opts.endStep !== undefined && !inst.locked.includes('cutoff')
    && inst.automation.some((a) => a.param === 'cutoff' && a.points.length)) {
    const factor = cutoffBase / Math.max(60, param('cutoff'));
    const segments = automationSegments(inst, 'cutoff', step, opts.endStep);
    filt.frequency.setValueAtTime(Math.max(60, Math.min(18000, segments[0]!.value * factor)), when);
    for (const segment of segments.slice(1)) {
      filt.frequency.exponentialRampToValueAtTime(
        Math.max(60, Math.min(18000, segment.value * factor)),
        Math.max(when, opts.stepToTime(segment.step)),
      );
    }
  }
  // inf23 : sommation directe dans le filtre (gain « mixer »
  // identité retiré) et gain de sortie 0,9 replié dans le pic
  // d'enveloppe ci-dessous — deux nœuds de moins par note plugin.
  const mixer: AudioNode = filt;
  filt.connect(env).connect(dest);
  nodes.push(filt, env);

  const addOsc = (type: OscillatorType, mult: number, level: number, detuneCents = 0): OscillatorNode => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = Math.max(10, f * mult);
    o.detune.value = detuneCents;
    const g = ctx.createGain();
    g.gain.value = level;
    o.connect(g).connect(mixer);
    nodes.push(o, g);
    oscs.push({ node: o, mult });
    sources.push(o);
    return o;
  };
  const addNoise = (level: number, filterType: BiquadFilterType, freq: number, q = 0.8): GainNode => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = filterType;
    bp.frequency.value = freq;
    bp.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = level;
    src.connect(bp).connect(g).connect(mixer);
    nodes.push(src, bp, g);
    sources.push(src);
    return g;
  };
  const periodic = (amps: Float32Array): PeriodicWave =>
    ctx.createPeriodicWave(new Float32Array(amps.length), amps);

  let percussive = false;
  let decaySec = Math.max(0.05, param('decay'));

  switch (family) {
    case 'synth-subtractive': {
      const waves: OscillatorType[] = ['sine', 'triangle', 'sawtooth', 'square'];
      const wave = waves[Math.max(0, Math.min(3, Math.round(param('wave'))))]!;
      addOsc(wave, 1, 0.55);
      addOsc(wave, 1, 0.35, param('detune'));
      addOsc('sine', 0.5, 0.25);
      break;
    }
    case 'synth-fm': {
      const carrier = addOsc('sine', 1, 0.7);
      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.value = f * Math.max(0.5, param('ratio'));
      const modGain = ctx.createGain();
      const deviation = Math.max(0, param('index')) * f;
      modGain.gain.setValueAtTime(deviation, when);
      modGain.gain.setTargetAtTime(deviation * 0.15, when, Math.max(0.01, decaySec / 3));
      mod.connect(modGain).connect(carrier.frequency);
      nodes.push(mod, modGain);
      oscs.push({ node: mod, mult: Math.max(0.5, param('ratio')) });
      sources.push(mod);
      if (param('feedback') > 0.02) addOsc('sine', 2, param('feedback') * 0.25);
      break;
    }
    case 'synth-wavetable': {
      const position = Math.max(0, Math.min(1, param('position')));
      const soft = new Float32Array(32);
      const bright = new Float32Array(32);
      for (let k = 1; k < 32; k++) { soft[k] = 1 / (k * k); bright[k] = 1 / k; }
      const unison = Math.max(1, Math.min(7, Math.round(param('unison'))));
      for (let i = 0; i < unison; i++) {
        const detune = unison > 1 ? (i / (unison - 1) - 0.5) * 2 * param('spread') * 25 : 0;
        for (const [wave, level] of [[periodic(soft), 1 - position], [periodic(bright), position]] as const) {
          if (level <= 0.01) continue;
          const o = ctx.createOscillator();
          o.setPeriodicWave(wave);
          o.frequency.value = f;
          o.detune.value = detune;
          const g = ctx.createGain();
          g.gain.value = (level * 0.6) / Math.sqrt(unison);
          o.connect(g).connect(mixer);
          nodes.push(o, g);
          oscs.push({ node: o, mult: 1 });
          sources.push(o);
        }
      }
      break;
    }
    case 'synth-additive':
    case 'keys-strings': {
      const partials = Math.max(4, Math.min(64, Math.round(param('partials') || 24)));
      const brightness = Math.max(0, Math.min(1, param('brightness')));
      const inharmonicity = family === 'keys-strings' ? 0.04 : Math.max(0, Math.min(1, param('inharmonicity')));
      if (inharmonicity > 0.2) {
        for (let k = 1; k <= Math.min(12, partials); k++) {
          const mult = k * Math.sqrt(1 + inharmonicity * 0.01 * k * k);
          if (f * mult > ctx.sampleRate * 0.45) break;
          addOsc('sine', mult, 0.5 / Math.pow(k, 1.7 - brightness));
        }
      } else {
        const amps = new Float32Array(partials + 1);
        for (let k = 1; k <= partials; k++) amps[k] = 1 / Math.pow(k, 1.7 - brightness);
        const o = ctx.createOscillator();
        o.setPeriodicWave(periodic(amps));
        o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.value = 0.55;
        o.connect(g).connect(mixer);
        nodes.push(o, g);
        oscs.push({ node: o, mult: 1 });
        sources.push(o);
      }
      if (family === 'keys-strings') {
        const hammer = addNoise(param('hammer') * 0.18 * n.vel, 'bandpass', 2400, 1.2);
        hammer.gain.setTargetAtTime(0, when, 0.012);
        // archet : sustain entretenu (decay allongé), pédale : résonance
        decaySec = Math.max(decaySec, 0.6 + param('pedal') + param('bow') * 1.5);
      }
      break;
    }
    case 'synth-granular': {
      // grains approchés par AM fenêtrée : densité = taux, spray = profondeur
      addOsc('triangle', 1, 0.65);
      // grains approchés : modulation d'amplitude de l'enveloppe au taux densité
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      // grainMs borne le taux : un grain de 400 ms ne peut pas se répéter 80×/s
      lfo.frequency.value = Math.max(1, Math.min(80, param('density'), 1000 / Math.max(10, param('grainMs') || 90)));
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(param('spray') * 0.2 * 0.9, when); // ×0,9 : repli out inf23
      depth.gain.linearRampToValueAtTime(0, end);
      lfo.connect(depth).connect(env.gain);
      nodes.push(lfo, depth);
      sources.push(lfo);
      addNoise(param('spray') * 0.06, 'bandpass', Math.max(300, f * 2), 2);
      if (param('freeze') > 0.5) decaySec = Math.max(decaySec, 2);
      break;
    }
    case 'synth-physical':
    case 'guitar': {
      // Karplus-Strong : excitation bruit dans une boucle délai accordée
      percussive = true;
      decaySec = 0.8 + (1 - param('damping')) * 2.2;
      const delay = ctx.createDelay(0.05);
      delay.delayTime.value = Math.max(0.0002, Math.min(0.05, 1 / f));
      const loopFilter = ctx.createBiquadFilter();
      loopFilter.type = 'lowpass';
      loopFilter.frequency.value = 800 + param('brightness') * 7000;
      const feedback = ctx.createGain();
      feedback.gain.value = Math.max(0.7, Math.min(0.995, 0.995 - param('damping') * 0.25));
      const body = ctx.createBiquadFilter();
      body.type = 'peaking';
      body.frequency.value = 220;
      body.Q.value = 1.1;
      body.gain.value = param('body') * 6;
      delay.connect(loopFilter).connect(feedback).connect(delay);
      delay.connect(body).connect(mixer);
      const burst = ctx.createBufferSource();
      burst.buffer = noise;
      burst.loop = true; // le gain d'excitation tombe à zéro : inaudible après l'attaque
      const burstGain = ctx.createGain();
      const pick = family === 'guitar' ? param('pick') : 0.6;
      burstGain.gain.setValueAtTime(0.5 + pick * 0.5, when);
      burstGain.gain.setTargetAtTime(0, when, Math.max(0.001, 1 / f));
      const burstFilter = ctx.createBiquadFilter();
      burstFilter.type = 'lowpass';
      burstFilter.frequency.value = 1200 + pick * 6000;
      burst.connect(burstFilter).connect(burstGain).connect(delay);
      // souffle (physical) : bruit d'excitation continu proportionnel
      if (family === 'synth-physical' && param('breath') > 0.02) {
        addNoise(param('breath') * 0.12, 'bandpass', Math.max(600, f * 2), 1.2);
      }
      nodes.push(delay, loopFilter, feedback, body, burst, burstGain, burstFilter);
      sources.push(burst);
      break;
    }
    case 'bass': {
      addOsc('sine', 1, param('sub'));
      addOsc('sawtooth', 1, 0.4);
      addOsc('square', 0.5, 0.2);
      if (param('drive') > 0.02) {
        const shaper = ctx.createWaveShaper();
        shaper.curve = driveCurve(Math.min(1, param('drive')));
        shaper.oversample = '2x';
        mixer.disconnect();
        mixer.connect(shaper).connect(filt);
        nodes.push(shaper);
      }
      break;
    }
    case 'winds': {
      addOsc('triangle', 1, 0.55);
      addOsc('sine', 2, 0.18);
      addNoise(param('breath') * 0.22, 'bandpass', Math.max(600, f * 3), 1.4);
      if (param('growl') > 0.02) addOsc('sawtooth', 1, param('growl') * 0.2);
      const vib = ctx.createOscillator();
      vib.frequency.value = 5.2;
      const vibDepth = ctx.createGain();
      vibDepth.gain.setValueAtTime(0, when);
      vibDepth.gain.linearRampToValueAtTime(param('vibrato') * 18, when + 0.35);
      vib.connect(vibDepth);
      for (const o of oscs) vibDepth.connect(o.node.detune);
      nodes.push(vib, vibDepth);
      sources.push(vib);
      break;
    }
    case 'voice': {
      // voix synthétique originale : source glottale + formants décalables,
      // aucun clone ni sample de voix réelle.
      const src = ctx.createOscillator();
      src.type = 'sawtooth';
      src.frequency.value = f;
      const scale = Math.pow(2, Math.max(-12, Math.min(12, param('formant'))) / 12);
      const formantA = ctx.createBiquadFilter();
      formantA.type = 'peaking';
      formantA.frequency.value = 730 * scale;
      formantA.Q.value = 2.2;
      formantA.gain.value = 9;
      const formantB = ctx.createBiquadFilter();
      formantB.type = 'peaking';
      formantB.frequency.value = 1090 * scale;
      formantB.Q.value = 3;
      formantB.gain.value = 7;
      const g = ctx.createGain();
      g.gain.value = 0.4;
      src.connect(formantA).connect(formantB).connect(g).connect(mixer);
      nodes.push(src, formantA, formantB, g);
      oscs.push({ node: src, mult: 1 });
      sources.push(src);
      addNoise(param('breath') * 0.1, 'bandpass', 3200, 1.2);
      const vib = ctx.createOscillator();
      vib.frequency.value = 4.8 + param('emotion') * 1.6;
      const vibDepth = ctx.createGain();
      vibDepth.gain.setValueAtTime(0, when);
      vibDepth.gain.linearRampToValueAtTime(6 + param('emotion') * 14, when + 0.3);
      vib.connect(vibDepth).connect(src.detune);
      nodes.push(vib, vibDepth);
      sources.push(vib);
      break;
    }
    case 'drums':
    case 'world-percussion': {
      percussive = true;
      const tune = Math.pow(2, (family === 'drums' ? param('tune') : 0) / 12);
      const membrane = addOsc('sine', tune, 0.85);
      membrane.frequency.setValueAtTime(f * tune * (1.6 + param('punch')), when);
      membrane.frequency.setTargetAtTime(f * tune, when, 0.02 + param('glideMs') / 4000);
      addOsc('triangle', tune * 1.5, 0.22);
      const skinNoise = addNoise(
        (family === 'world-percussion' ? 0.12 + param('skin') * 0.25 : 0.18) * n.vel,
        'bandpass', 1800, 1,
      );
      skinNoise.gain.setTargetAtTime(0, when, 0.015);
      decaySec = family === 'drums'
        ? Math.max(0.08, param('decay808'))
        : 0.25 + param('room') * 0.8 + param('accent') * 0.2;
      break;
    }
    default:
      addOsc('triangle', 1, 0.6);
      break;
  }

  // enveloppe ADSR (percussif : decay vers zéro, sustain ignoré)
  const peak = (0.25 + 0.75 * n.vel) * 0.62 * 0.9;
  const attack = Math.max(0.001, Math.min(2, param('attack')));
  const sustain = percussive ? 0 : Math.max(0, Math.min(1, param('sustain')));
  const release = Math.max(0.02, Math.min(6, param('release')));
  env.gain.setValueAtTime(0, when);
  env.gain.linearRampToValueAtTime(peak, when + attack);
  env.gain.setTargetAtTime(peak * sustain, when + attack, Math.max(0.01, decaySec / 3));
  const relTau = Math.max(0.01, release / 3);
  env.gain.setTargetAtTime(0, end, relTau);

  const glideMs = inst.params.glideMs !== undefined ? param('glideMs')
    : family === 'guitar' ? param('slide') * 120
    : family === 'bass' ? 40 : 30;
  glideChain(oscs, n, Math.max(0.01, glideMs / 1000));
  applyOrnamentDetune(oscs, n);

  const stopAt = Math.max(end, when + decaySec) + release * 1.2 + 0.05;
  for (const source of sources) {
    source.start(when);
    source.stop(stopAt);
  }
  disconnectWhenEnded(sources, nodes);
  const voice: Voice = {
    end: stopAt,
    choke(t: number) {
      if (t >= voice.end) return;
      holdAt(env.gain, t);
      env.gain.setTargetAtTime(0, t, 0.006);
      for (const source of sources) safeStop(source, t + 0.05);
      voice.end = t + 0.05;
    },
    release(t: number) {
      if (t >= voice.end) return;
      holdAt(env.gain, t);
      env.gain.setTargetAtTime(0, t, relTau);
      const stop = t + release * 1.2 + 0.05;
      for (const source of sources) safeStop(source, stop);
      voice.end = stop;
    },
  };
  return voice;
}
