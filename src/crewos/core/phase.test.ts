import { describe, expect, it } from 'vitest';
import { BACKUP_KDF_ITERATIONS_V2, battleWinner, computeAudioMetrics, decryptText, duplicateKey, encodeMidi, encryptText, estimateSwing, hearingRisk, humanize, makeSlices, progression, randomPatch, snapshotDiff, validateSplits } from './phase';
import { createInitialState, globalSearch, reducer } from './workspace';
import { exportCrewLink, mergeCrewLink, validateCrewLink } from './crewlink';
import type { ModuleRecord } from './types';

describe('phases 2-4 logiques', () => {
  it('métriques audio approx', () => {
    const m = computeAudioMetrics([new Float32Array([0, .5, -.5, 0]), new Float32Array([0, .5, -.5, 0])], 4);
    expect(m.durationSec).toBe(1); expect(m.correlation).toBeCloseTo(1); expect(m.crestDb).toBeGreaterThan(0);
  });
  it('groove, slices, accords, patch', () => {
    expect(estimateSwing([true,false,true,false])).toBe(50);
    expect(makeSlices(4,4)[1]).toMatchObject({start:1,end:2});
    expect(progression(9)[0]?.name).toBe('Lam');
    expect(randomPatch(42)).toEqual(randomPatch(42));
  });
  it('droits et battle/hearing', () => {
    expect(validateSplits([{name:'A',percent:60},{name:'B',percent:40}]).ok).toBe(true);
    expect(validateSplits([{name:'A',percent:60}]).ok).toBe(false);
    expect(battleWinner(2,1)).toBe('A'); expect(hearingRisk(30,80).warning).toMatch(/pas un avis médical/);
  });
  it('MIDI standard et humanisation bornée', () => {
    const notes = humanize([{note:60,start:0,duration:1,velocity:90}]);
    const midi = encodeMidi(notes,120);
    expect(String.fromCharCode(...midi.slice(0,4))).toBe('MThd');
    expect(notes[0]!.velocity).toBeLessThanOrEqual(127);
  });
  it('snapshot diff et doublons', () => {
    expect(snapshotDiff({a:[1]},{a:[1,2]})).toEqual([{key:'a',before:1,after:2}]);
    expect(duplicateKey('Kick.WAV',10,1)).toContain('kick');
  });
  it('chiffrement backup aller-retour, KDF v2 versionné et renforcé', async () => {
    const enc = await encryptText('secret musical','passphrase-test');
    expect(enc).not.toContain('secret musical');
    const parsed = JSON.parse(enc) as { version: number; kdf: { name: string; hash: string; iterations: number } };
    expect(parsed.version).toBe(2);
    expect(parsed.kdf).toEqual({ name: 'PBKDF2', hash: 'SHA-256', iterations: BACKUP_KDF_ITERATIONS_V2 });
    expect(BACKUP_KDF_ITERATIONS_V2).toBeGreaterThanOrEqual(600000);
    await expect(decryptText(enc,'passphrase-test')).resolves.toBe('secret musical');
    await expect(decryptText(enc,'mauvaise-passphrase')).rejects.toThrow(/passphrase incorrecte ou fichier altéré/);
  });
  it('ancien backup chiffré v1 (120k implicite) toujours lisible', async () => {
    // Fixture v1 construite comme l'ancien encryptText : PBKDF2 120 000, pas de champ kdf.
    const enc = new TextEncoder();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const base = await crypto.subtle.importKey('raw', enc.encode('passphrase-test'), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' }, base,
      { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode('ancien backup')));
    const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
    const legacy = JSON.stringify({ format: 'crewos-encrypted', version: 1, salt: b64(salt), iv: b64(iv), cipher: b64(cipher) });
    await expect(decryptText(legacy, 'passphrase-test')).resolves.toBe('ancien backup');
  });
  it('itérations KDF piégées (DoS) refusées avant dérivation', async () => {
    const enc = await encryptText('x', 'passphrase-test');
    const tampered = JSON.parse(enc) as { kdf: { iterations: number } };
    tampered.kdf.iterations = 999999999;
    await expect(decryptText(JSON.stringify(tampered), 'passphrase-test')).rejects.toThrow(/KDF/);
    tampered.kdf.iterations = 1000;
    await expect(decryptText(JSON.stringify(tampered), 'passphrase-test')).rejects.toThrow(/KDF/);
  });
  it('module interconnecté, recherche et CrewLink étendu sans paroles exportées', () => {
    let s = createInitialState();
    const r: ModuleRecord = { id:'mix1', collection:'mixChecks', title:'Mix test', status:'prêt', notes:'check', tags:['mix'], linkedIds:[], data:{rms:-12}, sourceApp:'mixcheck', createdAt:1, updatedAt:2 };
    s = reducer(s,{type:'module/add',record:r});
    expect(globalSearch(s,'Mix test')[0]?.app).toBe('mixcheck');
    const doc = exportCrewLink(s);
    expect(doc.entities.mixChecks?.[0]?.title).toBe('Mix test');
    expect(JSON.stringify(doc)).not.toMatch(/lyrics|paroles/i);
    const valid = validateCrewLink(JSON.stringify(doc)); expect(valid.ok).toBe(true);
    if (valid.ok) expect(mergeCrewLink(createInitialState(),valid.doc).state.mixChecks).toHaveLength(1);
  });
});
