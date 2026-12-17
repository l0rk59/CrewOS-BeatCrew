// Écran « Versions & Live » (points 1-4 validés Lorenzo 2026-12-17) :
// 1. A/B aveugle intégré, 2. signature sonore personnelle,
// 3. stems et remix, 4. live/performance. Automatique partout :
// les agents préparent, Lorenzo écoute et tranche.

import { useEffect, useState } from 'react';
import { useStore } from '../../state/store';
import {
  applySignatureToCurrent, blindBattleState, cancelBlindBattle, chooseBlindSide,
  deriveSignatureFromCurrent, loadSignature, playBlindSide, remixCurrent, saveSignature,
  startBlindBattle, stopBlindSide,
} from '../../state/session';
import { NEUTRAL_SIGNATURE, describeSignature, type SignatureProfile } from '../../agents/signature';
import {
  blindSeriesState, cancelBlindSeries, chooseSeriesSide, extendBlindSeries, playSeriesSide,
  startBlindSeries, stopSeriesSide,
} from '../../state/blind-series';
import { GENRES } from '../../agents/genres';
import { stemGroupsOf } from '../../audio/stem-groups';
import { exportStemGroups, exportStems } from '../../state/files';
import { engine } from '../../audio/engine/engine';
import { startPlayback } from '../../state/session';
import { sectionSteps } from '../../core/project';
import { LIVE_TRANSITIONS, loopRangeForSection, type LiveTransitionKind } from '../../integration/live';
import { Icon } from '../Icon';
import { barsLabel } from '../format';
import './versions-live.css';

function BlindSection() {
  const busy = useStore((s) => s.busy);
  const [, force] = useState(0);
  const [result, setResult] = useState<string[] | null>(null);
  const state = blindBattleState();
  const refresh = () => force((n) => n + 1);

  return (
    <section className="sb-panel" id="ab-aveugle" tabIndex={-1} aria-label="A/B aveugle">
      <h3 style={{ margin: 0 }}>1 · A/B aveugle — ton oreille tranche</h3>
      <p className="sb-guide">
        Les agents préparent une seconde version en secret. Même extrait (boucle principale ×2),
        même niveau d’écoute, aucune étiquette : ni nom, ni style, ni score. Tu écoutes, tu choisis,
        on te révèle qui était qui — et les agents apprennent de ton oreille pour les prochains morceaux.
        {state.battles > 0 ? ` Duels déjà tranchés : ${state.battles}.` : ''}
      </p>
      {!state.active ? (
        <div className="row">
          <button
            className="btn accent sb-cta" disabled={busy}
            onClick={() => { setResult(null); void startBlindBattle().then(refresh); }}
          >
            <Icon name="dice" /> Lancer un duel aveugle
          </button>
        </div>
      ) : (
        <>
          <div className="vl-duel">
            {([0, 1] as const).map((i) => (
              <div key={i} className={`vl-side ${state.playing === i ? 'playing' : ''}`}>
                <b>Version {i + 1}</b>
                <button
                  className="btn" disabled={busy}
                  aria-pressed={state.playing === i}
                  aria-label={`${state.playing === i ? 'Arrêter' : 'Écouter'} la Version ${i + 1}`}
                  onClick={() => void playBlindSide(i).then(refresh)}
                >
                  <Icon name={state.playing === i ? 'stop' : 'play'} />
                  {state.playing === i ? 'Arrêter' : 'Écouter'}
                </button>
                <button
                  className="btn accent" disabled={busy}
                  aria-label={`Choisir la Version ${i + 1}`}
                  onClick={() => { setResult(chooseBlindSide(i)); refresh(); }}
                >
                  Je choisis celle-ci
                </button>
              </div>
            ))}
          </div>
          <div className="row">
            <button className="btn ghost" onClick={() => { stopBlindSide(); refresh(); }}>
              <Icon name="stop" /> Couper l’écoute
            </button>
            <button className="btn ghost" onClick={() => { cancelBlindBattle(); refresh(); }}>
              Abandonner le duel (rien n’est appris)
            </button>
          </div>
        </>
      )}
      {result && (
        <div className="vl-result" role="status">
          {result.map((line, i) => <p key={i} className="small">{line}</p>)}
        </div>
      )}
      <SeriesBlock busy={busy} />
    </section>
  );
}

/**
 * Série A/B multi-rounds : champion contre challengers secrets, un axe
 * différent par round (batterie, mélodie, basse, harmonie, tout).
 * Identités révélées seulement à la fin ; chaque choix apprend.
 */
function SeriesBlock({ busy }: { busy: boolean }) {
  const [, force] = useState(0);
  const [rounds, setRounds] = useState(5);
  const [result, setResult] = useState<string[] | null>(null);
  const series = blindSeriesState();
  const refresh = () => force((n) => n + 1);

  return (
    <div className="vl-series" id="ab-serie" tabIndex={-1} aria-label="Série A/B multi-rounds">
      <h4 style={{ margin: '10px 0 0' }}>Série multi-rounds — champion contre challengers</h4>
      <p className="sb-guide">
        Plus profond qu’un duel : la gagnante reste championne, les agents fabriquent un
        nouveau challenger à chaque round en changeant d’axe. Côtés remélangés, identités
        secrètes jusqu’à la fin, arrêt automatique si le score devient intouchable.
        La championne finale devient ta version ouverte.
      </p>
      {!series.active ? (
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <div className="row" role="group" aria-label="Nombre de rounds">
            {[3, 5, 7].map((n) => (
              <button key={n} className={`chip ${rounds === n ? 'on' : ''}`} aria-pressed={rounds === n}
                onClick={() => setRounds(n)}>{n} rounds max</button>
            ))}
          </div>
          <button className="btn accent sb-cta" disabled={busy}
            onClick={() => { setResult(null); void startBlindSeries(rounds).then(refresh); }}>
            <Icon name="dice" /> Lancer la série aveugle
          </button>
          {series.canExtend && (
            <button className="btn" disabled={busy}
              aria-label="Prolonger la série serrée de deux rounds"
              onClick={() => { void extendBlindSeries().then((lines) => { setResult(lines); refresh(); }); }}>
              Prolonger la série serrée (+2 rounds)
            </button>
          )}
        </div>
      ) : (
        <>
          <p className="small" role="status">
            Round {series.round}/{series.totalRounds} · score de la lignée championne :
            {' '}{series.championWins} — {series.challengerWins} challengers
            {series.preparing ? ' · les agents préparent le challenger en secret…' : ''}
          </p>
          <div className="vl-duel">
            {([0, 1] as const).map((i) => (
              <div key={i} className={`vl-side ${series.playing === i ? 'playing' : ''}`}>
                <b>Version {i + 1}</b>
                <button className="btn" disabled={busy || series.preparing}
                  aria-pressed={series.playing === i}
                  aria-label={`${series.playing === i ? 'Arrêter' : 'Écouter'} la Version ${i + 1} du round`}
                  onClick={() => void playSeriesSide(i).then(refresh)}>
                  <Icon name={series.playing === i ? 'stop' : 'play'} />
                  {series.playing === i ? 'Arrêter' : 'Écouter'}
                </button>
                <button className="btn accent" disabled={busy || series.preparing}
                  aria-label={`Choisir la Version ${i + 1} pour ce round`}
                  onClick={() => { void chooseSeriesSide(i).then((lines) => { setResult(lines); refresh(); }); }}>
                  Je choisis celle-ci
                </button>
              </div>
            ))}
          </div>
          <div className="row">
            <button className="btn ghost" onClick={() => { stopSeriesSide(); refresh(); }}>
              <Icon name="stop" /> Couper l’écoute
            </button>
            <button className="btn ghost" onClick={() => { setResult(cancelBlindSeries()); refresh(); }}>
              Abandonner la série (choix déjà faits conservés)
            </button>
          </div>
        </>
      )}
      {result && (
        <div className="vl-result" role="status">
          {result.map((line, i) => <p key={i} className="small">{line}</p>)}
        </div>
      )}
    </div>
  );
}

const SIG_DIMS: Array<{ key: 'warmth' | 'brightness' | 'space' | 'punch' | 'width'; label: string; hint: string }> = [
  { key: 'warmth', label: 'Chaleur', hint: 'graves et saturation douce' },
  { key: 'brightness', label: 'Brillance', hint: 'aigus et présence' },
  { key: 'space', label: 'Espace', hint: 'reverb et delay' },
  { key: 'punch', label: 'Punch', hint: 'attaques et drive batterie/basse' },
  { key: 'width', label: 'Largeur', hint: 'image stéréo' },
];

function SignatureSection() {
  const [profile, setProfile] = useState<SignatureProfile>(() => loadSignature() ?? { ...NEUTRAL_SIGNATURE });
  const locked = profile.locked;
  const update = (patch: Partial<SignatureProfile>, save = false) => {
    const next = { ...profile, ...patch };
    setProfile(next);
    if (save) saveSignature(next);
  };
  return (
    <section className="sb-panel" aria-label="Signature sonore personnelle">
      <h3 style={{ margin: 0 }}>2 · Signature sonore personnelle</h3>
      <p className="sb-guide">{describeSignature(profile.enabled ? profile : undefined)}</p>
      <p className="sb-guide">
        Dose ton profil : les agents l’appliquent partout (génération, retouche, remix) avant le mix
        mesuré. Verrouillé, il est figé et obligatoire ; tes verrous manuels par piste restent prioritaires.
      </p>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button
          className={`chip ${profile.enabled ? 'on' : ''}`} aria-pressed={profile.enabled} disabled={locked}
          onClick={() => update({ enabled: !profile.enabled }, true)}
        >
          {profile.enabled ? 'Signature active' : 'Activer la signature'}
        </button>
        <button
          className={`chip ${locked ? 'on' : ''}`} aria-pressed={locked}
          onClick={() => update({ locked: !locked, enabled: true }, true)}
        >
          <Icon name="key" /> {locked ? 'Verrouillée (figée)' : 'Verrouiller'}
        </button>
        <button className="btn small" disabled={locked} onClick={() => {
          const derived = deriveSignatureFromCurrent();
          if (derived) setProfile(derived);
          else useStore.getState().toast('Signature non dérivée : sauvegarde locale impossible (stockage plein ?), rien n’a été changé.', 'error');
        }}>
          <Icon name="wand" /> Dériver depuis ce morceau
        </button>
        <button className="btn small accent" disabled={!profile.enabled} onClick={applySignatureToCurrent}>
          Appliquer au morceau actuel
        </button>
      </div>
      <label className="vl-slider">
        <span>Dosage global</span>
        <input
          type="range" min={0} max={100} step={1} value={Math.round(profile.amount * 100)}
          disabled={locked || !profile.enabled} aria-label="Dosage global de la signature"
          onChange={(e) => update({ amount: Number(e.target.value) / 100 }, true)}
        />
        <output>{Math.round(profile.amount * 100)} %</output>
      </label>
      {SIG_DIMS.map(({ key, label, hint }) => (
        <label key={key} className="vl-slider">
          <span>{label} <small className="muted">({hint})</small></span>
          <input
            type="range" min={-100} max={100} step={1} value={Math.round(profile[key] * 100)}
            disabled={locked || !profile.enabled} aria-label={`${label} de la signature`}
            onChange={(e) => update({ [key]: Number(e.target.value) / 100 } as Partial<SignatureProfile>, true)}
          />
          <output>{profile[key] > 0 ? '+' : ''}{Math.round(profile[key] * 100)} %</output>
        </label>
      ))}
    </section>
  );
}

function StemsRemixSection() {
  const project = useStore((s) => s.project);
  const playMode = useStore((s) => s.playMode);
  const patternId = useStore((s) => s.patternId);
  const busy = useStore((s) => s.busy);
  const toast = useStore((s) => s.toast);
  const [target, setTarget] = useState<string>(() => GENRES.find((g) => g.id !== project.genre)?.id ?? 'house');
  const [progress, setProgress] = useState<number | null>(null);
  const groups = stemGroupsOf(project);

  const runExport = (label: string, fn: () => Promise<string | null>) => {
    setProgress(0);
    void fn()
      .then((where) => toast(where ? `${label} exportés (${where}).` : 'Export annulé.'))
      .catch((e: unknown) => toast(`${label} : ${e instanceof Error ? e.message : String(e)}`, 'error'))
      .finally(() => setProgress(null));
  };

  return (
    <section className="sb-panel vl-wide" aria-label="Stems et remix">
      <h3 style={{ margin: 0 }}>3 · Stems et remix</h3>
      <p className="sb-guide">
        Séparation réelle rendue sur l’appareil : une piste par fichier, ou par famille
        ({groups.map((g) => `${g.label} (${g.trackNames.length})`).join(' · ') || 'aucune piste'}).
        Mix de pistes inclus, sans traitement master — dit dans le ZIP, pas caché.
      </p>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button
          className="btn" disabled={busy || progress !== null || groups.length === 0}
          onClick={() => runExport('Stems pistes', () => exportStems(project, playMode, patternId,
            (d, t) => setProgress(t ? d / t : 0), (m) => toast(m, 'error')))}
        >
          <Icon name="layers" /> Stems par piste (ZIP)
        </button>
        <button
          className="btn" disabled={busy || progress !== null || groups.length === 0}
          onClick={() => runExport('Stems groupes', () => exportStemGroups(project, playMode, patternId,
            (d, t) => setProgress(t ? d / t : 0), (m) => toast(m, 'error')))}
        >
          <Icon name="layers" /> Stems par famille (ZIP)
        </button>
        {progress !== null && <span className="small muted" role="status">Rendu {Math.round(progress * 100)} %…</span>}
      </div>
      <p className="sb-guide">
        Remix dans un autre style : les agents gardent tonalité, accords et mélodie,
        refont batterie, basse, tempo et structure dans le style cible, puis remesurent
        mix et master (ta signature comprise). L’original reste en réserve pour un duel aveugle.
      </p>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <select
          value={target} onChange={(e) => setTarget(e.target.value)}
          aria-label="Style cible du remix" style={{ minHeight: 48, flex: '1 1 200px' }}
        >
          {GENRES.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} ({g.bpm[0]}–{g.bpm[1]} BPM){g.id === project.genre ? ' — style actuel, réarrangement' : ''}
            </option>
          ))}
        </select>
        <button className="btn accent sb-cta" disabled={busy} onClick={() => void remixCurrent(target)}>
          <Icon name="wand" /> Remixer en {GENRES.find((g) => g.id === target)?.name}
        </button>
      </div>
    </section>
  );
}

function LiveSection() {
  const project = useStore((s) => s.project);
  const playing = useStore((s) => s.playing);
  const playMode = useStore((s) => s.playMode);
  const patternId = useStore((s) => s.patternId);
  const toast = useStore((s) => s.toast);
  const setView = useStore((s) => s.setView);
  const [, force] = useState(0);
  const refresh = () => force((n) => n + 1);
  useEffect(() => engine.subscribe(refresh), []);
  const groups = stemGroupsOf(project);
  const pending = engine.pendingPattern;
  const loop = engine.loopRange;

  const toggleGroupMute = (trackIds: string[]) => {
    const tracks = project.tracks.filter((t) => trackIds.includes(t.id));
    const allMuted = tracks.every((t) => t.mixer.mute);
    useStore.getState().update((draft) => {
      for (const t of draft.tracks) {
        if (trackIds.includes(t.id)) t.mixer.mute = !allMuted;
      }
    }, { coalesce: 'live-group-mute' });
    refresh();
  };

  const toggleSectionLoop = (sectionId: string) => {
    const range = loopRangeForSection(project.sections, sectionId, (sec) => {
      const full = project.sections.find((x) => x.id === sec.id)!;
      return sectionSteps(full, project.patterns.find((pt) => pt.id === full.patternId));
    });
    if (!range) { toast('Section introuvable dans la forme actuelle : boucle impossible, rien n’a été changé.', 'error'); return; }
    if (loop && loop.from === range.from && loop.to === range.to) {
      engine.setLoopRange(null);
      toast('Boucle de section levée : le morceau repart en lecture normale.');
    } else {
      engine.setLoopRange(range);
      if (!playing || playMode !== 'song') startPlayback('song', patternId, range.from);
      toast('Section en boucle : elle se répétera jusqu’à ce que tu la lèves.');
    }
    refresh();
  };

  return (
    <section className="sb-panel vl-wide" aria-label="Live et performance">
      <h3 style={{ margin: 0 }}>4 · Live / performance</h3>
      <p className="sb-guide">
        Tout est quantifié à la mesure : lance un pattern, boucle une section, coupe une famille,
        envoie une transition DJ — ça prend effet au prochain temps fort, sans trou.
        Les pads d’instruments restent dans Studio → Pads.
      </p>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button className="btn accent" onClick={() => { startPlayback('song', patternId); refresh(); }}>
          <Icon name="play" /> Jouer le morceau
        </button>
        <button className="btn" disabled={!playing} onClick={() => { engine.stop(); refresh(); }}>
          <Icon name="stop" /> Stop
        </button>
        <button className="btn ghost" onClick={() => setView('pads')}>
          <Icon name="pads" /> Pads d’instruments
        </button>
        <span className="small muted" role="status">
          {playing ? `En lecture (${playMode === 'song' ? 'morceau' : 'pattern'})` : 'À l’arrêt'}
          {pending ? ' · pattern en attente de la prochaine mesure' : ''}
          {loop ? ' · section en boucle' : ''}
        </span>
      </div>

      <h4 style={{ margin: '6px 0 0' }}>Patterns — lancement quantifié</h4>
      {project.patterns.length === 0 && <p className="small muted">Aucun pattern pour l’instant : génère un morceau, les pads de lancement apparaîtront ici tout seuls.</p>}
      <div className="vl-pads">
        {project.patterns.map((pt) => {
          const active = playing && playMode === 'pattern' && engine.patternId === pt.id && !pending;
          const queued = pending?.patternId === pt.id;
          return (
            <button
              key={pt.id} className={`vl-pad ${queued ? 'queued' : ''}`}
              aria-pressed={active || queued}
              aria-label={`Lancer le pattern ${pt.name} à la prochaine mesure`}
              onClick={() => {
                const at = engine.queuePattern(pt.id);
                useStore.setState({ patternId: pt.id, playMode: 'pattern' });
                toast(at < 0 ? `Pattern ${pt.name} lancé.` : `Pattern ${pt.name} en attente : il part à la prochaine mesure.`);
                refresh();
              }}
            >
              {pt.name}
              <small>{queued ? 'en attente…' : active ? 'en lecture' : `${barsLabel(pt.length)}${pt.part ? ` · ${pt.part}` : ''}`}</small>
            </button>
          );
        })}
      </div>

      <h4 style={{ margin: '6px 0 0' }}>Sections — boucle live</h4>
      {project.sections.length === 0 && <p className="small muted">Aucune section pour l’instant : la forme du morceau généré donnera les boucles live.</p>}
      <div className="vl-pads">
        {project.sections.map((sec) => {
          const range = loopRangeForSection(project.sections, sec.id, (x) => {
            const full = project.sections.find((y) => y.id === x.id)!;
            return sectionSteps(full, project.patterns.find((pt) => pt.id === full.patternId));
          });
          const active = !!loop && !!range && loop.from === range.from && loop.to === range.to;
          return (
            <button
              key={sec.id} className="vl-pad" aria-pressed={active}
              aria-label={`${active ? 'Lever la boucle de' : 'Boucler'} la section ${sec.name}`}
              onClick={() => toggleSectionLoop(sec.id)}
            >
              {sec.name}
              <small>{active ? 'en boucle — toucher pour lever' : `${sec.bars} mes.`}</small>
            </button>
          );
        })}
      </div>

      <h4 style={{ margin: '6px 0 0' }}>Familles — mute live (stems en direct)</h4>
      {groups.length === 0 && <p className="small muted">Aucune piste pour l’instant : les familles (batterie, basse…) apparaîtront avec le morceau.</p>}
      <div className="vl-pads">
        {groups.map((g) => {
          const tracks = project.tracks.filter((t) => g.trackIds.includes(t.id));
          const allMuted = tracks.length > 0 && tracks.every((t) => t.mixer.mute);
          return (
            <button
              key={g.id} className="vl-pad" aria-pressed={allMuted}
              aria-label={`${allMuted ? 'Réactiver' : 'Couper'} la famille ${g.label}`}
              onClick={() => toggleGroupMute(g.trackIds)}
            >
              {g.label}
              <small>{allMuted ? 'coupée — toucher pour réactiver' : `${g.trackNames.length} piste(s)`}</small>
            </button>
          );
        })}
      </div>

      <h4 style={{ margin: '6px 0 0' }}>Transitions DJ directes</h4>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {LIVE_TRANSITIONS.map((t) => (
          <button
            key={t.kind} className="btn" disabled={!playing}
            aria-label={`Transition ${t.label}, quantifiée à la mesure`}
            onClick={() => {
              const ok = engine.liveTransition(t.kind as LiveTransitionKind);
              toast(ok ? `Transition « ${t.label} » armée au prochain temps fort.` : 'Lance la lecture d’abord pour une transition live.', ok ? 'info' : 'error');
              refresh();
            }}
          >
            <Icon name="vinyl" /> {t.label}
          </button>
        ))}
      </div>
      {!playing && <p className="small muted">Transitions disponibles dès que la lecture tourne.</p>}
    </section>
  );
}

export function VersionsLiveView() {
  return (
    <div className="view sb-view">
      <header className="sb-hero">
        <div className="sb-hero-main">
          <span className="sb-eyebrow">Studio · Versions &amp; Live</span>
          <h2 className="sb-title">Versions &amp; Live</h2>
          <p className="sb-guide">
            Duel aveugle, signature sonore, stems, remix et performance en direct :
            les agents préparent tout, toi tu écoutes, tu gardes, tu retouches ou tu jettes.
          </p>
        </div>
      </header>
      <div className="vl-grid">
        <BlindSection />
        <SignatureSection />
        <StemsRemixSection />
        <LiveSection />
      </div>
    </div>
  );
}
