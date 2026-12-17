import type { ReactNode } from 'react';
import { CREW, type AgentId } from '../agents/types';

/** Mini-présence agents (direction C discrète) des écrans Studio. */
export function CrewMini({ ids }: { ids: AgentId[] }) {
  return (
    <ul className="sb-crew" aria-label="Agents présents sur cet écran">
      {ids.map((id) => (
        <li key={id}>
          <span className="sb-avatar" style={{ ['--agent' as string]: CREW[id].color }} aria-hidden="true">{CREW[id].name.charAt(0)}</span>
          <span className="sb-crew-who"><b>{CREW[id].name}</b><span>{CREW[id].role}</span></span>
        </li>
      ))}
    </ul>
  );
}

/** En-tête commun des écrans Studio (direction B) : eyebrow, titre,
 *  guide, agents présents, et colonne latérale libre (stats/actions). */
export function StudioHero({ eyebrow, title, guide, crew, children }: {
  eyebrow: string;
  title: string;
  guide: string;
  crew: AgentId[];
  children?: ReactNode;
}) {
  return (
    <header className="sb-hero">
      <div className="sb-hero-main">
        <span className="sb-eyebrow">{eyebrow}</span>
        <h2 className="sb-title">{title}</h2>
        <p className="sb-guide">{guide}</p>
        <CrewMini ids={crew} />
      </div>
      {children ? <div className="sb-hero-side">{children}</div> : null}
    </header>
  );
}
