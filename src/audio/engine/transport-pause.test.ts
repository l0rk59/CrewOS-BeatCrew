// Pause réelle / seek synchrone / cue : machine à états du moteur testée
// avec un faux AudioContext dont on contrôle l'horloge. La suspension
// gèle currentTime comme le vrai contexte : la position ne doit pas
// bouger d'un pas pendant la pause, et la reprise repart du même endroit.
import { describe, expect, it, vi } from 'vitest';
import { newProject } from '../../core/project';
import { playLength } from '../../core/timeline';
import { AudioEngine } from './engine';
import { clampSeekStep } from './transport';

function fakeEngine() {
  const project = newProject('Test pause');
  const ctx = {
    currentTime: 10,
    state: 'running' as string,
    baseLatency: 0,
    suspend: vi.fn(async () => { ctx.state = 'suspended'; }),
    resume: vi.fn(async () => { ctx.state = 'running'; }),
  };
  const gateParam = {
    value: 1,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn((v: number) => { gateParam.value = v; }),
    linearRampToValueAtTime: vi.fn((v: number) => { gateParam.value = v; }),
  };
  const scheduler = {
    stopAll: vi.fn(),
    schedule: vi.fn(),
    scheduleSections: vi.fn(),
    scheduleAutomation: vi.fn(),
  };
  const engine = new AudioEngine();
  engine.bind(() => project);
  const priv = engine as unknown as Record<string, unknown>;
  priv.ctx = ctx;
  priv.scheduler = scheduler;
  priv.graph = {
    master: { gate: { gain: gateParam }, startVinyl: vi.fn(), stopVinyl: vi.fn() },
    sync: vi.fn(),
    preparePlugins: vi.fn(async () => true),
  };
  return { engine, ctx, scheduler, gateParam, project, priv };
}

/** Met le moteur en lecture morceau ancrée à t=10, pas 0, 120 BPM. */
function playingSong(f: ReturnType<typeof fakeEngine>) {
  f.project.bpm = 120;
  f.engine.playing = true;
  f.engine.mode = 'song';
  f.priv.anchorTime = 10;
  f.priv.anchorStep = 0;
  f.priv.nextStep = 0;
  f.priv.bpm = 120;
  f.priv.loopLen = playLength(f.project, 'song', undefined);
}

describe('clampSeekStep', () => {
  it('morceau : clamp dans [0, longueur), jamais hors grille', () => {
    expect(clampSeekStep(-5, 128, 'song')).toBe(0);
    expect(clampSeekStep(64.5, 128, 'song')).toBe(64.5);
    expect(clampSeekStep(9999, 128, 'song')).toBeCloseTo(127.999);
  });
  it('pattern : modulo circulaire', () => {
    expect(clampSeekStep(70, 64, 'pattern')).toBe(6);
    expect(clampSeekStep(-2, 64, 'pattern')).toBe(62);
  });
  it('entrées non finies ou boucle vide : 0', () => {
    expect(clampSeekStep(NaN, 64, 'song')).toBe(0);
    expect(clampSeekStep(10, 0, 'song')).toBe(0);
    expect(clampSeekStep(Infinity, 64, 'pattern')).toBe(0);
  });
});

describe('pause réelle du moteur', () => {
  it('gèle la position, rampe le gate, suspend le contexte, reprend au même pas', async () => {
    vi.useFakeTimers();
    try {
      const f = fakeEngine();
      playingSong(f);
      f.ctx.currentTime = 12; // 2 s à 120 BPM = 16 pas
      expect(f.engine.position()).toBeCloseTo(16);
      expect(f.engine.pause()).toBe(true);
      expect(f.engine.paused).toBe(true);
      expect(f.engine.playing).toBe(true);
      expect(f.gateParam.linearRampToValueAtTime).toHaveBeenCalledWith(0, expect.any(Number));
      await vi.advanceTimersByTimeAsync(30);
      expect(f.ctx.suspend).toHaveBeenCalled();
      expect(f.ctx.state).toBe('suspended');
      // horloge gelée : le temps réel passe, la position non
      expect(f.engine.position()).toBeCloseTo(16);
      expect(f.engine.pause()).toBe(false); // déjà en pause
      expect(f.engine.resume()).toBe(true);
      expect(f.engine.paused).toBe(false);
      expect(f.ctx.resume).toHaveBeenCalled();
      expect(f.gateParam.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, expect.any(Number));
      f.ctx.currentTime = 12.5;
      expect(f.engine.position()).toBeCloseTo(20); // repart de 16, pas de 0
    } finally {
      vi.useRealTimers();
    }
  });

  it('pause refusée à l’arrêt ; reprise sans pause refusée', () => {
    const f = fakeEngine();
    expect(f.engine.pause()).toBe(false);
    expect(f.engine.resume()).toBe(false);
  });

  it('reprise rapide avant la suspension : le contexte ne se suspend jamais', async () => {
    vi.useFakeTimers();
    try {
      const f = fakeEngine();
      playingSong(f);
      f.engine.pause();
      f.engine.resume();
      await vi.advanceTimersByTimeAsync(50);
      expect(f.ctx.suspend).not.toHaveBeenCalled();
      expect(f.engine.paused).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stop depuis la pause : contexte relancé, gate fermé jusqu’au prochain ensure, cue effacé', async () => {
    vi.useFakeTimers();
    try {
      const f = fakeEngine();
      playingSong(f);
      f.engine.pause();
      await vi.advanceTimersByTimeAsync(30);
      expect(f.ctx.state).toBe('suspended');
      f.engine.stop();
      expect(f.engine.playing).toBe(false);
      expect(f.engine.paused).toBe(false);
      expect(f.ctx.resume).toHaveBeenCalled();
      expect(f.scheduler.stopAll).toHaveBeenCalled();
      expect(f.engine.position()).toBe(-1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('seek synchrone', () => {
  it('en lecture : coupe les voix planifiées, ré-ancre, remplit la fenêtre', () => {
    const f = fakeEngine();
    playingSong(f);
    f.ctx.currentTime = 11;
    expect(f.engine.seek(32)).toBe(true);
    expect(f.scheduler.stopAll).toHaveBeenCalledWith(11);
    expect(f.priv.anchorStep).toBe(32);
    expect(f.priv.anchorTime).toBeCloseTo(11.03);
    expect(f.scheduler.schedule).toHaveBeenCalled(); // tick immédiat
    f.ctx.currentTime = 11.03;
    expect(f.engine.position()).toBeCloseTo(32);
  });

  it('en pause : ré-ancre sur l’horloge gelée, la reprise sonne au nouveau pas', async () => {
    vi.useFakeTimers();
    try {
      const f = fakeEngine();
      playingSong(f);
      f.ctx.currentTime = 12;
      f.engine.pause();
      await vi.advanceTimersByTimeAsync(30);
      expect(f.engine.seek(48)).toBe(true);
      expect(f.engine.paused).toBe(true);
      expect(f.priv.anchorStep).toBe(48);
      f.engine.resume();
      f.ctx.currentTime = 12.03;
      expect(f.engine.position()).toBeCloseTo(48);
    } finally {
      vi.useRealTimers();
    }
  });

  it('seek borné au morceau et refusé à l’arrêt', () => {
    const f = fakeEngine();
    expect(f.engine.seek(10)).toBe(false);
    playingSong(f);
    const total = playLength(f.project, 'song', undefined);
    f.engine.seek(total + 500);
    expect(f.priv.anchorStep as number).toBeLessThan(total);
    f.engine.seek(-20);
    expect(f.priv.anchorStep).toBe(0);
  });
});

describe('cue à l’arrêt', () => {
  it('posé par le scrub, lu par cueFor du même mode, effacé au stop', () => {
    const f = fakeEngine();
    expect(f.engine.setCue(40, 'song', undefined)).toBe(true);
    expect(f.engine.cueFor('song', undefined)).toBe(40);
    expect(f.engine.cueFor('pattern', f.project.patterns[0].id)).toBe(0);
    expect(f.engine.position()).toBe(40);
    f.engine.stop();
    expect(f.engine.cueFor('song', undefined)).toBe(0);
    expect(f.engine.position()).toBe(-1);
  });

  it('refusé pendant la lecture', () => {
    const f = fakeEngine();
    playingSong(f);
    expect(f.engine.setCue(10, 'song', undefined)).toBe(false);
  });
});

describe('retour au premier plan', () => {
  it('relance un contexte suspendu par le système, jamais une pause utilisateur', () => {
    const f = fakeEngine();
    playingSong(f);
    f.ctx.state = 'suspended';
    f.engine.onVisible();
    expect(f.ctx.resume).toHaveBeenCalledTimes(1);
    f.engine.paused = true;
    f.ctx.state = 'suspended';
    f.engine.onVisible();
    expect(f.ctx.resume).toHaveBeenCalledTimes(1);
  });
});
