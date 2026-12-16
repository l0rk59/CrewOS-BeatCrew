// Getting audio in: files (WAV, MP3, OGG, FLAC, M4A...) and the microphone.

import type { AudioData } from '../core/types';
import { decodeWav } from './dsp/wav';
import { fromAudioBuffer } from './engine/buffers';
import { engine } from './engine/engine';
import { DEMO } from '../platform';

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

  static supported(): boolean {
    return !DEMO && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  }

  async start(): Promise<void> {
    const ctx = await engine.ensure();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const src = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    src.connect(this.analyser);
    this.chunks = [];
    this.recorder = new MediaRecorder(this.stream);
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
    this.recorder.start(100);
    this.startedAt = Date.now();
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
    const done = new Promise<void>((resolve) => {
      rec.onstop = () => resolve();
    });
    rec.stop();
    await done;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.recorder = null;
    this.analyser = null;
    const blob = new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' });
    return decodeAudioBytes(await blob.arrayBuffer());
  }

  cancel(): void {
    try {
      this.recorder?.stop();
    } catch {
      /* ignore */
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.recorder = null;
  }
}
