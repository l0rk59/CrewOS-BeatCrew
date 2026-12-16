import { useEffect, useMemo, useRef, useState } from 'react';
import { GENRES, MOODS } from '../../agents/genres';
import { CREW, type AgentEvent, type AgentId, type Brief, type SamplingChoice, type Structure } from '../../agents/types';
import { NOTE_NAMES_FR, SCALE_LABELS, keyLabel } from '../../core/theory';
import type { ReferenceTrack, ScaleName } from '../../core/types';
import { analyseReference, describeReference } from '../../audio/reference';
import { askCrew, generateBeat, quickAction, rateBeat, stopCrew } from '../../state/session';
import { exportMp3, exportWav } from '../../state/files';
import { togglePlay } from '../Transport';
import { useStore } from '../../state/store';
import { modelInfo } from '../../agents/claude/models';
import { Icon } from '../Icon';
import { ALL_MUSIC_BLUEPRINTS } from '../../unified/musicBlueprints';
import { APP_VERSION, DEMO, sendReport } from '../../platform';

const QUICK: Array<{ id: Parameters<typeof quickAction>[0]; label: string }> = [
  { id: 'drums', label: 'Nouvelle batterie' },
  { id: 'bass', label: 'Nouvelle basse / 808' },
  { id: 'melody', label: 'Nouvelle mélodie' },
  { id: 'harmony', label: 'Nouveaux accords' },
  { id: 'sample', label: 'Digger un sample' },
  { id: 'song', label: 'Morceau complet' },
  { id: 'mix', label: 'Refaire le mix' },
  { id: 'master', label: 'Refaire le master' },
];

const SCALES: ScaleName[] = ['minor', 'major', 'harmonicMinor', 'dorian', 'phrygian', 'mixolydian', 'lydian'];

function Avatar({ id, size }: { id: AgentId; size?: number }) {
  const a = CREW[id];
  return (
    <div className="avatar" style={{ background: a.color, width: size, height: size }} aria-hidden="true">
      {a.name.slice(0, 1)}
    </div>
  );
}

const REPORT_REASONS = ['Offensant ou haineux', 'Dangereux ou illégal', 'Faux ou trompeur', 'Autre'];

/** Reporting a text written by Claude (stores and AI rules ask for it). */
function Report({ e }: { e: AgentEvent }) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState('');
  if (sent) return <p className="tiny muted">{sent}</p>;
  if (!open) return <button className="btn small ghost report" onClick={() => setOpen(true)}>Signaler</button>;
  const send = async (reason: string) => {
    const body = [`Motif : ${reason}`, `Agent : ${CREW[e.agent].name}`, `Date : ${new Date(e.time).toISOString()}`, `Version : BeatCrew ${APP_VERSION}`, '', 'Texte signalé :', (e.detail && e.kind === 'think' ? e.detail : e.text).slice(0, 3000)].join('\n');
    const r = await sendReport('Signalement d’un texte généré par IA (BeatCrew)', body);
    setSent(r === 'mail' ? 'Merci : ton e-mail de signalement est prêt à partir.' : r === 'copied' ? 'Signalement copié : colle-le dans un e-mail à l’éditeur de l’app.' : 'Le signalement n’a pas pu être préparé.');
  };
  return (
    <div className="row wrap" role="group" aria-label="Motif du signalement">
      {REPORT_REASONS.map((r) => (
        <button key={r} className="chip" onClick={() => void send(r)}>{r}</button>
      ))}
      <button className="btn small ghost" onClick={() => setOpen(false)}>Annuler</button>
    </div>
  );
}

function Message({ e }: { e: AgentEvent }) {
  const a = CREW[e.agent];
  const cls = e.kind === 'tool' || e.kind === 'think' ? 'tool' : e.kind === 'warn' ? 'warn' : e.kind === 'error' ? 'error' : e.kind === 'done' ? 'done' : '';
  return (
    <div className="msg">
      <Avatar id={e.agent} />
      <div className={`bubble ${cls}`}>
        {e.kind !== 'tool' && e.kind !== 'think' && (
          <div className="who">
            <b style={{ color: a.color }}>{a.name}</b> · {a.role}
            {e.ai && <span className="tiny muted"> · généré par IA</span>}
          </div>
        )}
        <p>{e.kind === 'tool' ? `${a.name} › ${e.text}` : e.kind === 'think' ? `${a.name} réfléchit…` : e.text}</p>
        {(e.detail || e.kind === 'think') && e.detail && (
          <details>
            <summary>{e.kind === 'think' ? 'Voir sa réflexion' : 'Détails'}</summary>
            <pre>{e.detail}</pre>
          </details>
        )}
        {e.ai && <Report e={e} />}
      </div>
    </div>
  );
}

/** The energy of the reference bar by bar, with its section starts. */
function EnergyStrip({ energy, sections }: { energy: number[]; sections: number[] }) {
  if (energy.length < 2) return null;
  const lo = Math.max(-30, Math.min(...energy));
  const w = 100 / energy.length;
  return (
    <svg className="energy" viewBox="0 0 100 24" preserveAspectRatio="none" role="img" aria-label="Énergie du morceau mesure par mesure">
      {energy.map((e, i) => {
        const h = Math.max(1.5, (22 * (Math.max(lo, e) - lo)) / (0 - lo || 1));
        return <rect key={i} x={i * w} y={24 - h} width={Math.max(0.3, w - 0.25)} height={h} rx={0.3} />;
      })}
      {sections.slice(1).map((b) => (
        <line key={b} x1={b * w} x2={b * w} y1={0} y2={24} />
      ))}
    </svg>
  );
}

export function AgentsView() {
  const busy = useStore((s) => s.busy);
  const playing = useStore((s) => s.playing);
  const log = useStore((s) => s.log);
  const settings = useStore((s) => s.settings);
  const usage = useStore((s) => s.usage);
  const project = useStore((s) => s.project);
  const [rated, setRated] = useState<{ id: string; liked: boolean } | null>(null);
  // Brief prérempli depuis CrewOS : lu une fois au montage, puis consommé.
  const [pending] = useState(() => useStore.getState().pendingBrief);
  useEffect(() => {
    if (pending) useStore.getState().setPendingBrief(null);
  }, [pending]);
  const [genre, setGenre] = useState(pending?.genre && GENRES.some((x) => x.id === pending.genre) ? pending.genre : project.genre ?? 'trap');
  const [mood, setMood] = useState(pending?.mood && MOODS.some((m) => m.id === pending.mood) ? pending.mood : project.mood ?? 'sombre');
  const [structure, setStructure] = useState<Structure>('song');
  const [sampling, setSampling] = useState<SamplingChoice>('auto');
  const [energy, setEnergy] = useState(0.6);
  const [complexity, setComplexity] = useState(0.55);
  const [prompt, setPrompt] = useState(pending?.prompt ?? '');
  const [autoBpm, setAutoBpm] = useState(!pending?.bpm);
  const [bpm, setBpm] = useState(pending?.bpm ?? 140);
  const [autoKey, setAutoKey] = useState(!pending?.key);
  const [keyRoot, setKeyRoot] = useState(pending?.key?.root ?? 5);
  const [keyScale, setKeyScale] = useState<ScaleName>(pending?.key?.scale ?? 'minor');
  // Blueprint monde profond : prérempli par héros/templates de l'accueil
  // (pendingBrief.worldBlueprintId), modifiable ici, transmis au Brief.
  const [worldBlueprintId, setWorldBlueprintId] = useState(
    pending?.worldBlueprintId && ALL_MUSIC_BLUEPRINTS.some((b) => b.id === pending.worldBlueprintId)
      ? pending.worldBlueprintId : '',
  );
  const [chat, setChat] = useState('');
  const [reference, setReference] = useState<ReferenceTrack | null>(null);
  const [refState, setRefState] = useState<{ busy: boolean; error: string }>({ busy: false, error: '' });
  // Formulaire facultatif replié sur mobile (prompt + style + CTA suffisent
  // pour générer), ouvert d'emblée sur desktop. Ouvert aussi si un brief
  // prérempli porte des réglages avancés, pour ne rien cacher.
  const [personnaliser, setPersonnaliser] = useState(
    () => typeof window === 'undefined'
      || !window.matchMedia('(max-width: 820px)').matches
      || !!(pending?.worldBlueprintId || pending?.bpm || pending?.key),
  );
  const [exportBusy, setExportBusy] = useState('');
  const refInput = useRef<HTMLInputElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  const studioRef = useRef<HTMLDivElement>(null);
  const claude = !DEMO && settings.agentMode === 'claude';
  const gateway = !DEMO && settings.agentMode === 'gateway';
  const claudeOk = claude && !!settings.apiKey;

  useEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log.length]);

  const active = useMemo(() => {
    const set = new Set<AgentId>();
    if (!busy || log.length === 0) return set;
    // Référence = dernier événement du log, pas Date.now() pendant le
    // rendu (purity) : agents intervenus dans les 8 s avant lui.
    const latest = log[log.length - 1]!.time;
    for (let i = log.length - 1; i >= 0 && i >= log.length - 6; i--) if (latest - log[i].time < 8000) set.add(log[i].agent);
    return set;
  }, [busy, log]);

  const g = GENRES.find((x) => x.id === genre) ?? GENRES[0];

  const pickReference = async (file?: File) => {
    if (!file) return;
    setRefState({ busy: true, error: '' });
    try {
      // the reference can come from any style: the ear decides its tempo on its own
      const r = await analyseReference(file);
      setReference(r);
      setRefState({ busy: false, error: '' });
    } catch (e) {
      setRefState({ busy: false, error: (e as Error).message });
    }
  };

  const start = () => {
    const brief: Brief = {
      genre,
      mood,
      structure,
      sampling,
      energy,
      complexity,
      prompt: prompt.trim() || undefined,
      bpm: autoBpm ? undefined : bpm,
      key: autoKey ? undefined : { root: keyRoot, scale: keyScale },
      reference: reference ?? undefined,
      worldBlueprintId: worldBlueprintId || undefined,
      worldDeep: !!worldBlueprintId,
    };
    void generateBeat(brief);
    // on a phone the studio is below the brief: show the crew at work
    if (window.innerWidth < 1100) setTimeout(() => studioRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const send = () => {
    const t = chat.trim();
    if (!t || busy) return;
    setChat('');
    void askCrew(t);
  };

  // Barre post-génération : écoute et export sans quitter l'écran Agents.
  const generated = !busy && (!!project.genre || log.some((e) => e.agent === 'producer' && e.kind === 'done'));
  const runExport = async (label: string, fn: () => Promise<string | null>) => {
    setExportBusy(label);
    try {
      const where = await fn();
      if (where) useStore.getState().toast(`Fichier ${where}.`);
    } catch (e) {
      useStore.getState().toast((e as Error).message, 'error');
    } finally {
      setExportBusy('');
    }
  };

  return (
    <div className="view">
      <div className="studio">
        <div className="col" style={{ gap: 14 }}>
          <div className="card col" style={{ gap: 12 }}>
            <div className="row">
              <h2 className="grow">Nouveau beat</h2>
            </div>
            <textarea
              placeholder="Décris ton beat (facultatif) : « un drill sombre avec un sample de chœur », « afro joyeux avec de la guitare à 104 BPM »…"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={2}
            />
            <div className="field">
              <label>Style</label>
              <div className="genres">
                {GENRES.map((x) => (
                  <button key={x.id} className={`genre ${genre === x.id ? 'on' : ''}`} aria-pressed={genre === x.id} onClick={() => setGenre(x.id)} title={x.description}>
                    <b>{x.name}</b>
                    <span>{x.bpm[0]}–{x.bpm[1]} BPM</span>
                  </button>
                ))}
              </div>
              <p className="tiny muted">{g.description}</p>
            </div>
            <details open={personnaliser} onToggle={(e) => setPersonnaliser(e.currentTarget.open)}>
              <summary style={{ minHeight: 48, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 600 }}>
                Personnaliser
                <span className="tiny muted" style={{ fontWeight: 400 }}>moteur, ambiance, tempo, référence… (facultatif)</span>
              </summary>
              <div className="col" style={{ gap: 12, paddingTop: 12 }}>
            <div className="field">
              <label>Moteur des agents</label>
              <div className="seg" role="group" aria-label="Moteur des agents" style={{ flexWrap: 'wrap' }}>
                <button className={!claude && !gateway ? 'on' : ''} aria-pressed={!claude && !gateway} onClick={() => useStore.getState().setSettings({ agentMode: 'local' })}>Intégré léger</button>
                <button className={gateway ? 'on' : ''} aria-pressed={gateway} disabled={DEMO} title={DEMO ? 'Disponible dans l’app Android ou Windows' : 'Renfort cloud gratuit ponctuel, résultats distillés localement'} onClick={() => useStore.getState().setSettings({ agentMode: 'gateway' })}>Cloud gratuit</button>
                <button className={claude ? 'on' : ''} aria-pressed={claude} disabled={DEMO} title={DEMO ? 'Disponible dans l’app Android ou Windows' : undefined} onClick={() => useStore.getState().setSettings({ agentMode: 'claude' })}>Claude</button>
              </div>
              <p className="small muted">
                {claude
                  ? claudeOk
                    ? `L’équipe locale fait un premier jet, puis Maestro (${modelInfo(settings.model).label}) et ses spécialistes le retravaillent selon ta demande.`
                    : 'Le mode Claude a besoin de ta clé API Anthropic (Réglages). En attendant, l’équipe locale travaille seule.'
                  : gateway
                    ? 'Renfort cloud gratuit ponctuel branché aux outils des agents ; le socle intégré léger reste le défaut et distille les résultats utiles localement.'
                    : 'Intelligence intégrée et légère dans BeatCrew, sans application externe ni gros modèle : symbolique, règles expertes, goût et RAG local.'}
              </p>
            </div>
            <div className="field">
              <label>Ambiance</label>
              <div className="row wrap">
                {MOODS.map((m) => (
                  <button key={m.id} className={`chip ${mood === m.id ? 'on' : ''}`} aria-pressed={mood === m.id} onClick={() => setMood(m.id)}>{m.label}</button>
                ))}
              </div>
            </div>
            <div className="row wrap" style={{ gap: 14 }}>
              <div className="field">
                <label>Structure</label>
                <div className="seg" role="group" aria-label="Structure">
                  <button className={structure === 'loop' ? 'on' : ''} aria-pressed={structure === 'loop'} onClick={() => setStructure('loop')}>Boucle</button>
                  <button className={structure === 'song' ? 'on' : ''} aria-pressed={structure === 'song'} onClick={() => setStructure('song')}>Morceau complet</button>
                </div>
              </div>
              <div className="field">
                <label>Sample</label>
                <div className="seg" role="group" aria-label="Sample">
                  <button className={sampling === 'auto' ? 'on' : ''} aria-pressed={sampling === 'auto'} onClick={() => setSampling('auto')}>Auto</button>
                  <button className={sampling === 'on' ? 'on' : ''} aria-pressed={sampling === 'on'} onClick={() => setSampling('on')}>Oui</button>
                  <button className={sampling === 'off' ? 'on' : ''} aria-pressed={sampling === 'off'} onClick={() => setSampling('off')}>Non</button>
                </div>
              </div>
            </div>
            <div className="slider">
              <span id="lbl-energy">Énergie</span>
              <input type="range" min={0} max={1} step={0.01} value={energy} onChange={(e) => setEnergy(+e.target.value)} aria-labelledby="lbl-energy" aria-valuetext={`${Math.round(energy * 100)} %`} />
              <span className="val">{Math.round(energy * 100)} %</span>
            </div>
            <div className="slider">
              <span id="lbl-complexity">Complexité</span>
              <input type="range" min={0} max={1} step={0.01} value={complexity} onChange={(e) => setComplexity(+e.target.value)} aria-labelledby="lbl-complexity" aria-valuetext={`${Math.round(complexity * 100)} %`} />
              <span className="val">{Math.round(complexity * 100)} %</span>
            </div>
            <div className="row wrap" style={{ gap: 14 }}>
              <div className="row">
                <button className={`chip ${autoBpm ? 'on' : ''}`} aria-pressed={autoBpm} onClick={() => setAutoBpm(!autoBpm)}>Tempo auto</button>
                {!autoBpm && <input className="input" type="number" min={50} max={220} value={bpm} onChange={(e) => setBpm(+e.target.value)} style={{ width: 80 }} aria-label="BPM" />}
              </div>
              <div className="row">
                <button className={`chip ${autoKey ? 'on' : ''}`} aria-pressed={autoKey} onClick={() => setAutoKey(!autoKey)}>Tonalité auto</button>
                {!autoKey && (
                  <>
                    <select value={keyRoot} onChange={(e) => setKeyRoot(+e.target.value)} aria-label="Tonique">
                      {NOTE_NAMES_FR.map((n, i) => <option key={n} value={i}>{n}</option>)}
                    </select>
                    <select value={keyScale} onChange={(e) => setKeyScale(e.target.value as ScaleName)} aria-label="Gamme">
                      {SCALES.map((s) => <option key={s} value={s}>{SCALE_LABELS[s]}</option>)}
                    </select>
                  </>
                )}
              </div>
            </div>
            <div className="field">
              <label htmlFor="world-blueprint">Blueprint musique du monde (profond)</label>
              <select id="world-blueprint" value={worldBlueprintId} onChange={(e) => {
                const id = e.target.value;
                setWorldBlueprintId(id);
                const bp = ALL_MUSIC_BLUEPRINTS.find((b) => b.id === id);
                if (bp) { setAutoBpm(false); setBpm(Math.round((bp.bpm[0] + bp.bpm[1]) / 2)); }
              }}>
                <option value="">Aucun (détection par mots-clés du brief)</option>
                {ALL_MUSIC_BLUEPRINTS.map((b) => (
                  <option key={b.id} value={b.id}>{b.name} · {b.bpm[0]}–{b.bpm[1]} BPM</option>
                ))}
              </select>
              {worldBlueprintId && (
                <p className="tiny muted">
                  {ALL_MUSIC_BLUEPRINTS.find((b) => b.id === worldBlueprintId)?.culture} — cycle, échelle
                  (microtons inclus), motif et palette du blueprint profond seront appliqués au beat.
                </p>
              )}
            </div>
            <div className="field">
              <label>Morceau de référence</label>
              {reference ? (
                <div className="refcard">
                  <div className="row">
                    <b className="grow">{reference.name}</b>
                    <button className="btn small ghost" onClick={() => setReference(null)}>Retirer</button>
                  </div>
                  <p className="tiny">{describeReference(reference)}</p>
                  <EnergyStrip energy={reference.profile.energy} sections={reference.profile.sections} />
                  <p className="tiny muted">
                    {autoBpm || autoKey ? 'L’équipe en reprend le tempo, la tonalité, le swing et la couleur du mix' : 'L’équipe en reprend la couleur du mix'} : aucune note ni aucun son n’est copié.
                  </p>
                </div>
              ) : (
                <div className="row wrap">
                  <button className="btn" disabled={refState.busy} onClick={() => refInput.current?.click()}>
                    {refState.busy ? <><span className="spinner" /> L’oreille écoute…</> : 'Importer un morceau…'}
                  </button>
                  <span className="tiny muted grow">Facultatif : un titre dont tu aimes le son. Il est analysé sur l’appareil, jamais envoyé.</span>
                </div>
              )}
              {refState.error && <p className="tiny" style={{ color: 'var(--danger)' }}>{refState.error}</p>}
              <input
                ref={refInput}
                type="file"
                accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac"
                hidden
                onChange={(e) => {
                  void pickReference(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>
              </div>
            </details>
            {/* CTA toujours visible sans scroll : barre sticky en bas du
                conteneur scrollable, fond opaque, safe-area mobile. */}
            <div
              style={{
                position: 'sticky',
                bottom: 0,
                zIndex: 20,
                background: 'var(--panel)',
                borderTop: '1px solid var(--line)',
                paddingTop: 10,
                paddingBottom: 'calc(10px + env(safe-area-inset-bottom, 0px))',
              }}
            >
              {busy ? (
                <button className="btn big danger" style={{ width: '100%', minHeight: 52 }} onClick={() => stopCrew()}>
                  <span className="spinner" /> Arrêter l’équipe
                </button>
              ) : (
                <button className="btn big primary" style={{ width: '100%', minHeight: 52 }} onClick={start}>
                  <Icon name="agents" /> Lancer l’équipe
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="col" style={{ gap: 14 }}>
          <div className="card">
            <div className="row">
              <h3 className="grow">L’équipe</h3>
              {project.genre && (
                <span className="badge">
                  {project.name} · {GENRES.find((x) => x.id === project.genre)?.name} · {Math.round(project.bpm)} BPM · {keyLabel(project.key)}
                </span>
              )}
            </div>
            <div className="crew" style={{ marginTop: 10 }}>
              {(Object.keys(CREW) as AgentId[]).map((id) => (
                <div key={id} className={`agent ${active.has(id) ? 'active' : ''}`} title={CREW[id].skills}>
                  <Avatar id={id} />
                  <div className="who">
                    <b>{CREW[id].name}</b>
                    <span>{CREW[id].role}</span>
                  </div>
                  {active.has(id) && <span className="pulse" />}
                </div>
              ))}
            </div>
          </div>

          <div className="card col" style={{ gap: 10 }} ref={studioRef}>
            <div className="row">
              <h3 className="grow">Studio</h3>
              {claude && usage.cost > 0 && (
                <span className="usage">
                  {Math.round((usage.input + usage.cacheRead + usage.cacheWrite) / 1000)}k jetons lus · {Math.round(usage.output / 1000)}k écrits · ~{usage.cost.toFixed(2)} $
                </span>
              )}
              {log.length > 0 && !busy && <button className="btn small ghost" onClick={() => useStore.getState().clearLog()}>Effacer</button>}
            </div>
            {generated && (
              <div className="col" style={{ gap: 8 }}>
                <div className="row wrap" style={{ gap: 8 }}>
                  <button
                    className="btn primary"
                    style={{ flex: '1 1 140px', minHeight: 48 }}
                    aria-pressed={playing}
                    onClick={() => togglePlay()}
                  >
                    <Icon name={playing ? 'stop' : 'play'} /> {playing ? 'Arrêter' : 'Écouter'}
                  </button>
                  <button
                    className="btn"
                    style={{ flex: '1 1 140px', minHeight: 48 }}
                    disabled={!!exportBusy}
                    onClick={() => void runExport('Rendu du morceau…', () => exportWav(project, 'song', undefined, 24, (m) => useStore.getState().toast(m, 'error')))}
                  >
                    <Icon name="download" /> Exporter WAV
                  </button>
                  <button
                    className="btn"
                    style={{ flex: '1 1 140px', minHeight: 48 }}
                    disabled={!!exportBusy}
                    onClick={() => void runExport('Rendu et encodage MP3…', () => exportMp3(project, 'song', undefined, (m) => useStore.getState().toast(m, 'error')))}
                  >
                    <Icon name="download" /> Exporter MP3
                  </button>
                  <button
                    className="btn"
                    style={{ flex: '1 1 140px', minHeight: 48 }}
                    onClick={() => useStore.getState().setView('project')}
                  >
                    <Icon name="folder" /> Projet / exports
                  </button>
                </div>
                {exportBusy && (
                  <div className="row small"><span className="spinner" /> {exportBusy}</div>
                )}
              </div>
            )}
            <div className="feed" ref={feedRef} aria-live="polite">
              {log.length === 0 && (
                <div className="empty">
                  <p>Choisis un style et lance l’équipe : chaque agent te dira ce qu’il fait.</p>
                  <p className="small" style={{ marginTop: 6 }}>Ensuite, demande des changements comme à un producteur : « plus de rolls », « 808 qui glisse », « mets-le en Sol mineur »…</p>
                </div>
              )}
              {log.map((e) => <Message key={e.id} e={e} />)}
            </div>
            {project.crew?.vision && !busy && log.some((e) => e.agent === 'producer' && e.kind === 'done') && (
              <div className="row wrap taste">
                <span className="small muted">
                  {rated?.id === project.id
                    ? `Ton avis : ${rated.liked ? 'j’aime' : 'pas pour moi'} — tu peux changer, l’ancien vote sera défait.`
                    : `Cette direction (${project.crew.vision.lane}) te plaît ?`}
                </span>
                <button className="chip" aria-pressed={rated?.id === project.id && rated.liked} disabled={rated?.id === project.id && rated.liked}
                  onClick={() => { rateBeat(true); setRated({ id: project.id, liked: true }); }}>J’aime</button>
                <button className="chip" aria-pressed={rated?.id === project.id && !rated.liked} disabled={rated?.id === project.id && !rated.liked}
                  onClick={() => { rateBeat(false); setRated({ id: project.id, liked: false }); }}>Pas pour moi</button>
              </div>
            )}
            <div className="row wrap">
              {QUICK.map((q) => (
                <button key={q.id} className="chip" disabled={busy} onClick={() => void quickAction(q.id)}>{q.label}</button>
              ))}
            </div>
            <div className="chatbar">
              <textarea
                placeholder={claudeOk ? 'Demande ce que tu veux à Maestro et son équipe…' : 'Demande un changement : « plus sombre », « refais la batterie avec plus de rolls », « passe à 150 bpm »…'}
                value={chat}
                onChange={(e) => setChat(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                rows={1}
              />
              <button className="btn primary icon" disabled={busy || !chat.trim()} onClick={send} aria-label="Envoyer">
                <Icon name="send" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
