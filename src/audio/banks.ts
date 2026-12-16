// The SoundFont banks the user imported: kept on the device (IndexedDB),
// parsed when a track uses them, and only the samples a project plays are
// decoded. Nothing is sent anywhere.
//
// This is where BeatCrew can weigh gigabytes, if the user wants: the other
// beatmaking programs are large because they ship recorded instruments;
// BeatCrew synthesizes its own and lets the user add recorded ones.

import type { BankRef, Project } from '../core/types';
import type { BankFinder } from '../agents/types';
import { db, type BankInfo } from '../state/db';
import { parseSoundFont, sampleAudio, zonesFor, type SfPreset, type SoundFont } from './soundfont';
import { LruCache } from '../core/lru';

export type { BankInfo };

interface Decoded {
  data: Float32Array;
  sampleRate: number;
}

/**
 * The largest bank accepted, checked on file.size before reading. Kept at
 * 1.5 GB so legitimate large banks (a full GM/orchestral SF2 is commonly
 * 100 MB to over 1 GB) still import; the parser's own quotas (presets,
 * zones, offsets, in soundfont.ts) bound the CPU and memory a crafted bank
 * can demand, and sample data is only decoded for notes actually played.
 */
export const MAX_BANK_BYTES = 1.5e9;

/**
 * Nombre de banques parsées gardées en mémoire (audit P4). Borne douce :
 * une banque utilisée par le projet en cours ou gardée en mémoire seule
 * (l'appareil a refusé de la stocker, elle serait perdue) n'est jamais
 * évincée, même si cela dépasse le plafond — un projet qui joue cinq
 * banques garde ses cinq banques. Les autres sont relues et reparsées
 * depuis IndexedDB au prochain usage.
 */
export const MAX_PARSED_BANKS = 4;

/**
 * Quelles banques parsées évincer pour repasser sous le plafond, de la
 * moins récemment utilisée à la plus récente. Ne propose jamais une banque
 * en usage, une banque mémoire-seule, ni `keep` (celle qui vient d'être
 * importée ou chargée). Fonction pure, testée à part.
 */
export function banksToEvict(
  loadedOldestFirst: string[],
  inUse: ReadonlySet<string>,
  memoryOnly: ReadonlySet<string>,
  keep?: string,
  cap: number = MAX_PARSED_BANKS,
): string[] {
  let excess = loadedOldestFirst.length - cap;
  const out: string[] = [];
  for (const id of loadedOldestFirst) {
    if (excess <= 0) break;
    if (id === keep || inUse.has(id) || memoryOnly.has(id)) continue;
    out.push(id);
    excess--;
  }
  return out;
}

/** Ogg Vorbis (SF3 samples) through the platform's decoder, at the sample's own rate. */
async function decodeOgg(ogg: ArrayBuffer, sampleRate: number): Promise<Decoded> {
  const ctx = new OfflineAudioContext(1, 1, Math.max(8000, Math.min(96000, sampleRate || 44100)));
  const buf = await ctx.decodeAudioData(ogg);
  return { data: buf.getChannelData(0).slice(), sampleRate: buf.sampleRate };
}

/** The key a note asks the bank for: the drum's place in the kit, or the note itself. */
function wantedNotes(project: Project, trackId: string, only?: { pitch: number; vel: number }): Array<{ pitch: number; vel: number }> {
  const t = project.tracks.find((x) => x.id === trackId);
  if (!t) return [];
  if (t.kind === 'drum' && t.drum?.bank) {
    // every velocity layer of the drum's key: hits get louder and softer
    const note = t.drum.bank.note;
    return only ? [{ pitch: note, vel: only.vel }] : [0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1].map((vel) => ({ pitch: note, vel }));
  }
  if (only) return [only];
  return project.patterns.flatMap((p) => p.notes[t.id] ?? []).map((n) => ({ pitch: n.pitch, vel: n.vel }));
}

function bankOf(project: Project, trackId: string): BankRef | undefined {
  const t = project.tracks.find((x) => x.id === trackId);
  return t?.kind === 'synth' ? t.synth?.bank : t?.kind === 'drum' && !t.sampleId ? t.drum?.bank : undefined;
}

class BankLibrary {
  private infos: BankInfo[] = [];
  /** banques parsées, de la moins récemment utilisée à la plus récente */
  private loaded = new Map<string, SoundFont>();
  private loading = new Map<string, Promise<SoundFont | null>>();
  // Échantillons décodés, bornés en octets (audit P4) : avant, tout ce qui
  // avait été décodé depuis le démarrage restait en mémoire. Un échantillon
  // évincé est redécodé par le prochain warm()/ensure() ; la lecture d'une
  // note marque le sien comme récent, donc ce qui joue reste en cache.
  private audio = new LruCache<string, Decoded>({
    maxEntries: 2048,
    maxWeight: 256 * 1024 * 1024,
    weightOf: (d) => d.data.byteLength,
  });
  /** banques des deux derniers projets préparés : jamais évincées (le projet
   *  en lecture peut différer de celui qu'un agent écoute en rendu) */
  private inUse = new Set<string>();
  private lastWarmRefs = new Set<string>();
  private listeners = new Set<() => void>();
  private ready: Promise<void> | null = null;
  private warming: Promise<number> | null = null;
  private again: Project | null = null;
  /** banks kept for this session only (the device refused to store them) */
  private memoryOnly = new Set<string>();

  /** Reads the list of banks once (the files themselves stay in the database until needed). */
  init(): Promise<void> {
    if (!this.ready) {
      this.ready = (db.available() ? db.listBanks() : Promise.resolve([] as BankInfo[]))
        .then((list) => {
          const kept = this.infos.filter((b) => this.memoryOnly.has(b.id));
          this.infos = [...list, ...kept].sort((a, b) => a.importedAt - b.importedAt);
          this.emit();
        })
        .catch(() => undefined);
    }
    return this.ready;
  }

  list(): BankInfo[] {
    return this.infos;
  }

  /** True when the bank only lives in memory until the app closes. */
  temporary(id: string): boolean {
    return this.memoryOnly.has(id);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  /**
   * Imports a .sf2 / .sf3 file: checked, described, kept on the device.
   * If the device will not store it (no room, private browsing), it stays
   * for this session and `stored` says so.
   */
  async import(file: File): Promise<{ info: BankInfo; stored: boolean }> {
    if (file.size > MAX_BANK_BYTES) throw new Error(`« ${file.name} » est trop lourde pour une banque de sons : ${(file.size / 1e9).toFixed(1).replace('.', ',')} Go (maximum 1,5 Go).`);
    const bytes = await file.arrayBuffer();
    const sf = parseSoundFont(bytes);
    if (!sf.presets.some((p) => p.zones.length)) throw new Error('aucun instrument jouable dans cette banque');
    const info: BankInfo = {
      id: `bank-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name: sf.name !== 'Banque sans nom' ? sf.name : file.name.replace(/\.sf[23]$/i, ''),
      copyright: sf.copyright,
      size: bytes.byteLength,
      compressed: sf.compressed,
      presets: sf.presets.filter((p) => p.zones.length).map((p) => ({ name: p.name, bank: p.bank, program: p.program })),
      importedAt: Date.now(),
    };
    let stored = false;
    if (db.available()) {
      // a large library should not be evicted when the device runs short of space
      try {
        await navigator.storage?.persist?.();
      } catch {
        /* best effort */
      }
      try {
        await db.saveBank(info, bytes);
        stored = true;
      } catch {
        stored = false;
      }
    }
    if (!stored) this.memoryOnly.add(info.id);
    this.loaded.set(info.id, sf);
    this.trimLoaded(info.id);
    this.infos = [...this.infos, info];
    this.emit();
    return { info, stored };
  }

  async remove(id: string): Promise<void> {
    if (db.available() && !this.memoryOnly.has(id)) await db.deleteBank(id);
    this.memoryOnly.delete(id);
    this.loaded.delete(id);
    this.inUse.delete(id);
    for (const k of this.audio.keys()) if (k.startsWith(`${id}|`)) this.audio.delete(k);
    this.infos = this.infos.filter((b) => b.id !== id);
    this.emit();
  }

  /** Marque une banque parsée comme récemment utilisée. */
  private touchLoaded(id: string): void {
    const sf = this.loaded.get(id);
    if (!sf) return;
    this.loaded.delete(id);
    this.loaded.set(id, sf);
  }

  /** Évince les banques parsées au-delà du plafond (voir banksToEvict). */
  private trimLoaded(keep?: string): void {
    for (const id of banksToEvict([...this.loaded.keys()], this.inUse, this.memoryOnly, keep)) {
      this.loaded.delete(id);
      for (const k of this.audio.keys()) if (k.startsWith(`${id}|`)) this.audio.delete(k);
    }
  }

  private load(id: string): Promise<SoundFont | null> {
    const have = this.loaded.get(id);
    if (have) {
      this.touchLoaded(id);
      return Promise.resolve(have);
    }
    if (!db.available()) return Promise.resolve(null);
    let p = this.loading.get(id);
    if (!p) {
      p = db
        .loadBank(id)
        .then((bytes) => {
          if (!bytes) return null;
          const sf = parseSoundFont(bytes);
          this.loaded.set(id, sf);
          this.trimLoaded(id);
          return sf;
        })
        .catch(() => null)
        .finally(() => this.loading.delete(id));
      this.loading.set(id, p);
    }
    return p;
  }

  /** The preset a track asks for, if its bank is loaded (synchronous, for the scheduler). */
  preset(ref: { id: string; bank: number; program: number }): SfPreset | null {
    const sf = this.loaded.get(ref.id);
    if (sf) this.touchLoaded(ref.id);
    return sf?.presets.find((p) => p.bank === ref.bank && p.program === ref.program) ?? null;
  }

  /** Decoded audio of a sample, if warmed (synchronous, for the scheduler). */
  sample(id: string, index: number): Decoded | undefined {
    return this.audio.get(`${id}|${index}`);
  }

  private async decode(id: string, index: number): Promise<void> {
    const key = `${id}|${index}`;
    if (this.audio.has(key)) return;
    const sf = await this.load(id);
    if (!sf) return;
    try {
      this.audio.set(key, await sampleAudio(sf, index, (ogg) => decodeOgg(ogg, sf.samples[index]?.sampleRate ?? 44100)));
    } catch {
      /* a broken sample stays silent; the rest of the bank plays */
    }
  }

  /**
   * Loads the banks a project uses and decodes the samples of the notes it
   * plays (or of one note, for a preview). Returns how many were decoded.
   */
  async warm(project: Project, only?: { trackId: string; pitch: number; vel: number }): Promise<number> {
    // les banques de ce projet (et du précédent préparé) sont protégées de
    // l'éviction ; une prévisualisation (only) ajoute les siennes sans
    // déprotéger celles du projet en cours
    const refs = new Set<string>();
    for (const t of project.tracks) {
      const ref = bankOf(project, t.id);
      if (ref) refs.add(ref.id);
    }
    if (only) for (const id of refs) this.inUse.add(id);
    else {
      this.inUse = new Set([...this.lastWarmRefs, ...refs]);
      this.lastWarmRefs = refs;
    }
    let n = 0;
    for (const t of project.tracks) {
      if (only && only.trackId !== t.id) continue;
      const ref = bankOf(project, t.id);
      if (!ref) continue;
      if (!(await this.load(ref.id))) continue;
      const preset = this.preset(ref);
      if (!preset) continue;
      const wanted = new Set<number>();
      for (const note of wantedNotes(project, t.id, only)) {
        for (const z of zonesFor(preset, note.pitch, Math.round(note.vel * 127))) wanted.add(z.sample);
      }
      for (const index of wanted) {
        if (!this.audio.has(`${ref.id}|${index}`)) n++;
        await this.decode(ref.id, index);
      }
    }
    return n;
  }

  /**
   * Called by the scheduler when a note's sample is not decoded yet (a
   * preset picked during playback): decodes in the background, once at a
   * time, so the next pass of the loop plays it.
   */
  ensure(project: Project): void {
    if (this.warming) {
      this.again = project;
      return;
    }
    this.warming = this.warm(project).finally(() => {
      this.warming = null;
      const next = this.again;
      this.again = null;
      if (next) this.ensure(next);
    });
  }

  /** The crew's view of what is installed. */
  finder(): BankFinder {
    const ref = (b: BankInfo, p: { name: string; bank: number; program: number }): BankRef => ({ id: b.id, bank: p.bank, program: p.program, name: `${p.name} (${b.name})` });
    return {
      program: (program) => {
        for (const b of this.infos) {
          const p = b.presets.find((x) => x.bank === 0 && x.program === program) ?? b.presets.find((x) => x.program === program && x.bank < 120);
          if (p) return ref(b, p);
        }
        return null;
      },
      kit: (programs) => {
        for (const program of programs) {
          for (const b of this.infos) {
            const p = b.presets.find((x) => x.bank === 128 && x.program === program);
            if (p) return ref(b, p);
          }
        }
        for (const b of this.infos) {
          const p = b.presets.find((x) => x.bank === 128);
          if (p) return ref(b, p);
        }
        return null;
      },
      find: (query) => {
        const q = query.trim().toLowerCase();
        const m = /^(\d+)\s*:\s*(\d+)$/.exec(q);
        for (const b of this.infos) {
          const p = m ? b.presets.find((x) => x.bank === +m[1] && x.program === +m[2]) : b.presets.find((x) => x.name.toLowerCase() === q) ?? b.presets.find((x) => x.name.toLowerCase().includes(q));
          if (p) return ref(b, p);
        }
        return null;
      },
      list: () => this.infos.map((b) => ({ name: b.name, presets: b.presets })),
    };
  }
}

export const banks = new BankLibrary();
