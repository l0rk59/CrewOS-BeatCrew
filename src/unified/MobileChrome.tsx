import { useEffect, useRef, useState } from 'react';
import { useStore as useBeatCrewStore } from '../state/store';
import { keyLabel } from '../core/theory';
import { formatClock, songDurationSeconds } from '../core/project';
import { CREW } from '../agents/types';
import { ALL_MUSIC_BLUEPRINTS } from './musicBlueprints';
import { FIRST_TRACK_5_MIN, PROJECT_TEMPLATES } from './templates';
import { DESTINATIONS, PRIMARY_MOBILE, type Surface } from './navigation';

/**
 * Chrome + accueil Studio natif chargés en chunk paresseux (budget
 * entrée ≤420 Ko) : transport, menu ⋯, panneau « Plus », DawHome.
 * La bottom nav elle-même reste dans la coquille (premier rendu).
 */


export interface A11yPrefs { large?: boolean; motion?: boolean; contrast?: boolean }

/**
 * Transport mini mobile, toujours visible au-dessus de la bottom nav :
 * lecture/stop, projet, BPM éditable, Pattern/Morceau. Le moteur audio
 * (../ui/Transport) n'est importé qu'au premier appui.
 */
export function MiniTransport({ onAgents }: { onAgents?: () => void }) {
  const playing = useBeatCrewStore((s) => s.playing);
  const paused = useBeatCrewStore((s) => s.paused);
  const playMode = useBeatCrewStore((s) => s.playMode);
  const name = useBeatCrewStore((s) => s.project.name);
  const bpm = useBeatCrewStore((s) => s.project.bpm);
  const musicalKey = useBeatCrewStore((s) => s.project.key);
  const swing = useBeatCrewStore((s) => s.project.swing);
  const busy = useBeatCrewStore((s) => s.busy);
  const busyLabel = useBeatCrewStore((s) => s.busyLabel);
  const canUndo = useBeatCrewStore((s) => s.past.length > 0);
  const canRedo = useBeatCrewStore((s) => s.future.length > 0);
  const patternId = useBeatCrewStore((s) => s.patternId);
  const patterns = useBeatCrewStore((s) => s.project.patterns);
  const metronome = useBeatCrewStore((s) => s.settings.metronome);
  const [bpmText, setBpmText] = useState(String(bpm));
  const [prevBpm, setPrevBpm] = useState(bpm);
  if (bpm !== prevBpm) { setPrevBpm(bpm); setBpmText(String(bpm)); }
  const setBpm = (v: number) => {
    if (!Number.isFinite(v)) { setBpmText(String(bpm)); return; }
    const b = Math.max(40, Math.min(240, Math.round(v * 10) / 10));
    useBeatCrewStore.getState().update((p) => { p.bpm = b; }, { coalesce: 'bpm' });
    setBpmText(String(b));
  };
  const commitBpm = () => setBpm(parseFloat(bpmText.replace(',', '.')));
  // Tap tempo (repris de l'ancien transport interne, supprimé en
  // embarqué : un seul transport, en bas de la coquille).
  const taps = useRef<number[]>([]);
  const tap = () => {
    const now = performance.now();
    const list = taps.current.filter((t) => now - t < 8000);
    if (list.length && now - list[list.length - 1]! > 2000) list.length = 0;
    list.push(now);
    taps.current = list.slice(-6);
    if (taps.current.length >= 3) {
      const gaps = taps.current.slice(1).map((t, i) => t - taps.current[i]!);
      setBpm(Math.round(60000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length)));
    }
  };
  // Position de lecture : moteur en import dynamique seulement pendant
  // la lecture (aucun poids ajouté au premier écran Xiaomi/PC faible).
  const [pos, setPos] = useState(-1);
  useEffect(() => {
    if (!playing) return;
    let alive = true;
    let timer = 0;
    void import('../audio/engine/engine').then(({ engine }) => {
      if (!alive) return;
      const tick = () => { if (alive) setPos(engine.position()); };
      tick();
      timer = window.setInterval(tick, 120);
    }).catch(() => { /* position inconnue, le transport reste utilisable */ });
    return () => { alive = false; window.clearInterval(timer); };
  }, [playing]);
  const posLabel = playing && pos >= 0
    ? `${Math.floor(pos / 16) + 1}.${Math.floor((pos % 16) / 4) + 1}`
    : '—';
  return (
    <div className="unified-transport-mini" role="region" aria-label="Transport">
      <button type="button" className={`unified-play${playing && !paused ? ' on' : ''}`}
        aria-label={paused ? 'Reprendre' : playing ? 'Pause' : 'Lecture'}
        onPointerDown={() => { void import('../ui/Transport'); }}
        onClick={() => { void import('../ui/Transport').then((m) => m.togglePlay()); }}>
        <span aria-hidden="true">{playing && !paused ? '❚❚' : '▶'}</span>
      </button>
      <span className="unified-transport-title" title={name}>{name}</span>
      <span className="unified-transport-bpm">
        <button type="button" className="unified-transport-step" aria-label="Moins vite"
          onClick={() => setBpm(bpm - 1)}><span aria-hidden="true">−</span></button>
        <input value={bpmText} inputMode="decimal" aria-label="BPM"
          onChange={(e) => setBpmText(e.target.value)} onBlur={commitBpm}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        <span aria-hidden="true">BPM</span>
        <button type="button" className="unified-transport-step" aria-label="Plus vite"
          onClick={() => setBpm(bpm + 1)}><span aria-hidden="true">+</span></button>
      </span>
      <span className="unified-transport-seg" role="group" aria-label="Mode de lecture">
        <button type="button" className={playMode === 'pattern' ? 'on' : ''} aria-pressed={playMode === 'pattern'}
          onClick={() => { void import('../ui/Transport').then((m) => m.switchPlayMode('pattern')); }}>Pattern</button>
        <button type="button" className={playMode === 'song' ? 'on' : ''} aria-pressed={playMode === 'song'}
          onClick={() => { void import('../ui/Transport').then((m) => m.switchPlayMode('song')); }}>Morceau</button>
      </span>
      {/* Desktop : transport complet omniprésent (masqué en mobile compact) */}
      <span className="unified-transport-extra">
        {playMode === 'pattern' && (
          <select className="unified-transport-pattern" value={patternId} aria-label="Pattern"
            onChange={(e) => { void import('../ui/Transport').then((m) => m.pickPattern(e.target.value)); }}>
            {patterns.map((pt) => <option key={pt.id} value={pt.id}>{pt.name}</option>)}
          </select>
        )}
        <button type="button" onClick={tap} title="Tape le tempo (trois fois ou plus)">Tap</button>
        <span className="unified-transport-pos" title="Position (mesure.temps)">{posLabel}</span>
        <span className="unified-transport-key">{keyLabel(musicalKey)} · swing {swing}%</span>
        <button type="button" aria-pressed={metronome}
          className={metronome ? 'on' : ''}
          onClick={() => useBeatCrewStore.getState().setSettings({ metronome: !metronome })}>
          Métronome
        </button>
        {/* aria-label obligatoire : entre 821 et 1349 px le libellé visible
            est masqué (CSS) et le glyphe est aria-hidden — sans lui le
            bouton n'a aucun nom accessible (axe button-name, CI #16) */}
        <button type="button" disabled={!canUndo} aria-label="Annuler" title="Annuler (Ctrl+Z)" onClick={() => useBeatCrewStore.getState().undo()}>
          <span aria-hidden="true">↩</span><span className="unified-transport-btn-label"> Annuler</span>
        </button>
        <button type="button" disabled={!canRedo} aria-label="Rétablir" title="Rétablir (Ctrl+Shift+Z)" onClick={() => useBeatCrewStore.getState().redo()}>
          <span aria-hidden="true">↪</span><span className="unified-transport-btn-label"> Rétablir</span>
        </button>
        <button type="button" className={`unified-transport-crew${busy ? ' working' : ''}`} onClick={onAgents}>
          <span className="daw-status-dot" aria-hidden="true" />
          {busy ? (busyLabel || 'La crew travaille') : 'Crew au repos'}
        </button>
      </span>
    </div>
  );
}

const SECTION_COLORS = ['#5b4bdb', '#0f766e', '#92400e', '#be185d', '#166534', '#1d4ed8', '#6d28d9', '#b91c1c'];
type DawShortcut = { label: string; sub: string; icon: string; surface: Surface; dest: string };
const dawShortcuts = (rows: readonly (readonly [string, string, string])[]): DawShortcut[] =>
  rows.flatMap(([dest, label, icon]) => {
    const found = DESTINATIONS.find((d) => d.id === dest)?.surfaces.find((x) => x.label === label);
    return found ? [{ label, sub: found.sub, icon, surface: found.surface, dest }] : [];
  });
const DAW_TOOLS = dawShortcuts([
  ['studio', 'Séquenceur', '▦'], ['studio', 'Pads', '▩'], ['studio', 'Piano roll', '▤'],
  ['studio', 'Sampler', '∿'], ['mix', 'Mixeur', '≋'], ['studio', 'Morceau', '▬'],
]);

/**
 * Nouveautés en 1 tap depuis l'accueil : chaque bouton arrive
 * directement sur son panneau (ancre), mobile et PC. Rien à chercher
 * en bas d'un écran, rien de retiré ailleurs.
 */
const DAW_NOUVEAUTES = dawShortcuts([
  ['agents', 'Album automatique', '💿'], ['agents', 'Fusion de genres', '🧬'],
  ['agents', 'Sous-genres et humeur', '🎚️'], ['agents', 'Radio personnelle', '📻'],
  ['agents', 'Discussion avec la crew', '💬'], ['agents', 'Cours de la crew', '🎓'],
  ['studio', 'A/B aveugle + série', '⚔️'], ['runtime', 'Relais collab chiffré', '🔐'],
  ['reglages', 'Sauvegarde scellée', '🛡️'], ['release', 'Sortie pro', '🚀'],
  ['mix', 'Santé auditive', '🦻'], ['reglages', 'Téléchargements automatiques', '⬇️'],
]);

interface RecentProject { id: string; name: string; genre?: string; bpm: number; updatedAt: number }

function relativeDay(ts: number): string {
  const d = new Date(ts); const now = new Date();
  const same = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (same(d, now)) return `aujourd’hui ${time}`;
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  if (same(d, yesterday)) return `hier ${time}`;
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

/**
 * Accueil « Studio natif » (direction A) + crew visible (direction C),
 * mobile et PC : en-tête projet réel, aperçu morceau (sections/pistes
 * du projet), outils en 1 tap, les 12 agents avec état réel (busy/log
 * du store), styles du monde, templates et projets récents (IndexedDB
 * en import paresseux, hors budget d'entrée). Le Hub CrewOS reste rendu
 * en dessous : aucune fonction de l'ancien accueil n'est perdue.
 */
export function DawHome({ sessionReady, onGo, onCreate, onCapture, onPickBlueprint, onTemplate, onOpenRecent }: {
  sessionReady: boolean;
  onGo: (surface: Surface, dest: string) => void;
  onCreate: () => void;
  onCapture: () => void;
  onPickBlueprint: (name: string, bpm: number, id: string) => void;
  onTemplate: (t: (typeof PROJECT_TEMPLATES)[number]) => void;
  onOpenRecent: (id: string) => void;
}) {
  const project = useBeatCrewStore((s) => s.project);
  const busy = useBeatCrewStore((s) => s.busy);
  const busyLabel = useBeatCrewStore((s) => s.busyLabel);
  const log = useBeatCrewStore((s) => s.log);
  const patternId = useBeatCrewStore((s) => s.patternId);
  const selectedTrackId = useBeatCrewStore((s) => s.selectedTrackId);
  const selectTrack = useBeatCrewStore((s) => s.selectTrack);
  const [recents, setRecents] = useState<RecentProject[] | null>(null);
  const [learned, setLearned] = useState<string[] | null>(null);

  // Récents + récap d'apprentissage (avant enfoui dans Réglages → Tes
  // goûts), en imports paresseux, relus quand un morceau se termine.
  useEffect(() => {
    if (!sessionReady || busy) return;
    let alive = true;
    void import('../state/db')
      .then(({ db }) => (db.available() ? db.listProjects() : []))
      .then((list) => { if (alive) setRecents([...list].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6)); })
      .catch(() => { if (alive) setRecents([]); });
    void import('../state/session')
      .then(({ tasteRecapLines }) => { if (alive) setLearned(tasteRecapLines()); })
      .catch(() => { if (alive) setLearned([]); });
    return () => { alive = false; };
  }, [sessionReady, busy, project.id]);

  const pattern = project.patterns.find((p) => p.id === patternId) ?? project.patterns[0];
  // Durée réelle (source unique core/project) : mesures × 16 pas ou
  // cycles monde, carte tempo intégrée. L'ancien calcul multipliait
  // les mesures par la longueur du pattern (64-128 pas) : ×4 à ×8
  // trop long à l'écran (26:45 signalé par Lorenzo le 2026-12-17).
  const seconds = songDurationSeconds(project);
  const lastKind = new Map<string, string>();
  for (const e of log) lastKind.set(e.agent, e.kind);
  const agentStatus = (id: string): string => {
    if (!busy) return 'Au repos';
    const kind = lastKind.get(id);
    if (kind === 'done') return 'Terminé';
    if (kind && kind !== 'error') return 'Travaille';
    return 'Au repos';
  };
  const working = Object.values(CREW).filter((a) => agentStatus(a.id) === 'Travaille').length;

  return (
    <div className="daw-home">
      <div className="daw-main">
        <section className="daw-project" aria-label="Projet en cours">
          <div className="daw-project-head">
            <div className="daw-project-title">
              <p className="daw-eyebrow">Projet en cours{project.genre ? ` · ${project.genre}` : ''}{project.mood ? ` · ${project.mood}` : ''}</p>
              <h1>{project.name}</h1>
              <p className="daw-save">
                {sessionReady
                  ? `Sauvegarde locale auto · modifié ${relativeDay(project.updatedAt)}`
                  : 'Restauration du dernier projet…'}
              </p>
            </div>
            <dl className="daw-meta">
              <div><dt>Tempo</dt><dd>{Math.round(project.bpm)} BPM</dd></div>
              <div><dt>Tonalité</dt><dd>{keyLabel(project.key)}</dd></div>
              <div><dt>Swing</dt><dd>{Math.round(project.swing)}%</dd></div>
              <div><dt>Durée</dt><dd>{formatClock(seconds)}</dd></div>
              <div><dt>Pistes</dt><dd>{project.tracks.length}</dd></div>
              <div><dt>Sections</dt><dd>{project.sections.length}</dd></div>
            </dl>
          </div>
          <div className="daw-project-actions">
            <button type="button" className="daw-cta" onClick={onCreate}>Créer un morceau</button>
            <button type="button" onClick={() => onGo({ kind: 'beatcrew', view: 'project' }, 'accueil')}>Projet / Export</button>
            <button type="button" onClick={onCapture}>+ Idée express</button>
          </div>
        </section>

        <section className="daw-panel">
          <div className="daw-panel-head">
            <h2>Nouveautés en 1 tap</h2>
          </div>
          <div className="daw-tools daw-nouveautes">
            {DAW_NOUVEAUTES.map((n) => (
              <button key={n.label} type="button" onClick={() => onGo(n.surface, n.dest)}>
                <span className="daw-tool-icon" aria-hidden="true">{n.icon}</span>
                <span className="daw-tool-label">{n.label}</span>
                <small>{n.sub}</small>
              </button>
            ))}
          </div>
        </section>

        <section className="daw-panel" aria-label="Aperçu du morceau">
          <div className="daw-panel-head">
            <h2>Morceau</h2>
            <button type="button" className="daw-link" onClick={() => onGo({ kind: 'beatcrew', view: 'song' }, 'studio')}>Ouvrir l’arrangement</button>
          </div>
          {project.sections.length > 0 ? (
            <div className="daw-sections">
              {project.sections.map((s, i) => (
                <button key={s.id} type="button" className="daw-section"
                  style={{ flexGrow: Math.max(1, s.bars), background: SECTION_COLORS[i % SECTION_COLORS.length] }}
                  onClick={() => onGo({ kind: 'beatcrew', view: 'song' }, 'studio')}>
                  <span>{s.name}</span><small>{s.bars} mesure{s.bars > 1 ? 's' : ''}</small>
                </button>
              ))}
            </div>
          ) : (
            <p className="daw-empty">Pas encore de sections : lance la crew ou ouvre le Morceau pour arranger tes patterns.</p>
          )}
          <ul className="daw-tracks">
            {project.tracks.map((t) => {
              const notes = pattern?.notes[t.id] ?? [];
              const steps = Math.min(pattern?.length ?? 16, 32);
              const filled = new Set(notes.map((n) => Math.floor(n.step)));
              return (
                <li key={t.id}>
                  <button type="button" className={`daw-track${t.id === selectedTrackId ? ' on' : ''}`}
                    onClick={() => { selectTrack(t.id); onGo({ kind: 'beatcrew', view: 'sequencer' }, 'studio'); }}>
                    <span className="daw-track-dot" style={{ background: t.color }} aria-hidden="true" />
                    <span className="daw-track-name">{t.name}</span>
                    <span className="daw-track-cells" aria-hidden="true">
                      {Array.from({ length: steps }, (_, i) => (
                        <span key={i} className={filled.has(i) ? 'fill' : ''} style={filled.has(i) ? { background: t.color } : undefined} />
                      ))}
                    </span>
                    <span className="daw-track-state">
                      {t.mixer.mute ? 'Muet' : t.mixer.solo ? 'Solo' : `${notes.length} note${notes.length > 1 ? 's' : ''}`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="daw-panel" aria-label="Outils du studio">
          <h2>Studio</h2>
          <div className="daw-tools">
            {DAW_TOOLS.map((tool) => (
              <button key={tool.label} type="button" onClick={() => onGo(tool.surface, tool.dest)}>
                <span className="daw-tool-icon" aria-hidden="true">{tool.icon}</span>
                <span className="daw-tool-label">{tool.label}</span>
                <small>{tool.sub}</small>
              </button>
            ))}
          </div>
        </section>

        <section className="daw-panel" aria-label="Styles musique du monde">
          <h2>Styles du monde</h2>
          <ul className="daw-styles">
            {ALL_MUSIC_BLUEPRINTS.map((b) => (
              <li key={b.id}>
                <button type="button" onClick={() => onPickBlueprint(b.name, Math.round((b.bpm[0] + b.bpm[1]) / 2), b.id)}>
                  <span>{b.name}</span>
                  <small>{b.bpm[0]}–{b.bpm[1]} BPM · {b.mode}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="daw-panel" aria-label="Templates de projets">
          <div className="daw-panel-head">
            <h2>Templates — premier morceau en 5 minutes</h2>
          </div>
          <ul className="daw-templates">
            {PROJECT_TEMPLATES.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => onTemplate(t)}>
                  <span className="daw-template-name">{t.name}</span>
                  <small>{t.world}{t.bpm > 0 ? ` · ${t.bpm} BPM` : ''} · {t.keyHint}</small>
                  <small className="daw-template-tracks">{t.tracks.join(' · ')}</small>
                </button>
              </li>
            ))}
          </ul>
          <details className="daw-first-track">
            <summary>Parcours premier morceau en 5 minutes</summary>
            <ol>{FIRST_TRACK_5_MIN.map((step) => <li key={step}>{step}</li>)}</ol>
          </details>
        </section>

        <section className="daw-panel" aria-label="Projets récents">
          <div className="daw-panel-head">
            <h2>Projets récents</h2>
            <button type="button" className="daw-link" onClick={() => onGo({ kind: 'beatcrew', view: 'project' }, 'accueil')}>Tous les projets</button>
          </div>
          {recents === null ? (
            <p className="daw-empty" role="status">Lecture des projets locaux…</p>
          ) : recents.length === 0 ? (
            <p className="daw-empty">Aucun projet sauvegardé pour l’instant : ton projet en cours apparaîtra ici après sa première sauvegarde locale.</p>
          ) : (
            <ul className="daw-recents">
              {recents.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => (r.id === project.id
                    ? onGo({ kind: 'beatcrew', view: 'sequencer' }, 'studio')
                    : onOpenRecent(r.id))}>
                    <span className="daw-recent-name">{r.name}{r.id === project.id ? ' · En cours' : ''}</span>
                    <small>{r.bpm} BPM{r.genre ? ` · ${r.genre}` : ''} · {relativeDay(r.updatedAt)}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <aside className="daw-crew" aria-label="La crew">
        <div className="daw-panel-head">
          <h2>La crew</h2>
          <button type="button" className="daw-link" onClick={() => onGo({ kind: 'beatcrew', view: 'agents' }, 'agents')}>Ouvrir les agents</button>
        </div>
        <p className="daw-crew-status" role="status">
          {busy ? (busyLabel || `La crew travaille${working ? ` · ${working} agent${working > 1 ? 's' : ''} en action` : ''}`)
            : '12 agents au repos — prêts à créer.'}
        </p>
        <ul className="daw-agents">
          {Object.values(CREW).map((a) => {
            const status = agentStatus(a.id);
            return (
              <li key={a.id}>
                <button type="button" className="daw-agent" onClick={() => onGo({ kind: 'beatcrew', view: 'agents' }, 'agents')}>
                  <span className="daw-avatar" style={{ background: a.color }} aria-hidden="true">
                    {a.name.slice(0, 2).toUpperCase()}
                  </span>
                  <span className="daw-agent-text">
                    <span className="daw-agent-name">{a.name}</span>
                    <small>{a.role}</small>
                  </span>
                  <span className={`daw-agent-status${status === 'Travaille' ? ' working' : ''}`}>
                    <span className="daw-status-dot" aria-hidden="true" />{status}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <button type="button" className="daw-cta daw-crew-cta" onClick={onCreate}>Créer avec la crew</button>
        <div className="daw-shortcuts daw-learned">
          <h3>Appris de toi</h3>
          {learned?.length
            ? <ul>{learned.slice(0, 4).map((line) => <li key={line}>{line}</li>)}</ul>
            : <p role="status">{learned === null ? 'Lecture de tes verdicts…' : 'Récap illisible : Réglages → Tes goûts.'}</p>}
          <button type="button" className="daw-link" onClick={() => onGo({ kind: 'beatcrew', view: 'settings', anchor: 'panneau-gouts' }, 'reglages')}>
            Tes goûts en détail
          </button>
        </div>
        <div className="daw-shortcuts">
          <h3>Raccourcis clavier</h3>
          <ul>
            <li><strong>Ctrl+K</strong> recherche globale</li>
            <li><strong>Alt+I</strong> idée express</li>
            <li><strong>Alt+1…9, Alt+0</strong> changer de section</li>
            <li><strong>Espace</strong> lecture/pause (Studio)</li>
            <li><strong>Ctrl+Z</strong> annuler</li>
          </ul>
        </div>
      </aside>
    </div>
  );
}

export function MenuPanel({ captureOpen, onCapture, a11y, onA11y, showHelp, onHelp }: {
  captureOpen: boolean;
  onCapture: () => void;
  a11y: A11yPrefs;
  onA11y: (next: A11yPrefs) => void;
  showHelp: boolean;
  onHelp: () => void;
}) {
  return (
    <div className="unified-menu-panel" role="region" aria-label="Menu">
      <button type="button" aria-expanded={captureOpen} onClick={onCapture}>+ Idée express</button>
      <fieldset className="unified-menu-a11y">
        <legend>Accessibilité</legend>
        <label><input type="checkbox" checked={Boolean(a11y.large)}
          onChange={(e) => onA11y({ ...a11y, large: e.target.checked })} /> Texte agrandi</label>
        <label><input type="checkbox" checked={Boolean(a11y.motion)}
          onChange={(e) => onA11y({ ...a11y, motion: e.target.checked })} /> Réduire animations</label>
        <label><input type="checkbox" checked={Boolean(a11y.contrast)}
          onChange={(e) => onA11y({ ...a11y, contrast: e.target.checked })} /> Contraste renforcé</label>
      </fieldset>
      <button type="button" aria-expanded={showHelp} onClick={onHelp}>Aide</button>
      <p className="unified-menu-local">Local-first : fonctionne hors ligne, cloud seulement en renfort consenti.</p>
    </div>
  );
}

export function PlusPanel({ destId, sessionReady, onGo }: {
  destId: string;
  sessionReady: boolean;
  onGo: (surface: Surface, destId: string) => void;
}) {
  return (
    <div className="unified-plus-panel" role="region" aria-label="Plus de sections">
      <p className="unified-plus-head"><strong>Tout le studio</strong><span>Bibliothèque, idées, sorties, Spotify, appareils, réglages</span></p>
      <div className="unified-plus-grid">
        {DESTINATIONS.filter((d) => !PRIMARY_MOBILE.some((p) => p.id === d.id)).map((d) => (
          <button key={d.id} type="button" className={d.id === destId ? 'on' : ''}
            aria-current={d.id === destId ? 'page' : undefined}
            disabled={!sessionReady && d.surfaces[0]!.surface.kind === 'beatcrew'}
            onClick={() => onGo(d.surfaces[0]!.surface, d.id)}>
            <span aria-hidden="true">{d.icon}</span>
            <span className="unified-plus-label">{d.label}</span>
            <small>{d.sub} · {d.surfaces.length} écrans</small>
          </button>
        ))}
        <button type="button" disabled={!sessionReady}
          onClick={() => onGo({ kind: 'beatcrew', view: 'project' }, 'accueil')}>
          <span aria-hidden="true">▣</span>
          <span className="unified-plus-label">Projet / Export</span>
          <small>Exporter WAV/MIDI, importer, sauvegarder</small>
        </button>
        <button type="button" disabled={!sessionReady}
          onClick={() => onGo({ kind: 'beatcrew', view: 'crewos' }, 'accueil')}>
          <span aria-hidden="true">⇄</span>
          <span className="unified-plus-label">Pont CrewOS</span>
          <small>Vue pont BeatCrew ↔ CrewOS</small>
        </button>
      </div>
    </div>
  );
}
