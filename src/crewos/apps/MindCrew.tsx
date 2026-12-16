/** MindCrew — second cerveau : notes, tags, [[liens]], backlinks, mini-graphe. */
import { useMemo, useState } from 'react';
import { useStore } from '../core/store';
import { backlinks, extractWikiLinks, newId, noteByTitle, refOf } from '../core/workspace';
import type { Note } from '../core/types';
import { CrewProposalCard, CrossActions, EmptyState, RelationsList, SendToBeatCrew, TagList } from './shared';
import { crewIdeaProposal } from '../core/crewDefaults';
import { confirmAction } from '../../platform';

export default function MindCrew() {
  const { state, dispatch, route, navigate } = useStore();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Note | null>(null);
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [noteHidden, setNoteHidden] = useState(false);
  const crewNote = crewIdeaProposal(state);

  const notes = useMemo(() => {
    let list = [...state.notes].sort((a, b) => b.updatedAt - a.updatedAt);
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((n) => `${n.title} ${n.body} ${n.tags.join(' ')}`.toLowerCase().includes(q));
    if (route.focusId) list.sort((a, b) => (a.id === route.focusId ? -1 : b.id === route.focusId ? 1 : 0));
    return list;
  }, [state.notes, query, route.focusId]);

  const selected = state.notes.find((n) => n.id === (selectedId ?? route.focusId)) ?? notes[0];

  return (
    <div className="page">
      <header className="page-head">
        <h1>🧠 MindCrew</h1>
        <p className="subtitle">
          Ton second cerveau musical. Lie tes notes avec <code>[[Titre de la note]]</code> ;
          les backlinks et le graphe se construisent tout seuls. Notes privées = données
          sensibles : l’IA les traite en local d’abord (mode hybride).
        </p>
      </header>

      {!noteHidden && (
        <CrewProposalCard
          title={`Note de la crew — direction du moment (${crewNote.mood})`}
          notes={`${crewNote.description} Liens suggérés : [[${crewNote.title}]] et tes idées récentes. La crew a tout rédigé ; garde ou jette.`}
          rationale="Synthèse déjà écrite à partir de ton goût et de la rotation musique du monde."
          agentLabel="Maestro (production)"
          keepLabel="Garder la note de la crew"
          onKeep={() => {
            const now = Date.now();
            dispatch({ type: 'note/add', note: {
              id: newId('note'), title: `Direction du moment — ${crewNote.title}`,
              body: `${crewNote.description}\n\n[[${crewNote.title}]]`,
              tags: ['crew', crewNote.mood], sourceApp: 'mindcrew', createdAt: now, updatedAt: now,
            }});
            setNoteHidden(true);
          }}
          onDiscard={() => setNoteHidden(true)}
        />
      )}

      <div className="toolbar">
        <input
          type="search" aria-label="Rechercher une note" placeholder="Rechercher dans les notes…"
          value={query} onChange={(e) => setQuery(e.target.value)}
        />
        <button type="button" className="btn primary" onClick={() => { setCreating(true); setEditing(null); }}>
          + Nouvelle note
        </button>
      </div>

      {(creating || editing) && (
        <NoteEditor
          key={editing?.id ?? 'new'}
          note={editing}
          onClose={() => { setCreating(false); setEditing(null); }}
        />
      )}

      <NoteGraph onSelect={(id) => { setSelectedId(id); navigate('mindcrew', id); }} />

      {notes.length === 0 && <EmptyState>Aucune note — garde celle de la crew ci-dessus en 1 tap, ou écris la tienne si tu veux.</EmptyState>}

      <ul className="cards">
        {notes.map((note) => {
          const links = extractWikiLinks(note.body);
          const backs = backlinks(state, note);
          const isSelected = selected?.id === note.id;
          return (
            <li key={note.id} className={`card${route.focusId === note.id ? ' focused' : ''}`}>
              <div className="card-head">
                <button type="button" className="card-title as-button" onClick={() => setSelectedId(note.id)}>
                  <strong>{note.title}</strong>
                  <TagList tags={note.tags} />
                </button>
                <span className="muted small">{new Date(note.updatedAt).toLocaleDateString('fr-FR')}</span>
              </div>
              <NoteBody body={note.body} />
              {links.length > 0 && (
                <div className="attached">
                  <span className="muted">Liens sortants :</span>
                  {links.map((title) => {
                    const target = noteByTitle(state, title);
                    return target ? (
                      <button key={title} type="button" className="relation-chip" onClick={() => { setSelectedId(target.id); navigate('mindcrew', target.id); }}>
                        [[{title}]]
                      </button>
                    ) : (
                      <button
                        key={title} type="button" className="relation-chip missing"
                        title="Note inexistante : clique pour la créer"
                        onClick={() => dispatch({
                          type: 'note/add',
                          note: {
                            id: newId('note'), title, body: '', tags: [],
                            sourceApp: 'mindcrew', createdAt: Date.now(), updatedAt: Date.now(),
                          },
                        })}
                      >
                        [[{title}]] +
                      </button>
                    );
                  })}
                </div>
              )}
              {backs.length > 0 && (
                <div className="attached">
                  <span className="muted">Citée par :</span>
                  {backs.map((b) => (
                    <button key={b.id} type="button" className="relation-chip" onClick={() => { setSelectedId(b.id); navigate('mindcrew', b.id); }}>
                      {b.title}
                    </button>
                  ))}
                </div>
              )}
              <RelationsList kind="note" id={note.id} />
              <div className="card-actions">
                <button type="button" className="btn small" onClick={() => { setEditing(note); setCreating(false); }}>✏️ Modifier</button>
                <SendToBeatCrew refObj={refOf('note', note)} />
                <button
                  type="button" className="btn small danger"
                  onClick={() => { if (confirmAction(`Supprimer la note « ${note.title} » ?`)) dispatch({ type: 'note/delete', id: note.id }); }}
                >
                  Supprimer
                </button>
                {isSelected && <span className="sent-note">note sélectionnée</span>}
              </div>
              <CrossActions refObj={refOf('note', note)} fromApp="mindcrew" />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function NoteBody({ body }: { body: string }) {
  if (!body.trim()) return <p className="muted">(note vide)</p>;
  return (
    <div className="note-body">
      {body.split('\n').map((line, i) => <p key={i}>{line || ' '}</p>)}
    </div>
  );
}

function NoteEditor({ note, onClose }: { note: Note | null; onClose: () => void }) {
  const { dispatch } = useStore();
  const [title, setTitle] = useState(note?.title ?? '');
  const [body, setBody] = useState(note?.body ?? '');
  const [tags, setTags] = useState(note?.tags.join(', ') ?? '');

  const save = () => {
    const patch = {
      title: title.trim() || 'Note sans titre',
      body,
      tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
    };
    if (note) dispatch({ type: 'note/update', id: note.id, patch });
    else dispatch({
      type: 'note/add',
      note: { ...patch, id: newId('note'), sourceApp: 'mindcrew', createdAt: Date.now(), updatedAt: Date.now() },
    });
    onClose();
  };

  return (
    <form className="editor panel" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <h2>{note ? 'Modifier la note' : 'Nouvelle note'}</h2>
      <label>Titre
        <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </label>
      <label>Contenu (liens avec [[Titre]])
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={6} />
      </label>
      <label>Tags (virgules)
        <input value={tags} onChange={(e) => setTags(e.target.value)} />
      </label>
      <div className="card-actions">
        <button type="submit" className="btn primary">Sauvegarder</button>
        <button type="button" className="btn ghost" onClick={onClose}>Annuler</button>
      </div>
    </form>
  );
}

/** Mini-graphe SVG des notes et de leurs [[liens]]. */
function NoteGraph({ onSelect }: { onSelect: (id: string) => void }) {
  const { state } = useStore();
  const notes = state.notes.slice(0, 24);
  if (notes.length < 2) return null;
  const W = 640;
  const H = 260;
  const pos = new Map<string, { x: number; y: number }>();
  notes.forEach((n, i) => {
    const angle = (i / notes.length) * Math.PI * 2;
    pos.set(n.id, {
      x: W / 2 + Math.cos(angle) * (W / 2 - 90),
      y: H / 2 + Math.sin(angle) * (H / 2 - 40),
    });
  });
  const edges: { from: string; to: string }[] = [];
  for (const n of notes) {
    for (const title of extractWikiLinks(n.body)) {
      const target = noteByTitle(state, title);
      if (target && pos.has(target.id) && target.id !== n.id) edges.push({ from: n.id, to: target.id });
    }
  }
  return (
    <section className="panel" aria-label="Graphe des notes">
      <h2>🕸️ Graphe MindCrew</h2>
      <svg viewBox={`0 0 ${W} ${H}`} className="graph" role="img" aria-label={`${notes.length} notes, ${edges.length} liens`}>
        {edges.map((e, i) => {
          const a = pos.get(e.from)!;
          const b = pos.get(e.to)!;
          return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="graph-edge" />;
        })}
        {notes.map((n) => {
          const p = pos.get(n.id)!;
          return (
            <g key={n.id} className="graph-node" onClick={() => onSelect(n.id)}>
              <circle cx={p.x} cy={p.y} r={9} />
              <text x={p.x} y={p.y - 14} textAnchor="middle">
                {n.title.length > 22 ? `${n.title.slice(0, 22)}…` : n.title}
              </text>
            </g>
          );
        })}
      </svg>
    </section>
  );
}
