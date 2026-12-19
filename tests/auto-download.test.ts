// Téléchargement automatique zéro geste : politique réseau, plan
// Essentiel → Monde → Complet, arbre GitHub filtré, téléchargement
// fichier par fichier avec reprise et vérification à l'octet près
// (faux fetch + store mémoire ; aucun réseau réel en test).
import { describe, expect, it } from 'vitest';
import { encodeWav } from '../src/audio/dsp/wav';
import { CONTENT_PACKS } from '../src/packs/catalog';
import { networkVerdict, planAutoDownloads } from '../src/packs/auto';
import {
  downloadGithubPack, filterGithubTree, githubRawUrl, githubTreeUrl,
} from '../src/packs/github';
import { MemoryPackStore } from '../src/packs/store';
import { normalizeSettings } from '../src/state/settings';

describe('politique réseau : jamais vider un forfait en silence', () => {
  it('mobile, saveData et réseau lent = attente dite', () => {
    expect(networkVerdict({ type: 'cellular', effectiveType: '4g' }).ok).toBe(false);
    expect(networkVerdict({ type: 'wifi', saveData: true }).ok).toBe(false);
    expect(networkVerdict({ effectiveType: '3g' }).ok).toBe(false);
    expect(networkVerdict({ effectiveType: '2g' }).ok).toBe(false);
  });
  it('Wi-Fi et inconnu (PC) = avance, visible et pausable', () => {
    expect(networkVerdict({ type: 'wifi', effectiveType: '4g' }).ok).toBe(true);
    expect(networkVerdict({ type: 'ethernet' }).ok).toBe(true);
    expect(networkVerdict(null).ok).toBe(true);
    expect(networkVerdict(undefined).ok).toBe(true);
  });
});

describe('plan automatique : Essentiel d’abord, pas de doublon VSCO2/VCSL', () => {
  const base = {
    installedPackIds: new Set<string>(),
    readyModelIds: new Set<string>(),
    qwenRunnable: true,
    e5Runnable: true,
  };
  it('palier essentiel : SF3, e-pianos/steelpan enregistrés, puis e5', () => {
    const plan = planAutoDownloads({ ...base, tier: 'essentiel' });
    expect(plan.map((i) => i.id)).toEqual(['musescore-general-sf3', 'freepats-spanish-nylon', 'freepats-button-accordion-hn', 'greg-sullivan-epianos', 'jlearman-steeldrum', 'vcsl-lames', 'vcsl-lames2', 'freepats-upright-piano-kw', 'vcsl-harpe-clavecin', 'e5-small']);
  });
  it('palier complet : ordre anti-faux (SF3, piano, kit, basses, guitare, e5, VCSL, Qwen)', () => {
    const plan = planAutoDownloads({ ...base, tier: 'complet' });
    expect(plan.map((i) => i.id)).toEqual([
      'musescore-general-sf3', 'freepats-spanish-nylon', 'freepats-button-accordion-hn', 'greg-sullivan-epianos', 'jlearman-steeldrum', 'vcsl-lames', 'vcsl-lames2', 'freepats-upright-piano-kw', 'salamander-grand-piano', 'vcsl-harpe-clavecin', 'big-rusty-drums',
      'karoryfer-meatbass', 'karoryfer-growlybass', 'karoryfer-shinyguitar',
      'karoryfer-bigcat-cello', 'karoryfer-weresax', 'karoryfer-emilyguitar',
      'e5-small',
      'karoryfer-swirly-drums', 'karoryfer-frankensnare',
      'karoryfer-black-and-blue-basses', 'karoryfer-bear-sax',
      'karoryfer-sneakybass', 'dsmolken-double-bass', 'karoryfer-war-tuba',
      'virtuosity-drums', 'vcsl', 'qwen25-05b',
    ]);
    expect(plan.some((i) => i.id === 'vsco2-ce')).toBe(false);
  });
  it('palier monde : cœur de beat enregistré, pas les ~6 Go de VCSL', () => {
    const plan = planAutoDownloads({ ...base, tier: 'monde' });
    expect(plan.map((i) => i.id)).toEqual([
      'musescore-general-sf3', 'freepats-spanish-nylon', 'freepats-button-accordion-hn', 'greg-sullivan-epianos', 'jlearman-steeldrum', 'vcsl-lames', 'vcsl-lames2', 'freepats-upright-piano-kw', 'salamander-grand-piano', 'vcsl-harpe-clavecin', 'big-rusty-drums',
      'karoryfer-meatbass', 'karoryfer-growlybass', 'karoryfer-shinyguitar',
      'karoryfer-bigcat-cello', 'karoryfer-weresax', 'karoryfer-emilyguitar',
      'e5-small',
    ]);
  });
  it('déjà installé / modèle prêt / Qwen non runnable = retirés', () => {
    const plan = planAutoDownloads({
      tier: 'complet',
      installedPackIds: new Set(['musescore-general-sf3', 'vcsl', 'big-rusty-drums']),
      readyModelIds: new Set(['e5-small']),
      qwenRunnable: false,
      e5Runnable: true,
    });
    expect(plan.map((i) => i.id)).not.toContain('vcsl');
    expect(plan.map((i) => i.id)).not.toContain('vsco2-ce');
    expect(plan.map((i) => i.id)).not.toContain('qwen25-05b');
    expect(plan.map((i) => i.id)).not.toContain('e5-small');
  });
  it('réglages : automatique activé par défaut, refus explicite respecté', () => {
    expect(normalizeSettings({}).autoDownloads).toBe(true);
    expect(normalizeSettings({}).autoDownloadTier).toBe('complet');
    expect(normalizeSettings({ autoDownloads: false }).autoDownloads).toBe(false);
    expect(normalizeSettings({ autoDownloadTier: 'nimporte' }).autoDownloadTier).toBe('complet');
    expect(normalizeSettings({ autoDownloadTier: 'monde' }).autoDownloadTier).toBe('monde');
  });
});

describe('arbre GitHub : instruments et samples seulement, chemins sûrs', () => {
  it('filtre GUI/PDF/images, garde sfz/wav/licence, sfz d’abord', () => {
    const files = filterGithubTree([
      { path: 'Samples/kick.wav', type: 'blob', size: 100 },
      { path: 'Programs/Kit.sfz', type: 'blob', size: 50 },
      { path: 'GUI/panel.png', type: 'blob', size: 10 },
      { path: 'guide.pdf', type: 'blob', size: 10 },
      { path: 'LICENSE', type: 'blob', size: 10 },
      { path: '../evil.wav', type: 'blob', size: 10 },
      { path: 'Samples', type: 'tree' },
    ]);
    expect(files.map((f) => f.path)).toEqual(['Programs/Kit.sfz', 'LICENSE', 'Samples/kick.wav']);
  });
  it('URLs raw/api CORS-ok, chemins encodés', () => {
    expect(githubRawUrl('sgossner/VCSL', 'sfz', 'Idiophones/Kalimba/Kalimba #1.wav'))
      .toBe('https://raw.githubusercontent.com/sgossner/VCSL/sfz/Idiophones/Kalimba/Kalimba%20%231.wav');
    expect(githubTreeUrl('sgossner/VCSL', 'sfz'))
      .toBe('https://api.github.com/repos/sgossner/VCSL/git/trees/sfz?recursive=1');
  });
  it('catalogue : sources automatiques officielles épinglées', () => {
    const byId = (id: string) => CONTENT_PACKS.find((p) => p.id === id)!;
    expect(byId('vcsl').autoGithub?.repo).toBe('sgossner/VCSL');
    expect(byId('vcsl').autoGithub?.ref).toMatch(/^[0-9a-f]{40}$/); // épinglé lot inst3, plus de branche mobile
    expect(byId('vsco2-ce').autoGithub?.ref).toMatch(/^[0-9a-f]{40}$/);
    expect(byId('vsco2-ce').autoGithub?.repo).toBe('sgossner/VSCO-2-CE');
    expect(byId('big-rusty-drums').autoGithub?.ref).toMatch(/^[0-9a-f]{40}$/);
    // Salamander : SFZ+FLAC auto depuis le dépôt officiel épinglé, CC BY 3.0
    expect(byId('salamander-grand-piano').autoGithub).toEqual({
      repo: 'sfzinstruments/SalamanderGrandPiano',
      ref: '3382bf9496bba2486f5ab0de55a264d1dfc38404',
    });
    expect(byId('salamander-grand-piano').licence).toBe('CC BY 3.0');
    expect(byId('salamander-grand-piano').attribution).toContain('Alexander Holm');
  });
});

function noteWav(freq: number): Uint8Array {
  const n = 44100;
  const left = new Float32Array(n);
  for (let i = 0; i < n; i++) left[i] = 0.4 * Math.exp(-i / 12000) * Math.sin((2 * Math.PI * freq * i) / 44100);
  return encodeWav({ sampleRate: 44100, channels: [left] });
}

describe('téléchargement GitHub fichier par fichier, reprise, intégrité', () => {
  const sfz = new TextEncoder().encode(
    '<control> default_path=samples\\\n<group> lokey=48 hikey=72 pitch_keycenter=60\n<region> sample=note_c4.wav\n',
  );
  const wav = noteWav(261.6);
  const pack = {
    ...CONTENT_PACKS.find((p) => p.id === 'vcsl')!,
    id: 'auto-fixture',
    name: 'Fixture auto',
  };
  const tree = {
    truncated: false,
    tree: [
      { path: 'Kalimba.sfz', type: 'blob', size: sfz.byteLength },
      { path: 'samples/note_c4.wav', type: 'blob', size: wav.byteLength },
      { path: 'GUI/panel.png', type: 'blob', size: 123 },
    ],
  };

  function fakeFetch(calls: string[], failWavOnce = false): typeof fetch {
    let wavFailed = false;
    return (async (url: string) => {
      calls.push(url);
      if (url.includes('api.github.com')) {
        return new Response(JSON.stringify(tree), { status: 200 });
      }
      if (url.endsWith('Kalimba.sfz')) return new Response(sfz.slice(), { status: 200 });
      if (url.endsWith('note_c4.wav')) {
        if (failWavOnce && !wavFailed) {
          wavFailed = true;
          return new Response('boom', { status: 500 });
        }
        return new Response(wav.slice(), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;
  }

  it('installe depuis le dépôt officiel, cache supprimé après succès', async () => {
    const store = new MemoryPackStore();
    const calls: string[] = [];
    const result = await downloadGithubPack(pack, {
      store, fetchFn: fakeFetch(calls), onProgress: () => undefined,
    });
    expect(result.playable).toBeGreaterThanOrEqual(1);
    expect(result.detected).toContain('dépôt officiel');
    expect(calls.some((u) => u.includes('panel.png'))).toBe(false);
    expect(await store.list('dl-auto-fixture')).toEqual([]);
    expect((await store.list('')).some((f) => f === 'auto-fixture/manifest.json')).toBe(true);
  });

  it('reprise : fichier déjà en cache à la bonne taille non retéléchargé', async () => {
    const store = new MemoryPackStore();
    await store.write('dl-auto-fixture/samples/note_c4.wav', (async function* () { yield wav; })());
    const calls: string[] = [];
    await downloadGithubPack(pack, { store, fetchFn: fakeFetch(calls), onProgress: () => undefined });
    expect(calls.some((u) => u.endsWith('note_c4.wav'))).toBe(false);
    expect(calls.some((u) => u.endsWith('Kalimba.sfz'))).toBe(true);
  });

  it('échec réseau transitoire : retry, puis succès', async () => {
    const store = new MemoryPackStore();
    const calls: string[] = [];
    const result = await downloadGithubPack(pack, {
      store, fetchFn: fakeFetch(calls, true), onProgress: () => undefined,
    });
    expect(result.playable).toBeGreaterThanOrEqual(1);
  });

  it('quota accordé à l’app bas : avertissement, jamais de refus (bug 10 Go/1 To)', async () => {
    // Bug terrain Lorenzo 2026-12-17 : le quota WebView (~10 Go)
    // était confondu avec l'espace réel (1 To) et bloquait tout.
    const store = new MemoryPackStore();
    const calls: string[] = [];
    const warnings: string[] = [];
    const order: string[] = [];
    const result = await downloadGithubPack(pack, {
      store, fetchFn: fakeFetch(calls), onProgress: () => undefined,
      onWarning: (m) => warnings.push(m),
      storage: {
        persist: async () => { order.push('persist'); return true; },
        estimate: async () => { order.push('estimate'); return { usage: 0, quota: 1000 }; },
      },
    });
    expect(order).toEqual(['persist', 'estimate']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('pas l’espace libre réel');
    expect(result.playable).toBeGreaterThanOrEqual(1);
    expect(calls.some((u) => u.endsWith('.wav'))).toBe(true);
  });
});

describe('progression coalescée : la bannière ne re-rend pas par chunk', () => {
  it('received/total émis au plus toutes les 250 ms, dernière valeur livrée', async () => {
    const { autoDownloadState, setAutoDownloadState, subscribeAutoDownloads } =
      await import('../src/packs/auto-state');
    let emits = 0;
    const unsub = subscribeAutoDownloads(() => { emits++; });
    try {
      setAutoDownloadState({ phase: 'running', current: 'test', received: 0, total: 1000 });
      const base = emits;
      // 100 chunks dans la même fenêtre : aucune émission immédiate en plus
      for (let i = 1; i <= 100; i++) setAutoDownloadState({ received: i * 10, total: 1000 });
      expect(emits).toBe(base);
      // la dernière valeur arrive par le minuteur
      await new Promise((r) => setTimeout(r, 320));
      expect(emits).toBe(base + 1);
      expect(autoDownloadState().received).toBe(1000);
      // un changement de phase part immédiatement, progression incluse
      setAutoDownloadState({ received: 500, total: 1000 });
      setAutoDownloadState({ phase: 'paused', message: 'pause' });
      expect(autoDownloadState().phase).toBe('paused');
      expect(autoDownloadState().received).toBe(500);
    } finally {
      unsub();
      setAutoDownloadState({ phase: 'idle', current: null, received: 0, total: null, message: null });
    }
  });
});
