// Panneaux branchés LivePad / JamRoom / PromoClipLab / VisualLab
// (vague infinité, lot modules) : les moteurs purs vivent dans
// core/live-engines, ici on joue, on rend et on exporte pour de vrai.
// Automatique partout : scènes et plan promo décidés seuls depuis le
// projet ouvert, Lorenzo écoute/regarde, garde, retouche ou jette.
// Chunk paresseux (chargé depuis PhaseModules), mobile + PC.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore as useBeatStore } from '../../state/store';
import type { Project } from '../../core/types';
import { playDemo, playMidi } from '../core/audio';
import {
  analyzeGroove, buildScenes, drawVisualScore, jamResponse, jamToMidiNotes,
  promoClipPlan, quantizeTake, sceneToMidiNotes, sceneTransition, takeToMidiNotes,
  visualScore, type JamResponse, type LiveScene, type PadHit,
  type PromoClipFormat, type QuantizedTake,
} from '../core/live-engines';
import { encodeMidi, humanize } from '../core/phase';
import type { DemoRecipe } from '../core/types';
import { downloadFile } from './shared';

type SaveData = (data: Record<string, unknown>, title: string, notes?: string) => void;

const RECIPES: DemoRecipe[] = ['kick', 'snare', 'hat', 'clap', 'bass', 'pad', 'arp', 'pluck'];

/** Horloge des frappes, hors render (pureté React). */
const nowMs = (): number => performance.now();

/** Animation seulement si l'utilisateur ne demande pas de la réduire. */
const reducedMotion = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Grille de départ = batterie réelle du pattern hook du projet ouvert. */
function gridFromProject(project: Project): boolean[] {
  const pattern = project.patterns.find((p) => p.part === 'hook' || p.part === 'drop')
    ?? project.patterns[0];
  const steps = Array.from({ length: 16 }, () => false);
  if (!pattern) return steps.map((_, i) => i % 4 === 0);
  const drumIds = new Set(project.tracks.filter((t) => t.kind === 'drum').map((t) => t.id));
  for (const [trackId, notes] of Object.entries(pattern.notes)) {
    if (!drumIds.has(trackId)) continue;
    for (const n of notes) steps[((Math.round(n.step) % 16) + 16) % 16] = true;
  }
  return steps.some(Boolean) ? steps : steps.map((_, i) => i % 4 === 0);
}

function PadGrid({ steps, playingStep = -1, label, onTap }: {
  steps: boolean[]; playingStep?: number; label: string; onTap: (i: number) => void;
}) {
  return (
    <div className="pad-grid" role="group" aria-label={label}>
      {steps.map((on, i) => (
        <button key={i} type="button"
          className={`pad${on ? ' on' : ''}${playingStep === i ? ' playing' : ''}`}
          aria-pressed={on} aria-label={`Pad ${i + 1} ${RECIPES[i % RECIPES.length]}`}
          onClick={() => onTap(i)}>
          {i + 1}<small>{RECIPES[i % RECIPES.length]}</small>
        </button>
      ))}
    </div>
  );
}

function downloadMidi(notes: ReturnType<typeof sceneToMidiNotes>, bpm: number, name: string) {
  downloadFile(name, new Blob([encodeMidi(humanize(notes), bpm) as BlobPart], { type: 'audio/midi' }), 'audio/midi');
}

// ------------------------------------------------------------------ LivePad

export function LivePadPanel({ saveData }: { saveData: SaveData }) {
  const project = useBeatStore((s) => s.project);
  const [bpm, setBpm] = useState(() => Math.round(project.bpm) || 120);
  const [baseSteps, setBaseSteps] = useState<boolean[]>(() => gridFromProject(project));
  const [seed, setSeed] = useState(1);
  const scenes = useMemo(() => buildScenes(baseSteps, seed), [baseSteps, seed]);
  const [sceneId, setSceneId] = useState<LiveScene['id']>('A');
  const scene = scenes.find((s) => s.id === sceneId) ?? scenes[0]!;
  const [playingStep, setPlayingStep] = useState(-1);
  const [recording, setRecording] = useState(false);
  const [strength, setStrength] = useState(1);
  const [take, setTake] = useState<QuantizedTake | null>(null);
  const [msg, setMsg] = useState('');
  const timerRef = useRef<number | null>(null);
  const stepRef = useRef(0);
  const sceneRef = useRef(scene);
  useEffect(() => { sceneRef.current = scene; }, [scene]);
  const hitsRef = useRef<PadHit[]>([]);
  const recStartRef = useRef(0);
  const groove = analyzeGroove(baseSteps);

  const stopLoop = () => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
    setPlayingStep(-1);
  };
  useEffect(() => stopLoop, []);

  const tickRef = useRef(() => {
    const step = stepRef.current % 16;
    const current = sceneRef.current;
    if (current.steps[step]) playDemo(RECIPES[step % RECIPES.length]!);
    setPlayingStep(step);
    stepRef.current++;
  });
  const startLoop = () => {
    stopLoop();
    stepRef.current = 0;
    tickRef.current();
    timerRef.current = window.setInterval(tickRef.current, 60000 / bpm / 4);
  };
  // BPM touché pendant la boucle : le tempo entendu suit le chiffre affiché.
  useEffect(() => {
    if (timerRef.current === null) return;
    window.clearInterval(timerRef.current);
    timerRef.current = window.setInterval(tickRef.current, 60000 / bpm / 4);
  }, [bpm]);

  const switchScene = (next: LiveScene) => {
    if (playingStep >= 0 && next.id !== sceneId) {
      setMsg(sceneTransition(scene, next, playingStep).label);
    }
    setSceneId(next.id);
  };

  const tapPad = (i: number) => {
    playDemo(RECIPES[i % RECIPES.length]!);
    if (recording) {
      hitsRef.current.push({ pad: i, atMs: nowMs() - recStartRef.current });
      setMsg(`Prise en cours : ${hitsRef.current.length} frappe(s) capturée(s)…`);
      return;
    }
    setBaseSteps(baseSteps.map((v, j) => (j === i ? !v : v)));
    if (sceneId !== 'A') setMsg(`Grille A retouchée au pad ${i + 1} : la scène ${sceneId} vient de se régénérer depuis elle.`);
  };

  const toggleRecord = () => {
    if (!recording) {
      hitsRef.current = [];
      recStartRef.current = nowMs();
      setRecording(true);
      setMsg('Enregistrement de la prise : joue les pads, la quantification se fera toute seule à l’arrêt.');
      return;
    }
    setRecording(false);
    const quantized = quantizeTake(hitsRef.current, bpm, 1, strength);
    setTake(quantized);
    setMsg(quantized.hitsKept
      ? `Prise quantifiée : ${quantized.hitsKept} note(s) gardée(s) sur ${quantized.hitsReceived} frappe(s), écart moyen mesuré ${quantized.meanDeviationMs} ms avant quantification.`
      : 'Aucune frappe capturée : relance l’enregistrement et joue les pads.');
  };

  const takeTimersRef = useRef<number[]>([]);
  useEffect(() => () => { takeTimersRef.current.forEach((t) => window.clearTimeout(t)); }, []);
  const playTake = () => {
    if (!take) return;
    takeTimersRef.current.forEach((t) => window.clearTimeout(t));
    const stepMs = 60000 / bpm / 4;
    takeTimersRef.current = take.notes.map((n) =>
      window.setTimeout(() => playDemo(RECIPES[n.pad % RECIPES.length]!), n.step * stepMs));
  };

  return <>
    <p className="notice">
      Scènes construites automatiquement depuis la batterie de « {project.name} » ({bpm} BPM).
      {` ${groove.verdict}`} Touche un pad pour jouer et retoucher la grille A ; B/C/D se régénèrent toutes seules.
    </p>
    <div className="toolbar">
      <label>BPM<input type="number" min={40} max={240} value={bpm}
        onChange={(e) => setBpm(Math.max(40, Math.min(240, Number(e.target.value) || 120)))} /></label>
      <span className="muted">Swing de scène : {scene.swing} % · densité {Math.round(groove.density * 100)} %</span>
    </div>
    <div className="card-actions" role="group" aria-label="Scènes LivePad">
      {scenes.map((s) => (
        <button key={s.id} type="button" className={`btn${s.id === sceneId ? ' primary' : ''}`}
          aria-pressed={s.id === sceneId} onClick={() => switchScene(s)}>
          {s.id} · {s.role}
        </button>
      ))}
      <button type="button" className="btn" onClick={() => { setSeed((v) => v + 1); setMsg('Nouvelles variations B/C/D générées depuis ta grille.'); }}>
        ↻ Autres variations
      </button>
    </div>
    <PadGrid steps={scene.steps} playingStep={playingStep} label="Pads LivePad" onTap={tapPad} />
    <div className="card-actions">
      {playingStep < 0
        ? <button type="button" className="btn primary" onClick={startLoop}>▶ Jouer la scène {sceneId} en boucle</button>
        : <button type="button" className="btn" onClick={stopLoop}>■ Arrêter la boucle</button>}
      <button type="button" className={`btn${recording ? ' primary' : ''}`} aria-pressed={recording} onClick={toggleRecord}>
        {recording ? '■ Arrêter et quantifier la prise' : '● Enregistrer une prise aux pads'}
      </button>
      <label>Quantification {Math.round(strength * 100)} %
        <input type="range" min={0} max={1} step={0.05} value={strength}
          aria-label="Force de quantification" onChange={(e) => setStrength(Number(e.target.value))} />
      </label>
      {take && take.hitsKept > 0 && <>
        <button type="button" className="btn" onClick={playTake}>▶ Écouter la prise</button>
        <button type="button" className="btn" onClick={() => downloadMidi(takeToMidiNotes(take), bpm, 'livepad-prise.mid')}>
          Exporter la prise (MIDI)
        </button>
      </>}
      <button type="button" className="btn" onClick={() => downloadMidi(sceneToMidiNotes(scene), bpm, `livepad-scene-${sceneId}.mid`)}>
        Exporter la scène (MIDI)
      </button>
      <button type="button" className="btn primary" onClick={() => {
        saveData({
          kind: 'livepad-scenes', bpm, baseSteps,
          scenes: scenes.map((s) => ({ id: s.id, role: s.role, steps: s.steps, swing: s.swing })),
          ...(take ? { take } : {}),
          project: project.name,
        }, `LivePad ${bpm} BPM — 4 scènes${take ? ' + prise' : ''}`,
        `Scènes dérivées de la grille réelle. ${groove.verdict}`);
        setMsg('Scènes (et prise) enregistrées et interconnectées ✓');
      }}>Garder les scènes</button>
    </div>
    <p className="muted">Performance locale sur cet appareil ; contrôle distant du PC = transport LAN à valider sur Xiaomi, rien n’est simulé.</p>
    {msg && <p role="status" className="sent-note">{msg}</p>}
  </>;
}

// ------------------------------------------------------------------ JamRoom

export function JamRoomPanel({ saveData }: { saveData: SaveData }) {
  const project = useBeatStore((s) => s.project);
  const [steps, setSteps] = useState<boolean[]>(() => gridFromProject(project));
  const [round, setRound] = useState(1);
  const [response, setResponse] = useState<JamResponse | null>(null);
  const [msg, setMsg] = useState('');
  const bpm = Math.round(project.bpm) || 120;

  const jamTimersRef = useRef<number[]>([]);
  useEffect(() => () => { jamTimersRef.current.forEach((t) => window.clearTimeout(t)); }, []);
  const playResponse = (resp: JamResponse) => {
    jamTimersRef.current.forEach((t) => window.clearTimeout(t));
    jamTimersRef.current = [];
    const stepSec = 60 / resp.bpm / 4;
    steps.forEach((on, i) => {
      if (on) jamTimersRef.current.push(window.setTimeout(() => playDemo(RECIPES[i % RECIPES.length]!), i * stepSec * 1000));
    });
    for (const d of resp.drums) {
      jamTimersRef.current.push(window.setTimeout(() => playDemo(d.recipe), d.step * stepSec * 1000));
    }
    for (const n of resp.bass) playMidi(n.pitch, n.step * stepSec, Math.max(0.2, n.len * stepSec));
    for (const n of resp.melody) playMidi(n.pitch, n.step * stepSec, Math.max(0.2, n.len * stepSec));
  };

  const askAgents = (nextRound: number) => {
    const resp = jamResponse({
      userSteps: steps, bpm, key: project.key, round: nextRound, bars: 2,
      seed: project.id.length * 131 + nextRound,
    });
    setResponse(resp);
    setRound(nextRound);
    playResponse(resp);
    setMsg(resp.explanation);
  };

  return <>
    <p className="notice">
      Ta grille ci-dessous, les agents répondent dans la tonalité de « {project.name} »
      ({bpm} BPM) : basse sur la progression, mélodie en gamme dans tes respirations,
      batterie complémentaire. Chaque round monte en densité.
    </p>
    {!steps.some(Boolean) && <p className="muted">Ta grille est vide : touche des pads pour poser ton rythme, ou lance quand même — les agents partiront de zéro et te le diront.</p>}
    <PadGrid steps={steps} label="Ta grille de jam" onTap={(i) => {
      playDemo(RECIPES[i % RECIPES.length]!);
      setSteps(steps.map((v, j) => (j === i ? !v : v)));
    }} />
    <div className="card-actions">
      <button type="button" className="btn primary" onClick={() => askAgents(response ? round + 1 : 1)}>
        {response ? `🎸 Round ${round + 1} : les agents répondent plus dense` : '🎸 Les agents répondent'}
      </button>
      {response && <>
        <button type="button" className="btn" onClick={() => playResponse(response)}>▶ Réécouter le round {round}</button>
        <button type="button" className="btn" onClick={() => downloadMidi(jamToMidiNotes(response), bpm, `jamroom-round-${round}.mid`)}>
          Exporter la réponse (MIDI)
        </button>
        <button type="button" className="btn primary" onClick={() => {
          saveData({
            kind: 'jam-session', bpm, userSteps: steps, round,
            chords: response.chords, bass: response.bass, melody: response.melody,
            drums: response.drums, density: response.density, project: project.name,
          }, `JamRoom round ${round} — ${response.chords.join(' → ')}`, response.explanation);
          setMsg('Session enregistrée : grille, réponse des agents et progression consignées ✓');
        }}>Garder la session</button>
        <button type="button" className="btn" onClick={() => { setResponse(null); setRound(1); setMsg('Jam remise à zéro : ta grille reste, les agents repartiront du round 1.'); }}>
          Recommencer la jam
        </button>
      </>}
    </div>
    <p className="muted">Improvisation locale générée en direct (pas un enregistrement) ; jam multi-appareils = transport LAN à valider, non simulée.</p>
    {msg && <p role="status" className="sent-note">{msg}</p>}
  </>;
}

// --------------------------------------------------------------- PromoClipLab

export function PromoClipPanel({ saveData }: { saveData: SaveData }) {
  const project = useBeatStore((s) => s.project);
  const [format, setFormat] = useState<PromoClipFormat>('vertical');
  const [duration, setDuration] = useState(15);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const plan = useMemo(() => promoClipPlan(project, format, duration), [project, format, duration]);
  const score = useMemo(() => visualScore(project), [project]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    if (reducedMotion()) { drawVisualScore(ctx, canvas.width, canvas.height, score, 0.5); return; }
    let raf = 0;
    const started = performance.now();
    const draw = () => {
      const t = ((performance.now() - started) / 1000 % plan.durationSec) / plan.durationSec;
      drawVisualScore(ctx, canvas.width, canvas.height, score, t);
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [score, plan.durationSec, format]);

  /** Rendu réel de l'extrait (pattern du hook bouclé jusqu'à la durée). */
  const renderExcerpt = async () => {
    const { renderProject } = await import('../../audio/engine/render');
    const { samples } = await import('../../audio/samples');
    const barSec = (60 / Math.max(40, project.bpm)) * 4;
    const loops = Math.max(1, Math.ceil(plan.durationSec / barSec));
    const audio = await renderProject(project, {
      mode: 'pattern', patternId: plan.excerpt.patternId, loops, tail: 0.3,
      sampleRate: 44100, samples,
    });
    const maxSamples = Math.round(plan.durationSec * audio.sampleRate);
    return {
      sampleRate: audio.sampleRate,
      channels: audio.channels.map((ch) => ch.slice(0, maxSamples)),
    };
  };

  const exportGif = async () => {
    setBusy('Rendu de l’extrait + encodage GIF…');
    try {
      const audio = await renderExcerpt();
      const { buildPromoGifFormat } = await import('../../release/promo');
      const gif = buildPromoGifFormat(audio, {
        title: plan.title, artist: 'Lorenzo', genre: project.genre,
        bpm: Math.round(project.bpm),
      }, format, { size: 360, fps: 10, durationSec: Math.min(15, plan.durationSec) });
      downloadFile(`promo-${format}.gif`, new Blob([gif as BlobPart], { type: 'image/gif' }), 'image/gif');
      setMsg(`GIF promo ${format} exporté : ${Math.min(15, plan.durationSec)} s animées${plan.durationSec > 15 ? ` (plafond GIF, ton plan fait ${plan.durationSec} s)` : ''}, sans audio — le WebM ci-dessous porte le son et la durée pleine.`);
    } catch (e) {
      setMsg(`GIF impossible : ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(''); }
  };

  const exportWebm = async () => {
    setBusy('Rendu de l’extrait + enregistrement WebM avec audio…');
    try {
      const audio = await renderExcerpt();
      const { recordPromoWebm, promoWebmSupported } = await import('../../release/promo');
      if (!promoWebmSupported()) {
        setMsg('WebM non supporté sur cet appareil (captureStream/MediaRecorder absent) : le GIF reste la sortie promo, dit franchement.');
        return;
      }
      const ac = new AudioContext();
      const buffer = ac.createBuffer(audio.channels.length, audio.channels[0]!.length, audio.sampleRate);
      audio.channels.forEach((ch, i) => buffer.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
      const source = ac.createBufferSource();
      source.buffer = buffer;
      const dest = ac.createMediaStreamDestination();
      source.connect(dest);
      const recording = recordPromoWebm({
        audio, audioStream: dest.stream, durationSec: plan.durationSec, size: 720, format,
        meta: { title: plan.title, artist: 'Lorenzo', genre: project.genre, bpm: Math.round(project.bpm) },
      });
      source.start();
      const blob = await recording;
      void ac.close();
      downloadFile(`promo-${format}.webm`, blob, 'video/webm');
      setMsg(`WebM promo ${format} exporté avec l’audio de l’extrait ${plan.excerpt.sectionName} (${plan.durationSec} s, ${dims.w}×${dims.h} ramené au côté court 720).`);
    } catch (e) {
      setMsg(`WebM impossible : ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(''); }
  };

  const dims = format === 'vertical' ? { w: 540, h: 960 } : format === 'wide' ? { w: 960, h: 540 } : { w: 720, h: 720 };
  return <>
    <p className="notice">
      Clip décidé depuis « {project.name} » : {plan.excerpt.reason} {plan.subtitle}.
    </p>
    <div className="card-actions" role="group" aria-label="Format du clip">
      {([['vertical', '9:16 vertical'], ['square', '1:1 carré'], ['wide', '16:9 horizontal']] as const).map(([f, label]) => (
        <button key={f} type="button" className={`btn${format === f ? ' primary' : ''}`}
          aria-pressed={format === f} onClick={() => setFormat(f)}>{label}</button>
      ))}
      {[7, 15, 30].map((d) => (
        <button key={d} type="button" className={`btn${duration === d ? ' primary' : ''}`}
          aria-pressed={duration === d} onClick={() => setDuration(d)}>{d} s</button>
      ))}
    </div>
    <canvas ref={canvasRef} width={dims.w} height={dims.h} role="img"
      className={`promo-canvas promo-${format}`} aria-label={`Aperçu du clip promo ${format} (${dims.w}×${dims.h})`} />
    <p className="muted">{plan.checklist.join(' · ')}</p>
    <div className="card-actions">
      <button type="button" className="btn primary" disabled={!!busy} onClick={() => void exportWebm()}>
        🎬 Exporter WebM avec audio
      </button>
      <button type="button" className="btn" disabled={!!busy} onClick={() => void exportGif()}>
        Exporter GIF animé
      </button>
      <button type="button" className="btn" onClick={() => {
        const canvas = canvasRef.current;
        if (!canvas) { setMsg('Affiche impossible : aperçu absent.'); return; }
        canvas.toBlob((b) => {
          if (b) { downloadFile('promo-poster.png', b, 'image/png'); setMsg('Affiche PNG exportée.'); }
          else setMsg('Affiche impossible sur cet appareil (encodage PNG refusé).');
        });
      }}>
        Exporter l’affiche PNG
      </button>
      <button type="button" className="btn" onClick={() => {
        if (!navigator.clipboard?.writeText) { setMsg(`Presse-papiers indisponible ici — légende à copier à la main : ${plan.caption}`); return; }
        void navigator.clipboard.writeText(plan.caption)
          .then(() => setMsg('Légende copiée : colle-la dans ton post.'))
          .catch(() => setMsg(`Copie refusée — légende à copier à la main : ${plan.caption}`));
      }}>Copier la légende</button>
      <button type="button" className="btn" onClick={() => {
        saveData({ kind: 'promo-clip-plan', ...plan }, `Clip promo ${format} ${plan.durationSec}s — ${plan.title}`,
          plan.excerpt.reason);
        setMsg('Plan de clip enregistré et interconnecté ✓');
      }}>Garder le plan</button>
    </div>
    {busy && <p role="status" className="sent-note">{busy}</p>}
    {msg && <p role="status" className="sent-note">{msg}</p>}
  </>;
}

// ---------------------------------------------------------------- VisualLab

export function VisualLabPanel({ saveData }: { saveData: SaveData }) {
  const project = useBeatStore((s) => s.project);
  const score = useMemo(() => visualScore(project), [project]);
  const [playing, setPlaying] = useState(() => !reducedMotion());
  const [msg, setMsg] = useState('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    if (!playing) { drawVisualScore(ctx, canvas.width, canvas.height, score, 0.5); return; }
    let raf = 0;
    const started = performance.now();
    const draw = () => {
      const t = ((performance.now() - started) / 1000 % 16) / 16;
      drawVisualScore(ctx, canvas.width, canvas.height, score, t);
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [score, playing]);

  const exportPng = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1080;
    const ctx = canvas.getContext('2d');
    if (!ctx) { setMsg('Canvas 2D indisponible sur cet appareil.'); return; }
    drawVisualScore(ctx, 1080, 1080, score, 0.5);
    canvas.toBlob((b) => {
      if (!b) { setMsg('Visuel PNG impossible sur cet appareil (encodage refusé), rien n’a été exporté.'); return; }
      downloadFile(`${project.name}-visuel.png`, b, 'image/png');
      setMsg('Visuel PNG 1080×1080 exporté, dérivé des sections et densités réelles.');
    });
  };

  const [recordingWebm, setRecordingWebm] = useState(false);
  const exportWebm = () => {
    if (recordingWebm) return;
    const canvas = canvasRef.current as (HTMLCanvasElement & {
      captureStream?: (fps: number) => MediaStream;
    }) | null;
    if (!canvas?.captureStream || typeof MediaRecorder === 'undefined') {
      setMsg('WebM non supporté sur cet appareil : le PNG reste la sortie visuelle, dit franchement.');
      return;
    }
    const wasPlaying = playing;
    setPlaying(true);
    let recorder: MediaRecorder;
    try {
      const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
        .find((m) => MediaRecorder.isTypeSupported(m));
      if (!mimeType) throw new Error('aucun codec WebM supporté');
      recorder = new MediaRecorder(canvas.captureStream(30), { mimeType });
    } catch (e) {
      setPlaying(wasPlaying);
      setMsg(`WebM non supporté sur cet appareil (${e instanceof Error ? e.message : String(e)}) : le PNG reste la sortie visuelle, dit franchement.`);
      return;
    }
    setRecordingWebm(true);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      downloadFile(`${project.name}-visuel.webm`, new Blob(chunks, { type: 'video/webm' }), 'video/webm');
      setRecordingWebm(false);
      setPlaying(wasPlaying);
      setMsg('Visuel WebM animé exporté (8 s, sans audio — pour le clip avec son, PromoClipLab).');
    };
    recorder.start();
    setMsg('Enregistrement du visuel animé (8 s)…');
    window.setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, 8000);
  };

  return <>
    <p className="notice">
      Partition visuelle de « {project.name} » : {score.sections.length} section(s),
      {' '}{score.totalNotes} notes comptées, hauteur dominante {score.dominantPitchClass},
      palette dérivée de la tonique. Hauteurs = densités réelles par section,
      rangée du bas = groove par pas.
    </p>
    {score.totalNotes === 0 && <p className="muted">Aucune note comptée pour l’instant : génère un morceau, la partition visuelle se remplira de ses sections et densités réelles.</p>}
    <canvas ref={canvasRef} width={720} height={720} role="img"
      className="promo-canvas promo-square" aria-label={`Visuel du morceau : ${score.sections.length} section(s), ${score.totalNotes} notes`} />
    <ul className="feed">
      {score.sections.map((s) => (
        <li key={s.patternId + s.name}><div className="feed-item static">
          <strong>{s.name}</strong>
          <span>{s.bars} mesure(s) · {s.notes} notes · énergie {Math.round(s.energy01 * 100)} %</span>
        </div></li>
      ))}
    </ul>
    <div className="card-actions">
      <button type="button" className="btn" aria-pressed={playing} onClick={() => setPlaying(!playing)}>
        {playing ? '■ Figer l’animation' : '▶ Animer'}
      </button>
      <button type="button" className="btn primary" onClick={exportPng}>Exporter PNG 1080</button>
      <button type="button" className="btn" disabled={recordingWebm} onClick={exportWebm}>{recordingWebm ? 'Enregistrement WebM en cours…' : 'Exporter WebM animé 8 s'}</button>
      <button type="button" className="btn" onClick={() => {
        saveData({
          kind: 'visual-score', project: project.name, totalNotes: score.totalNotes,
          dominantPitchClass: score.dominantPitchClass, baseHue: score.baseHue,
          sections: score.sections.map((s) => ({ name: s.name, bars: s.bars, notes: s.notes, energy01: s.energy01 })),
          stepDensity: score.stepDensity,
        }, `Visuel — ${project.name}`, 'Partition visuelle comptée sur les notes réelles.');
        setMsg('Partition visuelle enregistrée et interconnectée ✓');
      }}>Garder la partition</button>
    </div>
    {msg && <p role="status" className="sent-note">{msg}</p>}
  </>;
}
