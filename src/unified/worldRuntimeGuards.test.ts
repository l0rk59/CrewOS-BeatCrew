import { describe, expect, it } from 'vitest';
import grooves from '../agents/trained/grooves.json';
import progressions from '../agents/trained/progressions.json';
import references from '../agents/trained/references.json';
import { DATASET_PROVENANCE, datasetCommercialGate } from './datasetProvenance';
import { ALL_MUSIC_BLUEPRINTS } from './musicBlueprints';
import { PROJECT_TEMPLATES } from './templates';
import { blueprintById, blueprintForBrief, generateWorldCandidate } from '../crewos/core/worldMusic';
import { licenceAllowed, quarantineCheck, parseSpotifyCallback, spotifyAuthUrl, fetchSpotifyTasteMetadata } from '../crewos/core/spotify';
import { quotaDecision, validateCloudJob } from '../crewos/core/cloudMusic';
import { detectWebCaps, planModelInstall, MODEL_CATALOG } from '../crewos/core/modelRuntime';
import { failoverPlan, nodeEligible, pairingPayload, simulateCluster } from '../crewos/core/crewMesh';
import { defaultMeshNodes, failoverTask } from '../integration/crewmesh';
import { encryptText, decryptText } from '../crewos/core/phase';
import {
  createEncryptedFullBackup, decryptBackupForRestore,
} from '../crewos/core/persistence';
import { createInitialState, exportBundle } from '../crewos/core/workspace';

describe('provenance datasets embarqués', () => {
  it('registre aligné sur les JSON réels (pas de dérive silencieuse)', () => {
    expect(grooves.source).toContain('CC BY 4.0');
    expect(progressions.source).toContain('CC BY-NC 4.0');
    expect(references.source).toContain('Creative Commons');
    const byId = Object.fromEntries(DATASET_PROVENANCE.map((d) => [d.id, d]));
    expect(byId.grooves!.licence).toBe('CC BY 4.0');
    expect(byId.progressions!.commercial).toBe('a-valider');
    expect(byId.references!.commercial).toBe('a-valider');
  });
  it('gate commercial : NC/ND jamais présentés comme libres', () => {
    const gate = datasetCommercialGate(true);
    expect(gate.ok).toBe(false);
    expect(gate.blockers.join(' ')).toMatch(/Chordonomicon/);
    expect(datasetCommercialGate(false).ok).toBe(true);
    expect(gate.attributions.length).toBe(DATASET_PROVENANCE.length);
  });
});

describe('blueprints/templates monde : traditions séparées + provenance', () => {
  it('amapiano, gamelan, celtique, balkan, cinématique sont distincts', () => {
    expect(blueprintForBrief('amapiano log drum').id).toBe('amapiano');
    expect(blueprintForBrief('afrobeat collectif').id).toBe('afrobeat');
    expect(blueprintForBrief('gamelan pelog kenong').id).toBe('gamelan');
    expect(blueprintForBrief('koto shakuhachi').id).toBe('asie-est');
    expect(blueprintForBrief('balkan aksak 7/8').id).toBe('balkan-aksak');
    expect(blueprintForBrief('reel celtique bodhran').id).toBe('celtique');
    expect(blueprintForBrief('flamenco compas palmas').id).toBe('flamenco-celtique-balkan');
    expect(blueprintForBrief('cinématique orchestral').id).toBe('cinematique');
    expect(blueprintForBrief('jazz swing walking').id).toBe('jazz-classique');
    const aksak = generateWorldCandidate(blueprintById('balkan-aksak')!, { seed: 'a' });
    expect(aksak.drums.perc!.every((h) => [0, 4, 8].includes(h.step % 14))).toBe(true);
  });
  it('chaque blueprint/template porte culture, provenance, sensibilité', () => {
    for (const b of ALL_MUSIC_BLUEPRINTS) {
      expect(b.culture, b.id).toBeTruthy();
      expect(b.provenance, b.id).toMatch(/aucun enregistrement protégé/);
      expect(b.sensitivity, b.id).toBeTruthy();
    }
    expect(PROJECT_TEMPLATES.length).toBeGreaterThanOrEqual(16);
    for (const t of PROJECT_TEMPLATES) {
      expect(t.provenance, t.id).toBeTruthy();
      expect(t.sensitivity, t.id).toBeTruthy();
      expect(blueprintById(t.blueprintId) ?? ALL_MUSIC_BLUEPRINTS.find((b) => b.id === t.blueprintId), t.id).toBeTruthy();
    }
  });
});

describe('licences ressources / Spotify', () => {
  it('jetons licence : ND bloque, SA/BY consignés, sync pas un faux NC', () => {
    expect(licenceAllowed('CC BY-ND 4.0').ok).toBe(false);
    expect(licenceAllowed('CC BY-NC-ND 3.0').noDerivatives).toBe(true);
    const sa = licenceAllowed('CC BY-SA 4.0');
    expect(sa.ok).toBe(true); expect(sa.shareAlike).toBe(true); expect(sa.attributionRequired).toBe(true);
    expect(licenceAllowed('sync licence commerciale').nonCommercial).toBe(false);
    expect(licenceAllowed('CC0/CC BY/CC BY-NC par item').ok).toBe(false);
    expect(licenceAllowed('not royalty-free').ok).toBe(false);
  });
  it('quarantaine : archives, traversée, double extension, taille NaN refusées', () => {
    expect(quarantineCheck({ name: 'pack.zip', sizeBytes: 1000, licence: 'CC0', source: 'x' }).ok).toBe(false);
    expect(quarantineCheck({ name: '../kick.wav', sizeBytes: 1000, licence: 'CC0', source: 'x' }).ok).toBe(false);
    expect(quarantineCheck({ name: 'kick.exe.wav', sizeBytes: 1000, licence: 'CC0', source: 'x' }).ok).toBe(false);
    expect(quarantineCheck({ name: 'kick.wav', sizeBytes: Number.NaN, licence: 'CC0', source: 'x' }).ok).toBe(false);
    expect(quarantineCheck({ name: 'kick.wav', sizeBytes: 1000, licence: 'CC BY 4.0', source: 'x', sha256: 'abc' }).ok).toBe(false);
  });
  it('OAuth Spotify : state/redirect validés, 401/429 jamais silencieux', async () => {
    expect(parseSpotifyCallback('crewos://spotify?code=abc&state=', '').ok).toBe(false);
    expect(() => spotifyAuthUrl('cid', 'http://evil.example/cb', 'challenge', 'state1234state1234')).toThrow(/HTTPS/);
    const fetch401 = (async () => ({ ok: false, status: 401, headers: { get: () => null } })) as unknown as typeof fetch;
    await expect(fetchSpotifyTasteMetadata('tok', fetch401)).rejects.toThrow(/Token Spotify expiré ou révoqué/);
    const fetch429 = (async () => ({ ok: false, status: 429, headers: { get: () => '30' } })) as unknown as typeof fetch;
    await expect(fetchSpotifyTasteMetadata('tok', fetch429)).rejects.toThrow(/Quota Spotify atteint \(429\).*réessaie dans 30 s/);
  });
});

describe('cloud/runtime/cluster garde-fous', () => {
  it('quota NaN et job cloud invalide bloqués, clé en clair refusée', () => {
    expect(quotaDecision({ providerId: 'x', used: Number.NaN, limit: 10 }).allowed).toBe(false);
    expect(quotaDecision({ providerId: 'x', used: 0, limit: Number.NaN }).allowed).toBe(false);
    expect(validateCloudJob({ providerId: 'ace-step-15', prompt: ' ', durationSec: Number.NaN, commercial: false }).ok).toBe(false);
    expect(validateCloudJob({ providerId: 'stable-audio', prompt: 'trap instrumental', durationSec: 30, commercial: false, keyRef: 'sk-en-clair' }).ok).toBe(false);
    expect(validateCloudJob({ providerId: 'ace-step-15', prompt: 'trap instrumental', durationSec: 30, commercial: false, endpoint: 'http://example.com:8000' }).ok).toBe(false);
    expect(validateCloudJob({ providerId: 'ace-step-15', prompt: 'trap instrumental', durationSec: 30, commercial: false, endpoint: 'http://192.168.1.10:8000' }).ok).toBe(true);
  });
  it('runtime : capacités inconnues non inventées, hash et licence vérifiés', () => {
    const caps = detectWebCaps();
    expect(caps.freeStorageGb).toBe(0);
    const llm = MODEL_CATALOG.find((m) => m.id === 'llm-gguf-1b')!;
    expect(llm.commercial).toBe(false); // licence selon modèle ≠ commercial prouvé
    const android = { platform: 'android' as const, ramGb: 12, freeStorageGb: 700, webGpu: false, wasm: true };
    expect(planModelInstall(llm, android, { explicitConsent: true, licenseShown: true, hash: 'abc' }).ok).toBe(false);
    expect(planModelInstall(llm, android, { explicitConsent: true, licenseShown: true, hash: 'a'.repeat(64), commercialRelease: true }).ok).toBe(false);
  });
  it('cluster : simulation étiquetée, failover borné, heartbeat futur exclu', () => {
    const sim = simulateCluster(1_000_000);
    expect(sim.simulated).toBe(true);
    expect(sim.label).toMatch(/aucun appareil/);
    expect(pairingPayload('pc', '123456', 1_000_000).expiresAtMs).toBe(1_300_000);
    expect(() => pairingPayload('pc', 'abc')).toThrow();
    const exhausted = failoverPlan(sim.nodes, 'xiaomi', [{ id: 't', kind: 'mix-qc', payloadKb: 1, priority: 1, attempts: 3 }], 1_000_000);
    expect(exhausted.retriedTasks).toHaveLength(0);
    expect(exhausted.exhaustedTasks).toHaveLength(1);
    expect(nodeEligible({ ...sim.nodes[0]!, lastHeartbeatMs: 1_060_000 }, 1_000_000).eligible).toBe(false);
    expect(defaultMeshNodes().every((n) => n.simulated && n.label.includes('simulation'))).toBe(true);
    const fo = failoverTask(
      { id: 't', kind: 'render', title: 'R', payload: {}, ramMb: 1, estimatedSeconds: 1, priority: 1, attempts: 3 },
      defaultMeshNodes(), [],
    );
    expect(fo.assignment.nodeId).toBeNull();
  });
});

describe('BackupMesh chiffré = complet (audio inclus)', () => {
  it('round-trip chiffré avec blob audio, gros payload sans explosion de pile', async () => {
    const state = createInitialState();
    state.samples = [{
      id: 's1', name: 'kick.wav', kind: 'file', blobKey: 'blob-1', mime: 'audio/wav',
      sizeBytes: 4, durationSec: 1, peaks: [], type: 'kick', tags: [], favorite: false,
      sourceApp: 'test', createdAt: 1, updatedAt: 1,
    } as never];
    const audio = new Blob([new Uint8Array(300_000).fill(7)], { type: 'audio/wav' });
    const backup = await createEncryptedFullBackup(state, async (k) => (k === 'blob-1' ? audio : null), 'passphrase-test');
    expect(backup.includedBlobKeys).toEqual(['blob-1']);
    const parsed = await decryptBackupForRestore(backup.encryptedJson, 'passphrase-test');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.legacyWithoutAudio).toBe(false);
      expect(Object.keys(parsed.blobs)).toEqual(['blob-1']);
      expect(parsed.summary).toMatch(/1 fichier\(s\) audio embarqué/);
    }
    const wrong = await decryptBackupForRestore(backup.encryptedJson, 'mauvaise-passphrase');
    expect(wrong.ok).toBe(false);
  });
  it('ancien export métadonnées-seules étiqueté sans audio, passphrase courte refusée', async () => {
    const legacy = await encryptText(JSON.stringify(exportBundle(createInitialState())), 'passphrase-test');
    const parsed = await decryptBackupForRestore(legacy, 'passphrase-test');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.legacyWithoutAudio).toBe(true);
    await expect(encryptText('x', 'court')).rejects.toThrow(/8 caractères/);
    await expect(decryptText('{"format":"autre"}', 'passphrase-test')).rejects.toThrow(/Format chiffré inconnu/);
  });
});

describe('gate datasets NC/ND branché release', () => {
  it('commercial sans résolution : revendication bloquée, avertissement + disclaimer explicites', () => {
    const gate = datasetCommercialGate(true);
    expect(gate.commercialClaimAllowed).toBe(false);
    expect(gate.pendingDatasetIds).toEqual(expect.arrayContaining(['progressions', 'references']));
    expect(gate.blockers.join(' ')).toMatch(/revendication « libre commercial » bloquée/);
    expect(gate.warnings.join(' ')).toMatch(/NC\/ND/);
    expect(gate.disclaimer).toMatch(/pas un avis juridique/);
  });

  it('résolution déclarée complète : débloqué mais tracé comme déclaration non vérifiée', () => {
    const gate = datasetCommercialGate(true, { resolvedDatasetIds: ['progressions', 'references'] });
    expect(gate.ok).toBe(true);
    expect(gate.commercialClaimAllowed).toBe(true);
    expect(gate.pendingDatasetIds).toEqual([]);
    expect(gate.warnings.join(' ')).toMatch(/non vérifiée/);
    const partial = datasetCommercialGate(true, { resolvedDatasetIds: ['progressions'] });
    expect(partial.commercialClaimAllowed).toBe(false);
    expect(partial.pendingDatasetIds).toEqual(['references']);
  });
});
