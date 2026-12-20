// Cerveau5 : sauvegarde TOTALE des verdicts/goût/mémoire épisodique,
// prête pour les VRAIS verdicts de Lorenzo. Tous les verdicts ici sont
// SIMULÉS et étiquetés tests : aucun verdict de Lorenzo n'est inventé.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createBlindBattle, learnBlindChoice } from '../src/agents/blind-ab';
import {
  emptyTaste, freeBiasFor, normalizeTaste, recordCorrection, recordFeedback,
  type Taste,
} from '../src/agents/taste';
import { newProject } from '../src/core/project';
import type { Project } from '../src/core/types';
import type { Brief } from '../src/agents/types';
import {
  brainCounts, emptyBrainSnapshot, mergeBrainSnapshot, parseBrainSnapshot,
  readBrainSnapshot, restoreBrainSnapshot, type BrainSnapshot, type BrainStorage,
} from '../src/integration/brain-backup';
import { deliberate, repairKeepDecision } from '../src/integration/brain-deliberation';
import {
  applyMemoryCorrection, emptyBrainMemory, episodicLean, normalizeBrainMemoryState,
  parseMemoryCommand, recordBlindChoiceEpisode, resolveOutcome,
  type BrainMemoryState,
} from '../src/integration/brain-memory';
import { replyContradictsFacts } from '../src/integration/crew-chat';
import { decideAnticipation, isStrongTake } from '../src/integration/brain-anticipation';
import { BRAIN_MEMORY_KEY } from '../src/integration/brain-memory';
import { TASTE_KEY } from '../src/integration/taste-keys';
import { quarantineRaw, listQuarantine, type QuarantineStorage } from '../src/state/quarantine';
import { appendLocal, exportSyncBundle, MemoryVersionStore } from '../src/sync/engine';
import {
  buildTotalBackup, decryptTotalBackup, encryptTotalBackup,
} from '../src/sync/total-backup';
import { encryptText } from '../src/crewos/core/phase';

const NOW = 1766000000000;

function fake(id: string, energy: number, complexity: number, notes = 80, updatedAt = 1000): Project {
  const p = newProject(`Simulé ${id}`);
  p.id = id; p.genre = 'trap'; p.mood = 'sombre'; p.bpm = 140; p.swing = 55;
  p.updatedAt = updatedAt;
  p.crew = {
    energy, complexity, seed: 1, structure: 'song',
    vision: {
      lane: 'lane-test', color: [], signature: '', palette: { melody: 'piano' },
      feel: { family: 'hiphop', pocket: 0.1, loose: 0.1, dynamics: 0.5, realGrooves: 0, realFills: 0 },
      harmonicRhythm: 1, plan: [], notes: [],
    },
    free: { sources: [{ kind: 'genre', id: 'trap', share: 1 }], label: 'libre test', mood: 'sombre' },
  };
  p.patterns = [{
    id: 'p1', name: 'boucle', length: 64,
    notes: { t1: Array.from({ length: notes }, (_, i) => ({ step: i % 64, pitch: 60, vel: 0.8, len: 1 })) },
  }] as Project['patterns'];
  p.sections = [{ patternId: 'p1', name: 'boucle', bars: 4 }] as Project['sections'];
  return p;
}

class FakeStorage implements BrainStorage, QuarantineStorage {
  map = new Map<string, string>();
  failOnKey: string | null = null;
  get length() { return this.map.size; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) {
    if (k === this.failOnKey) throw new Error('QuotaExceededError simulé');
    this.map.set(k, v);
  }
  removeItem(k: string) { this.map.delete(k); }
}

/** Snapshot simulé étiqueté : calme gardé, fort jeté, retouche, duel, préférence. */
function simulatedSnapshot(offset = 0): BrainSnapshot {
  let taste: Taste = emptyTaste();
  let memory: BrainMemoryState = emptyBrainMemory();
  for (let i = 0; i < 6; i++) {
    const calm = i % 2 === 0;
    const project = fake(`sim-${offset + i}`, calm ? 0.32 : 0.85, calm ? 0.32 : 0.85, 80, 1000 + offset + i);
    taste = recordFeedback(taste, project, calm, NOW + offset + i);
    memory = resolveOutcome(memory, {
      projectId: project.id, liked: calm, at: NOW + offset + i,
      features: {
        genre: 'trap', mood: 'sombre', energy: project.crew!.energy,
        complexity: project.crew!.complexity, density: calm ? 20 : 50,
      },
    });
  }
  taste = recordCorrection(taste, 'trap', 'plus sombre').taste;
  const battle = createBlindBattle(fake(`champ-${offset}`, 0.6, 0.55, 80, 5000), fake(`chall-${offset}`, 0.6, 0.55, 200, 6000), 42);
  const winner = battle.sides.findIndex((s) => s.project.id === `chall-${offset}`) as 0 | 1;
  taste = learnBlindChoice(taste, battle, winner).taste;
  memory = recordBlindChoiceEpisode(memory, {
    id: `paire-${offset}`, at: NOW + 50,
    winner: { energy: 0.6, complexity: 0.55, density: 50 },
    loser: { energy: 0.6, complexity: 0.55, density: 20 },
  });
  memory = applyMemoryCorrection(memory, parseMemoryCommand('je préfère le calme')!, NOW + 60).state;
  memory = applyMemoryCorrection(memory, parseMemoryCommand('plus jamais de cloches')!, NOW + 61).state;
  return {
    ...emptyBrainSnapshot(NOW + offset), taste, memory,
    learningTaste: { trap: 3 }, tasteSeedApplied: true,
    blindAxisHistory: [[{ axis: 'batterie', championWon: true }]],
  };
}

function syncBundleFixture(): string {
  const store = new MemoryVersionStore();
  appendLocal(store, { entityId: 'p1', kind: 'project', deviceId: 'xiaomi', payload: '{"name":"V1"}', createdAt: 1000 });
  return exportSyncBundle(store, 'xiaomi', 3000);
}

describe('cerveau5 sauvegarde totale du cerveau (verdicts simulés étiquetés)', () => {
  it('aller-retour total v2 : verdicts/goût/mémoire restaurés exacts sur appareil neuf', async () => {
    const snapshot = simulatedSnapshot();
    const backup = buildTotalBackup({
      syncBundle: syncBundleFixture(), workspaceBackup: null, deviceId: 'xiaomi',
      now: NOW, brain: snapshot,
    });
    expect(backup.version).toBe(2);
    expect(backup.manifest).toMatchObject({ brainIncluded: true, brainVerdicts: 6 });
    const encrypted = await encryptTotalBackup(backup, 'passphrase-test');
    expect(encrypted).not.toContain('lane-test'); // rien du cerveau en clair
    const parsed = await decryptTotalBackup(encrypted, 'passphrase-test');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || !parsed.backup.brain) throw new Error('cerveau absent après déchiffrement');
    expect(parsed.summary).toContain('6 verdict(s) garder/jeter');
    const storage = new FakeStorage();
    const restored = restoreBrainSnapshot(storage, parsed.backup.brain, NOW + 1000);
    expect(restored.ok).toBe(true);
    if (!restored.ok) throw new Error(restored.error);
    expect(brainCounts(restored.snapshot)).toEqual(brainCounts(snapshot));
    // Le goût libre et le penchant cerveau survivent au transfert.
    expect(freeBiasFor(restored.snapshot.taste)?.energyLean).toBeLessThan(0);
    expect(episodicLean(restored.snapshot.memory).energy).toBeLessThan(0);
    expect(restored.snapshot.memory.exclusions).toContain('cloches');
    expect(restored.snapshot.tasteSeedApplied).toBe(true);
    // Densité des épisodes et penchant sombre (demi-pas) préservés :
    // avant cerveau5, la normalisation les perdait à la relecture.
    expect(restored.snapshot.memory.episodes.some((e) => e.features.density === 50)).toBe(true);
    expect(restored.snapshot.taste.genres.trap?.leans?.energy).toBe(-0.5);
    // Restaurer le même fichier une 2e fois : rien ajouté, état identique.
    const again = restoreBrainSnapshot(storage, parsed.backup.brain, NOW + 2000);
    expect(again.ok).toBe(true);
    if (!again.ok) throw new Error(again.error);
    expect(again.report.addedVerdicts + again.report.addedEpisodes + again.report.addedDuels).toBe(0);
    expect(again.snapshot.taste).toEqual(restored.snapshot.taste);
    expect(again.snapshot.memory).toEqual(restored.snapshot.memory);
  });

  it('ancienne sauvegarde v1 : lisible, absence du cerveau dite, rien écrasé', async () => {
    const backup = buildTotalBackup({
      syncBundle: syncBundleFixture(), workspaceBackup: null, deviceId: 'pc', now: 1,
    });
    expect(backup.version).toBe(1);
    const parsed = await decryptTotalBackup(
      await encryptTotalBackup(backup, 'passphrase-test'), 'passphrase-test');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.backup.brain).toBeUndefined();
      expect(parsed.summary).toContain('SANS verdicts/goût/mémoire');
    }
  });

  it('fusion deux appareils disjoints : union exacte des journaux, aucun double comptage', () => {
    const a = simulatedSnapshot(0);
    const b = simulatedSnapshot(100);
    const { snapshot, report } = mergeBrainSnapshot(a, b, NOW);
    expect(report.addedVerdicts).toBe(6);
    expect(Object.keys(snapshot.taste.verdicts ?? {})).toHaveLength(12);
    // Compteurs genre = journal union (3 gardés + 3 gardés), pas max ni double.
    expect(snapshot.taste.genres.trap).toMatchObject({ likes: 6, dislikes: 6 });
    expect(snapshot.memory.habits).toMatchObject({ keeps: 6, discards: 6 });
    expect(snapshot.taste.blind?.battles).toBe(2);
    const again = mergeBrainSnapshot(snapshot, b, NOW + 1);
    expect(again.report.addedVerdicts + again.report.addedEpisodes + again.report.addedDuels).toBe(0);
    expect(again.snapshot.taste.genres.trap).toMatchObject({ likes: 6, dislikes: 6 });
    expect(again.snapshot.memory.habits).toMatchObject({ keeps: 6, discards: 6 });
  });

  it('conflits à identité égale : plus récent daté gagne, non daté = local + compté', () => {
    const local = simulatedSnapshot(0);
    const imported = simulatedSnapshot(0);
    const key = Object.keys(local.taste.verdicts!)[0]!;
    // Même version, avis opposé plus récent côté importé.
    imported.taste.verdicts![key] = {
      ...imported.taste.verdicts![key]!,
      liked: !local.taste.verdicts![key]!.liked,
      at: (local.taste.verdicts![key]!.at ?? 0) + 10000,
    };
    const merged = mergeBrainSnapshot(local, imported, NOW);
    expect(merged.report.conflicts).toBeGreaterThanOrEqual(1);
    expect(merged.snapshot.taste.verdicts![key]!.liked)
      .toBe(imported.taste.verdicts![key]!.liked);
    // Sans dates : l'avis local est conservé, conflit toujours compté.
    const undatedLocal = simulatedSnapshot(0);
    const undatedImported = simulatedSnapshot(0);
    delete undatedLocal.taste.verdicts![key]!.at;
    undatedImported.taste.verdicts![key] = {
      ...undatedImported.taste.verdicts![key]!,
      liked: !undatedLocal.taste.verdicts![key]!.liked,
    };
    delete undatedImported.taste.verdicts![key]!.at;
    const merged2 = mergeBrainSnapshot(undatedLocal, undatedImported, NOW);
    expect(merged2.report.conflicts).toBeGreaterThanOrEqual(1);
    expect(merged2.snapshot.taste.verdicts![key]!.liked)
      .toBe(undatedLocal.taste.verdicts![key]!.liked);
  });

  it('corruption réparable : entrées illisibles comptées, reste sauvé ; futur refusé', () => {
    const snapshot = simulatedSnapshot();
    const raw = JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown>;
    const taste = raw.taste as { verdicts: Record<string, unknown> };
    taste.verdicts['cassé@1'] = { genre: 42, liked: 'oui' };
    const memory = raw.memory as { episodes: unknown[]; preferences: unknown[] };
    memory.episodes.push({ id: '', decision: '' }, 'nimporte quoi');
    memory.preferences.push({ label: '' });
    const parsed = parseBrainSnapshot(raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.salvage.droppedVerdicts).toBe(1);
      expect(parsed.salvage.droppedEpisodes).toBe(2);
      expect(parsed.salvage.droppedPreferences).toBe(1);
      expect(brainCounts(parsed.snapshot).verdicts).toBe(6);
    }
    // Migration v0 (sans format/version) : lue et signalée.
    const v0 = parseBrainSnapshot({ taste: snapshot.taste, memory: snapshot.memory });
    expect(v0.ok).toBe(true);
    if (v0.ok) expect(v0.salvage.migratedFrom).toBe(0);
    // Version future : refus franc, pas de lecture de travers.
    const future = parseBrainSnapshot({ ...snapshot, version: 99 });
    expect(future.ok).toBe(false);
    // Structure absente : refus.
    expect(parseBrainSnapshot({ format: 'crewos-brain', version: 1 }).ok).toBe(false);
  });

  it('cerveau altéré dans la sauvegarde : hash manifeste = refus sans rien appliquer', async () => {
    const backup = buildTotalBackup({
      syncBundle: syncBundleFixture(), workspaceBackup: null, deviceId: 'pc',
      now: 1, brain: simulatedSnapshot(),
    });
    const tampered = JSON.parse(JSON.stringify(backup)) as typeof backup;
    tampered.brain!.memory.habits.keeps = 999;
    const encrypted = await encryptText(JSON.stringify(tampered), 'passphrase-test');
    const parsed = await decryptTotalBackup(encrypted, 'passphrase-test');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('Cerveau altéré');
  });

  it('quota à la restauration : rollback complet, aucune moitié appliquée', () => {
    const storage = new FakeStorage();
    const before = simulatedSnapshot(0);
    expect(restoreBrainSnapshot(storage, before, NOW).ok).toBe(true);
    const tasteBefore = storage.getItem(TASTE_KEY);
    const memoryBefore = storage.getItem(BRAIN_MEMORY_KEY);
    storage.failOnKey = BRAIN_MEMORY_KEY;
    const failed = restoreBrainSnapshot(storage, simulatedSnapshot(100), NOW + 1);
    expect(failed.ok).toBe(false);
    expect(storage.getItem(TASTE_KEY)).toBe(tasteBefore);
    expect(storage.getItem(BRAIN_MEMORY_KEY)).toBe(memoryBefore);
  });

  it('clé locale corrompue : nommée à l’export, pas exportée en silence comme vide', () => {
    const storage = new FakeStorage();
    storage.map.set(TASTE_KEY, '{"genres":{');
    const read = readBrainSnapshot(storage, NOW);
    expect(read.corruptKeys).toContain(TASTE_KEY);
    expect(brainCounts(read.snapshot).verdicts).toBe(0);
  });

  it('normalisation : densité, demi-pas sombre et longs ids survivent', () => {
    const memory = normalizeBrainMemoryState({
      version: 1,
      episodes: [{
        id: `blind-${'x'.repeat(200)}`, at: NOW, kind: 'correction',
        decision: 'Choix aveugle simulé', features: { density: 42, energy: 0.5 },
        correction: { energy: 0, complexity: 0.5 }, importance: 0.7,
      }],
      preferences: [], exclusions: [],
      habits: { sessions: 0, keeps: 0, discards: 0, corrections: {}, verdictHours: [] },
    });
    expect(memory.episodes[0]?.features.density).toBe(42);
    expect(memory.episodes[0]?.id.length).toBeGreaterThan(80);
    const taste = normalizeTaste({
      version: 1,
      genres: { trap: { likes: 0, dislikes: 0, lanes: {}, presets: {}, bpm: null, leans: { energy: -0.5, complexity: 0 } } },
      verdicts: {
        [`${'p'.repeat(220)}@123`]: {
          genre: 'trap', presets: [], bpm: 140, liked: true, at: NOW,
        },
      },
    });
    expect(taste.genres.trap?.leans?.energy).toBe(-0.5);
    expect(Object.keys(taste.verdicts ?? {})).toHaveLength(1);
  });

  it('quarantaine dédupliquée : même contenu relu ne spamme pas', () => {
    const storage = new FakeStorage();
    expect(quarantineRaw(TASTE_KEY, '{"genres":{', 'test', undefined, storage, 1000)).toBe(true);
    expect(quarantineRaw(TASTE_KEY, '{"genres":{', 'test', undefined, storage, 2000)).toBe(true);
    expect(listQuarantine(storage)).toHaveLength(1);
  });

  it('double penchant borné : cerveau + goût ne dépassent plus ±0,24 ni la zone gardée', () => {
    const { memory } = simulatedSnapshot();
    const brief: Brief = {
      genre: '', mood: '', free: true, structure: 'song', sampling: 'auto',
      energy: 0.65, complexity: 0.65,
      taste: { lanes: {}, presets: {}, energyLean: -0.24, complexityLean: -0.24 },
    };
    const d = deliberate(brief, memory, NOW + 100000);
    const gout = d.hypotheses.find((h) => h.id === 'gout')!;
    // Le goût penche déjà au plafond : le cerveau n'ajoute rien dans ce sens.
    expect(gout.energyDelta + (-0.24)).toBeGreaterThanOrEqual(-0.24);
    expect(gout.complexityDelta + (-0.24)).toBeGreaterThanOrEqual(-0.24);
    expect(Math.abs(d.brief.energy + (-0.24) - brief.energy)).toBeLessThanOrEqual(0.24 + 0.09);
  });

  it('auto-correction mesurée : égalité sans faute résolue = réparation écartée', () => {
    expect(repairKeepDecision({
      beforeMean: 80, afterMean: 80, beforeHardFaults: 1, afterHardFaults: 1, stillExcluded: false,
    }).keep).toBe(false);
    expect(repairKeepDecision({
      beforeMean: 80, afterMean: 80, beforeHardFaults: 1, afterHardFaults: 0, stillExcluded: false,
    }).keep).toBe(true);
    expect(repairKeepDecision({
      beforeMean: 80, afterMean: 82, beforeHardFaults: 1, afterHardFaults: 1, stillExcluded: false,
    }).keep).toBe(true);
    expect(repairKeepDecision({
      beforeMean: 80, afterMean: 90, beforeHardFaults: 1, afterHardFaults: 0, stillExcluded: true,
    }).keep).toBe(false);
  });

  it('Qwen ancré : second verdict affirmé et comptes inventés détectés', () => {
    const facts = 'Ce morceau : hypothèse goût ; garde prédite avant écoute 62 % ; '
      + 'verdict de Lorenzo : gardé. Penchant appris (n=6).';
    expect(replyContradictsFacts('Tu l’as gardé, et tu l’as jeté ensuite.', facts)).toBe(true);
    expect(replyContradictsFacts('Tu l’as gardé, comme tes 42 verdicts le montrent.', facts)).toBe(true);
    expect(replyContradictsFacts('Tu l’as gardé ; penchant mesuré sur 6 verdicts.', facts)).toBe(false);
  });

  it('anticipation bornée : prise forte stricte, bornes inchangées', () => {
    expect(isStrongTake({ a: 90, b: 88, c: 86 })).toBe(true);
    expect(isStrongTake({ a: 90, b: 88, c: 60 })).toBe(false);
    expect(isStrongTake({ a: 83, b: 82, c: 81 })).toBe(false);
    expect(isStrongTake(undefined)).toBe(false);
    const base = {
      enabled: true, autonomyLevel: 2, killSwitch: false, paused: false, demo: false,
      busy: false, hasPendingProposal: false, lastAnticipationAt: 0, now: NOW,
      batteryLevel: null, charging: null, trigger: 'strong-take' as const,
      // Inf15 : une variante suppose un morceau ouvert à comparer
      // (sans projet, report dit — voir inf15-cerveau-verdicts).
      currentProject: fake('prise-forte', 0.7, 0.5),
    };
    expect(decideAnticipation(base).action).toBe('prepare');
    expect(decideAnticipation({ ...base, hasPendingProposal: true }).action).toBe('skip');
    expect(decideAnticipation({ ...base, batteryLevel: 0.2, charging: false }).action).toBe('skip');
    expect(decideAnticipation({ ...base, lastAnticipationAt: NOW - 1000 }).action).toBe('skip');
  });

  it('câblage session : anticipation seulement sur verdict nouveau, compaction dite', () => {
    const session = readFileSync(new URL('../src/state/session.ts', import.meta.url), 'utf8');
    // Inf17 : le rafraîchissement traits/date du même avis ne relance
    // pas l'anticipation — garde sur le changement de polarité.
    expect(session).toContain('if (verdictChanged) scheduleAnticipation');
    expect(session).toContain('épisode(s) non jugé(s) oublié(s) pour sauvegarder');
    expect(session).toContain('plus anciens verdicts du journal de goût ont été oubliés');
    const sync = readFileSync(new URL('../src/crewos/apps/SyncBridge.tsx', import.meta.url), 'utf8');
    expect(sync).toContain('restoreBrainSnapshot(localStorage, parsed.backup.brain)');
    expect(sync).not.toContain('ils ne sont pas dans cette sauvegarde');
  });
});
