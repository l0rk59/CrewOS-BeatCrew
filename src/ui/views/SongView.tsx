import { useState } from 'react';
import type { Section, SectionFx } from '../../core/types';
import { formatClock, newSection, sectionSteps, stepPositionSeconds } from '../../core/project';
import { useStore } from '../../state/store';
import { quickAction } from '../../state/session';
import { seekSong } from '../Transport';
import { usePlayhead } from '../hooks';
import { Icon } from '../Icon';
import { StudioHero } from '../StudioHero';
import { PlayerB } from './PlayerB';
import { AudioVoicePanel, SongMapsPanel } from '../Vague6Panel';
import { Chip } from '../Chip';
import { frNum } from '../../core/util';


const FX: Array<{ key: keyof SectionFx; label: string }> = [
  { key: 'filterSweep', label: 'Filtre qui s’ouvre' },
  { key: 'riser', label: 'Montée (riser)' },
  { key: 'impact', label: 'Impact au début' },
  { key: 'dropLastBeat', label: 'Blanc sur le dernier temps' },
];


export function SongView() {
  const project = useStore((s) => s.project);
  const playMode = useStore((s) => s.playMode);
  const [selId, setSelId] = useState<string | null>(project.sections[0]?.id ?? null);
  const pos = usePlayhead();
  const sel = project.sections.find((s) => s.id === selId) ?? project.sections[0];
  const selPattern = project.patterns.find((p) => p.id === sel?.patternId);
  const selCycle = sel?.cycles && selPattern?.cycle ? selPattern.cycle : undefined;
  const hasCycles = project.sections.some((sec) => sec.cycles
    && project.patterns.find((p) => p.id === sec.patternId)?.cycle);
  const sectionLabel = (sec: Section): string => {
    const pattern = project.patterns.find((p) => p.id === sec.patternId);
    if (sec.cycles && pattern?.cycle) {
      return `${sec.cycles} cycle${sec.cycles > 1 ? 's' : ''} ${pattern.cycle.name} (${sectionSteps(sec, pattern)} pas)`;
    }
    return `${sec.bars} mes.`;
  };
  const total = project.sections.reduce((a, s) => a + sectionSteps(s, project.patterns.find((p) => p.id === s.patternId)), 0);
  // Valeur réelle toujours dans les options (lot fiab4) : une section
  // de 3 mesures (générée/importée) affichait « 1 mesure » parce que
  // 3 n'était pas dans la liste du select — chiffre faux à l'écran.
  const barsOptions = [...new Set([1, 2, 4, 8, 12, 16, 24, 32, ...(sel && !selCycle ? [sel.bars] : [])])].sort((a, b) => a - b);
  const cyclesOptions = [...new Set([1, 2, 3, 4, 6, 8, 12, 16, 24, 32, ...(sel?.cycles ? [sel.cycles] : [])])].sort((a, b) => a - b);
  const starts: number[] = [];
  project.sections.reduce((acc, s) => {
    starts.push(acc);
    return acc + sectionSteps(s, project.patterns.find((p) => p.id === s.patternId));
  }, 0);

  const edit = (fn: (s: Section, all: Section[]) => void, coalesce?: string) =>
    useStore.getState().update((p) => {
      const s = p.sections.find((x) => x.id === sel?.id);
      if (s) fn(s as Section, p.sections as Section[]);
    }, coalesce ? { coalesce } : undefined);

  const add = () => {
    if (!project.patterns[0]) {
      useStore.getState().toast('Aucun pattern dans le projet : crée d’abord un pattern dans le Séquenceur.', 'error');
      return;
    }
    const s = newSection(`Section ${project.sections.length + 1}`, project.patterns[0].id, 8);
    useStore.getState().update((p) => {
      p.sections.push(s);
    });
    setSelId(s.id);
  };

  const move = (dir: -1 | 1) =>
    useStore.getState().update((p) => {
      const i = p.sections.findIndex((x) => x.id === sel?.id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= p.sections.length) return;
      [p.sections[i], p.sections[j]] = [p.sections[j], p.sections[i]];
    });

  const duplicate = () => {
    if (!sel) return;
    const copy = { ...JSON.parse(JSON.stringify(sel)), id: `sec_${Math.random().toString(36).slice(2, 10)}` } as Section;
    useStore.getState().update((p) => {
      const i = p.sections.findIndex((x) => x.id === sel.id);
      p.sections.splice(i + 1, 0, copy);
    });
    setSelId(copy.id);
  };

  const remove = () => {
    if (!sel || project.sections.length <= 1) return;
    useStore.getState().update((p) => {
      p.sections = p.sections.filter((x) => x.id !== sel.id);
    });
    setSelId(null);
  };

  const playFrom = (i: number) => seekSong(starts[i], true);

  return (
    <div className="view sb-view sb-song">
      <PlayerB />
      <StudioHero eyebrow="Morceau · Structure du morceau" title="Morceau"
        guide="La frise est proportionnelle à la durée réelle. Touche une section pour régler son pattern, ses pistes et ses transitions." crew={['arranger', 'director']}>
        <span className="sb-stats">{project.sections.length} section{project.sections.length > 1 ? 's' : ''} · {hasCycles ? `${total} pas (cycles monde)` : `${frNum(total / 16, 2).replace(/,?0+$/, '')} mesure${total > 16 ? 's' : ''}`} · {formatClock(stepPositionSeconds(project, total))}</span>
        <div className="sb-hero-actions">
          <button className="btn accent sb-cta" onClick={() => void quickAction('song')}><Icon name="wand" /> Structure auto</button>
          <button className="btn sb-cta" disabled={project.sections.length === 0}
            title={project.sections.length === 0 ? 'Aucune section à jouer pour l’instant' : undefined}
            onClick={() => playFrom(0)}><Icon name="play" /> Jouer le morceau</button>
          <button className="btn sb-cta" onClick={add}><Icon name="plus" /> Section</button>
        </div>
      </StudioHero>
      <div className="sb-stage">
      {project.sections.length === 0 && (
        <p className="empty" role="status">Aucune section pour l’instant : ajoute une section ci-dessus, ou lance « Structure auto » et la crew construit la forme du morceau.</p>
      )}
      <div className="timeline" tabIndex={0} role="region" aria-label="Frise du morceau (défile avec les flèches)">
        {project.sections.map((s, i) => {
          const pattern = project.patterns.find((p) => p.id === s.patternId);
          const here = playMode === 'song' && pos >= starts[i] && pos < starts[i] + sectionSteps(s, pattern);
          return (
            <button key={s.id} className={`sec ${s.id === sel?.id ? 'sel' : ''}`} style={{ width: Math.max(80, sectionSteps(s, pattern) * 9 / 16), flexGrow: sectionSteps(s, pattern) }} aria-pressed={s.id === sel?.id} onClick={() => setSelId(s.id)}>
              <b>{s.name}</b>
              <span>{sectionLabel(s)} · {pattern?.name ?? '?'}</span>
              <span className="sb-sec-time">à {formatClock(stepPositionSeconds(project, starts[i]))}</span>
              {s.muted.length > 0 && <span>{s.muted.length} piste{s.muted.length > 1 ? 's' : ''} coupée{s.muted.length > 1 ? 's' : ''}</span>}
              {here && <span className="fill" style={{ width: `${((pos - starts[i]) / sectionSteps(s, pattern)) * 100}%` }} />}
            </button>
          );
        })}
      </div>
      </div>
      <div className="sb-song-body">
      {sel && (
        <section className="card col sb-inspector" style={{ gap: 12 }} aria-label="Section sélectionnée">
          <div className="row wrap">
            <input className="input" value={sel.name} onChange={(e) => edit((s) => { s.name = e.target.value; }, `sname:${sel.id}`)} aria-label="Nom de la section" style={{ width: 160 }} />
            <select value={sel.patternId} onChange={(e) => edit((s) => { s.patternId = e.target.value; })} aria-label="Pattern">
              {!selPattern && <option value={sel.patternId}>Pattern introuvable (choisis-en un)</option>}
              {project.patterns.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {selCycle ? (
              // Section en cycles monde : sectionSteps lit cycles, pas bars —
              // le sélecteur doit piloter cycles, sinon il est décoratif.
              <select value={sel.cycles} onChange={(e) => edit((s) => { s.cycles = +e.target.value; })} aria-label={`Cycles ${selCycle.name}`}>
                {cyclesOptions.map((n) => <option key={n} value={n}>{n} cycle{n > 1 ? 's' : ''} ({n * selCycle.cycleSteps} pas)</option>)}
              </select>
            ) : (
              <select value={sel.bars} onChange={(e) => edit((s) => { s.bars = +e.target.value; })} aria-label="Mesures">
                {barsOptions.map((n) => <option key={n} value={n}>{n} mesure{n > 1 ? 's' : ''}</option>)}
              </select>
            )}
            <div className="spacer" />
            <button className="btn small" onClick={() => playFrom(project.sections.indexOf(sel))}><Icon name="play" /> Jouer d’ici</button>
            <button className="btn icon small" onClick={() => move(-1)} disabled={project.sections.indexOf(sel) <= 0}
              title={project.sections.indexOf(sel) <= 0 ? 'Déjà la première section' : undefined}
              aria-label={`Déplacer la section ${sel.name} vers la gauche`}><Icon name="chevronL" /></button>
            <button className="btn icon small" onClick={() => move(1)} disabled={project.sections.indexOf(sel) >= project.sections.length - 1}
              title={project.sections.indexOf(sel) >= project.sections.length - 1 ? 'Déjà la dernière section' : undefined}
              aria-label={`Déplacer la section ${sel.name} vers la droite`}><Icon name="chevronR" /></button>
            <button className="btn icon small" onClick={duplicate} aria-label={`Dupliquer la section ${sel.name}`}><Icon name="copy" /></button>
            <button className="btn icon small danger" onClick={remove} disabled={project.sections.length <= 1}
              title={project.sections.length <= 1 ? 'Un morceau garde au moins une section' : undefined}
              aria-label={`Supprimer la section ${sel.name}`}><Icon name="trash" /></button>
          </div>
          <div className="field" role="group" aria-label="Pistes jouées dans cette section">
            <label>Pistes jouées dans cette section</label>
            <div className="row wrap">
              {project.tracks.map((t) => {
                const muted = sel.muted.includes(t.id);
                return (
                  <Chip key={t.id} on={!(muted)} aria-pressed={!muted} aria-label={`${t.name} jouée dans la section ${sel.name}`} onClick={() => edit((s) => { s.muted = muted ? s.muted.filter((x) => x !== t.id) : [...s.muted, t.id]; })}>
                    <span className="dot" style={{ background: muted ? 'var(--faint)' : t.color }} />
                    {t.name}
                  </Chip>
                );
              })}
            </div>
          </div>
          <div className="field" role="group" aria-label="Transitions">
            <label>Transitions</label>
            <div className="row wrap">
              {FX.map((f) => (
                <Chip key={f.key} on={sel.fx[f.key]} onClick={() => edit((s) => { s.fx = { ...s.fx, [f.key]: !s.fx[f.key] }; })}>{f.label}</Chip>
              ))}
            </div>
          </div>
        </section>
      )}
      <aside className="sb-card sb-song-summary" aria-label="Résumé du morceau">
        <h3 className="h3">Résumé</h3>
        <dl className="kv" style={{ marginTop: 10 }}>
          <dt>Durée</dt><dd>{formatClock(stepPositionSeconds(project, total))} à {Math.round(project.bpm)} BPM</dd>
          <dt>Sections</dt><dd>{project.sections.length}</dd>
          <dt>Patterns</dt><dd>{project.patterns.length}</dd>
          <dt>Pistes</dt><dd>{project.tracks.length}</dd>
        </dl>
        <ol className="small muted" style={{ margin: '12px 0', paddingLeft: 20, lineHeight: 1.7 }}>
          {project.sections.map((sec, i) => (
            <li key={sec.id}>{sec.name} — {sectionLabel(sec)} · à {formatClock(stepPositionSeconds(project, starts[i]))}</li>
          ))}
        </ol>
        <div className="row wrap">
          <button className="btn small" onClick={() => useStore.getState().setView('mixer')}><Icon name="sliders" /> Aller au Mix</button>
          <button className="btn small" onClick={() => useStore.getState().setView('project')}><Icon name="download" /> Exporter</button>
        </div>
      </aside>
      </div>
      <AudioVoicePanel />
      <SongMapsPanel />
    </div>
  );
}
