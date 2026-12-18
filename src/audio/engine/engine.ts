// The live audio engine: one AudioContext, a look-ahead scheduler that reads
// the current project on every tick (edits are heard on the next loop),
// pads and keyboard previews, metronome and level meters.

import type { AudioData, Project, Track } from '../../core/types';
import { stepSeconds } from '../../core/project';
import { collectAudioSegments, collectEvents, playLength, type PlayMode } from '../../core/timeline';
import { bpmAtStep, secondsToStep, stepToSeconds } from '../../core/tempo-map';
import { BufferCache, toAudioBuffer, warmInstruments, warmRemaining } from './buffers';
import { MixGraph, peakLevel } from './graph';
import { Scheduler } from './scheduler';
import { disconnectWhenEnded, playBuffer, type Voice } from './voices';
import { clampSeekStep, GenerationGate, resyncStep } from './transport';
import { banks } from '../banks';
import { drumSound } from '../../core/presets';
import { nextBarStep, transitionPlan, type LiveTransitionKind } from '../../integration/live';

type Listener = () => void;

const LOOKAHEAD = 0.14;
const TICK_MS = 25;

export class AudioEngine {
  ctx: AudioContext | null = null;
  graph: MixGraph | null = null;
  private cache: BufferCache | null = null;
  private scheduler: Scheduler | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** every play()/stop() bumps this; a start whose token went stale abandons */
  private gate = new GenerationGate();
  /** the token of the start currently warming up, if any */
  private startingToken: number | null = null;
  private getProject: () => Project = () => {
    throw new Error('engine not bound');
  };
  private listeners = new Set<Listener>();

  playing = false;
  /**
   * Pause réelle : le contexte est suspendu (horloge gelée), donc voix,
   * queues reverb/delay et grille reprennent exactement où elles se sont
   * arrêtées. `playing` reste vrai pendant la pause ; `paused` distingue.
   */
  paused = false;
  /** Point de départ posé à l'arrêt (scrub sans lecture), consommé au play. */
  cue: { step: number; mode: PlayMode; patternId: string | undefined } | null = null;
  mode: PlayMode = 'pattern';
  patternId: string | undefined;
  metronome = false;
  /** pattern en attente de lancement quantifié à la mesure (live, point 4) */
  pendingPattern: { patternId: string; atStep: number } | null = null;
  /** boucle de section en mode morceau (live, point 4), pas absolus */
  loopRange: { from: number; to: number } | null = null;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private warmTimer: ReturnType<typeof setTimeout> | null = null;
  /** le gate master est ouvert (false après un stop depuis la pause) */
  private gateOpen = true;

  private anchorTime = 0;
  private anchorStep = 0;
  private bpm = 120;
  private nextStep = 0;
  private loopLen = 64;
  private meterBuf = new Float32Array(512);
  private previewVoice: Voice | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  /** count-in clicks already scheduled, so stop() can silence the rest */
  private countInNodes: OscillatorNode[] = [];
  /** the next automation window is the first since playback started */
  private autoFresh = true;
  /** premier tick après play/seek : les clips déjà commencés démarrent au milieu */
  private clipFresh = true;
  /** instantané tempo (BPM + carte) auquel l'ancre est attachée */
  private tempoSnapshot: { bpm: number; tempoMap?: Project['tempoMap'] } = { bpm: 120 };

  bind(getProject: () => Project): void {
    this.getProject = getProject;
  }

  /** Creates the context (must follow a user gesture on mobile). */
  async ensure(): Promise<AudioContext> {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor({ latencyHint: 'interactive' });
      this.graph = new MixGraph(this.ctx);
      this.cache = new BufferCache(this.ctx);
      this.scheduler = new Scheduler(this.ctx, this.graph, this.cache);
      this.graph.sync(this.getProject(), { immediate: true });
    }
    // inserts gate/de-esser/restauration/pitch-formant prêts avant le premier
    // son (rapide si déjà chargé ou si le projet n'en utilise pas)
    await this.graph!.preparePlugins(this.getProject());
    // En pause, le contexte reste suspendu : un play() en warm-up ou un
    // aperçu ne doit pas relancer la lecture gelée par surprise. La reprise
    // explicite (resume/play finalisé) rouvre contexte et gate.
    if (!this.paused) {
      if (!this.gateOpen) this.rampGate(1, 0.008);
      if (this.ctx.state !== 'running') await this.ctx.resume();
    }
    return this.ctx;
  }

  /** Rampe courte du gate master : aucun clic de pause/reprise. */
  private rampGate(to: number, seconds: number): void {
    if (!this.ctx || !this.graph) return;
    const g = this.graph.master.gate.gain;
    const t = this.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(to, t + Math.max(0.001, seconds));
    this.gateOpen = to > 0;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  /** Applies mixer / FX changes of the project. */
  sync(project: Project): void {
    if (!this.graph || !this.ctx) return;
    this.graph.sync(project);
    const tempoChanged = project.bpm !== this.tempoSnapshot.bpm
      || JSON.stringify(project.tempoMap ?? null) !== JSON.stringify(this.tempoSnapshot.tempoMap ?? null);
    if (this.playing && tempoChanged) {
      // keep the beat where it is: re-anchor at the next unscheduled step
      // (carte tempo comprise : l'ancre suit la nouvelle grille)
      this.anchorTime = this.stepTime(this.nextStep);
      this.anchorStep = this.nextStep;
      this.bpm = project.bpm;
      this.tempoSnapshot = { bpm: project.bpm, tempoMap: project.tempoMap };
    } else if (!this.playing) {
      this.tempoSnapshot = { bpm: project.bpm, tempoMap: project.tempoMap };
    }
    if (this.playing) this.loopLen = playLength(project, this.mode, this.patternId);
  }

  /** True while a play() is still warming up (context, banks) and has not started yet. */
  get starting(): boolean {
    return this.startingToken !== null;
  }

  /**
   * Starts playback; `countIn` bars of metronome clicks first (live recording).
   * Concurrent starts cannot pile up: each play() takes a generation token,
   * a newer play() or a stop() invalidates it, and a stale start abandons
   * after its current await instead of posing a second timer. The previous
   * playback keeps running during warm-up and is only torn down once the
   * new one is ready, so a failed start leaves it untouched.
   */
  /** Complète le pool round-robin en tranches de ~24 ms, hors chemin critique. */
  private scheduleWarmRest(project: Project, token: number): void {
    if (this.warmTimer) clearTimeout(this.warmTimer);
    const step = () => {
      this.warmTimer = null;
      if (!this.gate.isCurrent(token)) return;
      warmInstruments(project, 24);
      if (warmRemaining(project) > 0) this.warmTimer = setTimeout(step, 60);
    };
    this.warmTimer = setTimeout(step, 60);
  }

  async play(mode: PlayMode, patternId: string | undefined, fromStep = 0, countIn = 0): Promise<void> {
    const token = this.gate.begin();
    this.startingToken = token;
    this.emit(); // starting visible (UI + harnais) dès le warm-up
    try {
      const ctx = await this.ensure();
      if (!this.gate.isCurrent(token)) return;
      const project = this.getProject();
      this.graph!.sync(project, { immediate: true });
      // Premières prises rendues avant le premier temps ; le pool
      // round-robin se complète en tranches idle pendant la lecture
      // (lot inst2 : plus de bloc synchrone notes×couches×4 prises qui
      // chauffait le téléphone avant même de jouer). Une prise pas
      // encore chaude se rend à la demande dans le scheduler.
      warmInstruments(project, Number.POSITIVE_INFINITY, 0);
      this.scheduleWarmRest(project, token);
      await banks.warm(project);
      await this.graph!.preparePlugins(project);
      if (!this.gate.isCurrent(token)) return;
      this.graph!.sync(project, { immediate: true });
      // no await past this point: the swap below cannot be interleaved
      const wasPaused = this.paused;
      this.paused = false;
      this.cue = null;
      if (this.suspendTimer) clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
      this.teardown();
      if (wasPaused) {
        // l'ancienne lecture gelée est coupée (teardown, horloge encore
        // gelée) avant de rouvrir contexte et gate : pas de bouffée de
        // l'ancien morceau pendant le warm-up ni au redémarrage.
        this.rampGate(1, 0.012);
        void ctx.resume();
      } else if (!this.gateOpen) {
        this.rampGate(1, 0.008);
      }
      this.mode = mode;
      this.patternId = patternId;
      this.pendingPattern = null;
      this.loopRange = null;
      this.bpm = project.bpm;
      this.tempoSnapshot = { bpm: project.bpm, tempoMap: project.tempoMap };
      this.clipFresh = true;
      this.loopLen = playLength(project, mode, patternId);
      const lead = countIn > 0 ? countIn * 16 * stepSeconds(project.bpm) : 0;
      if (lead > 0) this.countInClicks(ctx.currentTime + 0.06, countIn * 4, 4 * stepSeconds(project.bpm));
      this.anchorTime = ctx.currentTime + 0.06 + lead;
      this.anchorStep = fromStep;
      this.nextStep = fromStep;
      this.autoFresh = true;
      this.playing = true;
      this.graph!.master.startVinyl(this.anchorTime);
      this.tick();
      if (this.timer) clearInterval(this.timer);
      this.timer = setInterval(() => this.tick(), TICK_MS);
      this.emit();
    } finally {
      if (this.startingToken === token) {
        this.startingToken = null;
        this.emit();
      }
    }
  }

  stop(): void {
    this.pendingPattern = null;
    this.loopRange = null;
    // invalidate any start still warming up: it must not begin after this
    this.gate.invalidate();
    this.startingToken = null;
    const wasPaused = this.paused;
    this.paused = false;
    this.cue = null;
    if (this.suspendTimer) clearTimeout(this.suspendTimer);
    this.suspendTimer = null;
    this.teardown();
    if (wasPaused && this.ctx && this.ctx.state !== 'running') {
      // les voix coupées finissent leur fondu en silence (gate fermé, rouvert
      // au prochain ensure) et le contexte repart pour les aperçus.
      void this.ctx.resume();
    }
    this.emit();
  }

  /**
   * Pause réelle : fondu gate de 12 ms puis suspension du contexte.
   * L'horloge audio gèle — position, voix en cours, queues d'effets et
   * automation reprennent à l'échantillon près à la reprise, sans
   * re-déclencher les notes. Refusée à l'arrêt ou pendant un warm-up.
   */
  pause(): boolean {
    if (!this.playing || this.paused || this.starting || !this.ctx) return false;
    this.paused = true;
    this.rampGate(0, 0.012);
    if (this.suspendTimer) clearTimeout(this.suspendTimer);
    this.suspendTimer = setTimeout(() => {
      this.suspendTimer = null;
      if (this.paused && this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
    }, 18);
    this.emit();
    return true;
  }

  /** Reprend exactement où la pause a gelé le contexte. */
  resume(): boolean {
    if (!this.paused || !this.ctx) return false;
    if (this.suspendTimer) clearTimeout(this.suspendTimer);
    this.suspendTimer = null;
    this.paused = false;
    // rampe planifiée sur l'horloge gelée : elle démarre avec la reprise
    this.rampGate(1, 0.012);
    if (this.ctx.state !== 'running') void this.ctx.resume();
    this.emit();
    return true;
  }

  /**
   * Seek synchrone dans la boucle en cours (lecture ou pause), sans
   * warm-up : les voix planifiées sont coupées en fondu court (anti-clic,
   * les queues reverb/delay continuent), la grille est ré-ancrée et le
   * scheduler remplit immédiatement la fenêtre d'avance. En pause, les
   * notes sont planifiées sur l'horloge gelée et sonnent à la reprise.
   */
  seek(step: number): boolean {
    if (!this.playing || !this.ctx || !this.scheduler) return false;
    const project = this.getProject();
    this.loopLen = playLength(project, this.mode, this.patternId);
    const target = clampSeekStep(step, this.loopLen, this.mode);
    const t = this.ctx.currentTime;
    this.scheduler.stopAll(t);
    for (const o of this.countInNodes) {
      try {
        o.stop(t);
      } catch {
        /* already ended */
      }
    }
    this.countInNodes = [];
    this.bpm = project.bpm;
    this.tempoSnapshot = { bpm: project.bpm, tempoMap: project.tempoMap };
    this.clipFresh = true;
    this.anchorTime = t + 0.03;
    this.anchorStep = target;
    this.nextStep = target;
    this.autoFresh = true;
    this.tick();
    this.emit();
    return true;
  }

  /**
   * Pose un point de départ à l'arrêt (scrub sans lancer la lecture) :
   * le prochain play du même mode/pattern part de là. Stop l'efface.
   */
  setCue(step: number, mode: PlayMode, patternId: string | undefined): boolean {
    if (this.playing) return false;
    const len = playLength(this.getProject(), mode, patternId);
    this.cue = { step: clampSeekStep(step, len, mode), mode, patternId };
    this.emit();
    return true;
  }

  /** Pas de départ pour ce mode/pattern : le cue posé, sinon 0. */
  cueFor(mode: PlayMode, patternId: string | undefined): number {
    return this.cue && this.cue.mode === mode && this.cue.patternId === patternId ? this.cue.step : 0;
  }

  /**
   * Retour au premier plan : si le système a suspendu le contexte pendant
   * la lecture (appel, verrouillage), on le relance ; la grille gelée avec
   * lui reprend sans rafale (resyncStep couvre le cas timer throttlé).
   * Une pause utilisateur n'est jamais levée ici.
   */
  onVisible(): void {
    if (this.playing && !this.paused && this.ctx && this.ctx.state !== 'running') {
      void this.ctx.resume();
    }
  }

  /** Clears the timer and silences the voices, without touching the gate. */
  private teardown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.ctx && this.scheduler) {
      const t = this.ctx.currentTime;
      this.scheduler.stopAll(t);
      // l'écoute d'un sample dans l'éditeur se coupe aussi (audit R9)
      this.stopPreview();
      this.graph?.master.stopVinyl(t);
      for (const o of this.countInNodes) {
        try {
          o.stop(t);
        } catch {
          /* already ended */
        }
      }
      this.countInNodes = [];
    }
    this.playing = false;
  }

  /** Current step inside the loop, the cue when stopped on one, else -1. */
  position(): number {
    if (!this.playing) return this.cue ? this.cue.step : -1;
    if (!this.ctx) return -1;
    const latency = (this.ctx.baseLatency ?? 0) + ((this.ctx as AudioContext & { outputLatency?: number }).outputLatency ?? 0);
    const step = this.stepAtTime(this.ctx.currentTime - latency);
    if (step < 0) return 0;
    return step % this.loopLen;
  }

  /** Absolute step (not wrapped), for live recording. */
  absolutePosition(): number {
    if (!this.playing || !this.ctx) return -1;
    return this.stepAtTime(this.ctx.currentTime);
  }

  /** Secondes absolues d'un pas (boucles comprises) sous la carte tempo. */
  private absSeconds(step: number): number {
    const L = Math.max(1, this.loopLen);
    const loops = Math.floor(step / L);
    const local = step - loops * L;
    return loops * stepToSeconds(this.tempoSnapshot, L) + stepToSeconds(this.tempoSnapshot, local);
  }

  private stepAtTime(t: number): number {
    const L = Math.max(1, this.loopLen);
    const elapsed = t - this.anchorTime + this.absSeconds(this.anchorStep);
    const loopSec = stepToSeconds(this.tempoSnapshot, L);
    if (loopSec <= 0) return this.anchorStep;
    const loops = Math.floor(elapsed / loopSec);
    return loops * L + secondsToStep(this.tempoSnapshot, elapsed - loops * loopSec);
  }

  get loopLength(): number {
    return this.loopLen;
  }

  private stepTime(step: number): number {
    return this.anchorTime + (this.absSeconds(step) - this.absSeconds(this.anchorStep));
  }

  private tick(): void {
    const ctx = this.ctx;
    if (!ctx || !this.scheduler || !this.playing) return;
    const project = this.getProject();
    if (project.bpm !== this.bpm) this.sync(project);
    const stepSec = stepSeconds(bpmAtStep(this.tempoSnapshot, this.nextStep % Math.max(1, this.loopLen)));
    // back from the background, the timer may have been throttled for far
    // longer than the lookahead: skip the missed steps and resume on the
    // grid instead of clamping hundreds of past notes to "now"
    const resumed = resyncStep({
      now: ctx.currentTime,
      anchorTime: this.anchorTime,
      anchorStep: this.anchorStep,
      nextStep: this.nextStep,
      stepSec,
      lookahead: LOOKAHEAD,
    });
    if (resumed !== null) {
      this.nextStep = resumed;
      // the automation windows in between were never scheduled: start fresh
      this.autoFresh = true;
    }
    let untilStep = this.stepAtTime(ctx.currentTime + LOOKAHEAD);
    // Live : ne jamais planifier au-delà de la bascule quantifiée ni de
    // la fin de boucle de section — les notes d'après appartiennent au
    // nouveau pattern / au début de la boucle.
    if (this.pendingPattern) untilStep = Math.min(untilStep, this.pendingPattern.atStep);
    if (this.loopRange && this.mode === 'song' && this.nextStep < this.loopRange.to) {
      untilStep = Math.min(untilStep, this.loopRange.to);
    }
    if (untilStep <= this.nextStep) {
      this.maybeLiveSwitch(project);
      return;
    }
    const L = Math.max(1, this.loopLen);
    let a = this.nextStep;
    while (a < untilStep) {
      const iter = Math.floor(a / L);
      const loopStart = iter * L;
      const b = Math.min(untilStep, loopStart + L);
      const localFrom = a - loopStart;
      const localTo = b - loopStart;
      const events = collectEvents(project, { mode: this.mode, patternId: this.patternId, from: localFrom, to: localTo });
      const toTime = (s: number) => this.stepTime(loopStart + s);
      this.scheduler.schedule(project, events, toTime);
      // clips audio/voix/gel : début dans la fenêtre, ou déjà commencé au
      // premier tick (play/seek au milieu d'un clip)
      const clipSegs = collectAudioSegments(project, { mode: this.mode, patternId: this.patternId, from: localFrom, to: localTo })
        .filter((seg) => (seg.startStep >= localFrom && seg.startStep < localTo) || this.clipFresh)
        .map((seg) => ({ ...seg, startStep: seg.startStep + loopStart }));
      if (clipSegs.length) this.scheduler.scheduleClips(project, clipSegs, loopStart + localFrom, (s) => this.stepTime(s));
      this.clipFresh = false;
      this.scheduler.scheduleSections(project, this.mode, localFrom, localTo, toTime);
      this.scheduler.scheduleAutomation(project, this.mode, this.patternId, localFrom, localTo, toTime, this.autoFresh);
      this.autoFresh = false;
      if (this.metronome) this.clicks(localFrom, localTo, toTime);
      a = b;
    }
    this.nextStep = untilStep;
    this.maybeLiveSwitch(project);
  }

  /**
   * Bascule live à la mesure (pattern en attente) ou rebouclage de
   * section, sans couper les queues : ré-ancrage exact sur le temps
   * fort, puis planification immédiate du nouveau départ dans la
   * fenêtre d'avance. Aucune note de l'ancien pattern n'a été
   * planifiée au-delà de la frontière (plafond dans tick).
   */
  private maybeLiveSwitch(project: Project): void {
    if (!this.playing || !this.ctx) return;
    if (this.pendingPattern && this.nextStep >= this.pendingPattern.atStep) {
      const atTime = this.stepTime(this.pendingPattern.atStep);
      const patternId = this.pendingPattern.patternId;
      this.pendingPattern = null;
      this.loopRange = null;
      this.mode = 'pattern';
      this.patternId = patternId;
      this.loopLen = playLength(project, 'pattern', patternId);
      this.anchorTime = atTime;
      this.anchorStep = 0;
      this.nextStep = 0;
      this.autoFresh = true;
      this.clipFresh = true;
      this.emit();
      this.tick();
      return;
    }
    if (this.loopRange && this.mode === 'song' && this.nextStep >= this.loopRange.to) {
      const atTime = this.stepTime(this.loopRange.to);
      this.anchorTime = atTime;
      this.anchorStep = this.loopRange.from;
      this.nextStep = this.loopRange.from;
      this.autoFresh = true;
      this.clipFresh = true;
      this.emit();
      this.tick();
    }
  }

  /**
   * Lance un pattern quantifié à la prochaine mesure (live). À
   * l'arrêt, démarre tout de suite. Retourne le pas de bascule, ou
   * -1 si démarrage immédiat.
   */
  queuePattern(patternId: string): number {
    if (!this.playing || this.paused) {
      void this.play('pattern', patternId, 0, 0);
      return -1;
    }
    const atStep = nextBarStep(Math.max(this.nextStep, this.absolutePosition()));
    this.pendingPattern = { patternId, atStep };
    this.emit();
    return atStep;
  }

  cancelQueuedPattern(): void {
    if (this.pendingPattern) { this.pendingPattern = null; this.emit(); }
  }

  /** Boucle une section du morceau (null = lecture normale). */
  setLoopRange(range: { from: number; to: number } | null): void {
    this.loopRange = range && range.to > range.from ? range : null;
    this.emit();
  }

  /**
   * Transition DJ directe, quantifiée : filtre master, riser et/ou
   * impact synthétisés, blanc de drop sur le gate — planifiés sur
   * l'horloge audio au prochain temps fort. Faux si pas en lecture.
   */
  liveTransition(kind: LiveTransitionKind): boolean {
    if (!this.playing || this.paused || !this.ctx || !this.graph || !this.cache) return false;
    const plan = transitionPlan(kind);
    const startStep = nextBarStep(Math.max(this.nextStep, this.absolutePosition()));
    const endStep = startStep + plan.bars * 16;
    const t0 = Math.max(this.ctx.currentTime, this.stepTime(startStep));
    const t1 = this.stepTime(endStep);
    if (plan.sweep) {
      const sweep = this.graph.master.sweep.frequency;
      sweep.cancelScheduledValues(t0);
      sweep.setValueAtTime(plan.sweep[0], t0);
      sweep.exponentialRampToValueAtTime(Math.max(40, plan.sweep[1]), Math.max(t0 + 0.05, t1 - 0.02));
      sweep.setValueAtTime(20000, t1);
    }
    if (plan.riser) {
      const seconds = Math.max(0.2, t1 - t0);
      const buf = this.cache.drum(drumSound('riser', { decay: Math.max(0.2, Math.min(3, seconds / 3.2)), seed: 9 }));
      playBuffer(this.ctx, this.graph.fxInput, buf, { when: t0, rate: 1, gain: 0.8 });
    }
    if (plan.dropLastBeat) {
      const beatSec = (t1 - t0) / (plan.bars * 4);
      const gate = this.graph.master.gate.gain;
      gate.cancelScheduledValues(t1 - beatSec);
      gate.setValueAtTime(1, Math.max(this.ctx.currentTime, t1 - beatSec));
      gate.linearRampToValueAtTime(0.0001, t1 - beatSec + 0.015);
      gate.setValueAtTime(0.0001, Math.max(t1 - beatSec + 0.015, t1 - 0.01));
      gate.linearRampToValueAtTime(1, t1 + 0.01);
      this.gateOpen = true;
    }
    if (plan.impact) {
      const buf = this.cache.drum(drumSound('impact', { seed: 11 }));
      playBuffer(this.ctx, this.graph.fxInput, buf, { when: t1, rate: 1, gain: 0.9 });
    }
    this.emit();
    return true;
  }

  /** The count-in: one click per beat, the first of each bar higher. */
  private countInClicks(t0: number, beats: number, beatSec: number): void {
    const ctx = this.ctx!;
    for (let b = 0; b < beats; b++) {
      const t = t0 + b * beatSec;
      const o = ctx.createOscillator();
      o.frequency.value = b % 4 === 0 ? 1600 : 1100;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.3, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.06);
      disconnectWhenEnded([o], [o, g]);
      this.countInNodes.push(o);
    }
  }

  /** True while the count-in plays (nothing is recorded yet). */
  countingIn(): boolean {
    return this.playing && !!this.ctx && this.ctx.currentTime < this.anchorTime;
  }

  private clicks(from: number, to: number, toTime: (s: number) => number): void {
    const ctx = this.ctx!;
    for (let s = Math.ceil(from / 4) * 4; s < to; s += 4) {
      const t = Math.max(ctx.currentTime, toTime(s));
      const o = ctx.createOscillator();
      o.frequency.value = s % 16 === 0 ? 1600 : 1100;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.25, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.06);
      disconnectWhenEnded([o], [o, g]);
    }
  }

  /** Plays one note of a track now (pads, piano roll, step entry). */
  async preview(track: Track, pitch: number, vel = 0.9, seconds = 0.4): Promise<Voice | null> {
    // Un aperçu pendant la pause relance la lecture (état honnête, émis) :
    // le contexte gelé ne peut pas jouer la note seule, et la planifier
    // sur l'horloge gelée la ferait sonner en retard à la reprise.
    if (this.paused) this.resume();
    const ctx = await this.ensure();
    const project = this.getProject();
    this.graph!.sync(project);
    if ((track.kind === 'synth' && track.synth?.bank) || (track.kind === 'drum' && track.drum?.bank) || (track.kind === 'bass' && track.bass?.bank)) await banks.warm(project, { trackId: track.id, pitch, vel });
    const when = ctx.currentTime + 0.005;
    return this.scheduler!.playNote(project, track, pitch, vel, when, when + seconds);
  }

  /** Auditions raw audio (sample editor), from offset for duration seconds. */
  async previewAudio(data: AudioData, offset = 0, duration?: number): Promise<void> {
    if (this.paused) this.resume();
    const ctx = await this.ensure();
    this.stopPreview();
    const buf = toAudioBuffer(ctx, data);
    const when = ctx.currentTime + 0.01;
    this.previewVoice = playBuffer(ctx, this.graph!.master.input, buf, {
      when,
      rate: 1,
      gain: 0.9,
      offset,
      endAt: duration !== undefined ? when + duration : undefined,
      release: 0.01,
    });
  }

  /** Inclinaison du téléphone → filtre/pan master live ; null = neutre. */
  setLiveTilt(filter01: number | null, pan = 0): void {
    this.graph?.master.liveTilt(filter01, pan);
  }

  stopPreview(): void {
    if (this.previewVoice && this.ctx) this.previewVoice.choke(this.ctx.currentTime);
    this.previewVoice = null;
  }

  /**
   * Peak level of one track (0..1) for its meter. Unitaire à dessein
   * (audit P1) : l'ancien levels() relisait l'analyseur de toutes les
   * pistes et construisait une Map à chaque appel, et chaque strip
   * l'appelait à chaque frame — O(N²) pour N mètres.
   */
  level(trackId: string): number {
    const strip = this.graph?.strips.get(trackId);
    return strip ? strip.level(this.meterBuf) : 0;
  }

  masterLevel(): number {
    if (!this.graph) return 0;
    this.graph.master.analyser.getFloatTimeDomainData(this.meterBuf);
    return peakLevel(this.meterBuf);
  }

  /** Niveau RMS master réel en dBFS (après volume + plafond confort), pour HearingGuard. */
  masterRmsDb(): number {
    if (!this.graph) return -Infinity;
    const buf = new Float32Array(2048);
    this.graph.master.analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    const rms = Math.sqrt(sum / buf.length);
    return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
  }

  /** Plafond de confort HearingGuard (dB d'atténuation ≤0, null = aucun). */
  setComfortCapDb(db: number | null): void {
    this.graph?.master.setComfortCapDb(db);
  }

  /**
   * A stream of the master output (resampling to the microphone recorder).
   * One destination is created and reused: connecting a fresh one on every
   * call would leave them all wired to the master for the whole session.
   * If a consumer ended the tracks, the next call rewires a fresh one.
   */
  masterStream(): MediaStream | null {
    if (!this.ctx || !this.graph) return null;
    if (this.streamDest && this.streamDest.stream.getAudioTracks().some((t) => t.readyState === 'ended')) {
      this.graph.master.comfort.disconnect(this.streamDest);
      this.streamDest = null;
    }
    if (!this.streamDest) {
      this.streamDest = this.ctx.createMediaStreamDestination();
      this.graph.master.comfort.connect(this.streamDest);
    }
    return this.streamDest.stream;
  }
}

export const engine = new AudioEngine();
