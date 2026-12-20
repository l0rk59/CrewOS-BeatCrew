import { useEffect, useRef, useState, type ReactNode } from 'react';
import { toast, useStore as useBeatCrewStore } from '../state/store';
import { keyLabel } from '../core/theory';
import { formatClock, isEmptyProject, songDurationSeconds } from '../core/project';
import { CREW } from '../agents/types';
import { A11Y_OPTIONS, sameSurface, type NavTab, type Surface } from './navigation';
import { foldSearchText } from './shortcuts';
import { clamp, errorFr, withDeadline } from '../core/util';
import { PlayerB } from '../ui/views/PlayerB';
import { homeCrewStatusLine } from '../integration/auto-crew-state';
import { Tgl } from '../ui/Chip';
import { Icon } from '../ui/Icon';
import { AutoDownloadBanner } from './AutoDownloadBanner';
import { HearingBanner } from './HearingBanner';
import { UpdateBanner } from './UpdateBanner';

// Bannières du shell dans le même chunk paresseux que le chrome
// (lot G marge bundle) : tout arrive au premier rendu, un seul
// dictionnaire gzip au lieu de micro-chunks séparés. Composants et
// positions inchangés.
export { AutoCrewBanner } from '../ui/views/AutoCrewBanner';

/**
 * Bannières d'accueil (audit vécu : persistantes sur tous les
 * onglets, empilées au premier lancement). Téléchargement et mise à
 * jour ne vivent que sur l'accueil Écouter — leur état persiste et
 * le panneau Packs fait foi ailleurs. L'alerte auditive reste
 * globale : c'est une alerte de sécurité pendant l'écoute, fermable,
 * jamais un encadré permanent.
 */
export function ShellBanners() {
  return (
    <>
      <AutoDownloadBanner />
      <UpdateBanner />
    </>
  );
}

export { HearingBanner };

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
  // Projet de départ vide (audit inf13) : le transport PC, toujours
  // visible, annonçait « Nouveau beat · Fa mineur · swing 50 % »
  // comme un morceau alors que l'accueil dit « aucun morceau ».
  const emptyProject = useBeatCrewStore((s) => isEmptyProject(s.project));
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
    const b = clamp(Math.round(v * 10) / 10, 40, 240);
    // Bornage dit (lot fiab4) : taper 999 devenait 240 en silence,
    // comme si la saisie avait été acceptée telle quelle.
    if (b !== Math.round(v * 10) / 10) {
      toast(`BPM borné à ${b} (plage 40 à 240).`);
    }
    useBeatCrewStore.getState().update((p) => { p.bpm = b; }, { coalesce: 'bpm' });
    setBpmText(String(b));
  };
  const commitBpm = () => setBpm(parseFloat(bpmText.replace(',', '.')));
  // Tap tempo (repris de l'ancien transport interne, supprimé en
  // embarqué : un seul transport, en bas de la coquille).
  const taps = useRef<number[]>([]);
  const tapTimer = useRef(0);
  const [tapCount, setTapCount] = useState(0);
  const tap = () => {
    const now = performance.now();
    const list = taps.current.filter((t) => now - t < 8000);
    if (list.length && now - list[list.length - 1]! > 2000) list.length = 0;
    list.push(now);
    taps.current = list.slice(-6);
    // Retour visible dès le 1er tap (lot fiab4) : avant, deux taps
    // muets laissaient croire le bouton mort (le title est invisible
    // au tactile et le bouton n'existe qu'en PC).
    setTapCount(Math.min(3, taps.current.length));
    // Compteur périmé effacé (lot fiab5) : « Tap 2/3 » restait affiché
    // indéfiniment après un tap abandonné.
    window.clearTimeout(tapTimer.current);
    tapTimer.current = window.setTimeout(() => { taps.current = []; setTapCount(0); }, 2500);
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
  // Jamais de clic muet (ux3) : si le chunk transport ne charge pas,
  // l'échec se dit au lieu de laisser un bouton mort en silence.
  const transport = (fn: (m: typeof import('../ui/Transport')) => void) => {
    void import('../ui/Transport').then(fn).catch((e: unknown) => {
      toast(
        `Lecture impossible : ${errorFr(e)}. Réessaie dans un instant.`,
        'error',
      );
    });
  };
  return (
    <div className="unified-transport-mini" role="region" aria-label="Transport">
      {/* Projet vide (audit inf17, desktop) : « Aucun morceau » côtoyait
          le BPM par défaut du projet de départ (140, éditable),
          Pattern/Morceau, Pattern A, Tap et Métronome — les contrôles
          d'un morceau qui n'existe pas, et un tempo que la création en
          cours écraserait de toute façon. Tant qu'il n'y a aucune note,
          le transport dit seulement l'état vide ; tous les contrôles
          reviennent dès le premier morceau (le tempo manuel se choisit
          dans le brief Créer). Annuler/Rétablir et la crew restent :
          l'historique et la navigation sont réels même à vide. */}
      <button className={`unified-play${playing && !paused ? ' on' : ''}`}
        disabled={emptyProject && !playing}
        aria-label={emptyProject && !playing ? 'Lecture (aucun morceau pour l’instant)' : paused ? 'Reprendre' : playing ? 'Pause' : 'Lecture'}
        title={emptyProject && !playing ? 'Aucun morceau pour l’instant' : undefined}
        onPointerDown={() => { void import('../ui/Transport'); }}
        onClick={() => transport((m) => m.togglePlay())}>
        <Icon name={playing && !paused ? 'pause' : 'play'} size={20} />
      </button>
      <span className="unified-transport-title" title={emptyProject ? 'Aucun morceau pour l’instant' : name}>{emptyProject ? 'Aucun morceau' : name}</span>
      {emptyProject ? (
        <span className="unified-transport-empty">projet vide</span>
      ) : (<>
      <span className="unified-transport-bpm">
        <button className="unified-transport-step" aria-label="Moins vite" disabled={bpm <= 40}
          title={bpm <= 40 ? 'Tempo minimum (40 BPM)' : undefined}
          onClick={() => setBpm(bpm - 1)}><Icon name="minus" size={16} /></button>
        <input value={bpmText} inputMode="decimal" aria-label="BPM (40 à 240)" min={40} max={240}
          title="BPM, entre 40 et 240"
          onChange={(e) => setBpmText(e.target.value)} onBlur={commitBpm}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        <span aria-hidden="true">BPM</span>
        <button className="unified-transport-step" aria-label="Plus vite" disabled={bpm >= 240}
          title={bpm >= 240 ? 'Tempo maximum (240 BPM)' : undefined}
          onClick={() => setBpm(bpm + 1)}><Icon name="plus" size={16} /></button>
      </span>
      <span className="unified-transport-seg" role="group" aria-label="Mode de lecture">
        <Tgl on={playMode === 'pattern'}
          onClick={() => transport((m) => m.switchPlayMode('pattern'))}>Pattern</Tgl>
        <Tgl on={playMode === 'song'}
          onClick={() => transport((m) => m.switchPlayMode('song'))}>Morceau</Tgl>
      </span>
      </>)}
      {/* Desktop : transport complet omniprésent (masqué en mobile compact) */}
      <span className="unified-transport-extra">
        {!emptyProject && playMode === 'pattern' && (
          <select className="unified-transport-pattern" value={patternId} aria-label="Pattern"
            onChange={(e) => transport((m) => m.pickPattern(e.target.value))}>
            {/* Pattern courant absent de la liste (supprimé/restauré) :
                le dire, au lieu d’afficher le premier pattern comme
                s’il était sélectionné (chiffre faux, lot fiab5). */}
            {!patterns.some((pt) => pt.id === patternId) && (
              <option value={patternId}>Pattern introuvable</option>
            )}
            {patterns.map((pt) => <option key={pt.id} value={pt.id}>{pt.name}</option>)}
          </select>
        )}
        {!emptyProject && (<>
        <button onClick={tap} title="Tape le tempo (trois fois ou plus)">{tapCount > 0 && tapCount < 3 ? `Tap ${tapCount}/3` : 'Tap'}</button>
        <span className="unified-transport-pos" title="Position (mesure.temps)">{posLabel}</span>
        <span className="unified-transport-key">{`${keyLabel(musicalKey)} · swing ${Math.round(swing)} %`}</span>
        <Tgl
          on={metronome}
          onClick={() => useBeatCrewStore.getState().setSettings({ metronome: !metronome })}>
          Métronome
        </Tgl>
        </>)}
        {/* aria-label obligatoire : entre 821 et 1349 px le libellé visible
            est masqué (CSS) et le glyphe est aria-hidden — sans lui le
            bouton n'a aucun nom accessible (axe button-name, CI #16) */}
        <button disabled={!canUndo} aria-label="Annuler" title="Annuler (Ctrl+Z)" onClick={() => useBeatCrewStore.getState().undo()}>
          <Icon name="undo" size={16} /><span className="unified-transport-btn-label"> Annuler</span>
        </button>
        <button disabled={!canRedo} aria-label="Rétablir" title="Rétablir (Ctrl+Shift+Z)" onClick={() => useBeatCrewStore.getState().redo()}>
          <Icon name="redo" size={16} /><span className="unified-transport-btn-label"> Rétablir</span>
        </button>
        {/* État court seulement (audit inf17) : le libellé détaillé
            (busyLabel) est déjà dit par la surface — bannière crew sur
            Écouter, ligne crew de l'accueil, barre d'activité Studio.
            Le répéter ici faisait la troisième copie du même texte à
            l'écran. Le détail reste en title et dans Créer (clic). */}
        <button className={`unified-transport-crew${busy ? ' working' : ''}`} disabled={!onAgents} onClick={onAgents}
          title={busy ? (busyLabel || 'La crew travaille — ouvrir Créer') : 'Ouvrir Créer'}>
          <span className="daw-status-dot" aria-hidden="true" />
          {busy ? 'Crew au travail' : 'Crew au repos'}
        </button>
      </span>
    </div>
  );
}


interface RecentProject { id: string; name: string; genre?: string; freeLabel?: string; bpm: number; updatedAt: number }

function relativeDay(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return 'date inconnue';
  const d = new Date(ts); const now = new Date();
  const same = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  // Horloge décalée / projet importé du futur (lot fiab4) : le dire,
  // pas l'annoncer « aujourd’hui » comme un projet frais.
  if (ts > Date.now() + 5 * 60_000) return `date future (${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })})`;
  if (same(d, now)) return `aujourd’hui ${time}`;
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  if (same(d, yesterday)) return `hier ${time}`;
  // Année affichée hors année courante : « 3 janv. » sans année
  // laissait croire à un projet récent vieux d'un an (chiffre faux).
  return d.toLocaleDateString('fr-FR', {
    day: 'numeric', month: 'short',
    ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  });
}

/**
 * Écouter (refonte A) : lecteur premier, garder/retoucher/jeter juste
 * au-dessus (bannière crew rendue par la coquille), récents, crew en
 * une ligne d'état + grille compacte. Aucun catalogue styles/
 * templates ici (audit vécu : contraire au libre par défaut, ~20
 * cartes) — ils vivent en option avancée dans Créer, rien de perdu.
 * Le Hub CrewOS n'est plus doublé ici (Plus/Écouter -> Vue d'ensemble).
 */
export function DawHome({ sessionReady, onGo, onCreate, onCapture, onOpenRecent, afterPlayer }: {
  sessionReady: boolean;
  onGo: (surface: Surface, dest: string) => void;
  onCreate: () => void;
  onCapture: () => void;
  onOpenRecent: (id: string) => void;
  /** Bannières/onboarding : après le lecteur, avant les récents. */
  afterPlayer?: ReactNode;
}) {
  const project = useBeatCrewStore((s) => s.project);
  const busy = useBeatCrewStore((s) => s.busy);
  const busyLabel = useBeatCrewStore((s) => s.busyLabel);
  const autoWorking = useBeatCrewStore((s) => s.autoCrew.status === 'working');
  const [recents, setRecents] = useState<RecentProject[] | null>(null);
  const [learned, setLearned] = useState<string[] | null>(null);
  // Vide ≠ erreur (ent-fiab) : un échec de lecture ne doit pas se
  // déguiser en « aucun projet » / « récap illisible » quand il n'y
  // a simplement rien encore — ni l'inverse.
  // Erreurs séparées par source (lot fiab2) : un échec récents ne
  // doit pas afficher « récap illisible », ni l'inverse — l'ancien
  // drapeau partagé dépendait de l'ordre d'arrivée des promesses.
  const [recentsError, setRecentsError] = useState(false);
  const [learnedError, setLearnedError] = useState(false);
  const [reload, setReload] = useState(0);
  const [learnedOpen, setLearnedOpen] = useState(false);

  useEffect(() => {
    if (!sessionReady) return;
    let alive = true;
    // Pas de gate sur `busy` (lot pcfix) : la crew occupée au boot
    // laissait « Lecture des projets locaux… » pour toujours, la
    // lecture n'était même pas lancée. Échéance 8 s : un IndexedDB
    // bloqué (autre onglet/version PC) dit son échec avec Réessayer
    // au lieu d'un chargement éternel.
    void withDeadline(import('../state/db'), 8000, 'lecture des projets trop longue')
      .then(({ db }) => {
        // Stockage indisponible ≠ aucun projet (lot inf12) : avant,
        // [] affichait un faux vide et Lorenzo pouvait
        // croire ses projets perdus. Erreur dite + Réessayer.
        if (!db.available()) throw new Error('stockage local indisponible');
        return withDeadline(db.listProjects(), 8000, 'lecture des projets trop longue');
      })
      .then((list) => { if (alive) { setRecents([...list].sort((a, b) => (Number.isFinite(b.updatedAt) ? b.updatedAt : 0) - (Number.isFinite(a.updatedAt) ? a.updatedAt : 0)).slice(0, 6)); setRecentsError(false); } })
      .catch(() => { if (alive) { setRecents([]); setRecentsError(true); } });
    void withDeadline(import('../state/session'), 8000, 'lecture des verdicts trop longue')
      .then(({ crewLearnedLines }) => { if (alive) { setLearned(crewLearnedLines()); setLearnedError(false); } })
      .catch(() => { if (alive) { setLearned([]); setLearnedError(true); } });
    return () => { alive = false; };
  }, [sessionReady, project.id, reload]);

  // Sauvegarde auto (1,2 s après modification) vs liste lue une fois :
  // sans relecture, « aucun projet sauvegardé » contredisait la
  // sauvegarde automatique affichée juste au-dessus (audit vécu).
  useEffect(() => {
    if (!sessionReady || recents === null || recents.some((r) => r.id === project.id)) return;
    const timer = window.setTimeout(() => setReload((n) => n + 1), 2000);
    return () => window.clearTimeout(timer);
  }, [sessionReady, recents, project.id, project.updatedAt]);

  const seconds = songDurationSeconds(project);
  // Premier lancement : pas de faux morceau « Nouveau beat 0:07 »
  // (audit vécu) — titre et méta disent l'état vide, le lecteur aussi.
  const empty = isEmptyProject(project);
  return (
    <div className="daw-home">
      <section className="daw-listen" aria-label="Écouter ton morceau">
        <div className="daw-project-head">
          <div className="daw-project-title">
            <p className="daw-eyebrow">Musique libre</p>
            {/* Pas le même titre que le lecteur juste dessous (audit
                inf13 : « Aucun morceau pour l’instant » deux fois). */}
            <h1>{empty ? 'Ton studio libre' : project.name}</h1>
            <p className="daw-save">
              {/* Vide : pas de « la crew crée toute seule » ici (audit
                  inf17) — la bannière au-dessus le dit avec le détail
                  et l'arrêt, et l'affirmation était fausse crew en
                  pause ou en erreur. L'en-tête dit le cadre, pas l'état. */}
              {!sessionReady
                ? 'Restauration de ton dernier projet…'
                : empty
                  ? 'Libre par défaut, aucun style à choisir · sauvegarde locale auto'
                  : `${Math.round(project.bpm)} BPM · ${keyLabel(project.key)} · ${formatClock(seconds)} · sauvegarde locale auto, modifié ${relativeDay(project.updatedAt)}`}
            </p>
          </div>
        </div>
        <PlayerB />
        {/* Actions réduites (audit vécu : 104 boutons à l'accueil) :
            Morceau/Mix vivent dans Studio, pas doublés ici. */}
        <div className="daw-project-actions">
          {/* Vide : le lecteur propose déjà « Créer un morceau » juste
              au-dessus et il n'y a rien à retoucher (audit inf13 :
              même bouton deux fois de suite). */}
          {((empty ? [
            ['+ Idée express', onCapture, 'daw-action-capture'],
          ] : [
            ['Créer un morceau', onCreate, 'daw-cta'],
            ['Retoucher avec la crew', () => onGo({ kind: 'beatcrew', view: 'agents', anchor: 'panneau-discussion' }, 'creer')],
            ['+ Idée express', onCapture, 'daw-action-capture'],
          ]) as Array<[string, () => void, string?]>).map(([label, fn, cls]) => (
            <button key={label} className={cls} onClick={fn}>{label}</button>
          ))}
        </div>
        <p className="daw-crew-status" role="status">
          {/* Création autonome en cours : la bannière au-dessus du
              lecteur porte déjà le détail et l'arrêt (audit inf17,
              triple copie du même état). Cette ligne dit la présence
              et où suivre le détail. Un autre travail (retouche…)
              n'a pas de bannière : son libellé reste dit ici. */}
          {homeCrewStatusLine(autoWorking, busy, busyLabel, Object.keys(CREW).length)}
          {' '}<button className="daw-link" onClick={() => onGo({ kind: 'beatcrew', view: 'agents' }, 'creer')}>Ouvrir Créer</button>
        </p>
        {/* Crew en présence, pas en boutons : 12 boutons identiques
            vers Créer gonflaient l'accueil (audit vécu) ; le lien
            « Ouvrir Créer » ci-dessus et l'onglet Créer font foi. */}
        <ul className="daw-agents daw-agents-compact" aria-label="La crew">
          {Object.values(CREW).map((a) => (
            <li key={a.id}>
              <span className="daw-agent" title={`${a.name} — ${a.role}`}>
                <span className="daw-avatar" style={{ background: a.color }} aria-hidden="true">{a.name.slice(0, 2).toUpperCase()}</span>
                <span className="daw-agent-name">{a.name}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      {afterPlayer}

      <section className="daw-panel" aria-label="Projets récents">
        <div className="daw-panel-head">
          <h2>Projets récents</h2>
          <button className="daw-link" onClick={() => onGo({ kind: 'beatcrew', view: 'project' }, 'ecouter')}>Tous les projets</button>
        </div>
        {recents === null ? (
          <p className="daw-empty" role="status">{!sessionReady
            // La lecture n'est même pas lancée avant la restauration
            // (audit inf13 : « Lecture… » affichée à tort).
            ? 'Tes projets récents arrivent dès la restauration terminée.'
            : busy
              ? 'La crew travaille : tes projets récents s’afficheront juste après.'
              : 'Lecture des projets locaux…'}</p>
        ) : recents.length === 0 && recentsError ? (
          <p className="daw-empty" role="alert">Lecture des projets locaux impossible pour l’instant — tes projets ne sont pas perdus. <button className="daw-link" onClick={() => { setRecents(null); setReload((n) => n + 1); }}>Réessayer</button></p>
        ) : recents.length === 0 ? (
          /* Création en cours (audit inf18) : la liste lue vide
             basculait de « la crew travaille » à « aucun morceau
             sauvegardé… dès que la crew crée » alors qu'elle crée
             déjà — l'état vide dit la création, pas un faux vide. */
          <p className="daw-empty">{autoWorking || busy
            ? 'La crew crée ton morceau : il s’enregistrera ici tout seul dès qu’il est prêt, sans geste de ta part.'
            : 'Aucun morceau sauvegardé pour l’instant : dès que la crew crée ou que tu modifies, la sauvegarde locale automatique l’enregistre ici, sans geste de ta part.'}</p>
        ) : (
          <ul className="daw-recents">
            {recents.map((r) => (
              <li key={r.id}>
                <button onClick={() => (r.id === project.id
                  ? onGo({ kind: 'beatcrew', view: 'song' }, 'studio')
                  : onOpenRecent(r.id))}>
                  <span className="daw-recent-name">{r.name}{r.id === project.id ? ' · En cours' : ''}</span>
                  <small>{r.freeLabel ? `${r.freeLabel} · ` : ''}{Number.isFinite(r.bpm) && r.bpm > 0 ? `${Math.round(r.bpm)} BPM · ` : ''}{relativeDay(r.updatedAt)}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <details className="daw-panel daw-fold" open={learnedOpen}
        onToggle={(e) => setLearnedOpen(e.currentTarget.open)}>
        <summary>Appris de toi et raccourcis</summary>
        {learnedOpen && (<>
        {learned?.length
          ? <ul>{learned.slice(0, 4).map((line, i) => <li key={`${i}-${line}`}>{line}</li>)}</ul>
          : <p role="status">{learned === null
            ? (!sessionReady ? 'Tes verdicts arrivent dès la restauration terminée.' : 'Lecture de tes verdicts…')
            : learnedError
              ? 'Récap illisible pour l’instant : Plus → Réglages de l’app → Tes goûts.'
              : 'Rien appris pour l’instant : garde ou jette un morceau, les agents retiendront tes verdicts.'}</p>}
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
        </>)}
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
        {A11Y_OPTIONS.map(([key, label]) => (
            <label key={key}><input type="checkbox" checked={Boolean(a11y[key])}
              onChange={(e) => onA11y({ ...a11y, [key]: e.target.checked })} /> {label}</label>
          ))}
      </fieldset>
      <button aria-expanded={showHelp} onClick={onHelp}>Aide</button>
      <p className="unified-menu-local">Sur ton appareil : fonctionne hors ligne, le cloud ne sert qu’en renfort, avec ton accord.</p>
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
        <p className="tab-list-empty" role="status">Aucun écran pour « {filter.trim()} » dans {tab.label}.{' '}
          <button type="button" className="daw-link" onClick={() => {
          setFilter('');
          // Le bouton disparaît avec le filtre vide : focus au champ.
          document.getElementById(`tab-filter-${tab.id}`)?.focus();
        }}>Effacer le filtre</button>
          {' '}ou essaie la recherche globale en haut.</p>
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
                    title={!sessionReady && e.surface.kind === 'beatcrew' ? 'Restauration du dernier projet en cours…' : undefined}
                    onClick={() => onGo(e.surface, tab.id)}>
                    <span className="tab-row-text">
                      <span className="tab-row-label">{e.label}</span>
                      {/* Raison visible, pas seulement en title (invisible au tactile) */}
                      <small>{!sessionReady && e.surface.kind === 'beatcrew'
                        ? 'Restauration du dernier projet en cours…' : e.sub}</small>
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

/**
 * Aide + onboarding (lot fiab2) : sortis du chunk d'entrée vers ce
 * chunk chrome déjà chargé au premier rendu — le premier écran ne
 * paie plus ~4 Ko de texte conditionnel. Contenu inchangé.
 */
export function HelpPanel({ onClose }: { onClose: () => void }) {
  return (
    <section className="unified-help" id="unified-help" tabIndex={-1} aria-label="Aide rapide">
      <h2>Aide rapide</h2>
      <ul>
        <li className="unified-help-touch"><strong>Au doigt</strong> : 5 onglets en bas : Écouter (lecteur, garder/retoucher/jeter), Créer (brief + discussion crew), Studio, Bibliothèque, Plus (sorties, appareils, réglages). Chaque onglet ouvre une liste groupée ou son écran ; re-tape l’onglet actif pour sa liste. Recherche en haut, « ⋯ » pour l’idée express, les réglages et l’accessibilité.</li>
        <li className="unified-help-keys"><strong>Ctrl+K</strong> : recherche globale (↑/↓ + Entrée pour ouvrir). <strong>Alt+I</strong> : capture express d’idée. <strong>Alt+1…5</strong> : changer d’onglet. <strong>Échap</strong> : fermer recherche/aide/capture.</li>
        <li className="unified-help-keys"><strong>Dans le Studio</strong> : Espace = lecture/pause, Ctrl+Z / Ctrl+Shift+Z = annuler/rétablir le projet. <strong>Dans CrewOS</strong> : Ctrl+Z = annuler la dernière action du workspace.</li>
        <li><strong>Zéro geste</strong> : ouvre l’app, la crew a déjà créé un morceau complet toute seule (composition, effets, mix, mastering). Écoute-le dans Écouter, garde-le, retouche-le ou jette-le. Pause auto à tout moment, réglage dans Plus → Réglages de l’app.</li>
        <li><strong>Créer</strong> : brief, discussion crew, album, fusion, radio, agents et cerveau.</li>
        <li><strong>Studio</strong> : séquenceur, piano roll, pads, sampler, morceau, mix et effets (auto, assisté ou manuel ; tes verrous ne sont jamais écrasés).</li>
        <li><strong>Bibliothèque → Voix et tags</strong> : voix originales, micro, découpe et droits.</li>
        <li><strong>Plus</strong> : sorties et droits, modèles et appareils (PC + téléphones même réseau), réglages et sauvegardes.</li>
      </ul>
      <h3>Où trouver quoi</h3>
      <ul>
        <li><strong>Un son</strong> : Bibliothèque → Samples. <strong>Une voix</strong> : Bibliothèque → Voix et tags.</li>
        <li><strong>Publier</strong> : Plus → Préparer une sortie, puis Droits et licences.</li>
        <li><strong>Ton goût</strong> : Bibliothèque → Ton goût Spotify.</li>
        <li><strong>Sauvegarder</strong> : Plus → Sauvegardes, ou Écouter → Projet et exports.</li>
        <li><strong>Discussion crew</strong> : Créer → Discussion avec la crew. <strong>Album, fusion, radio</strong> : Créer. <strong>Relais, scellée, sortie pro</strong> : Plus. Ou Ctrl+K.</li>
      </ul>
      <button type="button" onClick={onClose}>Fermer l’aide</button>
    </section>
  );
}

export function OnboardingPanel({ onCreate, onCapture, onStudio, onDismiss }: {
  onCreate: () => void;
  onCapture: () => void;
  onStudio: () => void;
  onDismiss: () => void;
}) {
  // Audit inf18, premier lancement frais : la crew crée déjà, mais
  // l'onboarding proposait « Créer mon premier morceau » (contradit
  // « rien à lancer » juste au-dessus), « Capturer une idée » en
  // double du « + Idée express » du lecteur, et disait d'écouter
  // « depuis la bannière » alors que l'écoute vit dans le lecteur.
  // Pendant la création, seuls les gestes non doublés restent ;
  // créer/capturer reviennent si la crew est en pause ou en erreur.
  const autoWorking = useBeatCrewStore((s) => s.autoCrew.status === 'working');
  const steps: Array<[string, string]> = [
    ['1 · Ouvre', 'l’app : la crew crée un morceau complet toute seule (composition, effets, mix, mastering).'],
    ['2 · Écoute', 'dans le lecteur en haut de cet écran dès qu’il est prêt, puis garde, retouche ou jette.'],
    ['3 · Exporte', 'en WAV/MP3 quand il te plaît — ou décris ton propre morceau dans Créer.'],
  ];
  const actions: Array<[string, () => void]> = autoWorking
    ? [
      ['Ouvrir le studio', onStudio],
      ['J’ai compris', onDismiss],
    ]
    : [
      ['Créer mon premier morceau', onCreate],
      ['Capturer une idée', onCapture],
      ['Ouvrir le studio', onStudio],
      ['J’ai compris', onDismiss],
    ];
  return (
    <section className="unified-onboarding" aria-label="Bienvenue">
      <div>
        <h2>Bienvenue dans ton studio fusionné</h2>
        <p>La crew autonome est activée par défaut : les agents créent seuls, tu gardes toujours la main sur les effets verrouillés, les droits et les publications.</p>
        <ol className="unified-onboarding-steps">
          {steps.map(([head, rest]) => <li key={head}><strong>{head}</strong> {rest}</li>)}
        </ol>
      </div>
      <div className="unified-onboarding-actions">
        {actions.map(([label, fn]) => <button key={label} type="button" onClick={fn}>{label}</button>)}
      </div>
    </section>
  );
}

/**
 * Capture express (lot fiab4) : formulaire sorti du chunk d'entrée
 * vers ce chunk chrome déjà chargé au premier rendu, comme l'aide et
 * l'onboarding avant lui. Contenu et ids inchangés.
 */
export function CaptureForm({ text, error, onText, onSubmit, onCancel }: {
  text: string; error: string;
  onText: (v: string) => void; onSubmit: () => void; onCancel: () => void;
}) {
  return (
    // inf22 a11y : nom de landmark unique — « Capture express d’idée »
    // existe déjà sur l'écran Capturer une idée (IdeaCatcher) et ce
    // formulaire global peut s'ouvrir par-dessus (landmark-unique axe).
    <form className="unified-capture" aria-label="Capture express d’idée — raccourci global"
      onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <label htmlFor="unified-capture-input">Ton idée, en une ligne</label>
      <input id="unified-capture-input" type="text" autoComplete="off" autoFocus
        placeholder="Boucle nocturne 92bpm #sombre"
        value={text} onChange={(e) => onText(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby="unified-capture-hint" />
      <button type="submit">Capturer</button>
      <button type="button" className="ghost" onClick={onCancel}>Annuler</button>
      <p id="unified-capture-hint" className="unified-capture-hint">
        Entrée pour enregistrer dans Idées. « 92bpm » et « #sombre » sont reconnus et retirés du titre ; le reste est gardé tel quel.
      </p>
      {error && <p className="unified-capture-error" role="alert">{error}</p>}
    </form>
  );
}
