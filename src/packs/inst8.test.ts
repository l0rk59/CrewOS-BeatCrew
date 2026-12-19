// Lot inst8 : audit familles restantes (doux pincé/monde clones,
// grave modal, dynamique inversée par plafond crête, bruit de jeu
// absent), finder anti-rival dur, pack VCSL harpe/clavecin CC0
// vérifié à la source. Mesures avant dans docs/INSTRUMENTS-SUITE-INST8.md.
import { describe, expect, it } from 'vitest';
import { renderModelNote, type InstrumentModel } from '../audio/dsp/instruments';
import { banks, bankInfoOfManifest } from '../audio/banks';
import { guessGmProgram } from '../audio/sfz';
import { CONTENT_PACKS, tierBytes } from './catalog';
import { planAutoDownloads } from './auto';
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
/** Énergie HF (>4 kHz) des 3 premières ms, en dB du signal :
 *  l'attaque de maillet/feutre y vit, avant que le fondamental
 *  masque tout (sur 40 ms elle est noyée sous les modes). */
function hfAttackDb(x: Float32Array): number {
  const sr = 44100;
  const a = Math.exp((-2 * Math.PI * 4000) / sr);
  let y = 0; let prev = 0; let e = 0; let h = 0;
  const n = Math.min(x.length, Math.round(0.003 * sr));
  for (let i = 0; i < n; i++) {
    y = a * (y + x[i] - prev); prev = x[i];
    h += y * y; e += x[i] * x[i];
  }
  return 10 * Math.log10(h / (e || 1e-12));
}

describe('inst8 modélisation : doux et grave dé-clonés', () => {
  it('corrélations douces sous les seuils mesurés (avant : pizz 0,62, kora 0,53, guitare 0,51)', () => {
    expect(meanCorr('pizzicato', 60, 0)).toBeLessThan(0.55);
    expect(meanCorr('kora', 60, 0)).toBeLessThan(0.48);
    expect(meanCorr('guitar', 60, 0)).toBeLessThan(0.48);
    expect(meanCorr('koto', 60, 0)).toBeLessThan(0.45);
    expect(meanCorr('oud', 60, 0)).toBeLessThan(0.42);
    expect(meanCorr('guzheng', 60, 0)).toBeLessThan(0.4);
  }, 120_000);
  it('grave modal et familles restantes (avant : gong 36 0,63, marimba 0,49, gender 0,38)', () => {
    expect(meanCorr('gong', 36, 0.66)).toBeLessThan(0.58);
    expect(meanCorr('marimba', 60, 0.66)).toBeLessThan(0.46);
    expect(meanCorr('gender', 60, 0.66)).toBeLessThan(0.36);
    expect(meanCorr('wurli', 60, 0.66)).toBeLessThan(0.34);
  }, 120_000);
});

describe('inst8 dynamique : plus de couche inversée', () => {
  it('RMS monotone par pas de couche, familles inversées, MIDI 36-84 (avant : -1,4 dB clav aigu)', () => {
    // familles mesurées inversées avant + témoins (audit complet 34
    // familles dans le rapport, test borné pour la CI)
    for (const model of ['epiano', 'musicbox', 'clav', 'guitar', 'bell',
      'qanun', 'kora', 'saron', 'glockenspiel', 'tubular', 'gender',
      'handpan', 'nylon', 'piano', 'marimba', 'pizzicato'] as const) {
      for (const midi of [36, 48, 60, 72, 84]) {
        const rs = [0, 1 / 3, 2 / 3, 1].map((l) =>
          rms(renderModelNote(model, midi, l, 44100, { variant: 0 })));
        for (let i = 1; i < 4; i++) {
          const stepDb = 20 * Math.log10(rs[i] / rs[i - 1]);
          expect(stepDb, `${model} MIDI ${midi} pas ${i}`).toBeGreaterThan(-0.25);
        }
      }
    }
  }, 120_000);
  it('dynamique doux→fort par prise au-dessus du plancher (avant : epiano 2,18 dB min)', () => {
    for (const model of ['epiano', 'bell', 'musicbox', 'nylon', 'handpan', 'gender'] as const) {
      for (let v = 0; v < 4; v++) {
        const dyn = 20 * Math.log10(
          rms(renderModelNote(model, 60, 1, 44100, { variant: v }))
          / rms(renderModelNote(model, 60, 0, 44100, { variant: v })));
        expect(dyn, `${model} prise ${v}`).toBeGreaterThan(2.2);
      }
    }
  }, 120_000);
  it('bruit de jeu présent en doux et en fort (HF des 3 premières ms)', () => {
    for (const model of ['bell', 'celesta', 'marimba', 'gender', 'epiano'] as const) {
      expect(hfAttackDb(renderModelNote(model, 60, 0, 44100, { variant: 0 })),
        `${model} doux`).toBeGreaterThan(-28.5);
      expect(hfAttackDb(renderModelNote(model, 60, 1, 44100, { variant: 0 })),
        `${model} fort`).toBeGreaterThan(-24);
    }
  });
});

describe('inst8 pack VCSL harpe/clavecin CC0 vérifié', () => {
  it('chemins, commit épinglé, taille mesurée, mapping GM explicite', () => {
    const pack = CONTENT_PACKS.find((p) => p.id === 'vcsl-harpe-clavecin')!;
    expect(pack.tier).toBe('essentiel');
    expect(pack.licence).toBe('CC0');
    expect(pack.autoGithub).toEqual({
      repo: 'sgossner/VCSL',
      ref: 'dfcf4a4918771eee884b96ad4493de82ef84daf6',
      pathPrefixes: [
        'Chordophones/Composite Chordophones/Concert Harp',
        'Chordophones/Zithers/Harpsichord, French',
      ],
    });
    expect(pack.sizeBytes).toBe(173_863_203);
    expect(guessGmProgram('Concert Harp.sfz').program).toBe(46);
    expect(guessGmProgram('Harpsichord, French.sfz').program).toBe(6);
  });
  it('plan auto : après le Salamander en Monde, dès l’Essentiel, paliers honnêtes', () => {
    const essentiel = planAutoDownloads({
      tier: 'essentiel', installedPackIds: new Set(), readyModelIds: new Set(),
      qwenRunnable: false, e5Runnable: false,
    }).map((i) => i.id);
    expect(essentiel).toContain('vcsl-harpe-clavecin');
    const monde = planAutoDownloads({
      tier: 'monde', installedPackIds: new Set(), readyModelIds: new Set(),
      qwenRunnable: false, e5Runnable: false,
    }).map((i) => i.id);
    expect(monde.indexOf('salamander-grand-piano'))
      .toBeLessThan(monde.indexOf('vcsl-harpe-clavecin'));
    expect(tierBytes('essentiel')).toBeGreaterThan(650e6);
    expect(tierBytes('essentiel')).toBeLessThan(740e6);
    // complet : le sous-ensemble n'est pas recompté dans VCSL
    expect(tierBytes('complet')).toBeLessThan(14.85e9);
  });
});

describe('inst8 finder anti-rival dur', () => {
  const manifest = (packId: string, presets: Array<[string, number]>): PackManifest => ({
    version: 1, packId, name: packId, licence: 'CC0', attribution: 'test', source: 'test',
    installedAt: 0, totalBytes: 1, dataDir: packId, files: [],
    presets: presets.map(([name, program]) => ({
      name, bank: 1, program, path: `${name}.sfz`, zones: 200, missing: 0,
      articulation: 0, confidence: 0.95, calibration: null,
      keyCoverage: { lo: 24, hi: 96, covered: 73, density: 1 },
    })),
    report: { sfzFiles: presets.length, playable: presets.length, missingSamples: 0, ignoredOpcodes: {} },
  });
  it('une rivale seule ne répond pas ; la bonne famille deuxième candidate gagne', () => {
    const packs = [
      manifest('rivales', [['Balafon', 12], ['Banjo', 105], ['Harpsichord Clone', 46], ['Saxcordion', 21]]),
      manifest('bonnes', [['Oud', 105], ['Concert Harp', 46], ['Harpsichord, French', 6]]),
    ];
    const lib = banks as unknown as {
      infos: unknown[]; manifests: Map<string, PackManifest>;
    };
    const savedInfos = lib.infos;
    const savedManifests = lib.manifests;
    try {
      lib.infos = packs.map(bankInfoOfManifest);
      lib.manifests = new Map(packs.map((m) => [`sfz-${m.packId}`, m]));
      const finder = banks.finder();
      // balafon seul au programme 12 : pas de marimba enregistré,
      // synthèse/SF3 plutôt que le mauvais instrument
      expect(finder.program(12, ['marimba'])).toBeNull();
      // banjo mieux échantillonné mais rivale : l'oud gagne
      expect(finder.program(105, ['oud'])?.name).toContain('Oud');
      // « harpsichord » contient « harp » : il ne répond pas à la harpe
      expect(finder.program(46, ['harp'])?.name).toContain('Concert Harp');
      expect(finder.program(6, ['harpsichord'])?.name).toContain('Harpsichord');
      // « saxcordion » contient « accordion » : pas un accordéon
      expect(finder.program(21, ['accordion'])).toBeNull();
      // choix manuel toujours possible par nom
      expect(finder.find('Balafon')?.name).toContain('Balafon');
    } finally {
      lib.infos = savedInfos;
      lib.manifests = savedManifests;
    }
  });
});
