// Sound sources: sample playback, the polyphonic synth, the bass / 808 voice.
// Every function schedules a note at an exact context time and returns a
// Voice, which the scheduler uses for choke groups and monophonic tracks.

import type { BassPatch, SynthPatch, Timbre } from '../../core/types';
import { TIMBRES, timbreHarmonics } from '../dsp/timbres';
import { zoneRate, type SfZone } from '../soundfont';
import { dbToGain, midiToFreq } from '../../core/theory';
import { driveCurve, holdAt } from './graph';
import { disconnectNodes, disconnectWhenEnded } from './disconnect';

export { disconnectNodes, disconnectWhenEnded, type DisconnectableNode, type EndableSource } from './disconnect';

/** Custom waveforms of the spectral timbres, per audio context, timbre and root (every three semitones). */
const timbreWaves = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>();

function timbreWave(ctx: BaseAudioContext, timbre: Timbre, pitch: number): { wave: PeriodicWave; ratio: number } {
  const root = Math.round(pitch / 3) * 3;
  let byKey = timbreWaves.get(ctx);
  if (!byKey) {
    byKey = new Map();
    timbreWaves.set(ctx, byKey);
  }
  const key = `${timbre}|${root}`;
  let wave = byKey.get(key);
  if (!wave) {
    const amps = timbreHarmonics(timbre, midiToFreq(root), ctx.sampleRate);
    const real = new Float32Array(amps.length);
    wave = ctx.createPeriodicWave(real, amps);
    byKey.set(key, wave);
  }
  return { wave, ratio: TIMBRES[timbre].ratio };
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
}

export function playBuffer(ctx: BaseAudioContext, dest: AudioNode, buffer: AudioBuffer, p: BufferPlay): Voice {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const rate = Math.max(0.05, Math.min(16, p.rate));
  src.playbackRate.value = rate;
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
  g.gain.setValueAtTime(0, p.when);
  g.gain.linearRampToValueAtTime(peak, p.when + att);
  let stopAt = natural;
  if (endAt < natural) {
    g.gain.setValueAtTime(peak, endAt);
    g.gain.linearRampToValueAtTime(0, endAt + rel);
    stopAt = endAt + rel + 0.01;
  }
  src.connect(g).connect(dest);
  src.start(p.when, offset);
  src.stop(stopAt + 0.01);
  if (p.onEnded) src.onended = () => p.onEnded?.();
  disconnectWhenEnded([src], [src, g]);
  const voice: Voice = {
    end: stopAt,
    choke(t: number) {
      if (t >= voice.end) return;
      holdAt(g.gain, t);
      g.gain.setTargetAtTime(0, t, 0.005);
      safeStop(src, t + 0.04);
      voice.end = t + 0.04;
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

export function playZone(ctx: BaseAudioContext, dest: AudioNode, patch: ZoneTone, n: NotePlay, buffer: AudioBuffer, z: SfZone, keyTrack = true): Voice {
  const f = midiToFreq(n.pitch);
  const nodes: AudioNode[] = [];
  let input: AudioNode = dest;
  if (patch.cutoff < 17000) {
    const filt = ctx.createBiquadFilter();
    filt.type = patch.filterType;
    filt.Q.value = patch.reso;
    filt.frequency.value = Math.min(18000, patch.cutoff * (keyTrack ? Math.pow(f / 261.6, 0.3) : 1) * (0.8 + 0.4 * n.vel));
    filt.connect(dest);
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
  const looped = z.loop && z.loopEnd > z.loopStart + 8 && z.loopEnd <= buffer.length;
  if (looped) {
    src.loop = true;
    src.loopStart = z.loopStart / sr;
    src.loopEnd = z.loopEnd / sr;
  }
  const env = ctx.createGain();
  const level = dbToGain(patch.gain - z.attenuation) * (0.15 + 0.85 * n.vel * n.vel) * 0.7;
  const when = n.when;
  const end = Math.max(when + 0.01, n.end);
  // the track can soften the attack (swells), never sharpen the recording
  const attack = Math.max(0.001, Math.min(4, Math.max(z.attack, patch.attack)));
  const hold = Math.min(4, z.hold);
  const release = Math.max(0.02, Math.min(6, Math.max(z.release, patch.release * 0.5)));
  env.gain.setValueAtTime(0, when);
  env.gain.linearRampToValueAtTime(level, when + attack);
  env.gain.setValueAtTime(level, when + attack + hold);
  env.gain.setTargetAtTime(level * z.sustain, when + attack + hold, Math.max(0.005, z.decay / 3));
  // a sample without a loop ends when it ends
  const natural = looped ? Infinity : when + (endFrame / sr - start) / src.playbackRate.value;
  const releaseAt = Math.min(end, natural);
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
      env.gain.setTargetAtTime(0, t, 0.006);
      safeStop(src, t + 0.05);
      voice.end = t + 0.05;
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

export function playModel(ctx: BaseAudioContext, dest: AudioNode, patch: SynthPatch, n: NotePlay, buffer: AudioBuffer, root: number): Voice {
  const f = midiToFreq(n.pitch);
  const nodes: AudioNode[] = [];
  let input: AudioNode = dest;
  if (patch.cutoff < 17000) {
    const filt = ctx.createBiquadFilter();
    filt.type = patch.filterType;
    filt.Q.value = patch.reso;
    filt.frequency.value = Math.min(18000, patch.cutoff * Math.pow(f / 261.6, 0.3) * (0.8 + 0.4 * n.vel));
    filt.connect(dest);
    input = filt;
    nodes.push(filt);
  }
  const out = ctx.createGain();
  out.gain.value = dbToGain(patch.gain);
  out.connect(input);
  nodes.push(out);
  return playBuffer(ctx, out, buffer, {
    when: n.when,
    rate: Math.pow(2, (n.pitch - root) / 12),
    gain: (0.25 + 0.75 * n.vel) * 0.62,
    endAt: Math.max(n.when + 0.01, n.end),
    attack: Math.max(0.0008, patch.attack),
    release: Math.max(0.02, patch.release),
    onEnded: () => disconnectNodes(nodes),
  });
}

interface Osc {
  node: OscillatorNode;
  /** frequency multiplier relative to the note */
  mult: number;
}

function glideChain(oscs: Osc[], n: NotePlay, glide: number): void {
  if (!n.chain) return;
  let prev = midiToFreq(n.pitch);
  for (const c of n.chain) {
    const f = midiToFreq(c.pitch);
    for (const o of oscs) {
      o.node.frequency.setValueAtTime(prev * o.mult, c.when);
      o.node.frequency.exponentialRampToValueAtTime(Math.max(1, f * o.mult), c.when + glide);
    }
    prev = f;
  }
}

export function playSynth(ctx: BaseAudioContext, dest: AudioNode, patch: SynthPatch, n: NotePlay, noise: AudioBuffer): Voice {
  const f = midiToFreq(n.pitch);
  const when = n.when;
  const end = Math.max(when + 0.01, n.end);
  const out = ctx.createGain();
  out.gain.value = dbToGain(patch.gain);
  const env = ctx.createGain();
  const filt = ctx.createBiquadFilter();
  filt.type = patch.filterType;
  filt.Q.value = patch.reso;
  const mixer = ctx.createGain();
  mixer.connect(filt).connect(env).connect(out).connect(dest);
  const nodes: AudioNode[] = [mixer, filt, env, out];

  const oscs: Osc[] = [];
  const sources: AudioScheduledSourceNode[] = [];
  const u = Math.max(1, Math.min(7, Math.round(patch.unison)));
  const unisonGain = 1 / Math.sqrt(u);
  const osc1s: OscillatorNode[] = [];
  // a spectral timbre: the instrument's own harmonics (an organ sounds from its 16' foot)
  const timbre = patch.timbre ? timbreWave(ctx, patch.timbre, n.pitch) : null;
  const ratio = timbre ? timbre.ratio : 1;
  for (let i = 0; i < u; i++) {
    const o = ctx.createOscillator();
    if (timbre) o.setPeriodicWave(timbre.wave);
    else o.type = patch.wave1;
    o.frequency.value = f * ratio;
    if (u > 1) o.detune.value = (i / (u - 1) - 0.5) * 2 * patch.spread;
    const g = ctx.createGain();
    g.gain.value = unisonGain;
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

  if (patch.noise > 0.001) {
    const ns = ctx.createBufferSource();
    ns.buffer = noise;
    ns.loop = true;
    const g = ctx.createGain();
    g.gain.value = patch.noise * 0.6;
    ns.connect(g).connect(mixer);
    nodes.push(ns, g);
    sources.push(ns);
  }

  if (patch.vibDepth > 0.01) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = patch.vibRate;
    const depth = ctx.createGain();
    depth.gain.value = patch.vibDepth;
    lfo.connect(depth);
    for (const o of oscs) depth.connect(o.node.detune);
    nodes.push(lfo, depth);
    sources.push(lfo);
  }

  // amplitude envelope
  const peak = (0.25 + 0.75 * n.vel) * 0.5;
  const attack = Math.max(0.001, patch.attack);
  const attEnd = Math.min(when + attack, end - 0.002);
  const attPeak = peak * Math.min(1, (attEnd - when) / attack);
  env.gain.setValueAtTime(0, when);
  env.gain.linearRampToValueAtTime(Math.max(0, attPeak), Math.max(when + 0.0005, attEnd));
  env.gain.setTargetAtTime(attPeak * patch.sustain, Math.max(when + 0.0005, attEnd), Math.max(0.003, patch.decay / 3));
  const relTau = Math.max(0.004, patch.release / 3);
  env.gain.setTargetAtTime(0, end, relTau);

  // filter envelope (key tracking keeps high notes bright)
  const base = Math.min(18000, patch.cutoff * Math.pow(f / 261.6, 0.3) * (0.8 + 0.4 * n.vel));
  filt.frequency.setValueAtTime(base, when);
  if (patch.envAmt > 0.01) {
    const top = Math.min(19000, base * Math.pow(2, patch.envAmt));
    const sus = Math.min(19000, base * Math.pow(2, patch.envAmt * patch.fSustain));
    const fa = Math.max(0.001, patch.fAttack);
    filt.frequency.linearRampToValueAtTime(top, when + fa);
    filt.frequency.setTargetAtTime(sus, when + fa, Math.max(0.003, patch.fDecay / 3));
    filt.frequency.setTargetAtTime(base, end, Math.max(0.004, patch.fRelease / 3));
  }

  glideChain(oscs, n, Math.max(0.01, patch.glide || 0.06));

  const stopAt = end + patch.release * 2.3 + 0.05;
  for (const s of sources) {
    s.start(when);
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
      const st = t + patch.release * 2.3 + 0.05;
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
  if (patch.drive > 0.01) {
    const sh = ctx.createWaveShaper();
    sh.curve = driveCurve(patch.drive);
    sh.oversample = '2x';
    env.connect(sh);
    chainIn = sh;
  }
  chainIn.connect(lp).connect(out).connect(dest);
  const mix = ctx.createGain();
  mix.connect(env);
  const nodes: AudioNode[] = [mix, env, lp, out];
  if (chainIn !== env) nodes.push(chainIn);

  const oscs: Osc[] = [];
  const sources: AudioScheduledSourceNode[] = [];
  const addOsc = (type: OscillatorType, mult: number, level: number, detune = 0) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f * mult;
    o.detune.value = detune;
    const g = ctx.createGain();
    g.gain.value = level;
    o.connect(g).connect(mix);
    nodes.push(o, g);
    oscs.push({ node: o, mult });
    sources.push(o);
    return o;
  };
  const peak = 0.3 + 0.7 * n.vel;
  let relTau = 0.02;

  switch (patch.type) {
    case '808': {
      const o = addOsc('sine', 1, 1);
      addOsc('triangle', 2, 0.12);
      o.frequency.setValueAtTime(f * (1 + patch.punch * 1.2), when);
      o.frequency.setTargetAtTime(f, when, 0.012);
      lp.frequency.value = 700 + patch.tone * 5500;
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak, when + 0.004);
      env.gain.setTargetAtTime(0, when + 0.06, Math.max(0.05, patch.decay / 3.2));
      relTau = 0.025;
      break;
    }
    case 'log': {
      const o = addOsc('sine', 1, 1);
      addOsc('triangle', 2, 0.28);
      // the wooden knock of the log drum on top of its tone
      const knock = ctx.createBufferSource();
      knock.buffer = noise;
      const kb = ctx.createBiquadFilter();
      kb.type = 'bandpass';
      kb.frequency.value = 850;
      kb.Q.value = 2.5;
      const kg = ctx.createGain();
      kg.gain.setValueAtTime(0.9 * n.vel, when);
      kg.gain.setTargetAtTime(0, when, 0.009);
      knock.connect(kb).connect(kg).connect(mix);
      nodes.push(knock, kb, kg);
      sources.push(knock);
      addOsc('sine', 3.01, 0.12);
      o.frequency.setValueAtTime(f * 1.9, when);
      o.frequency.setTargetAtTime(f, when, 0.008);
      lp.frequency.value = 1300 + patch.tone * 3000;
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak, when + 0.002);
      env.gain.setTargetAtTime(0, when + 0.01, Math.max(0.03, patch.decay / 3.5));
      relTau = 0.03;
      break;
    }
    case 'sub': {
      addOsc('sine', 1, 1);
      lp.frequency.value = 400 + patch.tone * 1500;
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
      const ns = ctx.createBufferSource();
      ns.buffer = noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1200;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.12 * n.vel, when);
      ng.gain.setTargetAtTime(0, when, 0.006);
      ns.connect(bp).connect(ng).connect(mix);
      nodes.push(ns, bp, ng);
      sources.push(ns);
      if (patch.punch > 0.7) {
        // slapped: the thumb hits the string against the frets, a bright pop
        const slap = ctx.createBufferSource();
        slap.buffer = noise;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 2200;
        const sg = ctx.createGain();
        sg.gain.setValueAtTime(0.5 * n.vel, when);
        sg.gain.setTargetAtTime(0, when, 0.012);
        slap.connect(hp).connect(sg).connect(out);
        nodes.push(slap, hp, sg);
        sources.push(slap);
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
      lp.frequency.value = 600 + patch.tone * 1400;
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(peak, when + 0.006);
      env.gain.setTargetAtTime(peak * 0.25, when + 0.006, Math.max(0.03, patch.decay / 3));
      const ns = ctx.createBufferSource();
      ns.buffer = noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 900;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.25 * n.vel, when);
      ng.gain.setTargetAtTime(0, when, 0.01);
      ns.connect(bp).connect(ng).connect(mix);
      nodes.push(ns, bp, ng);
      sources.push(ns);
      relTau = 0.04;
      break;
    }
  }
  env.gain.setTargetAtTime(0, end, relTau);
  glideChain(oscs, n, Math.max(0.015, patch.glide));
  const stopAt = end + relTau * 7 + 0.02;
  for (const s of sources) {
    s.start(when);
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
