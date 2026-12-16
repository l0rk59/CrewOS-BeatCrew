import { describe, expect, it } from 'vitest';
import { listQuarantine, quarantineRaw, type QuarantineStorage } from './quarantine';

function fakeStorage(failWrites = false): QuarantineStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      if (failWrites) throw new Error('QuotaExceededError');
      map.set(k, v);
    },
    removeItem: (k) => void map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

describe('quarantaine localStorage (session/réglages)', () => {
  it('copie le contenu illisible sans toucher à la clé d’origine', () => {
    const storage = fakeStorage();
    storage.map.set('beatcrew.taste', '{"genres":{');
    expect(quarantineRaw('beatcrew.taste', '{"genres":{', 'JSON corrompu', undefined, storage, 1000)).toBe(true);
    expect(storage.map.get('beatcrew.taste')).toBe('{"genres":{');
    const list = listQuarantine(storage);
    expect(list).toHaveLength(1);
    expect(list[0]?.originKey).toBe('beatcrew.taste');
  });

  it('expurge les secrets avant copie', () => {
    const storage = fakeStorage();
    const raw = '{"apiKey":"sk-secret","model":"x"';
    quarantineRaw('beatcrew.settings', raw, 'corrompu', (t) =>
      t.replace(/"(apiKey|aiApiKey)"\s*:\s*"[^"]*"/g, '"$1":"[expurgé]"'), storage, 1000);
    const [entry] = [...storage.map.values()];
    expect(entry).not.toContain('sk-secret');
    expect(entry).toContain('[expurgé]');
  });

  it('bornée à 5 entrées, les plus anciennes partent', () => {
    const storage = fakeStorage();
    for (let i = 0; i < 8; i++) {
      quarantineRaw('k', `corrompu-${i}`, 'test', undefined, storage, 1000 + i);
    }
    expect(listQuarantine(storage)).toHaveLength(5);
  });

  it('quota plein : renvoie false au lieu de prétendre avoir gardé la copie', () => {
    const storage = fakeStorage(true);
    expect(quarantineRaw('k', 'x', 'test', undefined, storage, 1000)).toBe(false);
  });
});
