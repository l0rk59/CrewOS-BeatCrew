/** ReleaseDeck — projets/releases : CRUD, checklist, progression, dates. */
import { useMemo, useState } from 'react';
import { useStore } from '../core/store';
import { defaultChecklist, newId, refOf } from '../core/workspace';
import type { Release, ReleaseStatus } from '../core/types';
import { CrossActions, EmptyState, RelationsList, SendToBeatCrew } from './shared';

const STATUSES: ReleaseStatus[] = ['idée', 'production', 'mix', 'mastering', 'prête', 'publiée'];
const PLATFORMS = ['Spotify', 'Apple Music', 'YouTube', 'Bandcamp', 'SoundCloud', 'Deezer', 'TikTok'];

export default function ReleaseDeck() {
  const { state, dispatch, route } = useStore();
  const [editing, setEditing] = useState<Release | null>(null);
  const [creating, setCreating] = useState(false);

  const releases = useMemo(() => {
    const list = [...state.releases].sort((a, b) => b.updatedAt - a.updatedAt);
    if (route.focusId) list.sort((a, b) => (a.id === route.focusId ? -1 : b.id === route.focusId ? 1 : 0));
    return list;
  }, [state.releases, route.focusId]);

  return (
    <div className="page">
      <header className="page-head">
        <h1>🚀 ReleaseDeck</h1>
        <p className="subtitle">Pilote tes sorties, de l’idée promue depuis IdeaCatcher au projet importé de BeatCrew.</p>
      </header>

      <div className="toolbar">
        <button type="button" className="btn primary" onClick={() => { setCreating(true); setEditing(null); }}>
          + Nouvelle release
        </button>
      </div>

      {(creating || editing) && (
        <ReleaseEditor
          key={editing?.id ?? 'new'}
          release={editing}
          onClose={() => { setCreating(false); setEditing(null); }}
        />
      )}

      {releases.length === 0 && <EmptyState>Aucune release. Promouvois une idée ou crée-en une.</EmptyState>}

      <ul className="cards">
        {releases.map((r) => {
          const done = r.checklist.filter((c) => c.done).length;
          const pct = r.checklist.length ? Math.round((done / r.checklist.length) * 100) : 0;
          const idea = r.ideaId ? state.ideas.find((i) => i.id === r.ideaId) : undefined;
          return (
            <li key={r.id} className={`card${route.focusId === r.id ? ' focused' : ''}`}>
              <div className="card-head">
                <div className="card-title">
                  <strong>{r.title}</strong>
                  <span className="muted">
                    {r.artist} · {r.status}
                    {r.releaseDate ? ` · sortie le ${new Date(`${r.releaseDate}T00:00:00`).toLocaleDateString('fr-FR')}` : ''}
                    {r.platforms.length ? ` · ${r.platforms.join(', ')}` : ''}
                    {idea ? ` · issue de l’idée « ${idea.title} »` : ''}
                  </span>
                </div>
                <span className="status-pill">{pct} %</span>
              </div>
              <div
                className="progress" role="progressbar" aria-valuenow={pct}
                aria-valuemin={0} aria-valuemax={100} aria-label={`Progression de ${r.title}`}
              >
                <div className="progress-bar" style={{ width: `${pct}%` }} />
              </div>
              <ul className="checklist">
                {r.checklist.map((item) => (
                  <li key={item.id}>
                    <label className="check">
                      <input
                        type="checkbox" checked={item.done}
                        onChange={(e) => dispatch({
                          type: 'release/update', id: r.id,
                          patch: {
                            checklist: r.checklist.map((c) =>
                              c.id === item.id ? { ...c, done: e.target.checked } : c),
                          },
                        })}
                      />
                      <span className={item.done ? 'done' : ''}>{item.label}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <RelationsList kind="release" id={r.id} />
              <div className="card-actions">
                <button type="button" className="btn small" onClick={() => { setEditing(r); setCreating(false); }}>✏️ Modifier</button>
                <SendToBeatCrew refObj={refOf('release', r)} />
                <button
                  type="button" className="btn small danger"
                  onClick={() => { if (window.confirm(`Supprimer la release « ${r.title} » ?`)) dispatch({ type: 'release/delete', id: r.id }); }}
                >
                  Supprimer
                </button>
              </div>
              <CrossActions refObj={refOf('release', r)} fromApp="releasedeck" />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ReleaseEditor({ release, onClose }: { release: Release | null; onClose: () => void }) {
  const { dispatch } = useStore();
  const [title, setTitle] = useState(release?.title ?? '');
  const [artist, setArtist] = useState(release?.artist ?? 'Lorenzo');
  const [status, setStatus] = useState<ReleaseStatus>(release?.status ?? 'production');
  const [releaseDate, setReleaseDate] = useState(release?.releaseDate ?? '');
  const [platforms, setPlatforms] = useState<string[]>(release?.platforms ?? ['Spotify']);

  const save = () => {
    const patch = { title: title.trim() || 'Release sans titre', artist, status, releaseDate, platforms };
    if (release) dispatch({ type: 'release/update', id: release.id, patch });
    else dispatch({
      type: 'release/add',
      release: {
        ...patch, id: newId('release'), checklist: defaultChecklist(),
        sourceApp: 'releasedeck', createdAt: Date.now(), updatedAt: Date.now(),
      },
    });
    onClose();
  };

  return (
    <form className="editor panel" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <h2>{release ? 'Modifier la release' : 'Nouvelle release'}</h2>
      <div className="form-row">
        <label>Titre
          <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </label>
        <label>Artiste
          <input value={artist} onChange={(e) => setArtist(e.target.value)} />
        </label>
        <label>Statut
          <select value={status} onChange={(e) => setStatus(e.target.value as ReleaseStatus)}>
            {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label>Date de sortie
          <input type="date" value={releaseDate} onChange={(e) => setReleaseDate(e.target.value)} />
        </label>
      </div>
      <fieldset>
        <legend>Plateformes</legend>
        <div className="checkbox-grid">
          {PLATFORMS.map((p) => (
            <label key={p} className="check">
              <input
                type="checkbox" checked={platforms.includes(p)}
                onChange={(e) => setPlatforms(
                  e.target.checked ? [...platforms, p] : platforms.filter((x) => x !== p),
                )}
              />
              {p}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="card-actions">
        <button type="submit" className="btn primary">Sauvegarder</button>
        <button type="button" className="btn ghost" onClick={onClose}>Annuler</button>
      </div>
    </form>
  );
}
