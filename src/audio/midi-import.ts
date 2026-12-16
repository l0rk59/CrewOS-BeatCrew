// Import MIDI multi-pistes (SMF type 0/1) : assignation automatique aux
// rôles de la crew, carte tempo et carte signature basiques. Équivalent
// original : aucun fichier ni banque externe, les sons sont les presets
// internes choisis par rôle.
import { channel, makeBassTrack, makeDrumTrack, makeSynthTrack, newPattern, newProject, newSection } from '../core/project';
import type { DrumType, Note, Project, Track, TrackRole } from '../core/types';
import { GM_DRUMS } from './midi';

export interface MidiImportReport {
  tracks: number;
  notes: number;
  bpm: number;
  tempoPoints: number;
  timeSigPoints: number;
  assignments: string[];
  warnings: string[];
}

interface RawNote { tick: number; endTick: number; pitch: number; vel: number; channel: number }
interface RawTrack {
  name: string; notes: RawNote[]; program: number; channels: Set<number>;
  volume?: number; pan?: number;
}

function readVlq(bytes: Uint8Array, pos: { i: number }): number {
  let value = 0;
  for (let n = 0; n < 5; n++) {
    const b = bytes[pos.i++] ?? 0;
    value = (value << 7) | (b & 0x7f);
    if (!(b & 0x80)) break;
  }
  return value;
}

const GM_TO_DRUM: Record<number, DrumType> = {};
for (const [type, note] of Object.entries(GM_DRUMS)) {
  if (GM_TO_DRUM[note] === undefined) GM_TO_DRUM[note] = type as DrumType;
}
// préférences explicites pour les touches partagées
GM_TO_DRUM[36] = 'kick'; GM_TO_DRUM[38] = 'snare'; GM_TO_DRUM[39] = 'clap';
GM_TO_DRUM[42] = 'hat'; GM_TO_DRUM[46] = 'openhat'; GM_TO_DRUM[49] = 'crash';

export function parseMidi(bytes: Uint8Array): {
  ppq: number; tracks: RawTrack[];
  tempo: Array<{ tick: number; bpm: number }>;
  timeSig: Array<{ tick: number; stepsPerBar: number }>;
  name: string;
} {
  const text = (a: number, b: number) => new TextDecoder().decode(bytes.subarray(a, b));
  if (bytes.length < 14 || text(0, 4) !== 'MThd') throw new Error('Fichier MIDI illisible : en-tête MThd absent.');
  const headerLen = (bytes[4]! << 24) | (bytes[5]! << 16) | (bytes[6]! << 8) | bytes[7]!;
  const division = (bytes[12]! << 8) | bytes[13]!;
  if (division & 0x8000) throw new Error('MIDI SMPTE non supporté : ré-exporte en PPQ (ticks par noire) depuis ton DAW.');
  const ppq = Math.max(24, division || 96);
  let pos = 8 + headerLen;
  const tracks: RawTrack[] = [];
  const tempo: Array<{ tick: number; bpm: number }> = [];
  const timeSig: Array<{ tick: number; stepsPerBar: number }> = [];
  let songName = '';
  while (pos + 8 <= bytes.length) {
    const id = text(pos, pos + 4);
    const len = (bytes[pos + 4]! << 24) | (bytes[pos + 5]! << 16) | (bytes[pos + 6]! << 8) | bytes[pos + 7]!;
    const start = pos + 8;
    const end = Math.min(bytes.length, start + len);
    pos = end;
    if (id !== 'MTrk') continue;
    const track: RawTrack = { name: '', notes: [], program: 0, channels: new Set() };
    const open = new Map<string, RawNote[]>();
    const cursor = { i: start };
    let tick = 0;
    let running = 0;
    while (cursor.i < end) {
      tick += readVlq(bytes, cursor);
      let status = bytes[cursor.i] ?? 0;
      if (status & 0x80) { running = status; cursor.i++; } else status = running;
      if (status === 0xff) {
        const type = bytes[cursor.i++] ?? 0;
        const metaLen = readVlq(bytes, cursor);
        const dataStart = cursor.i;
        if (type === 0x03 && !track.name) track.name = text(dataStart, dataStart + metaLen).trim();
        if (type === 0x03 && !songName && tracks.length === 0) songName = track.name;
        if (type === 0x51 && metaLen >= 3) {
          const mpq = (bytes[dataStart]! << 16) | (bytes[dataStart + 1]! << 8) | bytes[dataStart + 2]!;
          if (mpq > 0) tempo.push({ tick, bpm: Math.round(60000000 / mpq * 10) / 10 });
        }
        if (type === 0x58 && metaLen >= 2) {
          const num = bytes[dataStart]!;
          const den = Math.pow(2, bytes[dataStart + 1]!);
          timeSig.push({ tick, stepsPerBar: Math.max(1, Math.round(num * 16 / den)) });
        }
        cursor.i = dataStart + metaLen;
        if (type === 0x2f) break;
        continue;
      }
      if (status === 0xf0 || status === 0xf7) {
        const sysexLen = readVlq(bytes, cursor);
        cursor.i += sysexLen;
        continue;
      }
      const kind = status & 0xf0;
      const ch = status & 0x0f;
      const d1 = bytes[cursor.i++] ?? 0;
      const d2 = kind === 0xc0 || kind === 0xd0 ? 0 : (bytes[cursor.i++] ?? 0);
      track.channels.add(ch);
      if (kind === 0xc0) track.program = d1;
      if (kind === 0xb0 && d1 === 7) track.volume = d2 / 127;
      if (kind === 0xb0 && d1 === 10) track.pan = d2 / 63.5 - 1;
      if (kind === 0x90 && d2 > 0) {
        const note: RawNote = { tick, endTick: tick + ppq / 4, pitch: d1, vel: d2 / 127, channel: ch };
        const key = `${ch}:${d1}`;
        const list = open.get(key) ?? [];
        list.push(note);
        open.set(key, list);
        track.notes.push(note);
      } else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) {
        const list = open.get(`${ch}:${d1}`);
        const note = list?.shift();
        if (note) note.endTick = Math.max(note.tick + 1, tick);
      }
    }
    tracks.push(track);
  }
  if (!tracks.some((t) => t.notes.length)) throw new Error('MIDI sans notes : rien à importer.');
  return { ppq, tracks, tempo, timeSig, name: songName };
}

const ROLE_KEYWORDS: Array<[RegExp, TrackRole, string]> = [
  [/kick|grosse caisse|bd\b/i, 'kick', 'piano'],
  [/snare|caisse claire|sd\b/i, 'snare', 'piano'],
  [/clap/i, 'clap', 'piano'],
  [/hat|charley|hh\b/i, 'hat', 'piano'],
  [/bass|basse|808|sub/i, 'bass', '808'],
  [/pad|nappe|string|choir|choeur/i, 'pad', 'strings'],
  [/chord|accord|piano|keys|rhodes|organ/i, 'chords', 'piano'],
  [/arp/i, 'arp', 'bells'],
  [/perc|conga|shaker|tamb/i, 'perc', 'piano'],
  [/lead|melod|mélod|vocal|voice|voix|solo/i, 'melody', 'bells'],
  [/counter|contre/i, 'counter', 'bells'],
];

function assignRole(track: RawTrack): { role: TrackRole; preset: string; why: string } {
  for (const [re, role, preset] of ROLE_KEYWORDS) {
    if (re.test(track.name)) return { role, preset, why: `nom « ${track.name} »` };
  }
  const pitches = track.notes.map((n) => n.pitch).sort((a, b) => a - b);
  const median = pitches[Math.floor(pitches.length / 2)] ?? 60;
  const poly = new Map<number, number>();
  for (const n of track.notes) poly.set(n.tick, (poly.get(n.tick) ?? 0) + 1);
  const maxPoly = Math.max(...poly.values(), 1);
  const p = track.program;
  if (p >= 32 && p <= 39) return { role: 'bass', preset: 'finger', why: `programme GM ${p} (basse)` };
  if (median < 45) return { role: 'bass', preset: '808', why: `registre grave (médiane ${median})` };
  if (p >= 48 && p <= 55) return { role: 'pad', preset: 'strings', why: `programme GM ${p} (cordes/ensemble)` };
  if (p >= 88 && p <= 95) return { role: 'pad', preset: 'strings', why: `programme GM ${p} (nappe)` };
  if (p >= 80 && p <= 87) return { role: 'melody', preset: 'bells', why: `programme GM ${p} (lead synthé)` };
  if (maxPoly >= 3) return { role: 'chords', preset: 'piano', why: `polyphonie ${maxPoly} notes` };
  const shortRatio = track.notes.filter((n) => n.endTick - n.tick <= 60).length / Math.max(1, track.notes.length);
  if (shortRatio > 0.7 && track.notes.length > 24) return { role: 'arp', preset: 'bells', why: 'notes courtes et denses' };
  return { role: 'melody', preset: 'bells', why: 'ligne mélodique par défaut' };
}

/**
 * Construit un projet complet depuis un MIDI : pistes assignées aux rôles,
 * batterie éclatée par type, patterns de 4 mesures en sections, cartes
 * tempo/signature. Les presets sont internes (aucune copie de banque).
 */
export function importMidiToProject(bytes: Uint8Array, fileName = 'Import MIDI'): { project: Project; report: MidiImportReport } {
  const parsed = parseMidi(bytes);
  const project = newProject(parsed.name || fileName.replace(/\.midi?$/i, ''));
  const warnings: string[] = [];
  const assignments: string[] = [];
  const tickToStep = (tick: number) => tick / parsed.ppq * 4;
  const tracks: Track[] = [];
  const notesByTrack = new Map<string, Note[]>();
  let totalNotes = 0;
  let maxStep = 64;

  const addNotes = (track: Track, notes: Note[]) => {
    tracks.push(track);
    notesByTrack.set(track.id, notes);
    totalNotes += notes.length;
    for (const n of notes) maxStep = Math.max(maxStep, n.step + n.len);
  };

  for (const raw of parsed.tracks) {
    if (!raw.notes.length) continue;
    const isDrumTrack = [...raw.channels].includes(9)
      || /drum|batterie|kit/i.test(raw.name);
    if (isDrumTrack) {
      const byType = new Map<DrumType, Note[]>();
      for (const n of raw.notes) {
        const type = GM_TO_DRUM[n.pitch] ?? 'perc';
        const list = byType.get(type) ?? [];
        list.push({
          step: tickToStep(n.tick), len: Math.max(0.25, tickToStep(n.endTick - n.tick)),
          pitch: 60, vel: Math.max(0.05, Math.min(1, n.vel)),
        });
        byType.set(type, list);
      }
      for (const [type, notes] of byType) {
        const track = makeDrumTrack(type);
        addNotes(track, notes);
        assignments.push(`${raw.name || 'Batterie'} → ${track.name} (${notes.length} notes, canal batterie éclaté par type)`);
      }
      continue;
    }
    const { role, preset, why } = assignRole(raw);
    const name = raw.name || `Piste MIDI ${tracks.length + 1}`;
    const track = role === 'bass'
      ? makeBassTrack(preset === 'finger' ? 'finger' : '808', name)
      : ['kick', 'snare', 'clap', 'hat', 'perc'].includes(role)
        ? makeDrumTrack(role as DrumType, { name, role })
        : makeSynthTrack(role, preset, name);
    if (raw.volume !== undefined) track.mixer = channel({ ...track.mixer, volume: Math.round((raw.volume * 46 - 40) * 2) / 2 });
    if (raw.pan !== undefined) track.mixer = channel({ ...track.mixer, pan: Math.max(-1, Math.min(1, raw.pan)) });
    addNotes(track, raw.notes.map((n) => ({
      step: tickToStep(n.tick),
      len: Math.max(0.25, tickToStep(n.endTick - n.tick)),
      pitch: Math.max(0, Math.min(127, n.pitch)),
      vel: Math.max(0.05, Math.min(1, n.vel)),
    })));
    assignments.push(`${name} → rôle ${role} (${why})`);
  }
  if (!tracks.length) throw new Error('MIDI sans piste exploitable.');
  if (tracks.length > 64) warnings.push(`${tracks.length} pistes importées : pense à regrouper dans le mixeur (bus).`);

  // patterns de 64 pas (4 mesures) en sections, notes décalées
  const patternLen = 64;
  const patternCount = Math.max(1, Math.ceil(maxStep / patternLen));
  project.tracks = tracks;
  project.patterns = [];
  project.sections = [];
  for (let i = 0; i < patternCount; i++) {
    const pattern = newPattern(`Partie ${i + 1}`, patternLen, tracks.map((t) => t.id));
    for (const track of tracks) {
      pattern.notes[track.id] = (notesByTrack.get(track.id) ?? [])
        .filter((n) => n.step >= i * patternLen && n.step < (i + 1) * patternLen)
        .map((n) => ({ ...n, step: n.step - i * patternLen, len: Math.min(n.len, patternLen - (n.step - i * patternLen)) }));
    }
    project.patterns.push(pattern);
    project.sections.push(newSection(`Partie ${i + 1}`, pattern.id, 4));
  }
  const tempoMap = parsed.tempo
    .map((t) => ({ step: Math.round(tickToStep(t.tick) * 4) / 4, bpm: Math.max(40, Math.min(240, t.bpm)) }))
    .filter((t, i, arr) => i === 0 || t.bpm !== arr[i - 1]!.bpm || t.step !== arr[i - 1]!.step);
  project.bpm = tempoMap[0]?.bpm ?? 120;
  if (tempoMap.length > 1) project.tempoMap = tempoMap;
  const timeSigMap = parsed.timeSig
    .map((t) => ({ step: Math.round(tickToStep(t.tick) * 4) / 4, stepsPerBar: t.stepsPerBar }))
    .filter((t, i, arr) => i === 0 || t.stepsPerBar !== arr[i - 1]!.stepsPerBar);
  if (timeSigMap.length && (timeSigMap.length > 1 || timeSigMap[0]!.stepsPerBar !== 16)) {
    project.timeSigMap = timeSigMap;
  }
  project.chords = {};
  return {
    project,
    report: {
      tracks: tracks.length, notes: totalNotes, bpm: project.bpm,
      tempoPoints: tempoMap.length, timeSigPoints: timeSigMap.length,
      assignments, warnings,
    },
  };
}
