// A reference track: the user picks a song, the crew's ear measures it on the
// device (tempo, key, swing, energy, tonal balance, width, loudness) and the
// agents aim at those figures. The audio is never sent anywhere nor stored:
// only the measurements are kept, and no note or sound of it is copied.

import { listen, type ListenHint, type ProductionProfile } from './dsp/listen';
import type { AudioData, ReferenceTrack } from '../core/types';
import { referenceInspiration } from '../agents/music/reference-inspiration';

export { referenceInspiration, inspirationEnergyAt, type ReferenceInspiration } from '../agents/music/reference-inspiration';

/** The ear works at 22.05 kHz; seven minutes are plenty. */
const EAR_RATE = 22050;
const MAX_SECONDS = 420;

/** Decodes a file and resamples it to the ear's rate (decodeAudioData resamples to its context's rate). */
async function decodeForEar(data: ArrayBuffer): Promise<AudioData> {
  const ctx = new OfflineAudioContext(2, 1, EAR_RATE);
  const buf = await ctx.decodeAudioData(data);
  const n = Math.min(buf.length, Math.floor(MAX_SECONDS * EAR_RATE));
  const left = buf.getChannelData(0).slice(0, n);
  const right = (buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)).slice(0, n);
  return { sampleRate: buf.sampleRate, channels: [left, right] };
}

function listenInWorker(audio: AudioData, hint: ListenHint): Promise<ProductionProfile> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./dsp/listen-worker.ts', import.meta.url), { type: 'module' });
    } catch (e) {
      reject(e as Error);
      return;
    }
    worker.onmessage = (e: MessageEvent<{ profile?: ProductionProfile; error?: string }>) => {
      worker.terminate();
      if (e.data.profile) resolve(e.data.profile);
      else reject(new Error(e.data.error ?? 'analyse impossible'));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || 'worker'));
    };
    // copies, not transfers: if the worker cannot start, the main thread still has the audio
    worker.postMessage({ audio, hint });
  });
}

/** Listens to a reference track. `hint` can carry the style's tempo range. */
export async function analyseReference(file: File, hint: ListenHint = {}): Promise<ReferenceTrack> {
  if (file.size > 200e6) throw new Error('fichier trop lourd (200 Mo maximum)');
  let audio: AudioData;
  try {
    audio = await decodeForEar(await file.arrayBuffer());
  } catch {
    throw new Error('format audio non reconnu (essaie un MP3, WAV, M4A, OGG ou FLAC)');
  }
  if (audio.channels[0].length < EAR_RATE * 20) throw new Error('morceau trop court : il faut au moins 20 secondes');
  let profile: ProductionProfile;
  try {
    profile = await listenInWorker(audio, hint);
  } catch {
    // no worker on this platform: listen here, after letting the interface paint
    await new Promise((r) => setTimeout(r, 30));
    profile = listen(audio, hint);
  }
  return { name: file.name.replace(/\.[a-z0-9]{2,4}$/i, '').slice(0, 80), profile };
}

/** One line for the interface. */
export function describeReference(ref: ReferenceTrack): string {
  const p = ref.profile;
  const notes = ['Do', 'Do#', 'Ré', 'Ré#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
  const swing = Math.max(p.swing8, p.swing16);
  const insp = referenceInspiration(p);
  const mins = Math.floor(p.seconds / 60);
  const secs = Math.round(p.seconds % 60);
  return [
    `${Math.round(p.bpm)} BPM${p.bpmConfidence < 0.08 ? ' (tempo incertain)' : ''}`,
    p.key.confidence >= 0.25 ? `${notes[p.key.root]} ${p.key.minor ? 'mineur' : 'majeur'}` : 'tonalité incertaine',
    swing >= 52 ? `swing ${Math.round(swing)} %` : 'droit',
    `${mins}:${String(secs).padStart(2, '0')}`,
    insp.summary,
    `${p.loudness.lufs.toFixed(1)} LUFS`,
    `punch ${p.loudness.psrDb.toFixed(1)} dB`,
    `largeur ${(p.stereo.width * 100).toFixed(1)} %`,
  ].join(' · ');
}
