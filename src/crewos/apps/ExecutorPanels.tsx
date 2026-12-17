/**
 * Panneaux exécuteurs réels des modules (vague 5) : chaque bouton
 * branche le moteur existant sur le projet BeatCrew ouvert, applique
 * via le store (undo Ctrl+Z) et consigne une fiche spécifique.
 * Aucune fausse mesure, aucun élément générique « phase 7 ».
 */
import { useEffect, useRef, useState } from 'react';
import {
  arrangementMapApply, bandmatesCounter, bassLabGenerate, careerSummary,
  chopAudio, chordForgeGenerate, computeSplits, defaultContributors,
  distributedRenderPlan, drumLabGenerate, hearingDose, LISTENING_WORLDS,
  melodyIntervals, melodyLabGenerate, mixCheckProject, originalityLocal,
  parseAudienceCsv, signatureFromProject, sliceToAudio,
  type ExecutorResult, type SplitContributor,
} from '../../integration/module-executors';
import { useStore as useBeatStore } from '../../state/store';
import { encodeWav } from '../../audio/dsp/wav';
import { audioCtx, computePeaks, playDemo } from '../core/audio';
import { putBlob } from '../core/idb';
import { useStore } from '../core/store';
import type { ModuleRecord } from '../core/types';
import { newId } from '../core/workspace';
import { downloadFile } from './shared';
import { hearingStatus, updateHearingSettings } from '../../audio/hearing-runtime';
import { hearingToday } from '../../audio/hearing';
import {
  downloadToQuarantine, searchFreeResources, type HuntedResource,
} from '../core/resourceHunter';
import { DEMO } from '../../platform';
import { requestUnifiedNavigate } from '../../unified/navigate-event';

export type SaveData = (data: Record<string, unknown>, title: string, notes?: string) => void;

function applyExecutor(result: ExecutorResult, title: string, saveData: SaveData, setMsg: (m: string) => void) {
  useBeatStore.getState().replaceProject(result.project);
  saveData(result.data, title, result.summary);
  setMsg(`${result.summary} (annulable dans le Studio : bouton Annuler ou Ctrl+Z une fois le Studio ouvert)`);
}

const GENERATORS = {
  drumlab: { label: '🥁 Kicko programme la batterie du projet', run: drumLabGenerate, title: 'Batterie générée (DrumLab)' },
  basslab: { label: '🔊 Subby écrit la basse du projet', run: bassLabGenerate, title: 'Basse générée (BassLab)' },
  melodylab: { label: '🎵 Mélo compose la mélodie du projet', run: melodyLabGenerate, title: 'Mélodie générée (MelodyLab)' },
  chordforge: { label: '🎹 Harmo écrit accords + voicings du projet', run: chordForgeGenerate, title: 'Accords générés (ChordForge)' },
} as const;

export function GenerationPanel({ kind, saveData }: { kind: keyof typeof GENERATORS; saveData: SaveData }) {
  const project = useBeatStore((s) => s.project);
  const patternId = useBeatStore((s) => s.patternId);
  const [msg, setMsg] = useState('');
  const gen = GENERATORS[kind];
  const pattern = project.patterns.find((p) => p.id === patternId) ?? project.patterns[0]!;
  return (
    <>
      <p className="notice">
        Moteur réel des agents sur « {project.name} » ({project.genre ?? 'genre non déclaré'}, {project.bpm} BPM,
        pattern « {pattern.name} »). Le résultat remplace la partie concernée du pattern, rien d’autre.
      </p>
      <div className="card-actions">
        <button type="button" className="btn primary" onClick={() => {
          const result = gen.run(useBeatStore.getState().project, { patternId });
          applyExecutor(result, gen.title, saveData, setMsg);
        }}>{gen.label}</button>
        <button type="button" className="btn" onClick={() => requestUnifiedNavigate({ beatView: 'sequencer' })}>
          Écouter dans le Studio
        </button>
      </div>
      {msg && <p role="status" className="sent-note">{msg}</p>}
    </>
  );
}

export function ArrangementPanel({ saveData }: { saveData: SaveData }) {
  const project = useBeatStore((s) => s.project);
  const [msg, setMsg] = useState('');
  const [sections, setSections] = useState<ReturnType<typeof arrangementMapApply>['sections']>([]);
  return (
    <>
      <p className="notice">
        Sections réelles du genre de « {project.name} » appliquées au projet
        ({project.patterns.length} pattern(s), {project.sections.length} section(s) actuelles).
        L’énergie affichée est la densité de notes mesurée, pas une courbe inventée.
      </p>
      <div className="card-actions">
        <button type="button" className="btn primary" onClick={() => {
          const result = arrangementMapApply(useBeatStore.getState().project);
          setSections(result.sections);
          applyExecutor(result, 'Arrangement appliqué (ArrangementMap)', saveData, setMsg);
        }}>🗺️ Archi structure le morceau</button>
        <button type="button" className="btn" onClick={() => requestUnifiedNavigate({ beatView: 'song' })}>Voir le Morceau</button>
      </div>
      {sections.length > 0 && (
        <div className="energy-row" aria-label="Énergie mesurée par section">
          {sections.map((s, i) => (
            <span key={`${s.name}-${i}`} style={{ height: `${Math.max(4, s.energy * 12)}px` }}
              title={`${s.name} · ${s.bars} mesures · densité ${s.density}`} />
          ))}
        </div>
      )}
      {sections.length > 0 && (
        <ul>{sections.map((s, i) => (
          <li key={`${s.name}-${i}`}>{s.name} — {s.bars} mesures, pattern « {s.pattern} », densité {s.density}
            {s.mutedRoles.length ? `, coupés : ${s.mutedRoles.join(', ')}` : ''}</li>
        ))}</ul>
      )}
      {msg && <p role="status" className="sent-note">{msg}</p>}
    </>
  );
}

export function MixCheckPanel({ saveData }: { saveData: SaveData }) {
  const project = useBeatStore((s) => s.project);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ReturnType<typeof mixCheckProject> | null>(null);

  const analyse = async (render: boolean) => {
    const current = useBeatStore.getState().project;
    if (!render) {
      const r = mixCheckProject(current);
      setReport(r);
      saveData({ kind: 'mixcheck-project', report: r }, `MixCheck structurel — ${current.name}`, r.findings.join(' '));
      setMsg('Analyse structurelle du projet terminée (sans rendu : aucun LUFS inventé).');
      return;
    }
    setBusy(true);
    try {
      const { renderProject, canRender } = await import('../../audio/engine/render');
      if (!canRender()) {
        setMsg('Rendu offline indisponible dans ce navigateur : analyse structurelle seulement.');
        setReport(mixCheckProject(current));
        return;
      }
      const audio = await renderProject(current, {
        mode: current.sections.length ? 'song' : 'pattern',
        patternId: useBeatStore.getState().patternId,
        loops: 2,
        onWarning: (w) => setMsg(w),
      });
      const r = mixCheckProject(current, audio);
      setReport(r);
      saveData({ kind: 'mixcheck-render', report: r }, `MixCheck rendu — ${current.name}`,
        `LUFS ${r.loudness?.lufs}, true-peak ${r.loudness?.truePeakDb} dBTP. ${r.findings.join(' ')}`);
      setMsg(`Rendu analysé : ${r.loudness?.lufs} LUFS, true-peak ${r.loudness?.truePeakDb} dBTP, LRA ${r.loudness?.lra} LU.`);
    } catch (e) {
      setMsg(`Rendu impossible : ${e instanceof Error ? e.message : String(e)} — analyse structurelle affichée.`);
      setReport(mixCheckProject(current));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p className="notice">
        Analyse du projet ouvert « {project.name} » ({project.tracks.length} pistes, {project.bpm} BPM) :
        structure toujours, LUFS/true-peak/spectre seulement sur rendu réel.
      </p>
      <div className="card-actions">
        <button type="button" className="btn primary" disabled={busy} onClick={() => void analyse(true)}>
          {busy ? 'Rendu en cours…' : '🎚️ Analyser le projet (rendu + mesures)'}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void analyse(false)}>
          Analyse structurelle rapide
        </button>
      </div>
      {report && (
        <>
          {report.loudness && (
            <p><strong>Mesuré :</strong> {report.loudness.lufs} LUFS intégrés · true-peak {report.loudness.truePeakDb} dBTP ·
              LRA {report.loudness.lra} LU{report.balance
                ? ` · sub ${report.balance.sub} % / graves ${report.balance.low} % / médiums ${report.balance.mid} % / aigus ${report.balance.high} % / air ${report.balance.air} %`
                : ''}</p>
          )}
          <ul>{report.findings.map((f) => <li key={f}>{f}</li>)}</ul>
          <ul>{report.tracks.map((t) => (
            <li key={t.name}>{t.name} ({t.role}) — {t.notes} notes, {t.volumeDb} dB, pan {t.pan},
              reverb {Math.round(t.reverb * 100)} %, delay {Math.round(t.delay * 100)} %{t.muted ? ', muette' : ''}</li>
          ))}</ul>
        </>
      )}
      {msg && <p role="status" className="sent-note">{msg}</p>}
    </>
  );
}

export function RightsPanel({ records, saveData }: { records: ModuleRecord[]; saveData: SaveData }) {
  const project = useBeatStore((s) => s.project);
  const { state } = useStore();
  const [contributors, setContributors] = useState<SplitContributor[]>(() => defaultContributors(project));
  const [amount, setAmount] = useState('');
  const [msg, setMsg] = useState('');
  const amountEur = amount.trim() === '' ? undefined : Number(amount.replace(',', '.'));
  const result = computeSplits(contributors, { amountEur });
  const sampleSources = state.samples.filter((s) => s.tags.includes('ressource-libre'));
  const patch = (i: number, p: Partial<SplitContributor>) =>
    setContributors((list) => list.map((c, j) => (j === i ? { ...c, ...p } : c)));
  return (
    <>
      <p className="notice">
        Splits réels et éditables pour « {project.name} ». Défaut honnête : Lorenzo 100 % tant
        qu’aucun collaborateur n’est déclaré — aucun « Collaborateur 30 % » fictif.
        {sampleSources.length > 0 && ` ${sampleSources.length} sample(s) de ressources libres à vérifier en clearance ci-dessous.`}
      </p>
      {contributors.map((c, i) => (
        <div className="form-row" key={i}>
          <label>Nom<input value={c.name} onChange={(e) => patch(i, { name: e.target.value })} /></label>
          <label>Rôle<input value={c.role} onChange={(e) => patch(i, { role: e.target.value })} /></label>
          <label>Part %<input type="number" min={0} max={100} step="0.01" value={c.percent}
            onChange={(e) => patch(i, { percent: Number(e.target.value) })} /></label>
          {contributors.length > 1 && (
            <button type="button" className="btn small danger"
              onClick={() => setContributors((list) => list.filter((_, j) => j !== i))}>Retirer</button>
          )}
        </div>
      ))}
      <div className="form-row">
        <label>Montant à répartir (€, optionnel)<input inputMode="decimal" value={amount}
          onChange={(e) => setAmount(e.target.value)} placeholder="ex. 300" /></label>
      </div>
      <p>{result.ok
        ? `Total valide : 100 %${result.contributors.some((c) => c.amount !== undefined)
          ? ` — ${result.contributors.map((c) => `${c.name} ${c.amount} €`).join(' · ')}` : ''}`
        : `⚠️ ${result.error}`}</p>
      <div className="card-actions">
        <button type="button" className="btn" onClick={() =>
          setContributors((list) => [...list, { name: '', role: 'collaborateur', percent: 0 }])}>
          Ajouter un contributeur
        </button>
        <button type="button" className="btn" onClick={() => {
          const normalized = computeSplits(contributors, { normalize: true, amountEur });
          if (normalized.ok) setContributors(normalized.contributors.map(({ name, role, percent }) => ({ name, role, percent })));
          else setMsg(normalized.error ?? 'Normalisation impossible.');
        }}>Normaliser à 100 %</button>
        <button type="button" className="btn primary" disabled={!result.ok} onClick={() => {
          saveData(
            { kind: 'rights-splits', project: project.name, splits: result.contributors, clearance: sampleSources.map((s) => s.name) },
            `Droits — ${project.name}`,
            `Splits validés : ${result.contributors.map((c) => `${c.name} (${c.role}) ${c.percent} %`).join(' · ')}. Clearance samples libres : ${sampleSources.length ? sampleSources.map((s) => s.name).join(', ') : 'aucun'}. Pas un avis juridique.`,
          );
          setMsg('Fiche droits enregistrée avec les splits réels ci-dessus.');
        }}>Enregistrer les droits</button>
        <button type="button" className="btn" onClick={() =>
          downloadFile('droits.txt', records.map((r) => `${r.title}\n${r.notes}\n${JSON.stringify(r.data)}`).join('\n\n'), 'text/plain')}>
          Exporter le rapport
        </button>
      </div>
      {msg && <p role="status" className="sent-note">{msg}</p>}
    </>
  );
}

/** HearingGuard mesuré (point 7) : dose automatique sur niveau master réel. */
function MeasuredHearing() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((t) => t + 1), 5000);
    return () => window.clearInterval(timer);
  }, []);
  const { state, settings, levelDbA, summary } = hearingStatus();
  const today = hearingToday(state);
  return (
    <div className="notice" aria-label="Dose d’écoute mesurée">
      <p><strong>🦻 Dose mesurée (automatique)</strong> — {summary}</p>
      <p className="muted">
        Dose du jour : {Math.round(today.dosePercent)} % · écoute continue : {Math.round(state.continuousSeconds / 60)} min
        {levelDbA !== null ? ` · niveau estimé actuel : ${Math.round(levelDbA)} dBA` : ' · pas de lecture en cours'}
      </p>
      <div className="form-row">
        <label>Calibration : 0 dBFS ≈ {settings.calibrationDb} dBA
          <input type="range" min={80} max={115} step={1} value={settings.calibrationDb}
            onChange={(e) => updateHearingSettings({ calibrationDb: Number(e.target.value) })} />
        </label>
        <label>
          <input type="checkbox" checked={settings.comfortCapEnabled}
            onChange={(e) => updateHearingSettings({ comfortCapEnabled: e.target.checked })} />
          Plafond de confort automatique
        </label>
        <label>Plafond : {settings.comfortCapDbA} dBA estimés
          <input type="range" min={70} max={95} step={1} value={settings.comfortCapDbA}
            onChange={(e) => updateHearingSettings({ comfortCapDbA: Number(e.target.value) })} />
        </label>
        <label>Rappel de pause : {settings.breakAfterMinutes} min continues
          <input type="range" min={15} max={240} step={15} value={settings.breakAfterMinutes}
            onChange={(e) => updateHearingSettings({ breakAfterMinutes: Number(e.target.value) })} />
        </label>
      </div>
      <p className="muted">
        Niveau mesuré sur la sortie master réelle (après volume et plafond), converti par la
        calibration ci-dessus : estimation de protection, pas une mesure SPL ni un avis médical.
        Le plafond atténue automatiquement quand le niveau estimé dépasse la cible.
      </p>
    </div>
  );
}

export function HearingPanel({ records, saveData }: { records: ModuleRecord[]; saveData: SaveData }) {
  const [level, setLevel] = useState(80);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsedMin, setElapsedMin] = useState(0);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (startedAt === null) return;
    const timer = window.setInterval(() => setElapsedMin((Date.now() - startedAt) / 60000), 5000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  const sessions = records.flatMap((r) => {
    const data = r.data as { kind?: string; minutes?: number; levelDbApprox?: number; at?: string };
    return data.kind === 'hearing-session' && typeof data.minutes === 'number'
      ? [{ minutes: data.minutes, levelDbApprox: data.levelDbApprox ?? 80, at: data.at ?? '' }]
      : [];
  });
  const dose = hearingDose(sessions);
  return (
    <>
      <MeasuredHearing />
      {sessions.length === 0
        ? <p className="notice">Aucune session journalisée pour l’instant — rien n’est inventé. Démarre le minuteur quand tu écoutes au casque, arrête-le à la pause.</p>
        : <p className="notice">{sessions.length} session(s) réelle(s) journalisée(s) : {dose.totalMinutes} min, dose estimée {dose.dose}. {dose.advice}</p>}
      <div className="form-row">
        <label>Niveau estimé déclaré (dB, non calibré) : {level}
          <input type="range" min={60} max={100} step={1} value={level} onChange={(e) => setLevel(Number(e.target.value))} />
        </label>
      </div>
      <div className="card-actions">
        {startedAt === null
          ? <button type="button" className="btn primary" onClick={() => { setStartedAt(Date.now()); setElapsedMin(0); setMsg('Session d’écoute démarrée (minuteur réel).'); }}>🦻 Démarrer la session</button>
          : <button type="button" className="btn primary" onClick={() => {
              const minutes = Math.round(((Date.now() - startedAt) / 60000) * 10) / 10;
              setStartedAt(null);
              saveData(
                { kind: 'hearing-session', minutes, levelDbApprox: level, at: new Date().toISOString() },
                `Session d’écoute ${minutes} min`,
                `Durée réelle mesurée au minuteur, niveau déclaré ${level} dB (non calibré). ${dose.warning}`,
              );
              setMsg(`Session journalisée : ${minutes} min à niveau déclaré ${level} dB.`);
            }}>Arrêter et journaliser ({elapsedMin.toFixed(1)} min)</button>}
      </div>
      <p className="muted">{dose.warning}</p>
      {msg && <p role="status" className="sent-note">{msg}</p>}
    </>
  );
}

export function ChopPanel({ saveData }: { saveData: SaveData }) {
  const project = useBeatStore((s) => s.project);
  const { dispatch } = useStore();
  const [msg, setMsg] = useState('');
  const [sourceBpm, setSourceBpm] = useState('');
  const [pitch, setPitch] = useState(0);
  const [reverse, setReverse] = useState(false);
  const [busy, setBusy] = useState(false);
  const lastRef = useRef<{ audio: ReturnType<typeof chopAudio>['audio']; slices: ReturnType<typeof chopAudio>['slices']; name: string } | null>(null);
  const [hasLast, setHasLast] = useState(false);

  const process = async (file: File) => {
    if (file.size > 100 * 1024 * 1024) { setMsg('Fichier trop volumineux (> 100 Mo) : décodage refusé.'); return; }
    setBusy(true);
    try {
      const ac = audioCtx();
      const buf = await ac.decodeAudioData(await file.arrayBuffer());
      const channels = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i).slice());
      const srcBpm = sourceBpm.trim() === '' ? undefined : Number(sourceBpm);
      const result = chopAudio(
        { sampleRate: buf.sampleRate, channels },
        { slices: 16, sourceBpm: srcBpm, targetBpm: project.bpm, pitchSemitones: pitch, reverse },
      );
      lastRef.current = { audio: result.audio, slices: result.slices, name: file.name.replace(/\.[^.]+$/, '') };
      setHasLast(true);
      const blobKey = newId('blob');
      const wav = new Blob([encodeWav(result.audio, 16) as BlobPart], { type: 'audio/wav' });
      await putBlob(blobKey, wav);
      saveData(
        { kind: 'chop', fileName: file.name, blobKey, slices: result.slices, sourceBpm: srcBpm ?? null, targetBpm: project.bpm, pitchSemitones: pitch, reverse },
        `Chop — ${file.name}`,
        `${result.summary}. WAV transformé conservé dans la fiche (blob ${blobKey}).`,
      );
      setMsg(`${result.summary}. Export WAV ou envoi des slices vers SampleVault ci-dessous.`);
    } catch {
      setMsg('Audio non décodable par le navigateur.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p className="notice">
        Chop réel sur ton audio : slices sur onsets détectés, timestretch WSOLA vers {project.bpm} BPM
        (BPM du projet), pitch et reverse optionnels. Rien n’est simulé.
      </p>
      <div className="form-row">
        <label>BPM source (si connu)<input type="number" min={40} max={240} value={sourceBpm}
          onChange={(e) => setSourceBpm(e.target.value)} placeholder="ex. 120" /></label>
        <label>Pitch (demi-tons)<input type="number" min={-12} max={12} value={pitch}
          onChange={(e) => setPitch(Number(e.target.value) || 0)} /></label>
        <label className="check"><input type="checkbox" checked={reverse} onChange={(e) => setReverse(e.target.checked)} /> Reverse</label>
        <label>Audio à découper<input type="file" accept="audio/*" disabled={busy}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void process(f); }} /></label>
      </div>
      <div className="card-actions">
        <button type="button" className="btn" disabled={!hasLast} onClick={() => {
          const last = lastRef.current; if (!last) return;
          downloadFile(`${last.name}-chop.wav`, new Blob([encodeWav(last.audio, 16) as BlobPart], { type: 'audio/wav' }), 'audio/wav');
        }}>Exporter le WAV transformé</button>
        <button type="button" className="btn primary" disabled={!hasLast} onClick={async () => {
          const last = lastRef.current; if (!last) return;
          let sent = 0;
          for (const slice of last.slices.slice(0, 16)) {
            const audio = sliceToAudio(last.audio, slice.startSec, slice.endSec);
            if ((audio.channels[0]?.length ?? 0) < 256) continue;
            const blobKey = newId('blob');
            const wav = new Blob([encodeWav(audio, 16) as BlobPart], { type: 'audio/wav' });
            await putBlob(blobKey, wav);
            dispatch({ type: 'sample/add', sample: {
              id: newId('sample'), name: `${last.name} chop ${slice.index + 1}`, kind: 'file', blobKey,
              mime: 'audio/wav', sizeBytes: wav.size,
              durationSec: Math.round((slice.endSec - slice.startSec) * 100) / 100,
              peaks: computePeaks(audio.channels[0]!), type: 'boucle',
              tags: ['chop', 'samplechoplab'], favorite: false, sourceApp: 'samplechoplab',
              createdAt: Date.now(), updatedAt: Date.now(),
            } });
            sent++;
          }
          setMsg(`${sent} slice(s) envoyée(s) dans SampleVault, prêtes à rejouer.`);
        }}>Envoyer les slices vers SampleVault</button>
      </div>
      {msg && <p role="status" className="sent-note">{msg}</p>}
    </>
  );
}

/** Les 12 modules phase 7 : chacun son geste réel, étiquette honnête. */
export function Phase7Panel({ appId, records, saveData }: {
  appId: string; records: ModuleRecord[]; saveData: SaveData;
}) {
  const project = useBeatStore((s) => s.project);
  const { state, navigate } = useStore();
  const [msg, setMsg] = useState('');
  const [world, setWorld] = useState<keyof typeof LISTENING_WORLDS>('telephone');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tasteTags = Object.entries(state.learning?.taste ?? {})
    .filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k]) => k);

  const previewWorld = () => {
    const preset = LISTENING_WORLDS[world];
    const ac = audioCtx();
    const osc = ac.createOscillator();
    const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = preset.highpassHz;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = preset.lowpassHz;
    const gain = ac.createGain(); gain.gain.value = 0.15;
    osc.type = 'sawtooth'; osc.frequency.value = 110;
    osc.connect(hp).connect(lp).connect(gain).connect(ac.destination);
    osc.start(); osc.stop(ac.currentTime + 1.2);
    setMsg(`Aperçu ${preset.label} : passe-haut ${preset.highpassHz} Hz, passe-bas ${preset.lowpassHz} Hz — ${preset.note}. Approximation étiquetée, pas une mesure d’appareil.`);
  };

  switch (appId) {
    case 'signaturelab': {
      const sig = signatureFromProject(project, tasteTags);
      return <>
        <p className="notice">Signature calculée depuis « {project.name} » : {String(sig.genre)}, {String(sig.mood)},
          {' '}{project.bpm} BPM, swing {project.swing}, {String(sig.microtonalNotes)} note(s) microtonale(s)
          {tasteTags.length ? `, goût appris : ${tasteTags.join(', ')}` : ', goût pas encore appris'}.</p>
        <button type="button" className="btn primary" onClick={() => {
          saveData(sig, `Signature — ${project.name}`, 'Signature dérivée du projet ouvert, évolue avec lui.');
          setMsg('Signature enregistrée depuis le projet réel.');
        }}>✒️ Enregistrer la signature du projet</button>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    }
    case 'originalityguard': {
      const catalogue = records.flatMap((r) => {
        const data = r.data as { kind?: string; intervals?: number[] };
        return data.kind === 'originality' && Array.isArray(data.intervals)
          ? [{ title: r.title, intervals: data.intervals }] : [];
      });
      const verdict = originalityLocal(project, catalogue);
      return <>
        <p className="notice">Empreinte mélodique de « {project.name} » : {verdict.intervals} intervalles.
          {verdict.closest
            ? ` Plus proche fiche locale : « ${verdict.closest.title} » (similarité ${Math.round(verdict.closest.similarity * 100)} %).`
            : ' Aucune fiche locale comparable pour l’instant.'} {verdict.note}</p>
        <button type="button" className="btn primary" onClick={() => {
          saveData(
            { kind: 'originality', intervals: melodyIntervals(project), closest: verdict.closest },
            `Originalité locale — ${project.name}`, verdict.note,
          );
          setMsg('Empreinte enregistrée : les prochaines vérifications la compareront localement.');
        }}>🛡️ Enregistrer l’empreinte locale</button>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    }
    case 'aibandmates':
      return <>
        <p className="notice">Les bandmates répondent à la mélodie réelle du pattern ouvert
          (contre-chant dans ses silences, moteur generateCounter).</p>
        <button type="button" className="btn primary" onClick={() => {
          const result = bandmatesCounter(useBeatStore.getState().project, {
            patternId: useBeatStore.getState().patternId,
          });
          if ((result.data.notes as number) > 0) applyExecutor(result, 'Contre-chant bandmates', saveData, setMsg);
          else setMsg(result.summary);
        }}>🎸 Bandmates : répondre à la mélodie</button>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    case 'listeningworlds':
      return <>
        <p className="notice">Rendu réel du projet filtré par monde d’écoute, mesures avant/après —
          approximation d’appareil étiquetée, aucune mesure d’appareil prétendue.</p>
        <div className="form-row">
          <label>Monde d’écoute<select value={world} onChange={(e) => setWorld(e.target.value as keyof typeof LISTENING_WORLDS)}>
            {Object.entries(LISTENING_WORLDS).map(([id, w]) => <option key={id} value={id}>{w.label}</option>)}
          </select></label>
        </div>
        <div className="card-actions">
          <button type="button" className="btn primary" onClick={async () => {
            try {
              await renderProcessExport('world', world, useBeatStore.getState().patternId, saveData, setMsg);
            } catch (e) {
              setMsg(`Rendu impossible : ${e instanceof Error ? e.message : String(e)}`);
            }
          }}>🎧 Rendre le projet filtré (WAV + mesures)</button>
          <button type="button" className="btn" onClick={previewWorld}>Prévisualiser le filtre (démo)</button>
          <button type="button" className="btn" onClick={() => {
            const preset = LISTENING_WORLDS[world];
            saveData({ kind: 'listening-world', world, ...preset }, `Écoute ${preset.label} (approximation)`, preset.note);
            setMsg('Aperçu consigné avec ses paramètres de filtre exacts.');
          }}>Consigner l’aperçu</button>
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    case 'audiencelab':
      return <>
        <p className="notice">Importe un CSV de stats (plateforme, distributeur…) : totaux réels calculés
          localement, aucune audience inventée, rien ne part en ligne.</p>
        <label>CSV de stats<input type="file" accept=".csv,text/csv,text/plain" onChange={async (e) => {
          const file = e.target.files?.[0]; if (!file) return;
          if (file.size > 5 * 1024 * 1024) { setMsg('CSV trop volumineux (> 5 Mo).'); return; }
          const parsed = parseAudienceCsv(await file.text());
          if (parsed.error) { setMsg(parsed.error); return; }
          saveData({ kind: 'audience-csv', fileName: file.name, ...parsed },
            `Audience importée — ${file.name}`,
            `${parsed.rows} lignes, totaux : ${Object.entries(parsed.totals).map(([k, v]) => `${k}=${v}`).join(', ') || 'aucune colonne numérique'}.`);
          setMsg(`CSV lu : ${parsed.rows} lignes, colonnes ${parsed.columns.join(', ')}.`);
        }} /></label>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    case 'careeros': {
      const summary = careerSummary({
        releases: state.releases, listings: state.listings?.length ?? 0, rights: state.rights?.length ?? 0,
      });
      return <>
        <p className="notice">{String(summary.releases)} release(s), {String(summary.listings)} annonce(s)
          BeatStore, {String(summary.rightsSheets)} fiche(s) droits dans ton workspace. {String(summary.note)}</p>
        <button type="button" className="btn primary" onClick={() => {
          saveData(summary, 'Point carrière (workspace)', String(summary.note));
          setMsg('Point carrière enregistré depuis les compteurs réels.');
        }}>💼 Enregistrer le point carrière</button>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    }
    case 'visuallab':
      return <>
        <p className="notice">Visuel généré depuis la structure réelle de « {project.name} »
          ({project.sections.length} sections, {project.tracks.length} pistes).</p>
        <canvas ref={canvasRef} width={540} height={540} className="promo-canvas" aria-label="Visuel du morceau" />
        <div className="card-actions">
          <button type="button" className="btn primary" onClick={() => {
            const canvas = canvasRef.current; if (!canvas) return;
            const x = canvas.getContext('2d'); if (!x) return;
            const gradient = x.createLinearGradient(0, 0, 0, 540);
            gradient.addColorStop(0, '#241a3d'); gradient.addColorStop(1, '#0c0a12');
            x.fillStyle = gradient; x.fillRect(0, 0, 540, 540);
            const sections = project.sections.length ? project.sections : [{ name: 'Boucle', bars: 4, patternId: project.patterns[0]!.id, muted: [] as string[] }];
            const totalBars = sections.reduce((n, s) => n + s.bars, 0) || 1;
            let cursor = 30;
            sections.forEach((section, i) => {
              const pattern = project.patterns.find((p) => p.id === section.patternId);
              const notes = pattern ? Object.values(pattern.notes).reduce((n, list) => n + list.length, 0) : 0;
              const width = Math.max(8, (section.bars / totalBars) * 480);
              const height = 60 + Math.min(300, notes * 2);
              x.fillStyle = `hsl(${(i * 47) % 360} 70% 60%)`;
              x.fillRect(cursor, 400 - height, width - 4, height);
              x.fillStyle = '#fff'; x.font = '16px sans-serif';
              x.fillText(section.name.slice(0, 12), cursor, 430);
              cursor += width;
            });
            x.fillStyle = '#fff'; x.font = 'bold 36px sans-serif';
            x.fillText(project.name.slice(0, 24), 30, 70);
            x.font = '20px sans-serif';
            x.fillText(`${project.bpm} BPM · ${project.genre ?? 'studio'}`, 30, 105);
            saveData({ kind: 'visual', project: project.name, sections: sections.map((s) => s.name) },
              `Visuel — ${project.name}`, 'Hauteurs = densité de notes réelle par section.');
            setMsg('Visuel généré depuis les sections et densités réelles.');
          }}>🌈 Générer le visuel du morceau</button>
          <button type="button" className="btn" onClick={() =>
            canvasRef.current?.toBlob((b) => b && downloadFile('crewos-visuel.png', b, 'image/png'))}>
            Exporter PNG
          </button>
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    case 'distributedrender': {
      const plan = distributedRenderPlan(project, 0);
      return <>
        <p className="notice">{String(plan.mode)}. Stems réels du projet : {(plan.stems as string[]).join(', ')}.
          {' '}{String(plan.note)}</p>
        <div className="card-actions">
          <button type="button" className="btn primary" onClick={() => {
            saveData(plan, `Plan de rendu — ${project.name}`, String(plan.note));
            setMsg('Plan consigné. Rendu stems local : Projet → exporter les stems.');
          }}>🖥️ Consigner le plan de rendu</button>
          <button type="button" className="btn" onClick={() => requestUnifiedNavigate({ beatView: 'studio' })}>
            Ouvrir Studio OS (appairage cluster)
          </button>
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    }
    case 'legacyvault':
      return <>
        <p className="notice">Archive ouverte du workspace + projet (JSON lisible, sans secrets) ;
          pour le chiffré avec audio, BackupMesh reste la voie.</p>
        <div className="card-actions">
          <button type="button" className="btn primary" onClick={() => {
            const archive = {
              format: 'crewos-legacy-vault-v1',
              exportedAt: new Date().toISOString(),
              project,
              counts: {
                samples: state.samples.length, ideas: state.ideas.length,
                notes: state.notes.length, releases: state.releases.length,
              },
              workspace: state,
            };
            downloadFile('legacy-vault.json', JSON.stringify(archive, null, 2));
            saveData({ kind: 'legacy-archive', counts: archive.counts }, 'Archive LegacyVault exportée',
              'JSON ouvert workspace + projet, aucun secret (clés/tokens hors workspace).');
            setMsg('Archive ouverte exportée (workspace + projet).');
          }}>🏛️ Exporter l’archive ouverte</button>
          <button type="button" className="btn" onClick={() => navigate('backupmesh')}>Backup chiffré (BackupMesh)</button>
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    case 'xiaomicontrol':
      return <>
        <p className="notice">Capacités réelles de cet appareil : tactile {'ontouchstart' in window ? 'oui' : 'non'},
          {' '}micro {navigator.mediaDevices ? 'oui' : 'non'}, partage {typeof navigator.share === 'function' ? 'oui' : 'non'},
          {' '}écran {window.innerWidth}×{window.innerHeight}. Surface de contrôle distante du PC :
          à valider sur ton Xiaomi (transport LAN Studio OS), rien n’est simulé ici.</p>
        <div className="card-actions">
          <button type="button" className="btn primary" onClick={() => { playDemo('kick'); setMsg('Pad kick joué sur cet appareil.'); }}>🥁 Pad kick</button>
          <button type="button" className="btn" onClick={() => { playDemo('snare'); setMsg('Pad snare joué sur cet appareil.'); }}>Pad snare</button>
          <button type="button" className="btn" onClick={() => requestUnifiedNavigate({ beatView: 'pads' })}>Ouvrir les Pads du Studio</button>
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    case 'controllerlab':
      return <>
        <p className="notice">Contrôleur sur mesure = MIDI Learn réel si Web MIDI est disponible
          ({'requestMIDIAccess' in navigator ? 'oui sur ce navigateur' : 'non sur ce navigateur'}).
          Le mapping appris pilote les plugins attachés (suite interne).</p>
        <div className="card-actions">
          <button type="button" className="btn primary" onClick={() => navigate('midicontrol')}>🎹 Ouvrir MIDI Control / Learn</button>
          <button type="button" className="btn" onClick={() => {
            saveData({ kind: 'controller-profile', webMidi: 'requestMIDIAccess' in navigator, userAgent: navigator.userAgent },
              'Profil contrôleur (cet appareil)', 'Capacités détectées, aucun mapping inventé.');
            setMsg('Profil de cet appareil enregistré.');
          }}>Enregistrer le profil appareil</button>
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    case 'opencrew':
      return <>
        <p className="notice">OpenCrew : manifeste exportable des modules et de leur honnêteté réelle.
          Aucune contribution n’est envoyée automatiquement ; tes données privées restent locales.</p>
        <div className="card-actions">
          <button type="button" className="btn primary" onClick={async () => {
            const { PHASE_MODULES } = await import('../core/modules');
            const manifest = PHASE_MODULES.map((m) => ({
              id: m.id, family: m.family, phase: m.phase, reality: m.reality, note: m.realityNote,
            }));
            downloadFile('opencrew-manifest.json', JSON.stringify(manifest, null, 2));
            saveData({ kind: 'opencrew-manifest', modules: manifest.length }, 'Manifeste OpenCrew exporté',
              `${manifest.filter((m) => m.reality === 'réel').length} modules réels, ${manifest.filter((m) => m.reality === 'partiel').length} partiels, ${manifest.filter((m) => m.reality === 'aperçu').length} aperçus.`);
            setMsg('Manifeste exporté avec l’étiquette d’honnêteté de chaque module.');
          }}>🌍 Exporter le manifeste des modules</button>
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    default:
      return <p className="muted">Outil interconnecté prêt.</p>;
  }
}

/** Rendu réel du projet -> DSP module -> WAV exporté + fiche consignée. */
async function renderProcessExport(
  kind: 'vinyl' | 'world', worldId: string, patternId: string,
  saveData: SaveData, setMsg: (m: string) => void,
) {
  const [eng, trained] = await Promise.all([
    import('../../integration/module-engines'),
    import('../../agents/trained-data'),
  ]);
  await trained.ensureTrainedData();
  const { renderProject, canRender } = await import('../../audio/engine/render');
  if (!canRender()) { setMsg('Rendu offline indisponible dans ce navigateur : rien de simulé.'); return; }
  const current = useBeatStore.getState().project;
  const audio = await renderProject(current, {
    mode: current.sections.length ? 'song' : 'pattern',
    patternId, loops: 2, onWarning: (w) => setMsg(w),
  });
  const result = kind === 'vinyl'
    ? eng.vinylProcess(audio, { amount: 0.6 })
    : eng.listeningWorldProcess(audio, worldId);
  downloadFile(
    kind === 'vinyl' ? `${current.name}-vinyle.wav` : `${current.name}-${worldId}.wav`,
    new Blob([encodeWav(result.audio, 16) as BlobPart], { type: 'audio/wav' }), 'audio/wav',
  );
  saveData(result.data,
    kind === 'vinyl' ? `Vinyle — ${current.name}` : `Écoute ${LISTENING_WORLDS[worldId]?.label ?? worldId} — ${current.name}`,
    result.summary);
  setMsg(result.summary);
}

/**
 * Moteurs lot D : modules autrefois « aperçu » branchés sur le projet
 * réel (GrooveDNA, MidiForge, TransitionLab, PatchVault, TextureLab,
 * GenreAtlas, CoverForge, VinylLab). Chaque geste applique via le
 * store (undo) ou exporte un fichier réel, et consigne sa fiche.
 */
export function EnginePanel({ appId, records, saveData }: {
  appId: string; records: ModuleRecord[]; saveData: SaveData;
}) {
  const project = useBeatStore((s) => s.project);
  const patternId = useBeatStore((s) => s.patternId);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [preset, setPreset] = useState('epiano');
  const [genreId, setGenreId] = useState('boombap');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<Array<{ id: string; kind: string; label: string; snippet: string; score: number }>>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pattern = project.patterns.find((p) => p.id === patternId) ?? project.patterns[0]!;

  const engines = async () => {
    const [eng, trained] = await Promise.all([
      import('../../integration/module-engines'),
      import('../../agents/trained-data'),
    ]);
    await trained.ensureTrainedData();
    return eng;
  };
  const run = async (fn: (eng: Awaited<ReturnType<typeof engines>>) => void) => {
    setBusy(true);
    try { fn(await engines()); }
    catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const renderAndProcess = async (kind: 'vinyl' | 'world', worldId = 'telephone') => {
    setBusy(true);
    try { await renderProcessExport(kind, worldId, patternId, saveData, setMsg); }
    catch (e) { setMsg(`Rendu impossible : ${e instanceof Error ? e.message : String(e)}`); }
    finally { setBusy(false); }
  };

  switch (appId) {
    case 'groovedna':
      return <>
        <p className="notice">Pocket réel de « {pattern.name} » mesuré contre les priors Groove MIDI
          (batteurs humains, CC BY 4.0), puis applicable au pattern. Aucune fiche générique.</p>
        <div className="card-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void run((eng) => {
            const report = eng.grooveDnaAnalyze(useBeatStore.getState().project, patternId);
            saveData({ kind: 'groovedna-analyse', ...report }, `GrooveDNA — ${pattern.name}`, report.summary);
            setMsg(report.summary);
          })}>🧬 Analyser le pocket du pattern</button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void run((eng) => {
            applyExecutor(eng.grooveDnaApply(useBeatStore.getState().project, { patternId, mode: 'pocket' }),
              'Pocket appliqué (GrooveDNA)', saveData, setMsg);
          })}>Appliquer le pocket des batteurs</button>
          <button type="button" className="btn" disabled={busy} onClick={() => void run((eng) => {
            applyExecutor(eng.grooveDnaApply(useBeatStore.getState().project, { patternId, mode: 'quantize' }),
              'Quantification (GrooveDNA)', saveData, setMsg);
          })}>Quantifier droit</button>
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    case 'midiforge':
      return <>
        <p className="notice">Import .mid réel dans « {pattern.name} » (batterie éclatée par type GM,
          lignes assignées par registre), transformations sur les notes, export MIDI du pattern.</p>
        <div className="form-row">
          <label>Fichier MIDI à importer<input type="file" accept=".mid,.midi,audio/midi" disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0]; if (!file) return;
              void (async () => {
                const bytes = new Uint8Array(await file.arrayBuffer());
                await run((eng) => applyExecutor(
                  eng.midiForgeImport(useBeatStore.getState().project, bytes, { patternId, fileName: file.name }),
                  `MIDI importé — ${file.name}`, saveData, setMsg,
                ));
              })();
            }} /></label>
        </div>
        <div className="card-actions">
          {([['quantize', 'Quantifier doux'], ['humanize', 'Humaniser'], ['transpose-up', '+1 demi-ton'],
            ['transpose-down', '−1 demi-ton'], ['velocity-curve', 'Vélocités relevées']] as const).map(([op, label]) => (
            <button key={op} type="button" className="btn" disabled={busy} onClick={() => void run((eng) => {
              applyExecutor(eng.midiForgeTransform(useBeatStore.getState().project, { patternId, op }),
                `MidiForge ${label}`, saveData, setMsg);
            })}>{label}</button>
          ))}
          <button type="button" className="btn primary" disabled={busy} onClick={() => void (async () => {
            const { projectToMidi } = await import('../../audio/midi');
            const bytes = projectToMidi(useBeatStore.getState().project, 'pattern', patternId);
            downloadFile(`${project.name}-${pattern.name}.mid`,
              new Blob([bytes as BlobPart], { type: 'audio/midi' }), 'audio/midi');
            setMsg(`Pattern « ${pattern.name} » exporté en MIDI (pistes du projet, ${project.bpm} BPM).`);
          })()}>Exporter le pattern en MIDI</button>
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    case 'transitionlab':
      return <>
        <p className="notice">Transitions écrites dans « {pattern.name} » : notes FX réelles,
          automation filtre, flags de sections. Écoutables dans le Studio.</p>
        <div className="card-actions">
          {([['riser-impact', '🌊 Riser + impact'], ['reverse-swell', 'Swell inversé'],
            ['downlifter', 'Downlifter'], ['drop-silence', 'Silence + drop']] as const).map(([kind, label]) => (
            <button key={kind} type="button" className="btn primary" disabled={busy} onClick={() => void run((eng) => {
              applyExecutor(eng.transitionLabApply(useBeatStore.getState().project, { patternId, kind }),
                `Transition ${label}`, saveData, setMsg);
            })}>{label}</button>
          ))}
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    case 'patchvault': {
      const synthTracks = project.tracks.filter((t) => t.synth);
      const capturedRecord = records.find((r) => (r.data as { kind?: string }).kind === 'patchvault-capture');
      return <>
        <p className="notice">Presets internes réels applicables aux pistes synthé de « {project.name} »
          ({synthTracks.length} piste(s)), patch actuel capturable et réapplicable.</p>
        <div className="form-row">
          <label>Preset interne<select value={preset} onChange={(e) => setPreset(e.target.value)}>
            {/* liste réelle du registre, chargée avec le panneau */}
            <PatchPresetOptions />
          </select></label>
        </div>
        <div className="card-actions">
          <button type="button" className="btn primary" disabled={busy || !synthTracks.length} onClick={() => void run((eng) => {
            applyExecutor(eng.patchVaultApply(useBeatStore.getState().project, { preset }),
              `Patch ${preset} appliqué`, saveData, setMsg);
          })}>Appliquer le preset</button>
          <button type="button" className="btn" disabled={busy || !synthTracks.length} onClick={() => void run((eng) => {
            const captured = eng.patchVaultCapture(useBeatStore.getState().project);
            if (!captured) { setMsg('Aucune piste synthé à capturer.'); return; }
            saveData({ kind: 'patchvault-capture', captured }, `Patch capturé — ${captured.trackName} (${captured.preset})`,
              'Patch réel de la piste, réapplicable depuis PatchVault.');
            setMsg(`Patch de ${captured.trackName} capturé (${captured.preset}).`);
          })}>Capturer le patch actuel</button>
          {capturedRecord && <button type="button" className="btn" disabled={busy} onClick={() => void run((eng) => {
            const captured = (capturedRecord.data as { captured: Parameters<typeof eng.patchVaultApply>[1]['captured'] }).captured;
            applyExecutor(eng.patchVaultApply(useBeatStore.getState().project, { captured }),
              'Patch capturé réappliqué', saveData, setMsg);
          })}>Réappliquer le patch capturé</button>}
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    }
    case 'texturelab':
      return <>
        <p className="notice">Textures écrites en notes réelles sur les accords de « {pattern.name} »,
          patch de piste ajusté. Pas une audition de démo.</p>
        <div className="card-actions">
          {([['pad', '🌫️ Pad tenu'], ['drone', 'Drone grave'], ['grain', 'Grains épars']] as const).map(([kind, label]) => (
            <button key={kind} type="button" className="btn primary" disabled={busy} onClick={() => void run((eng) => {
              applyExecutor(eng.textureLabGenerate(useBeatStore.getState().project, { patternId, kind }),
                `Texture ${kind}`, saveData, setMsg);
            })}>{label}</button>
          ))}
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    case 'genreatlas':
      return <>
        <p className="notice">Atlas des 15 genres réels de la crew (BPM, swing, kit, feel, corpus).
          Appliquer une direction ne détruit pas tes notes : les agents la suivront.</p>
        <div className="form-row">
          <label>Genre<select value={genreId} onChange={(e) => setGenreId(e.target.value)}>
            <GenreOptions />
          </select></label>
        </div>
        <div className="card-actions">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void run((eng) => {
            applyExecutor(eng.genreAtlasApply(useBeatStore.getState().project, genreId as never),
              `Direction ${genreId} (GenreAtlas)`, saveData, setMsg);
          })}>🌍 Appliquer cette direction au projet</button>
          <button type="button" className="btn" disabled={busy} onClick={() => void run((eng) => {
            const atlas = eng.genreAtlas();
            const entry = atlas.find((g) => g.id === genreId)!;
            saveData({ kind: 'genreatlas-fiche', ...entry }, `GenreAtlas — ${entry.name}`,
              `${entry.description} BPM ${entry.bpm[0]}–${entry.bpm[1]}, swing ${entry.swing[0]}–${entry.swing[1]}, kit ${entry.kit.join('/')}, feel ${entry.feelFamily} (corpus ${entry.corpusBars} mesures).`);
            setMsg(`${entry.name} : ${entry.description}`);
          })}>Consigner la fiche du genre</button>
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    case 'coverforge':
      return <>
        <p className="notice">Pochette carrée déterministe dérivée de « {project.name} »
          (barres = densité de notes réelle par section), export PNG.</p>
        <canvas ref={canvasRef} width={720} height={720} className="promo-canvas" aria-label="Pochette du morceau" />
        <div className="card-actions">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void run((eng) => {
            const spec = eng.coverForgeSpec(useBeatStore.getState().project);
            const canvas = canvasRef.current; if (!canvas) return;
            const x = canvas.getContext('2d'); if (!x) return;
            const g = x.createLinearGradient(0, 0, 0, 720);
            g.addColorStop(0, spec.palette.bg2); g.addColorStop(1, spec.palette.bg);
            x.fillStyle = g; x.fillRect(0, 0, 720, 720);
            const maxBar = Math.max(...spec.bars, 0.01);
            const slot = 600 / spec.bars.length;
            spec.bars.forEach((density, i) => {
              const h = 40 + (density / maxBar) * 320;
              x.fillStyle = spec.palette.accent;
              x.fillRect(60 + i * slot + 4, 560 - h, Math.max(6, slot - 8), h);
            });
            x.fillStyle = spec.palette.text;
            x.font = 'bold 64px sans-serif';
            x.fillText(spec.title.slice(0, 22), 60, 150);
            x.font = '34px sans-serif';
            x.fillText(spec.subtitle, 60, 205);
            saveData({ kind: 'coverforge', ...spec }, `Pochette — ${spec.title}`, spec.summary);
            setMsg(spec.summary);
          })}>🎨 Générer la pochette du projet</button>
          <button type="button" className="btn" onClick={() =>
            canvasRef.current?.toBlob((b) => b && downloadFile(`${project.name}-pochette.png`, b, 'image/png'))}>
            Exporter PNG
          </button>
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    case 'vinyllab':
      return <>
        <p className="notice">DSP vinyle réel sur le rendu de « {project.name} » (bande réduite,
          saturation douce, wow, crackle, grave mono), mesures avant/après, export WAV.
          Caractère approché, étiqueté.</p>
        <div className="card-actions">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void renderAndProcess('vinyl')}>
            💿 Rendre + appliquer le vinyle (WAV)
          </button>
        </div>
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    case 'smartsearch':
      return <>
        <label>Recherche dans le projet « {project.name} »
          <input value={searchQuery} placeholder="piste, pattern, accord, BPM…"
            onChange={(e) => {
              const q = e.target.value;
              setSearchQuery(q);
              void engines().then((eng) => {
                setSearchHits(eng.smartSearch(
                  eng.projectSearchEntries(useBeatStore.getState().project), q, 30,
                ));
              });
            }} /></label>
        <ul className="feed">{searchHits.map((h) => (
          <li key={`${h.kind}-${h.id}`}><div className="feed-item static">
            <strong>{h.label}</strong><span>{h.kind} · score {h.score} · {h.snippet}</span>
          </div></li>
        ))}</ul>
        {searchQuery && searchHits.length === 0 && <p>Aucun résultat dans le projet</p>}
        {searchHits.length > 0 && <button type="button" className="btn" onClick={() => {
          saveData({ kind: 'smartsearch-projet', query: searchQuery, hits: searchHits },
            `Recherche projet « ${searchQuery} »`, `${searchHits.length} résultat(s) classé(s) dans le projet.`);
          setMsg('Recherche projet consignée.');
        }}>Sauvegarder la recherche projet</button>}
        {msg && <p role="status" className="sent-note">{msg}</p>}
      </>;
    default:
      return <p className="muted">Outil interconnecté prêt.</p>;
  }
}

function PatchPresetOptions() {
  const [options, setOptions] = useState<Array<{ id: string; label: string }>>([]);
  useEffect(() => {
    let live = true;
    void import('../../integration/module-engines').then((eng) => {
      if (live) setOptions(eng.patchVaultPresets());
    });
    return () => { live = false; };
  }, []);
  if (!options.length) return <option value="epiano">Piano électrique</option>;
  return <>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</>;
}

function GenreOptions() {
  const [options, setOptions] = useState<Array<{ id: string; name: string; bpm: [number, number] }>>([]);
  useEffect(() => {
    let live = true;
    void Promise.all([
      import('../../integration/module-engines'),
      import('../../agents/trained-data'),
    ]).then(async ([eng, trained]) => {
      await trained.ensureTrainedData();
      if (live) setOptions(eng.genreAtlas().map((g) => ({ id: g.id, name: g.name, bpm: g.bpm })));
    });
    return () => { live = false; };
  }, []);
  if (!options.length) return <option value="boombap">Boom bap</option>;
  return <>{options.map((o) => (
    <option key={o.id} value={o.id}>{o.name} ({o.bpm[0]}–{o.bpm[1]} BPM)</option>
  ))}</>;
}

/** ResourceHunter réel : Openverse + Wikimedia sans clé, CC0/CC-BY, quarantaine. */
export function ResourceHunterPanel({ saveData }: { saveData: SaveData }) {
  const project = useBeatStore((s) => s.project);
  const { state } = useStore();
  const tasteTags = Object.entries(state.learning?.taste ?? {})
    .filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => k);
  const defaultQuery = [project.genre ?? tasteTags[0] ?? 'drum', 'loop'].join(' ');
  const [query, setQuery] = useState(defaultQuery);
  const [results, setResults] = useState<HuntedResource[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const searchedRef = useRef(false);

  const search = async (q: string) => {
    if (DEMO) {
      setMsg('Démo web : aucun appel réseau. La recherche réelle Openverse/Wikimedia se fait dans l’app Android ou Windows.');
      return;
    }
    setBusy('search');
    try {
      const outcome = await searchFreeResources(q);
      setResults(outcome.resources);
      setMsg(outcome.resources.length
        ? `${outcome.resources.length} ressource(s) CC0/CC-BY trouvée(s)${outcome.errors.length ? ` — ${outcome.errors.join(' ')}` : ''}. Mets en quarantaine, puis approuve en 1 tap depuis la fiche.`
        : `Aucun résultat CC0/CC-BY pour « ${q} »${outcome.errors.length ? ` — ${outcome.errors.join(' ')}` : ''}. Essaie un terme plus simple (en anglais souvent : « drum loop », « piano »).`);
    } catch (e) {
      setResults([]);
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  // Automatique : la crew cherche dès l'ouverture avec le goût/genre du
  // projet, zéro saisie. Une seule fois par montage, jamais en démo.
  useEffect(() => {
    if (searchedRef.current || DEMO) return;
    searchedRef.current = true;
    void search(defaultQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const quarantine = async (resource: HuntedResource) => {
    setBusy(resource.id);
    try {
      const { blob, sha256, quarantine: check } = await downloadToQuarantine(resource);
      const blobKey = newId('blob');
      await putBlob(blobKey, blob);
      let durationSec = resource.durationSec ?? 0;
      let peaks: number[] = [];
      try {
        const ac = audioCtx();
        const buf = await ac.decodeAudioData(await blob.arrayBuffer());
        durationSec = Math.round(buf.duration * 100) / 100;
        peaks = computePeaks(buf.getChannelData(0));
      } catch { /* durée/peaks inconnus : la fiche le dit, pas d'invention */ }
      saveData(
        {
          kind: 'resource-quarantine', name: resource.name, licence: resource.licence,
          source: resource.source, provider: resource.provider ?? null,
          creator: resource.creator ?? null, attribution: resource.attribution,
          landingUrl: resource.landingUrl, downloadUrl: resource.downloadUrl,
          blobKey, mime: blob.type, sizeBytes: blob.size, durationSec, peaks, sha256,
          quarantine: check,
          provenance: `${resource.source}${resource.provider ? ` via ${resource.provider}` : ''} — ${resource.landingUrl}`,
        },
        resource.name,
        `En quarantaine : ${resource.licence}${resource.creator ? ` par ${resource.creator}` : ''}, ${resource.source}. Attribution : ${resource.attribution}. Approuve en 1 tap ci-dessous pour l’envoyer dans SampleVault (droits tracés).`,
      );
      setMsg(`« ${resource.name} » en quarantaine (${resource.licence}, SHA-256 ${sha256.slice(0, 12)}…). Approuve-la depuis sa fiche ci-dessous.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <>
      <p className="notice">
        Recherche réelle sans clé sur Openverse et Wikimedia Commons, licences CC0/CC-BY uniquement
        (NC/ND/SA écartées avant affichage). La crew a déjà cherché « {defaultQuery} » à l’ouverture.
        Téléchargement en quarantaine d’abord, SampleVault seulement après ton approbation 1 tap.
      </p>
      <div className="form-row">
        <label>Son cherché<input value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="drum loop, piano, darbuka…" /></label>
        <button type="button" className="btn primary" disabled={busy === 'search'} onClick={() => void search(query)}>
          {busy === 'search' ? 'Recherche…' : '🏹 Chercher (CC0/CC-BY)'}
        </button>
      </div>
      {results.length > 0 && (
        <ul className="feed">
          {results.map((r) => (
            <li key={r.id}>
              <div className="feed-item static">
                <strong>{r.name}</strong>
                <span>{r.licence} · {r.source}{r.provider ? ` via ${r.provider}` : ''}
                  {r.creator ? ` · par ${r.creator}` : ''}
                  {r.durationSec ? ` · ${r.durationSec} s` : ''}
                  {r.sizeBytes ? ` · ${Math.round(r.sizeBytes / 1024)} Ko` : ''}</span>
                <small>Attribution : {r.attribution}</small>
                <div className="card-actions">
                  <button type="button" className="btn small primary" disabled={busy === r.id}
                    onClick={() => void quarantine(r)}>
                    {busy === r.id ? 'Téléchargement…' : 'Mettre en quarantaine'}
                  </button>
                  <a className="btn small" href={r.landingUrl} target="_blank" rel="noreferrer">Page source</a>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {msg && <p role="status" className="sent-note">{msg}</p>}
    </>
  );
}
