// Lot pcfix (captures PC Lorenzo 2026-12-18 12h27-12h29, base ed047a3) :
// - Salamander 100 % « ensuite 18 éléments » inchangé ~1 min : la phase
//   d'installation était jetée par auto.ts, la bannière restait sur
//   « Téléchargement 100 % ». L'étape réelle doit être dite.
// - « Lecture des projets locaux… » persistant : aucune échéance sur la
//   lecture IndexedDB, un open() bloqué pendait pour toujours.
// - Pochette barres = placeholder perçu : artwork généré (initiales,
//   titre, fond plein déterministe), jamais noir vide.
// - Packs installés → rendu suivant : doublure/ambiance/remix doivent
//   prendre l'enregistré, étiquette source visible dans le lecteur.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { describeAutoStep } from '../src/packs/auto-state';
import { withDeadline } from '../src/core/util';
import { coverArt } from '../src/ui/views/cover-art';
import { banks } from '../src/audio/banks';
import { remixProject } from '../src/agents/remix';
import type { Project } from '../src/core/types';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('étape honnête pendant la finalisation (100 % téléchargé ≠ fini)', () => {
  it('installation/calibration dites, pas « téléchargement »', () => {
    expect(describeAutoStep({ phase: 'telechargement' }).step).toBe('Téléchargement');
    expect(describeAutoStep({ phase: 'extraction', filesDone: 120, filesTotal: 700 }).step)
      .toContain('Décompression');
    expect(describeAutoStep({ phase: 'extraction', filesDone: 120, filesTotal: 700 }).detail)
      .toContain('120/700');
    expect(describeAutoStep({ phase: 'calibration', current: 'Salamander.sfz' }).step)
      .toContain('calibration');
    expect(describeAutoStep({ phase: 'verification' }).step).toContain('vérification');
    expect(describeAutoStep({ phase: 'installation', current: 'nettoyage du cache' }).detail)
      .toContain('nettoyage');
    expect(describeAutoStep({}).step).toBe('Téléchargement');
  });

  it('auto.ts transmet phase/current à l’état, la bannière affiche l’étape', () => {
    const auto = src('src/packs/auto.ts');
    expect(auto).toContain('describeAutoStep');
    expect(auto).not.toContain('const progress = (p: { received: number; total: number | null })');
    const banner = src('src/unified/AutoDownloadBanner.tsx');
    expect(banner).toContain('state.step');
    // fini = dit (pas installé en silence) : phase done visible
    expect(banner).toContain("'done'");
  });

  it('github/install émettent les phases silencieuses (copie x/y, nettoyage)', () => {
    const gh = src('src/packs/github.ts');
    expect(gh).toContain('filesDone');
    expect(gh).toContain('nettoyage du cache');
    const install = src('src/packs/install.ts');
    // décodage calibration borné : un decodeAudioData qui pend ne doit
    // pas bloquer la file à 100 % pour toujours
    expect(install).toContain('withDeadline');
  });
});

describe('lecture des projets locaux : jamais un chargement éternel', () => {
  it('withDeadline rejette après l’échéance, laisse passer avant', async () => {
    vi.useFakeTimers();
    const slow = withDeadline(new Promise(() => undefined), 8000, 'trop long');
    const assertion = expect(slow).rejects.toThrow('trop long');
    await vi.advanceTimersByTimeAsync(8001);
    await assertion;
    await expect(withDeadline(Promise.resolve(42), 8000, 'x')).resolves.toBe(42);
    vi.useRealTimers();
  });

  it('DawHome lit les récents même crew occupée, avec échéance', () => {
    const chrome = src('src/unified/MobileChrome.tsx');
    expect(chrome).not.toContain('if (!sessionReady || busy) return;');
    expect(chrome).toContain('withDeadline');
  });

  it('IndexedDB bloqué (autre onglet/version) rejette au lieu de pendre', () => {
    const db = src('src/state/db.ts');
    expect(db).toContain('onblocked');
    expect(db).toMatch(/bloqu/i);
    expect(db).toContain('setTimeout');
  });
});

describe('pochette artwork, pas placeholder', () => {
  it('initiales + fond plein déterministe, jamais noir', () => {
    const a = coverArt('Satellite des bas-fonds');
    expect(a.initials).toBe('SB');
    expect(a.background).not.toBe('#0a0c11');
    expect(coverArt('Satellite des bas-fonds')).toEqual(a);
    expect(coverArt('').initials).toBe('♪');
    expect(coverArt('nuit').initials).toBe('N');
  });

  it('le lecteur affiche titre + initiales sur la pochette, hauteur définie', () => {
    const player = src('src/ui/views/PlayerB.tsx');
    expect(player).toContain('pb-cover-art');
    expect(player).toContain('coverArt');
    const css = src('src/ui/views/player-b.css');
    expect(css).toMatch(/\.pb-cover\{[^}]*height:150px/);
    expect(css).not.toMatch(/\.pb-cover\{[^}]*background:#0a0c11/);
  });
});

describe('packs installés → rendu suivant réellement branché', () => {
  it('doublure et ambiance prennent l’enregistré comme les autres pistes', () => {
    const producer = src('src/agents/producer.ts');
    const dbl = producer.slice(producer.indexOf('function makeDouble'), producer.indexOf('function makeAmbience'));
    const amb = producer.slice(producer.indexOf('function makeAmbience'), producer.indexOf('const BRIGHT_MOODS'));
    expect(dbl).toContain('recordedInstrument');
    expect(amb).toContain('recordedInstrument');
  });

  it('remix : kit et basse du genre cible prennent les banques installées', () => {
    const project = {
      id: 'p1', name: 'Test', genre: 'boombap', mood: 'sombre', bpm: 90,
      tracks: [
        { id: 'k', kind: 'drum', role: 'kick', name: 'Kick', drum: { type: 'kick', model: 'acoustic' }, mixer: {} },
        { id: 'b', kind: 'bass', role: 'bass', name: 'Basse', bass: { preset: 'finger' }, mixer: {} },
      ],
      patterns: [{ id: 'pt', length: 16, notes: { k: [], b: [] } }],
      sections: [],
      key: { root: 2, mode: 'minor' },
      chords: { pt: [{ tones: [2, 5, 9], name: 'Dm', bar: 0, bars: 1 }] },
    } as unknown as Project;
    const finder = {
      program: () => ({ id: 'sfz-x', bank: 1, program: 33, name: 'Basse enregistrée (Pack X)' }),
      kit: () => ({ id: 'sfz-x', bank: 128, program: 0, name: 'Kit enregistré (Pack X)' }),
      find: () => null,
      list: () => [],
    };
    // machine acoustique probabiliste selon la graine : sur 40
    // graines, kit enregistré et basse enregistrée doivent apparaître
    let kitSeen = false;
    let bassSeen = false;
    for (let seed = 1; seed <= 40 && !(kitSeen && bassSeen); seed++) {
      const { project: remixed } = remixProject(project, 'lofi', seed, finder);
      kitSeen ||= remixed.tracks.some((t) => t.drum?.bank?.id === 'sfz-x');
      bassSeen ||= remixed.tracks.some((t) => t.bass?.bank?.id === 'sfz-x');
    }
    expect(kitSeen).toBe(true);
    expect(bassSeen).toBe(true);
  });

  it('étiquette source résumée pour le lecteur (enregistré vs synthèse)', () => {
    const project = {
      tracks: [
        { id: 'a', kind: 'synth', synth: { preset: 'piano', bank: { id: 'absente', bank: 1, program: 0, name: 'Piano (Pack absent)' } } },
        { id: 'b', kind: 'synth', synth: { preset: 'pad' } },
      ],
    } as unknown as Project;
    const summary = banks.soundSourceSummary(project);
    expect(summary).toContain('synthèse');
    expect(summary).toContain('absente');
    const player = src('src/ui/views/PlayerB.tsx');
    expect(player).toContain('soundSourceSummary');
  });

  it('Salamander : hint piano explicite (jamais dépendant du nom de fichier)', () => {
    const catalog = src('src/packs/catalog.ts');
    const at = catalog.indexOf("id: 'salamander-grand-piano'");
    expect(catalog.slice(at, at + 1600)).toContain('gmHint');
  });

  it('réinstallation pendant un chargement en vol : l’ancien parse ne revient pas', () => {
    const b = src('src/audio/banks.ts');
    const load = b.slice(b.indexOf('private load('), b.indexOf('preset(ref'));
    expect(load).toContain('generations');
  });
});
