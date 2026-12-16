import { describe, expect, it } from 'vitest';
import { battleWinner, computeAudioMetrics, decryptText, duplicateKey, encodeMidi, encryptText, estimateSwing, hearingRisk, humanize, makeSlices, progression, randomPatch, snapshotDiff, validateSplits } from './phase';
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
  it('chiffrement backup aller-retour', async () => {
    const enc = await encryptText('secret musical','passphrase-test');
    expect(enc).not.toContain('secret musical');
    await expect(decryptText(enc,'passphrase-test')).resolves.toBe('secret musical');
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
