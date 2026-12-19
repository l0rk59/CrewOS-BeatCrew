// Audit vécu inf12, point 3 : exports du lecteur.
// Avant : WAV/MP3 du lecteur sans preset loudness (seuls FLAC/Ogg/
// un tap/pro l'avaient), durée fichier = affichée + 2 s de queue non
// annoncée, tag genre = id interne d'ancre ≠ label libre affiché,
// artist = « Lorenzo » codé en dur partout.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { newProject } from '../src/core/project';
import {
  DEFAULT_EXPORT_LOUDNESS, EXPORT_TAIL_SECONDS,
  exportDurationNote, exportGenreLabel, wavInfo,
} from '../src/state/files';
import {
  DEFAULT_SETTINGS, loadSettings, normalizeSettings, resolveArtistName,
} from '../src/state/settings';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

function stubLocalStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  });
  return map;
}

describe('preset loudness plateforme par défaut, cohérent partout', () => {
  it('défaut = Spotify, même défaut que un tap / pro', () => {
    expect(DEFAULT_EXPORT_LOUDNESS).toBe('spotify');
    const files = read('src/state/files.ts');
    // WAV, MP3 et FLAC/Ogg morceau : undefined -> défaut plateforme
    expect(files.match(/DEFAULT_EXPORT_LOUDNESS/g)?.length).toBeGreaterThanOrEqual(4);
    expect(files).toContain("platform: AnyLoudnessPresetId = 'spotify'");
  });

  it('WAV 32 float et pattern restent sans preset par défaut (dits)', () => {
    const files = read('src/state/files.ts');
    expect(files).toContain("mode === 'song' && bits !== 32 ? DEFAULT_EXPORT_LOUDNESS : null");
    expect(files).toContain("mode === 'song' ? DEFAULT_EXPORT_LOUDNESS : null");
  });

  it('le lecteur et Projet annoncent niveau + queue avant le geste', () => {
    expect(read('src/ui/views/PlayerB.tsx')).toContain('Spotify (−14 LUFS');
    expect(read('src/ui/views/PlayerB.tsx')).toContain('queue d’effets');
    expect(read('src/ui/views/ProjectView.tsx')).toContain('tous les exports du morceau');
    // un seul sélecteur, passé aux WAV/MP3/FLAC/Ogg, un tap et pro
    const view = read('src/ui/views/ProjectView.tsx');
    expect(view).toContain("{ loudness: loudness || null }");
    expect(view).not.toContain('platform-preset');
  });
});

describe('durée fichier annoncée = morceau + queue', () => {
  it('note de durée morceau : affichée + 2 s dites', () => {
    const p = newProject();
    p.bpm = 120; // section Boucle 4 mesures = 8 s
    const note = exportDurationNote(p, 'song');
    expect(EXPORT_TAIL_SECONDS).toBe(2);
    expect(note).toContain('0:10');
    expect(note).toContain('morceau 0:08 + 2 s de queue');
  });

  it('note de durée pattern : ×2 + queue dites', () => {
    const p = newProject();
    p.bpm = 120; // pattern 64 pas = 8 s, ×2 = 16 s, +2 = 18 s
    const note = exportDurationNote(p, 'pattern', p.patterns[0].id);
    expect(note).toContain('pattern joué 2 fois (0:16)');
    expect(note).toContain('0:18');
  });
});

describe('tag genre aligné sur le label libre', () => {
  it('libre : le label descriptif, pas l’ancre interne', () => {
    const p = newProject();
    p.genre = 'trap';
    p.crew = {
      energy: 0.5, complexity: 0.5, seed: 1, structure: 'song',
      free: { sources: [], label: 'libre — sombre, lent', mood: 'sombre' },
    };
    expect(exportGenreLabel(p)).toBe('libre — sombre, lent');
    expect(wavInfo(p).genre).toBe('libre — sombre, lent');
  });

  it('style nommé : nom d’affichage, pas l’id interne', () => {
    const p = newProject();
    p.genre = 'boombap';
    expect(exportGenreLabel(p)).toBe('Boom bap');
    p.genre = undefined;
    expect(exportGenreLabel(p)).toBe('libre');
  });
});

describe('artiste réglable, défaut neutre, existant préservé', () => {
  it('défaut neutre sans réglage, réglage respecté et trimmé à la résolution', () => {
    expect(DEFAULT_SETTINGS.artistName).toBe('');
    expect(resolveArtistName({ artistName: '' })).toBe('BeatCrew');
    expect(resolveArtistName({ artistName: '  Jean Luc  ' })).toBe('Jean Luc');
    // la saisie garde ses espaces (pas de trim dans normalize)
    expect(normalizeSettings({ artistName: 'Jean ' }).artistName).toBe('Jean ');
  });

  it('nouvelle installation : neutre ; installation existante : Lorenzo gardé', () => {
    stubLocalStorage();
    expect(loadSettings().artistName).toBe('');
    stubLocalStorage({ 'beatcrew.settings': JSON.stringify({ metronome: true }) });
    expect(loadSettings().artistName).toBe('Lorenzo');
    stubLocalStorage({ 'beatcrew.settings': JSON.stringify({ artistName: '' }) });
    expect(loadSettings().artistName).toBe('');
    vi.unstubAllGlobals();
  });

  it('plus aucun artist codé en dur dans les chemins d’export', () => {
    for (const f of ['src/state/files.ts', 'src/state/album-export.ts',
      'src/crewos/apps/LiveModulePanels.tsx', 'src/crewos/apps/ProOutputPanel.tsx',
      'src/crewos/apps/ReleaseDeck.tsx']) {
      expect(read(f), f).not.toContain("artist: 'Lorenzo'");
    }
    expect(read('src/state/files.ts')).toContain('resolveArtistName()');
    expect(read('src/ui/views/SettingsView.tsx')).toContain('artist-name-settings');
  });
});
