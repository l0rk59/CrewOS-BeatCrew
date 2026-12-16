// MIDI controllers (pad controllers, keyboards) where the platform has Web MIDI:
// the desktop app (Electron allows it), Chrome and Edge. The Android WebView
// has no Web MIDI: the pads stay playable by touch.

export type MidiNoteListener = (note: number, velocity: number) => void;
export interface MidiMessage { channel: number; kind: 'noteon' | 'noteoff' | 'cc'; number: number; value: number }
export type MidiMessageListener = (message: MidiMessage) => void;

interface MidiState {
  ok: boolean;
  inputs: string[];
  reason?: string;
}

const listeners = new Set<MidiNoteListener>();
const messageListeners = new Set<MidiMessageListener>();
let access: MIDIAccess | null = null;
let state: MidiState = { ok: false, inputs: [] };
const stateListeners = new Set<(s: MidiState) => void>();

function publish(): void {
  const inputs: string[] = [];
  access?.inputs.forEach((input) => {
    inputs.push(input.name ?? 'Contrôleur MIDI');
    input.onmidimessage = (e: MIDIMessageEvent) => {
      const d = e.data;
      if (!d || d.length < 3) return;
      const kind = d[0] & 0xf0;
      const channel = (d[0] & 0x0f) + 1;
      if (kind === 0x90 && d[2] > 0) {
        for (const fn of listeners) fn(d[1], d[2] / 127);
        for (const fn of messageListeners) fn({ channel, kind: 'noteon', number: d[1], value: d[2] });
      } else if (kind === 0x80 || (kind === 0x90 && d[2] === 0)) {
        for (const fn of messageListeners) fn({ channel, kind: 'noteoff', number: d[1], value: d[2] });
      } else if (kind === 0xb0) {
        for (const fn of messageListeners) fn({ channel, kind: 'cc', number: d[1], value: d[2] });
      }
    };
  });
  state = { ok: true, inputs };
  for (const fn of stateListeners) fn(state);
}

/** Asks for the controllers (once). */
export async function enableMidi(): Promise<MidiState> {
  if (access) return state;
  if (typeof navigator === 'undefined' || !('requestMIDIAccess' in navigator)) {
    state = { ok: false, inputs: [], reason: 'pas de MIDI sur cette plateforme (application Windows, Chrome ou Edge)' };
    return state;
  }
  try {
    access = await navigator.requestMIDIAccess();
    access.onstatechange = () => publish();
    publish();
  } catch {
    state = { ok: false, inputs: [], reason: 'accès MIDI refusé' };
  }
  return state;
}

export function midiState(): MidiState {
  return state;
}

export function onMidiNote(fn: MidiNoteListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function onMidiMessage(fn: MidiMessageListener): () => void {
  messageListeners.add(fn);
  return () => messageListeners.delete(fn);
}

export function onMidiState(fn: (s: MidiState) => void): () => void {
  stateListeners.add(fn);
  return () => stateListeners.delete(fn);
}

/** Pad of a note on a pad controller: 36 (C1) is the first pad, as on MPCs and in General MIDI drums. */
export function padOfNote(note: number): number {
  return (((note - 36) % 16) + 16) % 16;
}
