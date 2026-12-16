// P2 cœur (b) : preparePlugins=false n'est plus ignoré — l'export sans
// inserts worklet remonte un avertissement explicite à l'UI (onWarning),
// une seule fois pour un lot de stems, console.warn sans callback.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newProject } from '../src/core/project';

const prepareResult = { value: false };

vi.mock('../src/audio/engine/graph', () => ({
  MixGraph: class {
    master = { startVinyl: () => undefined };
    async preparePlugins(): Promise<boolean> { return prepareResult.value; }
    sync(): void { /* graphe factice */ }
  },
}));
vi.mock('../src/audio/engine/buffers', () => ({
  BufferCache: class {},
  warmInstruments: () => undefined,
  fromAudioBuffer: (buf: { numberOfChannels: number; getChannelData: (i: number) => Float32Array }) => ({
    sampleRate: 44100,
    channels: Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i)),
  }),
}));
vi.mock('../src/audio/engine/scheduler', () => ({
  Scheduler: class {
    schedule(): void { /* rien à planifier */ }
    scheduleSections(): void { /* idem */ }
    scheduleAutomation(): void { /* idem */ }
  },
}));
vi.mock('../src/audio/banks', () => ({
  banks: { warm: async () => undefined },
}));

import {
  EXPORT_WITHOUT_WORKLET_INSERTS_WARNING, renderProject, renderStems,
} from '../src/audio/engine/render';

class FakeOfflineCtx {
  constructor(private opts: { numberOfChannels: number; length: number; sampleRate: number }) {}
  async startRendering() {
    const channels = Array.from(
      { length: this.opts.numberOfChannels },
      () => new Float32Array(Math.min(this.opts.length, 16)),
    );
    return {
      numberOfChannels: this.opts.numberOfChannels,
      getChannelData: (i: number) => channels[i]!,
    };
  }
}

describe('export sans inserts worklet : avertissement explicite', () => {
  beforeEach(() => {
    vi.stubGlobal('OfflineAudioContext', FakeOfflineCtx);
    prepareResult.value = false;
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('preparePlugins=false → onWarning appelé, rendu quand même produit', async () => {
    const warnings: string[] = [];
    const audio = await renderProject(newProject('export sec'), {
      mode: 'pattern', loops: 1, tail: 0.1,
      onWarning: (m) => warnings.push(m),
    });
    expect(audio.channels.length).toBe(2);
    expect(warnings).toEqual([EXPORT_WITHOUT_WORKLET_INSERTS_WARNING]);
    expect(warnings[0]).toMatch(/sans inserts worklet/);
  });

  it('preparePlugins=true → aucun avertissement ; sans callback → console.warn', async () => {
    prepareResult.value = true;
    const warnings: string[] = [];
    await renderProject(newProject('export complet'), {
      mode: 'pattern', loops: 1, tail: 0.1, onWarning: (m) => warnings.push(m),
    });
    expect(warnings).toEqual([]);

    prepareResult.value = false;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await renderProject(newProject('export sec sans UI'), { mode: 'pattern', loops: 1, tail: 0.1 });
    expect(warn).toHaveBeenCalledWith(EXPORT_WITHOUT_WORKLET_INSERTS_WARNING);
  });

  it('stems : un seul avertissement pour tout le lot', async () => {
    const project = newProject('stems secs');
    // Des notes sur deux pistes pour produire deux stems.
    const pattern = project.patterns[0]!;
    for (const track of project.tracks.slice(0, 2)) {
      pattern.notes[track.id] = [{ step: 0, pitch: 60, length: 1, velocity: 0.8 } as never];
    }
    const warnings: string[] = [];
    const stems = await renderStems(project, {
      mode: 'pattern', loops: 1, tail: 0.1, onWarning: (m) => warnings.push(m),
    });
    expect(stems.length).toBeGreaterThanOrEqual(2);
    expect(warnings).toEqual([EXPORT_WITHOUT_WORKLET_INSERTS_WARNING]);
  });
});
