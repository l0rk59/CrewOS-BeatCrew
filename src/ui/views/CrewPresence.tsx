// CrewPresence — la « crew vivante » réutilisable (direction C).
//
// Rend les 12 agents réels de `CREW` (src/agents/types.ts) comme une équipe
// au travail : avatar initiales coloré, nom, rôle, état réel dérivé des
// événements `AgentEvent` du log (start / info / think / tool / done / warn /
// error), dernier message, et détail au tap/clic (rôle, skills, dernier
// message). Aucune donnée inventée : sans log, tout le monde est « En
// attente ».
//
// API (props simples, composant pur — il ne lit pas le store) :
//
//   <CrewPresence log={log} busy={busy} />            // grille complète + détail
//   <CrewStrip log={log} busy={busy} />               // bandeau compact (avatars)
//   <AgentCard id="drums" state="working" last={e} /> // carte unitaire
//
// Props communes (CrewPresence / CrewStrip) :
//   log?: AgentEvent[]        événements réels (défaut : aucun)
//   busy?: boolean            génération en cours (défaut : false)
//   selectedId?: AgentId|null agent dont le détail est ouvert (contrôlé) ;
//                             omis = état interne géré par le composant
//   onSelectAgent?: (id: AgentId | null) => void
//                             appelé à l'ouverture/fermeture du détail
//   className?: string        classe ajoutée à la racine
// CrewPresence en plus :
//   title?: string            titre visible (défaut : « L’équipe »)
//   badge?: ReactNode         contenu libre à droite du titre (ex. projet)
//   statusText?: string       remplace le statut calculé sous le titre
//
// Le parent peut brancher CrewStrip n'importe où (accueil, studio, mix…) en
// lui passant `log` et `busy` du store ; le détail agent suit gratuitement.
// Styles : ./agents-crew.css (importé ici, donc embarqué avec le composant).

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CREW, type AgentEvent, type AgentId } from '../../agents/types';
import './agents-crew.css';

export type CrewAgentState = 'idle' | 'working' | 'done' | 'warn' | 'error';

export const CREW_AGENT_IDS = Object.keys(CREW) as AgentId[];

export const CREW_STATE_LABEL: Record<CrewAgentState, string> = {
  idle: 'En attente',
  working: 'Au travail',
  done: 'Terminé',
  warn: 'À surveiller',
  error: 'Bloqué',
};

export interface CrewAgentStatus {
  state: CrewAgentState;
  /** dernier événement réel de l'agent, s'il a déjà parlé */
  last?: AgentEvent;
  /** nombre d'interventions dans le log */
  count: number;
}

/**
 * État réel de chaque agent, dérivé uniquement du log.
 * « Au travail » = génération en cours et agent intervenu dans les dernières
 * secondes du log (référence = dernier événement, jamais Date.now() au rendu)
 * ou resté sur un événement start/think. Sinon l'état suit son dernier
 * événement : done → Terminé, warn → À surveiller, error → Bloqué.
 */
export function deriveCrewStatus(log: AgentEvent[], busy: boolean): Record<AgentId, CrewAgentStatus> {
  const out = {} as Record<AgentId, CrewAgentStatus>;
  for (const id of CREW_AGENT_IDS) out[id] = { state: 'idle', count: 0 };
  for (const e of log) {
    // inf22 a11y/robustesse : un id d'agent inconnu (log d'une version
    // antérieure, événement externe) crashait tout l'écran Créer
    // (« Cannot set properties of undefined (setting 'last') » en
    // console, mesuré en sonde). On ignore l'événement orphelin, les
    // 12 agents réels gardent leur état.
    const slot = out[e.agent];
    if (!slot) continue;
    slot.last = e;
    slot.count += 1;
  }
  const recent = new Set<AgentId>();
  if (busy && log.length > 0) {
    const latest = log[log.length - 1]!.time;
    for (let i = log.length - 1; i >= 0 && i >= log.length - 6; i--) {
      if (latest - log[i]!.time < 8000) recent.add(log[i]!.agent);
    }
  }
  for (const id of CREW_AGENT_IDS) {
    const s = out[id];
    const kind = s.last?.kind;
    if (kind === 'error') s.state = 'error';
    else if (kind === 'warn') s.state = 'warn';
    else if (busy && (recent.has(id) || kind === 'start' || kind === 'think')) s.state = 'working';
    else if (kind === 'done' || (!busy && kind !== undefined)) s.state = 'done';
    else s.state = 'idle';
  }
  return out;
}

/** Texte court d'un événement, tel qu'on le montre sur une carte / un détail. */
export function crewEventText(e: AgentEvent): string {
  if (e.kind === 'think') return e.text || 'Réfléchit…';
  return e.text;
}

export function AgentAvatar({ id, size = 40, state }: { id: AgentId; size?: number; state?: CrewAgentState }) {
  // inf22 : id inconnu (log hérité) = avatar neutre, jamais un crash.
  const a = CREW[id] ?? { name: 'Agent', color: '#8a93a8' };
  return (
    <span
      className={`cp-avatar${state ? ` is-${state}` : ''}`}
      style={{ background: a.color, width: size, height: size, fontSize: Math.round(size * 0.36), ['--cp-c' as string]: a.color }}
      aria-hidden="true"
    >
      {a.name.slice(0, 2).toUpperCase()}
      {state && state !== 'idle' && <span className={`cp-dot is-${state}`} />}
    </span>
  );
}

export interface AgentCardProps {
  id: AgentId;
  state?: CrewAgentState;
  /** dernier message réel de l'agent (affiché en aperçu) */
  last?: AgentEvent;
  selected?: boolean;
  onSelect?: (id: AgentId) => void;
}

/** Carte agent unitaire : avatar, nom, rôle, état, dernier message. Bouton si onSelect. */
/** Aperçu tronqué DANS le DOM (texte visible = texte mesuré par axe) ;
 *  le message complet est dans le détail au tap. Un line-clamp CSS
 *  clippe le texte et axe classe le contraste « incomplete » (CI #16). */
export function shortPreview(text: string, max = 140): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export function AgentCard({ id, state = 'idle', last, selected, onSelect }: AgentCardProps) {
  // inf23 : même garde que l'avatar (id hérité = neutre, pas un crash)
  const a = CREW[id] ?? { name: 'Agent', role: '', skills: '', color: '#8a93a8' };
  const inner = (
    <>
      <AgentAvatar id={id} size={42} state={state} />
      <span className="cp-card-main">
        <span className="cp-card-top">
          <b>{a.name}</b>
          <span className={`cp-pill is-${state}`}>{CREW_STATE_LABEL[state]}</span>
        </span>
        <span className="cp-card-role">{a.role}</span>
        <span className="cp-card-last">{shortPreview(last ? crewEventText(last) : a.skills)}</span>
      </span>
    </>
  );
  const cls = `cp-card is-${state}${selected ? ' is-selected' : ''}`;
  const style = { ['--cp-c' as string]: a.color };
  if (!onSelect) return <div className={cls} style={style}>{inner}</div>;
  return (
    <button className={cls} style={style} aria-pressed={!!selected} onClick={() => onSelect(id)}>
      {inner}
    </button>
  );
}

interface CrewCommonProps {
  log?: AgentEvent[];
  busy?: boolean;
  selectedId?: AgentId | null;
  onSelectAgent?: (id: AgentId | null) => void;
  className?: string;
}

/** Sélection contrôlée ou interne, partagée par CrewPresence et CrewStrip. */
function useCrewSelection(props: CrewCommonProps) {
  const [internal, setInternal] = useState<AgentId | null>(null);
  const selected = props.selectedId !== undefined ? props.selectedId : internal;
  const select = (id: AgentId | null) => {
    if (props.selectedId === undefined) setInternal(id);
    props.onSelectAgent?.(id);
  };
  return { selected, select };
}

/** Détail agent : bottom sheet mobile, dialogue centré desktop. */
function AgentSheet({ id, status, onClose }: { id: AgentId; status: CrewAgentStatus; onClose: () => void }) {
  const a = CREW[id];
  const closeRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  // inf23 a11y : onClose change d'identité à chaque rendu du parent
  // (select recréé, log qui bouge pendant la génération) — l'effet
  // [onClose] se rejouait à chaque rendu, rendait le focus à
  // l'ouvreur puis le reprenait sur « Fermer » : impossible de
  // rester sur le résumé Détails pendant une création. Ref à jour
  // par effet, effet principal monté une seule fois.
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });
  useEffect(() => {
    // aria-modal promet un dialogue modal : focus initial dedans, Tab
    // piégé dans la feuille, et focus rendu à l'élément qui l'a ouverte
    // à la fermeture (clavier/lecteur d'écran, vague 4 finale).
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const sheet = sheetRef.current;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onCloseRef.current(); return; }
      if (e.key !== 'Tab' || !sheetRef.current) return;
      // offsetParent vaut null sous un ancêtre fixed (la feuille) :
      // le filtre d'origine vidait la liste, le piège ne piégeait rien.
      const focusables = [...sheetRef.current.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])',
      )].filter((el) => !el.hasAttribute('disabled') && el.getClientRects().length > 0);
      if (!focusables.length) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      // Focus échappé de la feuille (clic fond, rendu) : Tab le ramène
      // dedans au lieu de parcourir l'écran recouvert (aria-modal).
      if (!sheetRef.current.contains(document.activeElement)) {
        e.preventDefault(); (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      // Rendre le focus seulement s'il est encore dans la feuille ou
      // perdu : ne pas le voler à un élément focalisé entre-temps.
      if (!document.activeElement || document.activeElement === document.body
        || sheet?.contains(document.activeElement)) opener?.focus();
    };
  }, []);
  return (
    <div className="cp-sheet-bg" onClick={onClose}>
      <div
        ref={sheetRef}
        className="cp-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cp-sheet-name"
        style={{ ['--cp-c' as string]: a.color }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cp-sheet-head">
          <AgentAvatar id={id} size={56} state={status.state} />
          <div className="cp-sheet-title">
            <h3 id="cp-sheet-name">{a.name}</h3>
            <p>{a.role}</p>
            <span className={`cp-pill is-${status.state}`}>{CREW_STATE_LABEL[status.state]}</span>
          </div>
          <button ref={closeRef} className="cp-sheet-close" onClick={onClose}>Fermer</button>
        </div>
        <p className="cp-sheet-skills">{a.skills}</p>
        {status.last ? (
          <div className="cp-sheet-last">
            <p className="cp-sheet-last-label">
              Dernier message{status.count > 1 ? ` · ${status.count} interventions` : ''}
            </p>
            <p>{crewEventText(status.last)}</p>
            {status.last.detail && (
              <details>
                <summary>Détails</summary>
                <pre>{status.last.detail}</pre>
              </details>
            )}
          </div>
        ) : (
          <p className="cp-sheet-last-label">Pas encore intervenu sur ce morceau.</p>
        )}
      </div>
    </div>
  );
}

/**
 * Bandeau crew compact : les 12 avatars en rangée défilante, état en anneau
 * + point, nom sous l'avatar. Tap = détail. Pensé pour rester visible
 * partout (accueil, studio, mix, haut de l'écran Créer mobile).
 */
export function CrewStrip(props: CrewCommonProps) {
  const { log = [], busy = false, className } = props;
  const status = useMemo(() => deriveCrewStatus(log, busy), [log, busy]);
  const { selected, select } = useCrewSelection(props);
  return (
    <div className={`cp-strip${className ? ` ${className}` : ''}`}>
      <div className="cp-strip-row" role="group" aria-label="Les 12 agents de l’équipe">
        {CREW_AGENT_IDS.map((id) => (
          <button
            key={id}
            className={`cp-strip-item is-${status[id].state}${selected === id ? ' is-selected' : ''}`}
            style={{ ['--cp-c' as string]: CREW[id].color }}
            aria-pressed={selected === id}
            onClick={() => select(id)}
          >
            <AgentAvatar id={id} size={44} state={status[id].state} />
            <span className="cp-strip-name">{CREW[id].name}</span>
            <span className="cp-strip-state">{CREW_STATE_LABEL[status[id].state]}</span>
          </button>
        ))}
      </div>
      {selected && <AgentSheet id={selected} status={status[selected]} onClose={() => select(null)} />}
    </div>
  );
}

export interface CrewPresenceProps extends CrewCommonProps {
  title?: string;
  badge?: ReactNode;
  statusText?: string;
}

/**
 * Présence complète de la crew : en-tête d'équipe (statut global réel,
 * dernier événement, progression indéterminée pendant la génération) +
 * grille des 12 cartes agents. Tap sur une carte = détail.
 */
export function CrewPresence(props: CrewPresenceProps) {
  const { log = [], busy = false, title = 'L’équipe', badge, statusText, className } = props;
  const status = useMemo(() => deriveCrewStatus(log, busy), [log, busy]);
  const { selected, select } = useCrewSelection(props);
  // Audit inf14 : la grille doublait le bandeau CrewStrip du brief
  // (24 boutons agents sur l'écran froid). Repliée au repos — le
  // résumé porte le statut réel, le bandeau garde le tap détail —
  // dépliée d'elle-même pendant la génération (crew vivante), et
  // Lorenzo peut trancher dans les deux sens (null = automatique).
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  // Nouvelle génération = retour en automatique dépliée : un repli
  // ancien ne doit pas cacher la crew qui se remet au travail.
  const [prevBusy, setPrevBusy] = useState(busy);
  if (busy !== prevBusy) {
    setPrevBusy(busy);
    if (busy) setUserOpen(null);
  }
  const open = userOpen ?? busy;
  const working = CREW_AGENT_IDS.filter((id) => status[id].state === 'working');
  const done = CREW_AGENT_IDS.filter((id) => status[id].state === 'done').length;
  const last = log[log.length - 1];
  const autoStatus = busy
    ? working.length > 0
      ? `${working.map((id) => CREW[id].name).join(', ')} au travail…`
      : 'L’équipe travaille…'
    : log.length > 0
      ? `${done} agent${done > 1 ? 's ont' : ' a'} terminé · touche un agent pour le détail`
      : '12 agents prêts · touche un agent pour découvrir son rôle';
  return (
    <details className={`cp-presence card cv-fold${className ? ` ${className}` : ''}`}
      open={open} onToggle={(e) => setUserOpen(e.currentTarget.open)}>
      <summary>
        <span>{title}</span>
        <span className="cv-fold-value" aria-live="polite">{statusText ?? autoStatus}</span>
        {badge}
      </summary>
      {open && (<>
      {busy && (
        <div className="cp-progress" role="progressbar" aria-label="Génération en cours" aria-valuetext="En cours">
          <i />
        </div>
      )}
      {busy && last && CREW[last.agent] && (
        <p className="cp-now">
          <b style={{ color: CREW[last.agent].color }}>{CREW[last.agent].name}</b> · {shortPreview(crewEventText(last), 160)}
        </p>
      )}
      <div className="cp-grid">
        {CREW_AGENT_IDS.map((id) => (
          <AgentCard
            key={id}
            id={id}
            state={status[id].state}
            last={status[id].last}
            selected={selected === id}
            onSelect={select}
          />
        ))}
      </div>
      {selected && <AgentSheet id={selected} status={status[selected]} onClose={() => select(null)} />}
      </>)}
    </details>
  );
}
