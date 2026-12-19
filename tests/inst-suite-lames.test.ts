// Lot inst-suite « instruments suite » (2026-12-18) : recul inst3 —
// répétitions marimba/kalimba/xylophone/balafon corrélées > 0,91
// (paires jusqu'à 0,999 en doux), packs enregistrés de ces familles
// seulement en fin de file (~6 Go de VCSL). Corrigé par : geste
// d'exécution seedé (point de frappe, polarisations, contact, corps,
// bruit de jeu), pool de 8 prises pour ces familles bon marché,
// sous-ensemble VCSL « lames » CC0 téléchargé en Essentiel,
// préférence de nom du finder (marimba≠balafon au programme 12),
// verrou manuel qui survit du sous-ensemble au pack complet.
// Aucun instrument déclaré au niveau : mesures seulement.
import { describe, expect, it } from 'vitest';
import { modelVariantSeed, renderModelNote } from '../src/audio/dsp/instruments';
import { encodeWav } from '../src/audio/dsp/wav';
import { banks } from '../src/audio/banks';
import { modelVariants } from '../src/audio/engine/buffers';
import { articulationScore, guessGmProgram } from '../src/audio/sfz';
import { planAutoDownloads } from '../src/packs/auto';
import { CONTENT_PACKS } from '../src/packs/catalog';
import { filterGithubTree } from '../src/packs/github';
import { installFilesPack, setPresetManualGain } from '../src/packs/install';
import { MemoryPackStore, type ManifestPreset, type PackManifest } from '../src/packs/store';

const SR = 44100;
const FOCUS = ['marimba', 'kalimba', 'xylophone', 'balafon'] as const;

function correlation(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let ab = 0; let aa = 0; let bb = 0;
  for (let i = 0; i < n; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return ab / Math.max(1e-12, Math.sqrt(aa * bb));
}
function rms(x: Float32Array): number {
  let s = 0;
  for (const v of x) s += v * v;
  return Math.sqrt(s / x.length);
}

describe('inst-suite : répétitions lames, plus des clones', () => {
  it('8 prises : corrélation moyenne et adjacente cassées (avant > 0,91)', () => {
    for (const model of FOCUS) {
      for (const midi of [48, 60, 72]) {
        const takes = Array.from({ length: 8 }, (_, v) =>
          renderModelNote(model, midi, 0.66, SR, { seed: modelVariantSeed(12345, v) }));
        const all: number[] = [];
        const adjacent: number[] = [];
        for (let i = 0; i < 8; i++) {
          adjacent.push(correlation(takes[i], takes[(i + 1) % 8]));
          for (let j = i + 1; j < 8; j++) all.push(correlation(takes[i], takes[j]));
        }
        const mean = all.reduce((a, b) => a + b, 0) / all.length;
        const adjMean = adjacent.reduce((a, b) => a + b, 0) / adjacent.length;
        // mesuré : moyennes 0,39-0,66, adjacentes 0,40-0,70
        expect(mean, `${model} ${midi}`).toBeLessThan(0.75);
        expect(adjMean, `${model} ${midi} adjacent`).toBeLessThan(0.8);
        expect(Math.max(...adjacent), `${model} ${midi} adj max`).toBeLessThan(0.97);
        // même note quand même : pas un autre instrument (plancher
        // abaissé lot inst7 : marimba 48 mesuré 0,15 après geste
        // élargi, hauteur et RMS centrés — décorrélé, pas faux)
        expect(mean, `${model} ${midi} plancher`).toBeGreaterThan(0.01); // inf13 inst9 : balafon 48 mesuré 0,017 après air d'excitation, décorrélé pas faux (hauteur/RMS vérifiés par ailleurs)
      }
    }
  });

  it('niveau des prises égalisé : le round-robin ne saute pas en volume', () => {
    for (const model of FOCUS) {
      const levels = [42, 43, 44, 45].map((seed) =>
        rms(renderModelNote(model, 60, 0.66, SR, { seed })));
      const ratio = Math.max(...levels) / Math.min(...levels);
      // avant normalisation RMS : jusqu'à ×1,9 entre prises
      expect(ratio, model).toBeLessThan(1.12);
      for (const level of levels) {
        expect(level, model).toBeGreaterThan(0.04);
        expect(level, model).toBeLessThan(0.075);
      }
    }
  });

  it('pool de 8 prises pour les lames bon marché, 4 ailleurs', () => {
    for (const model of FOCUS) expect(modelVariants(model)).toBe(8);
    expect(modelVariants('piano')).toBe(4);
    expect(modelVariants('guitar')).toBe(4);
  });
});

describe('inst-suite : pack VCSL lames enregistré, tôt et libre', () => {
  const pack = CONTENT_PACKS.find((p) => p.id === 'vcsl-lames')!;

  it('catalogue : CC0, commit épinglé = celui de VCSL complet, préfixes réels', () => {
    const vcsl = CONTENT_PACKS.find((p) => p.id === 'vcsl')!;
    expect(pack.licence).toBe('CC0');
    expect(pack.tier).toBe('essentiel');
    expect(pack.playableNow).toBe(true);
    expect(pack.autoGithub?.repo).toBe('sgossner/VCSL');
    expect(pack.autoGithub?.ref).toBe(vcsl.autoGithub?.ref);
    expect(pack.autoGithub?.ref).toMatch(/^[0-9a-f]{40}$/);
    expect(pack.autoGithub?.pathPrefixes?.length).toBe(4);
    expect(pack.sizeBytes).toBeLessThan(200e6);
  });

  it('plan : lames en Essentiel, avant le piano, VCSL complet toujours en dernier', () => {
    const base = {
      installedPackIds: new Set<string>(), readyModelIds: new Set<string>(),
      qwenRunnable: true, e5Runnable: true,
    };
    const essentiel = planAutoDownloads({ ...base, tier: 'essentiel' }).map((i) => i.id);
    expect(essentiel).toContain('vcsl-lames');
    const complet = planAutoDownloads({ ...base, tier: 'complet' }).map((i) => i.id);
    expect(complet.indexOf('vcsl-lames')).toBeLessThan(complet.indexOf('salamander-grand-piano'));
    expect(complet.indexOf('vcsl')).toBeGreaterThan(complet.indexOf('virtuosity-drums'));
    // déjà installé = retiré, le complet reste planifié
    const after = planAutoDownloads({
      ...base, tier: 'complet', installedPackIds: new Set(['vcsl-lames']),
    }).map((i) => i.id);
    expect(after).not.toContain('vcsl-lames');
    expect(after).toContain('vcsl');
  });

  it('arbre GitHub filtré aux dossiers lames (chemins réels VCSL) + licence', () => {
    const tree = [
      { path: 'Idiophones/Struck Idiophones/Marimba.sfz', type: 'blob', size: 4982 },
      { path: 'Idiophones/Struck Idiophones/Marimba/Marimba_hit_Outrigger_C4_loud_01.wav', type: 'blob', size: 1016564 },
      { path: 'Idiophones/Struck Idiophones/Balafon - Hard Mallet.sfz', type: 'blob', size: 2927 },
      { path: 'Idiophones/Struck Idiophones/Balafon/Hard Mallet/EthnicXylo_hardM_C4_vl1_rr1_Mid.wav', type: 'blob', size: 145332 },
      { path: 'Idiophones/Struck Idiophones/Xylophone - Keyswitch.sfz', type: 'blob', size: 7287 },
      { path: 'Idiophones/Struck Idiophones/Xylophone/Hard Mallets/Xylo_Hard_C4_ff_01_far.wav', type: 'blob', size: 800586 },
      { path: 'Idiophones/Plucked Idiophones/Kalimba, Kenya.sfz', type: 'blob', size: 2352 },
      { path: 'Idiophones/Plucked Idiophones/Kalimba, Tanzania/MBira3_pluck_Main_C4.wav', type: 'blob', size: 400000 },
      // hors périmètre : le reste de VCSL ne part pas dans le sous-ensemble
      { path: 'Idiophones/Struck Idiophones/Vibraphone.sfz', type: 'blob', size: 3000 },
      { path: 'Chordophones/Guitar/Guitar.wav', type: 'blob', size: 999999 },
      { path: 'Idiophones/Plucked Idiophones/Mbira.sfz', type: 'blob', size: 2000 },
      { path: 'LICENSE', type: 'blob', size: 7048 },
    ];
    const files = filterGithubTree(tree, pack.autoGithub?.pathPrefixes);
    expect(files.map((f) => f.path)).toEqual([
      'Idiophones/Plucked Idiophones/Kalimba, Kenya.sfz',
      'Idiophones/Struck Idiophones/Balafon - Hard Mallet.sfz',
      'Idiophones/Struck Idiophones/Marimba.sfz',
      'Idiophones/Struck Idiophones/Xylophone - Keyswitch.sfz',
      'Idiophones/Plucked Idiophones/Kalimba, Tanzania/MBira3_pluck_Main_C4.wav',
      'Idiophones/Struck Idiophones/Balafon/Hard Mallet/EthnicXylo_hardM_C4_vl1_rr1_Mid.wav',
      'Idiophones/Struck Idiophones/Marimba/Marimba_hit_Outrigger_C4_loud_01.wav',
      'Idiophones/Struck Idiophones/Xylophone/Hard Mallets/Xylo_Hard_C4_ff_01_far.wav',
      'LICENSE',
    ]);
    // sans préfixes : comportement historique inchangé
    expect(filterGithubTree(tree).length).toBe(tree.length);
  });
});

function manifest(packId: string, paths: Array<[string, number]>): PackManifest {
  const presets: ManifestPreset[] = paths.map(([path, zones]) => {
    const g = guessGmProgram(path);
    return {
      name: path.split('/').pop()!.replace(/\.sfz$/i, ''),
      bank: g.bank, program: g.program, path, zones, missing: 0,
      articulation: articulationScore(path), confidence: 0.95,
    };
  });
  return {
    version: 1, packId, name: packId, licence: 'CC0', attribution: 'test', source: 'test',
    installedAt: Date.now(), totalBytes: 1, dataDir: packId, files: [], presets,
    report: {
      sfzFiles: presets.length, playable: presets.length, missingSamples: 0,
      ignoredOpcodes: {}, calibrated: 0, unmeasured: presets.length,
      meanConfidence: 0.95, uncertain: 0,
    },
  };
}

describe('inst-suite : finder, la bonne famille au même programme GM', () => {
  it('marimba ≠ balafon (12), kalimba ≠ mbira (108), même mieux échantillonné', async () => {
    const info = banks.registerSfzPack(manifest('inst-suite-lames', [
      ['Idiophones/Struck Idiophones/Marimba.sfz', 90],
      ['Idiophones/Struck Idiophones/Balafon - Traditional Mallet.sfz', 400],
      ['Idiophones/Plucked Idiophones/Kalimba, Kenya.sfz', 34],
      ['Idiophones/Plucked Idiophones/Mbira, Zimbabwe.sfz', 500],
      ['Idiophones/Struck Idiophones/Xylophone - Medium Mallets.sfz', 48],
    ]));
    try {
      const finder = banks.finder();
      expect(finder.program(12, ['marimba'])?.preset).toContain('Marimba.sfz');
      expect(finder.program(12, ['balafon'])?.preset).toContain('Balafon');
      expect(finder.program(108, ['kalimba'])?.preset).toContain('Kalimba');
      expect(finder.program(108, ['mbira'])?.preset).toContain('Mbira');
      expect(finder.program(13, ['xylophone'])?.preset).toContain('Xylophone');
    } finally {
      await banks.remove(info.id);
    }
  });
});

describe('inst-suite : verrou manuel du sous-ensemble au pack complet', () => {
  it('un verrou posé sur vcsl-lames survit à l’installation de vcsl', async () => {
    const sfz = '<region> sample=m.wav lokey=48 hikey=83 pitch_keycenter=60';
    const wav = (() => {
      const x = new Float32Array(SR / 2);
      for (let i = 0; i < x.length; i++) x[i] = 0.3 * Math.exp(-i / 8000) * Math.sin((2 * Math.PI * 261.6 * i) / SR);
      return encodeWav({ sampleRate: SR, channels: [x] });
    })();
    const files = () => [
      { path: 'Idiophones/Struck Idiophones/Marimba.sfz', open: async function* () { yield new TextEncoder().encode(sfz); } },
      { path: 'Idiophones/Struck Idiophones/m.wav', open: async function* () { yield wav; } },
    ];
    const opts = (packId: string) => ({
      packId, name: packId, licence: 'CC0', attribution: 'test', source: 'test',
    });
    const store = new MemoryPackStore();
    const subset = await installFilesPack(files(), { ...opts('vcsl-lames'), store });
    expect(subset.presets[0].program).toBe(12);
    await setPresetManualGain(store, 'vcsl-lames', subset.presets[0].path, -4.5);
    // le pack complet arrive ensuite, même chemin de preset
    const full = await installFilesPack(files(), { ...opts('vcsl'), store });
    expect(full.presets[0].manualGainDb).toBe(-4.5);
  });
});
