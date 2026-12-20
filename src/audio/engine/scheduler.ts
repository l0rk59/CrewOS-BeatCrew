// Plays timeline events on a context: picks the right voice per track,
// handles choke groups, monophonic tracks, sidechain and section transitions.

import type { InternalPluginInstance, Project, Track } from '../../core/types';
import { effectiveParamValue, INSTRUMENT_PLUGIN_FAMILIES } from '../plugins/realtime';
import { drumSound } from '../../core/presets';
import { stableTrackKey, stepSeconds } from '../../core/project';
import { sectionSpans, type PlayMode, type TimelineEvent } from '../../core/timeline';
import type { ClipSegment } from '../../core/audio-track';
import { AUTO_PARAM_LIST, AUTO_PARAMS, autoToAudio, autoValueAt, automatedTracks } from '../../core/automation';
import { sliceEnd } from '../dsp/edit';
import { drumVariant, hitVariant } from '../dsp/drums';
import { dbToGain } from '../../core/theory';
import {
  modelVariants, RoundRobin, SUSTAINED_VARIANTS, hashKey, modelBaseSeed, sustainedKind, sustainedLayer,
  type BufferCache,
} from './buffers';
import { modelVariantSeed } from '../dsp/instruments';
import type { MixGraph } from './graph';
import { noteVariant, playBass, playBuffer, playModel, playPluginInstrument, playSustained, playSynth, playZone, type Voice, type ZoneTone } from './voices';
import { banks } from '../banks';
import { zonesFor, type SfPreset, type SfZone } from '../soundfont';
import { SfzSelector } from '../sfz-select';
import { modelLayer, modelRoot } from '../dsp/instruments';
import { planOrnament } from './ornaments';

/** Premier instrument interne non bypassé attaché à la piste, s'il existe. */
export function pluginInstrumentFor(track: Track): InternalPluginInstance | undefined {
  return track.plugins?.find((inst) => !inst.bypass && inst.pluginId in INSTRUMENT_PLUGIN_FAMILIES);
}

export class Scheduler {
  private mono = new Map<string, Voice>();
  private choke = new Map<number, Voice>();
  private active = new Set<Voice>();
  /** round robin for notes played by hand (pads, keyboard) */
  private live = 0;
  /** sélection SFZ (RR séquentiel, lorand/hirand seedé par pas) */
  private sfz = new SfzSelector();
  /** round-robin prises modélisées/soutenues, par piste+note */
  private rr = new RoundRobin();
  /** voix SFZ en cours, pour le choke off_by */
  private sfzVoices: Array<{ voice: Voice; offBy: number; offMode?: 'fast' | 'normal' }> = [];

  constructor(
    private ctx: BaseAudioContext,
    private graph: MixGraph,
    private cache: BufferCache,
  ) {}

  /**
   * Plays one note of a track right now or at `when` (pads, keyboard,
   * previews). The voice joins `active` like a scheduled one, so stopAll()
   * cuts a long preview sample too (audit R9) instead of letting it ring
   * past the stop.
   */
  playNote(project: Project, track: Track, pitch: number, vel: number, when: number, end: number): Voice | null {
    this.live = (this.live + 1) % 4;
    const voice = this.trigger(project, track, { step: 0, end: 0, pitch, vel, track }, when, end, () => 0, this.live);
    if (voice) {
      this.active.add(voice);
      if (this.active.size > 256) {
        const now = this.ctx.currentTime;
        for (const v of this.active) if (v.end < now) this.active.delete(v);
      }
    }
    return voice;
  }

  schedule(project: Project, events: TimelineEvent[], toTime: (step: number) => number): void {
    const now = this.ctx.currentTime;
    const duckRelease = Math.min(0.32, stepSeconds(project.bpm) * 2.5);
    // rasgueado : les notes d'un même accord (même piste, même pas) sont
    // balayées par rang de hauteur, comme les cordes sous les ongles
    const staggerOf = new Map<TimelineEvent, number>();
    const groups = new Map<string, TimelineEvent[]>();
    for (const e of events) {
      if (!e.ornament) continue;
      const plan = planOrnament(e.ornament, Math.max(0.05, toTime(e.end) - toTime(e.step)));
      if (!plan.stagger) continue;
      const key = `${e.track.id}|${Math.round(e.step * 4)}`;
      const list = groups.get(key) ?? [];
      list.push(e);
      groups.set(key, list);
    }
    for (const list of groups.values()) {
      const sorted = [...list].sort((a, b) => a.pitch - b.pitch);
      sorted.forEach((e, i) => {
        const plan = planOrnament(e.ornament, 0.5);
        staggerOf.set(e, i * plan.stagger);
      });
    }
    for (const e of events) {
      const delay = staggerOf.get(e) ?? 0;
      const when = Math.max(toTime(e.step) + delay, now);
      const end = Math.max(when + 0.01, toTime(e.end) + delay);
      const v = this.trigger(project, e.track, e, when, end, toTime);
      if (v) this.active.add(v);
      if (e.track.role === 'kick' && e.vel > 0.2) this.graph.duckAll(when, duckRelease);
      if (e.vel > 0.2) this.graph.duckFrom(e.track.id, when, duckRelease);
    }
    if (this.active.size > 256) {
      for (const v of this.active) if (v.end < now) this.active.delete(v);
    }
  }

  /**
   * Clips audio/voix (+ gel) : segments déjà résolus (comping inclus).
   * Un segment commencé avant la fenêtre (seek au milieu d'un clip)
   * démarre à `fromStep` avec l'offset avancé — jamais de silence
   * jusqu'au prochain clip.
   */
  scheduleClips(project: Project, segments: ClipSegment[], fromStep: number, toTime: (step: number) => number): void {
    const now = this.ctx.currentTime;
    for (const seg of segments) {
      const track = project.tracks.find((t) => t.id === seg.trackId);
      if (!track) continue;
      const buf = this.cache.sample(seg.sampleId);
      if (!buf) continue;
      const segEnd = seg.startStep + seg.lenSteps;
      const startStep = Math.max(seg.startStep, fromStep);
      if (segEnd <= startStep) continue;
      const when = Math.max(now, toTime(startStep));
      const skippedSteps = startStep - seg.startStep;
      const stepSec = Math.max(0.01, toTime(seg.startStep + 1) - toTime(seg.startStep));
      const offset = seg.offsetSec + skippedSteps * stepSec * seg.rate;
      if (offset >= buf.duration - 0.005) continue;
      const endAt = toTime(segEnd);
      const voice = playBuffer(this.ctx, this.graph.strip(track).input, buf, {
        when, rate: seg.rate, gain: dbToGain(seg.gainDb), offset,
        endAt: Math.max(when + 0.01, endAt),
        attack: 0.003, release: 0.01,
        fadeInSec: skippedSteps > 0 ? 0.01 : seg.fadeInSteps * stepSec,
        fadeOutSec: seg.fadeOutSteps * stepSec,
      });
      this.active.add(voice);
      this.graph.duckFrom(seg.trackId, when, 0.25);
    }
  }

  private trigger(
    project: Project,
    track: Track,
    e: TimelineEvent,
    when: number,
    end: number,
    toTime: (step: number) => number,
    variant?: number,
  ): Voice | null {
    const dest = this.graph.strip(track).input;
    // v12 déterminisme : graines de variante sur l'identité musicale
    // stable, pas sur l'uid aléatoire de la piste (voir stableTrackKey).
    const trackKey = stableTrackKey(project, track);
    const velGain = e.vel * e.vel * 0.55 + e.vel * 0.45;
    let voice: Voice | null;

    if (track.kind === 'drum') {
      const drumPlugin = pluginInstrumentFor(track);
      const drumFamily = drumPlugin ? INSTRUMENT_PLUGIN_FAMILIES[drumPlugin.pluginId] : undefined;
      if (drumPlugin && (drumFamily === 'drums' || drumFamily === 'world-percussion')) {
        if (track.chokeGroup) this.choke.get(track.chokeGroup)?.choke(when);
        const pluginVoice = playPluginInstrument(
          this.ctx, dest, drumPlugin,
          { when, end, pitch: e.pitch + (e.cents ?? 0) / 100, vel: e.vel },
          this.cache.noise(),
          { step: e.step, endStep: e.end, stepToTime: toTime },
        );
        if (pluginVoice) {
          if (track.chokeGroup) this.choke.set(track.chokeGroup, pluginVoice);
          return pluginVoice;
        }
      }
      // every hit is a little different: round robin and strength
      const rr = variant ?? hitVariant(trackKey, e.step);
      // a drum of a recorded kit (SoundFont): its velocity layers do the rest
      if (!track.sampleId && track.drum?.bank) {
        const v = this.bankDrum(project, track, e, when, dest, rr);
        if (v) {
          if (track.chokeGroup) this.choke.get(track.chokeGroup)?.choke(when);
          if (track.chokeGroup) this.choke.set(track.chokeGroup, v);
          return v;
        }
      }
      const buffer = track.sampleId ? this.cache.sample(track.sampleId) : null;
      const buf = buffer ?? (track.drum ? this.cache.drum(drumVariant(track.drum, rr, e.vel)) : null);
      if (!buf) return null;
      const detune = buffer ? [0, 6, -6, 3][rr] : 0;
      const rate = Math.pow(2, (e.pitch - 60) / 12 + (detune + (e.cents ?? 0)) / 1200);
      if (track.chokeGroup) this.choke.get(track.chokeGroup)?.choke(when);
      voice = playBuffer(this.ctx, dest, buf, {
        when, rate, gain: velGain * (buffer ? [1, 0.97, 0.985, 0.96][rr] : 1),
        chokeFadeSec: chokeFadeFor(track.drum?.type),
      });
      if (track.chokeGroup) this.choke.set(track.chokeGroup, voice);
      return voice;
    }

    if (track.kind === 'sampler') {
      const s = track.sampler;
      if (!s) return null;
      // Crew Sampler Pro attaché : pitch/root/stretch/enveloppe pilotent la
      // lecture du sample de la piste (stretch = taux approché, étiqueté).
      const samplerPlugin = track.plugins?.find((inst) => !inst.bypass && inst.pluginId === 'sampler');
      const sp = (id: string, fallback: number) => {
        if (!samplerPlugin) return fallback;
        const value = effectiveParamValue(samplerPlugin, id, e.step);
        return Number.isFinite(value) ? value : fallback;
      };
      const pluginPitch = sp('pitch', 0);
      const pluginStretch = Math.max(0.5, Math.min(2, sp('stretch', 1)));
      const pluginRoot = samplerPlugin && 'root' in samplerPlugin.params ? sp('root', s.rootNote) : s.rootNote;
      const pluginAttack = samplerPlugin && 'attack' in samplerPlugin.params ? Math.max(0.0008, sp('attack', s.attack)) : s.attack;
      const pluginRelease = samplerPlugin && 'release' in samplerPlugin.params ? Math.max(0.01, sp('release', s.release)) : s.release;
      const pluginDecay = samplerPlugin && 'decay' in samplerPlugin.params ? sp('decay', 0.4) : undefined;
      const pluginSustain = samplerPlugin && 'sustain' in samplerPlugin.params ? sp('sustain', 0.6) : undefined;
      const buf = this.cache.sample(track.sampleId, s.reverse);
      if (!buf) return null;
      const dur = buf.duration;
      // round-robin sampler (plugin rr) : variantes déterministes de
      // lecture d'un même sample — micro-désaccord, niveau, départ —
      // honnête : ce n'est pas un multisample enregistré différent.
      const rrCount = Math.max(1, Math.min(8, Math.round(sp('rr', 1))));
      const rrIndex = rrCount > 1 ? hitVariant(trackKey, e.step) % rrCount : 0;
      const rrCents = [0, 6, -6, 3, -3, 9, -9, 5][rrIndex] * (rrCount / 8);
      const rrGain = [1, 0.97, 0.985, 0.96, 0.99, 0.95, 0.975, 0.965][rrIndex];
      const rrOffset = rrIndex * 0.0015;
      const tempoRate = s.sampleBpm && s.mode !== 'slices' && s.loop ? project.bpm / s.sampleBpm : 1;
      const gain = velGain * dbToGain(s.gain) * rrGain;
      if (s.choke) this.mono.get(track.id)?.choke(when);
      if (s.mode === 'slices') {
        const idx = Math.round(e.pitch) - 60;
        if (idx < 0 || idx >= s.slices.length) return null;
        const start = s.slices[idx];
        const stop = sliceEnd(s.slices, idx, dur);
        const rate = Math.pow(2, (s.pitch + pluginPitch) / 12) / pluginStretch;
        const offset = s.reverse ? dur - stop : start;
        const sliceTime = (stop - start) / rate;
        const endAt = Math.min(end, when + sliceTime - s.release);
        voice = playBuffer(this.ctx, dest, buf, {
          when, rate, gain, offset, endAt: Math.max(when + 0.005, endAt), attack: pluginAttack, release: pluginRelease, decay: pluginDecay, sustain: pluginSustain,
        });
      } else {
        const regionStart = (s.reverse ? 1 - s.end : s.start) * dur;
        const regionEnd = (s.reverse ? 1 - s.start : s.end) * dur;
        const semis = (s.mode === 'chromatic' ? e.pitch - pluginRoot + s.pitch + pluginPitch : e.pitch - 60 + s.pitch + pluginPitch) + ((e.cents ?? 0) + rrCents) / 100;
        const rate = (Math.pow(2, semis / 12) * tempoRate) / pluginStretch;
        const regionTime = (regionEnd - regionStart) / rate;
        let endAt: number;
        if (s.loop) endAt = end;
        else if (s.mode === 'chromatic') endAt = Math.min(end, when + regionTime - s.release);
        else endAt = when + regionTime - s.release;
        voice = playBuffer(this.ctx, dest, buf, {
          when, rate, gain, offset: Math.min(regionEnd - 0.01, regionStart + rrOffset),
          endAt: Math.max(when + 0.005, endAt),
          attack: pluginAttack, release: pluginRelease, decay: pluginDecay, sustain: pluginSustain,
          loop: s.loop, loopStart: regionStart, loopEnd: regionEnd,
        });
      }
      if (s.choke) this.mono.set(track.id, voice);
      return voice;
    }

    const chain = e.chain?.map((c) => ({ when: Math.max(when, toTime(c.step)), end: toTime(c.end), pitch: c.pitch + (c.cents ?? 0) / 100, vel: c.vel }));
    const tunedPitch = e.pitch + (e.cents ?? 0) / 100;
    // ornement rendu (vague 4) : notes de grâce + courbe/tremolo/vibrato
    const ornament = planOrnament(e.ornament, Math.max(0.05, end - when));
    for (const g of ornament.grace) {
      const gWhen = Math.max(this.ctx.currentTime, when + g.offset);
      const graceEvent: TimelineEvent = {
        ...e, pitch: e.pitch + g.semis, vel: Math.min(1, e.vel * g.velScale),
        ornament: undefined, chain: undefined,
      };
      const gv = this.trigger(project, track, graceEvent, gWhen, gWhen + g.len, toTime, variant);
      if (gv) this.active.add(gv);
    }
    const orn = {
      pitchCurve: ornament.pitchCurve.length ? ornament.pitchCurve : undefined,
      tremolo: ornament.tremolo,
      lateVibrato: ornament.lateVibrato,
    };
    // Instrument interne attaché à la piste : il devient la voix de la piste
    // (synth/bass), paramètres/automation/verrous/microtons/glide respectés.
    // Sampler/drums/world-perc sont traités dans leurs branches ci-dessus.
    const instrument = pluginInstrumentFor(track);
    const instrumentFamily = instrument ? INSTRUMENT_PLUGIN_FAMILIES[instrument.pluginId] : undefined;
    if (instrument && instrumentFamily && !['sampler', 'drums', 'world-percussion'].includes(instrumentFamily)) {
      const mono = track.kind === 'bass' || instrumentFamily === 'bass' || track.synth?.mono;
      if (mono) this.mono.get(track.id)?.choke(when);
      const pluginVoice = playPluginInstrument(
        this.ctx, dest, instrument,
        { when, end, pitch: tunedPitch, vel: e.vel, chain, ...orn },
        this.cache.noise(),
        { step: e.step, endStep: e.end, stepToTime: toTime },
      );
      if (pluginVoice) {
        if (mono) this.mono.set(track.id, pluginVoice);
        return pluginVoice;
      }
    }
    // a preset of an imported bank: every zone of the note (layers, stereo pairs);
    // if the bank is not on this device, the track's own sound plays instead
    if (track.kind === 'synth' && track.synth?.bank) {
      const preset = banks.preset(track.synth.bank);
      if (preset) {
        const zones = this.bankZones(preset, tunedPitch, e.vel, `${trackKey}|${e.step}|${variant ?? ''}`);
        this.sfzChoke(zones, when);
        const voices: Voice[] = [];
        const played: SfZone[] = [];
        for (const z of zones) {
          const buf = this.cache.bank(track.synth.bank.id, z.sample);
          if (buf) {
            voices.push(playZone(this.ctx, dest, track.synth, { when, end, pitch: tunedPitch, vel: e.vel, ...orn }, buf, z));
            played.push(z);
          } else banks.ensure(project);
        }
        this.sfzRegister(played, voices);
        if (voices.length) return combine(voices);
      } else banks.ensure(project);
    }
    if (track.kind === 'synth' && track.synth?.model) {
      const root = modelRoot(tunedPitch);
      const layer = modelLayer(e.vel);
      // round-robin audible : prise suivante à chaque répétition de
      // la même note sur la piste, graine dans la clé de cache
      const take = this.rr.next(`${trackKey}|${track.synth.model}|${root}|${layer}|${Math.round(e.pitch)}`, modelVariants(track.synth.model));
      // base + index de prise : geste stratifié anti-paires-clones (inst10)
      const buf = this.cache.model(track.synth.model, root, layer,
        modelBaseSeed(track.synth.model, root, layer), take);
      return playModel(this.ctx, dest, track.synth, { when, end, pitch: tunedPitch, vel: e.vel, variant: noteVariant(trackKey, e.step, e.pitch), ...orn }, buf, root);
    }
    // cordes/vents soutenus : modèle physique pré-rendu bouclé
    // (archet stick-slip, vent waveguide) plutôt que wavetable ;
    // repli wavetable si le patch demande FM/morph/sub (synthé assumé)
    if (track.kind === 'synth' && track.synth?.timbre && sustainedKind(track.synth.timbre)
      && track.synth.fm <= 0.001 && track.synth.sub <= 0.001 && track.synth.mix2 <= 0.001
      && !(track.synth.morph && track.synth.morph > 0.01)) {
      const timbre = track.synth.timbre;
      const root = modelRoot(tunedPitch);
      const layer = sustainedLayer(e.vel);
      const take = this.rr.next(`${trackKey}|${timbre}|${root}|${layer}|${Math.round(e.pitch)}`, SUSTAINED_VARIANTS);
      const count = Math.max(1, Math.min(3, Math.round(track.synth.unison)));
      const spread = Math.max(track.synth.spread, 6);
      const detunes = count === 1 ? [0] : count === 2 ? [-spread / 2, spread / 2] : [-spread, 0, spread];
      const base = hashKey(`${timbre}|${root}|${layer}`);
      const parts = detunes.map((detuneCents, i) => ({
        ...this.cache.sustained(timbre, root, layer, modelVariantSeed(base, (take + i) % SUSTAINED_VARIANTS)),
        detuneCents,
      }));
      if (track.synth.mono) this.mono.get(track.id)?.choke(when);
      voice = playSustained(this.ctx, dest, track.synth,
        { when, end, pitch: tunedPitch, vel: e.vel, chain, variant: noteVariant(trackKey, e.step, e.pitch), ...orn },
        parts, root);
      if (track.synth.mono) this.mono.set(track.id, voice);
      return voice;
    }
    if (track.kind === 'synth' && track.synth) {
      if (track.synth.mono) this.mono.get(track.id)?.choke(when);
      voice = playSynth(this.ctx, dest, track.synth, { when, end, pitch: tunedPitch, vel: e.vel, chain, variant: noteVariant(trackKey, e.step, e.pitch), ...orn }, this.cache.noise());
      if (track.synth.mono) this.mono.set(track.id, voice);
      return voice;
    }

    if (track.kind === 'bass' && track.bass) {
      this.mono.get(track.id)?.choke(when);
      // basse enregistrée (banque SFZ/SF2) : monophonique comme la basse
      // BeatCrew, repli synthé si la banque n'est pas sur cet appareil
      if (track.bass.bank) {
        const preset = banks.preset(track.bass.bank);
        if (preset) {
          const zones = this.bankZones(preset, tunedPitch, e.vel, `${trackKey}|${e.step}|${variant ?? ''}`);
          this.sfzChoke(zones, when);
          const tone: ZoneTone = {
            cutoff: Math.min(18000, 300 * Math.pow(2, track.bass.tone * 5)),
            filterType: 'lowpass', reso: 0.7, gain: track.bass.gain,
            attack: 0.002, release: 0.1,
          };
          const voices: Voice[] = [];
          const played: SfZone[] = [];
          for (const z of zones) {
            const buf = this.cache.bank(track.bass.bank.id, z.sample);
            if (buf) {
              voices.push(playZone(this.ctx, dest, tone, { when, end, pitch: tunedPitch, vel: e.vel, ...orn }, buf, z));
              played.push(z);
            } else banks.ensure(project);
          }
          this.sfzRegister(played, voices);
          if (voices.length) {
            voice = combine(voices);
            this.mono.set(track.id, voice);
            return voice;
          }
        } else banks.ensure(project);
      }
      voice = playBass(this.ctx, dest, track.bass, { when, end, pitch: tunedPitch, vel: e.vel, chain, variant: noteVariant(trackKey, e.step, e.pitch), ...orn }, this.cache.noise());
      this.mono.set(track.id, voice);
      return voice;
    }
    return null;
  }

  /** Zones d'une note : sélection SFZ déterministe, ou zones SF2. */
  private bankZones(preset: SfPreset, pitch: number, vel: number, seedKey: string): SfZone[] {
    return preset.kind === 'sfz'
      ? this.sfz.select(preset, pitch, Math.round(vel * 127), seedKey)
      : zonesFor(preset, pitch, Math.round(vel * 127));
  }

  /**
   * Choke SFZ : une zone de groupe G qui sonne étouffe les voix dont
   * off_by=G (hat fermé qui coupe le hat ouvert, etc.).
   * off_mode=normal relâche en fondu, fast coupe net.
   */
  private sfzChoke(zones: SfZone[], when: number): void {
    const groups = new Set(zones.map((z) => z.group ?? 0).filter((g) => g !== 0));
    if (groups.size) {
      for (const entry of this.sfzVoices) {
        if (entry.offBy !== 0 && groups.has(entry.offBy) && entry.voice.end > when) {
          if (entry.offMode === 'normal') entry.voice.release(when);
          else entry.voice.choke(when);
        }
      }
    }
    if (this.sfzVoices.length > 128) {
      this.sfzVoices = this.sfzVoices.filter((e) => e.voice.end > when);
    }
  }

  private sfzRegister(zones: SfZone[], voices: Voice[]): void {
    zones.forEach((z, i) => {
      if ((z.offBy ?? 0) !== 0 && voices[i]) {
        this.sfzVoices.push({ voice: voices[i], offBy: z.offBy!, offMode: z.offMode });
      }
    });
  }

  /**
   * One hit of a recorded kit: the drum's key in the kit, tuned by the
   * drum's tune and the note, shortened by its length, darkened by its tone.
   */
  private bankDrum(project: Project, track: Track, e: TimelineEvent, when: number, dest: AudioNode, rr: number): Voice | null {
    const d = track.drum!;
    const ref = d.bank!;
    const preset = banks.preset(ref);
    if (!preset) {
      banks.ensure(project);
      return null;
    }
    const zones = this.bankZones(preset, ref.note, e.vel, `${stableTrackKey(project, track)}|${e.step}|${rr}`);
    const tone: ZoneTone = {
      cutoff: d.tone >= 0.6 ? 20000 : 1200 * Math.pow(2, (d.tone / 0.6) * 4),
      filterType: 'lowpass',
      reso: 0.7,
      gain: 0,
      attack: 0,
      release: 0.08,
    };
    const pitch = ref.note + (e.pitch - 60) + d.tune + [0, 0.06, -0.06, 0.03][rr & 3];
    const end = when + 0.06 + 2.8 * Math.pow(Math.max(0.2, d.decay), 1.5);
    this.sfzChoke(zones, when);
    const voices: Voice[] = [];
    const played: SfZone[] = [];
    for (const z of zones) {
      const buf = this.cache.bank(ref.id, z.sample);
      if (buf) {
        voices.push(playZone(this.ctx, dest, tone, { when, end, pitch, vel: e.vel }, buf, z, false, chokeFadeFor(d.type)));
        played.push(z);
      } else banks.ensure(project);
    }
    this.sfzRegister(played, voices);
    return voices.length ? combine(voices) : null;
  }

  /** tracks that had curves the last time automation was scheduled */
  private automated = new Set<string>();

  /**
   * Drawn automation for the steps [from, to): each curve is set at the start
   * of the window and ramps through its points to the window's end, so
   * consecutive windows join without a jump. `fresh` (playback just started)
   * clears what was scheduled before.
   */
  scheduleAutomation(project: Project, mode: PlayMode, patternId: string | undefined, from: number, to: number, toTime: (step: number) => number, fresh = false): void {
    const now = automatedTracks(project);
    // curves erased since: back to neutral
    for (const id of this.automated) {
      if (now.has(id)) continue;
      // inf21 : ne pas créer le strip d'une piste absente du graphe
      // (rendu solo/stem onlyAudible) juste pour le remettre à neutre.
      this.graph.strips.get(id)?.resetAutomation(Math.max(this.ctx.currentTime, toTime(from)));
    }
    this.automated = now;
    // Automation des plugins internes : rampes AudioParam exactes sur la
    // fenêtre [from, to] (points de rupture interpolés aux bornes), même
    // code live et offline — l'export suit la courbe, pas un échantillon
    // par fenêtre. Paramètres verrouillés : gelés (voir realtime.ts).
    for (const track of project.tracks) {
      if (!track.plugins?.length) continue;
      // inf21 : en rendu solo/stem (onlyAudible), créer ici le strip
      // de chaque piste annulait l'économie — 6 strips muets (~25
      // nœuds chacun, envois branchés sur les retours) traitaient du
      // silence pendant chaque mesure solo du mix. En live, sync a
      // déjà créé tous les strips : comportement inchangé.
      const strip = this.graph.strips.get(track.id);
      if (strip) strip.schedulePluginAutomation(track.plugins, from, to, toTime);
    }
    if (project.masterPlugins?.length) {
      this.graph.master.schedulePluginAutomation(project.masterPlugins, from, to, toTime);
    }
    // automation master dessinée (timeline morceau ; pattern = bouclée)
    const masterLanes = (project.masterAutomation ?? []).filter((l) => l.points.length);
    if (masterLanes.length) {
      const totalLen = mode === 'pattern'
        ? Math.max(1, (project.patterns.find((p) => p.id === patternId) ?? project.patterns[0])?.length ?? 16)
        : Math.max(1, sectionSpans(project).reduce((m, sp) => Math.max(m, sp.end), 0));
      for (const param of ['volume', 'pan', 'filter'] as const) {
        const lane = masterLanes.find((l) => l.param === param);
        const p = this.graph.master.automation(param);
        const value = (step: number) => autoToAudio(param, lane
          ? autoValueAt(lane.points, ((step % totalLen) + totalLen) % totalLen)
          : AUTO_PARAMS[param].neutral);
        const ta = Math.max(this.ctx.currentTime, toTime(from));
        if (fresh) p.cancelScheduledValues(ta);
        p.setValueAtTime(value(from), ta);
        if (!lane) continue;
        const ramp = (v: number, t: number) => (param === 'filter'
          ? p.exponentialRampToValueAtTime(Math.max(20, v), t)
          : p.linearRampToValueAtTime(v, t));
        // points dans la fenêtre, boucles comprises
        const firstLoop = Math.floor(from / totalLen);
        for (let loop = firstLoop; loop * totalLen < to; loop++) {
          for (const pt of lane.points) {
            const sStep = loop * totalLen + pt.step;
            if (sStep > from && sStep < to) ramp(value(sStep), toTime(sStep));
          }
        }
        ramp(value(to), toTime(to));
      }
    } else if (fresh) {
      this.graph.master.resetAutomation(Math.max(this.ctx.currentTime, toTime(from)));
    }
    if (!now.size) return;
    let spans: Array<{ pattern: Project['patterns'][number] | undefined; start: number; end: number }>;
    if (mode === 'pattern') {
      // a looped pattern: one span per pass (renders of two loops, live playback wraps by itself)
      const pattern = project.patterns.find((p) => p.id === patternId) ?? project.patterns[0];
      const L = Math.max(1, pattern?.length ?? 16);
      spans = [];
      for (let k = Math.floor(from / L); k * L < to; k++) spans.push({ pattern, start: k * L, end: (k + 1) * L });
    } else {
      spans = sectionSpans(project).map((s) => ({ pattern: project.patterns.find((p) => p.id === s.section.patternId), start: s.start, end: s.end }));
    }
    for (const span of spans) {
      if (!span.pattern || span.end <= from || span.start >= to) continue;
      const a = Math.max(from, span.start);
      const b = Math.min(to, span.end);
      for (const track of project.tracks) {
        if (!now.has(track.id)) continue;
        const strip = this.graph.strips.get(track.id);
        if (!strip) continue; // inf21 : piste hors graphe (solo/stem), voir ci-dessus
        const lanes = span.pattern.automation?.[track.id] ?? [];
        for (const param of AUTO_PARAM_LIST) {
          const p = strip.automation(param);
          const ta = Math.max(this.ctx.currentTime, toTime(a));
          if (fresh && a === from) p.cancelScheduledValues(ta);
          const lane = lanes.find((l) => l.param === param && l.points.length);
          const value = (step: number) => autoToAudio(param, lane ? autoValueAt(lane.points, step - span.start) : AUTO_PARAMS[param].neutral);
          p.setValueAtTime(value(a), ta);
          if (!lane) continue;
          const ramp = (v: number, t: number) => (param === 'filter' ? p.exponentialRampToValueAtTime(Math.max(20, v), t) : p.linearRampToValueAtTime(v, t));
          for (const pt of lane.points) {
            const s = span.start + pt.step;
            if (s > a && s < b) ramp(value(s), toTime(s));
          }
          ramp(value(b), toTime(b));
        }
      }
    }
  }

  /** Section transitions (song mode): filter sweeps, risers, impacts. */
  scheduleSections(project: Project, mode: PlayMode, from: number, to: number, toTime: (step: number) => number): void {
    if (mode !== 'song') return;
    const stepSec = stepSeconds(project.bpm);
    const sweep = this.graph.master.sweep.frequency;
    for (const span of sectionSpans(project)) {
      const fx = span.section.fx;
      if (span.start >= from && span.start < to) {
        const t = Math.max(this.ctx.currentTime, toTime(span.start));
        const tEnd = toTime(span.end);
        sweep.cancelScheduledValues(t);
        if (fx.filterSweep) {
          sweep.setValueAtTime(320, t);
          sweep.exponentialRampToValueAtTime(16000, Math.max(t + 0.1, tEnd - 0.02));
          sweep.setValueAtTime(20000, tEnd);
        } else {
          sweep.setValueAtTime(20000, t);
        }
        if (fx.impact) {
          const buf = this.cache.drum(drumSound('impact', { seed: 4 }));
          const v = playBuffer(this.ctx, this.graph.fxInput, buf, { when: t, rate: 1, gain: 0.9 });
          this.active.add(v);
        }
      }
      if (fx.swell && span.start > 0) {
        // a reversed crash that peaks exactly on the first beat of the section
        const buf = this.cache.reversedDrum(drumSound('crash', { seed: 7, decay: 1.2, tone: 0.55 }));
        const startAt = toTime(span.start) - buf.duration;
        const startStep = span.start - buf.duration / stepSec;
        if (startStep >= from && startStep < to) {
          const v = playBuffer(this.ctx, this.graph.fxInput, buf, { when: Math.max(this.ctx.currentTime, startAt), rate: 1, gain: 0.55, offset: Math.max(0, this.ctx.currentTime - startAt) });
          this.active.add(v);
        }
      }
      if (fx.riser) {
        const riserSteps = Math.min(32, (span.end - span.start));
        const startStep = span.end - riserSteps;
        if (startStep >= from && startStep < to) {
          const seconds = riserSteps * stepSec;
          const buf = this.cache.drum(drumSound('riser', { decay: Math.max(0.2, Math.min(3, seconds / 3.2)), seed: 5 }));
          const v = playBuffer(this.ctx, this.graph.fxInput, buf, { when: Math.max(this.ctx.currentTime, toTime(startStep)), rate: 1, gain: 0.8 });
          this.active.add(v);
        }
      }
    }
  }

  /** Stops everything that is sounding or scheduled. */
  stopAll(t: number): void {
    for (const v of this.active) v.choke(t);
    this.active.clear();
    this.mono.clear();
    this.choke.clear();
    this.rr.reset();
    for (const s of this.graph.strips.values()) s.resetDuck();
    this.graph.fx.resetDelayDuck(t);
    const sweep = this.graph.master.sweep.frequency;
    sweep.cancelScheduledValues(0);
    sweep.setValueAtTime(20000, t);
  }
}

/** Fondu de choke par type : hat ouvert/cymbale étouffés en 40 ms, hat fermé 25 ms. */
function chokeFadeFor(type: string | undefined): number {
  if (type === 'openhat' || type === 'cymbal' || type === 'crash' || type === 'ride') return 0.04;
  if (type === 'hat') return 0.025;
  return 0;
}

/** Several voices sounding as one (the layers of a SoundFont note). */
function combine(voices: Voice[]): Voice {
  const v: Voice = {
    end: Math.max(...voices.map((x) => x.end)),
    choke(t: number) {
      for (const x of voices) x.choke(t);
      v.end = Math.min(v.end, t + 0.05);
    },
    release(t: number) {
      for (const x of voices) x.release(t);
    },
  };
  return v;
}
