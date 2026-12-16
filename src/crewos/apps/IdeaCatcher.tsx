/** IdeaCatcher — capture d'idées : CRUD, tap tempo, enregistrement micro,
 *  samples rattachés, transformations cross-app. */
import { useMemo, useRef, useState } from 'react';
import { playBlob, tapTempoBpm, type Playback } from '../core/audio';
import { getBlob, putBlob } from '../core/idb';
import { useStore } from '../core/store';
import { newId, refOf } from '../core/workspace';
import type { Idea, IdeaStatus } from '../core/types';
import { keyOptions } from '../core/types';
import { CrewProposalCard, CrossActions, EmptyState, RelationsList, SendToBeatCrew } from './shared';
import { crewIdeaProposal } from '../core/crewDefaults';
import { parseQuickIdea } from '../../unified/shortcuts';
import { confirmAction } from '../../platform';

const STATUSES: IdeaStatus[] = ['brute', 'en cours', 'arrangée', 'abandonnée'];

export default function IdeaCatcher() {
  const { state, dispatch, route, navigate } = useStore();
  const [editing, setEditing] = useState<Idea | null>(null);
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState<string>('toutes');
  const [quick, setQuick] = useState('');
  const [quickMsg, setQuickMsg] = useState('');
  const [ideaSeed, setIdeaSeed] = useState(0);
  const [ideaHidden, setIdeaHidden] = useState(false);
  const crewIdea = crewIdeaProposal(state, ideaSeed);

  // Capture express : une ligne, Entrée, c'est enregistré. L'éditeur
  // complet reste pour structurer ensuite (accords, samples, micro).
  const saveQuick = () => {
    const parsed = parseQuickIdea(quick);
    if (!parsed) { setQuickMsg('Écris au moins un titre — « 92bpm » et « #sombre » sont reconnus.'); return; }
    const now = Date.now();
    dispatch({
      type: 'idea/add',
      idea: {
        id: newId('idea'), title: parsed.title, description: '', chords: '',
        bpm: parsed.bpm, musicalKey: '', mood: parsed.mood, status: 'brute',
        sampleIds: [], sourceApp: 'ideacatcher', createdAt: now, updatedAt: now,
      },
    });
    setQuick('');
    setQuickMsg(`Idée capturée : « ${parsed.title} ».`);
    if (filter !== 'toutes' && filter !== 'brute') setFilter('toutes');
  };

  const ideas = useMemo(() => {
    let list = [...state.ideas].sort((a, b) => b.updatedAt - a.updatedAt);
    if (filter !== 'toutes') list = list.filter((i) => i.status === filter);
    if (route.focusId) list.sort((a, b) => (a.id === route.focusId ? -1 : b.id === route.focusId ? 1 : 0));
    return list;
  }, [state.ideas, filter, route.focusId]);

  return (
    <div className="page">
      <header className="page-head">
        <h1>💡 IdeaCatcher</h1>
        <p className="subtitle">Capture l’idée en 10 secondes, structure-la ensuite. Samples, accords et enregistrements vivent ici.</p>
      </header>

      {!ideaHidden && (
        <CrewProposalCard
          title={crewIdea.title} notes={crewIdea.description}
          rationale="Idée déjà paramétrée (style, BPM, tonalité, ambiance) : garde-la, envoie-la ensuite aux agents, ou jette-la."
          agentLabel="Visio (direction artistique)"
          keepLabel="Garder l’idée de la crew"
          onKeep={() => {
            const now = Date.now();
            dispatch({ type: 'idea/add', idea: {
              id: newId('idea'), title: crewIdea.title, description: crewIdea.description, chords: '',
              bpm: crewIdea.bpm, musicalKey: crewIdea.musicalKey, mood: crewIdea.mood, status: 'brute',
              sampleIds: [], sourceApp: 'ideacatcher', createdAt: now, updatedAt: now,
            }});
            setIdeaSeed((s) => s + 1);
            setQuickMsg(`Idée de la crew gardée : « ${crewIdea.title} ».`);
          }}
          onOther={() => setIdeaSeed((s) => s + 1)}
          onDiscard={() => setIdeaHidden(true)}
        />
      )}

      <form className="toolbar" aria-label="Capture express d’idée"
        onSubmit={(e) => { e.preventDefault(); saveQuick(); }}>
        <label className="sr-only" htmlFor="idea-quick">Capture express : titre, 92bpm, #mood</label>
        <input id="idea-quick" type="text" autoComplete="off" value={quick}
          placeholder="Capture express : « Boucle nocturne 92bpm #sombre » puis Entrée"
          onChange={(e) => { setQuick(e.target.value); setQuickMsg(''); }} />
        <button type="submit" className="btn">⚡ Capturer</button>
        {quickMsg && <span className="muted" role="status" aria-live="polite">{quickMsg}</span>}
      </form>

      <div className="toolbar">
        <label>Statut
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="toutes">Toutes</option>
            {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <button type="button" className="btn primary" onClick={() => { setCreating(true); setEditing(null); }}>
          + Nouvelle idée
        </button>
      </div>

      {(creating || editing) && (
        <IdeaEditor
          key={editing?.id ?? 'new'}
          idea={editing}
          onClose={() => { setCreating(false); setEditing(null); }}
        />
      )}

      {ideas.length === 0 && (state.ideas.length === 0
        ? <EmptyState>Aucune idée ici — garde celle de la crew ci-dessus en 1 tap, ou capture la tienne si tu veux.</EmptyState>
        : (
          <EmptyState>
            Aucune idée au statut « {filter} » ({state.ideas.length} idée{state.ideas.length > 1 ? 's' : ''} au total).{' '}
            <button type="button" className="btn small" onClick={() => setFilter('toutes')}>Voir toutes les idées</button>
          </EmptyState>
        ))}

      <ul className="cards">
        {ideas.map((idea) => {
          const attached = state.samples.filter((s) => idea.sampleIds.includes(s.id));
          return (
            <li key={idea.id} className={`card${route.focusId === idea.id ? ' focused' : ''}`}>
              <div className="card-head">
                <div className="card-title">
                  <strong>{idea.title}</strong>
                  <span className="muted">
                    {idea.status}{idea.bpm ? ` · ${idea.bpm} BPM` : ''}
                    {idea.musicalKey ? ` · ${idea.musicalKey}` : ''}
                    {idea.mood ? ` · ${idea.mood}` : ''}
                    {idea.chords ? ` · ${idea.chords}` : ''}
                  </span>
                </div>
                <span className={`status-pill st-${idea.status.replace(' ', '-')}`}>{idea.status}</span>
              </div>
              {idea.description && <p>{idea.description}</p>}
              {attached.length > 0 && (
                <div className="attached">
                  <span className="muted">Samples rattachés :</span>
                  {attached.map((s) => (
                    <button key={s.id} type="button" className="relation-chip" onClick={() => navigate('samplevault', s.id)}>
                      🎚️ {s.name}
                    </button>
                  ))}
                </div>
              )}
              {idea.audioBlobKey && <RecordingPlayer blobKey={idea.audioBlobKey} duration={idea.audioDurationSec} />}
              <RelationsList kind="idea" id={idea.id} />
              <div className="card-actions">
                <button type="button" className="btn small" onClick={() => { setEditing(idea); setCreating(false); }}>✏️ Modifier</button>
                <button type="button" className="btn small" onClick={() => dispatch({ type: 'cross/ideaToNote', ideaId: idea.id })}>🧠 Vers MindCrew</button>
                <SendToBeatCrew refObj={refOf('idea', idea)} />
                <button type="button" className="btn small" onClick={() => { dispatch({ type: 'cross/ideaToRelease', ideaId: idea.id }); navigate('releasedeck'); }}>🚀 Promouvoir en release</button>
                <button
                  type="button" className="btn small danger"
                  onClick={() => { if (confirmAction(`Supprimer l’idée « ${idea.title} » ?`)) dispatch({ type: 'idea/delete', id: idea.id }); }}
                >
                  Supprimer
                </button>
              </div>
              <CrossActions refObj={refOf('idea', idea)} fromApp="ideacatcher" />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RecordingPlayer({ blobKey, duration }: { blobKey: string; duration?: number }) {
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef<Playback | null>(null);
  return (
    <div className="recording">
      <button
        type="button" className="btn small"
        onClick={async () => {
          if (playing) { ref.current?.stop(); setPlaying(false); return; }
          const blob = await getBlob(blobKey);
          if (!blob) { setError('Enregistrement absent de cet appareil.'); return; }
          try {
            ref.current = await playBlob(blob);
            setPlaying(true);
            window.setTimeout(() => setPlaying(false), ref.current.durationSec * 1000 + 150);
          } catch { setError('Lecture impossible.'); }
        }}
      >
        {playing ? '⏹ Arrêter' : `🎙️ Écouter l’enregistrement${duration ? ` (${duration.toFixed(1)} s)` : ''}`}
      </button>
      {error && <span className="error" role="alert">{error}</span>}
    </div>
  );
}

function IdeaEditor({ idea, onClose }: { idea: Idea | null; onClose: () => void }) {
  const { state, dispatch } = useStore();
  const [title, setTitle] = useState(idea?.title ?? '');
  const [description, setDescription] = useState(idea?.description ?? '');
  const [chords, setChords] = useState(idea?.chords ?? '');
  const [bpm, setBpm] = useState(idea?.bpm ? String(idea.bpm) : '');
  const [musicalKey, setMusicalKey] = useState(idea?.musicalKey ?? '');
  const [mood, setMood] = useState(idea?.mood ?? '');
  const [status, setStatus] = useState<IdeaStatus>(idea?.status ?? 'brute');
  const [sampleIds, setSampleIds] = useState<string[]>(idea?.sampleIds ?? []);
  const [taps, setTaps] = useState<number[]>([]);
  const [recState, setRecState] = useState<'idle' | 'recording' | 'error'>('idle');
  const [recMsg, setRecMsg] = useState('');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedRef = useRef(0);
  const pendingAudio = useRef<{ blobKey: string; duration: number } | null>(null);

  const tap = () => {
    const next = [...taps.slice(-11), performance.now()];
    setTaps(next);
    const value = tapTempoBpm(next);
    if (value) setBpm(String(value));
  };

  const toggleRecord = async () => {
    if (recState === 'recording') {
      recorderRef.current?.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const blobKey = newId('blob');
        await putBlob(blobKey, blob);
        pendingAudio.current = { blobKey, duration: (performance.now() - startedRef.current) / 1000 };
        setRecState('idle');
        setRecMsg(`Enregistrement prêt (${pendingAudio.current.duration.toFixed(1)} s) — il sera rattaché à la sauvegarde.`);
      };
      recorderRef.current = recorder;
      startedRef.current = performance.now();
      recorder.start();
      setRecState('recording');
      setRecMsg('Enregistrement en cours… clique à nouveau pour arrêter.');
    } catch {
      setRecState('error');
      setRecMsg('Micro inaccessible : permission refusée ou appareil non compatible. L’idée peut être sauvegardée sans audio.');
    }
  };

  const save = () => {
    const base = {
      title: title.trim() || 'Idée sans titre',
      description, chords,
      bpm: bpm ? Number(bpm) : undefined,
      musicalKey, mood, status, sampleIds,
      ...(pendingAudio.current
        ? { audioBlobKey: pendingAudio.current.blobKey, audioDurationSec: pendingAudio.current.duration }
        : {}),
    };
    if (idea) {
      dispatch({ type: 'idea/update', id: idea.id, patch: base });
    } else {
      dispatch({
        type: 'idea/add',
        idea: { ...base, id: newId('idea'), sourceApp: 'ideacatcher', createdAt: Date.now(), updatedAt: Date.now() },
      });
    }
    if (pendingAudio.current) {
      dispatch({
        type: 'file/register',
        file: {
          id: newId('file'), name: `Enregistrement — ${base.title}`, kind: 'enregistrement',
          sizeBytes: 0, refKind: 'idea', refId: idea?.id,
          sourceApp: 'ideacatcher', createdAt: Date.now(), updatedAt: Date.now(),
        },
      });
    }
    onClose();
  };

  return (
    <form className="editor panel" onSubmit={(e) => { e.preventDefault(); save(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <h2>{idea ? 'Modifier l’idée' : 'Nouvelle idée'}</h2>
      <label>Titre
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Boucle nocturne…" autoFocus />
      </label>
      <label>Description
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
      </label>
      <div className="form-row">
        <label>Accords
          <input value={chords} onChange={(e) => setChords(e.target.value)} placeholder="Am – F – C – G" />
        </label>
        <label>BPM
          <span className="inline">
            <input type="number" min={30} max={300} value={bpm} onChange={(e) => setBpm(e.target.value)} placeholder="—" />
            <button type="button" className="btn small" onClick={tap} aria-label="Tap tempo : clique en rythme">
              👆 Tap{taps.length > 1 ? ` (${taps.length})` : ''}
            </button>
          </span>
        </label>
        <label>Tonalité
          <select value={musicalKey} onChange={(e) => setMusicalKey(e.target.value)}>
            <option value="">— inconnue —</option>
            {keyOptions().map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
        <label>Mood
          <input value={mood} onChange={(e) => setMood(e.target.value)} placeholder="nocturne, lumineux…" />
        </label>
        <label>Statut
          <select value={status} onChange={(e) => setStatus(e.target.value as IdeaStatus)}>
            {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      </div>
      <fieldset>
        <legend>Samples rattachés (SampleVault)</legend>
        <div className="checkbox-grid">
          {state.samples.map((s) => (
            <label key={s.id} className="check">
              <input
                type="checkbox"
                checked={sampleIds.includes(s.id)}
                onChange={(e) => setSampleIds(
                  e.target.checked ? [...sampleIds, s.id] : sampleIds.filter((id) => id !== s.id),
                )}
              />
              {s.name}
            </label>
          ))}
          {state.samples.length === 0 && <span className="muted">Aucun sample pour l’instant.</span>}
        </div>
      </fieldset>
      <div className="card-actions">
        <button type="button" className={`btn small${recState === 'recording' ? ' danger' : ''}`} onClick={() => void toggleRecord()}>
          {recState === 'recording' ? '⏹ Arrêter l’enregistrement' : '🎙️ Enregistrer au micro'}
        </button>
        {recMsg && <span className={recState === 'error' ? 'error' : 'muted'} role="status">{recMsg}</span>}
      </div>
      <div className="card-actions">
        <button type="submit" className="btn primary">Sauvegarder l’idée</button>
        <button type="button" className="btn ghost" onClick={onClose}>Annuler</button>
      </div>
    </form>
  );
}
