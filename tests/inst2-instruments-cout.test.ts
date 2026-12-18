// Lot inst2 « instruments suite + coût rendu » (2026-12-17) :
// régressions mesurées du diagnostic — inversions doux/fort (RMS,
// centroïde), buzz mirliton constant, gong insensible à la vélocité,
// warm priorisé/budgété, soutenus trimés, packs CC0 vérifiés + hint GM.
import { describe, expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import { renderModelNote } from '../src/audio/dsp/instruments';
import { renderBowedString, renderWind } from '../src/audio/dsp/realistic';
import { encodeWav } from '../src/audio/dsp/wav';
import { articulationScore, guessGmProgram } from '../src/audio/sfz';
import { sustainedSamples, warmInstruments, warmRemaining } from '../src/audio/engine/buffers';
import { makeSynthTrack, newProject } from '../src/core/project';
import { KARORYFER_AUTO_KITS, planAutoDownloads } from '../src/packs/auto';
import { MemoryPackStore } from '../src/packs/store';
import { installFilesPack } from '../src/packs/install';

const SR = 44100;
const rmsDb = (x: Float32Array) => {
  let a = 0;
  for (const v of x) a += v * v;
  return 20 * Math.log10(Math.sqrt(a / x.length) + 1e-12);
};
function centroid(x: Float32Array, startMs: number): number {
  const N = 4096;
  const s = Math.min(x.length - N, Math.round((startMs / 1000) * SR));
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[i] = x[s + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let cwr = 1;
      let cwi = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j];
        const ui = im[i + j];
        const vr = re[i + j + len / 2] * cwr - im[i + j + len / 2] * cwi;
        const vi = re[i + j + len / 2] * cwi + im[i + j + len / 2] * cwr;
        re[i + j] = ur + vr; im[i + j] = ui + vi;
        re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
  let num = 0;
  let den = 0;
  for (let k = 1; k < N / 2; k++) {
    const m = Math.hypot(re[k], im[k]);
    num += m * ((k * SR) / N);
    den += m;
  }
  return den ? num / den : 0;
}

describe('inst2 : dynamique et timbres mesurés', () => {
  it('RMS doux < fort (inversion corrigée : piano, epiano, bell, harp)', () => {
    for (const m of ['piano', 'epiano', 'bell', 'harp'] as const) {
      const soft = renderModelNote(m, 60, 0.33, SR, { seed: 42 });
      const hard = renderModelNote(m, 60, 1, SR, { seed: 42 });
      expect(rmsDb(hard), m).toBeGreaterThan(rmsDb(soft));
    }
  });

  it('balafon/mbira : le buzz meurt avant la lame et croît avec la frappe', () => {
    for (const m of ['balafon', 'mbira'] as const) {
      const soft = renderModelNote(m, 60, 0.33, SR, { seed: 42 });
      const hard = renderModelNote(m, 60, 1, SR, { seed: 42 });
      // avant : centroïde ~3100-3300 Hz doux comme fort, encore à 400 ms
      expect(centroid(hard, 50), m).toBeGreaterThan(centroid(soft, 50) * 1.1);
      expect(centroid(hard, 400), m).toBeLessThan(centroid(hard, 50) * 0.75);
    }
  });

  it('gong : le fort ouvre le spectre (avant centroïde identique)', () => {
    const soft = renderModelNote('gong', 48, 0.33, SR, { seed: 42 });
    const hard = renderModelNote('gong', 48, 1, SR, { seed: 42 });
    expect(centroid(hard, 400)).toBeGreaterThan(centroid(soft, 400) * 1.2);
  });

  it('soutenus physiques : doux plus sombre que fort (vents + archet)', () => {
    const cases: Array<[string, (v: number) => Float32Array]> = [
      ['flute', (v) => renderWind(60, 'flute', { seconds: 1.2, velocity: v, seed: 42, vibrato: 0.65 })],
      ['clarinet', (v) => renderWind(60, 'clarinet', { seconds: 1.2, velocity: v, seed: 42, vibrato: 0.65 })],
      ['brass', (v) => renderWind(60, 'brass', { seconds: 1.2, velocity: v, seed: 42, vibrato: 0.65 })],
      ['sax', (v) => renderWind(60, 'sax', { seconds: 1.2, velocity: v, seed: 42, vibrato: 0.65 })],
      ['bowed', (v) => renderBowedString(60, { seconds: 1.2, velocity: v, seed: 42, vibrato: 0.75, bowPressure: 0.42 + v * 0.32, body: 0.55 })],
    ];
    for (const [name, fn] of cases) {
      expect(centroid(fn(0.9), 400), name).toBeGreaterThan(centroid(fn(0.35), 400));
    }
    // flûte : fondamental dominant, plus de souffle aigu dominant
    const flute = renderWind(60, 'flute', { seconds: 1.2, velocity: 0.35, seed: 42, vibrato: 0.65 });
    expect(centroid(flute, 400)).toBeLessThan(1200);
  });
});

describe('inst2 : coût rendu', () => {
  it('soutenu trimé à la boucle (mémoire), boucle intacte', () => {
    const d = sustainedSamples('flute', 63, 0.65, 777);
    expect(d.data.length).toBeLessThanOrEqual(Math.ceil(d.loopEnd * SR) + 1);
    expect(d.data.length).toBeLessThan(4.2 * SR * 0.85);
    expect(d.loopEnd).toBeGreaterThan(d.loopStart + 1.5);
  });

  it('warm priorisé : prises 0 d’abord, reste budgété, rien perdu', () => {
    const project = newProject('warm-inst2');
    const piano = makeSynthTrack('chords', 'piano', 'Piano');
    project.tracks = [piano];
    // racines/layers uniques pour ne pas dépendre du cache des autres tests
    project.patterns[0].notes = {
      [piano.id]: [
        { step: 0, len: 4, pitch: 41, vel: 0.9 },
        { step: 4, len: 4, pitch: 44, vel: 0.9 },
        { step: 8, len: 4, pitch: 47, vel: 0.9 },
      ],
    };
    const before = warmRemaining(project);
    expect(before).toBe(12); // 3 notes × 4 prises
    const essential = warmInstruments(project, Number.POSITIVE_INFINITY, 0);
    expect(essential).toBe(3); // premières prises seulement
    expect(warmRemaining(project)).toBe(9);
    const sliced = warmInstruments(project, 0); // budget nul : 1 buffer max
    expect(sliced).toBe(1);
    warmInstruments(project);
    expect(warmRemaining(project)).toBe(0);
    expect(warmInstruments(project)).toBe(0);
  });
});

describe('inst2 : packs enregistrés vérifiés + mapping', () => {
  it('nouveaux kits CC0 épinglés par commit, hint GM présent', () => {
    const ids = ['karoryfer-bigcat-cello', 'karoryfer-weresax', 'karoryfer-emilyguitar',
      'karoryfer-bear-sax', 'karoryfer-sneakybass', 'dsmolken-double-bass',
      'karoryfer-war-tuba', 'virtuosity-drums'];
    for (const id of ids) {
      const kit = KARORYFER_AUTO_KITS.find((k) => k.id === id)!;
      expect(kit, id).toBeTruthy();
      expect(kit.licence).toBe('CC0');
      expect(kit.autoGithub!.ref).toMatch(/^[0-9a-f]{40}$/);
      expect(kit.sizeBytes).toBeGreaterThan(50_000_000);
      expect(kit.gmHint, id).toBeTruthy();
      expect(kit.playableNow).toBe(true);
    }
  });

  it('plan : cœur Monde avant e5, compléments avant VCSL', () => {
    const plan = planAutoDownloads({
      tier: 'complet', installedPackIds: new Set(), readyModelIds: new Set(),
      qwenRunnable: false, e5Runnable: true,
    }).map((i) => i.id);
    expect(plan.indexOf('karoryfer-bigcat-cello')).toBeLessThan(plan.indexOf('e5-small'));
    expect(plan.indexOf('karoryfer-weresax')).toBeLessThan(plan.indexOf('e5-small'));
    expect(plan.indexOf('virtuosity-drums')).toBeLessThan(plan.indexOf('vcsl'));
    expect(plan).not.toContain('vsco2-ce');
  });

  it('mapping : noms réels des packs vérifiés', () => {
    expect(guessGmProgram('Programs/saxcordion.sfz').program).toBe(21);
    expect(guessGmProgram('Programs/vc_arco_eight_map.sfz').program).toBe(42);
    expect(guessGmProgram('emily_clean.sfz').program).toBe(27);
    expect(guessGmProgram('d_smolken_rubner_bass_pizz.sfz').program).toBe(32);
    expect(guessGmProgram('Programs/01-sneakybass_pluck.sfz').program).toBe(32);
    // presets bonus démotionnés : jamais devant le vrai instrument
    expect(articulationScore('Programs/6-bearborg.sfz')).toBeGreaterThanOrEqual(60);
    expect(articulationScore('Programs/alto_map_wind_noise.sfz')).toBeGreaterThanOrEqual(60);
    expect(articulationScore('Programs/05-sneakybass_fingering_noise.sfz')).toBeGreaterThanOrEqual(60);
    expect(articulationScore('Programs/1-solo-mono.sfz')).toBeLessThan(60);
  });

  it('hint GM appliqué aux presets au nom muet, pas aux bruits', async () => {
    const sr = 44100;
    const tone = new Float32Array(sr / 4);
    for (let i = 0; i < tone.length; i++) tone[i] = Math.sin((2 * Math.PI * 220 * i) / sr) * 0.4;
    const wav = encodeWav({ sampleRate: sr, channels: [tone] });
    async function* chunks(bytes: Uint8Array) { yield bytes; }
    const files = [
      { path: 'Programs/1-solo-mono.sfz', open: () => chunks(strToU8('<region> sample=a.wav lokey=36 hikey=84 pitch_keycenter=60')) },
      { path: 'Programs/5-bearcussion.sfz', open: () => chunks(strToU8('<region> sample=a.wav lokey=36 hikey=84 pitch_keycenter=60')) },
      { path: 'Programs/a.wav', open: () => chunks(wav) },
    ];
    const manifest = await installFilesPack(files, {
      store: new MemoryPackStore(), packId: 'bear-test', name: 'Bear test',
      licence: 'CC0', attribution: 'test', source: 'test',
      gmHint: { program: 65, label: 'saxophone baryton Bear Sax' },
    });
    const solo = manifest.presets.find((p) => p.path.includes('solo'))!;
    expect(solo.program).toBe(65);
    expect(solo.confidence).toBe(0.85);
    expect(solo.mappingReason).toContain('catalogue vérifié');
    const noise = manifest.presets.find((p) => p.path.includes('bearcussion'))!;
    expect(noise.program).not.toBe(65);
    expect(noise.articulation).toBeGreaterThanOrEqual(60);
  });
});
