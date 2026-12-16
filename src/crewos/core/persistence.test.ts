import { describe, expect, it } from 'vitest';
import {
  WorkspacePersistence, checksum, collectReferencedBlobKeys, createEncryptedFullBackup,
  createFullBackup, decryptBackupForRestore,
  encodeEnvelope, isQuotaError, memoryBackend, parseFullBackup,
  parseStoredWorkspace, restoreFullBackup, type KvBackend,
} from './persistence';
import { createInitialState, exportBundle } from './workspace';
import type { WorkspaceState } from './types';

function stateWithNote(title: string): WorkspaceState {
  const state = createInitialState();
  state.notes = [{
    id: 'note-test', title, body: 'corps', tags: [], sourceApp: 'mindcrew',
    createdAt: 1, updatedAt: 1,
  }];
  return state;
}

function quotaError(): Error {
  const e = new Error('quota');
  e.name = 'QuotaExceededError';
  return e;
}

/** Backend mémoire dont les écritures peuvent échouer sur commande. */
function flakyBackend() {
  const inner = memoryBackend();
  const quarantine = new Map<string, string>();
  const failures: Error[] = [];
  const backend: KvBackend = {
    name: 'memory',
    get: inner.get,
    putMany: async (entries) => {
      const failure = failures.shift();
      if (failure) throw failure;
      await inner.putMany(entries);
    },
    delete: inner.delete,
    quarantinePut: async (k, v) => void quarantine.set(k, v),
    quarantineList: async () => [...quarantine].map(([key, value]) => ({ key, value })),
    quarantineDelete: async (k) => void quarantine.delete(k),
  };
  return {
    backend,
    inner,
    failNext: (...errors: Error[]) => failures.push(...errors),
    quarantine,
  };
}

describe('enveloppe et migrations de format', () => {
  it('round-trip enveloppe v2 avec checksum', () => {
    const state = stateWithNote('Bonjour');
    const parsed = parseStoredWorkspace(encodeEnvelope(state, 42));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.source).toBe('envelope');
      expect(parsed.savedAt).toBe(42);
      expect(parsed.state.notes[0]?.title).toBe('Bonjour');
    }
  });

  it('détecte une altération via checksum', () => {
    const raw = encodeEnvelope(stateWithNote('Intact'));
    const tampered = raw.replace('Intact', 'Piraté');
    const parsed = parseStoredWorkspace(tampered);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason).toMatch(/Checksum/);
  });

  it('migre l’ancien état brut localStorage v1', () => {
    const parsed = parseStoredWorkspace(JSON.stringify(stateWithNote('Legacy')));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.source).toBe('legacy-raw');
  });

  it('migre l’ancien bundle SyncBridge v1', () => {
    const parsed = parseStoredWorkspace(JSON.stringify(exportBundle(stateWithNote('Bundle'))));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.source).toBe('legacy-bundle');
  });

  it('refuse JSON tronqué et format inconnu avec raison', () => {
    expect(parseStoredWorkspace('{"format":"crewos-workspace","state":{').ok).toBe(false);
    expect(parseStoredWorkspace('{"format":"autre"}').ok).toBe(false);
    expect(parseStoredWorkspace('[]').ok).toBe(false);
  });

  it('signale les versions futures sans les confondre avec de la corruption', () => {
    const futureState = { ...stateWithNote('Futur'), version: 2 };
    const parsed = parseStoredWorkspace(JSON.stringify(futureState));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.futureVersion).toBe(true);

    const envelope = JSON.parse(encodeEnvelope(stateWithNote('Futur'))) as Record<string, unknown>;
    envelope.envelopeVersion = 99;
    const parsed2 = parseStoredWorkspace(JSON.stringify(envelope));
    expect(parsed2.ok).toBe(false);
    if (!parsed2.ok) expect(parsed2.futureVersion).toBe(true);
  });
});

describe('WorkspacePersistence : slots A/B, quarantaine, reprise', () => {
  it('sauvegarde puis recharge, avec rotation previous', async () => {
    const { backend, inner } = flakyBackend();
    const persistence = new WorkspacePersistence(backend);
    expect((await persistence.load()).state).toBeNull();

    expect(await persistence.save(stateWithNote('Un'))).toBe(true);
    expect(await persistence.save(stateWithNote('Deux'))).toBe(true);
    // Backend mémoire (tests) = dégradé assumé ; en réel, IndexedDB donne 'saved'.
    expect(persistence.getStatus().phase).toBe('degraded');
    expect(persistence.getStatus().dirty).toBe(false);

    const previous = parseStoredWorkspace(inner.dump().get('workspace:previous') ?? '');
    expect(previous.ok && previous.state.notes[0]?.title).toBe('Un');

    const reloaded = new WorkspacePersistence(backend);
    const outcome = await reloaded.load();
    expect(outcome.state?.notes[0]?.title).toBe('Deux');
    expect(outcome.recovered).toBe(false);
  });

  it('current corrompu : quarantaine + restauration previous + réparation', async () => {
    const { backend, inner, quarantine } = flakyBackend();
    const persistence = new WorkspacePersistence(backend);
    await persistence.load();
    await persistence.save(stateWithNote('Bon'));
    await persistence.save(stateWithNote('Plus récent'));
    // Crash pendant l'écriture : current tronqué.
    await inner.putMany([['workspace:current', '{"format":"crewos-workspace","state":{"notes":[']]);

    const reloaded = new WorkspacePersistence(backend);
    const outcome = await reloaded.load();
    expect(outcome.recovered).toBe(true);
    expect(outcome.source).toBe('previous');
    expect(outcome.state?.notes[0]?.title).toBe('Bon');
    expect(reloaded.getStatus().phase).toBe('recovered');
    // La corruption n'a pas été jetée : elle est en quarantaine.
    expect(quarantine.size).toBe(1);
    const [entry] = await reloaded.listQuarantine();
    expect(entry?.origin).toBe('workspace:current');
    // current réparé depuis previous.
    const repaired = parseStoredWorkspace(inner.dump().get('workspace:current') ?? '');
    expect(repaired.ok && repaired.state.notes[0]?.title).toBe('Bon');
  });

  it('les deux slots corrompus : quarantaine des deux, démarrage neuf explicite', async () => {
    const { backend, inner, quarantine } = flakyBackend();
    await inner.putMany([
      ['workspace:current', 'pas du json'],
      ['workspace:previous', '{"format":"inconnu"}'],
    ]);
    const persistence = new WorkspacePersistence(backend);
    const outcome = await persistence.load();
    expect(outcome.state).toBeNull();
    expect(outcome.recovered).toBe(true);
    expect(outcome.message).toMatch(/quarantaine/);
    expect(quarantine.size).toBe(2);
  });

  it('migration legacy : lu, puis clé effacée seulement après écriture réussie', async () => {
    const { backend } = flakyBackend();
    let legacy: string | null = JSON.stringify(stateWithNote('Ancien'));
    const persistence = new WorkspacePersistence(backend, {
      legacy: { read: () => legacy, clear: () => { legacy = null; } },
    });
    const outcome = await persistence.load();
    expect(outcome.source).toBe('legacy');
    expect(outcome.migrated).toBe(true);
    expect(legacy).not.toBeNull(); // pas encore migré sur disque
    expect(await persistence.save(outcome.state!)).toBe(true);
    expect(legacy).toBeNull();
  });

  it('legacy corrompu : quarantaine, clé d’origine conservée', async () => {
    const { backend, quarantine } = flakyBackend();
    let cleared = false;
    const persistence = new WorkspacePersistence(backend, {
      legacy: { read: () => '{"version":1,"notes":[', clear: () => { cleared = true; } },
    });
    const outcome = await persistence.load();
    expect(outcome.state).toBeNull();
    expect(quarantine.size).toBe(1);
    expect(cleared).toBe(false);
  });

  it('données d’une version future : lecture seule, aucun écrasement', async () => {
    const { backend, inner } = flakyBackend();
    const futureRaw = JSON.stringify({ ...stateWithNote('Futur'), version: 2 });
    await inner.putMany([['workspace:current', futureRaw]]);
    const persistence = new WorkspacePersistence(backend);
    const outcome = await persistence.load();
    expect(outcome.readOnlyFuture).toBe(true);
    expect(persistence.getStatus().phase).toBe('readonly-future');

    expect(await persistence.save(stateWithNote('Écrasement'))).toBe(false);
    expect(inner.dump().get('workspace:current')).toBe(futureRaw);

    // Échappatoire explicite : copie en quarantaine puis écriture autorisée.
    await persistence.forceOverwriteFuture();
    expect(await persistence.save(stateWithNote('Nouveau départ'))).toBe(true);
    expect((await persistence.listQuarantine()).length).toBe(1);
  });

  it('quota plein : purge quarantaine, nouvel essai, statut explicite', async () => {
    const { backend, failNext } = flakyBackend();
    const persistence = new WorkspacePersistence(backend);
    await persistence.load();
    await persistence.quarantine('x'.repeat(100), 'test', 'test');
    await persistence.quarantine('y'.repeat(100), 'test', 'test');
    failNext(quotaError());
    expect(await persistence.save(stateWithNote('Quota'))).toBe(true);
    expect(persistence.getStatus().message).toMatch(/Quota/);
    expect((await persistence.listQuarantine()).length).toBe(1);
  });

  it('quota persistant : échec explicite, dirty, rien de prétendu sauvegardé', async () => {
    const { backend, failNext } = flakyBackend();
    const persistence = new WorkspacePersistence(backend);
    await persistence.load();
    failNext(quotaError(), quotaError());
    expect(await persistence.save(stateWithNote('Trop gros'))).toBe(false);
    const status = persistence.getStatus();
    expect(status.phase).toBe('quota');
    expect(status.dirty).toBe(true);
    expect(status.message).toMatch(/PAS sauvegardées/);
    // Reprise : la sauvegarde suivante réussit et nettoie le statut.
    expect(await persistence.save(stateWithNote('Trop gros'))).toBe(true);
    expect(persistence.getStatus().dirty).toBe(false);
  });

  it('erreur transitoire : statut error puis reprise à la sauvegarde suivante', async () => {
    const { backend, failNext } = flakyBackend();
    const persistence = new WorkspacePersistence(backend);
    await persistence.load();
    failNext(new Error('disque occupé'));
    expect(await persistence.save(stateWithNote('A'))).toBe(false);
    expect(persistence.getStatus().phase).toBe('error');
    expect(await persistence.save(stateWithNote('A'))).toBe(true);
    expect(persistence.getStatus().phase).toBe('degraded'); // backend mémoire de test
  });

  it('sauvegardes concurrentes coalescées : le dernier état gagne, dans l’ordre', async () => {
    const { backend, inner } = flakyBackend();
    const persistence = new WorkspacePersistence(backend);
    await persistence.load();
    const results = await Promise.all([
      persistence.save(stateWithNote('1')),
      persistence.save(stateWithNote('2')),
      persistence.save(stateWithNote('3')),
    ]);
    expect(results).toEqual([true, true, true]);
    await persistence.flush();
    const current = parseStoredWorkspace(inner.dump().get('workspace:current') ?? '');
    expect(current.ok && current.state.notes[0]?.title).toBe('3');
  });

  it('quarantaine bornée en nombre et exportable', async () => {
    const { backend } = flakyBackend();
    let tick = 0;
    const persistence = new WorkspacePersistence(backend, { now: () => ++tick });
    for (let i = 0; i < 8; i++) await persistence.quarantine(`corrompu-${i}`, 'test', 'slot');
    const list = await persistence.listQuarantine();
    expect(list.length).toBe(5);
    const exported = JSON.parse(await persistence.exportQuarantine()) as { entries: unknown[] };
    expect(exported.entries.length).toBe(5);
    expect(await persistence.pruneQuarantine(0)).toBe(5);
    expect((await persistence.listQuarantine()).length).toBe(0);
  });

  it('snapshot pré-restauration récupérable', async () => {
    const { backend } = flakyBackend();
    const persistence = new WorkspacePersistence(backend);
    await persistence.load();
    await persistence.save(stateWithNote('Avant'));
    await persistence.snapshotPreRestore(stateWithNote('Avant'));
    await persistence.save(stateWithNote('Après'));
    const snapshot = await persistence.loadPreRestore();
    expect(snapshot?.notes[0]?.title).toBe('Avant');
  });
});

describe('backup complet bout-en-bout', () => {
  function stateWithBlobs(): WorkspaceState {
    const state = stateWithNote('Backup');
    state.samples = [{
      id: 'sample-1', name: 'kick', kind: 'file', type: 'kick', blobKey: 'blob-kick',
      mime: 'audio/wav', sizeBytes: 4, durationSec: 1, peaks: [], tags: [],
      favorite: false, sourceApp: 'samplevault', createdAt: 1, updatedAt: 1,
    }];
    state.ideas = [{
      id: 'idea-1', title: 'idée vocale', body: '', status: 'brute', tags: [],
      sourceApp: 'ideacatcher', createdAt: 1, updatedAt: 1,
      audioBlobKey: 'blob-voix', audioDurationSec: 2,
    } as unknown as WorkspaceState['ideas'][number]];
    return state;
  }

  it('collecte les clés référencées (samples, idées, modules imbriqués)', () => {
    const state = stateWithBlobs();
    state.snapshots = [{
      id: 'snap-1', collection: 'snapshots', title: 's', status: 'ok', notes: '',
      tags: [], linkedIds: [], sourceApp: 'backupmesh', createdAt: 1, updatedAt: 1,
      data: { state: { samples: [{ blobKey: 'blob-imbriqué' }] } },
    } as unknown as WorkspaceState['snapshots'][number]];
    expect(collectReferencedBlobKeys(state).sort()).toEqual(
      ['blob-imbriqué', 'blob-kick', 'blob-voix'].sort(),
    );
  });

  it('export → restauration : état et audio binaire identiques, manquants listés', async () => {
    const state = stateWithBlobs();
    const audio = new Uint8Array([0, 1, 2, 250, 251, 255, 10, 13]);
    const store = new Map<string, Blob>([
      ['blob-kick', new Blob([audio.slice()], { type: 'audio/wav' })],
      // blob-voix absent du stockage : doit être listé, pas passé sous silence.
    ]);
    const backup = await createFullBackup(state, async (k) => store.get(k) ?? null);
    expect(backup.includedBlobKeys).toEqual(['blob-kick']);
    expect(backup.missingBlobKeys).toEqual(['blob-voix']);

    const { backend } = flakyBackend();
    const persistence = new WorkspacePersistence(backend);
    await persistence.load();
    const restoredBlobs = new Map<string, Blob>();
    const result = await restoreFullBackup(backup.json, {
      currentState: stateWithNote('Actuel'),
      persistence,
      putBlobFn: async (k, b) => void restoredBlobs.set(k, b),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.state.notes[0]?.title).toBe('Backup');
      expect(result.missingBlobKeys).toEqual(['blob-voix']);
    }
    const restored = new Uint8Array(await restoredBlobs.get('blob-kick')!.arrayBuffer());
    expect([...restored]).toEqual([...audio]);
    // Snapshot de l'état d'avant restauration conservé.
    expect((await persistence.loadPreRestore())?.notes[0]?.title).toBe('Actuel');
  });

  it('backup altéré : refusé avant la moindre écriture', async () => {
    const backup = await createFullBackup(stateWithBlobs(), async () =>
      new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' }));
    const tampered = backup.json.replace('Backup', 'Piraté');
    expect(parseFullBackup(tampered).ok).toBe(false);

    const { backend } = flakyBackend();
    const persistence = new WorkspacePersistence(backend);
    await persistence.load();
    let writes = 0;
    const result = await restoreFullBackup(tampered, {
      currentState: stateWithNote('Actuel'),
      persistence,
      putBlobFn: async () => { writes++; },
    });
    expect(result.ok).toBe(false);
    expect(writes).toBe(0);
    expect(await persistence.loadPreRestore()).toBeNull();
  });

  it('échec d’écriture audio en cours : ancien état conservé, snapshot présent', async () => {
    const backup = await createFullBackup(stateWithBlobs(), async () =>
      new Blob([new Uint8Array([9])], { type: 'audio/wav' }));
    const { backend } = flakyBackend();
    const persistence = new WorkspacePersistence(backend);
    await persistence.load();
    const result = await restoreFullBackup(backup.json, {
      currentState: stateWithNote('Actuel'),
      persistence,
      putBlobFn: async () => { throw quotaError(); },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/ancien workspace reste en place/);
    expect((await persistence.loadPreRestore())?.notes[0]?.title).toBe('Actuel');
  });

  it('ancien bundle restaurable, signalé sans audio', async () => {
    const legacy = JSON.stringify(exportBundle(stateWithBlobs()));
    const parsed = parseFullBackup(legacy);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.legacyWithoutAudio).toBe(true);
      expect(parsed.missingBlobKeys.sort()).toEqual(['blob-kick', 'blob-voix']);
    }
  });

  it('backup contenant un secret refusé dès l’export (jamais un fichier irrestaurable)', async () => {
    const state = stateWithNote('Secret');
    (state.notes[0] as unknown as Record<string, unknown>).apiKey = 'sk-test';
    await expect(createFullBackup(state, async () => null)).rejects.toThrow(/secret/);
  });

  it('checksum stable et sensible', () => {
    expect(checksum('abc')).toBe(checksum('abc'));
    expect(checksum('abc')).not.toBe(checksum('abd'));
    expect(isQuotaError(quotaError())).toBe(true);
    expect(isQuotaError(new Error('autre'))).toBe(false);
  });
});


describe('vague 4 : plafond interne vs import externe (P0)', () => {
  function bigState(mib: number, title = 'Gros'): WorkspaceState {
    const state = stateWithNote(title);
    // Corps de note > plafond externe (5 Mo) et > limite de chaîne externe
    // (100 k) : exactement le workspace légitime qui « brickait » à la relecture.
    state.notes[0]!.body = 'x'.repeat(mib * 1024 * 1024);
    return state;
  }

  it.each([6, 50])('round-trip slot interne %i Mo : écrit puis relu sans refus', async (mib) => {
    const { backend } = flakyBackend();
    const persistence = new WorkspacePersistence(backend, { writerId: 'tab-big' });
    await persistence.load();
    expect(await persistence.save(bigState(mib))).toBe(true);
    const reloaded = new WorkspacePersistence(backend, { writerId: 'tab-big-2' });
    const outcome = await reloaded.load();
    expect(outcome.state?.notes[0]?.body.length).toBe(mib * 1024 * 1024);
    expect(outcome.recovered).toBe(false);
  });

  it('snapshot d’état complet > 5 Mo : relu, et restauration de snapshot validée en interne', async () => {
    const { validateBundle, validateInternalWorkspaceState } = await import('./workspace');
    const state = bigState(6, 'Avec snapshot');
    const snap = JSON.parse(JSON.stringify(state)) as Record<string, unknown>;
    delete snap.snapshots; delete snap.backups; delete snap.automations;
    state.snapshots = [{
      id: 'snap-big', collection: 'snapshots', title: 'Snapshot complet', status: 'ok', notes: '',
      tags: [], linkedIds: [], sourceApp: 'timecapsule', createdAt: 1, updatedAt: 1,
      data: { state: snap },
    } as unknown as WorkspaceState['snapshots'][number]];
    // L'import externe du même contenu reste refusé (borne anti-DoS) …
    expect(validateBundle(JSON.stringify(exportBundle(state))).ok).toBe(false);
    // … mais la validation interne du snapshot embarqué passe.
    const embedded = (state.snapshots[0]!.data as { state: unknown }).state;
    expect(validateInternalWorkspaceState(embedded).ok).toBe(true);
    // Et le slot qui contient ce snapshot se relit.
    const { backend } = flakyBackend();
    const persistence = new WorkspacePersistence(backend);
    await persistence.load();
    expect(await persistence.save(state)).toBe(true);
    const outcome = await new WorkspacePersistence(backend).load();
    expect(outcome.state?.snapshots).toHaveLength(1);
    expect(outcome.state?.notes[0]?.body.length).toBe(6 * 1024 * 1024);
  });

  it('backup complet > 5 Mo : export → parse → restauration bout-en-bout', async () => {
    const state = bigState(6, 'Backup gros');
    state.samples = [{
      id: 'sample-1', name: 'kick', kind: 'file', type: 'kick', blobKey: 'blob-kick',
      mime: 'audio/wav', sizeBytes: 3, durationSec: 1, peaks: [], tags: [],
      favorite: false, sourceApp: 'samplevault', createdAt: 1, updatedAt: 1,
    }];
    const backup = await createFullBackup(state, async () =>
      new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' }));
    expect(backup.chars).toBeGreaterThan(5 * 1024 * 1024);
    expect(parseFullBackup(backup.json).ok).toBe(true);

    const { backend } = flakyBackend();
    const persistence = new WorkspacePersistence(backend);
    await persistence.load();
    await persistence.save(stateWithNote('Actuel'));
    const restoredBlobs = new Map<string, Blob>();
    const result = await restoreFullBackup(backup.json, {
      currentState: stateWithNote('Actuel'),
      persistence,
      putBlobFn: async (k, b) => void restoredBlobs.set(k, b),
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.state.notes[0]?.body.length).toBe(6 * 1024 * 1024);
    expect(restoredBlobs.has('blob-kick')).toBe(true);
    // Le snapshot pré-restauration survit au replace + aux sauvegardes suivantes.
    expect(await persistence.save(bigState(6, 'Backup gros'))).toBe(true);
    expect((await persistence.loadPreRestore())?.notes[0]?.title).toBe('Actuel');
  });
});

describe('vague 4 : garde multi-onglet par révision', () => {
  it('un onglet périmé n’écrase pas le plus récent : conflit conservé, rien de perdu', async () => {
    const { backend, inner } = flakyBackend();
    const tabA = new WorkspacePersistence(backend, { writerId: 'tab-a', broadcast: false });
    const tabB = new WorkspacePersistence(backend, { writerId: 'tab-b', broadcast: false });
    await tabA.load();
    expect(await tabA.save(stateWithNote('Base'))).toBe(true);
    await tabB.load();

    expect(await tabA.save(stateWithNote('A plus récent'))).toBe(true);
    // B est basé sur l'ancienne révision : son écriture est refusée, pas appliquée.
    expect(await tabB.save(stateWithNote('B périmé'))).toBe(false);
    expect(tabB.getStatus().phase).toBe('conflict');
    const current = parseStoredWorkspace(inner.dump().get('workspace:current') ?? '');
    expect(current.ok && current.state.notes[0]?.title).toBe('A plus récent');
    // Le travail de B est conservé tel quel dans le slot conflit.
    expect((await tabB.loadConflict())?.notes[0]?.title).toBe('B périmé');
    // B recharge la version récente, puis peut de nouveau sauvegarder.
    const outcome = await tabB.load();
    expect(outcome.state?.notes[0]?.title).toBe('A plus récent');
    expect(await tabB.save(stateWithNote('B reparti de A'))).toBe(true);
    const after = parseStoredWorkspace(inner.dump().get('workspace:current') ?? '');
    expect(after.ok && after.state.notes[0]?.title).toBe('B reparti de A');
  });

  it('signal externe : adoption si propre, alerte conflit si modifications en cours', async () => {
    const { backend } = flakyBackend();
    const tab = new WorkspacePersistence(backend, { writerId: 'tab-x', broadcast: false });
    await tab.load();
    await tab.save(stateWithNote('Base'));
    let adopted = 0;
    tab.setExternalChangeHandler(() => { adopted++; });
    tab.handleExternalSave(tab.revision + 1, 'tab-y');
    expect(adopted).toBe(1);
    // Notre propre écriture ne nous réveille pas.
    tab.handleExternalSave(tab.revision + 5, 'tab-x');
    expect(adopted).toBe(1);
  });

  it('restauration refusée si un autre onglet a écrit entre-temps', async () => {
    const { backend } = flakyBackend();
    const tabA = new WorkspacePersistence(backend, { writerId: 'tab-a', broadcast: false });
    const tabB = new WorkspacePersistence(backend, { writerId: 'tab-b', broadcast: false });
    await tabA.load();
    await tabA.save(stateWithNote('Base'));
    await tabB.load();
    await tabA.save(stateWithNote('A plus récent'));
    const backup = await createFullBackup(stateWithNote('Backup'), async () => null);
    const result = await restoreFullBackup(backup.json, {
      currentState: stateWithNote('Base'),
      persistence: tabB,
      putBlobFn: async () => undefined,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/autre onglet/);
    expect(await tabB.loadPreRestore()).toBeNull();
  });

  it('snapshot pré-restauration : échange aller-retour (restorePreRestore)', async () => {
    const { backend } = flakyBackend();
    const persistence = new WorkspacePersistence(backend, { broadcast: false });
    await persistence.load();
    await persistence.save(stateWithNote('Avant'));
    await persistence.snapshotPreRestore(stateWithNote('Avant'));
    await persistence.save(stateWithNote('Après'));
    const restored = await persistence.restorePreRestore(stateWithNote('Après'));
    expect(restored?.notes[0]?.title).toBe('Avant');
    // L'état « Après » est devenu le snapshot : second échange = annulation.
    expect((await persistence.loadPreRestore())?.notes[0]?.title).toBe('Après');
  });
});

describe('vague 4 : scan anti-secret aux frontières seulement', () => {
  it('une note contenant un motif de clé se relit en interne, mais ne part pas en backup', async () => {
    const state = stateWithNote('Note perso');
    state.notes[0]!.body = 'rappel: sk-ant-1234567890abcdefghij (exemple)';
    const { backend } = flakyBackend();
    const persistence = new WorkspacePersistence(backend, { broadcast: false });
    await persistence.load();
    expect(await persistence.save(state)).toBe(true);
    const outcome = await new WorkspacePersistence(backend, { broadcast: false }).load();
    expect(outcome.state?.notes[0]?.title).toBe('Note perso');
    await expect(createFullBackup(state, async () => null)).rejects.toThrow(/secret/);
  });
});


describe('vague 4 : backup chiffré gros volume + verrou d’écriture', () => {
  it('backup chiffré > 5 Mo : export chiffré → déchiffrement → validation', async () => {
    const state = stateWithNote('Chiffré gros');
    state.notes[0]!.body = 'y'.repeat(6 * 1024 * 1024);
    const encrypted = await createEncryptedFullBackup(state, async () => null, 'passphrase-test');
    expect(encrypted.encryptedJson.length).toBeGreaterThan(5 * 1024 * 1024);
    const parsed = await decryptBackupForRestore(encrypted.encryptedJson, 'passphrase-test');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.state.notes[0]?.body.length).toBe(6 * 1024 * 1024);
  });

  it('les écritures passent par le verrou injecté (Web Locks en navigateur)', async () => {
    const { backend } = flakyBackend();
    let lockCalls = 0;
    const persistence = new WorkspacePersistence(backend, {
      broadcast: false,
      lock: async (fn) => { lockCalls++; return fn(); },
    });
    await persistence.load();
    expect(await persistence.save(stateWithNote('Verrouillé'))).toBe(true);
    expect(lockCalls).toBe(1);
  });
});
