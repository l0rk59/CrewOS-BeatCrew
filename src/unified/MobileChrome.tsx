import { useEffect, useRef, useState } from 'react';
import { useStore as useBeatCrewStore } from '../state/store';
import { keyLabel } from '../core/theory';
import { formatClock, songDurationSeconds } from '../core/project';
import { CREW } from '../agents/types';
import { ALL_MUSIC_BLUEPRINTS } from './musicBlueprints';
import { FIRST_TRACK_5_MIN, PROJECT_TEMPLATES } from './templates';
import { sameSurface, type NavTab, type Surface } from './navigation';
import { foldSearchText } from './shortcuts';
import { PlayerB } from '../ui/views/PlayerB';
import { Tgl } from '../ui/Chip';

/**
 * Chrome + accueil « Écouter » en chunk paresseux : transport, menu,
 * listes groupées des onglets, lecteur d'abord. Zéro chip de nav.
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
      <button className={`unified-play${playing && !paused ? ' on' : ''}`}
        aria-label={paused ? 'Reprendre' : playing ? 'Pause' : 'Lecture'}
        onPointerDown={() => { void import('../ui/Transport'); }}
        onClick={() => { void import('../ui/Transport').then((m) => m.togglePlay()); }}>
        <span aria-hidden="true">{playing && !paused ? '❚❚' : '▶'}</span>
      </button>
      <span className="unified-transport-title" title={name}>{name}</span>
      <span className="unified-transport-bpm">
        <button className="unified-transport-step" aria-label="Moins vite"
          onClick={() => setBpm(bpm - 1)}><span aria-hidden="true">−</span></button>
        <input value={bpmText} inputMode="decimal" aria-label="BPM"
          onChange={(e) => setBpmText(e.target.value)} onBlur={commitBpm}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        <span aria-hidden="true">BPM</span>
        <button className="unified-transport-step" aria-label="Plus vite"
          onClick={() => setBpm(bpm + 1)}><span aria-hidden="true">+</span></button>
      </span>
      <span className="unified-transport-seg" role="group" aria-label="Mode de lecture">
        <Tgl on={playMode === 'pattern'}
          onClick={() => { void import('../ui/Transport').then((m) => m.switchPlayMode('pattern')); }}>Pattern</Tgl>
        <Tgl on={playMode === 'song'}
          onClick={() => { void import('../ui/Transport').then((m) => m.switchPlayMode('song')); }}>Morceau</Tgl>
      </span>
      {/* Desktop : transport complet omniprésent (masqué en mobile compact) */}
      <span className="unified-transport-extra">
        {playMode === 'pattern' && (
          <select className="unified-transport-pattern" value={patternId} aria-label="Pattern"
            onChange={(e) => { void import('../ui/Transport').then((m) => m.pickPattern(e.target.value)); }}>
            {patterns.map((pt) => <option key={pt.id} value={pt.id}>{pt.name}</option>)}
          </select>
        )}
        <button onClick={tap} title="Tape le tempo (trois fois ou plus)">Tap</button>
        <span className="unified-transport-pos" title="Position (mesure.temps)">{posLabel}</span>
        <span className="unified-transport-key">{keyLabel(musicalKey)} · swing {swing}%</span>
        <Tgl
          on={metronome}
          onClick={() => useBeatCrewStore.getState().setSettings({ metronome: !metronome })}>
          Métronome
        </Tgl>
        {/* aria-label obligatoire : entre 821 et 1349 px le libellé visible
            est masqué (CSS) et le glyphe est aria-hidden — sans lui le
            bouton n'a aucun nom accessible (axe button-name, CI #16) */}
        <button disabled={!canUndo} aria-label="Annuler" title="Annuler (Ctrl+Z)" onClick={() => useBeatCrewStore.getState().undo()}>
          <span aria-hidden="true">↩</span><span className="unified-transport-btn-label"> Annuler</span>
        </button>
        <button disabled={!canRedo} aria-label="Rétablir" title="Rétablir (Ctrl+Shift+Z)" onClick={() => useBeatCrewStore.getState().redo()}>
          <span aria-hidden="true">↪</span><span className="unified-transport-btn-label"> Rétablir</span>
        </button>
        <button className={`unified-transport-crew${busy ? ' working' : ''}`} onClick={onAgents}>
          <span className="daw-status-dot" aria-hidden="true" />
          {busy ? (busyLabel || 'La crew travaille') : 'Crew au repos'}
        </button>
      </span>
    </div>
  );
}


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
 * Écouter (refonte A) : lecteur premier, garder/retoucher/jeter juste
 * au-dessus (bannière crew rendue par la coquille), récents, crew en
 * une ligne d'état + grille compacte. Styles/templates/goûts repliés
 * en <details> : rien de perdu, rien qui écrase le premier écran.
 * Le Hub CrewOS n'est plus doublé ici (Plus/Écouter -> Vue d'ensemble).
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
  const [recents, setRecents] = useState<RecentProject[] | null>(null);
  const [learned, setLearned] = useState<string[] | null>(null);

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

  const seconds = songDurationSeconds(project);
  return (
    <div className="daw-home">
      <section className="daw-listen" aria-label="Écouter ton morceau">
        <div className="daw-project-head">
          <div className="daw-project-title">
            <p className="daw-eyebrow">Écouter · musique libre</p>
            <h1>{project.name}</h1>
            <p className="daw-save">
              {sessionReady
                ? `${Math.round(project.bpm)} BPM · ${keyLabel(project.key)} · ${formatClock(seconds)} · sauvegarde locale auto, modifié ${relativeDay(project.updatedAt)}`
                : 'Restauration du dernier projet…'}
            </p>
          </div>
        </div>
        <PlayerB />
        <div className="daw-project-actions">
          <button className="daw-cta" onClick={onCreate}>Créer un morceau</button>
          <button onClick={() => onGo({ kind: 'beatcrew', view: 'agents', anchor: 'panneau-discussion' }, 'creer')}>Retoucher avec la crew</button>
          <button onClick={() => onGo({ kind: 'beatcrew', view: 'song' }, 'studio')}>Morceau</button>
          <button onClick={() => onGo({ kind: 'beatcrew', view: 'mixer' }, 'studio')}>Mix</button>
          <button onClick={onCapture}>+ Idée express</button>
        </div>
        <p className="daw-crew-status" role="status">
          {busy ? (busyLabel || 'La crew travaille…') : '12 agents au repos — prêts à créer.'}
          {' '}<button className="daw-link" onClick={() => onGo({ kind: 'beatcrew', view: 'agents' }, 'creer')}>Ouvrir Créer</button>
        </p>
        <ul className="daw-agents daw-agents-compact" aria-label="La crew">
          {Object.values(CREW).map((a) => (
            <li key={a.id}>
              <button className="daw-agent" title={`${a.name} — ${a.role}`}
                onClick={() => onGo({ kind: 'beatcrew', view: 'agents' }, 'creer')}>
                <span className="daw-avatar" style={{ background: a.color }} aria-hidden="true">{a.name.slice(0, 2).toUpperCase()}</span>
                <span className="daw-agent-name">{a.name}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="daw-panel" aria-label="Projets récents">
        <div className="daw-panel-head">
          <h2>Projets récents</h2>
          <button className="daw-link" onClick={() => onGo({ kind: 'beatcrew', view: 'project' }, 'ecouter')}>Tous les projets</button>
        </div>
        {recents === null ? (
          <p className="daw-empty" role="status">Lecture des projets locaux…</p>
        ) : recents.length === 0 ? (
          <p className="daw-empty">Aucun projet sauvegardé pour l’instant : ton projet en cours apparaîtra ici après sa première sauvegarde locale.</p>
        ) : (
          <ul className="daw-recents">
            {recents.map((r) => (
              <li key={r.id}>
                <button onClick={() => (r.id === project.id
                  ? onGo({ kind: 'beatcrew', view: 'song' }, 'studio')
                  : onOpenRecent(r.id))}>
                  <span className="daw-recent-name">{r.name}{r.id === project.id ? ' · En cours' : ''}</span>
                  <small>{r.bpm} BPM{r.genre ? ` · ${r.genre}` : ''} · {relativeDay(r.updatedAt)}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <details className="daw-panel daw-fold">
        <summary>Options : styles du monde et templates (facultatif)</summary>
        <h2>Styles du monde</h2>
        <ul className="daw-styles">
          {ALL_MUSIC_BLUEPRINTS.map((b) => (
            <li key={b.id}>
              <button onClick={() => onPickBlueprint(b.name, Math.round((b.bpm[0] + b.bpm[1]) / 2), b.id)}>
                <span>{b.name}</span>
                <small>{b.bpm[0]}–{b.bpm[1]} BPM · {b.mode}</small>
              </button>
            </li>
          ))}
        </ul>
        <h2>Templates — premier morceau en 5 minutes</h2>
        <ul className="daw-templates">
          {PROJECT_TEMPLATES.map((t) => (
            <li key={t.id}>
              <button onClick={() => onTemplate(t)}>
                <span className="daw-template-name">{t.name}</span>
                <small>{t.world}{t.bpm > 0 ? ` · ${t.bpm} BPM` : ''} · {t.keyHint}</small>
                <small className="daw-template-tracks">{t.tracks.join(' · ')}</small>
              </button>
            </li>
          ))}
        </ul>
        <ol>{FIRST_TRACK_5_MIN.map((step) => <li key={step}>{step}</li>)}</ol>
      </details>

      <details className="daw-panel daw-fold">
        <summary>Appris de toi et raccourcis</summary>
        {learned?.length
          ? <ul>{learned.slice(0, 4).map((line) => <li key={line}>{line}</li>)}</ul>
          : <p role="status">{learned === null ? 'Lecture de tes verdicts…' : 'Récap illisible : Plus → Réglages de l’app → Tes goûts.'}</p>}
        <button className="daw-link" onClick={() => onGo({ kind: 'beatcrew', view: 'settings', anchor: 'panneau-gouts' }, 'plus')}>
          Tes goûts en détail
        </button>
        <ul>
          <li><strong>Ctrl+K</strong> recherche globale</li>
          <li><strong>Alt+I</strong> idée express</li>
          <li><strong>Alt+1…5</strong> changer d’onglet</li>
          <li><strong>Espace</strong> lecture/pause (Studio)</li>
          <li><strong>Ctrl+Z</strong> annuler</li>
        </ul>
      </details>
    </div>
  );
}

export function MenuPanel({ captureOpen, onCapture, a11y, onA11y, showHelp, onHelp, onSettings }: {
  captureOpen: boolean;
  onCapture: () => void;
  a11y: A11yPrefs;
  onA11y: (next: A11yPrefs) => void;
  showHelp: boolean;
  onHelp: () => void;
  onSettings: () => void;
}) {
  return (
    <div className="unified-menu-panel" role="region" aria-label="Menu">
      <button aria-expanded={captureOpen} onClick={onCapture}>+ Idée express</button>
      <button onClick={onSettings}>Réglages de l’app</button>
      <fieldset className="unified-menu-a11y">
        <legend>Accessibilité</legend>
        <label><input type="checkbox" checked={Boolean(a11y.large)}
          onChange={(e) => onA11y({ ...a11y, large: e.target.checked })} /> Texte agrandi</label>
        <label><input type="checkbox" checked={Boolean(a11y.motion)}
          onChange={(e) => onA11y({ ...a11y, motion: e.target.checked })} /> Réduire animations</label>
        <label><input type="checkbox" checked={Boolean(a11y.contrast)}
          onChange={(e) => onA11y({ ...a11y, contrast: e.target.checked })} /> Contraste renforcé</label>
      </fieldset>
      <button aria-expanded={showHelp} onClick={onHelp}>Aide</button>
      <p className="unified-menu-local">Local-first : fonctionne hors ligne, cloud seulement en renfort consenti.</p>
    </div>
  );
}

/**
 * Liste groupée d'un onglet (Studio, Bibliothèque, Plus, et re-tap sur
 * Écouter/Créer) : une ligne = un écran, profondeur 2, filtre local
 * pour les longues listes. Remplace chips et grille Plus.
 */
export function TabList({ tab, current, sessionReady, onGo }: {
  tab: NavTab;
  current: Surface;
  sessionReady: boolean;
  onGo: (surface: Surface, tabId: string) => void;
}) {
  const [filter, setFilter] = useState('');
  const needle = foldSearchText(filter.trim());
  const groups = tab.groups
    .map((g) => ({
      label: g.label,
      surfaces: needle
        ? g.surfaces.filter((e) => foldSearchText(`${e.label} ${e.sub} ${e.keywords ?? ''}`).includes(needle))
        : g.surfaces,
    }))
    .filter((g) => g.surfaces.length > 0);
  return (
    <div className="tab-list" role="region" aria-label={`${tab.label} : tous les écrans`}>
      <div className="tab-list-head">
        <h1>{tab.label}</h1>
        <p>{tab.sub}</p>
        <label className="unified-sr" htmlFor={`tab-filter-${tab.id}`}>Filtrer dans {tab.label}</label>
        <input id={`tab-filter-${tab.id}`} type="search" autoComplete="off"
          placeholder={`Filtrer dans ${tab.label}…`} value={filter}
          onChange={(e) => setFilter(e.target.value)} />
      </div>
      {groups.length === 0 && (
        <p className="tab-list-empty" role="status">Aucun écran pour « {filter.trim()} » dans {tab.label}. Essaie la recherche globale en haut.</p>
      )}
      {groups.map((g) => (
        <section key={g.label} className="tab-group" aria-label={g.label}>
          <h2>{g.label}</h2>
          <ul>
            {g.surfaces.map((e) => {
              const on = sameSurface(e.surface, current);
              return (
                <li key={e.label}>
                  <button className={on ? 'on' : ''}
                    aria-current={on ? 'page' : undefined}
                    disabled={!sessionReady && e.surface.kind === 'beatcrew'}
                    onClick={() => onGo(e.surface, tab.id)}>
                    <span className="tab-row-text">
                      <span className="tab-row-label">{e.label}</span>
                      <small>{e.sub}</small>
                    </span>
                    <span className="tab-row-chevron" aria-hidden="true">›</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
