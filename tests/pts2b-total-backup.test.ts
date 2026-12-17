// Point 8 : sécurité totale — sauvegarde chiffrée historique DAG +
// samples + workspace, restauration par fusion vérifiée.
import { describe, expect, it } from 'vitest';
import {
  appendLocal, exportSyncBundle, MemoryVersionStore, mergeVersions, entityState,
} from '../src/sync/engine';
import {
  buildTotalBackup, decryptTotalBackup, encryptTotalBackup,
} from '../src/sync/total-backup';
import { encryptText } from '../src/crewos/core/phase';

function syncBundleFixture(): string {
  const store = new MemoryVersionStore();
  appendLocal(store, { entityId: 'p1', kind: 'project', deviceId: 'xiaomi', payload: '{"name":"V1"}', createdAt: 1000 });
  appendLocal(store, { entityId: 'p1', kind: 'project', deviceId: 'xiaomi', payload: '{"name":"V2"}', createdAt: 2000 });
  appendLocal(store, { entityId: 'sample:s1', kind: 'sample', deviceId: 'xiaomi', payload: 'UklGRg==', createdAt: 1500 });
  return exportSyncBundle(store, 'xiaomi', 3000);
}

describe('sauvegarde totale chiffrée (point 8)', () => {
  it('aller-retour : historique + workspace, manifeste compté juste', async () => {
    const backup = buildTotalBackup({
      syncBundle: syncBundleFixture(), workspaceBackup: '{"workspace":true}',
      deviceId: 'xiaomi', now: 4000,
    });
    expect(backup.manifest).toMatchObject({ versions: 3, projects: 1, samples: 1, workspaceIncluded: true });
    const encrypted = await encryptTotalBackup(backup, 'passphrase-test');
    expect(encrypted).not.toContain('{"name":"V2"}'); // rien en clair (le base64 peut contenir V2 par hasard)
    const parsed = await decryptTotalBackup(encrypted, 'passphrase-test');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.summary).toContain('3 version(s)');
      expect(parsed.backup.workspaceBackup).toBe('{"workspace":true}');
      // restauration = fusion DAG : l'historique complet revient
      const target = new MemoryVersionStore();
      const { parseSyncBundle } = await import('../src/sync/engine');
      const bundle = parseSyncBundle(parsed.backup.syncBundle);
      expect(bundle.ok).toBe(true);
      if (bundle.ok) {
        const report = mergeVersions(target, bundle.versions);
        expect(report.added).toBe(3);
        expect(entityState(target, 'p1').chosen?.payload).toBe('{"name":"V2"}');
      }
    }
  });

  it('mauvaise passphrase et fichier altéré refusés sans rien appliquer', async () => {
    const backup = buildTotalBackup({
      syncBundle: syncBundleFixture(), workspaceBackup: null, deviceId: 'pc', now: 1,
    });
    expect(backup.manifest.workspaceIncluded).toBe(false);
    const encrypted = await encryptTotalBackup(backup, 'bonne-passphrase');
    const wrong = await decryptTotalBackup(encrypted, 'mauvaise-passphrase');
    expect(wrong.ok).toBe(false);
    const tampered = encrypted.replace(/"cipher":"[A-Za-z0-9+/=]{8}/, '"cipher":"AAAAAAAA');
    expect((await decryptTotalBackup(tampered, 'bonne-passphrase')).ok).toBe(false);
    expect((await decryptTotalBackup('pas du json', 'bonne-passphrase')).ok).toBe(false);
  });

  it('manifeste incohérent / historique altéré détectés après déchiffrement', async () => {
    const backup = buildTotalBackup({
      syncBundle: syncBundleFixture(), workspaceBackup: null, deviceId: 'pc', now: 1,
    });
    const lying = { ...backup, manifest: { ...backup.manifest, versions: 99 } };
    const encrypted = await encryptText(JSON.stringify(lying), 'passphrase-test');
    const parsed = await decryptTotalBackup(encrypted, 'passphrase-test');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('incohérent');
  });

  it('historique illisible refusé dès la construction', () => {
    expect(() => buildTotalBackup({
      syncBundle: '{"format":"autre"}', workspaceBackup: null, deviceId: 'pc',
    })).toThrow(/historique illisible/);
  });
});
