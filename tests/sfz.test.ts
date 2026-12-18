// Lecteur SFZ + packs : fixture libre générée (WAV via encodeWav,
// zip via fflate, store mémoire injectable). Aucun sample tiers.
import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { encodeWav } from '../src/audio/dsp/wav';
import {
  articulationScore, guessGmProgram, parseSfz, parseSfzNote, SfzSelector, sfzRand01,
} from '../src/audio/sfz';
import { zonesFor, type SfPreset } from '../src/audio/soundfont';
import { MemoryPackStore } from '../src/packs/store';
import {
  installFilesPack, installZipPack, listPackManifests, loadSfzBank, removePack, safeEntryPath,
} from '../src/packs/install';
import { tierBytes } from '../src/packs/catalog';

function wav(freq: number, seconds = 0.25, stereo = false): Uint8Array {
  const sr = 44100;
  const n = Math.floor(sr * seconds);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const env = Math.exp(-i / (sr * 0.12));
    left[i] = Math.sin((2 * Math.PI * freq * i) / sr) * 0.5 * env;
    right[i] = Math.sin((2 * Math.PI * freq * 1.005 * i) / sr) * 0.4 * env;
  }
  return encodeWav({ sampleRate: sr, channels: stereo ? [left, right] : [left] });
}

async function* chunksOf(bytes: Uint8Array, step = 65536): AsyncGenerator<Uint8Array> {
  for (let i = 0; i < bytes.byteLength; i += step) yield bytes.subarray(i, i + step);
}

const VIOLIN_SFZ = `
#define $VOL 27
<control>
default_path=samples\\strings\\
<global>
ampeg_attack=0.08 ampeg_release=1.8 amp_veltrack=80 fil_type=lpf_2p cutoff=8000
<master>
volume=$VOL
<group>
lokey=c3 hikey=b5 pitch_keycenter=c4 loop_mode=loop_sustain loop_start=1000 loop_end=9000
<region>
sample=violin sustain #1.wav lovel=1 hivel=80 pan=-20 tune=5
<region>
sample=violin sustain #2.wav lovel=81 hivel=127 pan=20 transpose=1 pitch_keytrack=50
<region>
sample=violin release.wav trigger=release lokey=c3 hikey=b5
<group>
lokey=c6 hikey=c6 key=c6
<region>
sample=violin high.wav offset=100 end=5000
`;

describe('parseur SFZ', () => {
  it('héritage control/global/master/group/region, default_path, espaces et #', async () => {
    const inst = await parseSfz(VIOLIN_SFZ, { path: 'Strings/Violin Sustain.sfz' });
    expect(inst.zones).toHaveLength(4);
    const [soft, loud, release, high] = inst.zones;
    expect(soft.samplePath).toBe('Strings/samples/strings/violin sustain #1.wav');
    expect(soft.lo).toBe(48);
    expect(soft.hi).toBe(83);
    expect(soft.root).toBe(60);
    expect(soft.velLo).toBe(1);
    expect(soft.velHi).toBe(80);
    // volume signé +27 (style VSCO2) + calibration -2
    expect(soft.gainDb).toBe(25);
    expect(soft.pan).toBeCloseTo(-0.2);
    expect(soft.tune).toBe(5);
    expect(soft.attack).toBeCloseTo(0.08);
    expect(soft.release).toBeCloseTo(1.8);
    expect(soft.releaseCap).toBe(30);
    expect(soft.velTrack).toBeCloseTo(0.8);
    expect(soft.loop).toBe(true);
    expect(soft.loopSustain).toBe(true);
    expect(soft.loopStart).toBe(1000);
    expect(soft.loopEnd).toBe(9000);
    expect(loud.tune).toBe(100);
    expect(loud.keytrack).toBe(50);
    expect(release.trigger).toBe('release');
    expect(high.lo).toBe(84);
    expect(high.start).toBe(100);
    expect(high.end).toBe(5000);
    // opcodes ignorés comptés, pas prétendus supportés
    expect(inst.report.ignored.fil_type).toBe(1);
    expect(inst.report.ignored.cutoff).toBe(1);
  });

  it('noms de notes, #include via callback, quotas', async () => {
    expect(parseSfzNote('c4')).toBe(60);
    expect(parseSfzNote('C#4')).toBe(61);
    expect(parseSfzNote('db4')).toBe(61);
    expect(parseSfzNote('c-1')).toBe(0);
    expect(parseSfzNote('72')).toBe(72);
    expect(parseSfzNote('h4')).toBeNull();
    const inst = await parseSfz('#include "common.sfz"\n<region> sample=a.wav key=60', {
      path: 'pack/main.sfz',
      resolveInclude: (inc, from) => {
        expect(inc).toBe('common.sfz');
        expect(from).toBe('pack/main.sfz');
        return '<global> volume=6 ampeg_release=2.5';
      },
    });
    expect(inst.zones[0].gainDb).toBe(4);
    expect(inst.zones[0].release).toBe(2.5);
    await expect(parseSfz('<region> sample=a.wav', { maxTextBytes: 4 })).rejects.toThrow(/trop gros/);
    const many = Array.from({ length: 20 }, (_, i) => `<region> sample=${i}.wav key=60`).join('\n');
    await expect(parseSfz(many, { maxRegions: 5 })).rejects.toThrow(/trop complexe/);
  });

  it('mapping GM approché et articulation sustain d’abord', () => {
    expect(guessGmProgram('Strings/Violin Sustain.sfz')).toEqual({ bank: 1, program: 40, kit: false });
    expect(guessGmProgram('Drums/Big Rusty Kit.sfz')).toEqual({ bank: 128, program: 0, kit: true });
    expect(guessGmProgram('Bass/Electric Bass Finger.sfz').program).toBe(33);
    expect(guessGmProgram('World/Oud.sfz').program).toBe(105);
    expect(articulationScore('Violin Sustain.sfz')).toBeLessThan(articulationScore('Violin Pizzicato.sfz'));
    expect(articulationScore('Cello Staccato.sfz')).toBeGreaterThan(articulationScore('Cello Arco.sfz'));
  });

  it('paliers sans double comptage VSCO2/VCSL', () => {
    // Essentiel = SF3 seul ; Monde = cœur de beat (~2,7 Go avec
    // violoncelle/sax/guitare électrique vérifiés lot inst2, pas VCSL) ;
    // Complet = Monde + VCSL seul (pas VSCO2 + VCSL) + kits restants
    expect(tierBytes('essentiel')).toBeLessThan(520e6); // SF3 + nylon + e-pianos + steelpan + lames VCSL 1+2 ~386 Mo (lot inst4), toujours < 0,5 Go
    expect(tierBytes('monde')).toBeGreaterThan(2.4e9);
    expect(tierBytes('monde')).toBeLessThan(3.3e9);
    expect(tierBytes('complet')).toBeGreaterThan(13.5e9);
    expect(tierBytes('complet')).toBeLessThan(15.5e9);
  });
});

function presetOf(zones: SfPreset['zones']): SfPreset {
  return { name: 'Test', bank: 128, program: 0, zones, path: 'kit.sfz', kind: 'sfz' };
}

describe('sélection de zones SFZ', () => {
  it('round-robin séquentiel : une variante à la fois, ordre et reset', async () => {
    const sfz = [1, 2, 3].map((i) =>
      `<region> sample=snare${i}.wav key=38 seq_length=3 seq_position=${i} group=1 off_by=2`).join('\n');
    const inst = await parseSfz(sfz, { path: 'kit.sfz' });
    const preset = presetOf(inst.zones);
    const selector = new SfzSelector();
    const order = [0, 1, 2, 3].map((step) =>
      selector.select(preset, 38, 100, `snare|${step}`).map((z) => z.samplePath));
    expect(order).toEqual([['snare1.wav'], ['snare2.wav'], ['snare3.wav'], ['snare1.wav']]);
    selector.reset();
    expect(selector.select(preset, 38, 100, 'snare|9')[0].samplePath).toBe('snare1.wav');
    // choke : champs group/off_by préservés pour le scheduler
    expect(inst.zones[0].group).toBe(1);
    expect(inst.zones[0].offBy).toBe(2);
  });

  it('lorand/hirand seedé : déterministe, jamais les deux variantes ensemble', async () => {
    const inst = await parseSfz(`
      <region> sample=a.wav key=60 lorand=0 hirand=0.5
      <region> sample=b.wav key=60 lorand=0.5 hirand=1`, { path: 'rand.sfz' });
    const preset = presetOf(inst.zones);
    const selector = new SfzSelector();
    const seen = new Set<string>();
    for (let step = 0; step < 40; step++) {
      const zones = selector.select(preset, 60, 100, `track|${step}`);
      expect(zones).toHaveLength(1);
      seen.add(zones[0].samplePath!);
      // même graine = même tirage (rendu = export)
      const again = new SfzSelector().select(preset, 60, 100, `track|${step}`);
      expect(again[0].samplePath).toBe(zones[0].samplePath);
    }
    expect(seen.size).toBe(2);
    expect(sfzRand01('x')).toBe(sfzRand01('x'));
  });

  it('couches de vélocité, trigger release exclu, keyswitch par défaut', async () => {
    const inst = await parseSfz(VIOLIN_SFZ, { path: 'Strings/Violin Sustain.sfz' });
    const preset: SfPreset = { name: 'Violin', bank: 1, program: 40, zones: inst.zones, path: 'v.sfz', kind: 'sfz' };
    expect(zonesFor(preset, 60, 40).map((z) => z.samplePath)).toEqual(['Strings/samples/strings/violin sustain #1.wav']);
    expect(zonesFor(preset, 60, 120)).toHaveLength(1);

    const ks = await parseSfz(`
      <region> sample=sustain.wav lokey=0 hikey=127 sw_last=24
      <region> sample=pizz.wav lokey=0 hikey=127 sw_last=25`, { path: 'ks.sfz' });
    const ksPreset = presetOf(ks.zones);
    expect(zonesFor(ksPreset, 60, 100).map((z) => z.samplePath)).toEqual(['sustain.wav']);
  });
});

function fixtureZip(): Uint8Array {
  return zipSync({
    'FixturePack/Strings/Violin Sustain.sfz': strToU8(`
      <control> default_path=samples\\
      <global> ampeg_release=1.5 volume=12
      <region> sample=violin soft.wav lokey=48 hikey=83 pitch_keycenter=60 lovel=1 hivel=80
      <region> sample=violin loud.wav lokey=48 hikey=83 pitch_keycenter=60 lovel=81 hivel=127`),
    'FixturePack/Strings/Violin Pizzicato.sfz': strToU8(
      '<region> sample=samples/violin pizz.wav lokey=48 hikey=83 pitch_keycenter=60'),
    'FixturePack/Strings/samples/violin soft.wav': wav(440, 0.3, true),
    'FixturePack/Strings/samples/violin loud.wav': wav(440, 0.3, true),
    'FixturePack/Strings/samples/violin pizz.wav': wav(660, 0.2),
    'FixturePack/Drums/Fixture Kit.sfz': strToU8(`
      <region> sample=kick1.wav key=36 seq_length=2 seq_position=1
      <region> sample=kick2.wav key=36 seq_length=2 seq_position=2
      <region> sample=hat open.wav key=46 group=10 off_by=11
      <region> sample=hat closed.wav key=42 group=11
      <region> sample=missing.wav key=38`),
    'FixturePack/Drums/kick1.wav': wav(60, 0.2),
    'FixturePack/Drums/kick2.wav': wav(58, 0.2),
    'FixturePack/Drums/hat open.wav': wav(8000, 0.3),
    'FixturePack/Drums/hat closed.wav': wav(9000, 0.1),
    'FixturePack/LICENSE.txt': strToU8('CC0 fixture'),
  });
}

const INSTALL_OPTS = {
  packId: 'fixture-pack', name: 'Fixture Pack', licence: 'CC0',
  attribution: 'Fixture générée', source: 'test',
};

describe('installation de pack SFZ', () => {
  it('zip en flux : indexation, vérification, manifeste, chargement, retrait réel', async () => {
    const store = new MemoryPackStore();
    const phases: string[] = [];
    const manifest = await installZipPack(chunksOf(fixtureZip(), 4096), {
      ...INSTALL_OPTS, store,
      onProgress: (p) => phases.push(p.phase),
    });
    expect(phases).toContain('extraction');
    expect(phases).toContain('verification');
    expect(manifest.report.sfzFiles).toBe(3);
    expect(manifest.report.playable).toBe(3);
    expect(manifest.report.missingSamples).toBe(1);
    // sustain avant pizzicato à programme égal
    const violins = manifest.presets.filter((p) => p.program === 40);
    expect(violins[0].name).toContain('Sustain');
    expect(violins[0].bank).toBe(1);
    const kit = manifest.presets.find((p) => p.bank === 128);
    expect(kit?.missing).toBe(1);
    expect(kit?.zones).toBe(4);

    const listed = await listPackManifests(store);
    expect(listed.map((m) => m.packId)).toEqual(['fixture-pack']);

    const bank = await loadSfzBank(store, manifest);
    expect(bank.presets).toHaveLength(3);
    const violin = bank.presets.find((p) => p.program === 40)!;
    expect(violin.kind).toBe('sfz');
    expect(violin.zones).toHaveLength(2);
    // sample stéréo référencé, décodable depuis le store
    const sampleBytes = await store.read(bank.samplePaths[violin.zones[0].sample]);
    expect(sampleBytes?.byteLength).toBeGreaterThan(1000);
    const kitLoaded = bank.presets.find((p) => p.bank === 128)!;
    expect(kitLoaded.zones.map((z) => z.samplePath)).not.toContain('FixturePack/Drums/missing.wav');

    await removePack(store, 'fixture-pack');
    expect(await listPackManifests(store)).toEqual([]);
    expect(await store.list('')).toEqual([]);
  });

  it('zip-slip refusé, rien d’installé, staging nettoyé', async () => {
    expect(safeEntryPath('../evil.wav')).toBeNull();
    expect(safeEntryPath('/etc/passwd')).toBeNull();
    expect(safeEntryPath('C:\\evil.wav')).toBeNull();
    expect(safeEntryPath('a\\b.wav')).toBe('a/b.wav');
    const store = new MemoryPackStore();
    const evil = zipSync({
      '../evil.sfz': strToU8('<region> sample=x.wav key=60'),
      'ok.sfz': strToU8('<region> sample=x.wav key=60'),
      'x.wav': wav(440, 0.1),
    });
    await expect(installZipPack(chunksOf(evil), { ...INSTALL_OPTS, store }))
      .rejects.toThrow(/hostile/);
    expect(await listPackManifests(store)).toEqual([]);
    expect(await store.list('')).toEqual([]);
  });

  it('quota de taille et sample manquant partout : refus honnête', async () => {
    const store = new MemoryPackStore();
    await expect(installZipPack(chunksOf(fixtureZip()), {
      ...INSTALL_OPTS, store, quotas: { maxTotalBytes: 1000 },
    })).rejects.toThrow(/trop gros/);
    expect(await store.list('')).toEqual([]);

    const noSamples = zipSync({ 'a.sfz': strToU8('<region> sample=absent.wav key=60') });
    await expect(installZipPack(chunksOf(noSamples), { ...INSTALL_OPTS, store }))
      .rejects.toThrow(/Aucun preset jouable/);
    expect(await listPackManifests(store)).toEqual([]);
  });

  it('import dossier et réinstallation propre', async () => {
    const store = new MemoryPackStore();
    const files = [
      { path: 'Pack/Violin Sustain.sfz', open: () => chunksOf(strToU8('<region> sample=v.wav lokey=48 hikey=83 pitch_keycenter=60')) },
      { path: 'Pack/v.wav', open: () => chunksOf(wav(440, 0.2)) },
    ];
    const first = await installFilesPack(files, { ...INSTALL_OPTS, store });
    expect(first.report.playable).toBe(1);
    const second = await installFilesPack(files, { ...INSTALL_OPTS, store });
    const listed = await listPackManifests(store);
    expect(listed).toHaveLength(1);
    expect(listed[0].dataDir).toBe(second.dataDir);
    // l'ancien dossier de données a été nettoyé
    const dirs = new Set((await store.list('')).map((f) => f.split('/')[0]));
    expect([...dirs].filter((d) => d.startsWith('fixture-pack~'))).toEqual([second.dataDir]);
  });

  it('finder agents : preset SFZ précis, kit et programme', async () => {
    const { banks } = await import('../src/audio/banks');
    const store = new MemoryPackStore();
    const manifest = await installZipPack(chunksOf(fixtureZip()), { ...INSTALL_OPTS, store });
    const info = banks.registerSfzPack(manifest);
    try {
      const finder = banks.finder();
      const violin = finder.program(40)!;
      expect(violin.id).toBe(info.id);
      expect(violin.bank).toBe(1);
      expect(violin.preset).toContain('Sustain');
      const kit = finder.kit([0])!;
      expect(kit.bank).toBe(128);
      expect(kit.preset).toContain('Fixture Kit');
      expect(banks.list().some((b) => b.packId === 'fixture-pack')).toBe(true);
    } finally {
      await banks.remove(info.id);
    }
    expect(banks.list().some((b) => b.id === info.id)).toBe(false);
  });
});
