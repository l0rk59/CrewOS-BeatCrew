import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  loadLocalJson, persistLocalJson, removeLocal, resetStorageAlertDedupe, setStorageAlertHandler,
} from './storage-alerts';
import { QUARANTINE_PREFIX, type QuarantineStorage } from './quarantine';

function fakeStorage(initial: Record<string, string> = {}, failSet = false): QuarantineStorage & { map: Map<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { if (failSet) throw new Error('QuotaExceededError'); map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
}

afterEach(() => {
  setStorageAlertHandler(null);
  resetStorageAlertDedupe();
  vi.restoreAllMocks();
});

describe('storage-alerts', () => {
  it('quota plein : persist renvoie false et alerte une fois (dédupliqué)', () => {
    const alerts: string[] = [];
    setStorageAlertHandler((m) => alerts.push(m));
    const storage = fakeStorage({}, true);
    expect(persistLocalJson('k', { a: 1 }, 'le rack d’effets', storage)).toBe(false);
    expect(persistLocalJson('k', { a: 2 }, 'le rack d’effets', storage)).toBe(false);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain('rack d’effets');
    expect(alerts[0]).toContain('quota');
  });

  it('JSON corrompu : quarantaine + alerte + fallback', () => {
    const alerts: string[] = [];
    setStorageAlertHandler((m) => alerts.push(m));
    const storage = fakeStorage({ 'beatcrew.autonomous-studio.v1': '{cassé' });
    const value = loadLocalJson('beatcrew.autonomous-studio.v1', { ok: true }, {
      label: 'l’état autonome', storage,
    });
    expect(value).toEqual({ ok: true });
    expect([...storage.map.keys()].some((k) => k.startsWith(QUARANTINE_PREFIX))).toBe(true);
    expect(alerts[0]).toContain('quarantaine');
  });

  it('secrets : jamais de copie en quarantaine', () => {
    const alerts: string[] = [];
    setStorageAlertHandler((m) => alerts.push(m));
    const storage = fakeStorage({ 'crewos-ai-keys-local': '{"groq":"sk-secret-cassé' });
    const value = loadLocalJson('crewos-ai-keys-local', {}, {
      label: 'les clés IA CrewOS', quarantine: false, storage,
    });
    expect(value).toEqual({});
    expect([...storage.map.keys()].some((k) => k.startsWith(QUARANTINE_PREFIX))).toBe(false);
    expect(alerts.join(' ')).not.toContain('sk-secret');
  });

  it('absent ou valide : fallback/valeur sans alerte ; removeLocal honnête', () => {
    const alerts: string[] = [];
    setStorageAlertHandler((m) => alerts.push(m));
    const storage = fakeStorage({ k: '{"a":1}' });
    expect(loadLocalJson('absent', 42, { label: 'x', storage })).toBe(42);
    expect(loadLocalJson('k', null, { label: 'x', storage })).toEqual({ a: 1 });
    expect(removeLocal('k', 'x', storage)).toBe(true);
    expect(alerts).toHaveLength(0);
  });
});
