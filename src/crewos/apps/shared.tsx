/** Composants partagés entre modules CrewOS. */
import { useState } from 'react';
import { errorFr } from '../../core/util';
import { AGENTS } from '../core/agents';
import { exportCrewLink } from '../core/crewlink';
import { useStore } from '../core/store';
import { relationsFor } from '../core/workspace';
import { resolveEntityApp } from '../core/connectivity';
import type { AppId, EntityRef } from '../core/types';
import { APP_LABELS, KIND_LABELS } from '../core/types';
import { saveFile } from '../../platform';
import { useStore as useBeatStore } from '../../state/store';

export function formatBytes(n: number): string {
  if (!n) return '—';
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} Ko`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} Mo`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} Go`;
}

export function formatDate(ts: number): string {
  return new Date(ts).toLocaleString('fr-FR', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

export function Waveform({ peaks, playing }: { peaks: number[]; playing?: boolean }) {
  const bars = peaks.length ? peaks : [0.2];
  return (
    <svg
      className={`waveform${playing ? ' playing' : ''}`}
      viewBox={`0 0 ${bars.length * 3} 40`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {bars.map((p, i) => {
        const h = Math.max(2, p * 38);
        return <rect key={i} x={i * 3} y={(40 - h) / 2} width={2} height={h} rx={1} />;
      })}
    </svg>
  );
}

export function TagList({ tags }: { tags: string[] }) {
  if (!tags.length) return null;
  return (
    <span className="tags">
      {tags.map((t) => (
        <span key={t} className="tag">#{t}</span>
      ))}
    </span>
  );
}

/** Relations visibles d'un objet, cliquables vers l'autre module. */
export function RelationsList({ kind, id }: { kind: EntityRef['kind']; id: string }) {
  const { state, navigate } = useStore();
  const rels = relationsFor(state, kind, id);
  if (!rels.length) return null;
  return (
    <div className="relations">
      <span className="relations-title">Liens :</span>
      {rels.map((r) => {
        const other = r.from.id === id && r.from.kind === kind ? r.to : r.from;
        return (
          <button
            key={r.id}
            type="button"
            className="relation-chip"
            title={`${r.label} — ouvrir dans ${APP_LABELS[resolveEntityApp(state, other)]}`}
            onClick={() => navigate(resolveEntityApp(state, other), other.id)}
          >
            {KIND_LABELS[other.kind]} · {other.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Actions d'interconnexion génériques : envoyer un objet vers un agent
 * ou le documenter dans MindCrew. Utilisées par tous les modules.
 */
export function CrossActions({ refObj, fromApp }: { refObj: EntityRef; fromApp: AppId }) {
  const { dispatch, navigate } = useStore();
  const [agentId, setAgentId] = useState('production');
  const [sent, setSent] = useState('');

  return (
    <div className="cross-actions">
      <label className="sr-only" htmlFor={`agent-${refObj.id}`}>Choisir un agent</label>
      <select
        id={`agent-${refObj.id}`}
        value={agentId}
        onChange={(e) => setAgentId(e.target.value)}
      >
        {AGENTS.map((a) => (
          <option key={a.id} value={a.id}>{a.emoji} {a.name} — {a.role}</option>
        ))}
      </select>
      <button
        type="button"
        className="btn small"
        onClick={() => {
          dispatch({
            type: 'cross/sendToAgent', agentId,
            prompt: `Que me conseilles-tu sur « ${refObj.label} » ?`,
            context: [refObj], fromApp,
          });
          setSent('Agent consulté ✓');
          navigate('agenthub');
        }}
      >
        Demander à l’agent
      </button>
      <button
        type="button"
        className="btn small ghost"
        onClick={() => {
          dispatch({ type: 'cross/sendToMind', ref: refObj, fromApp });
          setSent('Documenté dans MindCrew ✓');
        }}
      >
        Vers MindCrew
      </button>
      {sent && <span className="sent-note" role="status">{sent}</span>}
    </div>
  );
}

/** Options du niveau d'autonomie (mêmes libellés partout). */
export function AutonomyOptions() {
  return (
    <>
      <option value="manuel">Manuel</option><option value="assisté">Assisté</option>
      <option value="autonome créatif">Autonome créatif</option><option value="autonome studio">Autonome studio</option>
    </>
  );
}

/** Note de statut discrète des panneaux modules (rendue si msg non vide). */
export function SentNote({ msg }: { msg: string }) {
  return msg ? <p role="status" className="sent-note">{msg}</p> : null;
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon" aria-hidden="true">○</span>
      <span>{children}</span>
    </div>
  );
}

export function downloadFile(filename: string, content: string | Blob, mime = 'application/json') {
  // Même chemin que les exports BeatCrew : bridge Electron, partage
  // Android, téléchargement web. Avant, un <a download> nu ne
  // produisait aucun fichier retrouvable sur le Xiaomi, en silence.
  void (async () => {
    try {
      const blob = typeof content === 'string' ? new Blob([content], { type: mime }) : content;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const where = await saveFile(filename, bytes, mime);
      if (where) useBeatStore.getState().toast(`Fichier ${filename} : ${where}.`);
    } catch (e) {
      useBeatStore.getState().toast(
        `Export ${filename} impossible : ${errorFr(e)}`,
        'error',
      );
    }
  })();
}

/**
 * « Envoyer à BeatCrew » : export CrewLink ciblé d'un objet (métadonnées,
 * sans audio brut ni secret). BeatCrew l'importe de son côté.
 */
export function SendToBeatCrew({ refObj }: { refObj: EntityRef }) {
  const { state } = useStore();
  const [sent, setSent] = useState(false);
  return (
    <>
      <button
        type="button"
        className="btn small ghost"
        title="Télécharge un fichier .crewlink.json ciblé à importer dans BeatCrew"
        onClick={() => {
          const doc = exportCrewLink(state, { only: [refObj] });
          const safe = refObj.label.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'objet';
          downloadFile(`crewos-vers-beatcrew-${safe}.crewlink.json`, JSON.stringify(doc, null, 2));
          setSent(true);
        }}
      >
        🎧 Envoyer à BeatCrew
      </button>
      {sent && <span className="sent-note" role="status">Fichier CrewLink téléchargé ✓</span>}
    </>
  );
}

/**
 * Carte « Proposition de la crew » : chaque écran montre d'abord ce que les
 * agents ont décidé/préparé, pas un formulaire vide. Lorenzo garde (1 tap),
 * demande autre chose, jette, ou personnalise — jamais obligé de remplir.
 */
export function CrewProposalCard({
  title, notes, rationale, agentLabel, onKeep, onOther, onDiscard, keepLabel = 'Garder',
}: {
  title: string;
  notes: string;
  rationale: string;
  agentLabel: string;
  onKeep: () => void;
  onOther?: () => void;
  onDiscard?: () => void;
  keepLabel?: string;
}) {
  return (
    <section className="panel crew-proposal" aria-label="Proposition de la crew">
      <h2>🤖 Proposition de la crew — déjà paramétrée</h2>
      <p><strong>{title}</strong></p>
      <p>{notes}</p>
      <p className="muted">{agentLabel} · {rationale}</p>
      <div className="card-actions">
        <button type="button" className="btn primary" onClick={onKeep}>{keepLabel}</button>
        {onOther && <button type="button" className="btn" onClick={onOther}>Autre proposition</button>}
        {onDiscard && <button type="button" className="btn ghost" onClick={onDiscard}>Jeter</button>}
      </div>
      <p className="muted">Tu n’as rien à remplir : garde, jette, ou personnalise plus bas seulement si tu veux.</p>
    </section>
  );
}
