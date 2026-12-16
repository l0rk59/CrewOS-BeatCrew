import { describe, expect, it } from 'vitest';
import {
  downloadToQuarantine, huntLicenceAllowed, parseOpenverseAudio,
  parseWikimediaAudio, searchFreeResources, type HuntedResource,
} from './resourceHunter';
import { buildResourceApprovalState } from './connectivity';
import { createInitialState, reducer } from './workspace';

const openversePayload = {
  results: [
    {
      id: 'a1', title: 'Darbuka loop', foreign_landing_url: 'https://freesound.org/s/1',
      url: 'https://cdn.example.org/darbuka.mp3', creator: 'Amina', license: 'cc0',
      license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
      provider: 'freesound', duration: 4200, filesize: 123456, filetype: 'mp3',
      attribution: '"Darbuka loop" by Amina, CC0',
    },
    {
      id: 'a2', title: 'Trap kit NC', foreign_landing_url: 'https://example.org/2',
      url: 'https://cdn.example.org/kit.wav', creator: 'Bob', license: 'by-nc',
      license_version: '4.0', provider: 'jamendo', filetype: 'wav',
    },
    {
      id: 'a3', title: 'Piano phrase', foreign_landing_url: 'https://example.org/3',
      url: 'https://cdn.example.org/piano.ogg', creator: 'Cleo', license: 'by',
      license_version: '4.0', provider: 'wikimedia', filetype: 'ogg',
    },
    {
      id: 'a4', title: 'Share alike thing', foreign_landing_url: 'https://example.org/4',
      url: 'https://cdn.example.org/sa.mp3', license: 'by-sa', license_version: '3.0', filetype: 'mp3',
    },
  ],
};

const wikimediaPayload = {
  query: {
    pages: {
      11: {
        pageid: 11, title: 'File:Kora phrase.ogg',
        imageinfo: [{
          url: 'https://upload.wikimedia.org/kora.ogg',
          descriptionurl: 'https://commons.wikimedia.org/wiki/File:Kora_phrase.ogg',
          size: 54321, mime: 'audio/ogg',
          extmetadata: {
            LicenseShortName: { value: 'CC BY 4.0' },
            Artist: { value: '<a href="#">Demba</a>' },
          },
        }],
      },
      12: {
        pageid: 12, title: 'File:NC song.mp3',
        imageinfo: [{
          url: 'https://upload.wikimedia.org/nc.mp3', size: 1000, mime: 'audio/mpeg',
          extmetadata: { LicenseShortName: { value: 'CC BY-NC 4.0' } },
        }],
      },
      13: {
        pageid: 13, title: 'File:Photo.jpg',
        imageinfo: [{
          url: 'https://upload.wikimedia.org/photo.jpg', size: 1000, mime: 'image/jpeg',
          extmetadata: { LicenseShortName: { value: 'CC0' } },
        }],
      },
    },
  },
};

describe('ResourceHunter : licences CC0/CC-BY seulement', () => {
  it('filtre NC/ND/SA, garde CC0 et CC-BY', () => {
    expect(huntLicenceAllowed('CC0')).toBe(true);
    expect(huntLicenceAllowed('CC BY 4.0')).toBe(true);
    expect(huntLicenceAllowed('CC BY-NC 4.0')).toBe(false);
    expect(huntLicenceAllowed('CC BY-ND 4.0')).toBe(false);
    expect(huntLicenceAllowed('CC BY-SA 3.0')).toBe(false);
    expect(huntLicenceAllowed('licence ambiguë')).toBe(false);
  });

  it('parse Openverse et Wikimedia avec provenance complète', () => {
    const openverse = parseOpenverseAudio(openversePayload);
    expect(openverse.map((r) => r.name)).toEqual(['Darbuka loop.mp3', 'Piano phrase.ogg']);
    expect(openverse[0]!.licence).toBe('CC0');
    expect(openverse[0]!.attribution).toContain('Amina');
    expect(openverse[0]!.durationSec).toBe(4.2);
    const wiki = parseWikimediaAudio(wikimediaPayload);
    expect(wiki).toHaveLength(1);
    expect(wiki[0]!.creator).toBe('Demba');
    expect(wiki[0]!.licence).toBe('CC BY 4.0');
  });
});

describe('ResourceHunter : recherche et échecs honnêtes', () => {
  const jsonResponse = (payload: unknown, status = 200) =>
    new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });

  it('fusionne les deux sources, CC0 d’abord', async () => {
    const fetchFn = async (input: string) =>
      input.includes('openverse') ? jsonResponse(openversePayload) : jsonResponse(wikimediaPayload);
    const outcome = await searchFreeResources('kora loop', { fetchFn });
    expect(outcome.resources.length).toBe(3);
    expect(outcome.resources[0]!.licence).toBe('CC0');
    expect(outcome.errors).toEqual([]);
  });

  it('une source en 429 : l’autre répond, erreur claire affichée', async () => {
    const fetchFn = async (input: string) =>
      input.includes('openverse') ? jsonResponse({}, 429) : jsonResponse(wikimediaPayload);
    const outcome = await searchFreeResources('kora', { fetchFn });
    expect(outcome.resources).toHaveLength(1);
    expect(outcome.errors[0]).toContain('429');
  });

  it('réseau coupé partout : erreur claire, pas de liste vide déguisée', async () => {
    const fetchFn = async () => { throw new Error('offline'); };
    await expect(searchFreeResources('drum', { fetchFn })).rejects.toThrow(/Réseau injoignable/);
    await expect(searchFreeResources('  ', { fetchFn })).rejects.toThrow(/Recherche vide/);
  });
});

describe('ResourceHunter : quarantaine puis approbation 1 tap', () => {
  const resource: HuntedResource = {
    id: 'openverse:a1', name: 'Darbuka loop.mp3', source: 'Openverse', provider: 'freesound',
    licence: 'CC0', creator: 'Amina', attribution: '"Darbuka loop" by Amina, CC0',
    landingUrl: 'https://freesound.org/s/1', downloadUrl: 'https://cdn.example.org/darbuka.mp3',
  };

  it('télécharge borné, hash SHA-256, quarantaine OK', async () => {
    const bytes = new Uint8Array(2048).fill(7);
    const fetchFn = async () => new Response(bytes as BodyInit, {
      status: 200, headers: { 'content-length': String(bytes.length) },
    });
    const out = await downloadToQuarantine(resource, { fetchFn });
    expect(out.blob.size).toBe(2048);
    expect(out.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(out.quarantine.ok).toBe(true);
  });

  it('refuse licence NC et fichier trop gros avant import', async () => {
    const fetchFn = async () => new Response(new Uint8Array(10) as BodyInit, { status: 200 });
    await expect(downloadToQuarantine({ ...resource, licence: 'CC BY-NC 4.0' }, { fetchFn }))
      .rejects.toThrow(/refusée/);
    await expect(downloadToQuarantine(
      { ...resource, sizeBytes: 200 * 1024 * 1024 }, { fetchFn },
    )).rejects.toThrow(/64 Mo/);
  });

  it('approbation : SampleVault garde blob/durée/peaks, droits avec attribution', () => {
    let state = createInitialState();
    state = reducer(state, {
      type: 'module/add',
      record: {
        id: 'hunt-1', collection: 'resourceHunts', title: resource.name, status: 'en cours',
        notes: '', tags: [], linkedIds: [], sourceApp: 'resourcehunter',
        createdAt: 1, updatedAt: 1,
        data: {
          name: resource.name, licence: 'CC0', source: 'Openverse', sizeBytes: 2048,
          blobKey: 'blob-1', mime: 'audio/mpeg', durationSec: 4.2, peaks: [0.1, 0.9],
          attribution: resource.attribution, creator: 'Amina',
          landingUrl: resource.landingUrl, sha256: 'a'.repeat(64),
        },
      },
    });
    const approved = buildResourceApprovalState(state, 'hunt-1', 'sample');
    expect(approved.ok).toBe(true);
    const sample = approved.state.samples.find((x) => x.name === resource.name)!;
    expect(sample.blobKey).toBe('blob-1');
    expect(sample.durationSec).toBe(4.2);
    expect(sample.peaks).toEqual([0.1, 0.9]);
    const rights = approved.state.rights.find((x) => x.title.includes(resource.name))!;
    expect(rights.data.attribution).toContain('Amina');
    expect(rights.data.sha256).toBe('a'.repeat(64));
  });
});
