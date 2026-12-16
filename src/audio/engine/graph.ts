// The mixing graph, built the same way on a live AudioContext and on an
// OfflineAudioContext (export), so what you hear is what you export.
// Costly stages (saturation, compression, chorus, reverb) are only wired in
// when they are used, which keeps phones and offline renders light.

import type { AudioData, ChannelSettings, FxReturns, InternalPluginInstance, MasterSettings, Project, Track } from '../../core/types';
import { dbToGain } from '../../core/theory';
import { audibleTracks, stepSeconds } from '../../core/project';
import { LruCache } from '../../core/lru';
import { makeImpulse } from '../dsp/impulse';
import { vinylize } from '../dsp/vinyl';
import { toAudioBuffer } from './buffers';
import { disconnectWhenEnded } from './disconnect';
import { planSync, type SyncSnapshot } from './sync-diff';

/** Poids mémoire d'un AudioData, en octets (échantillons float32). */
function audioBytes(data: AudioData): number {
  return data.channels.reduce((sum, channel) => sum + channel.length * 4, 0);
}

/** Niveau de crête d'une fenêtre d'analyseur, 0..1 (vu-mètres). */
export function peakLevel(buf: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
  return peak;
}

type Param = AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };

export function holdAt(p: AudioParam, t: number): void {
  const q = p as Param;
  if (typeof q.cancelAndHoldAtTime === 'function') q.cancelAndHoldAtTime(t);
  else p.cancelScheduledValues(t);
}

function setSmooth(p: AudioParam, v: number, ctx: BaseAudioContext, immediate: boolean): void {
  if (!Number.isFinite(v)) return;
  if (immediate || ctx instanceof OfflineAudioContext) {
    p.value = v;
    return;
  }
  const t = ctx.currentTime;
  p.cancelScheduledValues(t);
  p.setTargetAtTime(v, t, 0.02);
}

// Borné (audit P4) : la clé est le montant au millième, un drag de slider
// créait des centaines de courbes de 2 048 à 8 192 floats jamais relâchées.
// 96 entrées gardent largement les réglages en cours d'écoute.
const curves = new LruCache<string, Float32Array<ArrayBuffer>>({ maxEntries: 96 });

/**
 * Tape-like saturation for the master: unity gain on quiet signals, the peaks
 * rounded off (about 1 dB at -6 dBFS for 15 %). Unlike driveCurve, it does not
 * lift the quiet parts, so it colours without squashing the transients.
 * The curve covers ±2 (fed at half level): a hot bus bends instead of clipping.
 */
export function tapeCurve(amount: number): Float32Array<ArrayBuffer> {
  const key = `tape|${amount.toFixed(3)}`;
  let c = curves.get(key);
  if (!c) {
    const n = 4096;
    c = new Float32Array(new ArrayBuffer(n * 4));
    const k = 1 + amount * 2;
    for (let i = 0; i < n; i++) {
      const x = ((i / (n - 1)) * 2 - 1) * 2;
      c[i] = Math.tanh(x * k) / k;
    }
    curves.set(key, c);
  }
  return c;
}

/** tanh saturation curve, cached per amount (channel drive: it lifts the body and clips the peaks). */
/** Bit crusher: the signal rounded to fewer levels (16 bits at 0, 4 bits at 1). */
export function crushCurve(amount: number): Float32Array<ArrayBuffer> {
  const key = `crush|${amount.toFixed(3)}`;
  let c = curves.get(key);
  if (!c) {
    const n = 8192;
    c = new Float32Array(new ArrayBuffer(n * 4));
    const levels = Math.pow(2, 16 - Math.max(0, Math.min(1, amount)) * 12) / 2;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.round(x * levels) / levels;
    }
    curves.set(key, c);
  }
  return c;
}

export function driveCurve(amount: number, ceiling = 1): Float32Array<ArrayBuffer> {
  const key = `${amount.toFixed(3)}|${ceiling.toFixed(3)}`;
  let c = curves.get(key);
  if (!c) {
    const n = 2048;
    c = new Float32Array(new ArrayBuffer(n * 4));
    const k = 1 + amount * 10;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = (Math.tanh(x * k) / Math.tanh(k)) * ceiling;
    }
    curves.set(key, c);
  }
  return c;
}

/**
 * Soft clipper. The shaper is fed half the signal (its input is [-1, 1]),
 * so the curve covers [-2, 2]: unity below 80 % of the ceiling, then a
 * smooth bend that never goes past the ceiling.
 */
function clipCurve(ceiling: number): Float32Array<ArrayBuffer> {
  const n = 8192;
  const c = new Float32Array(new ArrayBuffer(n * 4));
  const knee = 0.8 * ceiling;
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 2;
    const a = Math.abs(x);
    let y = a;
    if (a > knee) y = knee + (ceiling - knee) * Math.tanh((a - knee) / (ceiling - knee));
    c[i] = Math.sign(x) * y;
  }
  return c;
}

// Quelques variantes seulement (fréquence d'échantillonnage × quantité de
// lofi), mais borné comme les autres caches audio (audit P4).
const vinylCache = new LruCache<number, AudioData>({ maxEntries: 8, maxWeight: 32 * 1024 * 1024, weightOf: audioBytes });
function vinylNoise(sampleRate: number, amount: number): AudioData {
  const key = sampleRate * 10 + Math.round(amount * 4);
  let v = vinylCache.get(key);
  if (!v) {
    const n = sampleRate * 4;
    v = vinylize({ sampleRate, channels: [new Float32Array(n), new Float32Array(n)] }, { amount, seed: 11, width: 0.6 });
    vinylCache.set(key, v);
  }
  return v;
}

// 12 impulsions au plus (comme avant), et un plafond en octets : une
// reverb de 8 s en stéréo pèse ~2,8 Mo, le compte seul ne bornait pas assez.
const irCache = new LruCache<string, AudioData>({ maxEntries: 12, maxWeight: 64 * 1024 * 1024, weightOf: audioBytes });
function impulse(sampleRate: number, size: number, tone: number): AudioData {
  const key = `${sampleRate}|${size.toFixed(2)}|${tone.toFixed(2)}`;
  let ir = irCache.get(key);
  if (!ir) {
    ir = makeImpulse(sampleRate, size, tone);
    irCache.set(key, ir);
  }
  return ir;
}


/** Valeur d'un paramètre de plugin à un step (automation linéaire). */
export function pluginParamAt(inst: InternalPluginInstance, param: string, step = 0): number {
  const lane = inst.automation.find((a) => a.param === param);
  if (!lane?.points.length) return inst.params[param] ?? 0;
  const pts = [...lane.points].sort((a, b) => a.step - b.step);
  if (step <= pts[0]!.step) return pts[0]!.value;
  for (let i = 1; i < pts.length; i++) {
    if (step <= pts[i]!.step) {
      const a = pts[i - 1]!, b = pts[i]!;
      return a.value + (b.value - a.value) * ((step - a.step) / Math.max(1, b.step - a.step));
    }
  }
  return pts[pts.length - 1]!.value;
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export class ChannelStrip {
  readonly input: GainNode;
  readonly duck: GainNode;
  readonly analyser: AnalyserNode;
  private hp: BiquadFilterNode;
  private low: BiquadFilterNode;
  private mid: BiquadFilterNode;
  private high: BiquadFilterNode;
  private shaper: WaveShaperNode;
  private comp: DynamicsCompressorNode;
  private makeup: GainNode;
  private lp: BiquadFilterNode;
  private chorusWet: GainNode | null = null;
  private chorusLfo: OscillatorNode | null = null;
  private side: GainNode | null = null;
  private sideLfo: OscillatorNode | null = null;
  private phaserWet: GainNode | null = null;
  private phaserLfo: OscillatorNode | null = null;
  private flangerWet: GainNode | null = null;
  private flangerLfo: OscillatorNode | null = null;
  private crusher: WaveShaperNode | null = null;
  private lastCrush = -1;
  private wiredCrush = false;
  private pan: StereoPannerNode;
  private fader: GainNode;
  /** drawn automation: a low-pass, a pan and a gain after the fader (neutral when no curve is drawn) */
  private autoFilter: BiquadFilterNode;
  private autoPan: StereoPannerNode;
  private autoGain: GainNode;
  private autoRev: GainNode;
  private autoDel: GainNode;
  private muteGain: GainNode;
  private sendRev: GainNode;
  private sendDel: GainNode;
  private lastDrive = -1;
  private wiredDrive = false;
  private wiredComp = false;
  private wired = false;
  sidechain = 0;
  reverbSend = 0;

  constructor(private ctx: BaseAudioContext, master: AudioNode, reverb: AudioNode, delay: AudioNode) {
    const c = ctx;
    this.input = c.createGain();
    this.hp = c.createBiquadFilter();
    this.hp.type = 'highpass';
    this.hp.Q.value = 0.7;
    this.low = c.createBiquadFilter();
    this.low.type = 'lowshelf';
    this.low.frequency.value = 110;
    this.mid = c.createBiquadFilter();
    this.mid.type = 'peaking';
    this.mid.frequency.value = 1100;
    this.mid.Q.value = 0.8;
    this.high = c.createBiquadFilter();
    this.high.type = 'highshelf';
    this.high.frequency.value = 7000;
    this.shaper = c.createWaveShaper();
    this.comp = c.createDynamicsCompressor();
    this.comp.attack.value = 0.006;
    this.comp.release.value = 0.14;
    this.comp.knee.value = 6;
    this.makeup = c.createGain();
    this.lp = c.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.Q.value = 0.7;
    this.duck = c.createGain();
    this.pan = c.createStereoPanner();
    this.fader = c.createGain();
    this.autoFilter = c.createBiquadFilter();
    this.autoFilter.type = 'lowpass';
    this.autoFilter.Q.value = 0.9;
    this.autoFilter.frequency.value = 20000;
    this.autoPan = c.createStereoPanner();
    this.autoGain = c.createGain();
    this.autoRev = c.createGain();
    this.autoDel = c.createGain();
    this.muteGain = c.createGain();
    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 512;
    this.sendRev = c.createGain();
    this.sendDel = c.createGain();

    this.duck.connect(this.pan);
    this.pan.connect(this.fader);
    // the curves act after the fader, so the sends follow a fade like the dry sound
    this.fader.connect(this.autoFilter).connect(this.autoPan).connect(this.autoGain).connect(this.muteGain);
    this.muteGain.connect(master);
    if (!(ctx instanceof OfflineAudioContext)) this.muteGain.connect(this.analyser);
    // drawn send curves (delay throws, reverb swells) multiply the mixed sends
    this.muteGain.connect(this.autoRev).connect(this.sendRev).connect(reverb);
    this.muteGain.connect(this.autoDel).connect(this.sendDel).connect(delay);
  }

  /** Wires the insert chain, skipping saturation / crusher / compression when off. */
  /** The audio parameter a drawn curve moves. */
  automation(param: 'volume' | 'pan' | 'filter' | 'reverb' | 'delay'): AudioParam {
    switch (param) {
      case 'volume':
        return this.autoGain.gain;
      case 'pan':
        return this.autoPan.pan;
      case 'reverb':
        return this.autoRev.gain;
      case 'delay':
        return this.autoDel.gain;
      default:
        return this.autoFilter.frequency;
    }
  }

  /** Back to neutral (no curve), from time t. */
  resetAutomation(t: number): void {
    for (const [p, v] of [[this.autoGain.gain, 1], [this.autoPan.pan, 0], [this.autoFilter.frequency, 20000], [this.autoRev.gain, 1], [this.autoDel.gain, 1]] as Array<[AudioParam, number]>) {
      p.cancelScheduledValues(t);
      p.setValueAtTime(v, t);
    }
  }

  private rewire(drive: boolean, comp: boolean, crush: boolean): void {
    if (this.wired && drive === this.wiredDrive && comp === this.wiredComp && crush === this.wiredCrush) return;
    for (const n of [this.input, this.hp, this.low, this.mid, this.high, this.shaper, this.comp, this.makeup, this.lp]) n.disconnect();
    this.crusher?.disconnect();
    const chain: AudioNode[] = [this.input, this.hp, this.low, this.mid, this.high];
    if (drive) chain.push(this.shaper);
    if (crush) {
      if (!this.crusher) this.crusher = this.ctx.createWaveShaper();
      chain.push(this.crusher);
    }
    if (comp) chain.push(this.comp);
    chain.push(this.makeup, this.lp, this.duck);
    for (let i = 0; i < chain.length - 1; i++) chain[i].connect(chain[i + 1]);
    this.wired = true;
    this.wiredDrive = drive;
    this.wiredComp = comp;
    this.wiredCrush = crush;
  }

  /** Six all-pass stages swept by a slow LFO, mixed with the dry signal: moving notches. */
  private ensurePhaser(): GainNode {
    if (this.phaserWet) return this.phaserWet;
    const c = this.ctx;
    this.phaserLfo = c.createOscillator();
    this.phaserLfo.frequency.value = 0.27;
    const depth = c.createGain();
    depth.gain.value = 700;
    this.phaserLfo.connect(depth);
    let node: AudioNode = this.duck;
    for (let i = 0; i < 6; i++) {
      const ap = c.createBiquadFilter();
      ap.type = 'allpass';
      ap.frequency.value = 900 * Math.pow(1.35, i);
      ap.Q.value = 0.6;
      depth.connect(ap.frequency);
      node.connect(ap);
      node = ap;
    }
    this.phaserLfo.start();
    this.phaserWet = c.createGain();
    this.phaserWet.gain.value = 0;
    node.connect(this.phaserWet).connect(this.fader);
    return this.phaserWet;
  }

  private ensureFlanger(): GainNode {
    if (this.flangerWet) return this.flangerWet;
    const c = this.ctx;
    const delay = c.createDelay(0.02);
    delay.delayTime.value = 0.0035;
    this.flangerLfo = c.createOscillator();
    this.flangerLfo.frequency.value = 0.35;
    const depth = c.createGain();
    depth.gain.value = 0.0018;
    this.flangerLfo.connect(depth).connect(delay.delayTime);
    this.flangerLfo.start();
    const feedback = c.createGain();
    feedback.gain.value = 0.32;
    this.flangerWet = c.createGain();
    this.flangerWet.gain.value = 0;
    this.duck.connect(delay);
    delay.connect(feedback).connect(delay);
    delay.connect(this.flangerWet).connect(this.fader);
    return this.flangerWet;
  }

  private ensureChorus(): GainNode {
    if (this.chorusWet) return this.chorusWet;
    const c = this.ctx;
    const dl = c.createDelay(0.05);
    const dr = c.createDelay(0.05);
    dl.delayTime.value = 0.012;
    dr.delayTime.value = 0.016;
    this.chorusLfo = c.createOscillator();
    this.chorusLfo.frequency.value = 0.7;
    const depthL = c.createGain();
    const depthR = c.createGain();
    depthL.gain.value = 0.0025;
    depthR.gain.value = -0.0025;
    this.chorusLfo.connect(depthL).connect(dl.delayTime);
    this.chorusLfo.connect(depthR).connect(dr.delayTime);
    this.chorusLfo.start();
    const pl = c.createStereoPanner();
    const pr = c.createStereoPanner();
    pl.pan.value = -1;
    pr.pan.value = 1;
    this.chorusWet = c.createGain();
    this.chorusWet.gain.value = 0;
    this.duck.connect(dl).connect(pl).connect(this.chorusWet);
    this.duck.connect(dr).connect(pr).connect(this.chorusWet);
    this.chorusWet.connect(this.fader);
    return this.chorusWet;
  }

  /**
   * Width without phase trouble: a delayed, high-passed copy goes to the left
   * and, inverted, to the right. It cancels when summed to mono; the lows stay centred.
   */
  private ensureSide(): GainNode {
    if (this.side) return this.side;
    const c = this.ctx;
    const dl = c.createDelay(0.05);
    dl.delayTime.value = 0.0137;
    // the delay drifts slowly (±1.2 ms): no fixed comb colours the sound
    this.sideLfo = c.createOscillator();
    this.sideLfo.frequency.value = 0.21;
    const depth = c.createGain();
    depth.gain.value = 0.0012;
    this.sideLfo.connect(depth).connect(dl.delayTime);
    this.sideLfo.start();
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 250;
    hp.Q.value = 0.6;
    this.side = c.createGain();
    this.side.gain.value = 0;
    const invert = c.createGain();
    invert.gain.value = -1;
    const merge = c.createChannelMerger(2);
    this.duck.connect(dl).connect(hp).connect(this.side);
    this.side.connect(merge, 0, 0);
    this.side.connect(invert).connect(merge, 0, 1);
    merge.connect(this.fader);
    return this.side;
  }

  apply(s: ChannelSettings, audible: boolean, immediate = false): void {
    const c = this.ctx;
    const bypass = s.fxBypass === true;
    const crush = bypass ? 0 : s.crush ?? 0;
    this.rewire(!bypass && s.drive > 0.001, !bypass && s.comp > 0.001, crush > 0.001);
    if (crush > 0.001 && Math.abs(crush - this.lastCrush) > 0.001) {
      this.crusher!.curve = crushCurve(crush);
      this.lastCrush = crush;
    }
    setSmooth(this.hp.frequency, Math.max(10, s.lowCut), c, immediate);
    setSmooth(this.lp.frequency, Math.min(20000, Math.max(200, s.highCut)), c, immediate);
    setSmooth(this.low.gain, bypass ? 0 : s.eqLow, c, immediate);
    setSmooth(this.mid.gain, bypass ? 0 : s.eqMid, c, immediate);
    setSmooth(this.high.gain, bypass ? 0 : s.eqHigh, c, immediate);
    if (Math.abs(s.drive - this.lastDrive) > 0.001) {
      this.shaper.curve = s.drive > 0.001 ? driveCurve(s.drive * 0.65) : null;
      this.shaper.oversample = s.drive > 0.001 ? '2x' : 'none';
      this.lastDrive = s.drive;
    }
    const transient = bypass ? 0 : s.transient ?? 0;
    setSmooth(this.comp.threshold, -s.comp * 32, c, immediate);
    setSmooth(this.comp.ratio, 1 + s.comp * 7, c, immediate);
    setSmooth(this.comp.attack, Math.max(0.001, 0.006 - transient * 0.004), c, immediate);
    setSmooth(this.makeup.gain, dbToGain(s.comp * 9 - s.drive * 3 + transient * 1.5), c, immediate);
    if (s.chorus > 0.001 || this.chorusWet) setSmooth(this.ensureChorus().gain, bypass ? 0 : s.chorus * 0.55, c, immediate);
    const width = bypass ? 0 : s.width ?? 0;
    if (width > 0.001 || this.side) setSmooth(this.ensureSide().gain, width * 0.7, c, immediate);
    const phaser = bypass ? 0 : s.phaser ?? 0;
    if (phaser > 0.001 || this.phaserWet) setSmooth(this.ensurePhaser().gain, phaser * 0.8, c, immediate);
    const flanger = bypass ? 0 : s.flanger ?? 0;
    if (flanger > 0.001 || this.flangerWet) setSmooth(this.ensureFlanger().gain, flanger * 0.5, c, immediate);
    setSmooth(this.pan.pan, Math.max(-1, Math.min(1, s.pan)), c, immediate);
    setSmooth(this.fader.gain, s.volume <= -59 ? 0 : dbToGain(s.volume), c, immediate);
    setSmooth(this.muteGain.gain, audible ? 1 : 0, c, immediate);
    setSmooth(this.sendRev.gain, bypass ? 0 : s.reverb, c, immediate);
    setSmooth(this.sendDel.gain, bypass ? 0 : s.delay, c, immediate);
    this.sidechain = bypass ? 0 : s.sidechain;
    this.reverbSend = audible && !bypass ? s.reverb : 0;
  }

  /**
   * Branche les effets internes de la piste sur les nœuds temps réel du strip
   * (même graphe live/offline). Bypass = aucun effet. Les familles sans nœud
   * dédié (gate/de-esser/restauration/pitch-formant) agissent via leurs
   * noyaux purs hors-ligne et restent partielles en temps réel (documenté).
   */
  applyPlugins(instances: InternalPluginInstance[] | undefined, step = 0): void {
    if (!instances?.length) return;
    const c = this.ctx;
    for (const inst of instances) {
      if (inst.bypass) continue;
      const v = (param: string, fallback: number) => {
        const value = pluginParamAt(inst, param, step);
        return Number.isFinite(value) ? value : fallback;
      };
      switch (inst.pluginId) {
        case 'dynamic-eq':
          setSmooth(this.mid.frequency, clamp(v('freq', 300), 40, 16000), c, false);
          setSmooth(this.mid.Q, clamp(v('q', 1.2), 0.3, 12), c, false);
          setSmooth(this.mid.gain, clamp(v('gain', -3), -18, 18), c, false);
          break;
        case 'compressor':
          this.rewire(this.wiredDrive, true, this.wiredCrush);
          setSmooth(this.comp.threshold, clamp(v('threshold', -16), -60, 0), c, false);
          setSmooth(this.comp.ratio, clamp(v('ratio', 3), 1, 20), c, false);
          setSmooth(this.comp.attack, clamp(v('attack', 18) / 1000, 0.0001, 0.5), c, false);
          setSmooth(this.comp.release, clamp(v('release', 180) / 1000, 0.01, 1), c, false);
          setSmooth(this.makeup.gain, dbToGain(clamp(v('makeup', 2), 0, 24)), c, false);
          break;
        case 'saturation': {
          const drive = clamp(v('drive', 0.3), 0, 1) * clamp(v('mix', 0.3), 0, 1) * 2;
          this.rewire(drive > 0.001, this.wiredComp, this.wiredCrush);
          this.shaper.curve = drive > 0.001 ? driveCurve(Math.min(1, drive) * 0.8) : null;
          this.shaper.oversample = drive > 0.001 ? '4x' : 'none';
          break;
        }
        case 'exciter':
          setSmooth(this.high.frequency, clamp(v('freq', 8000), 2000, 16000), c, false);
          setSmooth(this.high.gain, clamp(v('amount', 0.25), 0, 1) * 6, c, false);
          break;
        case 'modulation':
          setSmooth(this.ensureChorus().gain, clamp(v('mix', 0.3), 0, 1) * 0.8, c, false);
          if (this.chorusLfo) setSmooth(this.chorusLfo.frequency, clamp(v('rate', 0.3), 0.01, 8), c, false);
          break;
        case 'spatial':
          setSmooth(this.ensureSide().gain, clamp((v('width', 1) - 0.5), 0, 1.5) * 0.6, c, false);
          break;
        case 'transient':
          setSmooth(this.comp.attack, clamp(0.006 - v('attack', 0.25) * 0.004, 0.0005, 0.05), c, false);
          break;
        case 'sidechain':
          this.sidechain = clamp(Math.abs(v('amountDb', -5)) / 24, 0, 1);
          break;
        case 'reverb':
          setSmooth(this.sendRev.gain, clamp(v('mix', 0.3), 0, 1), c, false);
          this.reverbSend = clamp(v('mix', 0.3), 0, 1);
          break;
        case 'delay':
          setSmooth(this.sendDel.gain, clamp(v('mix', 0.3), 0, 1), c, false);
          break;
        default:
          break; // instruments + familles noyau pur : pas de nœud strip dédié
      }
    }
  }

  /** Ducks the channel at time t (sidechain from the kick). */
  duckAt(t: number, releaseSec: number): void {
    if (this.sidechain <= 0.001) return;
    const g = this.duck.gain;
    g.setTargetAtTime(1 - this.sidechain * 0.9, t, 0.003);
    g.setTargetAtTime(1, t + 0.03, releaseSec / 3);
  }

  resetDuck(): void {
    const g = this.duck.gain;
    g.cancelScheduledValues(0);
    g.value = 1;
  }

  /** Peak level of the last few milliseconds, 0..1. */
  level(buf: Float32Array<ArrayBuffer>): number {
    this.analyser.getFloatTimeDomainData(buf);
    return peakLevel(buf);
  }

  dispose(): void {
    for (const lfo of [this.chorusLfo, this.sideLfo, this.phaserLfo, this.flangerLfo]) {
      try {
        lfo?.stop();
      } catch {
        /* already stopped */
      }
    }
    this.muteGain.disconnect();
    this.input.disconnect();
  }
}

export class MasterBus {
  readonly input: GainNode;
  readonly analyser: AnalyserNode;
  readonly output: GainNode;
  readonly sweep: BiquadFilterNode;
  private glue: DynamicsCompressorNode;
  private glueMakeup: GainNode;
  private low: BiquadFilterNode;
  private lowMid: BiquadFilterNode;
  private presence: BiquadFilterNode;
  private high: BiquadFilterNode;
  private sat: WaveShaperNode;
  /** halves the signal into the tape curve, which covers ±2 (+6 dBFS): a hot bus bends instead of clipping */
  private satIn: GainNode;
  private lofiLp: BiquadFilterNode;
  private widthLL: GainNode;
  private widthLR: GainNode;
  private widthRL: GainNode;
  private widthRR: GainNode;
  private pre: GainNode;
  private limiter: DynamicsCompressorNode;
  private clipIn: GainNode;
  private clip: WaveShaperNode;
  private vinylGain: GainNode;
  private vinylSource: AudioBufferSourceNode | null = null;
  private lastSat = -1;
  private lastCeiling = 99;
  private lofi = 0;

  constructor(private ctx: BaseAudioContext, destination: AudioNode) {
    const c = ctx;
    this.input = c.createGain();
    this.glue = c.createDynamicsCompressor();
    // 30 ms: the kick and snare attacks pass before the glue reacts (punch kept)
    this.glue.attack.value = 0.03;
    this.glue.release.value = 0.2;
    this.glue.knee.value = 10;
    this.glueMakeup = c.createGain();
    this.low = c.createBiquadFilter();
    this.low.type = 'lowshelf';
    this.low.frequency.value = 90;
    this.high = c.createBiquadFilter();
    this.high.type = 'highshelf';
    this.high.frequency.value = 9000;
    this.lowMid = c.createBiquadFilter();
    this.lowMid.type = 'peaking';
    this.lowMid.frequency.value = 350;
    this.lowMid.Q.value = 0.8;
    this.presence = c.createBiquadFilter();
    this.presence.type = 'peaking';
    this.presence.frequency.value = 3000;
    this.presence.Q.value = 0.8;
    this.sat = c.createWaveShaper();
    this.satIn = c.createGain();
    this.sweep = c.createBiquadFilter();
    this.sweep.type = 'lowpass';
    this.sweep.frequency.value = 20000;
    this.sweep.Q.value = 0.9;
    this.lofiLp = c.createBiquadFilter();
    this.lofiLp.type = 'lowpass';
    this.lofiLp.frequency.value = 20000;
    const split = c.createChannelSplitter(2);
    const merge = c.createChannelMerger(2);
    this.widthLL = c.createGain();
    this.widthLR = c.createGain();
    this.widthRL = c.createGain();
    this.widthRR = c.createGain();
    this.pre = c.createGain();
    this.limiter = c.createDynamicsCompressor();
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.001;
    this.limiter.release.value = 0.09;
    this.clipIn = c.createGain();
    this.clipIn.gain.value = 0.5;
    this.clip = c.createWaveShaper();
    this.clip.oversample = 'none';
    this.output = c.createGain();
    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 2048;
    this.vinylGain = c.createGain();
    this.vinylGain.gain.value = 0;

    this.input.connect(this.glue).connect(this.glueMakeup).connect(this.low).connect(this.lowMid).connect(this.presence).connect(this.high).connect(this.satIn).connect(this.sat)
      .connect(this.sweep).connect(this.lofiLp).connect(split);
    split.connect(this.widthLL, 0);
    split.connect(this.widthLR, 0);
    split.connect(this.widthRL, 1);
    split.connect(this.widthRR, 1);
    this.widthLL.connect(merge, 0, 0);
    this.widthRL.connect(merge, 0, 0);
    this.widthRR.connect(merge, 0, 1);
    this.widthLR.connect(merge, 0, 1);
    merge.connect(this.pre);
    this.vinylGain.connect(this.pre);
    this.pre.connect(this.limiter).connect(this.clipIn).connect(this.clip).connect(this.output);
    if (!(ctx instanceof OfflineAudioContext)) this.output.connect(this.analyser);
    this.output.connect(destination);
  }

  apply(m: MasterSettings, immediate = false): void {
    const c = this.ctx;
    setSmooth(this.glue.threshold, -m.glue * 22, c, immediate);
    setSmooth(this.glue.ratio, 1 + m.glue * 2.5, c, immediate);
    setSmooth(this.glueMakeup.gain, dbToGain(m.glue * 5), c, immediate);
    setSmooth(this.low.gain, m.eqLow, c, immediate);
    setSmooth(this.lowMid.gain, m.eqLowMid ?? 0, c, immediate);
    setSmooth(this.presence.gain, m.eqPresence ?? 0, c, immediate);
    setSmooth(this.high.gain, m.eqHigh, c, immediate);
    if (Math.abs(m.saturation - this.lastSat) > 0.001) {
      this.sat.curve = m.saturation > 0.001 ? tapeCurve(m.saturation) : null;
      this.sat.oversample = m.saturation > 0.001 ? '2x' : 'none';
      this.satIn.gain.value = m.saturation > 0.001 ? 0.5 : 1;
      this.lastSat = m.saturation;
    }
    setSmooth(this.lofiLp.frequency, m.lofi > 0.001 ? 16000 - m.lofi * 11500 : 20000, c, immediate);
    const w = Math.max(0, Math.min(2, m.width));
    setSmooth(this.widthLL.gain, (1 + w) / 2, c, immediate);
    setSmooth(this.widthRR.gain, (1 + w) / 2, c, immediate);
    setSmooth(this.widthLR.gain, (1 - w) / 2, c, immediate);
    setSmooth(this.widthRL.gain, (1 - w) / 2, c, immediate);
    setSmooth(this.pre.gain, dbToGain(m.drive), c, immediate);
    const ceiling = Math.max(-12, Math.min(0, m.ceiling));
    setSmooth(this.limiter.threshold, ceiling - 2, c, immediate);
    if (ceiling !== this.lastCeiling) {
      this.clip.curve = clipCurve(dbToGain(ceiling));
      this.lastCeiling = ceiling;
    }
    setSmooth(this.output.gain, dbToGain(m.volume), c, immediate);
    this.lofi = m.lofi;
  }

  /** Chaîne mastering interne sur le bus master (glue, largeur, ceiling). */
  applyPlugins(instances: InternalPluginInstance[] | undefined, step = 0): void {
    if (!instances?.length) return;
    const c = this.ctx;
    for (const inst of instances) {
      if (inst.bypass) continue;
      const v = (param: string, fallback: number) => {
        const value = pluginParamAt(inst, param, step);
        return Number.isFinite(value) ? value : fallback;
      };
      if (inst.pluginId === 'mastering') {
        const glue = clamp(v('glue', 0.4), 0, 1);
        setSmooth(this.glue.threshold, -glue * 22, c, false);
        setSmooth(this.glue.ratio, 1 + glue * 2.5, c, false);
        const w = clamp(v('width', 0.95), 0, 1.5);
        setSmooth(this.widthLL.gain, (1 + w) / 2, c, false);
        setSmooth(this.widthRR.gain, (1 + w) / 2, c, false);
        setSmooth(this.widthLR.gain, (1 - w) / 2, c, false);
        setSmooth(this.widthRL.gain, (1 - w) / 2, c, false);
        const ceiling = clamp(v('ceiling', -1), -6, 0);
        setSmooth(this.limiter.threshold, ceiling - 2, c, false);
        this.clip.curve = clipCurve(dbToGain(ceiling));
        this.lastCeiling = ceiling;
      } else if (inst.pluginId === 'saturation') {
        const amount = clamp(v('drive', 0.3), 0, 1);
        this.sat.curve = amount > 0.001 ? tapeCurve(amount) : null;
        this.sat.oversample = amount > 0.001 ? '4x' : 'none';
        this.satIn.gain.value = amount > 0.001 ? 0.5 : 1;
        this.lastSat = amount;
      } else if (inst.pluginId === 'compressor') {
        setSmooth(this.glue.threshold, clamp(v('threshold', -16), -60, 0), c, false);
        setSmooth(this.glue.ratio, clamp(v('ratio', 3), 1, 20), c, false);
      }
    }
  }

  /** Starts the vinyl crackle loop (only heard when lofi > 0). */
  startVinyl(at: number): void {
    if (this.lofi <= 0.001 || this.vinylSource) return;
    const noise = vinylNoise(this.ctx.sampleRate, Math.min(1, 0.4 + this.lofi));
    const src = this.ctx.createBufferSource();
    src.buffer = toAudioBuffer(this.ctx, noise);
    src.loop = true;
    src.connect(this.vinylGain);
    src.start(at);
    // Comme les voix (audit R1) : la source se déconnecte quand elle se
    // termine, sinon chaque play/stop avec lofi laisse une source branchée
    // sur le gain vinyle pour le reste de la session. Le gain, lui, fait
    // partie du graphe permanent et reste.
    disconnectWhenEnded([src], [src]);
    this.vinylSource = src;
    this.vinylGain.gain.setValueAtTime(Math.min(1.5, this.lofi * 1.6), at);
  }

  stopVinyl(at: number): void {
    if (!this.vinylSource) return;
    this.vinylGain.gain.setTargetAtTime(0, at, 0.05);
    try {
      this.vinylSource.stop(at + 0.3);
    } catch {
      /* ignore */
    }
    this.vinylSource = null;
  }
}

export class FxBuses {
  readonly reverbIn: GainNode;
  readonly delayIn: GainNode;
  private convolver: ConvolverNode;
  private delayA: DelayNode;
  private delayB: DelayNode;
  private fbA: GainNode;
  private fbB: GainNode;
  private toneA: BiquadFilterNode;
  private toneB: BiquadFilterNode;
  private predelay: DelayNode;
  private panA: StereoPannerNode;
  private panB: StereoPannerNode;
  private irKey = '';

  constructor(private ctx: BaseAudioContext, master: AudioNode) {
    const c = ctx;
    this.reverbIn = c.createGain();
    this.convolver = c.createConvolver();
    const revHp = c.createBiquadFilter();
    revHp.type = 'highpass';
    revHp.frequency.value = 220;
    this.predelay = c.createDelay(0.3);
    this.predelay.delayTime.value = 0.032;
    this.reverbIn.connect(revHp).connect(this.predelay).connect(this.convolver).connect(master);

    this.delayIn = c.createGain();
    const delHp = c.createBiquadFilter();
    delHp.type = 'highpass';
    delHp.frequency.value = 280;
    this.delayA = c.createDelay(4);
    this.delayB = c.createDelay(4);
    this.fbA = c.createGain();
    this.fbB = c.createGain();
    this.toneA = c.createBiquadFilter();
    this.toneB = c.createBiquadFilter();
    this.toneA.type = 'lowpass';
    this.toneB.type = 'lowpass';
    this.panA = c.createStereoPanner();
    this.panB = c.createStereoPanner();
    this.panA.pan.value = -0.7;
    this.panB.pan.value = 0.7;
    this.delayIn.connect(delHp).connect(this.delayA);
    this.delayA.connect(this.panA).connect(master);
    this.delayA.connect(this.fbA).connect(this.toneA).connect(this.delayB);
    this.delayB.connect(this.panB).connect(master);
    this.delayB.connect(this.fbB).connect(this.toneB).connect(this.delayA);
  }

  /** reverbUsed: some heard track sends to the reverb (else it stays off). */
  apply(fx: FxReturns, bpm: number, immediate: boolean, reverbUsed: boolean): void {
    const key = `${fx.reverbSize.toFixed(2)}|${fx.reverbTone.toFixed(2)}`;
    if (reverbUsed && key !== this.irKey) {
      const ir = impulse(this.ctx.sampleRate, Math.max(0.3, Math.min(8, fx.reverbSize)), fx.reverbTone);
      this.convolver.buffer = toAudioBuffer(this.ctx, ir);
      this.irKey = key;
    }
    const time = Math.min(3.9, stepSeconds(bpm) * Math.max(0.5, fx.delaySteps));
    setSmooth(this.delayA.delayTime, time, this.ctx, immediate);
    setSmooth(this.delayB.delayTime, time, this.ctx, immediate);
    setSmooth(this.predelay.delayTime, Math.max(0, Math.min(0.25, (fx.reverbPredelayMs ?? 32) / 1000)), this.ctx, immediate);
    const pingPong = fx.delayPingPong !== false;
    setSmooth(this.panA.pan, pingPong ? -0.7 : -0.15, this.ctx, immediate);
    setSmooth(this.panB.pan, pingPong ? 0.7 : 0.15, this.ctx, immediate);
    const ducking = Math.max(0, Math.min(1, fx.delayDucking ?? 0));
    const fb = Math.max(0, Math.min(0.85, fx.delayFeedback)) * (1 - ducking * 0.35);
    setSmooth(this.fbA.gain, fb, this.ctx, immediate);
    setSmooth(this.fbB.gain, fb, this.ctx, immediate);
    const tone = 1200 + fx.delayTone * 9000;
    setSmooth(this.toneA.frequency, tone, this.ctx, immediate);
    setSmooth(this.toneB.frequency, tone, this.ctx, immediate);
  }
}

/** All the mixing for one context: a strip per track, FX returns, master. */
export class MixGraph {
  readonly master: MasterBus;
  readonly fx: FxBuses;
  readonly strips = new Map<string, ChannelStrip>();
  /** dernière synchronisation appliquée, pour le diff par référence (P5) */
  private lastSync: SyncSnapshot | null = null;
  /** direct line into the master, for transitions (risers, impacts) */
  readonly fxInput: GainNode;

  constructor(readonly ctx: BaseAudioContext, destination: AudioNode = ctx.destination) {
    this.master = new MasterBus(ctx, destination);
    this.fx = new FxBuses(ctx, this.master.input);
    this.fxInput = ctx.createGain();
    this.fxInput.gain.value = 0.7;
    this.fxInput.connect(this.master.input);
  }

  strip(track: Track): ChannelStrip {
    let s = this.strips.get(track.id);
    if (!s) {
      s = new ChannelStrip(this.ctx, this.master.input, this.fx.reverbIn, this.fx.delayIn);
      s.apply(track.mixer, true, true);
      this.strips.set(track.id, s);
    }
    return s;
  }

  /**
   * Brings the graph in line with the project. `audible` overrides mute/solo
   * (stems); `onlyAudible` skips strips of silent tracks (offline renders).
   */
  sync(project: Project, opts: { immediate?: boolean; audible?: Set<string>; neutralMaster?: boolean; onlyAudible?: boolean } = {}): void {
    const heard = opts.audible ?? audibleTracks(project);
    const ids = new Set(project.tracks.map((t) => t.id));
    for (const [id, strip] of this.strips) {
      if (!ids.has(id)) {
        strip.dispose();
        this.strips.delete(id);
      }
    }
    // Diff par référence (voir sync-diff.ts) : pendant un drag de slider,
    // seule la piste touchée est réappliquée, pas les ~20 paramètres de
    // toutes les pistes. `immediate` réapplique toujours tout.
    const plan = planSync(this.lastSync, project, heard, opts);
    for (const t of project.tracks) {
      if (opts.onlyAudible && !heard.has(t.id)) continue;
      const strip = this.strip(t);
      if (plan.applyTracks.has(t.id)) { strip.apply(t.mixer, heard.has(t.id), opts.immediate); strip.applyPlugins(t.plugins); }
    }
    if (plan.applyMaster) {
      const master = opts.neutralMaster
        ? { ...project.master, glue: 0, drive: 0, saturation: 0, lofi: 0, eqLow: 0, eqHigh: 0, width: 1 }
        : project.master;
      this.master.apply(master, opts.immediate);
      if (!opts.neutralMaster) this.master.applyPlugins(project.masterPlugins);
    }
    if (plan.applyFx) this.fx.apply(project.fx, project.bpm, !!opts.immediate, plan.reverbUsed);
    this.lastSync = plan.snapshot;
  }

  duckAll(t: number, releaseSec: number): void {
    for (const s of this.strips.values()) s.duckAt(t, releaseSec);
  }
}
