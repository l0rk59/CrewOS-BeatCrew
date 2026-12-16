/**
 * En-tête d'écran + navigation par sections (vague UX premium).
 * Les écrans longs (Réglages, Studio autonome, Pont CrewOS) avaient
 * seulement des cartes empilées sans titre visible ni repère : primaire
 * visible, secondaire à 1 tap via les chips collantes.
 */
export function UxHead({ eyebrow, title, guide, sections }: {
  eyebrow: string;
  title: string;
  guide: string;
  sections: { id: string; label: string }[];
}) {
  return (
    <>
    <div className="ux-head">
      <div className="ux-head-main">
        <p className="ux-eyebrow">{eyebrow}</p>
        <h2 className="ux-title">{title}</h2>
        <p className="ux-guide">{guide}</p>
      </div>
    </div>
      <nav className="ux-jump" aria-label={`Sections de ${title}`}>
        {sections.map((s) => (
          <button key={s.id} type="button" className="chip"
            onClick={() => document.getElementById(s.id)?.scrollIntoView({
              block: 'start',
              behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                || document.querySelector('.a11y-reduce-motion') ? 'auto' : 'smooth',
            })}>
            {s.label}
          </button>
        ))}
      </nav>
    </>
  );
}
