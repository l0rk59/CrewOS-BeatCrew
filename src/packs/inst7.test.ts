// Lot inst7 : familles les plus clones restantes dé-clonées
// (piano 0,66→0,20, marimba 0,61→0,43, ngoni 0,60→0,07, sitar
// 0,51→0,06, pizzicato doux 0,92→0,62 mesurés), packs FreePats
// CC0 vérifiés à la source (piano droit KW, accordéon HN),
// Black and Blue Basses mesuré, finder strict sur la couverture
// clavier (hang troué / basse étroite jamais choisis en auto).
import { describe, expect, it } from 'vitest';
import { renderModelNote, type InstrumentModel } from '../audio/dsp/instruments';
import { banks, bankInfoOfManifest } from '../audio/banks';
import { CONTENT_PACKS, tierBytes } from './catalog';
import { KARORYFER_AUTO_KITS, planAutoDownloads } from './auto';
import { keyCoverageOf } from './install';
import type { PackManifest } from './store';

function corr(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let ab = 0; let aa = 0; let bb = 0;
  for (let i = 0; i < n; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return ab / Math.sqrt(aa * bb || 1);
}
function meanCorr(model: InstrumentModel, midi: number, layer: number): number {
  const takes = Array.from({ length: 8 }, (_, v) =>
    renderModelNote(model, midi, layer, 44100, { variant: v }));
  let sum = 0; let count = 0;
  for (let i = 0; i < 8; i++) {
    for (let j = i + 1; j < 8; j++) { sum += corr(takes[i], takes[j]); count++; }
  }
  return sum / count;
}
const rms = (x: Float32Array) =>
  Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
function rmsRatio(model: InstrumentModel, midi: number, layer: number): number {
  const values = Array.from({ length: 8 }, (_, v) =>
    rms(renderModelNote(model, midi, layer, 44100, { variant: v })));
  return Math.max(...values) / Math.min(...values);
}

describe('inst7 modélisation : plus de famille clone', () => {
  it('corrélations moyennes entre prises sous les seuils mesurés', () => {
    // seuils = mesures du lot + marge ; avant : piano 0,66,
    // marimba 0,61, ngoni 0,60, sitar 0,51, nylon 0,50 (MIDI 60/0,66)
    expect(meanCorr('piano', 60, 0.66)).toBeLessThan(0.35);
    expect(meanCorr('marimba', 60, 0.66)).toBeLessThan(0.55);
    expect(meanCorr('ngoni', 60, 0.66)).toBeLessThan(0.25);
    expect(meanCorr('sitar', 60, 0.66)).toBeLessThan(0.25);
    expect(meanCorr('tanpura', 60, 0.66)).toBeLessThan(0.3);
    expect(meanCorr('nylon', 60, 0.66)).toBeLessThan(0.35);
    expect(meanCorr('pizzicato', 60, 0.66)).toBeLessThan(0.45);
  });
  it('doux dé-cloné : le triangle déterministe ne verrouille plus', () => {
    // avant (couche 0) : pizzicato 0,92, ngoni 0,83, nylon 0,73, piano 0,72
    expect(meanCorr('pizzicato', 60, 0)).toBeLessThan(0.75);
    expect(meanCorr('ngoni', 60, 0)).toBeLessThan(0.35);
    expect(meanCorr('nylon', 60, 0)).toBeLessThan(0.55);
    expect(meanCorr('piano', 60, 0)).toBeLessThan(0.35);
  });
  it('niveaux entre prises stables, dynamique douce→forte conservée', () => {
    expect(rmsRatio('piano', 60, 0.66)).toBeLessThan(1.12);
    expect(rmsRatio('handpan', 60, 1)).toBeLessThan(1.15);
    expect(rmsRatio('vibraphone', 60, 1)).toBeLessThan(1.12);
    for (const model of ['piano', 'ngoni', 'sitar', 'marimba'] as const) {
      const soft = rms(renderModelNote(model, 60, 0, 44100, { variant: 0 }));
      const hard = rms(renderModelNote(model, 60, 1, 44100, { variant: 0 }));
      const dynDb = 20 * Math.log10(hard / soft);
      expect(dynDb).toBeGreaterThan(2.4);
      expect(dynDb).toBeLessThan(6.5);
    }
  });
});

describe('inst7 packs FreePats CC0 vérifiés', () => {
  it('piano droit KW et accordéon HN épinglés, tailles mesurées', () => {
    const upright = CONTENT_PACKS.find((p) => p.id === 'freepats-upright-piano-kw')!;
    expect(upright.tier).toBe('essentiel');
    expect(upright.licence).toBe('CC0');
    expect(upright.sizeBytes).toBe(32_878_894);
    expect(upright.sizeApprox).toBe(false);
    expect(upright.autoGithub).toEqual({
      repo: 'freepats/upright-piano-KW',
      ref: '570f6c60ed2eff67accad3b85d5b452e57a3ad28',
    });
    const accordion = CONTENT_PACKS.find((p) => p.id === 'freepats-button-accordion-hn')!;
    expect(accordion.tier).toBe('essentiel');
    expect(accordion.sizeBytes).toBe(4_470_533);
    expect(accordion.sizeApprox).toBe(false);
    expect(accordion.autoGithub?.ref).toBe('d70d16456fd99305d1c24c612b205ab38846eb0f');
  });
  it('plan auto : accordéon tôt, piano droit avant Salamander, zéro geste', () => {
    const plan = planAutoDownloads({
      tier: 'essentiel', installedPackIds: new Set(), readyModelIds: new Set(),
      qwenRunnable: false, e5Runnable: false,
    }).map((i) => i.id);
    expect(plan).toContain('freepats-button-accordion-hn');
    expect(plan).toContain('freepats-upright-piano-kw');
    expect(plan.indexOf('freepats-button-accordion-hn'))
      .toBeLessThan(plan.indexOf('greg-sullivan-epianos'));
    const monde = planAutoDownloads({
      tier: 'monde', installedPackIds: new Set(), readyModelIds: new Set(),
      qwenRunnable: false, e5Runnable: false,
    }).map((i) => i.id);
    expect(monde.indexOf('freepats-upright-piano-kw'))
      .toBeLessThan(monde.indexOf('salamander-grand-piano'));
  });
  it('Black and Blue Basses mesuré, paliers honnêtes', () => {
    const kit = KARORYFER_AUTO_KITS.find((k) => k.id === 'karoryfer-black-and-blue-basses')!;
    expect(kit.sizeBytes).toBe(1_124_158_166);
    expect(kit.sizeApprox).toBe(false);
    expect(tierBytes('essentiel')).toBeGreaterThan(650e6); // +harpe/clavecin lot inst8
    expect(tierBytes('essentiel')).toBeLessThan(740e6);
    expect(tierBytes('complet')).toBeLessThan(14.85e9);
    expect(tierBytes('complet')).toBeGreaterThan(14e9);
  });
});

describe('inst7 finder strict : couverture clavier', () => {
  it('keyCoverageOf mesure densité et étendue', () => {
    // hang ré mineur : 10 touches trouées 57-74
    const hang = keyCoverageOf([57, 60, 62, 64, 65, 67, 69, 70, 72, 74]
      .map((k) => ({ lo: k, hi: k })))!;
    expect(hang.covered).toBe(10);
    expect(hang.density).toBeLessThan(0.8);
    const piano = keyCoverageOf([{ lo: 21, hi: 108 }])!;
    expect(piano.density).toBe(1);
    expect(keyCoverageOf([])).toBeUndefined();
  });
  it('un preset troué ou étroit ne répond pas en automatique, reste trouvable par nom', () => {
    const manifest = (packId: string, name: string, program: number,
      cov: { lo: number; hi: number; covered: number; density: number }): PackManifest => ({
      version: 1, packId, name, licence: 'CC0', attribution: 'test', source: 'test',
      installedAt: 0, totalBytes: 1, dataDir: packId, files: [],
      presets: [{
        name, bank: 1, program, path: `${name}.sfz`, zones: 50, missing: 0,
        articulation: 0, confidence: 0.95, keyCoverage: cov, calibration: null,
      }],
      report: { sfzFiles: 1, playable: 1, missingSamples: 0, ignoredOpcodes: {} },
    });
    const hang = manifest('hang-test', 'Hang D minor', 114,
      { lo: 57, hi: 74, covered: 10, density: 10 / 18 });
    const narrowBass = manifest('bass-test', 'Finger Bass YR', 33,
      { lo: 26, hi: 45, covered: 20, density: 1 });
    const upright = manifest('upright-test', 'Upright Piano KW', 0,
      { lo: 21, hi: 108, covered: 88, density: 1 });
    const lib = banks as unknown as {
      infos: unknown[]; manifests: Map<string, PackManifest>;
    };
    const savedInfos = lib.infos;
    const savedManifests = lib.manifests;
    try {
      lib.infos = [hang, narrowBass, upright].map(bankInfoOfManifest);
      lib.manifests = new Map([hang, narrowBass, upright]
        .map((m) => [`sfz-${m.packId}`, m]));
      const finder = banks.finder();
      expect(finder.program(114, ['handpan', 'hang'])).toBeNull();
      expect(finder.program(33)).toBeNull();
      expect(finder.program(0, ['piano'])?.name).toContain('Upright Piano');
      // choix manuel toujours possible par nom exact
      expect(finder.find('Hang D minor')?.name).toContain('Hang');
    } finally {
      lib.infos = savedInfos;
      lib.manifests = savedManifests;
    }
  });
});
