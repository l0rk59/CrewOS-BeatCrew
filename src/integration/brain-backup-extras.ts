// Sauvegarde totale, compléments cerveau6 : deux stocks qui
// apprennent de Lorenzo et restaient hors snapshot — le rack
// d'effets (verrous posés à la main + corrections manuelles apprises,
// effects-rack.ts) et la mémoire THE Brain Studio OS (épisodique/
// sémantique/procédurale/goût contextuel, the-brain.ts). Changer
// d'appareil les perdait encore après cerveau5.
//
// Normalisation LÉGÈRE et bornée ici (mêmes plafonds que les modules
// sources) pour ne pas tirer effects-rack/the-brain — et leurs
// dépendances genres/intelligence — dans le chunk sauvegarde. Les
// snapshots A/B du rack (projets entiers) ne voyagent pas : ils sont
// déjà dans l'historique de projets de la sauvegarde totale.
//
// Fusion = union idempotente comme le reste du snapshot : journaux
// par identité, verrous au plus récent daté, agrégats en max,
// conflits comptés et local conservé faute de date.

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const str = (v: unknown, max: number): string =>
  // eslint-disable-next-line no-control-regex -- frontière d'import
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
const strList = (v: unknown, maxItems: number, maxLen: number): string[] =>
  Array.isArray(v) ? [...new Set(v.map((x) => str(x, maxLen)).filter(Boolean))].slice(0, maxItems) : [];
const count = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(clamp(v, 0, 100000) * 1000) / 1000 : 0;

// ---------------------------------------------------------- rack appris

export interface RackRoleLock { params: Record<string, number>; mode?: string; at?: string }
export interface RackLearnedCorrection {
  trackRole: string; effect: string; param: string; delta: number; at: string;
}
export interface RackLearnedSnapshot {
  projectMode: string;
  trackModes: Record<string, string>;
  effectModes: Record<string, string>;
  lockedParams: Record<string, string[]>;
  roleLocks: Record<string, RackRoleLock>;
  bypassed: Record<string, boolean>;
  learnedCorrections: RackLearnedCorrection[];
}

export function emptyRackLearned(): RackLearnedSnapshot {
  return {
    projectMode: 'auto', trackModes: {}, effectModes: {}, lockedParams: {},
    roleLocks: {}, bypassed: {}, learnedCorrections: [],
  };
}

const MODES = ['auto', 'assisted', 'manual'];
const modeOf = (v: unknown): string => MODES.includes(v as string) ? v as string : 'auto';
const modesOf = (v: unknown): Record<string, string> => {
  const r = rec(v);
  return r ? Object.fromEntries(Object.entries(r).slice(0, 512)
    .filter(([k]) => k && k.length <= 120).map(([k, val]) => [k, modeOf(val)])) : {};
};

export function normalizeRackLearned(raw: unknown): RackLearnedSnapshot {
  const r = rec(raw);
  if (!r) return emptyRackLearned();
  const lockedRaw = rec(r.lockedParams) ?? {};
  const locksRaw = rec(r.roleLocks) ?? {};
  const bypassRaw = rec(r.bypassed) ?? {};
  return {
    projectMode: modeOf(r.projectMode),
    trackModes: modesOf(r.trackModes),
    effectModes: modesOf(r.effectModes),
    lockedParams: Object.fromEntries(Object.entries(lockedRaw).slice(0, 512)
      .filter(([k]) => k && k.length <= 120)
      .map(([k, v]) => [k, strList(v, 64, 80)])),
    roleLocks: Object.fromEntries(Object.entries(locksRaw).slice(0, 256).flatMap(([k, v]) => {
      const lock = rec(v);
      if (!k || k.length > 80 || !lock) return [];
      const paramsRaw = rec(lock.params) ?? {};
      const params = Object.fromEntries(Object.entries(paramsRaw).slice(0, 32)
        .filter(([param, value]) => /^[a-zA-Z]{2,32}$/.test(param)
          && typeof value === 'number' && Number.isFinite(value))
        .map(([param, value]) => [param, clamp(value as number, -60, 20000)]));
      const mode = MODES.includes(lock.mode as string) ? lock.mode as string : undefined;
      if (!Object.keys(params).length && !mode) return [];
      return [[k, {
        params,
        ...(mode ? { mode } : {}),
        ...(str(lock.at, 40) ? { at: str(lock.at, 40) } : {}),
      } satisfies RackRoleLock]];
    })),
    bypassed: Object.fromEntries(Object.entries(bypassRaw).slice(0, 512)
      .filter(([k]) => k && k.length <= 120).map(([k, v]) => [k, v === true])),
    learnedCorrections: (Array.isArray(r.learnedCorrections) ? r.learnedCorrections : [])
      .slice(-500).flatMap((item) => {
        const c = rec(item);
        if (!c || !str(c.trackRole, 40) || !str(c.effect, 40) || !str(c.param, 40)
          || typeof c.delta !== 'number' || !Number.isFinite(c.delta)) return [];
        return [{
          trackRole: str(c.trackRole, 40), effect: str(c.effect, 40),
          param: str(c.param, 40), delta: clamp(c.delta, -1000, 1000),
          at: str(c.at, 40),
        }];
      }),
  };
}

export function rackLearnedIsEmpty(r: RackLearnedSnapshot): boolean {
  return r.projectMode === 'auto' && !Object.keys(r.trackModes).length
    && !Object.keys(r.effectModes).length && !Object.keys(r.lockedParams).length
    && !Object.keys(r.roleLocks).length && !Object.keys(r.bypassed).length
    && !r.learnedCorrections.length;
}

export interface RackMergeReport { addedLocks: number; addedCorrections: number; conflicts: number }

export function mergeRackLearned(
  local: RackLearnedSnapshot, imported: RackLearnedSnapshot,
): { rack: RackLearnedSnapshot; report: RackMergeReport } {
  const a = normalizeRackLearned(local);
  const b = normalizeRackLearned(imported);
  const report: RackMergeReport = { addedLocks: 0, addedCorrections: 0, conflicts: 0 };
  const mergeModes = (x: Record<string, string>, y: Record<string, string>) => {
    const out = { ...x };
    for (const [k, v] of Object.entries(y)) {
      if (!(k in out)) out[k] = v;
      else if (out[k] !== v) report.conflicts += 1; // local conservé, dit
    }
    return out;
  };
  if (a.projectMode !== b.projectMode && b.projectMode !== 'auto') report.conflicts += 1;
  const lockedParams: Record<string, string[]> = { ...a.lockedParams };
  for (const [k, v] of Object.entries(b.lockedParams)) {
    lockedParams[k] = [...new Set([...(lockedParams[k] ?? []), ...v])].slice(0, 64);
  }
  const roleLocks: Record<string, RackRoleLock> = { ...a.roleLocks };
  for (const [k, lock] of Object.entries(b.roleLocks)) {
    const existing = roleLocks[k];
    if (!existing) { roleLocks[k] = lock; report.addedLocks += 1; continue; }
    if (JSON.stringify(existing) !== JSON.stringify(lock)) {
      report.conflicts += 1;
      // Verrou daté le plus récent gagne (LWW daté, comme les verdicts).
      if ((lock.at ?? '') > (existing.at ?? '')) roleLocks[k] = lock;
    }
  }
  const bypassed: Record<string, boolean> = { ...a.bypassed };
  for (const [k, v] of Object.entries(b.bypassed)) {
    if (!(k in bypassed)) bypassed[k] = v;
    else if (bypassed[k] !== v) report.conflicts += 1;
  }
  const corrKey = (c: RackLearnedCorrection) =>
    `${c.trackRole}|${c.effect}|${c.param}|${c.delta}|${c.at}`;
  const seen = new Set(a.learnedCorrections.map(corrKey));
  const learnedCorrections = [...a.learnedCorrections];
  for (const c of b.learnedCorrections) {
    if (!seen.has(corrKey(c))) {
      seen.add(corrKey(c));
      learnedCorrections.push(c);
      report.addedCorrections += 1;
    }
  }
  return {
    report,
    rack: normalizeRackLearned({
      projectMode: a.projectMode !== 'auto' ? a.projectMode : b.projectMode,
      trackModes: mergeModes(a.trackModes, b.trackModes),
      effectModes: mergeModes(a.effectModes, b.effectModes),
      lockedParams, roleLocks, bypassed,
      learnedCorrections: learnedCorrections.slice(-500),
    }),
  };
}

// ---------------------------------------------------------- THE Brain

export interface TheBrainSnapshot {
  episodic: Array<{ id: string; at: string; event: string; outcome: string }>;
  semantic: Array<{ id: string; concept: string; facts: string[]; confidence: number }>;
  procedural: Array<{ id: string; when: string[]; then: string; confidence: number }>;
  taste: { artists: string[]; genres: string[]; moods: string[]; likedTags: string[]; dislikedTags: string[] };
  signature: { label: string; descriptors: string[]; avoid: string[] };
  agents: Record<string, { wins: number; losses: number; missions: number; specialty: string }>;
  preferences: { weights: Record<string, number>; observations: number };
}

const conf = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 1) : fallback;

export function normalizeTheBrain(raw: unknown): TheBrainSnapshot | null {
  const r = rec(raw);
  if (!r) return null;
  const rows = (v: unknown, max: number): Array<Record<string, unknown>> =>
    Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!rec(x)).slice(0, max) : [];
  const tasteRaw = rec(r.taste) ?? {};
  const sigRaw = rec(r.signature) ?? {};
  const agentsRaw = rec(r.agents) ?? {};
  const prefRaw = rec(r.preferences) ?? {};
  const weightsRaw = rec(prefRaw.weights) ?? {};
  const weights: Record<string, number> = {};
  for (const [key, value] of Object.entries(weightsRaw).slice(0, 512)) {
    const cleanKey = str(key, 120);
    if (cleanKey && typeof value === 'number' && Number.isFinite(value)) {
      weights[cleanKey] = clamp(value, -10, 10);
    }
  }
  return {
    episodic: rows(r.episodic, 200).map((e, i) => ({
      id: str(e.id, 80) || `episode-${i + 1}`,
      at: str(e.at, 40), event: str(e.event, 300), outcome: str(e.outcome, 300),
    })).filter((e) => e.event || e.outcome),
    semantic: rows(r.semantic, 200).map((e, i) => ({
      id: str(e.id, 80) || `semantic-${i + 1}`,
      concept: str(e.concept, 120), facts: strList(e.facts, 24, 160),
      confidence: conf(e.confidence, 0.5),
    })).filter((e) => e.concept),
    procedural: rows(r.procedural, 200).map((e, i) => ({
      id: str(e.id, 80) || `proc-${i + 1}`,
      when: strList(e.when, 12, 120), then: str(e.then, 400),
      confidence: conf(e.confidence, 0.5),
    })).filter((e) => e.then),
    taste: {
      artists: strList(tasteRaw.artists, 64, 120),
      genres: strList(tasteRaw.genres, 64, 80),
      moods: strList(tasteRaw.moods, 64, 80),
      likedTags: strList(tasteRaw.likedTags, 128, 80),
      dislikedTags: strList(tasteRaw.dislikedTags, 128, 80),
    },
    signature: {
      label: str(sigRaw.label, 160),
      descriptors: strList(sigRaw.descriptors, 32, 160),
      avoid: strList(sigRaw.avoid, 32, 160),
    },
    agents: Object.fromEntries(Object.entries(agentsRaw).slice(0, 32).flatMap(([id, v]) => {
      const row = rec(v);
      if (!id || id.length > 40 || !row) return [];
      return [[id, {
        wins: count(row.wins), losses: count(row.losses),
        missions: Math.floor(count(row.missions)), specialty: str(row.specialty, 160),
      }]];
    })),
    preferences: {
      weights,
      observations: Math.floor(count(prefRaw.observations)),
    },
  };
}

export interface TheBrainMergeReport { addedEpisodes: number; conflicts: number }

const maxAbs = (a: number, b: number): number => (Math.abs(b) > Math.abs(a) ? b : a);
const isDefaultSignature = (s: TheBrainSnapshot['signature']) =>
  !s.label || s.label.includes('à apprendre');

export function mergeTheBrain(
  local: TheBrainSnapshot | null, imported: TheBrainSnapshot | null,
): { brain: TheBrainSnapshot | null; report: TheBrainMergeReport } {
  const report: TheBrainMergeReport = { addedEpisodes: 0, conflicts: 0 };
  if (!imported) return { brain: local, report };
  if (!local) {
    return { brain: imported, report: { addedEpisodes: imported.episodic.length, conflicts: 0 } };
  }
  const unionById = <T extends { id: string }>(a: T[], b: T[], countAdded = false): T[] => {
    const byId = new Map(a.map((x) => [x.id, x]));
    for (const item of b) {
      const existing = byId.get(item.id);
      if (!existing) {
        byId.set(item.id, item);
        if (countAdded) report.addedEpisodes += 1;
      } else if (JSON.stringify(existing) !== JSON.stringify(item)) {
        report.conflicts += 1; // local conservé, dit
      }
    }
    return [...byId.values()].slice(-200);
  };
  // Tags aimés/évités : union, mais un tag des deux côtés est un
  // conflit sans date — le côté local gagne, l'importé est retiré.
  const liked = new Set([...local.taste.likedTags, ...imported.taste.likedTags]);
  const disliked = new Set([...local.taste.dislikedTags, ...imported.taste.dislikedTags]);
  for (const tag of [...liked]) {
    if (!disliked.has(tag)) continue;
    report.conflicts += 1;
    if (local.taste.likedTags.includes(tag)) disliked.delete(tag);
    else if (local.taste.dislikedTags.includes(tag)) liked.delete(tag);
    else { liked.delete(tag); disliked.delete(tag); }
  }
  const signature = isDefaultSignature(local.signature) && !isDefaultSignature(imported.signature)
    ? imported.signature
    : local.signature;
  if (!isDefaultSignature(local.signature) && !isDefaultSignature(imported.signature)
    && JSON.stringify(local.signature) !== JSON.stringify(imported.signature)) {
    report.conflicts += 1;
  }
  const agents: TheBrainSnapshot['agents'] = { ...local.agents };
  for (const [id, row] of Object.entries(imported.agents)) {
    const existing = agents[id];
    agents[id] = existing ? {
      wins: Math.max(existing.wins, row.wins),
      losses: Math.max(existing.losses, row.losses),
      missions: Math.max(existing.missions, row.missions),
      specialty: existing.specialty || row.specialty,
    } : row;
  }
  const weights: Record<string, number> = { ...local.preferences.weights };
  for (const [key, value] of Object.entries(imported.preferences.weights)) {
    weights[key] = maxAbs(weights[key] ?? 0, value);
  }
  const unionList = (a: string[], b: string[], max: number) =>
    [...new Set([...a, ...b])].slice(0, max);
  return {
    report,
    brain: normalizeTheBrain({
      episodic: unionById(local.episodic, imported.episodic, true),
      semantic: unionById(local.semantic, imported.semantic),
      procedural: unionById(local.procedural, imported.procedural),
      taste: {
        artists: unionList(local.taste.artists, imported.taste.artists, 64),
        genres: unionList(local.taste.genres, imported.taste.genres, 64),
        moods: unionList(local.taste.moods, imported.taste.moods, 64),
        likedTags: [...liked].slice(0, 128),
        dislikedTags: [...disliked].slice(0, 128),
      },
      signature,
      agents,
      preferences: {
        weights,
        observations: Math.max(local.preferences.observations, imported.preferences.observations),
      },
    }),
  };
}
