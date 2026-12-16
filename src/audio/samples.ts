// The sample library of the open project: imported files, microphone
// recordings, records pressed by the digger agent, resampled bounces.
// Audio lives here, apart from the project JSON, keyed by id.

import type { AudioData, SampleMeta } from '../core/types';
import { uid } from '../core/random';

export interface SampleEntry {
  meta: SampleMeta;
  data: AudioData;
  /** bumps on every edit, so caches know to rebuild */
  version: number;
}

type Listener = () => void;

export class SampleStore {
  private items = new Map<string, SampleEntry>();
  private listeners = new Set<Listener>();
  /** changes on every add / edit / removal */
  revision = 0;

  add(data: AudioData, info: Pick<SampleMeta, 'name' | 'source'> & Partial<SampleMeta>): SampleMeta {
    const meta: SampleMeta = {
      id: info.id ?? uid('smp'),
      name: info.name,
      source: info.source,
      sampleRate: data.sampleRate,
      duration: data.channels[0].length / data.sampleRate,
      channels: data.channels.length,
      bpm: info.bpm,
      key: info.key,
      createdAt: info.createdAt ?? Date.now(),
    };
    this.items.set(meta.id, { meta, data, version: 1 });
    this.changed();
    return meta;
  }

  /** Replaces the audio of a sample (edits keep the same id). */
  update(id: string, data: AudioData, patch: Partial<SampleMeta> = {}): void {
    const e = this.items.get(id);
    if (!e) return;
    e.data = data;
    e.meta = {
      ...e.meta,
      ...patch,
      sampleRate: data.sampleRate,
      duration: data.channels[0].length / data.sampleRate,
      channels: data.channels.length,
    };
    e.version++;
    this.changed();
  }

  rename(id: string, name: string): void {
    const e = this.items.get(id);
    if (!e) return;
    e.meta = { ...e.meta, name };
    this.changed();
  }

  setInfo(id: string, patch: Partial<SampleMeta>): void {
    const e = this.items.get(id);
    if (!e) return;
    e.meta = { ...e.meta, ...patch };
    this.changed();
  }

  get(id: string | undefined): SampleEntry | undefined {
    return id ? this.items.get(id) : undefined;
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  list(): SampleMeta[] {
    return [...this.items.values()].map((e) => e.meta).sort((a, b) => b.createdAt - a.createdAt);
  }

  /**
   * A snapshot of every entry (metadata copied, audio shared). A caller
   * that is about to await can work from the snapshot without the live
   * library changing under it, and a staged library can hand its entries
   * over with replaceAll() once it is ready.
   */
  entries(): SampleEntry[] {
    return [...this.items.values()].map((e) => ({ meta: { ...e.meta }, data: e.data, version: e.version }));
  }

  /** Swaps the whole library for a staged one, in a single change. */
  replaceAll(entries: SampleEntry[]): void {
    this.items = new Map(entries.map((e) => [e.meta.id, { meta: { ...e.meta }, data: e.data, version: e.version }]));
    this.changed();
  }

  remove(id: string): void {
    if (this.items.delete(id)) this.changed();
  }

  /** Drops everything (opening another project). */
  clear(): void {
    this.items.clear();
    this.changed();
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    this.revision++;
    for (const l of this.listeners) l();
  }
}

export const samples = new SampleStore();
