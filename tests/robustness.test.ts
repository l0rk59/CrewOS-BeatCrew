// Robustesse restante (audit R7-R12 et divers) : purge des samples
// orphelins sans jamais toucher un sample partagé entre projets, réglages
// relus validés, IndexedDB qui réessaie et ne résout que sur commit,
// pickFile résolu sur annulation, annulation réactive des agents, préviews
// coupées par stop(), gardes Rng et analyse sans canal, cohérence
// live/export des notes hors pattern, source vinyle déconnectée.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { orphanSampleIds, referencedSampleIds, sweepOrphanSamples, type SampleGcDeps } from '../src/state/sample-gc';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/state/settings';
import { currentDeviceBudgetProfile } from '../src/integration/device-budgets';

// Vague 5 : les tiers intelligence absents suivent l'appareil détecté,
// plus les 1 To du Xiaomi imposés partout.
const deviceTiers = (() => {
  const i = currentDeviceBudgetProfile().intelligence;
  return {
    intelligenceDeviceCapacityGb: i.deviceCapacityGb,
    intelligenceReserveFreeGb: i.reserveFreeGb,
    intelligenceHotGb: i.hotGb,
    intelligenceWarmGb: i.warmGb,
    intelligenceColdGb: i.coldGb,
  };
})();
import { Rng } from '../src/core/random';
import { audioPeak, measureLoudness, spectralBalance, toMono } from '../src/audio/dsp/analysis';
import { collectEvents } from '../src/core/timeline';
import { newProject } from '../src/core/project';
import { abortable, yieldAndCheckAborted } from '../src/agents/types';
import { pickFile } from '../src/platform';
import { Scheduler } from '../src/audio/engine/scheduler';
import { MasterBus } from '../src/audio/engine/graph';
import type { Project } from '../src/core/types';

// ---------------------------------------------------------------- R7 purge

function projectWith(refs: { library?: string[]; trackSample?: string; digSample?: string }): unknown {
  return {
    id: 'prj',
    library: refs.library,
    tracks: refs.trackSample ? [{ id: 't1', sampleId: refs.trackSample }] : [],
    crew: refs.digSample ? { dig: { sampleId: refs.digSample } } : undefined,
  };
}

describe('purge des samples orphelins (R7)', () => {
  it('énumère les références : bibliothèque, pistes et disque diggé', () => {
    const refs = referencedSampleIds(projectWith({ library: ['a', 'b'], trackSample: 'c', digSample: 'd' }));
    expect([...(refs ?? [])].sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(referencedSampleIds({ tracks: [] })).toEqual(new Set());
  });

  it('renvoie null sur un projet illisible : dans le doute, on conserve tout', () => {
    expect(referencedSampleIds(null)).toBeNull();
    expect(referencedSampleIds('projet')).toBeNull();
    expect(referencedSampleIds({ library: 'a' })).toBeNull();
    expect(referencedSampleIds({ library: [42], tracks: [] })).toBeNull();
    expect(referencedSampleIds({ tracks: [{ sampleId: 42 }] })).toBeNull();
    expect(referencedSampleIds({ tracks: 'non' })).toBeNull();
    expect(orphanSampleIds(['a'], null, new Set())).toEqual([]);
    expect(orphanSampleIds(['a'], new Set(), null)).toEqual([]);
  });

  it('CRITIQUE : un sample partagé entre deux projets survit à la suppression de l’un', async () => {
    // Le projet A vient d’être supprimé ; le projet B référence encore le
    // sample partagé, par sa bibliothèque et par une piste. Seul le sample
    // que plus rien ne référence doit partir.
    const stored = ['partage', 'orphelin', 'aussi-partage'];
    const projects = [
      projectWith({ library: ['partage'] }),
      projectWith({ trackSample: 'aussi-partage', digSample: 'partage' }),
    ];
    const deleted: string[][] = [];
    const deps: SampleGcDeps = {
      listStoredSampleIds: async () => stored,
      listStoredProjects: async () => projects,
      deleteStoredSamples: async (ids) => {
        deleted.push(ids);
      },
      protectedSampleIds: () => new Set(),
    };
    const purged = await sweepOrphanSamples(deps);
    expect(purged).toEqual(['orphelin']);
    expect(deleted).toEqual([['orphelin']]);
  });

  it('protège la bibliothèque ouverte, l’historique undo/redo et le store stagé', async () => {
    const deleted: string[][] = [];
    const deps: SampleGcDeps = {
      listStoredSampleIds: async () => ['ouvert', 'historique', 'stage', 'orphelin'],
      listStoredProjects: async () => [projectWith({ library: [] })],
      deleteStoredSamples: async (ids) => {
        deleted.push(ids);
      },
      // ce que session.ts fournit : live + projet + past/future + stagés
      protectedSampleIds: () => new Set(['ouvert', 'historique', 'stage']),
    };
    expect(await sweepOrphanSamples(deps)).toEqual(['orphelin']);
    expect(deleted).toEqual([['orphelin']]);
  });

  it('ne purge rien si un projet enregistré est illisible', async () => {
    let deleteCalls = 0;
    const deps: SampleGcDeps = {
      listStoredSampleIds: async () => ['a', 'b'],
      listStoredProjects: async () => [projectWith({ library: ['a'] }), { library: 'corrompu', tracks: [] }],
      deleteStoredSamples: async () => {
        deleteCalls += 1;
      },
      protectedSampleIds: () => new Set(),
    };
    expect(await sweepOrphanSamples(deps)).toEqual([]);
    expect(deleteCalls).toBe(0);
  });

  it('relit les protections juste avant d’effacer', async () => {
    // Un sample revenu dans la bibliothèque ouverte pendant le balayage
    // (import, undo) doit être épargné même s’il semblait orphelin.
    let calls = 0;
    const deleted: string[][] = [];
    const deps: SampleGcDeps = {
      listStoredSampleIds: async () => ['revenu', 'orphelin'],
      listStoredProjects: async () => [],
      deleteStoredSamples: async (ids) => {
        deleted.push(ids);
      },
      protectedSampleIds: () => (++calls === 1 ? new Set<string>() : new Set(['revenu'])),
    };
    expect(await sweepOrphanSamples(deps)).toEqual(['orphelin']);
    expect(deleted).toEqual([['orphelin']]);
  });
});

// ------------------------------------------------------- R12 réglages relus

describe('validation des réglages relus (R12)', () => {
  it('laisse passer des réglages valides, plafond 0 et consentement compris', () => {
    const valid = {
      ...DEFAULT_SETTINGS,
      apiKey: 'sk-ant-test',
      model: 'claude-sonnet-5-5',
      specialistModel: 'claude-haiku-5-5',
      effort: 'max',
      specialistEffort: 'low',
      maxTurns: 120,
      maxCostPerRequestUsd: 0, // désactivation explicite : elle survit
      agentMode: 'claude',
      metronome: true,
      frenchNotes: true,
      useBanks: false,
      clearKeyConsent: true,
      lastProjectId: 'prj_abc',
    };
    expect(normalizeSettings(valid)).toEqual(valid);
    expect(normalizeSettings({ ...valid, clearKeyConsent: false }).clearKeyConsent).toBe(false);
    expect(normalizeSettings({ ...valid, maxCostPerRequestUsd: 12.5 }).maxCostPerRequestUsd).toBe(12.5);
  });

  it('corrige types, énumérations et bornes aberrantes', () => {
    const s = normalizeSettings({
      apiKey: 42,
      model: 'modele-inconnu',
      specialistModel: null,
      effort: 'turbo',
      specialistEffort: 3,
      maxTurns: 100000,
      maxCostPerRequestUsd: -50,
      agentMode: 'autre',
      metronome: 'oui',
      frenchNotes: 1,
      useBanks: 'non',
      clearKeyConsent: 'oui',
      lastProjectId: 123,
      champInconnu: 'abandonné',
    });
    expect(s).toEqual({ ...DEFAULT_SETTINGS, ...deviceTiers, maxTurns: 120, clearKeyConsent: false });
    expect(normalizeSettings({ maxTurns: 1 }).maxTurns).toBe(5);
    expect(normalizeSettings({ maxTurns: Number.NaN }).maxTurns).toBe(DEFAULT_SETTINGS.maxTurns);
    expect(normalizeSettings({ maxTurns: 40.6 }).maxTurns).toBe(41);
    expect(normalizeSettings({ maxCostPerRequestUsd: Number.POSITIVE_INFINITY }).maxCostPerRequestUsd).toBe(
      DEFAULT_SETTINGS.maxCostPerRequestUsd,
    );
  });

  it('consentement absent reste absent (migration), présent illisible vaut refus', () => {
    expect(normalizeSettings({ apiKey: 'sk-ant-test' }).clearKeyConsent).toBeUndefined();
    expect(normalizeSettings({}).clearKeyConsent).toBeUndefined();
    expect(normalizeSettings({ clearKeyConsent: 1 }).clearKeyConsent).toBe(false);
    expect(normalizeSettings(null)).toEqual({ ...DEFAULT_SETTINGS, ...deviceTiers });
    expect(normalizeSettings('réglages')).toEqual({ ...DEFAULT_SETTINGS, ...deviceTiers });
    expect(normalizeSettings([1, 2])).toEqual({ ...DEFAULT_SETTINGS, ...deviceTiers });
  });
});

// ------------------------------------------------------------------ divers

describe('gardes Rng (divers)', () => {
  it('pick et weighted lèvent sur un tableau vide', () => {
    const rng = new Rng(1);
    expect(() => rng.pick([])).toThrow(RangeError);
    expect(() => rng.weighted([])).toThrow(RangeError);
  });

  it('weighted avec des poids tous nuls tire à égalité, sans planter', () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 50; seed++) {
      seen.add(new Rng(seed).weighted([['a', 0], ['b', 0]] as const));
    }
    expect(seen).toEqual(new Set(['a', 'b']));
  });

  it('weighted ignore les poids négatifs, NaN et infinis', () => {
    for (let seed = 0; seed < 20; seed++) {
      const rng = new Rng(seed);
      expect(rng.weighted([['jamais', -1], ['toujours', 1], ['non-plus', Number.NaN]] as const)).toBe('toujours');
      expect(new Rng(seed).weighted([['infini', Number.POSITIVE_INFINITY], ['fini', 1]] as const)).toBe('fini');
    }
  });

  it('weighted respecte les poids positifs', () => {
    let a = 0;
    const rng = new Rng(7);
    for (let i = 0; i < 1000; i++) if (rng.weighted([['a', 3], ['b', 1]] as const) === 'a') a += 1;
    expect(a).toBeGreaterThan(650);
    expect(a).toBeLessThan(850);
  });
});

describe('analyse audio sans canal (divers)', () => {
  const empty = { sampleRate: 44100, channels: [] as Float32Array[] };

  it('toMono, audioPeak et measureLoudness rendent « rien entendu »', () => {
    expect(toMono(empty)).toEqual(new Float32Array(0));
    expect(audioPeak(empty)).toBe(0);
    const loud = measureLoudness(empty);
    expect(loud.lufs).toBe(-70);
    expect(loud.shortTermMax).toBe(-70);
    expect(Number.isFinite(loud.peakDb)).toBe(true);
    expect(spectralBalance(empty).centroid).toBe(0);
  });

  it('toMono borne aux canaux de longueurs différentes', () => {
    const mono = toMono({ sampleRate: 44100, channels: [new Float32Array([1, 1, 1]), new Float32Array([0])] });
    expect(mono).toEqual(new Float32Array([0.5]));
  });
});

describe('notes hors pattern : live et export d’accord (divers)', () => {
  function projectWithOutOfPatternNote(): { project: Project; patternId: string; trackId: string } {
    const project = newProject();
    const pattern = project.patterns[0];
    pattern.length = 16;
    const track = project.tracks[0];
    pattern.notes[track.id] = [
      { step: 0, len: 1, pitch: 60, vel: 0.9 },
      { step: 20, len: 1, pitch: 62, vel: 0.9 }, // hors des 16 steps
      { step: -4, len: 1, pitch: 64, vel: 0.9 },
    ];
    project.sections = [{ id: 's1', name: 'A', patternId: pattern.id, bars: 2, muted: [], fx: {} }];
    return { project, patternId: pattern.id, trackId: track.id };
  }

  it('export multi-boucles : la note hors pattern ne sonne plus à la 2e boucle', () => {
    const { project, patternId } = projectWithOutOfPatternNote();
    const events = collectEvents(project, { mode: 'pattern', patternId, from: 0, to: 32 });
    expect(events.map((e) => e.step)).toEqual([0, 16]);
  });

  it('mode morceau : même règle dans une section plus longue que le pattern', () => {
    const { project } = projectWithOutOfPatternNote();
    const events = collectEvents(project, { mode: 'song', from: 0, to: 32 });
    expect(events.map((e) => e.step)).toEqual([0, 16]);
  });
});

// ------------------------------------------------------------- R11 pickFile

describe('pickFile (R11)', () => {
  interface FakeInput {
    type: string;
    accept: string;
    multiple: boolean;
    style: { display: string };
    files: File[] | null;
    onchange: (() => void) | null;
    oncancel: (() => void) | null;
    removed: boolean;
    clicked: boolean;
    remove(): void;
    click(): void;
  }

  function stubDocument(): FakeInput {
    const input: FakeInput = {
      type: '',
      accept: '',
      multiple: false,
      style: { display: '' },
      files: null,
      onchange: null,
      oncancel: null,
      removed: false,
      clicked: false,
      remove() {
        this.removed = true;
      },
      click() {
        this.clicked = true;
      },
    };
    vi.stubGlobal('document', {
      createElement: () => input,
      body: { appendChild: () => undefined },
    });
    return input;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('se résout avec une liste vide quand l’utilisateur annule', async () => {
    const input = stubDocument();
    const promise = pickFile('audio/*');
    expect(input.clicked).toBe(true);
    input.oncancel?.();
    await expect(promise).resolves.toEqual([]);
    expect(input.removed).toBe(true);
  });

  it('se résout avec les fichiers choisis, et retire l’input une seule fois', async () => {
    const input = stubDocument();
    const file = { name: 'kick.wav' } as File;
    const promise = pickFile('audio/*', true);
    input.files = [file];
    input.onchange?.();
    input.oncancel?.(); // un cancel tardif ne doit rien changer
    await expect(promise).resolves.toEqual([file]);
    expect(input.removed).toBe(true);
  });
});

// ------------------------------------------------- R8 annulation réactive

describe('annulation des agents (R8)', () => {
  it('yieldAndCheckAborted rend la main puis lève si annulé', async () => {
    const controller = new AbortController();
    let timerRan = false;
    setTimeout(() => {
      timerRan = true;
      controller.abort();
    }, 0);
    await expect(yieldAndCheckAborted(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(timerRan).toBe(true); // le clic « Arrêter » a pu être traité
    await expect(yieldAndCheckAborted(new AbortController().signal)).resolves.toBeUndefined();
  });

  it('abortable termine l’attente dès l’annulation, sans attendre le rendu', async () => {
    const controller = new AbortController();
    const never = new Promise<string>(() => undefined);
    const promise = abortable(never, controller.signal);
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('abortable laisse passer le résultat et les erreurs quand on n’annule pas', async () => {
    const { signal } = new AbortController();
    await expect(abortable(Promise.resolve(42), signal)).resolves.toBe(42);
    await expect(abortable(Promise.reject(new Error('rendu cassé')), signal)).rejects.toThrow('rendu cassé');
    const aborted = new AbortController();
    aborted.abort();
    await expect(abortable(Promise.resolve(1), aborted.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});

// ------------------------------------------- R9 préviews coupées par stop

class FakeParam {
  value = 0;
  setValueAtTime(): void {}
  linearRampToValueAtTime(): void {}
  exponentialRampToValueAtTime(): void {}
  setTargetAtTime(): void {}
  cancelScheduledValues(): void {}
}

class FakeNode {
  onended: ((ev: Event) => void) | null = null;
  disconnects = 0;
  started = false;
  stoppedAt: number | null = null;
  type = '';
  buffer: unknown = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  curve: unknown = null;
  oversample = 'none';
  fftSize = 0;
  readonly gain = new FakeParam();
  readonly frequency = new FakeParam();
  readonly detune = new FakeParam();
  readonly pan = new FakeParam();
  readonly Q = new FakeParam();
  readonly playbackRate = new FakeParam();
  readonly threshold = new FakeParam();
  readonly ratio = new FakeParam();
  readonly attack = new FakeParam();
  readonly release = new FakeParam();
  readonly knee = new FakeParam();

  constructor(readonly kind: string) {}

  connect<T>(dest: T): T {
    return dest;
  }
  disconnect(): void {
    this.disconnects += 1;
  }
  start(): void {
    this.started = true;
  }
  stop(t?: number): void {
    this.stoppedAt = t ?? 0;
  }
}

class FakeAudioContext {
  readonly sampleRate = 8000;
  readonly currentTime = 0;
  readonly created: FakeNode[] = [];

  private make(kind: string): FakeNode {
    const n = new FakeNode(kind);
    this.created.push(n);
    return n;
  }
  createGain(): FakeNode {
    return this.make('gain');
  }
  createOscillator(): FakeNode {
    return this.make('oscillator');
  }
  createBufferSource(): FakeNode {
    return this.make('buffer');
  }
  createBiquadFilter(): FakeNode {
    return this.make('filter');
  }
  createWaveShaper(): FakeNode {
    return this.make('shaper');
  }
  createDynamicsCompressor(): FakeNode {
    return this.make('compressor');
  }
  createAnalyser(): FakeNode {
    return this.make('analyser');
  }
  createStereoPanner(): FakeNode {
    return this.make('panner');
  }
  createChannelSplitter(): FakeNode {
    return this.make('splitter');
  }
  createChannelMerger(): FakeNode {
    return this.make('merger');
  }
  createBuffer(_channels: number, length: number): { getChannelData(): Float32Array } {
    return { getChannelData: () => new Float32Array(length) };
  }
}

describe('préviews coupées par stop (R9)', () => {
  it('stopAll coupe une voix de preview lancée au pad', () => {
    const ctx = new FakeAudioContext();
    const dest = new FakeNode('dest');
    const graph = {
      strip: () => ({ input: dest }),
      strips: new Map(),
      master: { sweep: { frequency: new FakeParam() } },
      fx: { resetDelayDuck: () => undefined },
    };
    const fakeBuffer = { duration: 10, length: 80000, sampleRate: 8000 } as unknown as AudioBuffer;
    const cache = { sample: () => fakeBuffer, drum: () => fakeBuffer };
    const scheduler = new Scheduler(
      ctx as unknown as BaseAudioContext,
      graph as never,
      cache as never,
    );
    const project = newProject();
    const track = { ...project.tracks[0], sampleId: 'smp_long' };
    const voice = scheduler.playNote(project, track, 60, 0.9, 0, 0.4);
    expect(voice).not.toBeNull();
    expect(voice!.end).toBeGreaterThan(5); // un long sample, encore en train de sonner
    scheduler.stopAll(0.1);
    expect(voice!.end).toBeLessThanOrEqual(0.15); // coupé net par le stop
  });
});

describe('source vinyle déconnectée (divers)', () => {
  it('se déconnecte quand elle se termine, sans toucher au graphe permanent', () => {
    vi.stubGlobal('OfflineAudioContext', class {});
    try {
      const ctx = new FakeAudioContext();
      const master = new MasterBus(ctx as unknown as BaseAudioContext, new FakeNode('dest') as unknown as AudioNode);
      master.apply({ ...newProject().master, lofi: 0.5 }, true);
      master.startVinyl(0);
      const source = ctx.created.find((n) => n.kind === 'buffer' && n.started);
      expect(source).toBeDefined();
      expect(source!.loop).toBe(true);
      master.stopVinyl(1);
      expect(source!.stoppedAt).toBeCloseTo(1.3);
      expect(source!.disconnects).toBe(0); // pas avant la fin de la queue
      source!.onended?.(new Event('ended'));
      expect(source!.disconnects).toBe(1);
      // inf23 perf : 4 queues auto neutres du master débranchées hors ligne
      // dès apply() + la source vinyle = 5, rien d'autre du graphe permanent
      expect(ctx.created.reduce((sum, n) => sum + n.disconnects, 0)).toBe(5);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// ---------------------------------------------------------- R10 IndexedDB

/** Une fausse IndexedDB minimale et contrôlable : échec d'ouverture,
 *  blocage, commit différé et montée de version peuvent être simulés. */
class FakeIdbRequest {
  result: unknown = undefined;
  error: Error | null = null;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onupgradeneeded: (() => void) | null = null;
  onblocked: (() => void) | null = null;
}

class FakeIdbTx {
  oncomplete: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  error: Error | null = null;
  private pending = 0;
  private finished = false;

  constructor(
    private fake: FakeIndexedDb,
    private database: FakeIdbDatabase,
  ) {}

  objectStore(name: string): FakeIdbStore {
    return new FakeIdbStore(this, this.database.storeData(name));
  }

  enqueue(work: () => void): void {
    this.pending += 1;
    queueMicrotask(() => {
      work();
      this.pending -= 1;
      if (this.pending === 0 && !this.finished) {
        this.finished = true;
        queueMicrotask(() => {
          if (this.fake.holdTxComplete) this.fake.heldCompletes.push(() => this.oncomplete?.());
          else this.oncomplete?.();
        });
      }
    });
  }

  abort(): void {
    this.onabort?.();
  }
}

class FakeIdbStore {
  constructor(
    private tx: FakeIdbTx,
    private data: Map<string, unknown>,
  ) {}

  private request(result: () => unknown): FakeIdbRequest {
    const req = new FakeIdbRequest();
    this.tx.enqueue(() => {
      req.result = result();
      req.onsuccess?.();
    });
    return req;
  }

  put(value: { id: string }): FakeIdbRequest {
    return this.request(() => {
      this.data.set(value.id, value);
      return value.id;
    });
  }
  get(id: string): FakeIdbRequest {
    return this.request(() => this.data.get(id));
  }
  delete(id: string): FakeIdbRequest {
    return this.request(() => {
      this.data.delete(id);
      return undefined;
    });
  }
  getAll(): FakeIdbRequest {
    return this.request(() => [...this.data.values()]);
  }
  getAllKeys(): FakeIdbRequest {
    return this.request(() => [...this.data.keys()]);
  }
  openCursor(): FakeIdbRequest {
    const req = new FakeIdbRequest();
    const values = [...this.data.values()];
    let index = 0;
    const step = () => {
      this.tx.enqueue(() => {
        req.result =
          index < values.length
            ? {
                value: values[index],
                continue: () => {
                  index += 1;
                  step();
                },
              }
            : null;
        req.onsuccess?.();
      });
    };
    step();
    return req;
  }
}

class FakeIdbDatabase {
  onversionchange: (() => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;
  private stores = new Map<string, Map<string, unknown>>();
  readonly objectStoreNames = { contains: (name: string) => this.stores.has(name) };

  constructor(private fake: FakeIndexedDb) {}

  createObjectStore(name: string): void {
    this.stores.set(name, new Map());
  }
  storeData(name: string): Map<string, unknown> {
    let data = this.stores.get(name);
    if (!data) {
      data = new Map();
      this.stores.set(name, data);
    }
    return data;
  }
  transaction(): FakeIdbTx {
    return new FakeIdbTx(this.fake, this);
  }
  close(): void {
    this.closed = true;
    this.onclose?.();
  }
}

class FakeIndexedDb {
  opens = 0;
  behaviors: Array<'fail' | 'ok' | 'blocked-then-ok'> = [];
  holdTxComplete = false;
  heldCompletes: Array<() => void> = [];
  database = new FakeIdbDatabase(this);

  open(): FakeIdbRequest {
    this.opens += 1;
    const behavior = this.behaviors.shift() ?? 'ok';
    const req = new FakeIdbRequest();
    queueMicrotask(() => {
      if (behavior === 'fail') {
        req.error = new Error('ouverture refusée');
        req.onerror?.();
        return;
      }
      if (behavior === 'blocked-then-ok') req.onblocked?.();
      req.result = this.database;
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  }
}

describe('IndexedDB robuste (R10)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function freshDb(fake: FakeIndexedDb) {
    vi.resetModules();
    vi.stubGlobal('indexedDB', fake);
    return (await import('../src/state/db')).db;
  }

  const flush = () => new Promise<void>((r) => setTimeout(r, 0));

  it('réessaie après un échec d’ouverture au lieu de le mettre en cache', async () => {
    const fake = new FakeIndexedDb();
    fake.behaviors = ['fail', 'ok'];
    const db = await freshDb(fake);
    await expect(db.listSampleIds()).rejects.toThrow('ouverture refusée');
    await expect(db.listSampleIds()).resolves.toEqual([]);
    expect(fake.opens).toBe(2);
  });

  it('ne résout une écriture que sur tx.oncomplete, pas sur le succès de la requête', async () => {
    const fake = new FakeIndexedDb();
    const db = await freshDb(fake);
    fake.holdTxComplete = true;
    let settled = false;
    const saving = db.saveProject({ id: 'p1', name: 'Test', bpm: 90, updatedAt: 1 } as never).then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false); // la requête a réussi, la transaction n’est pas commise
    fake.holdTxComplete = false;
    for (const release of fake.heldCompletes.splice(0)) release();
    await saving;
    expect(settled).toBe(true);
  });

  it('signale un blocage d’ouverture puis aboutit quand la base se libère', async () => {
    const fake = new FakeIndexedDb();
    fake.behaviors = ['blocked-then-ok'];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const db = await freshDb(fake);
    await expect(db.listSampleIds()).resolves.toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('bloqué'));
  });

  it('ferme la connexion sur onversionchange et rouvre au prochain accès', async () => {
    const fake = new FakeIndexedDb();
    const db = await freshDb(fake);
    await db.listSampleIds();
    expect(fake.opens).toBe(1);
    fake.database.onversionchange?.();
    expect(fake.database.closed).toBe(true);
    await db.listSampleIds();
    expect(fake.opens).toBe(2);
  });

  it('liste les projets au curseur et purge les samples en une transaction', async () => {
    const fake = new FakeIndexedDb();
    const db = await freshDb(fake);
    await db.saveProject({ id: 'p1', name: 'Ancien', bpm: 80, updatedAt: 1 } as never);
    await db.saveProject({ id: 'p2', name: 'Récent', genre: 'lofi', bpm: 90, updatedAt: 2 } as never);
    expect((await db.listProjects()).map((p) => p.id)).toEqual(['p2', 'p1']);
    expect(await db.listAllProjects()).toHaveLength(2);
    const meta = (id: string) =>
      ({ id, name: id, sampleRate: 44100, duration: 1, channels: 1, source: 'import', createdAt: 0 }) as never;
    const data = { sampleRate: 44100, channels: [new Float32Array([0.5])] };
    await db.saveSample(meta('s1'), data);
    await db.saveSample(meta('s2'), data);
    await db.saveSample(meta('s3'), data);
    expect((await db.listSampleIds()).sort()).toEqual(['s1', 's2', 's3']);
    await db.deleteSamples(['s1', 's3']);
    expect(await db.listSampleIds()).toEqual(['s2']);
  });
});
