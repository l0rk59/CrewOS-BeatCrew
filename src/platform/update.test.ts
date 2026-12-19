import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../sync/engine';
import {
  checkForUpdate, compareVersions, DEFAULT_UPDATE_MANIFEST_URL,
  manifestFromGitHubRelease, parseUpdateManifest, verifyArtifact,
} from './update';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const guards = require('../../electron/app/guards.cjs') as {
  allowedUpdateUrl(url: string): string | null;
  allowedDeepLink(url: string): string | null;
};

const artifactBytes = new TextEncoder().encode('faux installateur');
const manifest = {
  format: 'crewos-update', version: '1.1.0', releasedAt: '2027-01-01T00:00:00Z',
  notes: 'Nouveautés',
  artifacts: {
    windows: {
      url: 'https://github.com/l0rk59/CrewOS-BeatCrew/releases/download/v1.1.0/CrewOS-BeatCrew-Setup-1.1.0.exe',
      sha256: sha256Hex(artifactBytes), size: artifactBytes.length,
      fileName: 'CrewOS-BeatCrew-Setup-1.1.0.exe',
    },
  },
};
const fetchOf = (status: number, body: string) => (async () => ({
  status, ok: status >= 200 && status < 300, text: async () => body,
})) as unknown as typeof fetch;

describe('mises à jour : versions et manifeste', () => {
  it('compare semver, release > pré-version', () => {
    expect(compareVersions('1.1.0', '1.0.9')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBe(-1);
    expect(compareVersions('v2.0.0', '1.9.9')).toBe(1);
  });

  it('manifeste strict : format, https, sha256, taille', () => {
    expect(parseUpdateManifest(JSON.stringify(manifest)).version).toBe('1.1.0');
    expect(() => parseUpdateManifest('{"format":"autre"}')).toThrow(/non reconnu/);
    const bad = JSON.parse(JSON.stringify(manifest)) as typeof manifest;
    bad.artifacts.windows.url = 'http://evil.example/x.exe';
    expect(() => parseUpdateManifest(JSON.stringify(bad))).toThrow(/invalide/);
  });

  it('vérification artefact : taille et SHA-256', () => {
    const a = manifest.artifacts.windows;
    expect(verifyArtifact(artifactBytes, a).ok).toBe(true);
    expect(verifyArtifact(new TextEncoder().encode('autre'), a).ok).toBe(false);
    const tampered = new Uint8Array(artifactBytes);
    tampered[0] = 88;
    expect(verifyArtifact(tampered, a).reason).toContain('SHA-256');
  });
});

describe('mises à jour : vérification', () => {
  it('mise à jour disponible avec artefact de la plateforme', async () => {
    const check = await checkForUpdate({
      currentVersion: '1.0.0', platform: 'windows',
      fetchFn: fetchOf(200, JSON.stringify(manifest)),
    });
    expect(check.status).toBe('update-available');
    expect(check.artifact?.fileName).toContain('Setup');
  });

  it('à jour, aucune release (404), erreur réseau dite', async () => {
    expect((await checkForUpdate({
      currentVersion: '1.1.0', platform: 'windows', fetchFn: fetchOf(200, JSON.stringify(manifest)),
    })).status).toBe('up-to-date');
    const none = await checkForUpdate({ currentVersion: '1.0.0', fetchFn: fetchOf(404, '') });
    expect(none.status).toBe('no-release');
    expect(none.message).toContain('Aucune release publiée');
    const err = await checkForUpdate({
      currentVersion: '1.0.0',
      fetchFn: (async () => { throw new Error('hors ligne'); }) as unknown as typeof fetch,
    });
    expect(err.status).toBe('error');
  });
});

describe('mises à jour : API GitHub (CI #18, CORS)', () => {
  const release = {
    tag_name: 'v1.1.0', body: 'Nouveautés', published_at: '2027-01-01T00:00:00Z',
    assets: [
      { name: 'CrewOS-BeatCrew-Setup-1.1.0.exe', size: 42424242,
        digest: `sha256:${'a'.repeat(64)}`,
        browser_download_url: 'https://github.com/l0rk59/CrewOS-BeatCrew/releases/download/v1.1.0/CrewOS-BeatCrew-Setup-1.1.0.exe' },
      { name: 'app-release.apk', size: 12345678, digest: null,
        browser_download_url: 'https://github.com/l0rk59/CrewOS-BeatCrew/releases/download/v1.1.0/app-release.apk' },
      { name: 'latest.json', size: 999, digest: `sha256:${'b'.repeat(64)}`,
        browser_download_url: 'https://github.com/l0rk59/CrewOS-BeatCrew/releases/download/v1.1.0/latest.json' },
    ],
  };

  it('URL par défaut = LISTE API GitHub (CORS), jamais /latest ni le download sans CORS', () => {
    // Run #23 : …/releases/latest répond 404 sans release publiée et
    // Chromium logue l'erreur console au boot malgré la gestion du 404.
    // La liste répond 200 [] : l'URL par défaut ne doit jamais revenir
    // à /latest.
    expect(DEFAULT_UPDATE_MANIFEST_URL).toContain('api.github.com');
    expect(DEFAULT_UPDATE_MANIFEST_URL).toContain('/releases?per_page=');
    expect(DEFAULT_UPDATE_MANIFEST_URL).not.toContain('/latest');
    expect(DEFAULT_UPDATE_MANIFEST_URL).not.toContain('/download/');
  });

  it('manifeste reconstruit : digest officiel, asset sans digest ignoré', () => {
    const m = manifestFromGitHubRelease(JSON.stringify(release));
    expect(m?.version).toBe('1.1.0');
    expect(m?.artifacts.windows?.sha256).toBe('a'.repeat(64));
    expect(m?.artifacts.android).toBeUndefined();
  });

  it('liste vide [] → aucune release (null, statut no-release, pas une erreur)', async () => {
    expect(manifestFromGitHubRelease('[]')).toBeNull();
    const check = await checkForUpdate({
      currentVersion: '1.0.0', platform: 'windows', fetchFn: fetchOf(200, '[]'),
    });
    expect(check.status).toBe('no-release');
    expect(check.message).toContain('Aucune release publiée');
  });

  it('liste : draft et prerelease ignorées, première stable retenue', async () => {
    const draft = { ...release, tag_name: 'v9.9.9', draft: true, prerelease: false };
    const pre = { ...release, tag_name: 'v8.8.8', draft: false, prerelease: true };
    const stable = { ...release, draft: false, prerelease: false };
    const m = manifestFromGitHubRelease(JSON.stringify([draft, pre, stable]));
    expect(m?.version).toBe('1.1.0');
    // Que des prereleases : aucune release stable à proposer.
    expect(manifestFromGitHubRelease(JSON.stringify([pre]))).toBeNull();
    const check = await checkForUpdate({
      currentVersion: '1.0.0', platform: 'windows',
      fetchFn: fetchOf(200, JSON.stringify([pre, stable])),
    });
    expect(check.status).toBe('update-available');
    expect(check.manifest?.version).toBe('1.1.0');
  });

  it('vérification complète via la réponse API', async () => {
    const check = await checkForUpdate({
      currentVersion: '1.0.0', platform: 'windows',
      fetchFn: fetchOf(200, JSON.stringify(release)),
    });
    expect(check.status).toBe('update-available');
    expect(check.artifact?.fileName).toContain('Setup');
  });
});

describe('mises à jour : garde-fous Electron', () => {
  it('hôtes de release GitHub seulement', () => {
    expect(guards.allowedUpdateUrl(manifest.artifacts.windows.url)).toBe(manifest.artifacts.windows.url);
    expect(guards.allowedUpdateUrl('https://evil.example/x.exe')).toBeNull();
    expect(guards.allowedUpdateUrl('http://github.com/x.exe')).toBeNull();
    expect(guards.allowedUpdateUrl('https://user:pass@github.com/x.exe')).toBeNull();
  });

  it('deep link invitation accepté, action inconnue refusée', () => {
    expect(guards.allowedDeepLink('beatcrew://invite/abc.def')).toContain('invite');
    expect(guards.allowedDeepLink('beatcrew://executer/tout')).toBeNull();
  });
});
