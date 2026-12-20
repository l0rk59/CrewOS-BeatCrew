// Cours intégrés (point 6) : les agents expliquent ce qu'ils ont fait
// et pourquoi, depuis le journal réel. Extension récursive : chaque
// leçon peut lancer la retouche correspondante, et le cours s'exporte.
import { useMemo, useState } from 'react';
import { errorFr } from '../../core/util';
import { CREW } from '../../agents/types';
import { buildLessons, lessonsEmptyMessage, lessonsToMarkdown } from '../../integration/lessons';
import { toast, useStore } from '../../state/store';
import { isEmptyProject } from '../../core/project';
import { quickAction } from '../../state/session';
import { saveFile } from '../../platform';
import { safeName } from '../../state/files';
import { Btn } from '../Chip';

export function LessonsPanel() {
  const project = useStore((s) => s.project);
  const log = useStore((s) => s.log);
  const busy = useStore((s) => s.busy);
  const [open, setOpen] = useState(false);
  const lessons = useMemo(() => buildLessons(project, log), [project, log]);
  const empty = lessons.length ? null : lessonsEmptyMessage(project, log);

  const exportCourse = async () => {
    try {
      const where = await saveFile(
        `Cours - ${safeName(project.name)}.md`,
        new TextEncoder().encode(lessonsToMarkdown(project, lessons)),
        'text/markdown',
      );
      if (where) toast(`Cours exporté : ${where}.`);
    } catch (e) {
      toast(errorFr(e), 'error');
    }
  };

  return (
    <section className="card" id="panneau-cours" tabIndex={-1} aria-label="Cours intégrés" style={{ marginTop: 12 }}>
      <div className="row wrap" style={{ alignItems: 'baseline', gap: 8 }}>
        <h3 className="h3" style={{ margin: 0 }}>🎓 Cours de la crew</h3>
        <span className="small muted">
          {lessons.length
            ? (busy || isEmptyProject(project)
              // Audit inf18 : « journal réel de ce morceau » avant
              // que le morceau existe. Les leçons viennent du
              // journal en direct, le dire tel quel.
              ? `${lessons.length} leçon${lessons.length > 1 ? 's' : ''} tirée${lessons.length > 1 ? 's' : ''} du journal en direct de la crew — le cours complet arrive avec le morceau.`
              : `${lessons.length} leçon${lessons.length > 1 ? 's' : ''} tirée${lessons.length > 1 ? 's' : ''} du journal réel de ce morceau.`)
            : 'Les agents expliqueront leur travail ici, journal à l’appui.'}
        </span>
        {lessons.length > 0 && (
          <>
            <Btn cls="small" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? 'Masquer le cours' : 'Ouvrir le cours'}
            </Btn>
            <Btn cls="small ghost" title="Exporter le cours en fichier texte (.md)" onClick={() => void exportCourse()}>
              Exporter le cours
            </Btn>
          </>
        )}
      </div>
      {empty && <p className="small muted">{empty}</p>}
      {open && lessons.map((lesson) => (
        <details key={lesson.id} style={{ marginTop: 8 }}>
          <summary>
            <span
              aria-hidden="true"
              style={{
                display: 'inline-block', width: 10, height: 10, borderRadius: '50%',
                background: CREW[lesson.agent].color, marginRight: 6,
              }}
            />
            {lesson.title}
            <span className="tiny muted"> · source : {lesson.source}</span>
          </summary>
          <p className="small"><strong>Ce qui s’est passé :</strong> {lesson.what}</p>
          <p className="small"><strong>Pourquoi :</strong> {lesson.why}</p>
          <p className="small"><strong>À écouter :</strong> {lesson.listenFor}</p>
          <p className="tiny muted">Citation ({lesson.source}) : {lesson.evidence}</p>
          {lesson.tryIt && (
            <button
              className="btn small"
              disabled={busy}
              onClick={() => void quickAction(lesson.tryIt!.action)}
            >
              ▶ {lesson.tryIt.label}
            </button>
          )}
        </details>
      ))}
    </section>
  );
}
