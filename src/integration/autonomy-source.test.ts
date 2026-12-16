import { describe, expect, it } from 'vitest';
import { CREW } from '../agents/types';
import { AGENTS } from '../crewos/core/agents';
import { CREW_ROSTER, crewLabel, crewMember } from '../crew-roster';
import {
  AUTONOMOUS_STATE_KEY, autonomySnapshot, crewosLabelFromLevel,
  levelFromCrewosLabel, readAutonomyFlags, writeAutonomyFlags,
} from './autonomy-source';
import { decideAutoCrew } from './auto-crew';
import {
  effectsModeFromFr, effectsModeToFr, loadProjectEffectsMode, saveProjectEffectsMode,
} from './effects-rack';

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    map,
  };
}

describe('crew : source unique des identités', () => {
  it('12 agents, mêmes noms/rôles BeatCrew et CrewOS', () => {
    expect(CREW_ROSTER).toHaveLength(12);
    expect(AGENTS).toHaveLength(12);
    for (const m of CREW_ROSTER) {
      expect(CREW[m.id].name).toBe(m.name);
      expect(CREW[m.id].role).toBe(m.role);
      const crewos = AGENTS.find((a) => a.id === m.crewosId)!;
      expect(crewos.name).toBe(m.name);
      expect(crewos.role).toBe(m.role);
      expect(crewos.tips.length).toBeGreaterThan(0);
    }
    // Les anciennes identités CrewOS ont disparu.
    const names = AGENTS.map((a) => a.name);
    for (const old of ['Nova', 'Pulse', 'Kicks', 'Chords', 'Lyra', 'Fader', 'Vera', 'Loud', 'Wave', 'Arc']) {
      expect(names).not.toContain(old);
    }
  });

  it('crewMember résout les deux systèmes d’ids, crewLabel est lisible', () => {
    expect(crewMember('drums')?.name).toBe('Kicko');
    expect(crewMember('batterie')?.name).toBe('Kicko');
    expect(crewMember('inconnu')).toBeUndefined();
    expect(crewLabel('production')).toContain('Maestro');
    expect(crewLabel('???')).toBe('La crew');
  });
});

describe('autonomie : source unique, kill switch effectif partout', () => {
  it('le kill switch hérité CrewOS est honoré puis migré', () => {
    const storage = fakeStorage({ 'crewos-autonomy-kill': '1' });
    expect(readAutonomyFlags(storage).killSwitch).toBe(true);
    expect(writeAutonomyFlags({ killSwitch: false, paused: false }, storage)).toBe(true);
    expect(readAutonomyFlags(storage)).toEqual({ paused: false, killSwitch: false });
    expect(storage.map.get('crewos-autonomy-kill')).toBe('0');
  });

  it('écrire les flags préserve objectifs/journal de l’état autonome', () => {
    const storage = fakeStorage({
      [AUTONOMOUS_STATE_KEY]: JSON.stringify({ level: 3, goals: [{ id: 'g1' }], journal: [{ mission: 'x' }] }),
    });
    writeAutonomyFlags({ killSwitch: true, paused: true }, storage);
    const state = JSON.parse(storage.map.get(AUTONOMOUS_STATE_KEY)!);
    expect(state.goals).toEqual([{ id: 'g1' }]);
    expect(state.journal).toEqual([{ mission: 'x' }]);
    expect(state.killSwitch).toBe(true);
  });

  it('kill switch et pause bloquent la décision auto-crew au boot', () => {
    const base = {
      enabled: true, autonomyLevel: 2, demo: false, hasPendingProposal: false,
      lastRunAt: 0, now: Date.now(), untouchedDefault: true,
    };
    expect(decideAutoCrew(base).action).toBe('create-current');
    expect(decideAutoCrew({ ...base, killSwitch: true }).action).toBe('skip');
    expect(decideAutoCrew({ ...base, killSwitch: true }).reason).toContain('Kill switch');
    expect(decideAutoCrew({ ...base, paused: true }).action).toBe('skip');
  });

  it('snapshot : verdict unique et raison lisible', () => {
    expect(autonomySnapshot({ level: 2, autoCrew: true, flags: { paused: false, killSwitch: false } }).autoAllowed).toBe(true);
    const killed = autonomySnapshot({ level: 4, autoCrew: true, flags: { paused: false, killSwitch: true } });
    expect(killed.autoAllowed).toBe(false);
    expect(killed.blockedReason).toContain('Kill switch');
    expect(autonomySnapshot({ level: 1, autoCrew: true, flags: { paused: false, killSwitch: false } }).autoAllowed).toBe(false);
  });

  it('libellés CrewOS ↔ niveaux canoniques', () => {
    expect(levelFromCrewosLabel('manuel')).toBe(0);
    expect(levelFromCrewosLabel('autonome studio')).toBe(4);
    expect(levelFromCrewosLabel('n’importe quoi')).toBeNull();
    expect(crewosLabelFromLevel(0)).toBe('manuel');
    expect(crewosLabelFromLevel(3)).toBe('autonome créatif');
    expect(crewosLabelFromLevel(4)).toBe('autonome studio');
  });
});

describe('mode effets : source unique rack, libellés FR traduits', () => {
  it('aller-retour FR ↔ rack sans perte', () => {
    for (const mode of ['auto', 'assisted', 'manual'] as const) {
      expect(effectsModeFromFr(effectsModeToFr(mode))).toBe(mode);
    }
    expect(effectsModeToFr('manual')).toBe('manuel');
    expect(effectsModeFromFr('assisté')).toBe('assisted');
  });

  it('lire/écrire le mode projet préserve verrous et snapshots du rack', () => {
    const storage = fakeStorage({
      'beatcrew.effects-rack.v1': JSON.stringify({
        projectMode: 'assisted', trackModes: {}, effectModes: {},
        lockedParams: { t1: ['reverb'] }, roleLocks: {}, bypassed: {},
        snapshots: [], learnedCorrections: [],
      }),
    });
    expect(loadProjectEffectsMode(storage)).toBe('assisted');
    expect(saveProjectEffectsMode('manual', storage)).toBe(true);
    expect(loadProjectEffectsMode(storage)).toBe('manual');
    const rack = JSON.parse(storage.map.get('beatcrew.effects-rack.v1')!);
    expect(rack.lockedParams).toEqual({ t1: ['reverb'] });
    expect(loadProjectEffectsMode(fakeStorage())).toBe('auto');
    expect(loadProjectEffectsMode(null)).toBe('auto');
  });
});
