// Écran Créer / Agents — direction C « Crew vivante », complète.
// Mobile : bandeau crew en haut du brief, prompt + style + ambiance visibles,
// personnalisation en accordéons (valeur actuelle dans le résumé, ≤ 1 tap),
// CTA sticky, grille des 12 agents, fil d'activité, post-génération en avant.
// PC (≥ 1100 px, voir agents-crew.css) : brief | équipe permanente | fil
// latéral, personnalisation ouverte d'emblée, densité pro clavier/souris.
// Aucune fonction de l'ancien écran n'a disparu : moteur local/cloud/Claude,
// structure, sample, énergie, complexité, tempo, tonalité, blueprint musique
// du monde, morceau de référence, historique + signalement IA, critique
// (J'aime / Pas pour moi), retouches rapides, chat, exports WAV/MP3/projet.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { GENRES, MOODS } from '../../agents/genres';
import { CREW, type AgentEvent, type Brief, type SamplingChoice, type Structure } from '../../agents/types';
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
import { AgentAvatar, CrewPresence, CrewStrip } from './CrewPresence';
import './agents-crew.css';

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

const KIND_LABEL: Record<AgentEvent['kind'], string> = {
  start: 'commence',
  info: 'info',
  think: 'réfléchit',
  tool: 'outil',
  done: 'terminé',
  warn: 'attention',
  error: 'erreur',
};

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
  const time = new Date(e.time).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="msg">
      <AgentAvatar id={e.agent} size={32} />
      <div className={`bubble ${cls}`}>
        <div className="who">
          <b style={{ color: a.color }}>{a.name}</b>
          <span>· {a.role}</span>
          <span className={`cv-kind is-${e.kind}`}>{KIND_LABEL[e.kind]}</span>
          <span className="tiny muted">{time}</span>
          {e.ai && <span className="tiny muted">· généré par IA</span>}
        </div>
        <p>{e.kind === 'tool' ? `${a.name} › ${e.text}` : e.kind === 'think' ? `${a.name} réfléchit…` : e.text}</p>
        {e.detail && (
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

type GroupId = 'moteur' | 'forme' | 'tempo' | 'monde' | 'reference';

/** Accordéon de personnalisation : le résumé porte la valeur actuelle. */
function Group({ id, title, value, open, onToggle, children }: {
  id: GroupId;
  title: string;
  value: string;
  open: boolean;
  onToggle: (id: GroupId, open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <details className="cv-group" open={open} onToggle={(e) => onToggle(id, e.currentTarget.open)}>
      <summary>
        <span>{title}</span>
        <span className="cv-group-value">{value}</span>
      </summary>
      <div className="cv-group-body">{children}</div>
    </details>
  );
}

type FeedFilter = 'tout' | 'messages' | 'outils';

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
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('tout');
  // Personnalisation : accordéons repliés sur mobile (prompt + style +
  // ambiance + CTA suffisent), ouverts d'emblée sur PC — pas d'accordéon
  // forcé au grand écran. Ouverts aussi si un brief prérempli porte des
  // réglages avancés, pour ne rien cacher.
  const [openGroups, setOpenGroups] = useState<Record<GroupId, boolean>>(() => {
    const desktop = typeof window === 'undefined' || window.matchMedia('(min-width: 821px)').matches;
    return {
      moteur: desktop,
      forme: desktop,
      tempo: desktop || !!(pending?.bpm || pending?.key),
      monde: desktop || !!pending?.worldBlueprintId,
      reference: desktop,
    };
  });
  const toggleGroup = (id: GroupId, open: boolean) =>
    setOpenGroups((g) => (g[id] === open ? g : { ...g, [id]: open }));
  const [exportBusy, setExportBusy] = useState('');
  const refInput = useRef<HTMLInputElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  const crewRef = useRef<HTMLDivElement>(null);
  const genresRef = useRef<HTMLDivElement>(null);
  const claude = !DEMO && settings.agentMode === 'claude';
  const gateway = !DEMO && settings.agentMode === 'gateway';
  const claudeOk = claude && !!settings.apiKey;

  useEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log.length, feedFilter]);

  // Rail des styles (mobile) : amener le style choisi dans le champ, sans
  // faire défiler la page.
  useEffect(() => {
    const rail = genresRef.current;
    const on = rail?.querySelector<HTMLElement>('.genre.on');
    if (rail && on && rail.scrollWidth > rail.clientWidth) {
      rail.scrollLeft = Math.max(0, on.offsetLeft - 12);
    }
    // une seule fois au montage : ensuite l'utilisateur fait défiler lui-même
  }, []);

  const g = GENRES.find((x) => x.id === genre) ?? GENRES[0]!;
  const moodLabel = MOODS.find((m) => m.id === mood)?.label ?? mood;
  const engineLabel = claude ? 'Claude' : gateway ? 'Cloud gratuit' : 'Intégré léger';
  const blueprint = ALL_MUSIC_BLUEPRINTS.find((b) => b.id === worldBlueprintId);
  const shownLog = feedFilter === 'tout'
    ? log
    : log.filter((e) => (feedFilter === 'outils' ? e.kind === 'tool' || e.kind === 'think' : e.kind !== 'tool' && e.kind !== 'think'));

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
    // on a phone the crew is below the brief: show the team at work
    if (window.innerWidth < 1100) setTimeout(() => crewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const send = () => {
    const t = chat.trim();
    if (!t || busy) return;
    setChat('');
    void askCrew(t);
  };

  // Barre post-génération : écoute et export sans quitter l'écran Créer.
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
    <div className="view cv">
      <div className="cv-layout">
        {/* ---------- Brief : primaire visible, secondaire en accordéons ---------- */}
        <section className="card cv-brief">
          <div className="cv-brief-head">
            <h2>Nouveau beat</h2>
            <p>Décris, choisis un style, lance l’équipe : le morceau naît sous tes yeux.</p>
          </div>

          {/* Crew vivante dès le premier écran mobile (sur PC : grille latérale) */}
          <div className="cv-strip-wrap">
            <CrewStrip log={log} busy={busy} />
          </div>

          <div className="field">
            <label htmlFor="cv-prompt">Décris ton beat (facultatif)</label>
            <textarea
              id="cv-prompt"
              className="cv-prompt"
              placeholder="« un drill sombre avec un sample de chœur », « afro joyeux avec de la guitare à 104 BPM »…"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={2}
            />
          </div>

          <div className="field">
            <label>Style</label>
            <div className="genres" ref={genresRef}>
              {GENRES.map((x) => (
                <button key={x.id} className={`genre ${genre === x.id ? 'on' : ''}`} aria-pressed={genre === x.id} onClick={() => setGenre(x.id)} title={x.description}>
                  <b>{x.name}</b>
                  <span>{x.bpm[0]}–{x.bpm[1]} BPM</span>
                </button>
              ))}
            </div>
            <p className="cv-genre-desc">{g.description}</p>
          </div>

          <div className="field">
            <label>Ambiance</label>
            <div className="row wrap">
              {MOODS.map((m) => (
                <button key={m.id} className={`chip ${mood === m.id ? 'on' : ''}`} aria-pressed={mood === m.id} onClick={() => setMood(m.id)}>{m.label}</button>
              ))}
            </div>
          </div>

          <div className="cv-groups">
            <Group id="moteur" title="Moteur des agents" value={engineLabel} open={openGroups.moteur} onToggle={toggleGroup}>
              <div className="seg" role="group" aria-label="Moteur des agents">
                <button className={!claude && !gateway ? 'on' : ''} aria-pressed={!claude && !gateway} onClick={() => useStore.getState().setSettings({ agentMode: 'local' })}>Intégré léger</button>
                <button className={gateway ? 'on' : ''} aria-pressed={gateway} disabled={DEMO} title={DEMO ? 'Disponible dans l’app Android ou Windows' : 'Renfort cloud gratuit ponctuel, résultats distillés localement'} onClick={() => useStore.getState().setSettings({ agentMode: 'gateway' })}>Cloud gratuit</button>
                <button className={claude ? 'on' : ''} aria-pressed={claude} disabled={DEMO} title={DEMO ? 'Disponible dans l’app Android ou Windows' : undefined} onClick={() => useStore.getState().setSettings({ agentMode: 'claude' })}>Claude</button>
              </div>
              <p className="cv-hint">
                {claude
                  ? claudeOk
                    ? `L’équipe locale fait un premier jet, puis Maestro (${modelInfo(settings.model).label}) et ses spécialistes le retravaillent selon ta demande.`
                    : 'Le mode Claude a besoin de ta clé API Anthropic (Réglages). En attendant, l’équipe locale travaille seule.'
                  : gateway
                    ? 'Renfort cloud gratuit ponctuel branché aux outils des agents ; le socle intégré léger reste le défaut et distille les résultats utiles localement.'
                    : 'Intelligence intégrée et légère dans BeatCrew, sans application externe ni gros modèle : symbolique, règles expertes, goût et RAG local.'}
              </p>
            </Group>

            <Group
              id="forme"
              title="Structure, sample, intensité"
              value={`${structure === 'song' ? 'Morceau complet' : 'Boucle'} · Sample ${sampling === 'auto' ? 'auto' : sampling === 'on' ? 'oui' : 'non'}`}
              open={openGroups.forme}
              onToggle={toggleGroup}
            >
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
            </Group>

            <Group
              id="tempo"
              title="Tempo et tonalité"
              value={`${autoBpm ? 'Tempo auto' : `${bpm} BPM`} · ${autoKey ? 'Tonalité auto' : `${NOTE_NAMES_FR[keyRoot]} ${SCALE_LABELS[keyScale]}`}`}
              open={openGroups.tempo}
              onToggle={toggleGroup}
            >
              <div className="row wrap" style={{ gap: 14 }}>
                <div className="row">
                  <button className={`chip ${autoBpm ? 'on' : ''}`} aria-pressed={autoBpm} onClick={() => setAutoBpm(!autoBpm)}>Tempo auto</button>
                  {!autoBpm && <input className="input" type="number" min={50} max={220} value={bpm} onChange={(e) => setBpm(+e.target.value)} style={{ width: 88 }} aria-label="BPM" />}
                </div>
                <div className="row wrap">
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
            </Group>

            <Group
              id="monde"
              title="Musique du monde (blueprint)"
              value={blueprint ? blueprint.name : 'Aucun'}
              open={openGroups.monde}
              onToggle={toggleGroup}
            >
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
                {blueprint && (
                  <p className="cv-hint">
                    {blueprint.culture} — cycle, échelle (microtons inclus), motif et palette du
                    blueprint profond seront appliqués au beat.
                  </p>
                )}
              </div>
            </Group>

            <Group
              id="reference"
              title="Morceau de référence"
              value={reference ? reference.name : 'Aucun'}
              open={openGroups.reference}
              onToggle={toggleGroup}
            >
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
                  <span className="cv-hint grow">Facultatif : un titre dont tu aimes le son. Il est analysé sur l’appareil, jamais envoyé.</span>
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
            </Group>
          </div>

          <p className="cv-summary">
            <span><b>{g.name}</b> · {moodLabel}</span>
            <span>{structure === 'song' ? 'Morceau complet' : 'Boucle'}</span>
            <span>{autoBpm ? `${g.bpm[0]}–${g.bpm[1]} BPM (auto)` : `${bpm} BPM`}</span>
            <span>Moteur {engineLabel.toLowerCase()}</span>
            {blueprint && <span>Blueprint {blueprint.name}</span>}
            {reference && <span>Référence {reference.name}</span>}
          </p>

          {/* CTA toujours visible sans scroll : barre sticky en bas du
              conteneur scrollable, fond opaque, safe-area mobile. */}
          <div className="cv-cta">
            {busy ? (
              <button className="btn big danger" onClick={() => stopCrew()}>
                <span className="spinner" /> Arrêter l’équipe
              </button>
            ) : (
              <button className="btn big primary" onClick={start}>
                <Icon name="agents" /> Lancer l’équipe
              </button>
            )}
          </div>
        </section>

        {/* ---------- L'équipe, en permanence visible ---------- */}
        <div className="cv-crew" ref={crewRef}>
          <CrewPresence
            log={log}
            busy={busy}
            badge={project.genre ? (
              <span className="cv-project-badge">
                {project.name} · {GENRES.find((x) => x.id === project.genre)?.name} · {Math.round(project.bpm)} BPM · {keyLabel(project.key)}
              </span>
            ) : undefined}
          />
        </div>

        {/* ---------- Fil d'activité + post-génération + retouches ---------- */}
        <section className="card cv-activity">
          <div className="cv-activity-head">
            <h3>Studio</h3>
            {claude && usage.cost > 0 && (
              <span className="usage">
                {Math.round((usage.input + usage.cacheRead + usage.cacheWrite) / 1000)}k jetons lus · {Math.round(usage.output / 1000)}k écrits · ~{usage.cost.toFixed(2)} $
              </span>
            )}
            {log.length > 0 && !busy && <button className="btn small ghost" onClick={() => useStore.getState().clearLog()}>Effacer</button>}
          </div>

          {generated && (
            <div className="cv-postgen">
              <div className="cv-postgen-title">
                <b>{project.name}</b>
                <span>
                  {GENRES.find((x) => x.id === project.genre)?.name ?? g.name} · {Math.round(project.bpm)} BPM · {keyLabel(project.key)}
                  {project.crew?.vision ? ` · ${project.crew.vision.lane}` : ''}
                </span>
              </div>
              <div className="cv-postgen-actions">
                <button className="btn primary" aria-pressed={playing} onClick={() => togglePlay()}>
                  <Icon name={playing ? 'stop' : 'play'} /> {playing ? 'Arrêter' : 'Écouter'}
                </button>
                <button
                  className="btn"
                  disabled={!!exportBusy}
                  onClick={() => void runExport('Rendu du morceau…', () => exportWav(project, 'song', undefined, 24, (m) => useStore.getState().toast(m, 'error')))}
                >
                  <Icon name="download" /> Exporter WAV
                </button>
                <button
                  className="btn"
                  disabled={!!exportBusy}
                  onClick={() => void runExport('Rendu et encodage MP3…', () => exportMp3(project, 'song', undefined, (m) => useStore.getState().toast(m, 'error')))}
                >
                  <Icon name="download" /> Exporter MP3
                </button>
                <button className="btn" onClick={() => useStore.getState().setView('project')}>
                  <Icon name="folder" /> Projet / exports
                </button>
              </div>
              {exportBusy && (
                <div className="row small"><span className="spinner" /> {exportBusy}</div>
              )}
            </div>
          )}

          {log.length > 0 && (
            <div className="row wrap" role="group" aria-label="Filtrer le fil d’activité">
              {([['tout', 'Tout'], ['messages', 'Messages'], ['outils', 'Outils']] as Array<[FeedFilter, string]>).map(([id, label]) => (
                <button key={id} className={`chip ${feedFilter === id ? 'on' : ''}`} aria-pressed={feedFilter === id} onClick={() => setFeedFilter(id)}>
                  {label}
                </button>
              ))}
              <span className="tiny muted">{shownLog.length} / {log.length} événements</span>
            </div>
          )}

          <div className="cv-feed" ref={feedRef} aria-live="polite">
            {log.length === 0 && (
              <div className="cv-empty">
                <b>L’équipe attend ton brief</b>
                <p>Choisis un style et lance l’équipe : chaque agent te dira ce qu’il fait, en direct.</p>
                <p className="small">Ensuite, demande des changements comme à un producteur : « plus de rolls », « 808 qui glisse », « mets-le en Sol mineur »…</p>
              </div>
            )}
            {log.length > 0 && shownLog.length === 0 && (
              <p className="cv-empty">Rien dans ce filtre pour l’instant.</p>
            )}
            {shownLog.map((e) => <Message key={e.id} e={e} />)}
          </div>

          {project.crew?.vision && !busy && log.some((e) => e.agent === 'producer' && e.kind === 'done') && (
            <div className="cv-taste">
              <p>
                {rated?.id === project.id
                  ? `Ton avis : ${rated.liked ? 'j’aime' : 'pas pour moi'} — tu peux changer, l’ancien vote sera défait.`
                  : `Critik et Visio ont validé cette direction (${project.crew.vision.lane}). Elle te plaît ? Ton avis nourrit le goût de l’équipe.`}
              </p>
              <div className="row">
                <button className="chip" aria-pressed={rated?.id === project.id && rated.liked} disabled={rated?.id === project.id && rated.liked}
                  onClick={() => { rateBeat(true); setRated({ id: project.id, liked: true }); }}>J’aime</button>
                <button className="chip" aria-pressed={rated?.id === project.id && !rated.liked} disabled={rated?.id === project.id && !rated.liked}
                  onClick={() => { rateBeat(false); setRated({ id: project.id, liked: false }); }}>Pas pour moi</button>
              </div>
            </div>
          )}

          <div className="field">
            <label>Retouches rapides</label>
            <div className="cv-quick">
              {QUICK.map((q) => (
                <button key={q.id} className="chip" disabled={busy} onClick={() => void quickAction(q.id)}>{q.label}</button>
              ))}
            </div>
          </div>

          <div className="field">
            <label htmlFor="cv-chat">Parler à l’équipe</label>
            <div className="cv-chatbar">
              <textarea
                id="cv-chat"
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
              <button className="btn primary" disabled={busy || !chat.trim()} onClick={send}>
                <Icon name="send" /> Envoyer
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
