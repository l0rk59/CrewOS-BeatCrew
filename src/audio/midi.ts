// Standard MIDI File export (type 1): one MIDI track per BeatCrew track.

import type { AutoParam, DrumType, Project } from '../core/types';
import { collectEvents, playLength, sectionSpans, type PlayMode } from '../core/timeline';
import { AUTO_PARAMS, autoToAudio, autoValueAt } from '../core/automation';

const PPQ = 96;
const TICKS_PER_STEP = PPQ / 4;

/** General MIDI drum notes, so the file plays with any drum kit. */
export const GM_DRUMS: Record<DrumType, number> = {
  kick: 36,
  kick808: 35,
  snare: 38,
  clap: 39,
  snap: 39,
  rim: 37,
  hat: 42,
  openhat: 46,
  ride: 51,
  crash: 49,
  tom: 45,
  conga: 63,
  perc: 75,
  cowbell: 56,
  shaker: 70,
  woodblock: 76,
  bongo: 60,
  tambourine: 54,
  clave: 75,
  triangle: 81,
  riser: 55,
  impact: 57,
  // articulations monde -> touches GM les plus proches (export/banques)
  'darbuka-dum': 61, 'darbuka-tek': 62, 'darbuka-ka': 63,
  'tabla-dayan': 64, 'tabla-bayan': 65,
  'djembe-bass': 66, 'djembe-tone': 67, 'djembe-slap': 68,
  'cajon-bass': 36, 'cajon-slap': 39, palmas: 39,
  timbale: 65, agogo: 67, guiro: 73, shekere: 69, riq: 54,
  'conga-slap': 63, 'conga-muted': 62,
};

/** The General MIDI drum map (keys 35 to 81), as most SoundFont kits follow it. */
export const GM_DRUM_NAMES: Record<number, string> = {
  35: 'Grosse caisse acoustique', 36: 'Grosse caisse', 37: 'Side stick (rim)', 38: 'Caisse claire', 39: 'Clap',
  40: 'Caisse claire électrique', 41: 'Tom basse grave', 42: 'Charley fermé', 43: 'Tom basse', 44: 'Charley au pied',
  45: 'Tom grave', 46: 'Charley ouvert', 47: 'Tom médium grave', 48: 'Tom médium', 49: 'Crash', 50: 'Tom aigu',
  51: 'Ride', 52: 'Cymbale chinoise', 53: 'Cloche de ride', 54: 'Tambourin', 55: 'Splash', 56: 'Cowbell',
  57: 'Crash 2', 58: 'Vibraslap', 59: 'Ride 2', 60: 'Bongo aigu', 61: 'Bongo grave', 62: 'Conga étouffée',
  63: 'Conga ouverte', 64: 'Conga grave', 65: 'Timbale aiguë', 66: 'Timbale grave', 67: 'Agogo aigu',
  68: 'Agogo grave', 69: 'Cabasa', 70: 'Maracas', 71: 'Sifflet court', 72: 'Sifflet long', 73: 'Guiro court',
  74: 'Guiro long', 75: 'Claves', 76: 'Wood-block aigu', 77: 'Wood-block grave', 78: 'Cuica étouffée',
  79: 'Cuica ouverte', 80: 'Triangle étouffé', 81: 'Triangle',
};

function vlq(n: number): number[] {
  let v = Math.max(0, Math.round(n));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

function textMeta(type: number, text: string): number[] {
  const bytes = Array.from(new TextEncoder().encode(text));
  return [0xff, type, ...vlq(bytes.length), ...bytes];
}

function chunk(id: string, data: number[]): number[] {
  const len = data.length;
  return [...Array.from(id, (c) => c.charCodeAt(0)), (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff, ...data];
}

const CC: Record<AutoParam, number> = { volume: 7, pan: 10, filter: 74, reverb: 91, delay: 94 };

/**
 * The curves of a track as MIDI controller values over the timeline (only
 * where they change). Volume follows the gain (unity = 100), pan is centred
 * on 64, the filter reads as brightness.
 */
export function automationControllers(project: Project, trackId: string, mode: PlayMode, patternId: string | undefined, total: number): Array<{ step: number; cc: number; value: number }> {
  const spans =
    mode === 'pattern'
      ? [{ pattern: project.patterns.find((p) => p.id === patternId) ?? project.patterns[0], start: 0, end: total }]
      : sectionSpans(project).map((s) => ({ pattern: project.patterns.find((p) => p.id === s.section.patternId), start: s.start, end: s.end }));
  const out: Array<{ step: number; cc: number; value: number }> = [];
  const last: Partial<Record<AutoParam, number>> = {};
  const used = new Set<AutoParam>();
  for (const sp of spans) for (const l of sp.pattern?.automation?.[trackId] ?? []) if (l.points.length) used.add(l.param);
  for (const span of spans) {
    for (const param of used) {
      const lane = span.pattern?.automation?.[trackId]?.find((l) => l.param === param && l.points.length);
      for (let st = span.start; st < span.end; st++) {
        const v = lane ? autoValueAt(lane.points, st - span.start) : AUTO_PARAMS[param].neutral;
        const a = autoToAudio(param, v);
        const value = Math.max(0, Math.min(127, Math.round(param === 'volume' ? Math.sqrt(a) * 100 : param === 'pan' ? 64 + a * 63 : param === 'filter' ? v * 127 : Math.min(127, a * 21))));
        if (last[param] === value) continue;
        last[param] = value;
        out.push({ step: st, cc: CC[param], value });
      }
    }
  }
  return out;
}

/**
 * Signature MIDI d'une mesure de `stepsPerBar` doubles-croches.
 * 16 pas = 4/4, 12 = 3/4 (compás), 14 = 7/8 (aksak 2+2+3 : l'ancien
 * arrondi stepsPerBar/4 donnait 4/4 et décalait toutes les mesures dans
 * le DAW), 7 = 7/16. Le dénominateur MIDI est une puissance de 2 (2^n).
 */
export function timeSignatureForStepsPerBar(stepsPerBar: number): { numerator: number; denominatorPower: number } {
  const steps = Math.max(1, Math.min(64, Math.round(stepsPerBar) || 16));
  if (steps % 4 === 0) return { numerator: steps / 4, denominatorPower: 2 };
  if (steps % 2 === 0) return { numerator: steps / 2, denominatorPower: 3 };
  return { numerator: steps, denominatorPower: 4 };
}

export function projectToMidi(project: Project, mode: PlayMode, patternId?: string): Uint8Array {
  const total = playLength(project, mode, patternId);
  if (!Number.isFinite(total) || total > 2_000_000) {
    throw new Error('Export MIDI impossible : morceau trop long (maximum 2 000 000 de pas).');
  }
  const events = collectEvents(project, {
    mode,
    patternId,
    from: 0,
    to: total,
    tracks: new Set(project.tracks.map((t) => t.id)),
    flat: true,
  });
  const tracks: number[][] = [];
  // Signatures par section : un morceau peut enchaîner des cycles
  // différents (compás 3/4 puis aksak 7/8) ; chaque changement est émis
  // au tick de la section, avec un marqueur nommant le cycle. En mode
  // pattern, la signature vient du pattern exporté, pas du premier cycle
  // trouvé dans le projet.
  const sigEvents: Array<{ tick: number; stepsPerBar: number; cycleName?: string }> = [];
  if (mode === 'pattern') {
    const pattern = project.patterns.find((p) => p.id === patternId) ?? project.patterns[0];
    sigEvents.push({ tick: 0, stepsPerBar: pattern?.cycle?.stepsPerBar ?? 16, cycleName: pattern?.cycle?.name });
  } else {
    for (const span of sectionSpans(project)) {
      const pattern = project.patterns.find((p) => p.id === span.section.patternId);
      const stepsPerBar = pattern?.cycle?.stepsPerBar ?? 16;
      const last = sigEvents[sigEvents.length - 1];
      if (!last || last.stepsPerBar !== stepsPerBar) {
        sigEvents.push({ tick: Math.round(span.start * TICKS_PER_STEP), stepsPerBar, cycleName: pattern?.cycle?.name });
      }
    }
    if (!sigEvents.length) sigEvents.push({ tick: 0, stepsPerBar: 16 });
  }
  // carte tempo/signature du projet (import MIDI ou édition) : elle prime
  // sur la signature de cycle, événements aux ticks exacts
  const tempoEvents = (project.tempoMap?.length ? project.tempoMap : [{ step: 0, bpm: project.bpm }])
    .map((t) => ({ tick: Math.round(t.step * TICKS_PER_STEP), mpq: Math.round(60000000 / Math.max(20, Math.min(400, t.bpm))) }))
    .sort((a, b) => a.tick - b.tick);
  const sigMapEvents = project.timeSigMap?.length
    ? project.timeSigMap.map((t) => ({ tick: Math.round(t.step * TICKS_PER_STEP), stepsPerBar: t.stepsPerBar, cycleName: undefined as string | undefined }))
    : sigEvents;
  const conductorEvents: Array<{ tick: number; bytes: number[] }> = [
    { tick: 0, bytes: textMeta(0x03, project.name) },
    ...tempoEvents.map((t) => ({ tick: t.tick, bytes: [0xff, 0x51, 0x03, (t.mpq >> 16) & 0xff, (t.mpq >> 8) & 0xff, t.mpq & 0xff] })),
  ];
  for (const sig of sigMapEvents) {
    const { numerator, denominatorPower } = timeSignatureForStepsPerBar(sig.stepsPerBar);
    conductorEvents.push({ tick: sig.tick, bytes: [0xff, 0x58, 0x04, numerator, denominatorPower, 24, 8] });
    if (sig.cycleName) conductorEvents.push({ tick: sig.tick, bytes: textMeta(0x06, `Cycle : ${sig.cycleName}`) });
  }
  conductorEvents.sort((a, b) => a.tick - b.tick);
  const conductor: number[] = [];
  let lastTick = 0;
  for (const ev of conductorEvents) {
    conductor.push(...vlq(ev.tick - lastTick), ...ev.bytes);
    lastTick = ev.tick;
  }
  conductor.push(0, 0xff, 0x2f, 0x00);
  tracks.push(chunk('MTrk', conductor));
  let melodicChannel = 0;
  for (const track of project.tracks) {
    const evs = events.filter((e) => e.track.id === track.id);
    if (evs.length === 0) continue;
    const isDrum = track.kind === 'drum';
    const ch = isDrum ? 9 : melodicChannel;
    if (!isDrum) {
      melodicChannel = (melodicChannel + 1) % 16;
      if (melodicChannel === 9) melodicChannel = 10;
    }
    const raw: Array<{ tick: number; bytes: number[]; order: number }> = [];
    // Polyphonie microtonale : un canal par bucket de cents (bend = canal),
    // borné aux canaux mélodiques libres ; repli documenté sur le canal principal.
    const centsBuckets = [...new Set(evs.map((e) => Math.round(e.cents ?? 0)).filter((c) => c !== 0))];
    const bucketChannel = new Map<number, number>();
    if (!isDrum && centsBuckets.length > 1) {
      for (const bucket of centsBuckets) {
        let assigned = ch;
        for (let tries = 0; tries < 15; tries++) {
          const cand = melodicChannel;
          melodicChannel = (melodicChannel + 1) % 16;
          if (melodicChannel === 9) melodicChannel = 10;
          if (cand !== 9 && ![...bucketChannel.values()].includes(cand)) { assigned = cand; break; }
        }
        bucketChannel.set(bucket, assigned);
      }
    }
    const bendByChannel = new Map<number, number>();
    for (const e of evs) {
      const pitch = isDrum && track.drum ? GM_DRUMS[track.drum.type] : Math.max(0, Math.min(127, Math.round(e.pitch)));
      const vel = Math.max(1, Math.min(127, Math.round(e.vel * 127)));
      const on = Math.round(e.step * TICKS_PER_STEP);
      const off = Math.max(on + 1, Math.round(e.end * TICKS_PER_STEP));
      // Microtons : pitch-bend canal (plage GM par défaut ±2 demi-tons,
      // donc ±100 cents = ±4096). Réinitialisé après la note pour ne pas
      // désaccorder les notes suivantes du même canal.
      const noteCh = bucketChannel.get(Math.round(e.cents ?? 0)) ?? ch;
      const bend = isDrum ? 8192 : Math.max(0, Math.min(16383, Math.round(8192 + ((e.cents ?? 0) / 200) * 8192)));
      if (bend !== (bendByChannel.get(noteCh) ?? 8192)) {
        raw.push({ tick: on, bytes: [0xe0 | noteCh, bend & 0x7f, (bend >> 7) & 0x7f], order: 1 });
        bendByChannel.set(noteCh, bend);
      }
      raw.push({ tick: on, bytes: [0x90 | noteCh, pitch, vel], order: 2 });
      raw.push({ tick: off, bytes: [0x80 | noteCh, pitch, 0], order: 0 });
      if (bend !== 8192) {
        raw.push({ tick: off, bytes: [0xe0 | noteCh, 0, 64], order: 1 });
        bendByChannel.set(noteCh, 8192);
      }
    }
    // drawn automation as controllers: volume (7), pan (10), brightness (74), a value per sixteenth along each curve
    for (const c of automationControllers(project, track.id, mode, patternId, total)) raw.push({ tick: Math.round(c.step * TICKS_PER_STEP), bytes: [0xb0 | ch, c.cc, c.value], order: 0 });
    raw.sort((a, b) => a.tick - b.tick || a.order - b.order);
    const data: number[] = [0, ...textMeta(0x03, track.name)];
    let last = 0;
    for (const r of raw) {
      data.push(...vlq(r.tick - last), ...r.bytes);
      last = r.tick;
    }
    data.push(0, 0xff, 0x2f, 0x00);
    tracks.push(chunk('MTrk', data));
  }
  const header = chunk('MThd', [0, 1, (tracks.length >> 8) & 0xff, tracks.length & 0xff, (PPQ >> 8) & 0xff, PPQ & 0xff]);
  const all = [...header, ...tracks.flat()];
  return new Uint8Array(all);
}
