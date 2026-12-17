// Partition MusicXML (point 7, mode studio pro) — exportée depuis les
// mêmes événements que la lecture et le MIDI (collectEvents), donc la
// partition dit la même musique que le morceau. Limites honnêtes, dites
// dans le fichier : quantification à la double-croche (swing et
// micro-timing vivent dans le MIDI, pas dans une partition), notes
// microtonales arrondies au demi-ton le plus proche avec mention,
// batterie en notes non pitchées (percussion), pistes audio/sampler
// sans notes exclues (elles sont dans les stems du bundle DAW).

import type { Project, Track } from '../core/types';
import { collectEvents, playLength, sectionSpans, type PlayMode } from '../core/timeline';
import { GM_DRUMS, timeSignatureForStepsPerBar } from './midi';
import { isMinorScale } from '../core/theory';

const DIVISIONS = 4; // 1 pas (double-croche) = 1 division, noire = 4

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const STEP_OF_PC: Array<[string, number]> = [
  ['C', 0], ['C', 1], ['D', 0], ['D', 1], ['E', 0], ['F', 0],
  ['F', 1], ['G', 0], ['G', 1], ['A', 0], ['A', 1], ['B', 0],
];

export function pitchToStepOctave(pitch: number): { step: string; alter: number; octave: number } {
  const p = Math.max(0, Math.min(127, Math.round(pitch)));
  const [step, alter] = STEP_OF_PC[p % 12]!;
  return { step, alter, octave: Math.floor(p / 12) - 1 };
}

/** Armure (fifths) depuis la tonalité du projet, mineur = relatif majeur. */
export function keyFifths(project: Project): { fifths: number; mode: 'major' | 'minor' } {
  const minor = isMinorScale(project.key.scale);
  const majorRoot = minor ? (project.key.root + 3) % 12 : project.key.root;
  // cercle des quintes : C=0, G=1, D=2, A=3, E=4, B=5, F#=6, Db=-5, Ab=-4, Eb=-3, Bb=-2, F=-1
  const table: Record<number, number> = {
    0: 0, 7: 1, 2: 2, 9: 3, 4: 4, 11: 5, 6: 6, 1: -5, 8: -4, 3: -3, 10: -2, 5: -1,
  };
  return { fifths: table[majorRoot] ?? 0, mode: minor ? 'minor' : 'major' };
}

interface Measure {
  start: number;
  end: number;
  stepsPerBar: number;
  sectionName?: string;
  patternId?: string;
  /** mesure dans le pattern (pour les accords) */
  barInPattern: number;
}

function measuresOf(project: Project, mode: PlayMode, patternId?: string): Measure[] {
  const out: Measure[] = [];
  if (mode === 'pattern') {
    const pattern = project.patterns.find((p) => p.id === patternId) ?? project.patterns[0];
    const spb = pattern?.cycle?.stepsPerBar ?? 16;
    const total = pattern?.length ?? 16;
    for (let start = 0, bar = 0; start < total; start += spb, bar++) {
      out.push({
        start, end: Math.min(total, start + spb), stepsPerBar: spb,
        patternId: pattern?.id, barInPattern: bar,
      });
    }
    return out.length ? out : [{ start: 0, end: 16, stepsPerBar: 16, barInPattern: 0 }];
  }
  for (const span of sectionSpans(project)) {
    const pattern = project.patterns.find((p) => p.id === span.section.patternId);
    const spb = pattern?.cycle?.stepsPerBar ?? 16;
    const patternBars = Math.max(1, Math.round((pattern?.length ?? 16) / spb));
    let first = true;
    for (let start = span.start, bar = 0; start < span.end; start += spb, bar++) {
      out.push({
        start, end: Math.min(span.end, start + spb), stepsPerBar: spb,
        ...(first ? { sectionName: span.section.name } : {}),
        patternId: span.section.patternId,
        barInPattern: bar % patternBars,
      });
      first = false;
    }
  }
  return out.length ? out : [{ start: 0, end: 16, stepsPerBar: 16, barInPattern: 0 }];
}

interface QNote {
  start: number;
  end: number;
  pitch: number;
  cents: number;
  voice: number;
  chordWithPrevious: boolean;
}

function quantizeTrack(
  events: Array<{ step: number; end: number; pitch: number; cents?: number }>,
): QNote[] {
  const notes = events
    .map((e) => ({
      start: Math.max(0, Math.round(e.step)),
      end: Math.max(Math.round(e.step) + 1, Math.round(e.end)),
      pitch: e.pitch, cents: Math.round(e.cents ?? 0),
    }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  // Allocation de voix gloutonne : même départ = accord (même voix),
  // chevauchement = voix suivante. Borné à 4 voix par piste.
  const voiceEnds: number[] = [];
  const out: QNote[] = [];
  for (const note of notes) {
    let voice = voiceEnds.findIndex((end) => end <= note.start);
    let chord = false;
    if (voice === -1) {
      const sameStart = out.filter((n) => n.start === note.start);
      if (sameStart.length) {
        voice = sameStart[0]!.voice;
        chord = true;
      } else if (voiceEnds.length < 4) {
        voice = voiceEnds.length;
        voiceEnds.push(0);
      } else {
        voice = voiceEnds.indexOf(Math.min(...voiceEnds));
      }
    } else if (out.some((n) => n.start === note.start && n.voice === voice)) {
      chord = true;
    }
    voiceEnds[voice] = Math.max(voiceEnds[voice] ?? 0, note.end);
    out.push({ ...note, voice: voice + 1, chordWithPrevious: chord });
  }
  return out;
}

function noteType(duration: number): { type: string; dots: number } {
  const table: Array<[number, string, number]> = [
    [64, 'long', 0], [48, 'breve', 1], [32, 'breve', 0], [24, 'whole', 1],
    [16, 'whole', 0], [12, 'half', 1], [8, 'half', 0], [6, 'quarter', 1],
    [4, 'quarter', 0], [3, 'eighth', 1], [2, 'eighth', 0], [1, '16th', 0],
  ];
  for (const [d, type, dots] of table) if (duration >= d) return { type, dots };
  return { type: '16th', dots: 0 };
}

function noteXml(
  note: { pitch: number; cents: number }, duration: number, voice: number,
  opts: { chord?: boolean; tieStart?: boolean; tieStop?: boolean; drum?: boolean; lyric?: string },
): string {
  const { type, dots } = noteType(duration);
  const lines = ['      <note>'];
  if (opts.chord) lines.push('        <chord/>');
  if (opts.drum) {
    const { step, octave } = pitchToStepOctave(note.pitch);
    lines.push(`        <unpitched><display-step>${step}</display-step><display-octave>${octave}</display-octave></unpitched>`);
  } else {
    const { step, alter, octave } = pitchToStepOctave(note.pitch);
    lines.push(`        <pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch>`);
  }
  lines.push(`        <duration>${duration}</duration>`);
  if (opts.tieStop) lines.push('        <tie type="stop"/>');
  if (opts.tieStart) lines.push('        <tie type="start"/>');
  lines.push(`        <voice>${voice}</voice>`);
  lines.push(`        <type>${type}</type>`);
  for (let i = 0; i < dots; i++) lines.push('        <dot/>');
  if (opts.tieStart || opts.tieStop) {
    lines.push('        <notations>');
    if (opts.tieStop) lines.push('          <tied type="stop"/>');
    if (opts.tieStart) lines.push('          <tied type="start"/>');
    lines.push('        </notations>');
  }
  const lyric = opts.lyric ?? (note.cents !== 0 ? `${note.cents > 0 ? '+' : ''}${note.cents} cents` : undefined);
  if (lyric) lines.push(`        <lyric><text>${esc(lyric)}</text></lyric>`);
  lines.push('      </note>');
  return lines.join('\n');
}

function restXml(duration: number, voice: number): string {
  const { type, dots } = noteType(duration);
  return [
    '      <note>', '        <rest/>', `        <duration>${duration}</duration>`,
    `        <voice>${voice}</voice>`, `        <type>${type}</type>`,
    ...Array.from({ length: dots }, () => '        <dot/>'), '      </note>',
  ].join('\n');
}

function chordKind(name: string): string {
  const suffix = name.replace(/^[A-G][#b]?/, '');
  if (/maj7|M7/.test(suffix)) return 'major-seventh';
  if (/m7b5|ø/.test(suffix)) return 'half-diminished';
  if (/dim|°/.test(suffix)) return 'diminished';
  if (/aug|\+/.test(suffix)) return 'augmented';
  if (/sus4/.test(suffix)) return 'suspended-fourth';
  if (/sus2/.test(suffix)) return 'suspended-second';
  if (/^m7/.test(suffix)) return 'minor-seventh';
  if (/^7/.test(suffix)) return 'dominant';
  if (/^m/.test(suffix)) return 'minor';
  return 'major';
}

function harmonyXml(project: Project, measure: Measure): string | null {
  if (!measure.patternId) return null;
  const chords = project.chords[measure.patternId];
  if (!chords?.length) return null;
  const chord = chords.find((c) => measure.barInPattern >= c.bar && measure.barInPattern < c.bar + Math.max(1, c.bars));
  if (!chord || chord.bar !== measure.barInPattern) return null;
  const rootPc = ((chord.tones[0] ?? 0) % 12 + 12) % 12;
  const [step, alter] = STEP_OF_PC[rootPc]!;
  const lines = [
    '      <harmony>',
    `        <root><root-step>${step}</root-step>${alter ? `<root-alter>${alter}</root-alter>` : ''}</root>`,
    `        <kind text="${esc(chord.name)}">${chordKind(chord.name)}</kind>`,
  ];
  if (chord.bass !== undefined) {
    const [bStep, bAlter] = STEP_OF_PC[((chord.bass % 12) + 12) % 12]!;
    lines.push(`        <bass><bass-step>${bStep}</bass-step>${bAlter ? `<bass-alter>${bAlter}</bass-alter>` : ''}</bass>`);
  }
  lines.push('      </harmony>');
  return lines.join('\n');
}

function clefFor(track: Track, notes: QNote[]): { sign: string; line: number } {
  if (track.kind === 'drum') return { sign: 'percussion', line: 2 };
  const avg = notes.length ? notes.reduce((a, n) => a + n.pitch, 0) / notes.length : 60;
  return avg < 55 ? { sign: 'F', line: 4 } : { sign: 'G', line: 2 };
}

/** Partition MusicXML 4.0 (score-partwise) du morceau ou du pattern. */
export function projectToMusicXml(project: Project, mode: PlayMode, patternId?: string): string {
  const total = playLength(project, mode, patternId);
  if (!Number.isFinite(total) || total > 2_000_000) {
    throw new Error('Export partition impossible : morceau trop long.');
  }
  const events = collectEvents(project, {
    mode, patternId, from: 0, to: total,
    tracks: new Set(project.tracks.map((t) => t.id)), flat: true,
  });
  const measures = measuresOf(project, mode, patternId);
  const parts: Array<{ track: Track; notes: QNote[] }> = [];
  for (const track of project.tracks) {
    const trackEvents = events.filter((e) => e.track.id === track.id);
    if (!trackEvents.length) continue;
    parts.push({
      track,
      notes: quantizeTrack(trackEvents.map((e) => ({
        step: e.step, end: e.end,
        pitch: track.kind === 'drum' && track.drum ? GM_DRUMS[track.drum.type] : e.pitch,
        cents: e.cents,
      }))),
    });
  }
  if (!parts.length) {
    throw new Error('Partition impossible : aucune piste avec des notes dans ce mode (les pistes audio sont dans les stems).');
  }
  const { fifths, mode: keyMode } = keyFifths(project);
  const out: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">',
    '  <work>',
    `    <work-title>${esc(project.name)}</work-title>`,
    '  </work>',
    '  <identification>',
    '    <creator type="composer">Lorenzo (avec les agents BeatCrew)</creator>',
    '    <encoding><software>BeatCrew</software></encoding>',
    '    <miscellaneous>',
    '      <miscellaneous-field name="beatcrew-note">Partition quantifiée à la double-croche : swing et micro-timing sont dans le MIDI. Notes microtonales arrondies au demi-ton, écart en cents indiqué. Composition générée avec l’assistance d’agents d’IA, éditable par l’utilisateur.</miscellaneous-field>',
    '    </miscellaneous>',
    '  </identification>',
    '  <part-list>',
  ];
  parts.forEach(({ track }, i) => {
    out.push(
      `    <score-part id="P${i + 1}">`,
      `      <part-name>${esc(track.name)}</part-name>`,
      '    </score-part>',
    );
  });
  out.push('  </part-list>');

  parts.forEach(({ track, notes }, partIndex) => {
    out.push(`  <part id="P${partIndex + 1}">`);
    let lastSpb = -1;
    measures.forEach((measure, measureIndex) => {
      out.push(`    <measure number="${measureIndex + 1}">`);
      if (measureIndex === 0) {
        const clef = clefFor(track, notes);
        out.push(
          '      <attributes>',
          `        <divisions>${DIVISIONS}</divisions>`,
          `        <key><fifths>${fifths}</fifths><mode>${keyMode}</mode></key>`,
        );
        const sig = timeSignatureForStepsPerBar(measure.stepsPerBar);
        out.push(`        <time><beats>${sig.numerator}</beats><beat-type>${2 ** sig.denominatorPower}</beat-type></time>`);
        lastSpb = measure.stepsPerBar;
        out.push(`        <clef><sign>${clef.sign}</sign><line>${clef.line}</line></clef>`);
        out.push('      </attributes>');
        if (partIndex === 0) {
          out.push(
            '      <direction placement="above"><direction-type><metronome>',
            `        <beat-unit>quarter</beat-unit><per-minute>${Math.round(project.bpm)}</per-minute>`,
            '      </metronome></direction-type>',
            `      <sound tempo="${Math.round(project.bpm)}"/></direction>`,
          );
        }
      } else if (measure.stepsPerBar !== lastSpb) {
        const sig = timeSignatureForStepsPerBar(measure.stepsPerBar);
        out.push(
          '      <attributes>',
          `        <time><beats>${sig.numerator}</beats><beat-type>${2 ** sig.denominatorPower}</beat-type></time>`,
          '      </attributes>',
        );
        lastSpb = measure.stepsPerBar;
      }
      if (partIndex === 0 && measure.sectionName) {
        out.push(
          '      <direction placement="above"><direction-type>',
          `        <rehearsal>${esc(measure.sectionName)}</rehearsal>`,
          '      </direction-type></direction>',
        );
      }
      if (partIndex === 0) {
        const harmony = harmonyXml(project, measure);
        if (harmony) out.push(harmony);
      }
      // Voix par voix, silences de remplissage, notes coupées aux mesures (liées).
      const voices = [...new Set(notes.map((n) => n.voice))].sort((a, b) => a - b);
      const measureLen = measure.end - measure.start;
      voices.forEach((voice, voiceIndex) => {
        if (voiceIndex > 0) {
          out.push(`      <backup><duration>${measureLen}</duration></backup>`);
        }
        let cursor = measure.start;
        const inMeasure = notes
          .filter((n) => n.voice === voice && n.start < measure.end && n.end > measure.start)
          .sort((a, b) => a.start - b.start || a.pitch - b.pitch);
        for (const note of inMeasure) {
          const segStart = Math.max(note.start, measure.start);
          const segEnd = Math.min(note.end, measure.end);
          if (!note.chordWithPrevious && segStart > cursor) {
            out.push(restXml(segStart - cursor, voice));
            cursor = segStart;
          }
          out.push(noteXml(note, Math.max(1, segEnd - segStart), voice, {
            chord: note.chordWithPrevious && segStart === note.start,
            tieStart: note.end > measure.end,
            tieStop: note.start < measure.start,
            drum: track.kind === 'drum',
            ...(track.kind === 'drum' && track.drum && segStart === note.start
              ? { lyric: track.name } : {}),
          }));
          if (!note.chordWithPrevious) cursor = Math.max(cursor, segEnd);
        }
        if (cursor < measure.end) out.push(restXml(measure.end - cursor, voice));
      });
      if (!voices.length) out.push(restXml(measureLen, 1));
      out.push('    </measure>');
    });
    out.push('  </part>');
  });
  out.push('</score-partwise>');
  return out.join('\n');
}
