import type { AudioData, DrumSound, InstrumentModel, Project } from '../../core/types';
import { drumKey, renderDrum } from '../dsp/drums';
import { MODEL_SR, modelLayer, modelRoot, renderModelNote } from '../dsp/instruments';
import { samples, type SampleStore } from '../samples';
import { banks } from '../banks';
import { LruCache } from '../../core/lru';

/** Notes of the modelled instruments, rendered once and shared by every context. */
// Bornés en LRU (audit P4) : mêmes plafonds qu'avant (500/600), mais une
// entrée relue redevient récente au lieu d'être évincée en pleine lecture.
const modelData = new LruCache<string, Float32Array>({ maxEntries: 500 });

function modelKey(model: InstrumentModel, root: number, layer: number): string {
  return `${model}|${root}|${layer}`;
}

export function modelSamples(model: InstrumentModel, root: number, layer: number): Float32Array {
  const key = modelKey(model, root, layer);
  let d = modelData.get(key);
  if (!d) {
    d = renderModelNote(model, root, layer, MODEL_SR);
    modelData.set(key, d);
  }
  return d;
}

/** Renders ahead every note the project's modelled instruments will need. Returns how many were rendered. */
export function warmInstruments(project: Project): number {
  let n = 0;
  for (const t of project.tracks) {
    const model = t.kind === 'synth' ? t.synth?.model : undefined;
    if (!model) continue;
    const seen = new Set<string>();
    for (const pt of project.patterns) {
      for (const note of pt.notes[t.id] ?? []) {
        const root = modelRoot(note.pitch);
        const layer = modelLayer(note.vel);
        const key = modelKey(model, root, layer);
        if (seen.has(key)) continue;
        seen.add(key);
        if (!modelData.has(key)) n++;
        modelSamples(model, root, layer);
      }
    }
  }
  return n;
}

export function toAudioBuffer(ctx: BaseAudioContext, data: AudioData): AudioBuffer {
  const chans = Math.max(1, data.channels.length);
  const len = Math.max(1, data.channels[0]?.length ?? 1);
  const buf = ctx.createBuffer(chans, len, data.sampleRate);
  data.channels.forEach((c, i) => buf.getChannelData(i).set(c.subarray(0, len)));
  return buf;
}

export function fromAudioBuffer(buf: AudioBuffer): AudioData {
  const channels: Float32Array[] = [];
  for (let i = 0; i < buf.numberOfChannels; i++) channels.push(new Float32Array(buf.getChannelData(i)));
  return { sampleRate: buf.sampleRate, channels };
}

/** Synthesized drums are pure functions of their parameters: shared by every context. */
const drumData = new LruCache<string, Float32Array>({ maxEntries: 600 });

function drumSamples(sound: DrumSound, sampleRate: number): Float32Array {
  const key = `${drumKey(sound)}@${sampleRate}`;
  let d = drumData.get(key);
  if (!d) {
    d = renderDrum(sound, sampleRate);
    drumData.set(key, d);
  }
  return d;
}

/** Poids mémoire d'un AudioBuffer, en octets (échantillons float32). */
function bufferBytes(buf: AudioBuffer): number {
  return buf.length * buf.numberOfChannels * 4;
}

interface SampleBuffers {
  version: number;
  fwd: AudioBuffer;
  rev?: AudioBuffer;
}

/** Audio buffers for one context: rendered drums, samples, noise. */
export class BufferCache {
  // Une seule borne LRU pour les quatre familles qui partagent cette map
  // (batteries, notes modélisées, échantillons de banques, batteries
  // inversées) : avant, seul drum() évacuait, les trois autres chemins
  // grossissaient sans limite dans la même map (audit P4). Plafond
  // historique de 400 entrées, conservé.
  private drums = new LruCache<string, AudioBuffer>({ maxEntries: 400 });
  // Les AudioBuffers des samples des projets précédents restaient en mémoire
  // toute la session. Bornés en nombre et en octets ; un buffer évincé est
  // simplement recréé au prochain appel, et une source en cours de lecture
  // garde sa propre référence, donc l'éviction ne coupe aucun son.
  private sampleBufs = new LruCache<string, SampleBuffers>({
    maxEntries: 64,
    maxWeight: 128 * 1024 * 1024,
    weightOf: (c) => bufferBytes(c.fwd) + (c.rev ? bufferBytes(c.rev) : 0),
  });
  private noiseBuf: AudioBuffer | null = null;

  /**
   * `store` is where sample audio is read from: the live library by
   * default, or a staged one while a new beat is being generated, so the
   * agents hear their samples before the library is swapped in.
   */
  constructor(
    private ctx: BaseAudioContext,
    private store: SampleStore = samples,
  ) {}

  drum(sound: DrumSound): AudioBuffer {
    const key = drumKey(sound);
    let b = this.drums.get(key);
    if (!b) {
      const data = drumSamples(sound, this.ctx.sampleRate);
      b = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
      b.getChannelData(0).set(data);
      this.drums.set(key, b);
    }
    return b;
  }

  /** One rendered note of a modelled instrument (at MODEL_SR: the context resamples it). */
  model(model: InstrumentModel, root: number, layer: number): AudioBuffer {
    const key = `model|${modelKey(model, root, layer)}`;
    let b = this.drums.get(key);
    if (!b) {
      const data = modelSamples(model, root, layer);
      b = this.ctx.createBuffer(1, data.length, MODEL_SR);
      b.getChannelData(0).set(data);
      this.drums.set(key, b);
    }
    return b;
  }

  /** A decoded sample of a SoundFont bank (warmed by banks.warm), or null if it is not ready. */
  bank(id: string, index: number): AudioBuffer | null {
    const key = `bank|${id}|${index}`;
    let b = this.drums.get(key);
    if (!b) {
      const audio = banks.sample(id, index);
      if (!audio || !audio.channels[0] || audio.channels[0].length < 2) return null;
      // stéréo préservée : buffer au nombre de canaux du sample SFZ
      const chans = Math.max(1, Math.min(2, audio.channels.length));
      b = this.ctx.createBuffer(chans, audio.channels[0].length, audio.sampleRate);
      for (let i = 0; i < chans; i++) b.getChannelData(i).set(audio.channels[i]);
      this.drums.set(key, b);
    }
    return b;
  }

  /** A synthesized drum played backwards (reverse cymbal swells). */
  reversedDrum(sound: DrumSound): AudioBuffer {
    const key = `rev|${drumKey(sound)}`;
    let b = this.drums.get(key);
    if (!b) {
      const data = drumSamples(sound, this.ctx.sampleRate);
      b = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
      b.getChannelData(0).set(new Float32Array(data).reverse());
      this.drums.set(key, b);
    }
    return b;
  }

  sample(id: string | undefined, reverse = false): AudioBuffer | null {
    const entry = this.store.get(id);
    if (!entry || !id) return null;
    let c = this.sampleBufs.get(id);
    if (!c || c.version !== entry.version) {
      c = { version: entry.version, fwd: toAudioBuffer(this.ctx, entry.data) };
      this.sampleBufs.set(id, c);
    }
    if (!reverse) return c.fwd;
    if (!c.rev) {
      c.rev = toAudioBuffer(this.ctx, {
        sampleRate: entry.data.sampleRate,
        channels: entry.data.channels.map((ch) => new Float32Array(ch).reverse()),
      });
      // le poids de l'entrée vient de doubler : reposer pour le comptabiliser
      this.sampleBufs.set(id, c);
    }
    return c.rev;
  }

  noise(): AudioBuffer {
    if (!this.noiseBuf) {
      const len = this.ctx.sampleRate * 2;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      let s = 12345;
      for (let i = 0; i < len; i++) {
        s = (s * 1664525 + 1013904223) >>> 0;
        d[i] = (s / 4294967296) * 2 - 1;
      }
    }
    return this.noiseBuf;
  }
}
