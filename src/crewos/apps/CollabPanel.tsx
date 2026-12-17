/** Collaboration (point 5) : invitation, partage ciblé, commentaires timeline.
 * Transport réel : bundle fichier. Aucun serveur déployé — dit dans l'UI. */
import { useEffect, useRef, useState } from 'react';
import {
  addComment, COLLAB_ROLES, createInvite, emptyCollabDoc, joinDoc, parseInvite,
  replyToComment, resolveComment, type CollabDoc, type CollabRole,
} from '../../collab/collab';
import { db, type ProjectInfo } from '../../state/db';
import { downloadFile } from './shared';

const NAME_KEY = 'crewos-collab-name';
const ROLE_KEY = 'crewos-collab-roles';

function loadRoles(): Record<string, CollabRole> {
  try { return JSON.parse(localStorage.getItem(ROLE_KEY) ?? '{}') as Record<string, CollabRole>; }
  catch { return {}; }
}

export default function CollabPanel({ projects, onImported }: {
  projects: ProjectInfo[];
  onImported: () => void | Promise<void>;
}) {
  const [projectId, setProjectId] = useState('');
  const [doc, setDoc] = useState<CollabDoc | null>(null);
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? 'Lorenzo');
  const [roles, setRoles] = useState<Record<string, CollabRole>>(loadRoles);
  const [inviteRole, setInviteRole] = useState<Exclude<CollabRole, 'owner'>>('commenter');
  const [inviteLink, setInviteLink] = useState('');
  const [inviteInput, setInviteInput] = useState('');
  const [commentText, setCommentText] = useState('');
  const [commentStep, setCommentStep] = useState('');
  const [msg, setMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const project = projects.find((p) => p.id === projectId) ?? projects[0];
  const myRole: CollabRole = project ? (roles[project.id] ?? 'owner') : 'owner';

  useEffect(() => {
    if (!project) return;
    let alive = true;
    void db.loadCollabDoc(project.id).then((loaded) => { if (alive) setDoc(loaded); }).catch(() => { if (alive) setDoc(null); });
    return () => { alive = false; };
  }, [project?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const persist = async (next: CollabDoc, message: string) => {
    await db.saveCollabDoc(next);
    setDoc(next);
    setMsg(message);
  };

  const ensureDoc = (): CollabDoc => doc ?? emptyCollabDoc(project!.id, project!.name, name);

  const makeInvite = () => {
    if (!project) return;
    try {
      const { link } = createInvite({
        projectId: project.id, projectName: project.name, role: inviteRole,
        inviterName: name, inviterRole: myRole,
      });
      setInviteLink(link);
      setMsg(`Invitation ${COLLAB_ROLES[inviteRole].label} créée (14 jours). Envoie le lien en privé, avec le bundle de partage ci-dessous : le lien seul ne contient pas le projet.`);
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };

  const acceptInvite = async () => {
    const parsed = parseInvite(inviteInput);
    if (!parsed.ok) { setMsg(parsed.error); return; }
    const { invite } = parsed;
    const nextRoles = { ...roles, [invite.projectId]: invite.role };
    setRoles(nextRoles);
    localStorage.setItem(ROLE_KEY, JSON.stringify(nextRoles));
    const existing = await db.loadCollabDoc(invite.projectId).catch(() => null);
    const base = existing ?? emptyCollabDoc(invite.projectId, invite.projectName, invite.inviterName);
    await db.saveCollabDoc(joinDoc(base, name, invite.role));
    setProjectId(invite.projectId);
    setMsg(`Invitation acceptée : rôle ${COLLAB_ROLES[invite.role].label} sur « ${invite.projectName} ». Importe maintenant le bundle de partage reçu pour obtenir le projet et ses commentaires.`);
  };

  const shareBundle = async () => {
    if (!project) return;
    try {
      downloadFile(`partage-${project.name.replace(/[^\w-]+/g, '_')}.bundle.json`, await db.exportCollabBundle(project.id));
      setMsg('Bundle de partage exporté : projet + commentaires + samples référencés. Envoie-le à ton invité (partage, mail…) ; il l’importe ici, fusion sans écrasement.');
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };

  const importBundle = async (file: File) => {
    try {
      const result = await db.importSyncBundle(await file.text());
      setMsg(`Partage importé depuis ${result.fromDevice} : ${result.report.added} version(s), ${result.appliedProjects.length} projet(s) à jour, commentaires fusionnés sans perte.`);
      await onImported();
      if (project) setDoc(await db.loadCollabDoc(project.id));
    } catch (e) { setMsg(`Import refusé : ${e instanceof Error ? e.message : String(e)}`); }
  };

  const submitComment = async () => {
    if (!project) return;
    try {
      const step = commentStep.trim() === '' ? undefined : Number(commentStep);
      const next = addComment(ensureDoc(), {
        author: name, role: myRole, text: commentText,
        ...(step !== undefined && Number.isFinite(step) ? { atStep: step } : {}),
      });
      setCommentText('');
      await persist(next, 'Commentaire ajouté au fil (versionné dans le DAG, partagé au prochain bundle).');
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <section className="panel" id="panneau-collab" tabIndex={-1} aria-label="Collaboration">
      <h2>👥 Collaboration — partage, invitations, commentaires</h2>
      <p>
        Partage un projet avec un rôle (éditeur, commentateur, lecteur), reçois des
        commentaires ancrés sur la timeline. Transport actuel : <strong>bundle fichier</strong>,
        fusion DAG sans perte. Aucun serveur de collaboration n’est déployé : rien ne part
        tout seul vers internet.
      </p>
      <div className="form-row">
        <label>Ton nom
          <input value={name} onChange={(e) => { setName(e.target.value); localStorage.setItem(NAME_KEY, e.target.value); }} />
        </label>
        <label>Projet
          <select value={project?.id ?? ''} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        {project && <span className="muted">Ton rôle : {COLLAB_ROLES[myRole].label}</span>}
      </div>
      {project && (
        <>
          <div className="form-row">
            <label>Rôle invité
              <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as Exclude<CollabRole, 'owner'>)}>
                <option value="editor">Éditeur</option>
                <option value="commenter">Commentateur</option>
                <option value="viewer">Lecteur</option>
              </select>
            </label>
            <button type="button" className="btn" onClick={makeInvite}>Créer une invitation</button>
            <button type="button" className="btn primary" onClick={() => void shareBundle()}>Exporter le bundle de partage</button>
            <button type="button" className="btn" onClick={() => fileRef.current?.click()}>Importer un partage reçu</button>
            <input ref={fileRef} type="file" accept=".json,application/json" className="sr-only"
              aria-label="Choisir un bundle de partage à importer"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void importBundle(f); e.target.value = ''; }} />
          </div>
          {inviteLink && (
            <div className="form-row">
              <label>Lien d’invitation (à envoyer en privé)
                <input readOnly value={inviteLink} onFocus={(e) => e.target.select()} />
              </label>
            </div>
          )}
          <div className="form-row">
            <label>Coller une invitation reçue
              <input value={inviteInput} onChange={(e) => setInviteInput(e.target.value)} placeholder="beatcrew://invite/…" />
            </label>
            <button type="button" className="btn" onClick={() => void acceptInvite()}>Accepter l’invitation</button>
          </div>
          <h3>Commentaires timeline ({doc?.comments.length ?? 0})</h3>
          {!doc?.comments.length && <p className="muted">Aucun commentaire pour l’instant.</p>}
          <ul className="feed">
            {(doc?.comments ?? []).map((c) => (
              <li key={c.id}>
                <div className="feed-item static">
                  <strong>{c.author}</strong>
                  <span className="muted">
                    {c.atStep !== undefined ? ` · pas ${c.atStep}` : ''}{c.atSec !== undefined ? ` · ${c.atSec}s` : ''}
                    {c.resolved ? ` · résolu${c.resolvedBy ? ` par ${c.resolvedBy}` : ''}` : ' · ouvert'}
                  </span>
                  <p>{c.text}</p>
                  {c.replies.map((r) => <p key={r.id} className="muted">↳ {r.author} : {r.text}</p>)}
                  <span className="card-actions">
                    <button type="button" className="btn small ghost" onClick={() => void persist(resolveComment(ensureDoc(), c.id, name, !c.resolved), c.resolved ? 'Commentaire rouvert.' : 'Commentaire résolu.')}>
                      {c.resolved ? 'Rouvrir' : 'Résoudre'}
                    </button>
                    <button type="button" className="btn small ghost" onClick={() => {
                      const text = window.prompt('Ta réponse :');
                      if (!text) return;
                      try { void persist(replyToComment(ensureDoc(), c.id, { author: name, role: myRole, text }), 'Réponse ajoutée.'); }
                      catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
                    }}>Répondre</button>
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <div className="form-row">
            <label>Commentaire
              <input value={commentText} onChange={(e) => setCommentText(e.target.value)} placeholder="Ex. la basse écrase le kick ici" />
            </label>
            <label>Pas (optionnel)
              <input value={commentStep} onChange={(e) => setCommentStep(e.target.value)} inputMode="numeric" placeholder="64" />
            </label>
            <button type="button" className="btn primary" onClick={() => void submitComment()}>Commenter</button>
          </div>
        </>
      )}
      {msg && <p role="status" className="sent-note">{msg}</p>}
    </section>
  );
}
