import { useStore as useBeatCrewStore } from '../state/store';

/**
 * Mini-présence de la crew (direction C) hors écran Agents : état réel
 * du store BeatCrew (busy, libellé, dernier agent actif du journal),
 * jamais décorative. Bouton si onOpen fourni, sinon statut lisible.
 */
export function CrewMini({ onOpen }: { onOpen?: () => void }) {
  const busy = useBeatCrewStore((s) => s.busy);
  const busyLabel = useBeatCrewStore((s) => s.busyLabel);
  const busyPhase = useBeatCrewStore((s) => s.busyPhase);
  const log = useBeatCrewStore((s) => s.log);
  const last = log.length ? log[log.length - 1] : undefined;
  const text = busy
    ? (busyPhase || busyLabel || 'La crew travaille')
    : last
      ? `Crew au repos · dernier : ${last.agent}`
      : 'Crew au repos — 12 agents prêts';
  const inner = (
    <>
      <span className={`crew-mini-dot${busy ? ' working' : ''}`} aria-hidden="true" />
      <span className="crew-mini-text">{text}</span>
    </>
  );
  if (onOpen) {
    return (
      <button className={`crew-mini${busy ? ' working' : ''}`} onClick={onOpen}
        title="Ouvrir les agents">
        {inner}
      </button>
    );
  }
  return <p className={`crew-mini${busy ? ' working' : ''}`} role="status">{inner}</p>;
}
