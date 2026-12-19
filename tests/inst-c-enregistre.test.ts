// Lot C « réalisme des instruments » : préférence réelle pour
// l'enregistré. Bugs terrain corrigés ici, chacun avec son test :
// - Meatbass/Growlybass sur branche master, code sur main : 404 éternel ;
// - « Upright Piano » mappé contrebasse, Meatbass Pizzicato en cordes
//   pizz, Growlybass en mélodie inconnue, sax ténor/brass/guitare
//   électrique en programmes jamais demandés : l'enregistré installé
//   perdait contre la synthèse par mapping, pas par choix ;
// - une percussion seule (conga) pouvait gagner le rôle de kit ;
// - la basse arco écrasait la pizzicato pour le rôle basse ;
// - les .txt d'#include SFZ (Salamander) filtrés au téléchargement ;
// - zones pédale CC jouées comme des notes, sw_default ignoré ;
// - ordre auto : VCSL (~6 Go) et le modèle e5 avant piano/kit/basses.
import { describe, expect, it } from 'vitest';
import { banks } from '../src/audio/banks';
import {
  articulationScore, guessGmProgram, parseSfz, SfzSelector,
} from '../src/audio/sfz';
import { zonesFor, type SfPreset } from '../src/audio/soundfont';
import { KARORYFER_AUTO_KITS, planAutoDownloads } from '../src/packs/auto';
import { CONTENT_PACKS } from '../src/packs/catalog';
import {
  CALIBRATION_DELTA_MAX_DB, CALIBRATION_DELTA_MIN_DB,
  calibrateFromMeasurements, measureSamplesLevel, referenceFactorDb,
} from '../src/packs/calibrate';
import { filterGithubTree } from '../src/packs/github';
import type { ManifestPreset, PackManifest } from '../src/packs/store';
import { makeBassTrack, makeDrumTrack, makeSynthTrack } from '../src/core/project';
import type { Project } from '../src/core/types';

describe('mapping GM : les pièges qui rendaient l’enregistré inatteignable', () => {
  it('pianos, basses des packs libres, sections, sax, guitares', () => {
    const prog = (p: string) => guessGmProgram(p).program;
    // upright piano ≠ contrebasse (ancien /upright/ -> 43)
    expect(prog('Keys/Upright Piano.sfz')).toBe(0);
    expect(prog('Salamander Grand Piano V3.sfz')).toBe(0);
    expect(prog('Grand Piano, Steinway B/Steinway B Sus.sfz')).toBe(0);
    expect(prog('Electrophones/TX81Z/FM Piano.sfz')).toBe(4);
    expect(prog('Electric Piano.sfz')).toBe(4);
    // basses Karoryfer : noms sans frontière de mot
    expect(prog('Programs/Meatbass - Pizzicato.sfz')).toBe(32);
    expect(prog('Programs/Meatbass - Arco.sfz')).toBe(32);
    expect(prog('growlybass_clean.sfz')).toBe(33);
    expect(prog('Programs/Black And Blue Basses.sfz')).toBe(33);
    expect(prog('Solo Contrabass.sfz')).toBe(43);
    // sections de cordes -> strings demandé par les agents, solo intact
    expect(prog('Strings/1st Violin Section Sustain.sfz')).toBe(48);
    expect(prog('Strings/Viola Section.sfz')).toBe(48);
    expect(prog('Strings/Violin Sustain.sfz')).toBe(40);
    expect(prog('Strings/Cello Sustain.sfz')).toBe(42);
    // programmes demandés par les agents, pas les exacts inatteignables
    expect(prog('Tenor Saxophone.sfz')).toBe(65);
    expect(prog('Brass Section.sfz')).toBe(56);
    expect(prog('Trumpet Sustain.sfz')).toBe(56);
    expect(prog('Electric Guitar.sfz')).toBe(27);
    expect(prog('Programs/Shinyguitar.sfz')).toBe(25);
    expect(prog('Spanish Classical Guitar.sfz')).toBe(24);
    // harpsichord ≠ harp, english horn ≠ cor, pan flute ≠ flûte
    expect(prog('Harpsichord.sfz')).toBe(6);
    expect(prog('Concert Harp.sfz')).toBe(46);
    expect(prog('English Horn.sfz')).toBe(69);
    expect(prog('French Horn.sfz')).toBe(60);
    expect(prog('Pan Flute.sfz')).toBe(75);
    expect(prog('Kalimba.sfz')).toBe(108);
  });

  it('percussions : bass drum en kit, pas en basse mélodique', () => {
    expect(guessGmProgram('Percussion/Bass Drum.sfz')).toEqual({ bank: 128, program: 0, kit: true });
    expect(guessGmProgram('Drums/Big Rusty Drums.sfz').kit).toBe(true);
    expect(guessGmProgram('Bass/Electric Bass Finger.sfz').program).toBe(33);
  });

  it('articulation : sustain/sus d’abord, release seul et excessive écartés', () => {
    expect(articulationScore('Steinway B Sus.sfz')).toBe(0);
    expect(articulationScore('growlybass_excessive.sfz')).toBeGreaterThan(50);
    expect(articulationScore('Release Noises.sfz')).toBeGreaterThan(50);
    expect(articulationScore('Violin Sustain.sfz')).toBeLessThan(articulationScore('Violin Pizzicato.sfz'));
  });
});

function manifest(packId: string, name: string, paths: Array<[string, number]>): PackManifest {
  const presets: ManifestPreset[] = paths.map(([path, zones]) => {
    const g = guessGmProgram(path);
    return {
      name: path.split('/').pop()!.replace(/\.sfz$/i, ''),
      bank: g.bank, program: g.program, path, zones, missing: 0,
      articulation: articulationScore(path), confidence: 0.95,
    };
  });
  return {
    version: 1, packId, name, licence: 'CC0', attribution: 'test', source: 'test',
    installedAt: Date.now(), totalBytes: 1, dataDir: packId, files: [],
    presets,
    report: {
      sfzFiles: presets.length, playable: presets.length, missingSamples: 0,
      ignoredOpcodes: {}, calibrated: 0, unmeasured: presets.length,
      meanConfidence: 0.95, uncertain: 0,
    },
  };
}

describe('finder : enregistré préféré, famille par famille', () => {
  it('vrai kit devant percussion seule, basse pizz devant arco, sections servies', async () => {
    const vcsl = banks.registerSfzPack(manifest('inst-c-vcsl', 'VCSL test', [
      ['Percussion/Conga.sfz', 48],
      ['Tenor Saxophone.sfz', 300],
      ['Strings/1st Violin Section Sustain.sfz', 400],
      ['Keys/Upright Piano.sfz', 500],
    ]));
    const karo = banks.registerSfzPack(manifest('inst-c-karo', 'Karoryfer test', [
      ['Programs/Big Rusty Drums.sfz', 2400],
      ['Programs/Meatbass - Arco.sfz', 200],
      ['Programs/Meatbass - Pizzicato.sfz', 400],
      ['growlybass_clean.sfz', 600],
    ]));
    try {
      const finder = banks.finder();
      expect(finder.kit([0, 8])?.preset).toContain('Big Rusty');
      expect(finder.program(32)?.preset).toContain('Pizzicato');
      expect(finder.program(33)?.preset).toContain('growlybass');
      expect(finder.program(0)?.preset).toContain('Upright Piano');
      expect(finder.program(48)?.preset).toContain('Violin Section');
      expect(finder.program(65)?.preset).toContain('Tenor Saxophone');
    } finally {
      await banks.remove(vcsl.id);
      await banks.remove(karo.id);
    }
  });

  it('étiquette honnête de la source sonore par piste', async () => {
    const info = banks.registerSfzPack(manifest('inst-c-label', 'Pack étiquette', [
      ['Keys/Upright Piano.sfz', 100],
    ]));
    try {
      const piano = makeSynthTrack('chords', 'piano', 'Piano');
      const recorded = makeSynthTrack('chords', 'piano', 'Piano enregistré');
      recorded.synth!.bank = {
        id: info.id, bank: 1, program: 0,
        name: 'Upright Piano (Pack étiquette)', preset: 'Keys/Upright Piano.sfz',
      };
      const absent = makeBassTrack('upright');
      absent.bass!.bank = { id: 'banque-absente', bank: 1, program: 32, name: 'Meatbass (absent)' };
      const drum = makeDrumTrack('kick');
      drum.sampleId = 'sample-1';
      const project = { tracks: [piano, recorded, absent, drum] } as unknown as Project;
      expect(banks.soundSource(project, piano.id).kind).toBe('synthese');
      // banque installée mais pas encore parsée : dit, pas survendu
      expect(banks.soundSource(project, recorded.id).kind).toBe('enregistre-chargement');
      expect(banks.soundSource(project, recorded.id).label).toContain('Upright Piano');
      // banque absente : le scheduler replie en synthèse, l’étiquette aussi
      expect(banks.soundSource(project, absent.id).kind).toBe('repli-synthese');
      expect(banks.soundSource(project, drum.id).kind).toBe('sample');
    } finally {
      await banks.remove(info.id);
    }
  });
});

describe('sélection SFZ : vélocité + round-robin + gardes Salamander', () => {
  it('couches de vélocité réelles, un seul RR par couche', async () => {
    const layers = [1, 2].flatMap((rr) => [
      `<region> sample=soft${rr}.wav lokey=48 hikey=72 pitch_keycenter=60 lovel=1 hivel=64 seq_length=2 seq_position=${rr}`,
      `<region> sample=loud${rr}.wav lokey=48 hikey=72 pitch_keycenter=60 lovel=65 hivel=127 seq_length=2 seq_position=${rr}`,
    ]).join('\n');
    const inst = await parseSfz(layers, { path: 'piano.sfz' });
    const preset: SfPreset = { name: 'Piano', bank: 1, program: 0, zones: inst.zones, path: 'piano.sfz', kind: 'sfz' };
    const sel = new SfzSelector();
    const soft = [0, 1, 2].map((i) => sel.select(preset, 60, 30, `t|${i}`).map((z) => z.samplePath));
    expect(soft).toEqual([['soft1.wav'], ['soft2.wav'], ['soft1.wav']]);
    const loud = sel.select(preset, 60, 120, 't|3').map((z) => z.samplePath);
    expect(loud).toHaveLength(1);
    expect(loud[0]).toMatch(/^loud[12]\.wav$/);
  });

  it('zones pédale CC exclues de l’attaque, sw_default gagne sur la 1re déclarée', async () => {
    const inst = await parseSfz(`
      <master> sw_last=25
      <region> sample=retuned.wav lokey=21 hikey=108 pitch_keycenter=60
      <master> sw_last=24 sw_default=24
      <region> sample=natural.wav lokey=21 hikey=108 pitch_keycenter=60
      <global> trigger=release
      <region> sample=resonance.wav lokey=21 hikey=108 pitch_keycenter=60
      <global>
      <region> sample=pedal.wav lokey=0 hikey=127 on_locc64=0 on_hicc64=127
    `, { path: 'Salamander Grand Piano V3.sfz' });
    const preset: SfPreset = { name: 'Salamander', bank: 1, program: 0, zones: inst.zones, path: 's.sfz', kind: 'sfz' };
    expect(zonesFor(preset, 60, 100).map((z) => z.samplePath)).toEqual(['natural.wav']);
  });
});

describe('téléchargement auto : ordre anti-faux, refs épinglées, includes gardés', () => {
  it('aucune branche mobile, commits épinglés partout (bug main/master)', () => {
    for (const kit of KARORYFER_AUTO_KITS) {
      expect(kit.autoGithub?.ref).toMatch(/^[0-9a-f]{40}$/);
    }
    for (const pack of CONTENT_PACKS) {
      if (pack.autoGithub && pack.id !== 'vcsl' && pack.id !== 'vsco2-ce') {
        expect(pack.autoGithub.ref).toMatch(/^[0-9a-f]{40}$/);
      }
    }
  });

  it('piano et cœur avant e5 et VCSL ; essentiel léger', () => {
    const base = {
      installedPackIds: new Set<string>(), readyModelIds: new Set<string>(),
      qwenRunnable: true, e5Runnable: true,
    };
    const complet = planAutoDownloads({ ...base, tier: 'complet' }).map((i) => i.id);
    expect(complet.indexOf('salamander-grand-piano')).toBeLessThan(complet.indexOf('e5-small'));
    expect(complet.indexOf('karoryfer-shinyguitar')).toBeLessThan(complet.indexOf('vcsl'));
    expect(complet.indexOf('big-rusty-drums')).toBeLessThan(complet.indexOf('vcsl'));
    expect(planAutoDownloads({ ...base, tier: 'essentiel' }).map((i) => i.id))
      .toEqual(['musescore-general-sf3', 'freepats-spanish-nylon', 'freepats-button-accordion-hn', 'greg-sullivan-epianos', 'jlearman-steeldrum', 'vcsl-lames', 'vcsl-lames2', 'freepats-upright-piano-kw', 'vcsl-harpe-clavecin', 'e5-small']);
  });

  it('arbre GitHub : .txt d’#include et FLAC gardés, GUI/PDF filtrés', () => {
    const files = filterGithubTree([
      { path: 'Salamander Grand Piano V3.sfz', type: 'blob', size: 10 },
      { path: 'Data/notes.txt', type: 'blob', size: 10 },
      { path: 'Samples/C4v12.flac', type: 'blob', size: 10 },
      { path: 'GUI/panel.png', type: 'blob', size: 10 },
      { path: 'guide.pdf', type: 'blob', size: 10 },
    ]);
    expect(files.map((f) => f.path)).toContain('Data/notes.txt');
    expect(files.map((f) => f.path)).toContain('Samples/C4v12.flac');
    expect(files.map((f) => f.path)).not.toContain('GUI/panel.png');
    expect(files.map((f) => f.path)).not.toContain('guide.pdf');
  });
});

describe('calibration bornée, FLAC mesurable après décodage', () => {
  it('mesure sur échantillons décodés, silence = non mesurable', () => {
    const sr = 44100;
    const ch = new Float32Array(sr);
    for (let i = 0; i < sr; i++) ch[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr);
    const level = measureSamplesLevel([ch, ch], sr)!;
    expect(level.peakDb).toBeGreaterThan(-6.5);
    expect(level.peakDb).toBeLessThan(-5.5);
    expect(level.levelDb).toBeLessThan(level.peakDb);
    expect(measureSamplesLevel([new Float32Array(4096)], sr)).toBeNull();
  });

  it('delta toujours dans les bornes, garde-crête respectée', () => {
    const mk = (levelDb: number, peakDb: number) => calibrateFromMeasurements(
      [{ level: { levelDb, peakDb, frames: 1, channels: 2, sampleRate: 44100 }, volumeDb: 0, velTrack: 1 }],
      -21, 10, -2,
    )!;
    expect(mk(-60, -50).deltaDb).toBe(CALIBRATION_DELTA_MAX_DB);
    expect(mk(0, 0).deltaDb).toBeGreaterThanOrEqual(CALIBRATION_DELTA_MIN_DB);
    // corps calme mais crête chaude : la garde-crête borne le delta
    const hot = mk(-30, -0.5);
    expect(hot.bounded).toBe(true);
    const peakOut = -0.5 - 2 + hot.deltaDb + referenceFactorDb(1);
    expect(peakOut).toBeLessThanOrEqual(-2.5 + 0.11);
  });
});
