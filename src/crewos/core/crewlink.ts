/**
 * CrewLink v1 — protocole d'échange CrewOS ↔ BeatCrew (fichier .crewlink.json).
 *
 * MVP : transfert par fichier. Demain : synchro LAN chiffrée et deep links
 * (voir docs/BEATCREW_BRIDGE.md). Règles :
 * - Aucun secret ne transite (rejet si un champ ressemble à une clé API).
 * - Aucune fonction paroles (exclusion Lorenzo) : lyrics/paroles sont
 *   retirés à l'export, à la validation et à la fusion, y compris dans
 *   le `data` générique des modules (assaini en profondeur, mêmes
 *   quotas que le lecteur BeatCrew de integration/crewos.ts).
 * - Validation stricte + plafonds de taille et de nombre d'entités.
 * - Audio base64 seulement si explicitement demandé et taille raisonnable.
 * - Fusion par ID + updatedAt, jamais d'écrasement silencieux : rapport
 *   d'import détaillé (ajoutés / mis à jour / ignorés car plus anciens).
 */
import { unzipSync } from 'fflate';
import { defaultChecklist, extractWikiLinks, newId } from './workspace';
import type {
  AgentTask, EntityRef, Idea, ModuleCollection, ModuleRecord, Note, Release, Sample, WorkspaceState,
} from './types';
import { MODULE_COLLECTIONS, moduleByCollection } from './modules';

export interface CrewLinkDoc {
  app: 'CrewOS' | 'BeatCrew';
  kind: 'crewlink';
  format: 1;
  exportedAt: string;
  source: { app: string; version?: string };
  entities: {
    projects: CrewProject[];
    samples: CrewSample[];
    ideas: CrewIdea[];
    notes: CrewNote[];
    agentTasks: CrewAgentTask[];
    releases: CrewRelease[];
    feedback: CrewFeedback[];
  } & Partial<Record<ModuleCollection, CrewModule[]>>;
  taste?: Record<string, number>;
  relations?: { id: string; from: EntityRef; to: EntityRef; label: string; createdAt: number }[];
  activity?: { message: string; createdAt: number }[];
}

interface CrewProject {
  id: string; title: string; bpm?: number; key?: string; genre?: string;
  status?: string; notes?: string; updatedAt: number;
}
interface CrewSample {
  id: string; name: string; bpm?: number; key?: string; type?: string;
  tags: string[]; duration?: number; sourceApp?: string; updatedAt: number;
  audio?: { mime: 'audio/wav'; base64: string };
}
interface CrewIdea {
  id: string; title: string; description?: string; chords?: string;
  bpm?: number; key?: string; mood?: string; status?: string; sampleIds: string[];
  updatedAt: number;
}
interface CrewNote {
  id: string; title: string; body: string; tags: string[]; links: string[];
  updatedAt: number;
}
interface CrewAgentTask {
  id: string; agentId: string; title: string; prompt: string; status: string;
  result?: string; contextRefs: string[]; updatedAt: number;
}
interface CrewRelease {
  id: string; title: string; status: string; releaseDate?: string;
  platforms: string[]; updatedAt: number;
}
interface CrewModule { id:string; title:string; status:string; notes:string; tags:string[]; linkedIds:string[]; data:Record<string,unknown>; updatedAt:number; }
interface CrewFeedback {
  id: string; targetType: string; targetId: string; liked?: boolean;
  corrections?: string; createdAt: number;
}

export const CREWLINK_MAX_BYTES = 12 * 1024 * 1024;
export const CREWLINK_MAX_ENTITIES = 5000;
/** Plafond toutes collections confondues : 5000 × ~30 collections fusionnées
 *  puis persistées d'un coup serait un déni de service local (vague 2). */
export const CREWLINK_MAX_TOTAL_ENTITIES = 30_000;
/** Timestamps acceptés : 1970 → 2100. Au-delà, tri/affichage de dates cassent. */
const MAX_TIMESTAMP = 4_102_444_800_000;
/** Valeurs ressemblant à des secrets, quel que soit le nom du champ porteur. */
const SECRET_VALUE = /(sk-ant-[A-Za-z0-9_-]{16,}|sk-or-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|hf_[A-Za-z0-9]{24,}|gsk_[A-Za-z0-9]{24,}|xox[baprs]-[A-Za-z0-9-]{10,})/;
export const CREWLINK_MAX_AUDIO_BASE64 = 2_800_000; // ~2 Mo d'audio par sample
/** Clés jamais transportées dans `data` modules : paroles, secrets, état
 * complet, blobs locaux, clés dangereuses pour les objets JS. */
const FORBIDDEN_DATA_KEY = /^(lyrics|paroles|state|statebefore|workspace|blobkey|base64|__proto__|constructor|prototype)$/i;
const SECRETISH_DATA_KEY = /(api[-_]?key|secret|token|password|passwd|credential|authorization|private[-_]?key)/i;
const LONG_BASE64 = /^[A-Za-z0-9+/=_-]{512,}$/;
const EMAIL_IN_TEXT = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;

/**
 * `data` module assaini en profondeur (quotas alignés BeatCrew) : JSON
 * borné, sans paroles/secret/blob/e-mail. Appliqué à l'export, à la
 * validation et à la fusion — un doc construit sans passer par
 * validateCrewLink ne peut pas non plus injecter de paroles.
 */
export function sanitizeCrewModuleData(v: unknown): Record<string, unknown> {
  const budget = { nodes: 1500, chars: 65536 };
  const clean = (value: unknown, depth: number): unknown => {
    if (budget.nodes <= 0 || budget.chars <= 0) return undefined;
    budget.nodes -= 1;
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    if (typeof value === 'string') {
      // eslint-disable-next-line no-control-regex -- nettoyage volontaire des métadonnées importées
      const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 2000);
      if (!text || text.startsWith('data:')) return undefined;
      if (!/\s/.test(value.trim()) && LONG_BASE64.test(value.trim())) return undefined;
      if (SECRET_VALUE.test(text)) return undefined;
      const out = text.replace(EMAIL_IN_TEXT, '[e-mail retiré]');
      budget.chars -= out.length;
      return out;
    }
    if (depth >= 6) return undefined;
    if (Array.isArray(value)) {
      const out: unknown[] = [];
      for (const item of value.slice(0, 256)) {
        const cleaned = clean(item, depth + 1);
        if (cleaned !== undefined) out.push(cleaned);
        if (budget.nodes <= 0 || budget.chars <= 0) break;
      }
      return out;
    }
    if (isObj(value)) {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        if (Object.keys(out).length >= 96) break;
        if (!key || key.length > 64 || FORBIDDEN_DATA_KEY.test(key) || SECRETISH_DATA_KEY.test(key)) continue;
        const cleaned = clean(item, depth + 1);
        if (cleaned !== undefined) out[key] = cleaned;
        if (budget.nodes <= 0 || budget.chars <= 0) break;
      }
      return out;
    }
    return undefined;
  };
  const cleaned = clean(v, 0);
  return isObj(cleaned) ? cleaned : {};
}

/** Retire lyrics/paroles au premier niveau d'une entité importée. */
function stripLyricsKeys<T extends Record<string, unknown>>(item: T): T {
  const out = { ...item };
  for (const key of Object.keys(out)) {
    if (/^(lyrics|paroles)$/i.test(key)) delete out[key];
  }
  return out;
}


/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

export interface ExportOptions {
  /** Export ciblé : seulement ces objets (+ leurs dépendances directes). */
  only?: EntityRef[];
  /** Audio base64 par sampleId, seulement si l'utilisateur l'a demandé. */
  audioBase64?: Record<string, string>;
}

export function exportCrewLink(state: WorkspaceState, options: ExportOptions = {}): CrewLinkDoc {
  const only = options.only;
  const wanted = (kind: string, id: string) =>
    !only || only.some((r) => r.kind === kind && r.id === id);

  const samples = state.samples.filter((s) => wanted('sample', s.id));
  const ideas = state.ideas.filter((i) => wanted('idea', i.id));
  // Dépendances directes : samples rattachés aux idées exportées.
  if (only) {
    for (const idea of ideas) {
      for (const sid of idea.sampleIds) {
        const s = state.samples.find((x) => x.id === sid);
        if (s && !samples.includes(s)) samples.push(s);
      }
    }
  }

  const wantedIds = new Set<string>(only?.map((r) => r.id) ?? []);
  if (only) {
    for (const idea of ideas) idea.sampleIds.forEach((id) => wantedIds.add(id));
    for (const release of state.releases) if (wanted('release', release.id) && release.ideaId) wantedIds.add(release.ideaId);
    for (const task of state.tasks) if (wanted('task', task.id)) task.context.forEach((c) => wantedIds.add(c.id));
    for (const c of MODULE_COLLECTIONS) for (const record of state[c] ?? []) {
      if (wanted('module', record.id)) record.linkedIds.forEach((id) => wantedIds.add(id));
    }
  }
  const include = (kind: string, id: string) => !only || wanted(kind, id) || wantedIds.has(id);

  return {
    app: 'CrewOS',
    kind: 'crewlink',
    format: 1,
    exportedAt: new Date().toISOString(),
    source: { app: 'CrewOS', version: '0.1.0' },
    entities: {
      projects: [],
      samples: state.samples.filter((s) => include('sample', s.id)).map((s) => ({
        id: s.id, name: s.name, bpm: s.bpm, key: s.musicalKey, type: s.type,
        tags: s.tags, duration: s.durationSec, sourceApp: s.sourceApp,
        updatedAt: s.updatedAt,
        ...(options.audioBase64?.[s.id]
          ? { audio: { mime: 'audio/wav' as const, base64: options.audioBase64[s.id]! } }
          : {}),
      })),
      ideas: state.ideas.filter((i) => include('idea', i.id)).map((i) => ({
        id: i.id, title: i.title, description: i.description,
        chords: i.chords, bpm: i.bpm, key: i.musicalKey, mood: i.mood,
        status: i.status, sampleIds: i.sampleIds, updatedAt: i.updatedAt,
      })),
      notes: state.notes.filter((n) => include('note', n.id)).map((n) => ({
        id: n.id, title: n.title, body: n.body, tags: n.tags,
        links: extractWikiLinks(n.body), updatedAt: n.updatedAt,
      })),
      agentTasks: state.tasks.filter((t) => include('task', t.id)).map((t) => ({
        id: t.id, agentId: t.agentId, title: t.prompt.slice(0, 80), prompt: t.prompt,
        status: t.status, result: t.output,
        contextRefs: t.context.map((c) => `${c.kind}:${c.id}`), updatedAt: t.updatedAt,
      })),
      releases: state.releases.filter((r) => include('release', r.id)).map((r) => ({
        id: r.id, title: r.title, status: r.status,
        releaseDate: r.releaseDate || undefined, platforms: r.platforms,
        updatedAt: r.updatedAt,
      })),
      feedback: state.learning.feedback.filter((f) => !only || wantedIds.has(f.targetId)).map((f) => ({
        id: f.id, targetType: f.targetKind, targetId: f.targetId,
        liked: f.useful, corrections: f.note, createdAt: f.createdAt,
      })),
      ...Object.fromEntries(MODULE_COLLECTIONS.map((c) => [c,
        (state[c] ?? []).filter((m) => include('module', m.id)).map((m) => ({
          id:m.id,title:m.title,status:m.status,notes:m.notes,tags:m.tags,linkedIds:m.linkedIds,data:sanitizeCrewModuleData(m.data),updatedAt:m.updatedAt,
        }))])),
    },
    taste: state.learning.taste,
    activity: state.activity.slice(0, 50).map((a) => ({ message: a.message, createdAt: a.createdAt })),
    relations: state.relations.filter((r) => !only || (wantedIds.has(r.from.id) && wantedIds.has(r.to.id))),
  };
}

/* ------------------------------------------------------------------ */
/* Validation stricte                                                  */
/* ------------------------------------------------------------------ */

export type CrewLinkResult =
  | { ok: true; doc: CrewLinkDoc }
  | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function checkList(
  v: unknown, name: string, required: Record<string, 'string' | 'number' | 'array'>,
): string | null {
  if (!Array.isArray(v)) return `entities.${name} absent ou invalide.`;
  if (v.length > CREWLINK_MAX_ENTITIES) return `entities.${name} trop volumineux (${v.length}).`;
  for (const item of v) {
    if (!isObj(item)) return `Entrée invalide dans entities.${name}.`;
    // Champs optionnels inclus : aucune chaîne géante, aucun tableau
    // d'objets (tags/sampleIds/… sont des string[] rendus tels quels par
    // l'UI : un objet dedans planterait React), timestamps bornés.
    for (const [field, value] of Object.entries(item)) {
      if (isStr(value) && value.length > 200_000) return `entities.${name}.${field} trop long.`;
      if (Array.isArray(value)) {
        if (value.length > 1000) return `entities.${name}.${field} trop volumineux (${value.length}).`;
        if (value.some((x) => !isStr(x) || x.length > 1000)) return `entities.${name}.${field} doit contenir des chaînes courtes.`;
      }
      if ((field === 'updatedAt' || field === 'createdAt') && (!isNum(value) || value < 0 || value > MAX_TIMESTAMP)) {
        return `entities.${name}.${field} hors limites.`;
      }
    }
    for (const [field, kind] of Object.entries(required)) {
      const value = item[field];
      if (kind === 'string' && !isStr(value)) return `entities.${name}.${field} doit être une chaîne.`;
      if (kind === 'number' && !isNum(value)) return `entities.${name}.${field} doit être un nombre.`;
      if (kind === 'array' && !Array.isArray(value)) return `entities.${name}.${field} doit être un tableau.`;
    }
  }
  return null;
}

export function validateCrewLink(raw: string): CrewLinkResult {
  if (raw.length > CREWLINK_MAX_BYTES) {
    return { ok: false, error: `Fichier trop gros (${(raw.length / 1024 / 1024).toFixed(1)} Mo, max 12 Mo).` };
  }
  if (/"(api[_-]?key|aiApiKey|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|authorization|secret|password|passwd|token)"\s*:/i.test(raw) || SECRET_VALUE.test(raw)) {
    return { ok: false, error: 'Fichier rejeté : il contient un champ ou une valeur ressemblant à un secret. CrewLink ne transporte jamais de clés.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'JSON illisible.' };
  }
  if (!isObj(parsed)) return { ok: false, error: 'Racine non-objet.' };
  if (parsed.kind !== 'crewlink') return { ok: false, error: `kind inconnu (« ${String(parsed.kind)} »), attendu « crewlink ».` };
  if (parsed.format !== 1) return { ok: false, error: `Format CrewLink non supporté : ${String(parsed.format)}.` };
  if (parsed.app !== 'CrewOS' && parsed.app !== 'BeatCrew') {
    return { ok: false, error: `App émettrice inconnue : ${String(parsed.app)}.` };
  }
  const e = parsed.entities;
  if (!isObj(e)) return { ok: false, error: 'entities manquant.' };

  const checks: [unknown, string, Record<string, 'string' | 'number' | 'array'>][] = [
    [e.projects, 'projects', { id: 'string', title: 'string', updatedAt: 'number' }],
    [e.samples, 'samples', { id: 'string', name: 'string', tags: 'array', updatedAt: 'number' }],
    [e.ideas, 'ideas', { id: 'string', title: 'string', sampleIds: 'array', updatedAt: 'number' }],
    [e.notes, 'notes', { id: 'string', title: 'string', body: 'string', tags: 'array', links: 'array', updatedAt: 'number' }],
    [e.agentTasks, 'agentTasks', { id: 'string', agentId: 'string', prompt: 'string', status: 'string', contextRefs: 'array', updatedAt: 'number' }],
    [e.releases, 'releases', { id: 'string', title: 'string', status: 'string', platforms: 'array', updatedAt: 'number' }],
    [e.feedback, 'feedback', { id: 'string', targetType: 'string', targetId: 'string', createdAt: 'number' }],
  ];
  for (const [v, name, req] of checks) {
    const err = checkList(v, name, req);
    if (err) return { ok: false, error: err };
  }
  for (const c of MODULE_COLLECTIONS) {
    if (e[c] !== undefined) {
      const err = checkList(e[c], c, { id:'string', title:'string', status:'string', notes:'string', tags:'array', linkedIds:'array', updatedAt:'number' });
      if (err) return { ok:false, error:err };
      for (const item of e[c] as Record<string,unknown>[]) if (!isObj(item.data)) return { ok:false, error:`entities.${c}.data doit être un objet.` };
    }
  }
  if (parsed.relations !== undefined) {
    const err = checkList(parsed.relations, 'relations', { id: 'string', label: 'string', createdAt: 'number' });
    if (err) return { ok: false, error: err };
  }
  const totalEntities = checks.reduce((n, [v]) => n + (Array.isArray(v) ? v.length : 0), 0)
    + MODULE_COLLECTIONS.reduce((n, c) => n + (Array.isArray(e[c]) ? (e[c] as unknown[]).length : 0), 0)
    + (Array.isArray(parsed.relations) ? parsed.relations.length : 0);
  if (totalEntities > CREWLINK_MAX_TOTAL_ENTITIES) {
    return { ok: false, error: `Fichier trop volumineux : ${totalEntities} entités (max ${CREWLINK_MAX_TOTAL_ENTITIES}).` };
  }
  if (parsed.taste !== undefined) {
    if (!isObj(parsed.taste)) return { ok: false, error: 'taste doit être un objet.' };
    const tasteEntries = Object.entries(parsed.taste);
    if (tasteEntries.length > 1000) return { ok: false, error: 'taste trop volumineux.' };
    for (const [tag, weight] of tasteEntries) {
      if (tag.length > 200 || !isNum(weight) || Math.abs(weight) > 100) {
        return { ok: false, error: 'taste contient un poids hors limites.' };
      }
    }
  }
  for (const s of e.samples as Record<string, unknown>[]) {
    if (s.audio !== undefined) {
      if (!isObj(s.audio) || s.audio.mime !== 'audio/wav' || !isStr(s.audio.base64)) {
        return { ok: false, error: `Audio invalide pour le sample « ${String(s.name)} » (attendu audio/wav base64).` };
      }
      if (s.audio.base64.length > CREWLINK_MAX_AUDIO_BASE64) {
        return { ok: false, error: `Audio trop gros pour « ${String(s.name)} » (max ~2 Mo par sample en CrewLink).` };
      }
      if (!/^[A-Za-z0-9+/=\s]+$/.test(s.audio.base64)) {
        return { ok: false, error: `Base64 invalide pour « ${String(s.name)} ».` };
      }
    }
  }
  // Exclusion paroles : strip avant de rendre le doc, quelle que soit la
  // collection porteuse ; `data` modules assaini en profondeur.
  for (const list of Object.values(e)) {
    if (!Array.isArray(list)) continue;
    for (let i = 0; i < list.length; i++) {
      if (isObj(list[i])) list[i] = stripLyricsKeys(list[i] as Record<string, unknown>);
    }
  }
  for (const c of MODULE_COLLECTIONS) {
    if (Array.isArray(e[c])) {
      for (const item of e[c] as Record<string, unknown>[]) {
        item.data = sanitizeCrewModuleData(item.data);
      }
    }
  }
  if (isObj(parsed.taste)) {
    for (const key of Object.keys(parsed.taste)) {
      if (/^(lyrics|paroles)$/i.test(key)) delete parsed.taste[key];
    }
  }
  return { ok: true, doc: parsed as unknown as CrewLinkDoc };
}

/* ------------------------------------------------------------------ */
/* Fusion sans écrasement silencieux                                   */
/* ------------------------------------------------------------------ */

export interface MergeReport {
  added: number;
  updated: number;
  skippedOlder: number;
  details: string[];
}

export interface MergeOutcome {
  state: WorkspaceState;
  report: MergeReport;
  /** Blobs audio à stocker dans IndexedDB (clé → base64 WAV). */
  blobs: { key: string; base64: string; mime: string }[];
}

function mergeList<T extends { id: string; updatedAt: number }>(
  existing: T[], incoming: T[], label: string, report: MergeReport,
): T[] {
  const byId = new Map(existing.map((e) => [e.id, e]));
  for (const item of incoming) {
    const current = byId.get(item.id);
    if (!current) {
      byId.set(item.id, item);
      report.added += 1;
      report.details.push(`+ ${label} ajouté : ${item.id}`);
    } else if (item.updatedAt > current.updatedAt) {
      byId.set(item.id, item);
      report.updated += 1;
      report.details.push(`↻ ${label} mis à jour (plus récent) : ${item.id}`);
    } else {
      report.skippedOlder += 1;
      report.details.push(`= ${label} ignoré (version locale plus récente ou égale) : ${item.id}`);
    }
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

const SAMPLE_TYPES = ['kick', 'snare', 'hat', 'percussion', 'basse', 'mélodie', 'accord', 'boucle', 'voix', 'fx', 'autre'];
const IDEA_STATUSES = ['brute', 'en cours', 'arrangée', 'abandonnée'];
const RELEASE_STATUSES = ['idée', 'production', 'mix', 'mastering', 'prête', 'publiée'];

export function mergeCrewLink(state: WorkspaceState, doc: CrewLinkDoc): MergeOutcome {
  const report: MergeReport = { added: 0, updated: 0, skippedOlder: 0, details: [] };
  const blobs: MergeOutcome['blobs'] = [];
  const e = doc.entities;

  const incomingSamples: Sample[] = e.samples.map((s) => {
    const existing = state.samples.find((x) => x.id === s.id);
    let blobKey = existing?.blobKey;
    if (s.audio) {
      blobKey = newId('blob');
      blobs.push({ key: blobKey, base64: s.audio.base64, mime: s.audio.mime });
    }
    return {
      id: s.id, name: s.name,
      kind: blobKey ? 'file' : (existing?.kind ?? 'file'),
      demoRecipe: existing?.demoRecipe,
      blobKey, mime: s.audio ? 'audio/wav' : existing?.mime,
      sizeBytes: s.audio ? Math.floor(s.audio.base64.length * 0.75) : (existing?.sizeBytes ?? 0),
      durationSec: s.duration ?? existing?.durationSec ?? 0,
      peaks: existing?.peaks ?? [],
      bpm: s.bpm ?? existing?.bpm, musicalKey: s.key ?? existing?.musicalKey,
      type: (SAMPLE_TYPES.includes(s.type ?? '') ? s.type : 'autre') as Sample['type'],
      tags: s.tags.length ? s.tags : (existing?.tags ?? []), favorite: existing?.favorite ?? false,
      sourceApp: 'syncbridge', createdAt: existing?.createdAt ?? s.updatedAt,
      updatedAt: s.updatedAt,
    };
  });

  const incomingIdeas: Idea[] = e.ideas.map((i) => {
    const existing = state.ideas.find((x) => x.id === i.id);
    return {
      id: i.id, title: i.title, description: i.description ?? '', lyrics: '', // paroles jamais importées (exclusion)
      chords: i.chords ?? '', bpm: i.bpm, musicalKey: i.key ?? '', mood: i.mood ?? '',
      status: (IDEA_STATUSES.includes(i.status ?? '') ? i.status : 'brute') as Idea['status'],
      sampleIds: i.sampleIds.filter((id) => state.samples.some((x) => x.id === id) || e.samples.some((x) => x.id === id)), audioBlobKey: existing?.audioBlobKey,
      audioDurationSec: existing?.audioDurationSec,
      sourceApp: 'syncbridge', createdAt: existing?.createdAt ?? i.updatedAt, updatedAt: i.updatedAt,
    };
  });

  const incomingNotes: Note[] = e.notes.map((n) => {
    const existing = state.notes.find((x) => x.id === n.id);
    return {
      id: n.id, title: n.title, body: n.body, tags: n.tags,
      sourceApp: 'syncbridge', createdAt: existing?.createdAt ?? n.updatedAt, updatedAt: n.updatedAt,
    };
  });

  const incomingTasks: AgentTask[] = e.agentTasks.map((t) => {
    const existing = state.tasks.find((x) => x.id === t.id);
    return {
      id: t.id, agentId: t.agentId, prompt: t.prompt,
      context: t.contextRefs.map((r) => {
        const [kind, ...rest] = r.split(':');
        return {
          kind: (['sample', 'idea', 'note', 'task', 'release', 'file', 'module'].includes(kind ?? '')
            ? kind : 'note') as EntityRef['kind'],
          id: rest.join(':'), label: rest.join(':'),
        };
      }),
      status: t.result ? 'terminée' : 'en attente',
      output: t.result ?? '', engine: 'local',
      engineLabel: `importé de ${doc.app}`,
      sourceApp: 'syncbridge', createdAt: existing?.createdAt ?? t.updatedAt, updatedAt: t.updatedAt,
    };
  });

  // Projets BeatCrew → releases CrewOS (le projet devient une sortie à piloter)
  // + releases explicites.
  const projectReleases: Release[] = e.projects.map((p) => {
    const existing = state.releases.find((x) => x.id === p.id);
    return {
      id: p.id, title: p.title, artist: existing?.artist ?? 'Lorenzo',
      status: (RELEASE_STATUSES.includes(p.status ?? '') ? p.status : 'production') as Release['status'],
      releaseDate: existing?.releaseDate ?? '', platforms: existing?.platforms ?? [],
      checklist: existing?.checklist ?? defaultChecklist(),
      sourceApp: 'syncbridge', createdAt: existing?.createdAt ?? p.updatedAt, updatedAt: p.updatedAt,
    };
  });
  const incomingReleases: Release[] = e.releases.map((r) => {
    const existing = state.releases.find((x) => x.id === r.id);
    return {
      id: r.id, title: r.title, artist: existing?.artist ?? 'Lorenzo',
      status: (RELEASE_STATUSES.includes(r.status) ? r.status : 'production') as Release['status'],
      releaseDate: r.releaseDate ?? '', platforms: r.platforms,
      checklist: existing?.checklist ?? defaultChecklist(),
      sourceApp: 'syncbridge', createdAt: existing?.createdAt ?? r.updatedAt, updatedAt: r.updatedAt,
    };
  });

  const taste = { ...state.learning.taste };
  const exportKey = `${doc.app}:${doc.exportedAt}`;
  const alreadyImported = (state.learning.importedCrewLinkExports ?? []).includes(exportKey);
  if (doc.taste && !alreadyImported) {
    for (const [tag, weight] of Object.entries(doc.taste)) {
      if (/^(lyrics|paroles)$/i.test(tag)) continue; // exclusion paroles
      if (typeof weight === 'number' && Number.isFinite(weight)) {
        taste[tag] = (taste[tag] ?? 0) + weight;
      }
    }
  }
  const knownFeedback = new Set(state.learning.feedback.map((f) => f.id));
  const newFeedback = e.feedback
    .filter((f) => !knownFeedback.has(f.id))
    .map((f) => ({
      id: f.id,
      targetKind: (['sample', 'idea', 'note', 'task', 'release', 'file'].includes(f.targetType)
        ? f.targetType : 'suggestion') as 'sample' | 'suggestion',
      targetId: f.targetId, useful: f.liked ?? true, note: f.corrections,
      createdAt: f.createdAt,
    }));
  if (newFeedback.length) {
    report.added += newFeedback.length;
    report.details.push(`+ ${newFeedback.length} feedback(s) partagé(s) importé(s)`);
  }

  const mergedModules = Object.fromEntries(MODULE_COLLECTIONS.map((c) => {
    const incoming: ModuleRecord[] = ((e[c] ?? []) as CrewModule[]).map((m) => {
      const existing = (state[c] ?? []).find((x) => x.id === m.id);
      return { id:m.id, collection:c, title:m.title, status:m.status, notes:m.notes, tags:m.tags,
        linkedIds:m.linkedIds, data:sanitizeCrewModuleData(m.data), sourceApp: moduleByCollection(c)?.id ?? 'syncbridge',
        createdAt: existing?.createdAt ?? m.updatedAt, updatedAt:m.updatedAt };
    });
    return [c, mergeList(state[c] ?? [], incoming, c, report)];
  })) as Record<ModuleCollection, ModuleRecord[]>;
  const merged: WorkspaceState = {
    ...state,
    samples: mergeList(state.samples, incomingSamples, 'sample', report),
    ideas: mergeList(state.ideas, incomingIdeas, 'idée', report),
    notes: mergeList(state.notes, incomingNotes, 'note', report),
    tasks: mergeList(state.tasks, incomingTasks, 'tâche agent', report),
    releases: mergeList(state.releases, [...projectReleases, ...incomingReleases], 'release/projet', report),
    ...mergedModules,
    relations: [
      ...(doc.relations ?? []).filter((r) => !state.relations.some((x) => x.id === r.id)),
      ...state.relations,
    ],
    learning: {
      ...state.learning,
      taste,
      feedback: [...newFeedback, ...state.learning.feedback],
      importedCrewLinkExports: alreadyImported
        ? state.learning.importedCrewLinkExports
        : [...(state.learning.importedCrewLinkExports ?? []), exportKey].slice(-100),
    },
  };
  return { state: merged, report, blobs };
}

/* ------------------------------------------------------------------ */
/* Import .beatcrew (zip : project.json + samples/*.wav)               */
/* ------------------------------------------------------------------ */

export interface BeatcrewImport {
  projectTitle: string;
  bpm?: number;
  musicalKey?: string;
  genre?: string;
  summary: string;
  sampleFiles: { name: string; bytes: Uint8Array }[];
}

export type BeatcrewResult =
  | { ok: true; data: BeatcrewImport }
  | { ok: false; error: string };

export const BEATCREW_MAX_BYTES = 200 * 1024 * 1024;

export function parseBeatcrewZip(bytes: Uint8Array): BeatcrewResult {
  if (bytes.length > BEATCREW_MAX_BYTES) {
    return { ok: false, error: 'Fichier .beatcrew trop gros (> 200 Mo).' };
  }
  let files: Record<string, Uint8Array>;
  // Quotas anti zip-bomb AVANT décompression (même esprit que unpackProject) :
  // nombre d'entrées, taille décompressée totale et par fichier bornés via le
  // filtre fflate qui voit les tailles déclarées dans l'en-tête zip.
  let entries = 0;
  let declaredTotal = 0;
  let jsonTotal = 0;
  let audioCount = 0;
  const seen = new Set<string>();
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        entries++;
        if (entries > 512) throw new Error('trop d’entrées');
        // Extraction sélective (comme unpackProject) : seuls les *.json
        // bornés et l'audio sont décompressés. Le reste (exécutables,
        // remplissage) est compté mais jamais gonflé en mémoire.
        const isJson = /\.json$/i.test(file.name);
        const isAudio = /\.(wav|mp3|ogg|flac|m4a)$/i.test(file.name);
        if (!isJson && !isAudio) return false;
        if (seen.has(file.name)) throw new Error('élément en double');
        seen.add(file.name);
        if (isJson) {
          jsonTotal += file.originalSize;
          if (file.originalSize > 16 * 1024 * 1024 || jsonTotal > 16 * 1024 * 1024) throw new Error('description du projet trop grosse');
        } else {
          audioCount++;
          if (audioCount > 200) throw new Error('trop de samples');
          if (file.originalSize > 128 * 1024 * 1024) throw new Error('fichier trop gros');
        }
        declaredTotal += file.originalSize;
        if (declaredTotal > 256 * 1024 * 1024) throw new Error('archive décompressée trop grosse');
        if (declaredTotal > 32 * 1024 * 1024 && declaredTotal > bytes.length * 100) throw new Error('ratio de compression anormal');
        return true;
      },
    });
  } catch (e) {
    const detail = e instanceof Error && /(trop|double|ratio|grosse)/.test(e.message) ? ` (${e.message})` : '';
    return { ok: false, error: `Archive refusée ou illisible${detail} : quotas de sécurité ou zip .beatcrew invalide.` };
  }
  const names = Object.keys(files);
  const projectName = names.find((n) => n.toLowerCase().endsWith('project.json'))
    ?? names.find((n) => n.toLowerCase().endsWith('.json'));
  if (!projectName) {
    return { ok: false, error: 'Aucun project.json dans l’archive .beatcrew.' };
  }
  let project: Record<string, unknown>;
  try {
    const doc = JSON.parse(new TextDecoder().decode(files[projectName])) as Record<string, unknown>;
    // Format réel .beatcrew : { app, format, project: {…} }
    project = (doc.project && typeof doc.project === 'object' ? doc.project : doc) as Record<string, unknown>;
  } catch {
    return { ok: false, error: 'project.json illisible (JSON invalide).' };
  }
  // Métadonnées importées = données : caractères de contrôle/bidi retirés,
  // longueurs bornées, nombres finis (1e999 se parse en Infinity).
  // eslint-disable-next-line no-control-regex -- nettoyage volontaire des métadonnées importées
  const clean = (v: string) => v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ').trim().slice(0, 200);
  const str = (...keys: string[]): string | undefined => {
    for (const k of keys) if (typeof project[k] === 'string' && project[k]) return clean(project[k] as string) || undefined;
    return undefined;
  };
  const num = (...keys: string[]): number | undefined => {
    for (const k of keys) {
      const v = project[k];
      if (typeof v === 'number' && Number.isFinite(v)) return Math.max(20, Math.min(400, v));
    }
    return undefined;
  };
  const title = str('title', 'name', 'projectName') ?? 'Projet BeatCrew importé';
  const bpm = num('bpm', 'tempo');
  const musicalKey = str('musicalKey', 'tonality')
    ?? (project.key && typeof project.key === 'object'
      ? clean(`${['Do','Do#','Ré','Ré#','Mi','Fa','Fa#','Sol','Sol#','La','La#','Si'][(project.key as { root?: number }).root ?? 0] ?? ''} ${typeof (project.key as { scale?: unknown }).scale === 'string' ? (project.key as { scale: string }).scale : ''}`)
      : str('key'));
  const genre = str('genre', 'style');
  const tracks = Array.isArray(project.tracks) ? project.tracks.length : undefined;

  const sampleFiles = names
    .filter((n) => /\.(wav|mp3|ogg|flac|m4a)$/i.test(n))
    .slice(0, 200)
    .map((n) => ({ name: n.split('/').pop() ?? n, bytes: files[n]! }));

  const summary = [
    `Projet BeatCrew « ${title} » importé dans CrewOS.`,
    bpm ? `BPM : ${bpm}` : '',
    musicalKey ? `Tonalité : ${musicalKey}` : '',
    genre ? `Genre : ${genre}` : '',
    tracks !== undefined ? `Pistes : ${tracks}` : '',
    `Samples audio dans l’archive : ${sampleFiles.length}`,
    '',
    'Note : les patterns/effets BeatCrew ne sont pas recréés dans CrewOS (c’est le rôle de BeatCrew) ; CrewOS reçoit le projet, ses métadonnées et ses samples.',
  ].filter(Boolean).join('\n');

  return {
    ok: true,
    data: { projectTitle: title, bpm, musicalKey, genre, summary, sampleFiles },
  };
}
