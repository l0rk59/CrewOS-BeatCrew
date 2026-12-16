// Résidus P2 vague 5 : purge coffre seule vs effacement complet,
// vidage manuel aiApiKey, slot conflit unique, forceSave à usage
// unique, epoch d'effacement aiStore, wording none + consentement basic.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const vault = new Map<string, string>();
let kind: 'secure' | 'basic' | 'none' = 'basic';

vi.mock('../src/platform', () => ({
  secretStoreKind: () => kind,
  secretGet: async (name: string) => vault.get(name) ?? null,
  secretSet: async (name: string, value: string) => {
    if (value) vault.set(name, value);
    else vault.delete(name);
    return true;
  },
  initSecureStore: async () => kind,
}));

import {
  freeProviderEraseNote, freeProviderIdForGateway, onFreeProviderKeyErased,
  shouldClearAiGatewayKey,
} from '../src/integration/free-provider-key-events';
import {
  hasSessionFreeProviderKey, makeResolveKeyRef, storeFreeProviderKey,
} from '../src/ui/views/free-provider-ui';
import { loadSecretAiKey, loadSecretKey } from '../src/state/settings';
import { filterVaultKeysByEpoch } from '../src/crewos/core/aiStore';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('1. décocher consentement basic = purge coffre seule, session conservée', () => {
  beforeEach(() => { vault.clear(); kind = 'basic'; });

  it('vault-only : coffre purgé (vérifié), clé de session intacte, événement typé', async () => {
    expect(await storeFreeProviderKey('groq', 'cle-session', false)).toBe('session');
    vault.set('free-provider-groq', 'copie-coffre');
    const seen: string[] = [];
    const off = onFreeProviderKeyErased((e) => seen.push(`${e.providerId}:${e.scope ?? 'full'}`));
    expect(await storeFreeProviderKey('groq', '', false, { scope: 'vault-only' })).toBe('erased');
    off();
    expect(vault.has('free-provider-groq')).toBe(false);
    expect(hasSessionFreeProviderKey('groq')).toBe(true); // session promise conservée
    expect(seen).toContain('groq:vault-only');
    // Effacement complet ensuite : la session part aussi.
    expect(await storeFreeProviderKey('groq', '', false)).toBe('erased');
    expect(hasSessionFreeProviderKey('groq')).toBe(false);
  });

  it('abonnés : store et aiStore ne vident pas la session en vault-only', () => {
    const store = read('src/state/store.ts');
    expect(store).toContain("if (event.scope === 'vault-only') return;");
    const aiStore = read('src/crewos/core/aiStore.tsx');
    expect(aiStore).toContain("event.scope === 'vault-only'");
    const settings = read('src/ui/views/SettingsView.tsx');
    expect(settings).toContain("storeFreeProviderKey(freeId, '', false, { scope: 'vault-only' })");
  });
});

describe('2. vidage manuel aiApiKey : invalidation croisée, custom épinglé inclus', () => {
  it('correspondance fournisseur : nommés + custom hôte exact Groq/OpenRouter', () => {
    expect(freeProviderIdForGateway('groq')).toBe('groq');
    expect(freeProviderIdForGateway('openrouter')).toBe('openrouter-free');
    expect(freeProviderIdForGateway('custom', 'https://api.groq.com/openai/v1')).toBe('groq');
    expect(freeProviderIdForGateway('custom', 'https://openrouter.ai/api/v1')).toBe('openrouter-free');
    expect(freeProviderIdForGateway('custom', 'https://api.groq.com.evil.example/v1')).toBeNull();
    expect(freeProviderIdForGateway('custom', 'https://example.com/v1')).toBeNull();
    expect(freeProviderIdForGateway('ollama', 'http://localhost:11434/v1')).toBeNull();
    expect(shouldClearAiGatewayKey('groq', 'custom', 'https://api.groq.com/openai/v1')).toBe(true);
    expect(shouldClearAiGatewayKey('openrouter-free', 'custom', 'https://api.groq.com/openai/v1')).toBe(false);
  });

  it('repli keyref : clé custom épinglée Groq réutilisée pour groq seulement', async () => {
    kind = 'secure';
    vault.clear();
    const resolve = makeResolveKeyRef(
      { provider: 'custom', key: 'cle-custom-groq', baseUrl: 'https://api.groq.com/openai/v1' }, false,
    );
    expect(await resolve('keyref://groq')).toBe('cle-custom-groq');
    expect(await resolve('keyref://openrouter-free')).toBeNull();
  });

  it('SettingsView : transition non-vide → vide émet l’effacement complet croisé', () => {
    const settings = read('src/ui/views/SettingsView.tsx');
    expect(settings).toContain('if (s.aiApiKey && !next)');
    expect(settings).toContain('freeProviderIdForGateway(s.aiProvider, s.aiBaseUrl)');
    // Émission synchrone dans storeFreeProviderKey : une nouvelle clé
    // saisie pendant la purge coffre n'est pas effacée par l'événement.
    const ui = read('src/ui/views/free-provider-ui.ts');
    expect(ui.indexOf('emitFreeProviderKeyErased({ providerId, source:'))
      .toBeLessThan(ui.indexOf("await secretSet(freeProviderSecretName(providerId), '')"));
  });
});

/* ---------------- fausse IndexedDB minimale (transactions sérialisées) ---------------- */
class FakeRequest {
  result: unknown = undefined;
  error: Error | null = null;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onupgradeneeded: (() => void) | null = null;
  onblocked: (() => void) | null = null;
}
class FakeTx {
  oncomplete: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  error: Error | null = null;
  private pending = 0;
  private gate: Promise<void>;
  private release!: () => void;
  constructor(private database: FakeDatabase) {
    this.gate = database.txTail;
    database.txTail = new Promise<void>((r) => { this.release = r; });
  }
  objectStore(name: string): FakeStore { return new FakeStore(this, this.database.storeData(name)); }
  enqueue(work: () => void): void {
    this.pending += 1;
    void this.gate.then(() => queueMicrotask(() => {
      work();
      this.pending -= 1;
      if (this.pending === 0) queueMicrotask(() => { this.oncomplete?.(); this.release(); });
    }));
  }
  abort(): void { this.onabort?.(); this.release(); }
}
class FakeStore {
  constructor(private tx: FakeTx, private data: Map<string, unknown>) {}
  private request(result: () => unknown): FakeRequest {
    const req = new FakeRequest();
    this.tx.enqueue(() => { req.result = result(); req.onsuccess?.(); });
    return req;
  }
  put(value: { id: string }): FakeRequest { return this.request(() => { this.data.set(value.id, value); return value.id; }); }
  get(id: string): FakeRequest { return this.request(() => this.data.get(id)); }
  delete(id: string): FakeRequest { return this.request(() => { this.data.delete(id); return undefined; }); }
  getAll(): FakeRequest { return this.request(() => [...this.data.values()]); }
  getAllKeys(): FakeRequest { return this.request(() => [...this.data.keys()]); }
  openCursor(): FakeRequest {
    const req = new FakeRequest();
    const values = [...this.data.values()];
    let index = 0;
    const step = () => {
      this.tx.enqueue(() => {
        req.result = index < values.length
          ? { value: values[index], continue: () => { index += 1; step(); } }
          : null;
        req.onsuccess?.();
      });
    };
    step();
    return req;
  }
}
class FakeDatabase {
  onversionchange: (() => void) | null = null;
  onclose: (() => void) | null = null;
  txTail: Promise<void> = Promise.resolve();
  private stores = new Map<string, Map<string, unknown>>();
  readonly objectStoreNames = { contains: (name: string) => this.stores.has(name) };
  createObjectStore(name: string): void { this.stores.set(name, new Map()); }
  storeData(name: string): Map<string, unknown> {
    let data = this.stores.get(name);
    if (!data) { data = new Map(); this.stores.set(name, data); }
    return data;
  }
  transaction(): FakeTx { return new FakeTx(this); }
  close(): void { this.onclose?.(); }
}
class FakeIndexedDb {
  database = new FakeDatabase();
  open(): FakeRequest {
    const req = new FakeRequest();
    queueMicrotask(() => { req.result = this.database; req.onupgradeneeded?.(); req.onsuccess?.(); });
    return req;
  }
}
const proj = (id: string, name: string, updatedAt = 1) =>
  ({ version: 1, id, name, bpm: 120, updatedAt, tracks: [], patterns: [], library: [] }) as never;

describe('3. slot conflit unique : premier writer conservé, clear gardé', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('second onglet périmé refusé sans écraser le conflit d’un autre ; même writer met à jour le sien', async () => {
    vi.resetModules();
    vi.stubGlobal('indexedDB', new FakeIndexedDb());
    const { db, ProjectConflictError } = await import('../src/state/db');
    await db.saveProject(proj('p1', 'Base', 1), { baseRevision: null, writerId: 'tab-a' });
    await db.saveProject(proj('p1', 'A récent', 2), { baseRevision: 1, writerId: 'tab-a' });
    // B périmé : son conflit est stocké.
    await expect(db.saveProject(proj('p1', 'B périmé', 3), { baseRevision: 1, writerId: 'tab-b' }))
      .rejects.toMatchObject({ conflictSlot: 'stored' });
    // C périmé (autre writer) : refusé, slot de B intact, signalé.
    const errC = await db.saveProject(proj('p1', 'C périmé', 4), { baseRevision: 1, writerId: 'tab-c' })
      .catch((e: unknown) => e);
    expect(errC).toBeInstanceOf(ProjectConflictError);
    expect((errC as InstanceType<typeof ProjectConflictError>).conflictSlot).toBe('kept-existing');
    expect((await db.loadProjectConflict('p1'))?.project.name).toBe('B périmé');
    expect((await db.loadProject('p1'))?.name).toBe('A récent');
    // B continue d'éditer : il met à jour SON slot.
    await expect(db.saveProject(proj('p1', 'B périmé v2', 5), { baseRevision: 1, writerId: 'tab-b' }))
      .rejects.toMatchObject({ conflictSlot: 'stored' });
    const conflict = await db.loadProjectConflict('p1');
    expect(conflict?.project.name).toBe('B périmé v2');
    expect(conflict?.writerId).toBe('tab-b');

    // clearProjectConflict gardé : mauvaise identité = rien effacé.
    expect(await db.clearProjectConflict('p1', {
      writerId: 'tab-c', savedAt: conflict!.savedAt, baseRevision: conflict!.baseRevision,
    })).toBe(false);
    expect(await db.clearProjectConflict('p1', {
      writerId: 'tab-b', savedAt: conflict!.savedAt + 1, baseRevision: conflict!.baseRevision,
    })).toBe(false);
    expect((await db.loadProjectConflict('p1'))?.project.name).toBe('B périmé v2');
    // Identité lue exacte = effacé, une seule fois.
    expect(await db.clearProjectConflict('p1', {
      writerId: conflict!.writerId, savedAt: conflict!.savedAt, baseRevision: conflict!.baseRevision,
    })).toBe(true);
    expect(await db.loadProjectConflict('p1')).toBeNull();
    expect(await db.clearProjectConflict('p1', {})).toBe(false); // identité vide : refus
  });
});

describe('4. forceSaveProjectId désarmé après la première tentative', () => {
  it('désarmement avant l’écriture, donc aussi en cas d’échec', () => {
    const session = read('src/state/session.ts');
    const disarm = session.indexOf('if (force) forceSaveProjectId = null;');
    const write = session.indexOf('await db.saveProjectAndSamples(');
    expect(disarm).toBeGreaterThan(-1);
    expect(disarm).toBeLessThan(write);
    expect(session).toContain('force ? { force: true } : {}');
    expect(session).not.toContain('if (forceSaveProjectId === project.id) forceSaveProjectId = null;');
  });
});

describe('5. course démarrage aiStore : epoch d’effacement', () => {
  it('filterVaultKeysByEpoch écarte la clé effacée pendant le chargement', () => {
    const atStart = new Map([['groq', 0], ['openrouter', 2]]);
    const now = new Map([['groq', 1], ['openrouter', 2]]); // groq effacée entre-temps
    expect(filterVaultKeysByEpoch({ groq: 'ancienne', openrouter: 'ok' }, atStart, now))
      .toEqual({ openrouter: 'ok' });
    expect(filterVaultKeysByEpoch({ gemini: 'ok' }, new Map(), new Map())).toEqual({ gemini: 'ok' });
  });

  it('aiStore : epoch incrémenté à l’effacement, merge filtré, migration gardée', () => {
    const aiStore = read('src/crewos/core/aiStore.tsx');
    expect(aiStore).toContain('bumpKeyEpoch(id);');
    expect(aiStore).toContain('filterVaultKeysByEpoch(fromVault, epochAtStart, keyEpochRef.current)');
    expect(aiStore).not.toContain('setKeys((prev) => ({ ...prev, ...fromVault }))');
  });
});

describe('6. P3 : wording none sans coffre, consentement basic false explicite', () => {
  beforeEach(() => { vault.clear(); });

  it('loadSecretAiKey/loadSecretKey : basic + consentement false = aucun chargement', async () => {
    kind = 'basic';
    vault.set('ai-gateway-api-key', 'cle-ai');
    vault.set('anthropic-api-key', 'cle-anthropic');
    expect(await loadSecretAiKey(false)).toBeNull();
    expect(await loadSecretKey(false)).toBeNull();
    expect(await loadSecretAiKey(true)).toBe('cle-ai');
    expect(await loadSecretAiKey(undefined)).toBe('cle-ai'); // migration douce
    kind = 'none';
    expect(await loadSecretAiKey(true)).toBeNull();
    const session = read('src/state/session.ts');
    expect(session).toContain('loadSecretAiKey(useStore.getState().settings.aiClearKeyConsent)');
  });

  it('note d’effacement mode none : aucune prétention coffre', () => {
    const note = freeProviderEraseNote('erased', true, false);
    expect(note).toContain('Aucun coffre sur cet appareil');
    expect(note).not.toContain('vérifié par relecture');
    expect(freeProviderEraseNote('erased', true, true)).toContain('vérifié par relecture');
    const settings = read('src/ui/views/SettingsView.tsx');
    expect(settings).toContain('Aucun coffre sur cet appareil');
    expect(settings).toContain("secretStoreKind() !== 'none'");
  });
});
