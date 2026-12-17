// Live point 4 sur le moteur réel, horloge factice contrôlée :
// bascule de pattern quantifiée à la mesure, boucle de section,
// transition DJ planifiée sur l'horloge audio.
import { describe, expect, it, vi } from 'vitest';
import { newProject } from '../../core/project';
import { playLength } from '../../core/timeline';
import { AudioEngine } from './engine';

function param(value = 1) {
  return {
    value,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  };
}

function fakeEngine() {
  const project = newProject('Test live');
  project.bpm = 120; // 1 pas = 0,125 s, 1 mesure = 2 s
  const second = { ...project.patterns[0], id: 'pat_live_b', name: 'B', notes: {} };
  project.patterns.push(second);
  const ctx = {
    currentTime: 10,
    state: 'running',
    baseLatency: 0,
    suspend: vi.fn(async () => {}),
    resume: vi.fn(async () => {}),
    createBufferSource: vi.fn(() => ({
      buffer: null, playbackRate: param(1), loop: false,
      connect: vi.fn(() => ({ connect: vi.fn() })), start: vi.fn(), stop: vi.fn(),
      addEventListener: vi.fn(), onended: null,
    })),
    createGain: vi.fn(() => ({
      gain: param(1), connect: vi.fn(() => ({ connect: vi.fn() })), disconnect: vi.fn(),
    })),
  };
  const scheduler = {
    stopAll: vi.fn(), schedule: vi.fn(), scheduleClips: vi.fn(),
    scheduleSections: vi.fn(), scheduleAutomation: vi.fn(),
  };
  const sweep = param(20000);
  const gate = param(1);
  const engine = new AudioEngine();
  engine.bind(() => project);
  const priv = engine as unknown as Record<string, unknown>;
  priv.ctx = ctx;
  priv.scheduler = scheduler;
  priv.cache = { drum: vi.fn(() => ({ duration: 1 })) };
  priv.graph = {
    master: {
      gate: { gain: gate }, sweep: { frequency: sweep },
      startVinyl: vi.fn(), stopVinyl: vi.fn(),
    },
    fxInput: {},
    sync: vi.fn(),
    preparePlugins: vi.fn(async () => true),
  };
  engine.playing = true;
  engine.mode = 'pattern';
  engine.patternId = project.patterns[0].id;
  priv.anchorTime = 10;
  priv.anchorStep = 0;
  priv.nextStep = 0;
  priv.bpm = 120;
  priv.tempoSnapshot = { bpm: 120 };
  priv.loopLen = playLength(project, 'pattern', project.patterns[0].id);
  const tick = () => (priv.tick as () => void).call(engine);
  return { engine, ctx, scheduler, sweep, gate, project, priv, tick };
}

describe('moteur live (point 4)', () => {
  it('pattern en attente : bascule exacte à la mesure, rien planifié au-delà avant', () => {
    const f = fakeEngine();
    f.ctx.currentTime = 11; // pas 8
    f.priv.nextStep = 8;
    const at = f.engine.queuePattern('pat_live_b');
    expect(at).toBe(16);
    expect(f.engine.patternId).not.toBe('pat_live_b');
    // tick avant la fenêtre d'avance de la frontière : pas encore basculé
    f.ctx.currentTime = 11.8;
    f.tick();
    expect(f.engine.patternId).not.toBe('pat_live_b');
    expect(f.priv.nextStep as number).toBeLessThan(16);
    // tick dont la fenêtre atteint la frontière : bascule planifiée,
    // ré-ancrage exact au temps fort (t=12), aucune note avant
    f.ctx.currentTime = 11.9;
    f.tick();
    expect(f.engine.patternId).toBe('pat_live_b');
    expect(f.engine.pendingPattern).toBeNull();
    expect(f.priv.anchorTime).toBeCloseTo(12, 5);
    expect(f.priv.anchorStep).toBe(0);
  });

  it('boucle de section : rebouclage exact à la fin de plage', () => {
    const f = fakeEngine();
    f.engine.mode = 'song';
    f.priv.loopLen = playLength(f.project, 'song', undefined);
    f.engine.setLoopRange({ from: 0, to: 32 });
    f.ctx.currentTime = 13.9; // pas ~31,2
    f.priv.nextStep = 31;
    f.tick();
    expect(f.priv.nextStep as number).toBeLessThanOrEqual(32);
    f.ctx.currentTime = 13.99;
    f.tick();
    // rebouclé : ancre sur la fin de plage (t=14), pas reparti à from
    expect(f.priv.anchorTime).toBeCloseTo(14, 5);
    expect(f.priv.anchorStep).toBe(0);
    f.engine.setLoopRange(null);
    expect(f.engine.loopRange).toBeNull();
  });

  it('transition DJ : sweep + impact planifiés au prochain temps fort', () => {
    const f = fakeEngine();
    f.ctx.currentTime = 11; // pas 8, prochaine mesure pas 16 (t=12), montée 2 mes. -> t=16
    f.priv.nextStep = 8;
    expect(f.engine.liveTransition('montee')).toBe(true);
    expect(f.sweep.setValueAtTime).toHaveBeenCalledWith(320, 12);
    expect(f.sweep.setValueAtTime).toHaveBeenCalledWith(20000, 16);
    // riser + impact : deux buffers planifiés
    expect(f.ctx.createBufferSource).toHaveBeenCalledTimes(2);
    // drop : gate fermé sur le dernier temps puis rouvert au temps fort
    expect(f.engine.liveTransition('drop')).toBe(true);
    expect(f.gate.linearRampToValueAtTime).toHaveBeenCalled();
    // à l'arrêt : refus honnête
    f.engine.playing = false;
    expect(f.engine.liveTransition('filtre')).toBe(false);
  });
});
