// Getting audio in: files (WAV, MP3, OGG, FLAC, M4A...) and the microphone.

import type { AudioData } from '../core/types';
import { decodeWav } from './dsp/wav';
import { fromAudioBuffer } from './engine/buffers';
import { engine } from './engine/engine';
import { DEMO } from '../platform';
import { micErrorMessage, pickMicMimeType } from './mic-errors';

export { micErrorMessage } from './mic-errors';

export async function decodeAudioBytes(bytes: ArrayBuffer): Promise<AudioData> {
  const wav = decodeWav(new Uint8Array(bytes));
  if (wav) return wav;
  const ctx = await engine.ensure();
  // decodeAudioData detaches the buffer: give it a copy
  const buf = await ctx.decodeAudioData(bytes.slice(0));
  return fromAudioBuffer(buf);
}

export async function decodeAudioFile(file: File): Promise<AudioData> {
  return decodeAudioBytes(await file.arrayBuffer());
}

/** Microphone (or any input) recorder, the result decoded to raw audio. */
export class MicRecorder {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private analyser: AnalyserNode | null = null;
  private buf = new Float32Array(1024);
  startedAt = 0;
  /** arrêt auto de sécurité (prise oubliée) : 10 minutes par défaut */
  maxDurationSec = 600;
  onMaxDuration: (() => void) | null = null;
  private maxTimer: ReturnType<typeof setTimeout> | null = null;

  static supported(): boolean {
    return !DEMO && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  }

  async start(): Promise<void> {
    const ctx = await engine.ensure();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch (e) {
      // Certains micros Android refusent les contraintes brutes : repli simple.
      if (e instanceof Error && (e.name === 'OverconstrainedError' || e.name === 'NotReadableError')) {
        try {
          this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (retryError) {
          throw new Error(micErrorMessage(retryError), { cause: retryError });
        }
      } else {
        throw new Error(micErrorMessage(e), { cause: e });
      }
    }
    const src = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    src.connect(this.analyser);
    this.chunks = [];
    const mimeType = pickMicMimeType(
      (mime) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime));
    this.recorder = new MediaRecorder(this.stream, mimeType ? { mimeType } : undefined);
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
    this.recorder.start(100);
    this.startedAt = Date.now();
    if (this.maxDurationSec > 0) {
      this.maxTimer = setTimeout(() => this.onMaxDuration?.(), this.maxDurationSec * 1000);
    }
  }

  /** Input level 0..1, for a meter while recording. */
  level(): number {
    if (!this.analyser) return 0;
    this.analyser.getFloatTimeDomainData(this.buf);
    let p = 0;
    for (let i = 0; i < this.buf.length; i++) p = Math.max(p, Math.abs(this.buf[i]));
    return p;
  }

  async stop(): Promise<AudioData> {
    const rec = this.recorder;
    if (!rec) throw new Error('Aucun enregistrement en cours');
    if (this.maxTimer) { clearTimeout(this.maxTimer); this.maxTimer = null; }
    if (rec.state !== 'inactive') {
      const done = new Promise<void>((resolve) => {
        rec.onstop = () => resolve();
        // Un recorder qui ne répond plus ne doit pas pendre l'UI.
        setTimeout(resolve, 3000);
      });
      try { rec.stop(); } catch { /* déjà arrêté par le système */ }
      await done;
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.recorder = null;
    this.analyser = null;
    const blob = new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' });
    return decodeAudioBytes(await blob.arrayBuffer());
  }

  cancel(): void {
    if (this.maxTimer) { clearTimeout(this.maxTimer); this.maxTimer = null; }
    try {
      if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    } catch {
      /* ignore */
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.recorder = null;
  }
}
