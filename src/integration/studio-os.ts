// Studio OS côté BeatCrew : phases 6/7, Spotify TasteBridge, Free
// Resource Hunter et améliorations globales, en logique pure testable.
//
// Les écrans/actions réels vivent dans StudioOSView et CrewOSView ; ce
// module fournit les protocoles, validations, transformations musicales,
// registres et rapports. Aucun faux service : LAN/temps réel/modèles
// lourds sont des protocoles/clients à valider sur appareils, Spotify ne
// fournit que des métadonnées autorisées, les ressources gratuites passent
// par licence + quarantaine + provenance.

import type { Note, Project, Track } from '../core/types';
import { spotifyAuthUrl, validateSpotifyRedirectUri } from '../crewos/core/spotify';
import { SIGNATURE_MASTER_PRESETS, type SignaturePresetId } from '../audio/dsp/excellence';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const clean = (v: unknown, max: number) =>
  typeof v === 'string' ? [...v].map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('').trim().slice(0, max) : '';

/* ---------------------------------------------------------- deep links */

export interface BeatCrewDeepLink {
  action: 'open-crewos' | 'open-project' | 'open-studio' | 'brief' | 'control';
  entityId?: string;
  label?: string;
}

/** Parseur hostile par défaut : une URL n'exécute jamais d'action directe. */
export function parseBeatCrewDeepLink(raw: string): BeatCrewDeepLink | null {
  if (!raw || raw.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'beatcrew:' && url.protocol !== 'app.beatcrew.studio:') return null;
  const action = (url.hostname || url.pathname.replace(/^\//, '')).toLowerCase();
  const allowed = ['open-crewos', 'open-project', 'open-studio', 'brief', 'control'] as const;
  if (!(allowed as readonly string[]).includes(action)) return null;
  const entityId = clean(url.searchParams.get('id') ?? '', 128);
  if (entityId && !/^[A-Za-z0-9._:-]+$/.test(entityId)) return null;
  const label = clean(url.searchParams.get('label') ?? '', 160);
  return {
    action: action as BeatCrewDeepLink['action'],
    ...(entityId ? { entityId } : {}),
    ...(label ? { label } : {}),
  };
}

export function buildBeatCrewDeepLink(link: BeatCrewDeepLink): string {
  const url = new URL(`beatcrew://${link.action}`);
  if (link.entityId) url.searchParams.set('id', link.entityId.slice(0, 128));
  if (link.label) url.searchParams.set('label', link.label.slice(0, 160));
  return url.toString();
}

/* --------------------------------------------------------------- LAN sync */

export interface LanEnvelope {
  kind: 'beatcrew-lan';
  version: 1;
  deviceId: string;
  pairingCode: string;
  sentAt: string;
  entity: string;
  entityId: string;
  updatedAt: string;
  payload: Record<string, unknown>;
}

export function pairingCodeFromSeed(seed: string): string {
  let h = 2166136261;
  for (const ch of seed) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 16777619);
  }
  return String(Math.abs(h) % 1000000).padStart(6, '0');
}

const SECRET_KEY = /(api[-_]?key|secret|token(?!s)|password|credential|authorization|private[-_]?key)/i;

export function sanitizeLanPayload(value: unknown, depth = 0): unknown {
  if (depth > 6) return undefined;
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return Number.isFinite(value as number) ? value : undefined;
  if (typeof value === 'string') return value.slice(0, 4000);
  if (Array.isArray(value)) return value.slice(0, 256).map((v) => sanitizeLanPayload(v, depth + 1)).filter((v) => v !== undefined);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>).slice(0, 96)) {
      if (SECRET_KEY.test(key) || ['__proto__', 'constructor', 'prototype', 'lyrics', 'paroles'].includes(key.toLowerCase())) continue;
      const cleaned = sanitizeLanPayload(v, depth + 1);
      if (cleaned !== undefined) out[key.slice(0, 64)] = cleaned;
    }
    return out;
  }
  return undefined;
}

export function makeLanEnvelope(input: Omit<LanEnvelope, 'kind' | 'version' | 'payload'> & { payload: Record<string, unknown> }): LanEnvelope {
  return {
    kind: 'beatcrew-lan',
    version: 1,
    deviceId: clean(input.deviceId, 80),
    pairingCode: clean(input.pairingCode, 12),
    sentAt: input.sentAt,
    entity: clean(input.entity, 80),
    entityId: clean(input.entityId, 128),
    updatedAt: input.updatedAt,
    payload: sanitizeLanPayload(input.payload) as Record<string, unknown>,
  };
}

export function parseLanEnvelope(raw: unknown, expectedPairingCode?: string): LanEnvelope | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.kind !== 'beatcrew-lan' || r.version !== 1) return null;
  const pairingCode = clean(r.pairingCode, 12);
  if (expectedPairingCode && pairingCode !== expectedPairingCode) return null;
  const entity = clean(r.entity, 80);
  const entityId = clean(r.entityId, 128);
  if (!entity || !entityId || typeof r.payload !== 'object' || r.payload === null || Array.isArray(r.payload)) return null;
  return makeLanEnvelope({
    deviceId: clean(r.deviceId, 80),
    pairingCode,
    sentAt: clean(r.sentAt, 40) || new Date(0).toISOString(),
    entity,
    entityId,
    updatedAt: clean(r.updatedAt, 40) || new Date(0).toISOString(),
    payload: r.payload as Record<string, unknown>,
  });
}

/** Conflit LAN : plus récent gagne, égalité = local conservé (pas d'écrasement). */
export function lanConflictWinner(localUpdatedAt: string, remoteUpdatedAt: string): 'local' | 'remote' {
  return Date.parse(remoteUpdatedAt) > Date.parse(localUpdatedAt) ? 'remote' : 'local';
}

/* ------------------------------------------------------------ DAW bridge */

export interface DawPackManifest {
  kind: 'beatcrew-daw-pack';
  version: 1;
  projectId: string;
  title: string;
  bpm: number;
  key: Project['key'];
  files: Array<{ name: string; role: string; format: 'wav24' | 'wav32f' | 'midi' | 'json' | 'musicxml' }>;
  dawGuides: Record<'fl-studio' | 'ableton' | 'reaper' | 'generic', string[]>;
  rightsNote: string;
}

export function dawPackManifest(project: Project): DawPackManifest {
  const files: DawPackManifest['files'] = [
    { name: '00_mix_24bit.wav', role: 'mix', format: 'wav24' },
    { name: '00_mix_32float.wav', role: 'mix-headroom', format: 'wav32f' },
    { name: 'projet.mid', role: 'midi', format: 'midi' },
    { name: 'projet.musicxml', role: 'partition', format: 'musicxml' },
    { name: 'manifest.json', role: 'metadonnees', format: 'json' },
    ...project.tracks.map((track, i) => ({
      name: `${String(i + 1).padStart(2, '0')}_${track.role}.wav`,
      role: track.role,
      format: 'wav24' as const,
    })),
  ];
  return {
    kind: 'beatcrew-daw-pack',
    version: 1,
    projectId: project.id,
    title: project.name,
    bpm: project.bpm,
    key: project.key,
    files,
    dawGuides: {
      'fl-studio': ['Régler le tempo du projet sur le BPM du manifest.', 'Importer les stems en pistes audio alignées au début.', 'Importer projet.mid pour rejouer les patterns.'],
      ableton: ['Désactiver Warp sur les stems ou choisir Beats selon le rôle.', 'Aligner les clips au premier temps.', 'Importer le MIDI sur des pistes séparées.'],
      reaper: ['Créer une piste par stem, même point de départ.', 'Importer le MIDI en pistes séparées.', 'Vérifier la fréquence d’échantillonnage du projet.'],
      generic: ['Stems WAV 24 bits alignés, MIDI type 1, MusicXML et manifest JSON.'],
    },
    rightsNote: 'Vérifier RightsLedger avant envoi à un client, placement ou publication.',
  };
}

const XML_ESCAPE: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const xml = (s: string) => s.replace(/[&<>"']/g, (c) => XML_ESCAPE[c]);

/** MusicXML minimal mais valide pour mélodie/accords/basse (pas les drums). */
export function projectToMusicXml(project: Project): string {
  const names = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'];
  const alters = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
  const parts = project.tracks.filter((t) => t.kind !== 'drum').slice(0, 24);
  const partList = parts.map((t, i) => `<score-part id="P${i + 1}"><part-name>${xml(t.name)}</part-name></score-part>`).join('');
  const partXml = parts.map((track, i) => {
    const notes = project.patterns.flatMap((pattern) => pattern.notes[track.id] ?? [])
      .sort((a, b) => a.step - b.step).slice(0, 2048);
    const noteXml = notes.map((note) => {
      const pc = ((Math.round(note.pitch) % 12) + 12) % 12;
      const octave = Math.floor(Math.round(note.pitch) / 12) - 1;
      const duration = Math.max(1, Math.round(note.len));
      // Microtons : alter fractionnaire MusicXML (quart de ton = 0.5),
      // cents bornés ±100 comme dans le modèle de note.
      const cents = Math.max(-100, Math.min(100, note.cents ?? 0));
      const alter = alters[pc]! + cents / 100;
      const alterXml = alter !== 0 ? `<alter>${Number(alter.toFixed(2))}</alter>` : '';
      // Ornements : notation MusicXML quand elle existe, sinon mot
      // technique explicite (jamais perdu en silence).
      const ornament = (note.ornament ?? '').toLowerCase();
      const notation = /mordent/.test(ornament) ? '<mordent/>'
        : /trille|trill/.test(ornament) ? '<trill-mark/>'
        : /appoggiature/.test(ornament) ? '<turn/>'
        : '';
      const words = note.ornament && !notation
        ? `<direction><direction-type><words>ornement: ${xml(note.ornament)}</words></direction-type></direction>`
        : '';
      const notations = notation ? `<notations><ornaments>${notation}</ornaments></notations>` : '';
      return `${words}<note><pitch><step>${names[pc]}</step>${alterXml}<octave>${octave}</octave></pitch><duration>${duration}</duration><type>${duration >= 16 ? 'whole' : duration >= 8 ? 'half' : duration >= 4 ? 'quarter' : duration >= 2 ? 'eighth' : '16th'}</type>${notations}</note>`;
    }).join('');
    return `<part id="P${i + 1}"><measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${noteXml || '<note><rest/><duration>16</duration></note>'}</measure></part>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><work><work-title>${xml(project.name)}</work-title></work><part-list>${partList}</part-list>${partXml}</score-partwise>`;
}

/* --------------------------------------------------------- MIDI / control */

export interface MidiLearnBinding {
  id: string;
  label: string;
  channel: number;
  kind: 'cc' | 'note';
  number: number;
  target: string;
  min: number;
  max: number;
}

export function applyMidiLearn(bindings: MidiLearnBinding[], message: { channel: number; kind: 'cc' | 'note'; number: number; value: number }): Array<{ target: string; value: number; label: string }> {
  return bindings
    .filter((b) => b.channel === message.channel && b.kind === message.kind && b.number === message.number)
    .map((b) => ({
      target: b.target,
      label: b.label,
      value: b.min + clamp(message.value / 127, 0, 1) * (b.max - b.min),
    }));
}

export type ControlCommand =
  | { type: 'play' } | { type: 'stop' } | { type: 'tempo'; bpm: number }
  | { type: 'track-volume'; trackId: string; volumeDb: number }
  | { type: 'track-mute'; trackId: string; muted: boolean }
  | { type: 'pattern'; patternId: string };

export function parseControlCommand(raw: unknown): ControlCommand | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  switch (r.type) {
    case 'play': return { type: 'play' };
    case 'stop': return { type: 'stop' };
    case 'tempo': return typeof r.bpm === 'number' && Number.isFinite(r.bpm) ? { type: 'tempo', bpm: clamp(Math.round(r.bpm), 40, 240) } : null;
    case 'track-volume': {
      const trackId = clean(r.trackId, 128);
      return trackId && typeof r.volumeDb === 'number' && Number.isFinite(r.volumeDb)
        ? { type: 'track-volume', trackId, volumeDb: clamp(r.volumeDb, -60, 6) } : null;
    }
    case 'track-mute': {
      const trackId = clean(r.trackId, 128);
      return trackId && typeof r.muted === 'boolean' ? { type: 'track-mute', trackId, muted: r.muted } : null;
    }
    case 'pattern': {
      const patternId = clean(r.patternId, 128);
      return patternId ? { type: 'pattern', patternId } : null;
    }
    default: return null;
  }
}

/* -------------------------------------------------------------- automation */

export interface AutomationRule {
  id: string;
  label: string;
  trigger: 'sample-imported' | 'project-ready' | 'rights-alert' | 'backup-missing' | 'quality-low';
  action: 'analyze' | 'tag' | 'mixcheck' | 'rights-check' | 'backup' | 'mission';
  enabled: boolean;
  requiresApproval: boolean;
}

export function evaluateAutomation(rules: AutomationRule[], event: AutomationRule['trigger']): AutomationRule[] {
  return rules.filter((r) => r.enabled && r.trigger === event).slice(0, 24);
}

export const DEFAULT_AUTOMATION_RULES: AutomationRule[] = [
  { id: 'auto-sample', label: 'Sample importé → analyser + proposer tags/chops', trigger: 'sample-imported', action: 'analyze', enabled: true, requiresApproval: false },
  { id: 'auto-ready', label: 'Morceau prêt → MixCheck + droits + pack local', trigger: 'project-ready', action: 'mixcheck', enabled: true, requiresApproval: false },
  { id: 'auto-rights', label: 'Alerte droits → bloquer publication et préparer rapport', trigger: 'rights-alert', action: 'rights-check', enabled: true, requiresApproval: true },
  { id: 'auto-backup', label: 'Sauvegarde manquante → snapshot local', trigger: 'backup-missing', action: 'backup', enabled: true, requiresApproval: false },
  { id: 'auto-quality', label: 'Qualité basse → mission autonome bornée', trigger: 'quality-low', action: 'mission', enabled: false, requiresApproval: true },
];

/* ------------------------------------------------------- collab / licensing */

export interface CollabOp {
  id: string;
  author: string;
  at: string;
  kind: 'comment' | 'vote' | 'presence' | 'version';
  text: string;
  lamport: number;
}

export function mergeCollabOps(local: CollabOp[], remote: CollabOp[]): CollabOp[] {
  const byId = new Map<string, CollabOp>();
  for (const op of [...local, ...remote]) {
    if (!op.id || byId.has(op.id)) continue;
    byId.set(op.id, { ...op, author: clean(op.author, 80), text: clean(op.text, 1000) });
  }
  return [...byId.values()].sort((a, b) => a.lamport - b.lamport || a.at.localeCompare(b.at)).slice(-1000);
}

export function syncLicensingReadiness(input: { rightsCleared: boolean; stemsReady: boolean; instrumentalReady: boolean; metadataReady: boolean; originalityScore: number }): { ready: boolean; missing: string[]; score: number } {
  const missing: string[] = [];
  if (!input.rightsCleared) missing.push('droits non cleared');
  if (!input.stemsReady) missing.push('stems manquants');
  if (!input.instrumentalReady) missing.push('instrumentale manquante');
  if (!input.metadataReady) missing.push('métadonnées incomplètes');
  if (input.originalityScore < 70) missing.push('originalité à vérifier');
  const score = Math.round(((5 - missing.length) / 5) * 100);
  return { ready: missing.length === 0, missing, score };
}

/* ------------------------------------------------------------ voix / live */

export function parseVoiceCommand(text: string): { command: string; needsConfirmation: boolean; detail: string } | null {
  const t = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (/lecture|joue|play/.test(t)) return { command: 'play', needsConfirmation: false, detail: 'Lancer la lecture' };
  if (/stop|arrete|pause/.test(t)) return { command: 'stop', needsConfirmation: false, detail: 'Arrêter la lecture' };
  const bpm = /(\d{2,3})\s*bpm/.exec(t);
  if (bpm) return { command: `tempo:${clamp(parseInt(bpm[1], 10), 40, 240)}`, needsConfirmation: false, detail: `Tempo ${bpm[1]} BPM` };
  if (/mix|master/.test(t)) return { command: 'mission:mix-master', needsConfirmation: true, detail: 'Mission mix/master par les agents' };
  if (/export|stems/.test(t)) return { command: 'export:local-pack', needsConfirmation: true, detail: 'Préparer un pack local' };
  if (/publie|vend|supprime|partage/.test(t)) return { command: 'guarded', needsConfirmation: true, detail: 'Action protégée : confirmation explicite requise' };
  return null;
}

export interface LiveSetItem { id: string; title: string; bpm: number; key: string; hasBackupStems: boolean }
export function liveSetReadiness(items: LiveSetItem[]): { ready: boolean; warnings: string[] } {
  const warnings: string[] = [];
  if (!items.length) warnings.push('Setlist vide.');
  items.forEach((item, i) => {
    if (!item.hasBackupStems) warnings.push(`« ${item.title} » sans stems de secours.`);
    const next = items[i + 1];
    if (next && Math.abs(next.bpm - item.bpm) > 24) warnings.push(`Saut de tempo fort entre « ${item.title} » et « ${next.title} ».`);
  });
  return { ready: warnings.length === 0, warnings };
}

/* -------------------------------------------------------------------- SDK */

export interface SdkManifest {
  id: string;
  name: string;
  version: string;
  permissions: string[];
  tools: string[];
}

export function validateSdkManifest(raw: unknown): { ok: boolean; manifest?: SdkManifest; errors: string[] } {
  const errors: string[] = [];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, errors: ['Manifeste illisible.'] };
  const r = raw as Record<string, unknown>;
  const id = clean(r.id, 80);
  const name = clean(r.name, 120);
  const version = clean(r.version, 40);
  if (!/^[a-z0-9][a-z0-9._-]{2,79}$/i.test(id)) errors.push('Identifiant SDK invalide.');
  if (!name) errors.push('Nom manquant.');
  if (!/^\d+\.\d+\.\d+$/.test(version)) errors.push('Version semver requise.');
  const allowedPermissions = new Set(['read-project', 'write-project', 'read-samples', 'analyze-audio', 'export-local']);
  const permissions = Array.isArray(r.permissions) ? r.permissions.map((p) => clean(p, 60)).filter(Boolean) : [];
  for (const p of permissions) if (!allowedPermissions.has(p)) errors.push(`Permission refusée : ${p}`);
  const tools = Array.isArray(r.tools) ? r.tools.map((p) => clean(p, 80)).filter((p) => /^[a-z0-9_-]+$/i.test(p)).slice(0, 64) : [];
  return errors.length ? { ok: false, errors } : { ok: true, manifest: { id, name, version, permissions, tools }, errors };
}

/* ------------------------------------------------------- phase 7 identité */

export interface SignatureProfile {
  id: SignaturePresetId;
  label: string;
  artists: string[];
  descriptors: string[];
  masterPreset: SignaturePresetId;
  avoid: string[];
}

export function signatureProfile(artists: string[] = []): SignatureProfile {
  const seed = artists.length ? artists : ['So La Lune', 'Bouss', 'Jul', 'SCH', 'Maes', 'PNL', 'Vald', 'Souffrance'];
  return {
    id: 'rap-fr-melancolique',
    label: 'Signature Lorenzo — rap FR mélancolique',
    artists: seed.slice(0, 12),
    descriptors: ['mélodies mineures mémorables', 'piano/keys sombres', '808 lisible et accordée', 'hats précis', 'centre solide', 'espace pour la voix', 'transitions respirantes'],
    masterPreset: 'rap-fr-melancolique',
    avoid: ['copier une mélodie de référence', '808 qui masque le kick', 'largeur mono fragile', 'loudness au détriment du punch'],
  };
}

export function applySignaturePreset(project: Project, presetId: SignaturePresetId): Project {
  const preset = SIGNATURE_MASTER_PRESETS[presetId];
  return {
    ...project,
    master: { ...project.master, ...preset.master },
    mood: project.mood || (presetId === 'rap-fr-melancolique' ? 'mélancolique' : project.mood),
    updatedAt: Date.now(),
  };
}

function noteFingerprint(project: Project): Set<string> {
  const out = new Set<string>();
  for (const pattern of project.patterns) {
    for (const track of project.tracks.filter((t) => t.kind !== 'drum')) {
      const notes = [...(pattern.notes[track.id] ?? [])].sort((a, b) => a.step - b.step);
      for (let i = 0; i + 2 < notes.length; i++) {
        const a = notes[i], b = notes[i + 1], c = notes[i + 2];
        out.add(`${Math.round(b.pitch - a.pitch)}:${Math.round(c.pitch - b.pitch)}:${Math.round((b.step - a.step) * 2)}:${Math.round((c.step - b.step) * 2)}`);
      }
    }
  }
  return out;
}

/** Similarité locale de motifs ; aide de vigilance, jamais jugement juridique. */
export function originalityCheck(project: Project, references: Project[] = []): { score: number; maxSimilarity: number; verdict: string } {
  const own = noteFingerprint(project);
  let maxSimilarity = 0;
  for (const ref of references) {
    const other = noteFingerprint(ref);
    const union = new Set([...own, ...other]).size;
    const intersection = [...own].filter((x) => other.has(x)).length;
    if (union) maxSimilarity = Math.max(maxSimilarity, intersection / union);
  }
  const score = Math.round((1 - maxSimilarity) * 100);
  return {
    score,
    maxSimilarity: Math.round(maxSimilarity * 1000) / 1000,
    verdict: score >= 85 ? 'Motifs suffisamment distincts des références locales.' : score >= 70 ? 'Proximité à écouter et différencier.' : 'Similarité locale élevée : retravailler avant publication.',
  };
}

export function careerPipeline(input: { beats: number; ready: number; clients: number; placements: number; revenueEur: number }): { stage: string; nextActions: string[] } {
  const stage = input.placements > 0 ? 'placements actifs' : input.clients > 0 ? 'clients en développement' : input.ready >= 6 ? 'catalogue prêt à pitcher' : 'construction du catalogue';
  return {
    stage,
    nextActions: [
      input.ready < 6 ? `Finir ${6 - input.ready} beat(s) au niveau pack prêt.` : 'Pitcher le catalogue sync/client avec droits vérifiés.',
      'Mettre à jour ReleaseDeck, RightsLedger et métadonnées.',
      input.revenueEur > 0 ? 'Suivre factures et relances sans envoi automatique.' : 'Préparer grille de licences BeatStore sans paiement intégré.',
    ],
  };
}

export function audienceScore(input: { saves: number; shares: number; comments: number; completionRate: number }): { score: number; advice: string } {
  const score = Math.round(clamp(
    Math.log10(input.saves + 1) * 18 + Math.log10(input.shares + 1) * 22 + Math.log10(input.comments + 1) * 14 + clamp(input.completionRate, 0, 1) * 46,
    0, 100,
  ));
  return {
    score,
    advice: score >= 70 ? 'Format à décliner en série.' : score >= 45 ? 'Tester un hook plus tôt et un extrait plus court.' : 'Revoir les 3 premières secondes et la promesse visuelle.',
  };
}

export function visualSpec(project: Project): { format: string; palette: string[]; motion: string; exportName: string } {
  return {
    format: '1080×1920 vertical + 3000×3000 cover',
    palette: ['#0b0e17', '#7c5cff', '#64ffda', '#f5f0e6'],
    motion: `Pulsation sur ${project.bpm} BPM, titre lisible, aucun texte de paroles.`,
    exportName: `${project.name.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}-visual-pack.json`,
  };
}

export interface RenderJob { id: string; kind: string; priority: number; device: 'pc' | 'xiaomi' | 'any'; status: 'queued' | 'running' | 'done' | 'failed'; attempts: number }
export function nextRenderJob(jobs: RenderJob[], device: 'pc' | 'xiaomi'): RenderJob | null {
  return jobs
    .filter((j) => j.status === 'queued' && (j.device === device || j.device === 'any') && j.attempts < 3)
    .sort((a, b) => b.priority - a.priority)[0] ?? null;
}

/** Bandmate déterministe : réponse basse/accords simple, bornée et musicale. */
export function bandmateNotes(project: Project, role: 'bass' | 'chords' | 'arp', bars = 4): Note[] {
  const root = 36 + project.key.root;
  const minor = project.key.scale.includes('minor') || project.key.scale === 'phrygian' || project.key.scale === 'dorian';
  const chord = [0, minor ? 3 : 4, 7, minor ? 10 : 11];
  const notes: Note[] = [];
  for (let bar = 0; bar < clamp(bars, 1, 16); bar++) {
    const start = bar * 16;
    if (role === 'bass') {
      notes.push({ step: start, len: 7, pitch: root, vel: 0.9 });
      notes.push({ step: start + 8, len: 3, pitch: root + 7, vel: 0.75 });
      notes.push({ step: start + 12, len: 4, pitch: root + 12, vel: 0.7, slide: true });
    } else if (role === 'chords') {
      for (const interval of chord) notes.push({ step: start, len: 16, pitch: root + 24 + interval, vel: 0.55 });
    } else {
      chord.concat([12]).forEach((interval, i) => {
        notes.push({ step: start + i * 4, len: 3, pitch: root + 36 + interval, vel: 0.65 });
      });
    }
  }
  return notes;
}

export const LISTENING_WORLDS = {
  studio: { label: 'Studio', eqLow: 0, eqMid: 0, eqHigh: 0, width: 1, note: 'Référence neutre.' },
  phone: { label: 'Téléphone', eqLow: -6, eqMid: 2, eqHigh: 1, width: 0.2, note: 'Simulation approximative : bas coupé, médiums en avant, quasi mono.' },
  car: { label: 'Voiture', eqLow: 3, eqMid: -1, eqHigh: -1, width: 0.8, note: 'Simulation approximative : bas renforcé, aigus adoucis.' },
  club: { label: 'Club', eqLow: 4, eqMid: -2, eqHigh: 1, width: 0.7, note: 'Simulation approximative : impact bas, centre dominant.' },
  earbuds: { label: 'Écouteurs', eqLow: -2, eqMid: 0, eqHigh: 2, width: 1.1, note: 'Simulation approximative : aigus présents, fatigue à surveiller.' },
} as const;

export function legacyArchiveManifest(project: Project, sampleIds: string[]): Record<string, unknown> {
  return {
    kind: 'beatcrew-legacy-vault',
    version: 1,
    projectId: project.id,
    title: project.name,
    exportedAt: new Date().toISOString(),
    formats: ['.beatcrew', 'WAV 24 bits', 'WAV 32 float', 'MIDI', 'MusicXML', 'CrewLink JSON', 'manifest JSON'],
    sampleIds: sampleIds.slice(0, 1024),
    checksumNote: 'Ajouter les SHA-256 des fichiers au moment de l’archive ; restaurer un test avant de faire confiance à la copie.',
    privacy: 'Archive locale chiffrée recommandée ; aucun secret dans le manifest.',
  };
}

export function controllerDesign(name = 'Contrôleur Lorenzo'): Record<string, unknown> {
  return {
    kind: 'beatcrew-custom-controller',
    name,
    pads: 16,
    encoders: 8,
    faders: 4,
    transport: ['play', 'stop', 'record', 'undo'],
    midi: { padBaseNote: 36, ccStart: 20, channel: 1 },
    fabrication: 'Gabarit à valider en prototype avant impression 3D ou PCB ; aucun fichier de fabrication certifié ici.',
  };
}

export function openCrewExport(input: { project: Project; includePrivateNotes?: boolean }): Record<string, unknown> {
  return {
    kind: 'open-crew',
    version: 1,
    title: input.project.name,
    bpm: input.project.bpm,
    key: input.project.key,
    genre: input.project.genre ?? null,
    tracks: input.project.tracks.map((t) => ({ name: t.name, kind: t.kind, role: t.role })),
    privateDataIncluded: false,
    note: input.includePrivateNotes
      ? 'Notes privées demandées mais volontairement exclues de l’export public.'
      : 'Export public expurgé : pas de secrets, pas de notes privées, pas d’audio de tiers.',
  };
}

/* ------------------------------------------------------------ Spotify */

export const SPOTIFY_TASTE_SEED = {
  artists: ['So La Lune', 'Bouss', 'Jul', 'SCH', 'Maes', 'PNL', 'Vald', 'Souffrance', 'HOUDI', 'RK', 'Hornet La Frappe', 'Naps', 'Sadek', 'Aladin 135'],
  genres: ['rap français', 'trap mélodique', 'cloud rap', 'drill'],
  moods: ['mélancolique', 'sombre', 'planant'],
  note: 'Seed corrigeable issu des métadonnées Spotify autorisées ; aucun audio Spotify, aucune ingestion ML du contenu Spotify.',
};

export interface SpotifyTrackMeta {
  id: string;
  title: string;
  artists: string[];
  album?: string;
  spotifyUrl?: string;
  explicit?: boolean;
}

export function normalizeSpotifyTracks(raw: unknown): SpotifyTrackMeta[] {
  const items = Array.isArray(raw) ? raw : [];
  return items.slice(0, 500).flatMap((item): SpotifyTrackMeta[] => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return [];
    const r = item as Record<string, unknown>;
    const track = typeof r.track === 'object' && r.track !== null && !Array.isArray(r.track)
      ? r.track as Record<string, unknown> : r;
    const id = clean(track.id, 80);
    const title = clean(track.name ?? track.title, 200);
    if (!id || !title) return [];
    const artistsRaw = Array.isArray(track.artists) ? track.artists : [];
    const artists = artistsRaw.map((a) => {
      if (typeof a === 'string') return clean(a, 120);
      if (typeof a === 'object' && a !== null && !Array.isArray(a)) return clean((a as Record<string, unknown>).name, 120);
      return '';
    }).filter(Boolean).slice(0, 12);
    const album = typeof track.album === 'object' && track.album !== null && !Array.isArray(track.album)
      ? clean((track.album as Record<string, unknown>).name, 200) : clean(track.album, 200);
    const external = typeof track.external_urls === 'object' && track.external_urls !== null && !Array.isArray(track.external_urls)
      ? clean((track.external_urls as Record<string, unknown>).spotify, 500) : '';
    return [{
      id,
      title,
      artists,
      ...(album ? { album } : {}),
      ...(external.startsWith('https://open.spotify.com/') ? { spotifyUrl: external } : {}),
      explicit: track.explicit === true,
    }];
  });
}

/**
 * Artistes de goût injectables dans un plan (autonome ou non) : seulement
 * ceux d'un profil Spotify réel chargé. Sans profil, aucun artiste du
 * seed n'est inventé — le seed ne s'applique que lorsqu'il est appliqué.
 */
export function tasteArtistsForPlan(
  profile: { artists: Array<{ name: string; count: number }> } | null | undefined,
): string[] {
  return profile?.artists.map((a) => a.name) ?? [];
}

export function spotifyTasteProfile(tracks: SpotifyTrackMeta[]): { artists: Array<{ name: string; count: number }>; seed: typeof SPOTIFY_TASTE_SEED } {
  const counts = new Map<string, number>();
  for (const track of tracks) for (const artist of track.artists) counts.set(artist, (counts.get(artist) ?? 0) + 1);
  return {
    artists: [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 32),
    seed: SPOTIFY_TASTE_SEED,
  };
}

/**
 * Compatibilité StudioOS : délègue à l'implémentation durcie CrewOS
 * (crewos/core/spotify) — scopes minimaux user-top-read +
 * user-read-recently-played seulement, redirect validé (https public,
 * loopback http, ou schéma d'app exact), state crypto exigé. Plus de
 * scopes larges (bibliothèque/playlists/playback) ni de doublon.
 */
export async function spotifyPkceChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  let binary = '';
  new Uint8Array(digest).forEach((b) => { binary += String.fromCharCode(b); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function spotifyAuthorizeUrl(input: { clientId: string; redirectUri: string; codeChallenge: string; state: string }): string {
  validateSpotifyRedirectUri(input.redirectUri);
  return spotifyAuthUrl(input.clientId, input.redirectUri, input.codeChallenge, input.state);
}

/* -------------------------------------------------- ressources gratuites */

export type ResourceLicense = 'cc0' | 'cc-by' | 'royalty-free-commercial' | 'non-commercial' | 'ambiguous';

export interface FreeResourceSource {
  id: string;
  label: string;
  kinds: string[];
  license: ResourceLicense;
  attribution: string;
  access: 'api' | 'web-manual' | 'download-manual';
  notes: string;
}

export const FREE_RESOURCE_SOURCES: FreeResourceSource[] = [
  { id: 'freesound', label: 'Freesound', kinds: ['samples', 'field', 'textures'], license: 'ambiguous', attribution: 'Selon chaque son : CC0, CC BY ou CC BY-NC.', access: 'api', notes: 'Vérifier la licence par item ; CC BY-NC bloqué pour release monétisée.' },
  { id: 'internet-archive', label: 'Internet Archive', kinds: ['samples', 'vinyle', 'datasets'], license: 'ambiguous', attribution: 'Selon collection et item.', access: 'api', notes: 'Provenance et droits à vérifier avant tout usage commercial.' },
  { id: 'wikimedia', label: 'Wikimedia Commons', kinds: ['instruments', 'field', 'samples'], license: 'ambiguous', attribution: 'Selon fichier, souvent CC BY/CC0.', access: 'api', notes: 'Attribution conservée dans RightsLedger.' },
  { id: 'openverse', label: 'Openverse', kinds: ['samples', 'images'], license: 'ambiguous', attribution: 'Selon licence Creative Commons de l’item.', access: 'api', notes: 'Filtrer CC0/CC BY pour usage commercial.' },
  { id: 'musicbrainz', label: 'MusicBrainz', kinds: ['métadonnées', 'genres'], license: 'cc0', attribution: 'Base de métadonnées ouverte.', access: 'api', notes: 'Métadonnées seulement, pas d’audio.' },
  { id: 'jamendo', label: 'Jamendo', kinds: ['références', 'licences'], license: 'ambiguous', attribution: 'Selon artiste/licence.', access: 'web-manual', notes: 'Ne pas confondre écoute gratuite et droit de sample.' },
  { id: 'pianobook', label: 'Pianobook / Decent Sampler', kinds: ['instruments'], license: 'royalty-free-commercial', attribution: 'Selon instrument.', access: 'download-manual', notes: 'Vérifier chaque instrument avant redistribution.' },
  { id: 'vsco2', label: 'VSCO 2 Community Edition', kinds: ['orchestre', 'instruments'], license: 'cc0', attribution: 'CC0.', access: 'download-manual', notes: 'Orchestre libre, gros téléchargement manuel.' },
  { id: 'philharmonia', label: 'Philharmonia Orchestra samples', kinds: ['orchestre'], license: 'royalty-free-commercial', attribution: 'Usage musical autorisé selon conditions, pas de revente brute.', access: 'download-manual', notes: 'Ne pas redistribuer les samples tels quels.' },
  { id: 'sampleradar', label: 'MusicRadar SampleRadar', kinds: ['samples', 'loops', 'one-shots'], license: 'royalty-free-commercial', attribution: 'Selon pack.', access: 'download-manual', notes: 'Royalty-free dans ses productions, pas de revente de pack.' },
  { id: 'looperman', label: 'Looperman', kinds: ['loops', 'patterns'], license: 'royalty-free-commercial', attribution: 'Loops selon conditions ; acapellas différentes.', access: 'web-manual', notes: 'Éviter acapellas/paroles ; vérifier Content ID et conditions par item.' },
  { id: 'bandlab', label: 'BandLab Sounds', kinds: ['loops', 'one-shots'], license: 'royalty-free-commercial', attribution: 'Selon conditions BandLab.', access: 'web-manual', notes: 'Compte et conditions à respecter, pas de contournement.' },
  { id: '99sounds', label: '99Sounds', kinds: ['samples', 'textures', 'percussions'], license: 'royalty-free-commercial', attribution: 'Selon bibliothèque.', access: 'download-manual', notes: 'Vérifier la licence du pack exact.' },
  { id: 'free-packs', label: 'Packs gratuits Ghosthack/Cymatics', kinds: ['drums', 'midi', 'presets'], license: 'royalty-free-commercial', attribution: 'Selon pack et inscription.', access: 'download-manual', notes: 'Téléchargement manuel consenti, licence archivée.' },
  { id: 'midi-datasets', label: 'Datasets MIDI ouverts', kinds: ['midi', 'patterns'], license: 'ambiguous', attribution: 'Selon dataset.', access: 'download-manual', notes: 'Ne pas entraîner sur des compositions protégées sans droit.' },
];

export function resourceDecision(input: { license: ResourceLicense; commercialRelease: boolean; attributionReady: boolean }): { allowed: boolean; quarantine: boolean; reason: string } {
  if (input.license === 'ambiguous') return { allowed: false, quarantine: true, reason: 'Licence ambiguë : quarantaine et approbation requises.' };
  if (input.license === 'non-commercial' && input.commercialRelease) return { allowed: false, quarantine: true, reason: 'Licence non commerciale incompatible avec une release monétisée.' };
  if (input.license === 'cc-by' && !input.attributionReady) return { allowed: false, quarantine: true, reason: 'CC BY : attribution à préparer avant import.' };
  return { allowed: true, quarantine: false, reason: 'Licence compatible ; provenance et attribution à archiver.' };
}

/* ---------------------------------------------- améliorations globales */

export interface UniversalSearchItem {
  id: string;
  kind: 'project' | 'track' | 'pattern' | 'sample' | 'module' | 'agent';
  title: string;
  detail: string;
  score: number;
}

export function universalSearch(project: Project, query: string, samples: Array<{ id: string; name: string }> = []): UniversalSearchItem[] {
  const q = query.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  if (!q) return [];
  const score = (text: string) => {
    const t = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return t === q ? 100 : t.startsWith(q) ? 80 : t.includes(q) ? 55 : q.split(/\s+/).filter((w) => t.includes(w)).length * 18;
  };
  const items: UniversalSearchItem[] = [
    { id: project.id, kind: 'project', title: project.name, detail: `${project.bpm} BPM · ${project.genre ?? 'style libre'}`, score: score(`${project.name} ${project.genre ?? ''} ${project.mood ?? ''}`) },
    ...project.tracks.map((t) => ({ id: t.id, kind: 'track' as const, title: t.name, detail: `${t.kind} · ${t.role}`, score: score(`${t.name} ${t.kind} ${t.role}`) })),
    ...project.patterns.map((p) => ({ id: p.id, kind: 'pattern' as const, title: p.name, detail: `${p.part ?? 'loop'} · ${p.length} pas`, score: score(`${p.name} ${p.part ?? ''}`) })),
    ...samples.map((s) => ({ id: s.id, kind: 'sample' as const, title: s.name, detail: 'SampleVault / bibliothèque', score: score(s.name) })),
  ];
  return items.filter((i) => i.score > 0).sort((a, b) => b.score - a.score).slice(0, 50);
}

export function projectDashboard(project: Project, input: { sampleCount: number; rightsAlerts: number; qualityScore?: number }): Array<{ label: string; value: string; tone: 'ok' | 'warn' | 'info' }> {
  const notes = project.patterns.reduce((sum, p) => sum + Object.values(p.notes).reduce((n, list) => n + list.length, 0), 0);
  return [
    { label: 'Projet', value: `${project.name} · ${project.bpm} BPM`, tone: 'info' },
    { label: 'Matière', value: `${project.tracks.length} pistes · ${project.patterns.length} patterns · ${notes} notes`, tone: notes ? 'ok' : 'warn' },
    { label: 'Samples', value: `${input.sampleCount} dans la bibliothèque`, tone: input.sampleCount ? 'ok' : 'info' },
    { label: 'Droits', value: input.rightsAlerts ? `${input.rightsAlerts} alerte(s)` : 'aucune alerte reçue', tone: input.rightsAlerts ? 'warn' : 'ok' },
    { label: 'Qualité', value: input.qualityScore === undefined ? 'à mesurer en QC' : `${input.qualityScore}/100`, tone: (input.qualityScore ?? 0) >= 78 ? 'ok' : 'warn' },
  ];
}

export const WORKFLOW_TEMPLATES = [
  { id: 'rap-melancolique', label: 'Beat rap FR mélancolique', brief: 'Piano sombre, 808 lisible, hook mémorable, structure complète, QC et pack stems.' },
  { id: 'drill-sombre', label: 'Drill sombre', brief: 'Cordes tendues, snares décalées, 808 glissées, transitions propres.' },
  { id: 'cloud-planant', label: 'Cloud planant', brief: 'Pads larges mais mono compatibles, mélodie simple, espace et douceur.' },
  { id: 'sync-placement', label: 'Placement sync', brief: 'Instrumentale, stems, droits cleared, métadonnées et versions courtes.' },
  { id: 'beatstore-pack', label: 'Pack BeatStore', brief: 'Mix, master, stems, licences, cover, métadonnées, aucun paiement intégré.' },
  { id: 'session-client', label: 'Session client', brief: 'Brief, références, versions A/B, droits, livraison locale après approbation.' },
] as const;

export function deterministicHumanize(notes: Note[], amount = 0.08, seed = 1): Note[] {
  let state = seed >>> 0 || 1;
  const rnd = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  return notes.map((note) => ({
    ...note,
    step: Math.max(0, note.step + (rnd() - 0.5) * 2 * clamp(amount, 0, 0.45)),
    vel: clamp(note.vel * (0.92 + rnd() * 0.16), 0.05, 1),
  })).sort((a, b) => a.step - b.step);
}

export function ratchetNotes(notes: Note[], divisions: 2 | 3 | 4 = 2): Note[] {
  return notes.flatMap((note) => Array.from({ length: divisions }, (_, i) => ({
    ...note,
    step: note.step + (note.len / divisions) * i,
    len: Math.max(0.1, note.len / divisions * 0.9),
    vel: clamp(note.vel * (1 - i * 0.12), 0.05, 1),
  }))).sort((a, b) => a.step - b.step);
}

export function probabilityFilter(notes: Note[], probability: number, seed = 7): Note[] {
  let state = seed >>> 0 || 1;
  return notes.filter((note, index) => {
    state = (Math.imul(state ^ (index + 1), 1664525) + 1013904223) >>> 0;
    const roll = state / 4294967296;
    return note.step % 16 === 0 || roll <= clamp(probability, 0, 1);
  });
}

export function snapNotesToScale(notes: Note[], root: number, scale: number[]): Note[] {
  const pcs = new Set(scale.map((x) => ((root + x) % 12 + 12) % 12));
  return notes.map((note) => {
    let pitch = Math.round(note.pitch);
    for (let d = 0; d <= 6; d++) {
      if (pcs.has(((pitch - d) % 12 + 12) % 12)) { pitch -= d; break; }
      if (pcs.has(((pitch + d) % 12 + 12) % 12)) { pitch += d; break; }
    }
    return { ...note, pitch };
  });
}

export interface MixerSnapshot {
  id: string;
  label: string;
  master: Project['master'];
  channels: Record<string, Track['mixer']>;
  createdAt: string;
}

export function mixerSnapshot(project: Project, label: string, now = new Date()): MixerSnapshot {
  return {
    id: `mix-${now.getTime()}`,
    label: clean(label, 120) || 'Snapshot mix',
    master: { ...project.master },
    channels: Object.fromEntries(project.tracks.map((t) => [t.id, { ...t.mixer }])),
    createdAt: now.toISOString(),
  };
}

export function applyMixerSnapshot(project: Project, snapshot: MixerSnapshot): Project {
  return {
    ...project,
    master: { ...snapshot.master },
    tracks: project.tracks.map((track) => snapshot.channels[track.id]
      ? { ...track, mixer: { ...snapshot.channels[track.id] } }
      : track),
    updatedAt: Date.now(),
  };
}

export function diagnosticsReport(input: { project: Project; appVersion: string; errors?: string[] }): Record<string, unknown> {
  return {
    kind: 'beatcrew-diagnostics-redacted',
    version: 1,
    appVersion: input.appVersion,
    generatedAt: new Date().toISOString(),
    project: {
      idHash: [...input.project.id].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 7).toString(16),
      tracks: input.project.tracks.length,
      patterns: input.project.patterns.length,
      bpm: input.project.bpm,
    },
    errors: (input.errors ?? []).map((e) => e.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[e-mail retiré]').slice(0, 500)).slice(0, 50),
    secretsIncluded: false,
    privateNotesIncluded: false,
  };
}

export function privacyInventory(): Array<{ data: string; where: string; leavesDevice: string }> {
  return [
    { data: 'Projets, samples, goût, journal agents', where: 'Appareil local / IndexedDB / fichiers exportés par Lorenzo', leavesDevice: 'Seulement export, LAN appairé ou IA autorisée.' },
    { data: 'Clés IA', where: 'Coffre système quand disponible, sinon session/consentement explicite', leavesDevice: 'En-tête vers le fournisseur choisi uniquement.' },
    { data: 'Spotify', where: 'Métadonnées autorisées et profil de goût local', leavesDevice: 'OAuth Spotify ; aucun audio récupéré.' },
    { data: 'Diagnostics', where: 'Rapport expurgé généré localement', leavesDevice: 'Seulement si Lorenzo l’envoie.' },
  ];
}
