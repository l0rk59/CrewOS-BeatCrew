// Surfaces vague 6 : piste audio/voix, cartes tempo/signature, automation
// master et routage mix. Automatique par défaut (presets, comping auto,
// groupes auto), tout reste touchable au bouton/clavier — aucun drag requis.
import { useEffect, useRef, useState } from 'react';
import type {
  AudioData, AudioTrackSettings, AutoParam, MixBus, Project, Track, VoicePresetId,
} from '../core/types';
import {
  addTake, alignProposal, applyVoicePreset, autoComp, defaultAudioSettings,
  makeClip, moveClip, punchWindow, splitClip, trimClip, VOICE_PRESETS,
} from '../core/audio-track';
import { makeAudioTrack, makeSynthTrack, newPattern, songSteps } from '../core/project';
import { autoShape, AUTO_PARAMS } from '../core/automation';
import { autoGroupForRole, defaultBuses, validateRouting, wouldCycle } from '../core/routing';
import { uid } from '../core/random';
import { samples } from '../audio/samples';
import { decodeAudioFile, MicRecorder } from '../audio/io';
import { engine } from '../audio/engine/engine';
import { processVoice, rateTake } from '../audio/dsp/voice';
import { estimateBpm, detectKey } from '../audio/dsp/analysis';
import { pitchShift } from '../audio/dsp/edit';
import { audioToMidi } from '../audio/audio-to-midi';
import { freezeTrack, unfreezeTrack } from '../state/freeze';
import { useStore } from '../state/store';
import { pickFile, saveFile } from '../platform';
import { encodeWav } from '../audio/dsp/wav';
import { Icon } from './Icon';

const stepSecOf = (bpm: number) => 60 / Math.max(20, bpm) / 4;
const bars = (steps: number) => `${(steps / 16).toFixed(steps % 16 === 0 ? 0 : 2)} mes.`;
const nowMs = () => Date.now();

function Range(props: {
  label: string; value: number; min: number; max: number; step?: number;
  fmt?: (v: number) => string; onChange: (v: number) => void;
}) {
  const { label, value, min, max, step = 0.01, fmt, onChange } = props;
  return (
    <label className="slider">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(+e.target.value)} aria-label={label} />
      <span className="val">{fmt ? fmt(value) : value.toFixed(2)}</span>
    </label>
  );
}

function editTrack(id: string, key: string, fn: (t: Track) => void): void {
  useStore.getState().update((p) => {
    const t = p.tracks.find((x) => x.id === id);
    if (t) fn(t as Track);
  }, { coalesce: `v6:${id}:${key}` });
}

function settingsOf(track: Track): AudioTrackSettings {
  return track.audio ?? defaultAudioSettings();
}

function editSettings(id: string, key: string, fn: (s: AudioTrackSettings) => AudioTrackSettings): void {
  editTrack(id, key, (t) => { t.audio = fn(settingsOf(t)); });
}

/* ------------------------------------------------------------------ */
/* Piste audio / voix                                                  */
/* ------------------------------------------------------------------ */

export function AudioVoicePanel() {
  const project = useStore((s) => s.project);
  const selectedId = useStore((s) => s.selectedTrackId);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [recording, setRecording] = useState(false);
  const [level, setLevel] = useState(0);
  const recorderRef = useRef<MicRecorder | null>(null);
  const recordMetaRef = useRef<{ trackId: string; fromStep: number; trimSec: number; timer: number } | null>(null);
  const monitorRef = useRef<{ stream: MediaStream; gain: GainNode } | null>(null);

  const audioTracks = project.tracks.filter((t) => t.kind === 'audio');
  const track = audioTracks.find((t) => t.id === selectedId) ?? audioTracks[0];
  const settings = track ? settingsOf(track) : null;
  const stepSec = stepSecOf(project.bpm);

  useEffect(() => () => {
    recorderRef.current?.cancel();
    monitorRef.current?.stream.getTracks().forEach((t) => t.stop());
    monitorRef.current?.gain.disconnect();
  }, []);

  const create = (role: 'voice' | 'audio') => {
    const t = makeAudioTrack({ role, name: role === 'voice' ? 'Voix' : 'Audio' });
    if (project.buses?.length) t.routing = { outputId: autoGroupForRole(role) };
    useStore.getState().update((p) => {
      p.tracks.push(t);
      for (const pattern of p.patterns) pattern.notes[t.id] = [];
    });
    useStore.getState().selectTrack(t.id);
    setMessage(role === 'voice'
      ? 'Piste voix créée : preset naturel, correction douce et niveau auto déjà réglés. Enregistre ou importe, puis écoute.'
      : 'Piste audio créée : importe un fichier, il devient un clip déplaçable.');
  };

  const addAudioAsTake = (audio: AudioData, name: string, source: 'import' | 'mic', fromStep: number) => {
    if (!track || !settings) return;
    let clipBpm: number | undefined;
    let clipRoot: number | undefined;
    let confidence = 0;
    try {
      const tempo = estimateBpm(audio);
      const key = detectKey(audio);
      clipBpm = tempo.confidence > 0.25 ? tempo.bpm : undefined;
      clipRoot = key.confidence > 0.2 ? key.root : undefined;
      confidence = Math.max(tempo.confidence, key.confidence);
    } catch { /* analyse optionnelle */ }
    // Automatique partout : la prise brute est conservée, le clip audible
    // est déjà traité (preset de la piste) sans bouton à toucher. Preset
    // « brute » = aucun traitement, dit tel quel.
    let clipAudio = audio;
    let processNote = 'preset brute : aucun traitement';
    if (settings.preset !== 'brute') {
      try {
        const { audio: processed, report } = processVoice(audio, settings, project.key);
        clipAudio = processed;
        processNote = report.steps.length
          ? `traitée auto (${report.steps.join(' · ')})${report.warnings.length ? ` — ${report.warnings.join(' ; ')}` : ''}`
          : 'aucun traitement applicable';
      } catch (e) {
        processNote = `traitement auto impossible (${(e as Error).message}) : prise brute posée`;
      }
    }
    const rawMeta = samples.add(audio, { name, source, bpm: clipBpm });
    const clipMeta = clipAudio === audio ? rawMeta
      : samples.add(clipAudio, { name: `${name} (traité)`, source: 'render' });
    const duration = audio.channels[0]!.length / audio.sampleRate;
    const take = {
      id: uid('take'), name, sampleId: rawMeta.id, startStep: fromStep,
      lenSteps: Math.max(0.25, duration / stepSec), offsetSec: 0,
      rating: rateTake(audio), createdAt: nowMs(),
    };
    const align = alignProposal({
      clipBpm, projectBpm: project.bpm, clipRoot, projectRoot: project.key.root, confidence,
    });
    editSettings(track.id, 'take', (s) => {
      const withTake = addTake(s, take, stepSec);
      // Le clip pointe sur la version traitée, la prise garde le brut.
      const clips = withTake.clips.map((c) =>
        c.takeId === take.id ? { ...c, sampleId: clipMeta.id } : c);
      // Comping automatique : dès 2 prises sur la même plage, la mieux
      // notée joue (modifiable ensuite prise par prise).
      const overlapping = withTake.takes.filter((t) =>
        t.startStep < take.startStep + take.lenSteps && t.startStep + t.lenSteps > take.startStep);
      const comped = overlapping.length > 1
        ? autoComp({ ...withTake, clips }, take.startStep, take.startStep + take.lenSteps)
        : { ...withTake, clips };
      return { ...comped, align };
    });
    useStore.getState().update((p) => {
      p.library = [...new Set([...(p.library ?? []), rawMeta.id, clipMeta.id])];
    });
    useStore.getState().bumpSamples();
    setMessage(`« ${name} » posée à ${bars(fromStep)} (note auto ${Math.round(take.rating * 100)} %), ${processNote}. Original brut conservé dans la prise. ${align.reason}`);
  };

  const importClip = async () => {
    if (!track || !settings) return;
    const files = await pickFile('audio/*,.wav,.mp3,.ogg,.flac,.m4a');
    const file = files[0];
    if (!file) return;
    setBusy('Import du clip…');
    try {
      const audio = await decodeAudioFile(file);
      const win = punchWindow(settings);
      addAudioAsTake(audio, file.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Clip', 'import',
        settings.punch.enabled ? win.recordFromStep : 0);
    } catch (e) {
      setMessage((e as Error).message);
    } finally { setBusy(''); }
  };

  const stopRecording = async () => {
    const recorder = recorderRef.current;
    const meta = recordMetaRef.current;
    if (!recorder || !meta) return;
    window.clearTimeout(meta.timer);
    recorderRef.current = null;
    recordMetaRef.current = null;
    setRecording(false);
    setLevel(0);
    setBusy('Traitement de la prise…');
    try {
      const raw = await recorder.stop();
      engine.stop();
      const trim = Math.floor(meta.trimSec * raw.sampleRate);
      const gainDb = settings?.inputGainDb ?? 0;
      const gain = 10 ** (gainDb / 20);
      const channels = raw.channels.map((ch) =>
        Float32Array.from(ch.subarray(Math.min(trim, ch.length)), (x) => x * gain));
      if (!channels[0] || channels[0].length < raw.sampleRate * 0.05) {
        throw new Error('Prise trop courte après le décompte : réessaie en laissant jouer un peu plus.');
      }
      addAudioAsTake({ sampleRate: raw.sampleRate, channels },
        `Prise ${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`,
        'mic', meta.fromStep);
    } catch (e) {
      setMessage((e as Error).message);
    } finally { setBusy(''); }
  };

  const startRecording = async () => {
    if (!track || !settings) return;
    if (!settings.armed) { setMessage('Piste non armée : active « Armée » pour enregistrer.'); return; }
    if (!MicRecorder.supported()) { setMessage('Micro non disponible ici (navigateur ou démo web). Importe un fichier audio à la place.'); return; }
    const win = punchWindow(settings);
    const recorder = new MicRecorder();
    recorder.onMaxDuration = () => {
      setMessage('Enregistrement arrêté automatiquement après 10 minutes (sécurité) : prise conservée.');
      void stopRecording();
    };
    setBusy('Ouverture du micro…');
    try {
      await recorder.start();
      recorderRef.current = recorder;
      setRecording(true);
      useStore.getState().setPlayMode('song');
      const preRollSec = (win.recordFromStep - win.playFromStep) * stepSec;
      const countInSec = settings.countInBars * 16 * stepSec;
      void engine.play('song', undefined, win.playFromStep, settings.countInBars);
      const punchSec = settings.punch.enabled ? (win.recordToStep - win.recordFromStep) * stepSec : 0;
      const timer = settings.punch.enabled
        ? window.setTimeout(() => void stopRecording(), (countInSec + preRollSec + punchSec + 0.25) * 1000)
        : 0;
      recordMetaRef.current = {
        trackId: track.id, fromStep: win.recordFromStep,
        trimSec: countInSec + preRollSec, timer,
      };
      const tick = () => {
        if (recorderRef.current === recorder) {
          setLevel(recorder.level());
          window.setTimeout(tick, 120);
        }
      };
      tick();
      setMessage(settings.punch.enabled
        ? `Punch-in : décompte ${settings.countInBars} mesure(s), enregistrement de ${bars(win.recordFromStep)} à ${bars(win.recordToStep)}, arrêt auto.`
        : `Enregistrement après décompte ${settings.countInBars} mesure(s) — touche Stop quand tu as fini.`);
    } catch (e) {
      recorder.cancel();
      setMessage((e as Error).message);
    } finally { setBusy(''); }
  };

  const toggleMonitor = async (on: boolean) => {
    if (!track) return;
    editSettings(track.id, 'monitor', (s) => ({ ...s, monitor: on }));
    if (!on) {
      monitorRef.current?.stream.getTracks().forEach((t) => t.stop());
      monitorRef.current?.gain.disconnect();
      monitorRef.current = null;
      return;
    }
    try {
      const ctx = await engine.ensure();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      const src = ctx.createMediaStreamSource(stream);
      const gain = ctx.createGain();
      gain.gain.value = 0.6;
      src.connect(gain).connect(ctx.destination);
      monitorRef.current = { stream, gain };
      setMessage('Monitoring direct actif : casque recommandé, sinon larsen.');
    } catch (e) {
      editSettings(track.id, 'monitor', (s) => ({ ...s, monitor: false }));
      setMessage(`Monitoring impossible : ${(e as Error).message}`);
    }
  };

  const processSelected = () => {
    if (!track || !settings) return;
    const clip = settings.clips[settings.clips.length - 1];
    // Toujours repartir de la prise brute : retraiter le clip déjà traité
    // empilerait correction sur correction.
    const take = clip?.takeId ? settings.takes.find((t) => t.id === clip.takeId) : undefined;
    const entry = samples.get(take?.sampleId ?? clip?.sampleId);
    if (!clip || !entry) { setMessage('Aucun clip à traiter : importe ou enregistre d’abord.'); return; }
    setBusy('Traitement voix local…');
    try {
      const { audio, report } = processVoice(entry.data, settings, project.key);
      const meta = samples.add(audio, { name: `${clip.name ?? track.name} (traité)`, source: 'render' });
      editSettings(track.id, 'process', (s) => ({
        ...s,
        clips: s.clips.map((c) => (c.id === clip.id ? { ...c, sampleId: meta.id } : c)),
      }));
      useStore.getState().update((p) => {
        p.library = [...new Set([...(p.library ?? []), meta.id])];
      });
      useStore.getState().bumpSamples();
      setMessage(report.steps.length
        ? `Voix retraitée depuis la prise brute (${report.steps.join(' · ')}). F0 médiane ${report.medianF0 ? `${Math.round(report.medianF0)} Hz` : 'non voisée'}, crête ${report.peakBeforeDb.toFixed(1)} → ${report.peakAfterDb.toFixed(1)} dB.${report.warnings.length ? ` ${report.warnings.join(' ; ')}.` : ''} Original conservé dans la prise.`
        : 'Preset brute : aucun traitement appliqué, clip inchangé en substance.');
    } catch (e) {
      setMessage((e as Error).message);
    } finally { setBusy(''); }
  };

  const exportVoiceWav = async () => {
    if (!track || !settings) return;
    const clip = settings.clips[settings.clips.length - 1];
    const entry = clip ? samples.get(clip.sampleId) : undefined;
    if (!clip || !entry) { setMessage('Aucun clip voix à exporter : enregistre ou importe d’abord.'); return; }
    try {
      const where = await saveFile(`${(clip.name ?? track.name).replace(/[^\wà-ÿ -]/gi, '') || 'voix'}.wav`,
        encodeWav(entry.data, 24), 'audio/wav');
      setMessage(where ? `Voix exportée en WAV 24 bits (${where}). Le morceau complet et les stems restent dans Projet.` : 'Export annulé.');
    } catch (e) {
      setMessage((e as Error).message);
    }
  };

  const applyAlign = () => {
    if (!track || !settings?.align) return;
    const { tempoRate, transposeSemis } = settings.align;
    const clip = settings.clips[settings.clips.length - 1];
    if (!clip) return;
    let sampleId = clip.sampleId;
    if (transposeSemis !== 0) {
      const entry = samples.get(clip.sampleId);
      if (entry) {
        const shifted = pitchShift(entry.data, transposeSemis);
        sampleId = samples.add(shifted, { name: `${clip.name ?? track.name} (${transposeSemis > 0 ? '+' : ''}${transposeSemis})`, source: 'render' }).id;
      }
    }
    editSettings(track.id, 'align', (s) => ({
      ...s, align: undefined,
      clips: s.clips.map((c) => (c.id === clip.id ? { ...c, sampleId, rate: tempoRate } : c)),
    }));
    useStore.getState().bumpSamples();
    setMessage('Alignement appliqué au dernier clip (annulable).');
  };

  const toMidi = () => {
    if (!track || !settings) return;
    const clip = settings.clips[settings.clips.length - 1];
    const entry = clip ? samples.get(clip.sampleId) : undefined;
    if (!entry) { setMessage('Aucun clip pour l’audio-to-MIDI.'); return; }
    setBusy('Audio-to-MIDI monophonique…');
    try {
      const { notes, message: msg } = audioToMidi(entry.data, { bpm: project.bpm, key: project.key });
      if (!notes.length) { setMessage(msg); return; }
      const shifted = notes.map((n) => ({ ...n, step: n.step + (clip?.startStep ?? 0) }));
      const length = Math.max(64, Math.ceil((Math.max(...shifted.map((n) => n.step + n.len))) / 16) * 16);
      const synth = makeSynthTrack('melody', 'bells', `${track.name} → MIDI`);
      const pattern = newPattern(`${track.name} MIDI`, length, [...project.tracks.map((t) => t.id), synth.id]);
      pattern.notes[synth.id] = shifted;
      useStore.getState().update((p) => {
        p.tracks.push(synth);
        p.patterns.push(pattern);
      });
      useStore.getState().selectTrack(synth.id);
      useStore.getState().selectPattern(pattern.id);
      setMessage(`${msg} Nouvelle piste mélodie éditable dans le piano-roll.`);
    } catch (e) {
      setMessage((e as Error).message);
    } finally { setBusy(''); }
  };

  return (
    <section className="card col sb-card" aria-label="Piste audio et voix">
      <div className="row wrap">
        <h2 className="h3 grow">Audio / voix</h2>
        <button className="btn small" onClick={() => create('voice')}><Icon name="plus" /> Piste voix</button>
        <button className="btn small" onClick={() => create('audio')}><Icon name="plus" /> Piste audio</button>
      </div>
      <p className="small muted">
        La voix est une piste audio : correction vers la gamme, harmonies et vocoder maison, sans atelier de paroles.
        Les agents règlent, tu écoutes et tu gardes, retouches ou jettes.
      </p>
      {audioTracks.length > 0 && (
        <div className="row wrap" role="group" aria-label="Choisir la piste audio">
          {audioTracks.map((t) => (
            <button key={t.id} className={`chip ${track?.id === t.id ? 'on' : ''}`} aria-pressed={track?.id === t.id}
              onClick={() => useStore.getState().selectTrack(t.id)}>
              <span className="dot" style={{ background: t.color }} /> {t.name}
            </button>
          ))}
        </div>
      )}
      {!track || !settings ? (
        <div className="empty small">Aucune piste audio pour l’instant : crée une piste voix, le reste est déjà réglé.</div>
      ) : (
        <>
          <div className="row wrap">
            <select value={settings.preset} aria-label="Preset voix"
              onChange={(e) => {
                const preset = e.target.value as VoicePresetId;
                editTrack(track.id, 'preset', (t) => {
                  t.audio = applyVoicePreset(settingsOf(t), preset);
                  t.mixer.reverb = VOICE_PRESETS[preset].reverb;
                  t.mixer.delay = VOICE_PRESETS[preset].delay;
                  t.mixer.comp = VOICE_PRESETS[preset].comp;
                });
              }}>
              {Object.entries(VOICE_PRESETS).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}
            </select>
            <button className={`chip ${settings.armed ? 'on' : ''}`} aria-pressed={settings.armed}
              onClick={() => editSettings(track.id, 'armed', (s) => ({ ...s, armed: !s.armed }))}>Armée</button>
            <button className={`chip ${settings.monitor ? 'on' : ''}`} aria-pressed={settings.monitor}
              onClick={() => void toggleMonitor(!settings.monitor)}>Monitoring (casque)</button>
            <label className="small">Décompte
              <select value={settings.countInBars} aria-label="Mesures de décompte"
                onChange={(e) => editSettings(track.id, 'countin', (s) => ({ ...s, countInBars: +e.target.value }))}>
                {[0, 1, 2, 4].map((n) => <option key={n} value={n}>{n} mes.</option>)}
              </select>
            </label>
          </div>
          <div className="row wrap">
            {!recording ? (
              <button className="btn accent" disabled={!!busy} onClick={() => void startRecording()}>
                <Icon name="record" /> Enregistrer
              </button>
            ) : (
              <button className="btn danger" onClick={() => void stopRecording()}>
                <Icon name="stop" /> Stop ({Math.round(level * 100)} %)
              </button>
            )}
            <button className="btn" disabled={!!busy} onClick={() => void importClip()}><Icon name="upload" /> Importer un clip</button>
            <button className="btn" disabled={!!busy} onClick={processSelected}><Icon name="wand" /> Retraiter depuis la prise brute</button>
            <button className="btn" disabled={!!busy} onClick={() => void exportVoiceWav()}><Icon name="download" /> Exporter la voix (WAV)</button>
            <button className="btn" disabled={!!busy} onClick={toMidi}><Icon name="piano" /> Audio → MIDI</button>
          </div>
          <div className="row wrap">
            <button className={`chip ${settings.punch.enabled ? 'on' : ''}`} aria-pressed={settings.punch.enabled}
              onClick={() => editSettings(track.id, 'punch', (s) => ({ ...s, punch: { ...s.punch, enabled: !s.punch.enabled } }))}>
              Punch-in/out
            </button>
            <label className="small">de
              <input className="input" type="number" min={0} step={1} style={{ width: 64 }}
                value={settings.punch.startStep / 16} aria-label="Début punch en mesures"
                onChange={(e) => editSettings(track.id, 'punch', (s) => ({ ...s, punch: { ...s.punch, startStep: Math.max(0, +e.target.value * 16) } }))} />
            </label>
            <label className="small">à
              <input className="input" type="number" min={1} step={1} style={{ width: 64 }}
                value={settings.punch.endStep / 16} aria-label="Fin punch en mesures"
                onChange={(e) => editSettings(track.id, 'punch', (s) => ({ ...s, punch: { ...s.punch, endStep: Math.max(16, +e.target.value * 16) } }))} />
            </label>
            <span className="small muted">mesures</span>
          </div>
          {settings.align && (
            <div className="row wrap" role="status">
              <span className="small">{settings.align.reason} (confiance {Math.round(settings.align.confidence * 100)} %)</span>
              <button className="btn small accent" onClick={applyAlign}>Appliquer</button>
              <button className="btn small" onClick={() => editSettings(track.id, 'align', (s) => ({ ...s, align: undefined }))}>Non merci</button>
            </div>
          )}
          <details>
            <summary>Réglages voix (déjà automatiques, touchables)</summary>
            <div className="col" style={{ gap: 6, marginTop: 8 }}>
              <Range label="Denoise" value={settings.denoise} min={0} max={1} fmt={(v) => `${Math.round(v * 100)} %`}
                onChange={(v) => editSettings(track.id, 'denoise', (s) => ({ ...s, denoise: v }))} />
              <Range label="De-esser" value={settings.deesser} min={0} max={1} fmt={(v) => `${Math.round(v * 100)} %`}
                onChange={(v) => editSettings(track.id, 'deesser', (s) => ({ ...s, deesser: v }))} />
              <Range label="Correction gamme" value={settings.pitchCorrect.strength} min={0} max={1} fmt={(v) => `${Math.round(v * 100)} %`}
                onChange={(v) => editSettings(track.id, 'pitch', (s) => ({ ...s, pitchCorrect: { ...s.pitchCorrect, enabled: v > 0, strength: v } }))} />
              <Range label="Vitesse correction" value={settings.pitchCorrect.retuneMs} min={10} max={400} step={5} fmt={(v) => `${Math.round(v)} ms`}
                onChange={(v) => editSettings(track.id, 'retune', (s) => ({ ...s, pitchCorrect: { ...s.pitchCorrect, retuneMs: v } }))} />
              <Range label="Harmonie tierce" value={settings.harmonies.third} min={0} max={0.8} fmt={(v) => `${Math.round(v * 100)} %`}
                onChange={(v) => editSettings(track.id, 'h3', (s) => ({ ...s, harmonies: { ...s.harmonies, third: v } }))} />
              <Range label="Harmonie quinte" value={settings.harmonies.fifth} min={0} max={0.8} fmt={(v) => `${Math.round(v * 100)} %`}
                onChange={(v) => editSettings(track.id, 'h5', (s) => ({ ...s, harmonies: { ...s.harmonies, fifth: v } }))} />
              <Range label="Harmonie octave" value={settings.harmonies.octave} min={0} max={0.8} fmt={(v) => `${Math.round(v * 100)} %`}
                onChange={(v) => editSettings(track.id, 'h8', (s) => ({ ...s, harmonies: { ...s.harmonies, octave: v } }))} />
              <Range label="Vocoder maison" value={settings.vocoder.mix} min={0} max={1} fmt={(v) => `${Math.round(v * 100)} %`}
                onChange={(v) => editSettings(track.id, 'voc', (s) => ({ ...s, vocoder: { ...s.vocoder, enabled: v > 0, mix: v } }))} />
              <Range label="Gain entrée" value={settings.inputGainDb} min={-24} max={24} step={0.5} fmt={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
                onChange={(v) => editSettings(track.id, 'gain', (s) => ({ ...s, inputGainDb: v }))} />
              <div className="row wrap">
                <button className={`chip ${settings.autoLevel ? 'on' : ''}`} aria-pressed={settings.autoLevel}
                  onClick={() => editSettings(track.id, 'level', (s) => ({ ...s, autoLevel: !s.autoLevel }))}>Niveau auto</button>
                <button className={`chip ${settings.pitchCorrect.enabled ? 'on' : ''}`} aria-pressed={settings.pitchCorrect.enabled}
                  onClick={() => editSettings(track.id, 'pitchon', (s) => ({ ...s, pitchCorrect: { ...s.pitchCorrect, enabled: !s.pitchCorrect.enabled } }))}>Correction active</button>
              </div>
            </div>
          </details>
          <h3 className="h3">Clips ({settings.clips.length})</h3>
          {settings.clips.length === 0 && <div className="empty small">Aucun clip : enregistre ou importe, il se pose tout seul sur la timeline.</div>}
          {settings.clips.map((clip) => (
            <div key={clip.id} className="col" style={{ gap: 4, borderTop: '1px solid var(--line)', paddingTop: 6 }}>
              <div className="row wrap">
                <b className="small grow">{clip.name ?? samples.get(clip.sampleId)?.meta.name ?? 'Clip'}</b>
                <span className="small muted">à {bars(clip.startStep)} · {bars(clip.lenSteps)}{clip.rate && clip.rate !== 1 ? ` · tempo ×${clip.rate.toFixed(2)}` : ''}</span>
                <button className={`chip ${clip.muted ? 'on' : ''}`} aria-pressed={!!clip.muted}
                  onClick={() => editSettings(track.id, 'clipmute', (s) => ({ ...s, clips: s.clips.map((c) => c.id === clip.id ? { ...c, muted: !c.muted } : c) }))}>Muet</button>
              </div>
              <div className="row wrap">
                <button className="btn small" aria-label="Reculer le clip d’une mesure" onClick={() => editSettings(track.id, 'clipmove', (s) => ({ ...s, clips: s.clips.map((c) => c.id === clip.id ? moveClip(c, -16) : c) }))}>−1 mes.</button>
                <button className="btn small" aria-label="Avancer le clip d’une mesure" onClick={() => editSettings(track.id, 'clipmove', (s) => ({ ...s, clips: s.clips.map((c) => c.id === clip.id ? moveClip(c, 16) : c) }))}>+1 mes.</button>
                <button className="btn small" onClick={() => editSettings(track.id, 'clipsplit', (s) => {
                  const parts = splitClip(clip, clip.startStep + clip.lenSteps / 2, 1, stepSec);
                  return parts ? { ...s, clips: s.clips.flatMap((c) => c.id === clip.id ? parts : [c]) } : s;
                })}>Couper au milieu + crossfade</button>
                <button className="btn small" onClick={() => editSettings(track.id, 'cliptrim', (s) => ({ ...s, clips: s.clips.map((c) => c.id === clip.id ? trimClip(c, 1, 0, stepSec) : c) }))}>Rogner début</button>
                <button className="btn small" onClick={() => editSettings(track.id, 'cliptrim', (s) => ({ ...s, clips: s.clips.map((c) => c.id === clip.id ? trimClip(c, 0, -1, stepSec) : c) }))}>Rogner fin</button>
                <button className="btn small" onClick={() => editSettings(track.id, 'clipdup', (s) => ({ ...s, clips: [...s.clips, makeClip(clip.sampleId, clip.startStep + clip.lenSteps, clip.lenSteps, { ...clip, id: uid('clip') })] }))}>Dupliquer</button>
                <button className="btn small danger" onClick={() => editSettings(track.id, 'clipdel', (s) => ({ ...s, clips: s.clips.filter((c) => c.id !== clip.id) }))}>Jeter</button>
              </div>
              <Range label="Gain clip" value={clip.gainDb} min={-24} max={12} step={0.5} fmt={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
                onChange={(v) => editSettings(track.id, 'clipgain', (s) => ({ ...s, clips: s.clips.map((c) => c.id === clip.id ? { ...c, gainDb: v } : c) }))} />
              <Range label="Crossfade / fondus" value={clip.crossfadeSteps ?? 0} min={0} max={8} step={0.25} fmt={(v) => `${v} pas`}
                onChange={(v) => editSettings(track.id, 'clipfade', (s) => ({ ...s, clips: s.clips.map((c) => c.id === clip.id ? { ...c, crossfadeSteps: v, fadeInSteps: Math.max(c.fadeInSteps, v), fadeOutSteps: Math.max(c.fadeOutSteps, v) } : c) }))} />
            </div>
          ))}
          <h3 className="h3">Prises / comping ({settings.takes.length})</h3>
          {settings.takes.length === 0 && <div className="empty small">Chaque enregistrement/import devient une prise notée automatiquement.</div>}
          {settings.takes.map((take) => (
            <div key={take.id} className="row wrap">
              <span className="small grow">{take.name} · à {bars(take.startStep)} · note {Math.round((take.rating ?? 0) * 100)} %</span>
              <button className="btn small" onClick={() => editSettings(track.id, 'comp', (s) => ({
                ...s,
                comp: [...s.comp.filter((r) => r.endStep <= take.startStep || r.startStep >= take.startStep + take.lenSteps),
                  { id: uid('comp'), startStep: take.startStep, endStep: take.startStep + take.lenSteps, takeId: take.id }],
              }))}>Garder cette prise ici</button>
              <button className="btn small danger" onClick={() => editSettings(track.id, 'takedel', (s) => ({
                ...s, takes: s.takes.filter((t) => t.id !== take.id), comp: s.comp.filter((r) => r.takeId !== take.id),
              }))}>Jeter</button>
            </div>
          ))}
          {settings.takes.length > 1 && (
            <div className="row wrap">
              <button className="btn small accent" onClick={() => editSettings(track.id, 'autocomp', (s) =>
                autoComp(s, settings.punch.enabled ? settings.punch.startStep : 0,
                  settings.punch.enabled ? settings.punch.endStep : Math.max(64, songSteps(project))))}>
                Comping auto (meilleure prise)
              </button>
              {settings.comp.length > 0 && (
                <button className="btn small" onClick={() => editSettings(track.id, 'compclear', (s) => ({ ...s, comp: [] }))}>
                  Effacer le comping
                </button>
              )}
            </div>
          )}
        </>
      )}
      {busy && <p className="small"><span className="spinner" /> {busy}</p>}
      {message && <p className="small" role="status">{message}</p>}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Cartes tempo / signature + automation master                        */
/* ------------------------------------------------------------------ */

export function SongMapsPanel() {
  const project = useStore((s) => s.project);
  const [param, setParam] = useState<AutoParam>('volume');
  const total = Math.max(64, songSteps(project));
  const tempoMap = project.tempoMap ?? [];
  const timeSigMap = project.timeSigMap ?? [];
  const lane = (project.masterAutomation ?? []).find((l) => l.param === param);
  const points = lane?.points ?? [];

  const writeTempo = (next: Array<{ step: number; bpm: number }>) =>
    useStore.getState().update((p) => {
      const sorted = [...next].sort((a, b) => a.step - b.step)
        .filter((x, i, arr) => i === 0 || x.step !== arr[i - 1]!.step);
      p.tempoMap = sorted.length ? sorted : undefined;
      const first = sorted.find((x) => x.step === 0);
      if (first) p.bpm = first.bpm;
    });
  const writeSig = (next: Array<{ step: number; stepsPerBar: number }>) =>
    useStore.getState().update((p) => {
      const sorted = [...next].sort((a, b) => a.step - b.step)
        .filter((x, i, arr) => i === 0 || x.step !== arr[i - 1]!.step);
      p.timeSigMap = sorted.length ? sorted : undefined;
    });
  const writeLane = (pts: Array<{ step: number; value: number }>) =>
    useStore.getState().update((p) => {
      const lanes = (p.masterAutomation ?? []).filter((l) => l.param !== param);
      if (pts.length) lanes.push({ param, points: [...pts].sort((a, b) => a.step - b.step) });
      p.masterAutomation = lanes.length ? lanes : undefined;
    });

  return (
    <section className="card col sb-card" aria-label="Tempo, signature et automation master">
      <h2 className="h3">Tempo, signature, automation master</h2>
      <p className="small muted">
        Carte tempo par paliers (lecture, export et MIDI suivent), signature en pas par mesure
        (export MIDI et repères ; les cycles monde gardent leur logique), automation master
        volume/pan/filtre sur tout le morceau.
      </p>
      <h3 className="h3">Carte tempo</h3>
      {tempoMap.length === 0 && <p className="small muted">Tempo constant : {Math.round(project.bpm)} BPM.</p>}
      {tempoMap.map((point, i) => (
        <div key={i} className="row wrap">
          <label className="small">à
            <input className="input" type="number" min={0} step={1} style={{ width: 64 }} value={point.step / 16}
              aria-label="Mesure du point tempo"
              onChange={(e) => writeTempo(tempoMap.map((x, k) => k === i ? { ...x, step: Math.max(0, +e.target.value * 16) } : x))} />
          </label>
          <label className="small">mes. →
            <input className="input" type="number" min={20} max={400} step={1} style={{ width: 72 }} value={point.bpm}
              aria-label="BPM du point tempo"
              onChange={(e) => writeTempo(tempoMap.map((x, k) => k === i ? { ...x, bpm: Math.max(20, Math.min(400, +e.target.value || 120)) } : x))} />
          </label>
          <span className="small">BPM</span>
          <button className="btn small danger" onClick={() => writeTempo(tempoMap.filter((_, k) => k !== i))}>Enlever</button>
        </div>
      ))}
      <div className="row wrap">
        <button className="btn small" onClick={() => writeTempo([...tempoMap,
          { step: tempoMap.length ? Math.min(total, (tempoMap[tempoMap.length - 1]!.step + 64)) : 0, bpm: project.bpm }])}>
          <Icon name="plus" /> Point tempo
        </button>
        {tempoMap.length > 0 && <button className="btn small" onClick={() => writeTempo([])}>Tempo constant</button>}
      </div>
      <h3 className="h3">Carte signature</h3>
      {timeSigMap.length === 0 && <p className="small muted">4/4 partout (16 pas par mesure).</p>}
      {timeSigMap.map((point, i) => (
        <div key={i} className="row wrap">
          <label className="small">à
            <input className="input" type="number" min={0} step={1} style={{ width: 64 }} value={point.step / 16}
              aria-label="Mesure du point signature"
              onChange={(e) => writeSig(timeSigMap.map((x, k) => k === i ? { ...x, step: Math.max(0, +e.target.value * 16) } : x))} />
          </label>
          <span className="small">mes. →</span>
          <select value={point.stepsPerBar} aria-label="Signature"
            onChange={(e) => writeSig(timeSigMap.map((x, k) => k === i ? { ...x, stepsPerBar: +e.target.value } : x))}>
            <option value={8}>2/4 (8 pas)</option>
            <option value={12}>3/4 (12 pas)</option>
            <option value={16}>4/4 (16 pas)</option>
            <option value={20}>5/4 (20 pas)</option>
            <option value={24}>6/8 (24 pas)</option>
            <option value={28}>7/8 (28 pas)</option>
            <option value={32}>8/4 (32 pas)</option>
          </select>
          <button className="btn small danger" onClick={() => writeSig(timeSigMap.filter((_, k) => k !== i))}>Enlever</button>
        </div>
      ))}
      <div className="row wrap">
        <button className="btn small" onClick={() => writeSig([...timeSigMap,
          { step: timeSigMap.length ? Math.min(total, timeSigMap[timeSigMap.length - 1]!.step + 64) : 0, stepsPerBar: 16 }])}>
          <Icon name="plus" /> Point signature
        </button>
        {timeSigMap.length > 0 && <button className="btn small" onClick={() => writeSig([])}>4/4 partout</button>}
      </div>
      <h3 className="h3">Automation master</h3>
      <div className="row wrap" role="group" aria-label="Paramètre master automatisé">
        {(['volume', 'pan', 'filter'] as AutoParam[]).map((p) => (
          <button key={p} className={`chip ${param === p ? 'on' : ''}`} aria-pressed={param === p} onClick={() => setParam(p)}>
            {AUTO_PARAMS[p].label}{(project.masterAutomation ?? []).some((l) => l.param === p && l.points.length) ? ' •' : ''}
          </button>
        ))}
        <button className="chip" onClick={() => writeLane(autoShape(param, 'fadeIn', total))}>Fondu entrant</button>
        <button className="chip" onClick={() => writeLane(autoShape(param, 'fadeOut', total))}>Fondu sortant</button>
        <button className="chip" onClick={() => writeLane(autoShape(param, param === 'pan' ? 'swing' : 'dip', total))}>
          {param === 'pan' ? 'Balance' : 'Creux'}
        </button>
        {points.length > 0 && <button className="chip" onClick={() => writeLane([])}>Effacer</button>}
      </div>
      {points.map((point, i) => (
        <div key={i} className="row wrap">
          <label className="small">à
            <input className="input" type="number" min={0} step={0.25} style={{ width: 72 }} value={point.step / 16}
              aria-label="Mesure du point automation"
              onChange={(e) => writeLane(points.map((x, k) => k === i ? { ...x, step: Math.max(0, +e.target.value * 16) } : x))} />
          </label>
          <span className="small">mes.</span>
          <Range label={AUTO_PARAMS[param].label} value={point.value} min={0} max={1}
            fmt={(v) => `${Math.round(v * 100)} %`}
            onChange={(v) => writeLane(points.map((x, k) => k === i ? { ...x, value: v } : x))} />
          <button className="btn small danger" onClick={() => writeLane(points.filter((_, k) => k !== i))}>Enlever</button>
        </div>
      ))}
      <div className="row wrap">
        <button className="btn small" onClick={() => writeLane([...points,
          { step: points.length ? Math.min(total, points[points.length - 1]!.step + 64) : 0, value: AUTO_PARAMS[param].neutral }])}>
          <Icon name="plus" /> Point
        </button>
        <span className="small muted">Points éditables au clavier/boutons, formes prêtes en un toucher.</span>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Routage mix : bus, envois, sidechain, inserts, gel                  */
/* ------------------------------------------------------------------ */

export function RoutingPanel() {
  const project = useStore((s) => s.project);
  const selectedId = useStore((s) => s.selectedTrackId);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const buses = project.buses ?? [];
  const track = project.tracks.find((t) => t.id === selectedId) ?? project.tracks[0];
  const issues = validateRouting(project);

  const createDefaults = () => {
    useStore.getState().update((p) => {
      p.buses = defaultBuses();
      for (const t of p.tracks) {
        if (!t.routing?.outputId) t.routing = { ...t.routing, outputId: autoGroupForRole(t.role) };
      }
    });
    setMessage('Groupes Batterie / Musique / Voix + aux Écho créés, pistes assignées automatiquement par rôle.');
  };

  const addBus = (kind: 'group' | 'aux') => {
    const base = defaultBuses()[0]!;
    const bus: MixBus = {
      id: uid('bus'), name: kind === 'group' ? `Groupe ${buses.length + 1}` : `Aux ${buses.length + 1}`,
      kind, color: kind === 'group' ? '#8c9eff' : '#64ffda', mixer: { ...base.mixer },
    };
    useStore.getState().update((p) => { p.buses = [...(p.buses ?? []), bus]; });
  };

  const editBus = (id: string, key: string, fn: (b: MixBus) => void) =>
    useStore.getState().update((p) => {
      const b = (p.buses ?? []).find((x) => x.id === id);
      if (b) fn(b as MixBus);
    }, { coalesce: `bus:${id}:${key}` });

  const deleteBus = (id: string) =>
    useStore.getState().update((p) => {
      p.buses = (p.buses ?? []).filter((b) => b.id !== id);
      const clean = (routing: Track['routing']) => routing ? {
        ...routing,
        outputId: routing.outputId === id ? 'master' : routing.outputId,
        sends: (routing.sends ?? []).filter((s) => s.busId !== id),
      } : routing;
      for (const t of p.tracks) t.routing = clean(t.routing);
      for (const b of p.buses) b.routing = clean(b.routing);
    });

  const outputOptions = (fromId: string) => (
    <>
      <option value="master">Master</option>
      {buses.filter((b) => b.id !== fromId && !wouldCycle(project, fromId, b.id))
        .map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
    </>
  );

  const freeze = async () => {
    if (!track) return;
    setBusy(track.frozen ? 'Dégel…' : 'Gel de la piste (rendu local)…');
    try {
      if (track.frozen) {
        unfreezeTrack(track.id);
        setMessage(`« ${track.name} » dégelée : notes/clips d’origine restaurés intacts.`);
      } else {
        await freezeTrack(track.id);
        useStore.getState().bumpSamples();
        setMessage(`« ${track.name} » gelée : le rendu figé joue à la place, dégel possible sans perte.`);
      }
    } catch (e) {
      setMessage((e as Error).message);
    } finally { setBusy(''); }
  };

  return (
    <section className="card col sb-card" aria-label="Routage du mix">
      <div className="row wrap">
        <h2 className="h3 grow">Routage : groupes, aux, envois, sidechain</h2>
        {buses.length === 0 && (
          <button className="btn small accent" onClick={createDefaults}><Icon name="wand" /> Groupes auto</button>
        )}
        <button className="btn small" onClick={() => addBus('group')}><Icon name="plus" /> Groupe</button>
        <button className="btn small" onClick={() => addBus('aux')}><Icon name="plus" /> Aux</button>
      </div>
      <p className="small muted">
        Sorties vers groupe ou master, envois multiples pré/post-fader, sidechain depuis la piste
        de ton choix, inserts avant/après fader, gel réversible. Un routage invalide retombe sur
        le master, jamais de silence.
      </p>
      {issues.length > 0 && (
        <ul className="small" role="alert" style={{ margin: 0, paddingLeft: 18 }}>
          {issues.map((issue, i) => <li key={i}>{issue.message}</li>)}
        </ul>
      )}
      {buses.map((bus) => (
        <div key={bus.id} className="col" style={{ gap: 4, borderTop: '1px solid var(--line)', paddingTop: 6 }}>
          <div className="row wrap">
            <span className="dot" style={{ background: bus.color }} />
            <input className="input grow" value={bus.name} aria-label="Nom du bus"
              onChange={(e) => editBus(bus.id, 'name', (b) => { b.name = e.target.value; })} />
            <span className="small muted">{bus.kind === 'group' ? 'groupe' : 'aux'}</span>
            <label className="small">→
              <select value={bus.routing?.outputId ?? 'master'} aria-label={`Sortie de ${bus.name}`}
                onChange={(e) => editBus(bus.id, 'out', (b) => { b.routing = { ...b.routing, outputId: e.target.value }; })}>
                {outputOptions(bus.id)}
              </select>
            </label>
            <button className={`chip ${bus.mixer.mute ? 'on' : ''}`} aria-pressed={bus.mixer.mute}
              onClick={() => editBus(bus.id, 'mute', (b) => { b.mixer.mute = !b.mixer.mute; })}>Muet</button>
            <button className={`chip ${bus.mixer.solo ? 'on' : ''}`} aria-pressed={bus.mixer.solo}
              onClick={() => editBus(bus.id, 'solo', (b) => { b.mixer.solo = !b.mixer.solo; })}>Solo</button>
            <button className="btn small danger" onClick={() => deleteBus(bus.id)}>Supprimer</button>
          </div>
          <Range label={`Volume ${bus.name}`} value={bus.mixer.volume} min={-40} max={6} step={0.5}
            fmt={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
            onChange={(v) => editBus(bus.id, 'vol', (b) => { b.mixer.volume = v; })} />
          <Range label={`Pan ${bus.name}`} value={bus.mixer.pan} min={-1} max={1}
            fmt={(v) => (Math.abs(v) < 0.03 ? 'centre' : `${v < 0 ? 'G' : 'D'} ${Math.round(Math.abs(v) * 100)} %`)}
            onChange={(v) => editBus(bus.id, 'pan', (b) => { b.mixer.pan = v; })} />
        </div>
      ))}
      {track && (
        <div className="col" style={{ gap: 6, borderTop: '1px solid var(--line)', paddingTop: 8 }}>
          <h3 className="h3">Piste sélectionnée : {track.name}</h3>
          <div className="row wrap">
            <label className="small">Sortie →
              <select value={track.routing?.outputId ?? 'master'} aria-label={`Sortie de ${track.name}`}
                onChange={(e) => editTrack(track.id, 'out', (t) => { t.routing = { ...t.routing, outputId: e.target.value }; })}>
                {outputOptions(track.id)}
              </select>
            </label>
            <label className="small">Sidechain depuis
              <select value={track.routing?.sidechainSourceId ?? ''} aria-label="Source sidechain"
                onChange={(e) => editTrack(track.id, 'sc', (t) => {
                  t.routing = { ...t.routing, sidechainSourceId: e.target.value || undefined, sidechainAmount: t.routing?.sidechainAmount ?? 0.5 };
                })}>
                <option value="">Auto (kick historique)</option>
                {project.tracks.filter((t) => t.id !== track.id).map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </label>
            <button className="btn small" disabled={!!busy} onClick={() => void freeze()}>
              {track.frozen ? 'Dégeler la piste' : 'Geler / bounce la piste'}
            </button>
          </div>
          {track.routing?.sidechainSourceId && (
            <Range label="Profondeur sidechain" value={track.routing.sidechainAmount ?? 0.5} min={0} max={1}
              fmt={(v) => `${Math.round(v * 100)} %`}
              onChange={(v) => editTrack(track.id, 'scamt', (t) => { t.routing = { ...t.routing, sidechainAmount: v }; })} />
          )}
          {buses.length > 0 && <h3 className="h3">Envois</h3>}
          {buses.map((bus) => {
            const send = (track.routing?.sends ?? []).find((s) => s.busId === bus.id);
            return (
              <div key={bus.id} className="row wrap">
                <button className={`chip ${send ? 'on' : ''}`} aria-pressed={!!send}
                  onClick={() => editTrack(track.id, 'send', (t) => {
                    const sends = (t.routing?.sends ?? []).filter((s) => s.busId !== bus.id);
                    if (!send) sends.push({ busId: bus.id, level: 0.35, preFader: false });
                    t.routing = { ...t.routing, sends };
                  })}>
                  → {bus.name}
                </button>
                {send && (
                  <>
                    <Range label={`Niveau envoi ${bus.name}`} value={send.level} min={0} max={1.5}
                      fmt={(v) => `${Math.round(v * 100)} %`}
                      onChange={(v) => editTrack(track.id, 'sendlevel', (t) => {
                        t.routing = { ...t.routing, sends: (t.routing?.sends ?? []).map((s) => s.busId === bus.id ? { ...s, level: v } : s) };
                      })} />
                    <button className={`chip ${send.preFader ? 'on' : ''}`} aria-pressed={send.preFader}
                      onClick={() => editTrack(track.id, 'sendpre', (t) => {
                        t.routing = { ...t.routing, sends: (t.routing?.sends ?? []).map((s) => s.busId === bus.id ? { ...s, preFader: !s.preFader } : s) };
                      })}>
                      {send.preFader ? 'Pré-fader' : 'Post-fader'}
                    </button>
                  </>
                )}
              </div>
            );
          })}
          {(track.plugins ?? []).length > 0 && <h3 className="h3">Inserts pré / post-fader</h3>}
          {(track.plugins ?? []).map((plugin, i) => (
            <div key={`${plugin.pluginId}-${i}`} className="row wrap">
              <span className="small grow">{plugin.pluginId}{plugin.bypass ? ' (bypass)' : ''}</span>
              <button className={`chip ${(plugin.position ?? 'pre') === 'pre' ? 'on' : ''}`}
                aria-pressed={(plugin.position ?? 'pre') === 'pre'}
                onClick={() => editTrack(track.id, 'insertpos', (t) => {
                  t.plugins = (t.plugins ?? []).map((p, k) => k === i ? { ...p, position: 'pre' as const } : p);
                })}>Pré-fader</button>
              <button className={`chip ${plugin.position === 'post' ? 'on' : ''}`}
                aria-pressed={plugin.position === 'post'}
                onClick={() => editTrack(track.id, 'insertpos', (t) => {
                  t.plugins = (t.plugins ?? []).map((p, k) => k === i ? { ...p, position: 'post' as const } : p);
                })}>Post-fader</button>
            </div>
          ))}
        </div>
      )}
      {busy && <p className="small"><span className="spinner" /> {busy}</p>}
      {message && <p className="small" role="status">{message}</p>}
    </section>
  );
}

export type { Project };
