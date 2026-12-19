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
import type { PackManifest, PackStore } from '../packs/store';

export type { BankInfo };

export interface Decoded {
  /** canaux décodés (stéréo préservée pour les samples SFZ) */
  channels: Float32Array[];
  sampleRate: number;
}

/** Banque parsée : SF2/SF3 (fichier unique) ou pack SFZ (OPFS). */
type LoadedBank =
  | { kind: 'sf2'; sf: SoundFont }
  | { kind: 'sfz'; presets: SfPreset[]; samplePaths: string[] };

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

const MAX_DECODED_FRAMES = 64_000_000;

/**
 * Décode un sample fichier (WAV/FLAC/Ogg/MP3 selon la plateforme) en
 * préservant la stéréo. decodeAudioData : FLAC lu par Chrome/WebView
 * récents, pas garanti partout — un sample illisible reste silencieux,
 * le reste du pack joue (voir rapport, limite dite).
 */
async function decodeFileBytes(bytes: ArrayBuffer, sampleRate = 44100): Promise<Decoded> {
  const ctx = new OfflineAudioContext(1, 1, Math.max(8000, Math.min(96000, sampleRate || 44100)));
  const buf = await ctx.decodeAudioData(bytes);
  if (buf.length > MAX_DECODED_FRAMES) throw new Error('échantillon trop long dans cette banque');
  const channels: Float32Array[] = [];
  for (let i = 0; i < Math.min(2, buf.numberOfChannels); i++) channels.push(buf.getChannelData(i).slice());
  return { channels, sampleRate: buf.sampleRate };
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
  if (t?.kind === 'synth') return t.synth?.bank;
  if (t?.kind === 'bass') return t.bass?.bank;
  return t?.kind === 'drum' && !t.sampleId ? t.drum?.bank : undefined;
}

/** Id stable d'un pack SFZ : un projet survit à une réinstallation du pack. */
export function sfzBankId(packId: string): string {
  return `sfz-${packId}`;
}

export function bankInfoOfManifest(m: PackManifest): BankInfo {
  return {
    id: sfzBankId(m.packId),
    name: m.name,
    copyright: m.attribution,
    size: m.totalBytes,
    compressed: false,
    presets: m.presets.map((p) => ({ name: p.name, bank: p.bank, program: p.program, preset: p.path })),
    importedAt: m.installedAt,
    kind: 'sfz',
    packId: m.packId,
  };
}

class BankLibrary {
  private infos: BankInfo[] = [];
  /** banques parsées, de la moins récemment utilisée à la plus récente */
  private loaded = new Map<string, LoadedBank>();
  private loading = new Map<string, Promise<LoadedBank | null>>();
  /** manifestes des packs SFZ installés, par id de banque */
  private manifests = new Map<string, PackManifest>();
  private packStorePromise: Promise<PackStore | null> | null = null;
  // Échantillons décodés, bornés en octets (audit P4) : avant, tout ce qui
  // avait été décodé depuis le démarrage restait en mémoire. Un échantillon
  // évincé est redécodé par le prochain warm()/ensure() ; la lecture d'une
  // note marque le sien comme récent, donc ce qui joue reste en cache.
  private audio = new LruCache<string, Decoded>({
    maxEntries: 2048,
    maxWeight: 256 * 1024 * 1024,
    weightOf: (d) => d.channels.reduce((a, c) => a + c.byteLength, 0),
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
  /** génération par banque : invalide les décodages en vol après
   *  réinstallation/retrait (lot inst5, cache audio périmé) */
  private generations = new Map<string, number>();

  private purgeDecoded(id: string): void {
    this.generations.set(id, (this.generations.get(id) ?? 0) + 1);
    for (const k of this.audio.keys()) if (k.startsWith(`${id}|`)) this.audio.delete(k);
  }

  /** Reads the list of banks once (the files themselves stay in the database until needed). */
  init(): Promise<void> {
    if (!this.ready) {
      this.ready = (async () => {
        const list = db.available() ? await db.listBanks().catch(() => [] as BankInfo[]) : [];
        // packs SFZ : l'état installé est dérivé des manifestes OPFS,
        // jamais d'un marqueur localStorage qui peut désynchroniser
        const sfzInfos: BankInfo[] = [];
        try {
          const store = await this.packStore();
          if (store) {
            const { listPackManifests } = await import('../packs/install');
            for (const m of await listPackManifests(store)) {
              this.manifests.set(sfzBankId(m.packId), m);
              sfzInfos.push(bankInfoOfManifest(m));
            }
          }
        } catch {
          /* OPFS illisible : les packs SFZ sont simplement absents */
        }
        const kept = this.infos.filter((b) => this.memoryOnly.has(b.id) || b.kind === 'sfz');
        const byId = new Map<string, BankInfo>();
        for (const b of [...list, ...sfzInfos, ...kept]) byId.set(b.id, b);
        this.infos = [...byId.values()].sort((a, b) => a.importedAt - b.importedAt);
        this.emit();
      })().catch(() => undefined);
    }
    return this.ready;
  }

  /** Store OPFS des packs (chunk paresseux), null si indisponible. */
  packStore(): Promise<PackStore | null> {
    this.packStorePromise ??= import('../packs/store')
      .then((m) => m.opfsPackStore())
      .catch(() => null);
    return this.packStorePromise;
  }

  /** Enregistre un pack SFZ fraîchement installé (état = manifeste). */
  registerSfzPack(manifest: PackManifest): BankInfo {
    const info = bankInfoOfManifest(manifest);
    this.manifests.set(info.id, manifest);
    this.loaded.delete(info.id);
    // réinstallation : les samples décodés de l'ancienne version
    // (mêmes index, contenu possiblement différent) ne doivent
    // jamais rejouer (lot inst5)
    this.purgeDecoded(info.id);
    this.infos = [...this.infos.filter((b) => b.id !== info.id), info]
      .sort((a, b) => a.importedAt - b.importedAt);
    this.emit();
    return info;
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
  async import(file: File, opts: { packId?: string } = {}): Promise<{ info: BankInfo; stored: boolean }> {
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
      ...(opts.packId ? { packId: opts.packId } : {}),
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
    this.loaded.set(info.id, { kind: 'sf2', sf });
    this.trimLoaded(info.id);
    this.infos = [...this.infos, info];
    this.emit();
    return { info, stored };
  }

  async remove(id: string): Promise<void> {
    const info = this.infos.find((b) => b.id === id);
    if (info?.kind === 'sfz' && info.packId) {
      // retrait réel : manifeste + données OPFS supprimés
      const store = await this.packStore();
      if (store) {
        const { removePack } = await import('../packs/install');
        await removePack(store, info.packId);
      }
      this.manifests.delete(id);
    } else if (db.available() && !this.memoryOnly.has(id)) await db.deleteBank(id);
    this.memoryOnly.delete(id);
    this.loaded.delete(id);
    this.inUse.delete(id);
    this.purgeDecoded(id);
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

  private load(id: string): Promise<LoadedBank | null> {
    const have = this.loaded.get(id);
    if (have) {
      this.touchLoaded(id);
      return Promise.resolve(have);
    }
    let p = this.loading.get(id);
    if (!p) {
      // Génération capturée (lot pcfix) : un parse lancé avant une
      // réinstallation ne doit pas réinstaller l'ancienne version
      // dans `loaded` après que registerSfzPack l'a purgée.
      const generation = this.generations.get(id) ?? 0;
      p = (async (): Promise<LoadedBank | null> => {
        const manifest = this.manifests.get(id);
        if (manifest) {
          const store = await this.packStore();
          if (!store) return null;
          const { loadSfzBank } = await import('../packs/install');
          const bank = await loadSfzBank(store, manifest);
          return { kind: 'sfz', presets: bank.presets, samplePaths: bank.samplePaths };
        }
        if (!db.available()) return null;
        const bytes = await db.loadBank(id);
        if (!bytes) return null;
        return { kind: 'sf2', sf: parseSoundFont(bytes) };
      })()
        .then((bank) => {
          if (bank && (this.generations.get(id) ?? 0) === generation) {
            this.loaded.set(id, bank);
            this.trimLoaded(id);
          }
          return bank;
        })
        .catch(() => null)
        .finally(() => this.loading.delete(id));
      this.loading.set(id, p);
    }
    return p;
  }

  /** The preset a track asks for, if its bank is loaded (synchronous, for the scheduler). */
  preset(ref: { id: string; bank: number; program: number; preset?: string }): SfPreset | null {
    const bank = this.loaded.get(ref.id);
    if (bank) this.touchLoaded(ref.id);
    const presets = bank?.kind === 'sf2' ? bank.sf.presets : bank?.presets;
    if (!presets) return null;
    // preset SFZ précis d'abord ; sinon premier bank/programme égal
    // (les presets SFZ du manifeste sont triés sustain d'abord)
    if (ref.preset) {
      const exact = presets.find((p) => p.path === ref.preset);
      if (exact) return exact;
    }
    return presets.find((p) => p.bank === ref.bank && p.program === ref.program) ?? null;
  }

  /** Decoded audio of a sample, if warmed (synchronous, for the scheduler). */
  sample(id: string, index: number): Decoded | undefined {
    return this.audio.get(`${id}|${index}`);
  }

  private async decode(id: string, index: number): Promise<void> {
    const key = `${id}|${index}`;
    if (this.audio.has(key)) return;
    const generation = this.generations.get(id) ?? 0;
    const bank = await this.load(id);
    if (!bank) return;
    try {
      if (bank.kind === 'sfz') {
        const store = await this.packStore();
        const path = bank.samplePaths[index];
        if (!store || !path) return;
        const bytes = await store.read(path);
        if (!bytes) return;
        const copy = bytes.slice().buffer as ArrayBuffer;
        const decoded = await decodeFileBytes(copy);
        // réinstallé pendant le décodage : ce sample est périmé
        if ((this.generations.get(id) ?? 0) === generation) this.audio.set(key, decoded);
      } else {
        const sf = bank.sf;
        const mono = await sampleAudio(sf, index, async (ogg) => {
          const decoded = await decodeFileBytes(ogg, sf.samples[index]?.sampleRate ?? 44100);
          return { data: decoded.channels[0], sampleRate: decoded.sampleRate };
        });
        if ((this.generations.get(id) ?? 0) === generation) {
          this.audio.set(key, { channels: [mono.data], sampleRate: mono.sampleRate });
        }
      }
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
      // zonesFor rend toutes les variantes RR/lorand de la note : on les
      // décode toutes (LRU borné en octets), la sélection n'en joue qu'une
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

  /**
   * Résumé calibration/mapping d'un pack SFZ installé, pour l'UI :
   * combien d'instruments mesurés, confiance moyenne du mapping.
   */
  calibrationSummary(packId: string): {
    calibrated: number; unmeasured: number; meanConfidence: number | null;
    uncertain: number; locked: number;
  } | null {
    const manifest = this.manifests.get(sfzBankId(packId));
    if (!manifest) return null;
    const calibrated = manifest.presets.filter((x) => x.calibration).length;
    return {
      calibrated,
      unmeasured: manifest.presets.length - calibrated,
      meanConfidence: manifest.report.meanConfidence ?? null,
      uncertain: manifest.presets.filter((x) => (x.confidence ?? 0.5) < 0.5).length,
      locked: manifest.presets.filter((x) => x.manualGainDb !== undefined).length,
    };
  }

  /**
   * Étiquette honnête de la source sonore d'une piste, pour l'UI :
   * enregistré (quel preset, quelle banque), synthèse, sample, ou
   * repli synthèse quand la banque référencée n'est pas sur cet
   * appareil (le scheduler joue alors le son propre de la piste —
   * l'étiquette doit dire la même chose, pas « enregistré »).
   * « Chargement » = banque installée pas encore parsée/décodée :
   * les premières notes peuvent encore sonner en synthèse.
   */
  soundSource(project: Project, trackId: string): TrackSoundSource {
    const t = project.tracks.find((x) => x.id === trackId);
    if (!t) return { kind: 'synthese', label: 'Synthèse BeatCrew' };
    if (t.sampleId) return { kind: 'sample', label: 'Sample de la piste' };
    const ref = bankOf(project, trackId);
    if (!ref) return { kind: 'synthese', label: 'Synthèse BeatCrew' };
    const info = this.infos.find((b) => b.id === ref.id);
    if (!info) {
      return {
        kind: 'repli-synthese',
        label: `Synthèse (repli : banque « ${ref.name} » absente de cet appareil)`,
      };
    }
    if (!this.loaded.has(ref.id)) {
      return {
        kind: 'enregistre-chargement',
        label: `Enregistré — ${ref.name} (chargement, synthèse en attendant)`,
      };
    }
    // confiance du mapping automatique du preset, quand elle est
    // connue et pas évidente (lot inst3) : un preset deviné à 40 %
    // ne doit pas s'afficher comme un enregistré certain
    const meta = ref.preset
      ? this.manifests.get(ref.id)?.presets.find((x) => x.path === ref.preset)
      : undefined;
    const conf = meta?.confidence;
    const suffix = conf !== undefined && conf < 0.9
      ? ` (reconnu à ${Math.round(conf * 100)} %)`
      : '';
    return { kind: 'enregistre', label: `Enregistré — ${ref.name}${suffix}` };
  }

  /**
   * Résumé honnête des sources du morceau pour le lecteur (lot
   * pcfix) : Lorenzo écoute dans Écouter/Créer, pas dans l'éditeur
   * de piste — il doit y voir si les packs installés jouent
   * vraiment, ou si c'est encore la synthèse (et pourquoi).
   */
  soundSourceSummary(project: Project): string | null {
    if (!project.tracks.length) return null;
    let recorded = 0;
    let loading = 0;
    let synth = 0;
    let sample = 0;
    const absent = new Set<string>();
    const bankNames = new Set<string>();
    for (const t of project.tracks) {
      const source = this.soundSource(project, t.id);
      if (source.kind === 'enregistre') {
        recorded++;
        const ref = bankOf(project, t.id);
        const info = ref ? this.infos.find((b) => b.id === ref.id) : undefined;
        if (info) bankNames.add(info.name);
      } else if (source.kind === 'enregistre-chargement') loading++;
      else if (source.kind === 'sample') sample++;
      else {
        synth++;
        if (source.kind === 'repli-synthese') {
          const ref = bankOf(project, t.id);
          if (ref) absent.add(ref.name);
        }
      }
    }
    const parts: string[] = [];
    if (recorded) {
      parts.push(`${recorded} piste${recorded > 1 ? 's' : ''} enregistrée${recorded > 1 ? 's' : ''}${bankNames.size ? ` (${[...bankNames].join(', ')})` : ''}`);
    }
    if (loading) parts.push(`${loading} en chargement (synthèse en attendant)`);
    if (sample) parts.push(`${sample} sample${sample > 1 ? 's' : ''}`);
    if (synth) parts.push(`${synth} synthèse`);
    let label = `Sources du son : ${parts.join(' · ')}`;
    if (absent.size) label += ` — banque absente de cet appareil : ${[...absent].join(', ')}`;
    else if (!recorded && !loading && this.infos.length) {
      label += ' — relance une génération pour prendre les banques installées';
    }
    return label;
  }

  /** The crew's view of what is installed. */
  finder(): BankFinder {
    const ref = (b: BankInfo, p: { name: string; bank: number; program: number; preset?: string }): BankRef => ({
      id: b.id, bank: p.bank, program: p.program, name: `${p.name} (${b.name})`,
      ...(p.preset ? { preset: p.preset } : {}),
    });
    // priorité à l'enregistré installé : SFZ (bank=1 mélodique, kits
    // bank=128) avant SF3/SF2 à programme égal. Entre plusieurs
    // candidats SFZ, le mieux reconnu gagne : articulation sustain
    // d'abord, puis confiance du mapping automatique — un pizzicato
    // ou un instrument deviné ne passe plus devant un sustain sûr
    // d'un autre pack. Un preset SFZ à très faible confiance rangé
    // en programme 0 (inconnu) ne vole pas le piano du SF3 : il reste
    // trouvable par nom.
    const ordered = [...this.infos.filter((b) => b.kind === 'sfz'), ...this.infos.filter((b) => b.kind !== 'sfz')];
    const manifests = this.manifests;
    const metaOf = (b: BankInfo, presetPath?: string) => {
      if (!presetPath) return null;
      return manifests.get(b.id)?.presets.find((x) => x.path === presetPath) ?? null;
    };
    // familles rivales au même programme GM (lot inst-suite) : un
    // balafon ne doit jamais répondre à une piste marimba (12), ni
    // une mbira à une kalimba (108), même mieux échantillonné
    const RIVALS: Record<string, string[]> = {
      marimba: ['balafon'], balafon: ['marimba'],
      kalimba: ['mbira', 'nyunga'], mbira: ['kalimba'], nyunga: ['kalimba'],
      xylophone: ['balafon', 'marimba'],
      // lot inst4 : familles au programme GM approché — un steelpan
      // ne répond pas à un handpan (114), ni des tubular bells à un
      // saron/gender/gong, ni une kalimba à une kora (108)
      handpan: ['steelpan', 'steel drum', 'steeldrum'],
      steelpan: ['handpan', 'hang'],
      saron: ['tubular', 'glockenspiel'], gender: ['tubular', 'glockenspiel'],
      gong: ['tubular', 'glockenspiel'],
      kora: ['kalimba', 'mbira'], ngoni: ['koto', 'qanun'],
      oud: ['banjo'], qanun: ['koto'], guzheng: ['koto'],
      tanpura: ['sitar'], sitar: ['tanpura'],
      // lot inst8 : rivales au même programme ou au nom contenant la
      // famille (« harpsichord » contient « harp », « saxcordion »
      // contient « accordion », « pan flute » contient « flute ») —
      // le bonus de nom les faisait passer DEVANT la bonne famille
      bell: ['glockenspiel', 'musicbox'],
      glockenspiel: ['tubular', 'bell'],
      celesta: ['glockenspiel', 'musicbox'],
      musicbox: ['celesta', 'glockenspiel'],
      harp: ['harpsichord'],
      accordion: ['saxcordion', 'faux accordion'],
      flute: ['pan flute', 'panflute', 'recorder'],
      koto: ['qanun', 'guzheng', 'ngoni', 'dan tranh'],
      guitar: ['nylon', 'classical', 'electric guitar'],
      nylon: ['electric guitar', 'steel guitar', 'archtop'],
      classical: ['electric'], spanish: ['electric'],
      'electric guitar': ['nylon', 'classical', 'acoustic'],
      emily: ['nylon', 'classical', 'acoustic'],
      'electric piano': ['wurlitzer', 'cp80', 'pianet'],
      rhodes: ['wurlitzer', 'cp80', 'pianet'],
      pizz: ['arco', 'bowed'],
    };
    // Exclusion dure (lot inst8) : avant, la rivale n'était que
    // pénalisée (+80) — si elle était seule ou mieux échantillonnée,
    // elle répondait quand même (balafon pour marimba, banjo pour
    // oud), puis le filtre strict de l'appelant rejetait tout et la
    // bonne famille, deuxième candidate, n'était jamais essayée.
    // Une rivale nommée ne répond plus en automatique ; elle reste
    // trouvable par nom exact (choix manuel).
    const isRival = (
      p: { name?: string; preset?: string }, prefer?: string[],
    ): boolean => {
      if (!prefer?.length) return false;
      const label = `${p.name ?? ''} ${p.preset ?? ''}`.toLowerCase();
      return prefer.some((t) => (RIVALS[t] ?? []).some((r) => label.includes(r)));
    };
    const scoreOf = (
      b: BankInfo,
      p: { preset?: string; program?: number; bank?: number; name?: string },
      prefer?: string[],
    ): number => {
      const meta = metaOf(b, p.preset);
      const label0 = `${p.name ?? ''} ${p.preset ?? ''}`.toLowerCase();
      let nameScore = 0;
      if (prefer?.length) {
        if (prefer.some((t) => label0.includes(t))) nameScore -= 60;
        else if (prefer.some((t) => (RIVALS[t] ?? []).some((r) => label0.includes(r)))) nameScore += 80;
      }
      if (!meta) return 50 + nameScore;
      let score = meta.articulation + (1 - (meta.confidence ?? 0.5)) * 40 + nameScore;
      // à articulation/confiance égales, l'instrument le plus échantillonné
      // (zones = notes x vélocités x round-robin) sonne le moins faux
      score -= Math.min(12, Math.log2(Math.max(1, meta.zones)) * 1.5);
      const label = `${p.name ?? ''} ${p.preset ?? ''}`.toLowerCase();
      if (p.bank === 128) {
        // Kit : un vrai kit (drums/kit au nom, beaucoup de zones) devant
        // une percussion seule rangée en bank 128 (conga, shaker, caisse
        // seule de VCSL/Frankensnare) — sinon chaque piste de batterie
        // demandait ses notes à un djembé. La percussion seule passe
        // même derrière le kit SF3 (score 50).
        if (/drums|drum kit|\bkit\b/.test(label)) score -= 30;
        if (/conga|bongo|djembe|cajon|shaker|tambourine|cowbell|woodblock|tabla|agogo|guiro|claves|frankensnare|snare(?! drum kit)|kick|hi.?hat|cymbal|clap|rimshot|timbale|surdo|pandeiro|frame drum|bodhran|darabuka|darbuka/.test(label)
          && !/drums|drum kit|\bkit\b/.test(label)) score += 55;
      }
      if (p.program !== undefined && p.program >= 32 && p.program <= 39) {
        // Rôle basse : pizzicato/pluck/finger devant arco. Sans ça, la
        // Meatbass arco (sustain, score 0) écrasait sa pizzicato (90)
        // et la ligne de basse sonnait en nappes d'archet.
        if (/pizz|pluck|finger/.test(label)) score -= 60;
        if (/arco|bowed|bowing/.test(label)) score += 60;
      }
      return score;
    };
    const bestOf = (
      candidates: Array<{ b: BankInfo; p: BankInfo['presets'][number] }>,
      prefer?: string[],
    ): BankRef | null => {
      if (!candidates.length) return null;
      const sorted = [...candidates].sort((x, y) => scoreOf(x.b, x.p, prefer) - scoreOf(y.b, y.p, prefer));
      return ref(sorted[0].b, sorted[0].p);
    };
    return {
      program: (program, prefer) => {
        for (const bankWanted of [1, 0]) {
          const candidates: Array<{ b: BankInfo; p: BankInfo['presets'][number] }> = [];
          const uncertain: Array<{ b: BankInfo; p: BankInfo['presets'][number] }> = [];
          for (const b of ordered) {
            for (const p of b.presets) {
              if (p.bank !== bankWanted || p.program !== program) continue;
              if (isRival(p, prefer)) continue;
              // finder strict couverture (lot inst7) : un preset
              // mélodique troué (hang ré mineur, 10 touches) ou trop
              // étroit (< 2 octaves, basse 26-45) ne répond jamais à
              // une piste chromatique — le lecteur transposerait la
              // zone la plus proche jusqu'à l'absurde, plus faux que
              // la synthèse ou le SF3 pleine tessiture. Il reste
              // trouvable par nom (choix manuel). Couverture inconnue
              // (pack d'avant ce lot) : pas d'exclusion prétendue.
              const cov = metaOf(b, p.preset)?.keyCoverage;
              if (cov && p.bank !== 128
                && (cov.density < 0.8 || cov.hi - cov.lo + 1 < 24)) continue;
              const meta = metaOf(b, p.preset);
              if (bankWanted === 1 && meta && (meta.confidence ?? 0.5) < 0.4) uncertain.push({ b, p });
              else candidates.push({ b, p });
            }
          }
          const best = bestOf(candidates, prefer);
          if (best) return best;
          // aucun candidat sûr à cette banque : on essaie la suivante
          // (SF3) avant de se rabattre sur l'incertain SFZ
          if (bankWanted === 0) {
            const fallback = bestOf(uncertain, prefer);
            if (fallback) return fallback;
          } else {
            // mémorise l'incertain pour après le tour SF3
            const sf3 = ordered.flatMap((b) =>
              b.presets.filter((p) => p.bank === 0 && p.program === program).map((p) => ({ b, p })));
            if (!sf3.length) {
              const fallback = bestOf(uncertain, prefer);
              if (fallback) return fallback;
            }
          }
        }
        const any = ordered.flatMap((b) =>
          b.presets.filter((p) => {
            if (p.program !== program || p.bank >= 120) return false;
            if (isRival(p, prefer)) return false;
            const cov = metaOf(b, p.preset)?.keyCoverage;
            return !(cov && (cov.density < 0.8 || cov.hi - cov.lo + 1 < 24));
          }).map((p) => ({ b, p })));
        return bestOf(any, prefer);
      },
      kit: (programs) => {
        for (const program of programs) {
          const candidates = ordered.flatMap((b) =>
            b.presets.filter((p) => p.bank === 128 && p.program === program).map((p) => ({ b, p })));
          const best = bestOf(candidates);
          if (best) return best;
        }
        const any = ordered.flatMap((b) =>
          b.presets.filter((p) => p.bank === 128).map((p) => ({ b, p })));
        return bestOf(any);
      },
      find: (query) => {
        const q = query.trim().toLowerCase();
        const m = /^(\d+)\s*:\s*(\d+)$/.exec(q);
        for (const b of ordered) {
          const p = m ? b.presets.find((x) => x.bank === +m[1] && x.program === +m[2]) : b.presets.find((x) => x.name.toLowerCase() === q) ?? b.presets.find((x) => x.name.toLowerCase().includes(q));
          if (p) return ref(b, p);
        }
        return null;
      },
      list: () => this.infos.map((b) => ({ name: b.name, presets: b.presets })),
    };
  }
}

export interface TrackSoundSource {
  kind: 'enregistre' | 'enregistre-chargement' | 'repli-synthese' | 'synthese' | 'sample';
  /** étiquette affichable, honnête sur ce qui sonne vraiment */
  label: string;
}

export const banks = new BankLibrary();
