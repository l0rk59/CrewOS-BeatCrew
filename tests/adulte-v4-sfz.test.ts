// Son adulte v4, axe SFZ : import 1 tap (détection, mapping auto
// avec confiance), calibration mesurée appliquée au rendu, verrou
// manuel. Fixtures générées uniquement (aucun binaire tiers dans le
// dépôt) ; la preuve sur vraie banque CC0 est faite hors dépôt.
import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { encodeWav, decodeWav } from '../src/audio/dsp/wav';
import { guessGmProgramDetailed, kitContentConfidence, parseSfz } from '../src/audio/sfz';
import { autoMapSamples, detectKind, planSelection } from '../src/packs/detect';
import {
  CALIBRATION_TARGETS_DB, calibrateFromMeasurements, measureWavLevel,
  referenceFactorDb,
} from '../src/packs/calibrate';
import { MemoryPackStore } from '../src/packs/store';
import {
  installFilesPack, installZipPack, loadSfzBank, recalibratePack,
  setPresetManualGain,
} from '../src/packs/install';
import { catalogIdentityFor, summarizeImport } from '../src/packs/download';

const SR = 44100;

/** Note « enregistrée » synthétique réaliste : harmoniques qui décroissent. */
function noteWav(freq: number, amp: number, seconds = 1.2, bright = 0.4): Uint8Array {
  const n = Math.floor(SR * seconds);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const env = Math.exp(-t * 2.2) * (1 - Math.exp(-t * 300));
    const v = amp * env * (
      Math.sin(2 * Math.PI * freq * t)
      + bright * Math.sin(2 * Math.PI * freq * 2 * t + 0.3)
      + bright * 0.5 * Math.sin(2 * Math.PI * freq * 3.01 * t)
    ) / (1 + bright * 1.5);
    left[i] = v;
    right[i] = v * 0.92;
  }
  return encodeWav({ sampleRate: SR, channels: [left, right] });
}

async function* chunksOf(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes;
}

const OPTS = {
  packId: 'v4-fixture', name: 'Fixture v4', licence: 'CC0',
  attribution: 'Fixture générée', source: 'test',
};

describe('détection automatique du contenu', () => {
  it('classe par extension et par octets magiques', () => {
    expect(detectKind('VSCO2.zip')).toBe('zip');
    expect(detectKind('piano.sf3')).toBe('soundfont');
    expect(detectKind('Violin.sfz')).toBe('sfz');
    expect(detectKind('kick.wav')).toBe('audio');
    expect(detectKind('LICENSE.txt')).toBe('autre');
    // un zip renommé est reconnu à ses octets
    expect(detectKind('pack.bin', new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toBe('zip');
    const riff = new Uint8Array(16);
    riff.set(strToU8('RIFF'), 0);
    riff.set(strToU8('sfbk'), 8);
    expect(detectKind('banque.bin', riff)).toBe('soundfont');
    riff.set(strToU8('WAVE'), 8);
    expect(detectKind('sample.bin', riff)).toBe('audio');
  });

  it('planifie une sélection mixte sans rien demander', () => {
    const plan = planSelection([
      'VCSL.zip', 'MuseScore_General.sf3', 'Pack/Violin.sfz',
      'Pack/samples/v1.wav', 'Pack/LICENSE.txt',
    ]);
    expect(plan.zips).toEqual(['VCSL.zip']);
    expect(plan.soundfonts).toEqual(['MuseScore_General.sf3']);
    expect(plan.sfzGroup).toContain('Pack/Violin.sfz');
    expect(plan.sfzGroup).toContain('Pack/samples/v1.wav');
    const loose = planSelection(['kick.wav', 'snare.wav', 'photo.jpg']);
    expect(loose.looseAudio).toEqual(['kick.wav', 'snare.wav']);
    expect(loose.ignored).toEqual(['photo.jpg']);
  });

  it('reconnaît les packs du catalogue par le nom du fichier', () => {
    expect(catalogIdentityFor('VSCO2-CE-1.1.0.zip')?.id).toBe('vsco2-ce');
    expect(catalogIdentityFor('VCSL-master.zip')?.licence).toBe('CC0');
    expect(catalogIdentityFor('big-rusty-drums-v1.100.zip')?.id).toBe('big-rusty-drums');
    expect(catalogIdentityFor('mon-pack-perso.zip')).toBeNull();
  });
});

describe('mapping automatique avec confiance', () => {
  it('nom reconnu = confiance haute, inconnu = basse et dite', () => {
    const violin = guessGmProgramDetailed('Strings/Violin Sustain.sfz');
    expect(violin).toMatchObject({ program: 40, role: 'melodie', confidence: 0.95 });
    const bass = guessGmProgramDetailed('Bass/Electric Bass Finger.sfz');
    expect(bass).toMatchObject({ program: 33, role: 'basse' });
    const unknown = guessGmProgramDetailed('Divers/Session A.sfz');
    expect(unknown.confidence).toBeLessThan(0.4);
    expect(unknown.reason).toContain('non reconnu');
  });

  it('kit reconnu au contenu même sans mot-clé', () => {
    const zones = Array.from({ length: 12 }, (_, i) => ({ lo: 36 + i, hi: 36 + i, root: 36 + i }));
    expect(kitContentConfidence(zones)).toBe(0.7);
    expect(kitContentConfidence([{ lo: 48, hi: 83, root: 60 }])).toBe(0);
  });

  it('samples libres batterie : touches GM, RR, choke hat', () => {
    const mapped = autoMapSamples(
      ['kick_rr1.wav', 'kick_rr2.wav', 'snare_hard.wav', 'hat_closed.wav', 'hat_open.wav', 'clap.wav'],
      'Mon Kit',
    )!;
    expect(mapped.kit).toBe(true);
    expect(mapped.confidence).toBeGreaterThan(0.9);
    expect(mapped.sfzText).toContain('key=36');
    expect(mapped.sfzText).toContain('seq_length=2');
    expect(mapped.sfzText).toContain('off_by=11');
    expect(mapped.sfzText).toContain('key=38');
  });

  it('samples libres mélodiques : notes, couches vl, tessiture', async () => {
    const files = [
      'piano_C3_vl1.wav', 'piano_C3_vl2.wav', 'piano_E3_vl1.wav', 'piano_E3_vl2.wav',
      'piano_G3_vl1.wav', 'piano_G3_vl2.wav', 'piano_C4_vl1.wav', 'piano_C4_vl2.wav',
    ];
    const mapped = autoMapSamples(files, 'Mon Piano')!;
    expect(mapped.kit).toBe(false);
    expect(mapped.program).toBe(0);
    expect(mapped.confidence).toBeGreaterThan(0.8);
    const inst = await parseSfz(mapped.sfzText, { path: mapped.sfzPath });
    expect(inst.zones).toHaveLength(8);
    const c3 = inst.zones.filter((z) => z.root === 48);
    expect(c3.map((z) => [z.velLo, z.velHi])).toEqual([[1, 63], [64, 127]]);
    // tessiture continue sans trou entre racines
    const ranges = [...new Set(inst.zones.map((z) => `${z.lo}-${z.hi}`))];
    expect(ranges.length).toBe(4);
  });

  it('samples inconnus : jouables quand même, confiance basse dite', () => {
    const mapped = autoMapSamples(['aaa.wav', 'bbb.wav'], 'Mystère')!;
    expect(mapped.confidence).toBe(0.35);
    expect(mapped.zones).toBe(2);
    expect(mapped.reason).toContain('chaque sample sur une touche');
  });
});

describe('calibration mesurée', () => {
  it('mesure RMS actif et crête d’un sinus connu', () => {
    const level = measureWavLevel(noteWav(440, 0.5, 0.5, 0))!;
    // sinus amp 0,5 décroissant : crête ≈ -6 dBFS, RMS actif proche
    expect(level.peakDb).toBeGreaterThan(-7.5);
    expect(level.peakDb).toBeLessThan(-5.5);
    expect(level.levelDb).toBeLessThan(level.peakDb);
    expect(level.channels).toBe(2);
    const silence = encodeWav({ sampleRate: SR, channels: [new Float32Array(4096)] });
    expect(measureWavLevel(silence)).toBeNull();
    expect(measureWavLevel(strToU8('pas un wav du tout, vraiment pas'))).toBeNull();
  });

  it('pack calme remonté, pack chaud baissé, bornes et garde-crête', () => {
    const quiet = calibrateFromMeasurements(
      [{ level: { levelDb: -38, peakDb: -30, frames: 1, channels: 1, sampleRate: SR }, volumeDb: 0, velTrack: 1 }],
      CALIBRATION_TARGETS_DB.melodic, 10, -2,
    )!;
    // cible -21 = -38 + 0 - 2 + delta + facteur(-6,2) => delta ≈ +25, borné +14
    expect(quiet.deltaDb).toBe(14);
    expect(quiet.bounded).toBe(true);

    const loud = calibrateFromMeasurements(
      [{ level: { levelDb: -8, peakDb: -1, frames: 1, channels: 1, sampleRate: SR }, volumeDb: 12, velTrack: 1 }],
      CALIBRATION_TARGETS_DB.melodic, 10, -2,
    )!;
    expect(loud.deltaDb).toBeLessThan(-10);
    // sortie forte : crête sous le plafond
    const peakOut = -1 + 12 - 2 + loud.deltaDb + referenceFactorDb(1);
    expect(peakOut).toBeLessThanOrEqual(-2.5 + 0.11);

    expect(calibrateFromMeasurements([], -21, 0, -2)).toBeNull();
  });

  it('installation : calibration stockée, appliquée au chargement, rendu au niveau cible', async () => {
    // instrument multi-vélocités volontairement calme (amp 0,18 forte)
    const sfz = `
<global> ampeg_release=1.4
<region> sample=samples/piano soft.wav lokey=48 hikey=71 pitch_keycenter=60 lovel=1 hivel=63
<region> sample=samples/piano loud.wav lokey=48 hikey=71 pitch_keycenter=60 lovel=64 hivel=127`;
    const store = new MemoryPackStore();
    const manifest = await installFilesPack(
      [
        { path: 'Piano Calme.sfz', open: () => chunksOf(strToU8(sfz)) },
        { path: 'samples/piano soft.wav', open: () => chunksOf(noteWav(261.6, 0.07, 1.2, 0.15)) },
        { path: 'samples/piano loud.wav', open: () => chunksOf(noteWav(261.6, 0.18, 1.2, 0.5)) },
      ],
      { ...OPTS, store },
    );
    const preset = manifest.presets[0];
    expect(preset.confidence).toBe(0.95);
    expect(preset.calibration).not.toBeNull();
    expect(preset.calibration!.deltaDb).toBeGreaterThan(3); // pack calme remonté
    expect(manifest.report.calibrated).toBe(1);
    expect(manifest.report.meanConfidence).toBe(0.95);

    const bank = await loadSfzBank(store, manifest);
    const loudZone = bank.presets[0].zones.find((z) => z.velHi === 127)!;
    // gainDb = volume(0) - 2 générique + delta mesuré
    expect(loudZone.gainDb).toBeCloseTo(-2 + preset.calibration!.deltaDb, 5);

    // rendu simulé du chemin playZone à vélocité 100 : non-silence,
    // niveau RMS actif dans la tolérance de la cible
    const bytes = await store.read(bank.samplePaths[loudZone.sample]);
    const decoded = decodeWav(bytes!)!;
    const gain = Math.pow(10, (loudZone.gainDb ?? 0) / 20)
      * 0.7 * Math.pow(100 / 127, 1.5 * (loudZone.velTrack ?? 1));
    const rendered = decoded.channels.map((ch) => Float32Array.from(ch, (x) => x * gain));
    const peak = Math.max(...rendered[0].map(Math.abs));
    expect(peak).toBeGreaterThan(0.01);
    const measured = measureWavLevel(encodeWav({ sampleRate: SR, channels: rendered }))!;
    expect(Math.abs(measured.levelDb - CALIBRATION_TARGETS_DB.melodic)).toBeLessThan(1.5);
  });

  it('import en vrac à plat : samples retrouvés par nom unique', async () => {
    const store = new MemoryPackStore();
    const manifest = await installFilesPack(
      [
        { path: 'Violin Sustain.sfz', open: () => chunksOf(strToU8('<region> sample=samples/strings/violin.wav lokey=48 hikey=83 pitch_keycenter=60')) },
        { path: 'violin.wav', open: () => chunksOf(noteWav(440, 0.3, 0.6)) },
      ],
      { ...OPTS, store },
    );
    expect(manifest.report.playable).toBe(1);
    expect(manifest.presets[0].missing).toBe(0);
    const bank = await loadSfzBank(store, manifest);
    expect(bank.presets[0].zones).toHaveLength(1);
  });

  it('kit au nom obscur installé comme kit (contenu)', async () => {
    const regions = Array.from({ length: 10 }, (_, i) =>
      `<region> sample=s${i}.wav key=${36 + i}`).join('\n');
    const zip = zipSync({
      'Session A.sfz': strToU8(regions),
      ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`s${i}.wav`, noteWav(100 + i * 40, 0.4, 0.2, 0.1)])),
    });
    const store = new MemoryPackStore();
    const manifest = await installZipPack(chunksOf(zip), { ...OPTS, store });
    expect(manifest.presets[0].bank).toBe(128);
    expect(manifest.presets[0].confidence).toBe(0.7);
    expect(manifest.presets[0].mappingReason).toContain('contenu');
  });

  it('verrou manuel : prime, survit réinstallation et recalibration', async () => {
    const files = () => [
      { path: 'Piano.sfz', open: () => chunksOf(strToU8('<region> sample=p.wav lokey=48 hikey=71 pitch_keycenter=60')) },
      { path: 'p.wav', open: () => chunksOf(noteWav(261.6, 0.05, 0.8)) },
    ];
    const store = new MemoryPackStore();
    const first = await installFilesPack(files(), { ...OPTS, store });
    const autoDelta = first.presets[0].calibration!.deltaDb;
    expect(autoDelta).not.toBe(-5);

    const locked = await setPresetManualGain(store, OPTS.packId, 'Piano.sfz', -5);
    expect(locked.presets[0].manualGainDb).toBe(-5);
    let bank = await loadSfzBank(store, locked);
    expect(bank.presets[0].zones[0].gainDb).toBeCloseTo(-2 + -5, 5);

    // réinstallation (reprise) : le verrou survit
    const reinstalled = await installFilesPack(files(), { ...OPTS, store });
    expect(reinstalled.presets[0].manualGainDb).toBe(-5);

    // recalibration : mesure refaite, verrou toujours prioritaire
    const recalibrated = await recalibratePack(store, OPTS.packId);
    expect(recalibrated.presets[0].manualGainDb).toBe(-5);
    expect(recalibrated.presets[0].calibration).not.toBeNull();
    bank = await loadSfzBank(store, recalibrated);
    expect(bank.presets[0].zones[0].gainDb).toBeCloseTo(-7, 5);

    // déverrouillage : retour à l'automatique
    const unlocked = await setPresetManualGain(store, OPTS.packId, 'Piano.sfz', null);
    expect(unlocked.presets[0].manualGainDb).toBeUndefined();
    bank = await loadSfzBank(store, unlocked);
    expect(bank.presets[0].zones[0].gainDb).toBeCloseTo(-2 + unlocked.presets[0].calibration!.deltaDb, 5);
  });
});

describe('agents : enregistré préféré, inconnu sans vol de piano', () => {
  it('finder : sustain sûr > pizzicato, SF3 > inconnu SFZ programme 0', async () => {
    const { banks } = await import('../src/audio/banks');
    const store = new MemoryPackStore();
    const zip = zipSync({
      'Strings/Violin Pizzicato.sfz': strToU8('<region> sample=v.wav lokey=48 hikey=83 pitch_keycenter=60'),
      'Strings/Violin Sustain.sfz': strToU8('<region> sample=v.wav lokey=48 hikey=83 pitch_keycenter=60'),
      'Divers/Session A.sfz': strToU8('<region> sample=v.wav lokey=48 hikey=83 pitch_keycenter=60'),
      'Strings/v.wav': noteWav(440, 0.3, 0.4),
      'Divers/v.wav': noteWav(330, 0.3, 0.4),
    });
    const manifest = await installZipPack(chunksOf(zip), { ...OPTS, packId: 'v4-finder', store });
    const info = banks.registerSfzPack(manifest);
    try {
      const finder = banks.finder();
      expect(finder.program(40)?.preset).toContain('Sustain');
      // pas de SF3 installé : l'inconnu reste le repli programme 0
      expect(finder.program(0)?.preset).toContain('Session A');
      // trouvable par nom dans tous les cas
      expect(finder.find('Session A')?.preset).toContain('Session A');
      const summary = banks.calibrationSummary('v4-finder')!;
      expect(summary.calibrated).toBe(3);
      expect(summary.uncertain).toBe(1);
    } finally {
      await banks.remove(info.id);
    }
  });

  it('résumé d’import en français avec confiance et calibration', () => {
    const text = summarizeImport({
      installed: [{
        bankName: 'VCSL', presets: 120, stored: true, detected: 'banque SFZ détectée dans le zip',
        meanConfidence: 0.92, uncertain: 3, calibrated: 110, unmeasured: 10, missingSamples: 0,
      }],
      errors: ['autre.zip : zip vide ou illisible'],
      ignored: 2,
    });
    expect(text).toContain('120 instruments jouables');
    expect(text).toContain('92 %');
    expect(text).toContain('calibrés par mesure sur 110');
    expect(text).toContain('Échec');
  });
});
