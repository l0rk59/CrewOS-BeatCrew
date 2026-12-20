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
import { FAMILIES, SUBGENRES, familyOfGenre, subgenreById, subgenresOf, type FamilyId } from '../../agents/subgenres';
import { CREW, type AgentEvent, type Brief, type SamplingChoice, type Structure } from '../../agents/types';
import { NOTE_NAMES_FR, SCALE_LABELS, keyLabel } from '../../core/theory';
import type { ReferenceTrack, ScaleName } from '../../core/types';
import { analyseReference, describeReference } from '../../audio/reference';
import { generateBeat, loadTaste, quickAction, rateBeat, stopCrew } from '../../state/session';
import { verdictFor } from '../../agents/taste';
import { chooseAutoBrief } from '../../integration/auto-crew';
import { toast, useStore } from '../../state/store';
import { modelInfo } from '../../agents/claude/models';
import { Icon } from '../Icon';
import { ALL_MUSIC_BLUEPRINTS } from '../../unified/musicBlueprints';
import {
  FIRST_TRACK_5_MIN, PROJECT_TEMPLATES, templatePendingBrief, type ProjectTemplate,
} from '../../unified/templates';
import { APP_VERSION, DEMO, sendReport } from '../../platform';
import { AgentAvatar, CrewPresence, CrewStrip } from './CrewPresence';
import './agents-crew.css';
import { PlayerB } from './PlayerB';
import { AutoCrewBanner } from './AutoCrewBanner';
import { RadioPanel } from './RadioPanel';
import { LessonsPanel } from './LessonsPanel';
import { CrewChat } from './CrewChat';
import { Pts2Panel } from '../Pts2Panel';
import { Btn, Chip, Slider, Tgl, pctLabel } from '../Chip';
import { clamp, errorFr } from '../../core/util';
import { isEmptyProject } from '../../core/project';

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

/** Jetons : exact sous 1000 (avant « 0k » pour 400 jetons, lot fiab3). */
const tokensLabel = (n: number): string => (n < 1000 ? String(Math.round(n)) : `${Math.round(n / 1000)}k`);

const REPORT_REASONS = ['Offensant ou haineux', 'Dangereux ou illégal', 'Faux ou trompeur', 'Autre'];


/** Reporting a text written by Claude (stores and AI rules ask for it). */
function Report({ e }: { e: AgentEvent }) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState('');
  if (sent) return <p className="tiny muted">{sent}</p>;
  if (!open) return <Btn cls="small ghost report" onClick={() => setOpen(true)}>Signaler</Btn>;
  const send = async (reason: string) => {
    const body = [`Motif : ${reason}`, `Agent : ${CREW[e.agent]?.name ?? e.agent}`, `Date : ${new Date(e.time).toISOString()}`, `Version : BeatCrew ${APP_VERSION}`, '', 'Texte signalé :', (e.detail && e.kind === 'think' ? e.detail : e.text).slice(0, 3000)].join('\n');
    const r = await sendReport('Signalement d’un texte généré par IA (BeatCrew)', body);
    setSent(r === 'mail' ? 'Merci : ton e-mail de signalement est prêt à partir.' : r === 'copied' ? 'Signalement copié : colle-le dans un e-mail à l’éditeur de l’app.' : 'Le signalement n’a pas pu être préparé.');
  };
  return (
    <div className="row wrap" role="group" aria-label="Motif du signalement">
      {REPORT_REASONS.map((r) => (
        <button key={r} className="chip" onClick={() => void send(r)}>{r}</button>
      ))}
      <Btn cls="small ghost" onClick={() => setOpen(false)}>Annuler</Btn>
    </div>
  );
}

function Message({ e }: { e: AgentEvent }) {
  // inf22 : événement d'un agent inconnu (log hérité d'une autre
  // version) affiché neutre au lieu de crasher tout le fil.
  const a = CREW[e.agent] ?? { name: 'Agent', role: 'Équipe', color: '#c6cbe0' };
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


/**
 * Pipeline complet automatique, visible étape par étape : un geste (ou
 * zéro, en autonome) et tout s'enchaîne sans étape manuelle obligatoire.
 * État dérivé uniquement du fil d'activité réel.
 */
function PipelineSteps({ log, busy }: { log: AgentEvent[]; busy: boolean }) {
  const has = (agent: string, kind: string, match?: string) =>
    log.some((e) => e.agent === agent && e.kind === kind && (!match || e.text.includes(match)));
  const steps: Array<{ label: string; done: boolean }> = [
    { label: 'Composition 12 agents', done: has('arranger', 'done') || has('mix', 'done') },
    { label: 'Arrangement', done: has('arranger', 'done') },
    { label: 'Mix auto', done: has('mix', 'done', 'Mix réglé') },
    // Ordre réel du pipeline (lot fiab4) : les effets se règlent
    // avant le mastering, pas après — l'étape « en cours » mentait.
    { label: 'Effets auto (reverb, delay, EQ…)', done: log.some((e) => e.agent === 'mix' && e.text.startsWith('Effets réglés automatiquement')) },
    { label: 'Mastering / QC', done: has('master', 'done') },
    { label: 'Lecteur + exports prêts', done: !busy && log.some((e) => e.agent === 'producer' && e.kind === 'done') },
  ];
  if (!busy && !steps.some((s) => s.done)) return null;
  // Une seule étape « en cours » (lot fiab3) : avant, toutes les étapes
  // non faites portaient … et aria-current, comme si tout tournait à la fois.
  const current = busy ? steps.findIndex((s) => !s.done) : -1;
  return (
    <ol className="cv-pipeline" aria-label="Pipeline automatique de génération">
      {steps.map((s, i) => (
        <li key={s.label} className={s.done ? 'done' : i === current ? 'doing' : ''} aria-current={i === current ? 'step' : undefined}>
          {s.done ? '✓ ' : i === current ? '… ' : ''}{s.label}
        </li>
      ))}
    </ol>
  );
}

type GroupId = 'moteur' | 'forme' | 'tempo' | 'monde' | 'reference';

/**
 * Accordéon de personnalisation : le résumé porte la valeur actuelle.
 * Contenu monté seulement ouvert (audit inf14 : l'écran Créer froid
 * portait 163 boutons DOM, dont 82 cachés dans des <details> fermés —
 * invisibles mais présents pour le lecteur d'écran, la tabulation
 * assistée et le rendu Xiaomi). L'état des réglages vit dans
 * AgentsView, fermer/rouvrir ne perd rien ; un tap monte le panneau.
 */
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
      {open && <div className="cv-group-body">{children}</div>}
    </details>
  );
}

type FeedFilter = 'tout' | 'messages' | 'outils';

export function AgentsView() {
  const busy = useStore((s) => s.busy);
  const log = useStore((s) => s.log);
  const settings = useStore((s) => s.settings);
  const usage = useStore((s) => s.usage);
  const project = useStore((s) => s.project);
  const [rated, setRated] = useState<{ id: string; liked: boolean } | null>(null);
  // Avis déjà donné sur ce projet (persisté) : le réafficher au lieu
  // de redemander comme si rien n'avait été appris (ux3). Ajustement
  // au changement de projet, pas un effet.
  const [ratedProjectId, setRatedProjectId] = useState('');
  if (project.id !== ratedProjectId) {
    setRatedProjectId(project.id);
    const liked = verdictFor(loadTaste(), project);
    setRated(liked === undefined ? null : { id: project.id, liked });
  }
  // Brief prérempli depuis CrewOS : lu une fois au montage, puis consommé.
  const [pending] = useState(() => useStore.getState().pendingBrief);
  useEffect(() => {
    if (pending) useStore.getState().setPendingBrief(null);
  }, [pending]);
  // Défauts choisis par la crew (goût + rotation musique du monde), pas
  // trap/sombre en dur : même logique que la création automatique.
  const [crewChoice] = useState(() => (pending ? null : chooseAutoBrief(loadTaste(), Date.now(), useStore.getState().settings.styleLock)));
  // LIBRE PAR DÉFAUT : sans pilotage explicite (univers, style,
  // blueprint, verrou, brief prérempli typé), aucun genre n'est
  // sélectionné ni affiché comme imposé — les agents mélangent leurs
  // grammaires. Une humeur tapée oriente le libre sans le quitter.
  const [freeMode, setFreeMode] = useState(() => !settings.styleLock
    && !pending?.subgenre && !pending?.worldBlueprintId
    && (!pending || pending.free || !GENRES.some((x) => x.id === pending.genre)));
  const [genre, setGenre] = useState(pending?.genre && GENRES.some((x) => x.id === pending.genre) ? pending.genre : crewChoice?.brief.genre || project.genre || 'trap');
  const [mood, setMood] = useState(pending?.mood && MOODS.some((m) => m.id === pending.mood) ? pending.mood : crewChoice?.brief.mood || '');
  // Sous-genre réglable (demande Lorenzo : « je veux juste rap, les
  // sous-domaines on devrait pouvoir les régler à notre guise »).
  // Défaut automatique (crew/goût/rotation, ou ton verrou) ; 1 tap
  // règle la couleur, intensité dosable, verrou persistant optionnel.
  const initialSub = pending?.subgenre ?? settings.styleLock?.subgenre ?? crewChoice?.brief.subgenre ?? '';
  const [subgenreId, setSubgenreId] = useState(initialSub && subgenreById(initialSub) ? initialSub : '');
  const [family, setFamily] = useState<FamilyId>(() => subgenreById(initialSub)?.family ?? familyOfGenre(pending?.genre ?? crewChoice?.brief.genre ?? project.genre ?? 'trap'));
  const [subIntensity, setSubIntensity] = useState(pending?.subgenreIntensity ?? settings.styleLock?.intensity ?? crewChoice?.brief.subgenreIntensity ?? 0.7);
  const [styleLocked, setStyleLocked] = useState(!!settings.styleLock && settings.styleLock.subgenre === initialSub);
  const sub = subgenreById(subgenreId);
  const pickSubgenre = (id: string) => {
    if (id) setFreeMode(false);
    setSubgenreId(id);
    const next = subgenreById(id);
    if (next) {
      setFamily(next.family);
      setGenre(next.genre);
      setMood(next.mood);
      if (styleLocked) useStore.getState().setSettings({ styleLock: { subgenre: id, intensity: subIntensity } });
    } else if (styleLocked) {
      setStyleLocked(false);
      useStore.getState().setSettings({ styleLock: undefined });
    }
  };
  const pickFamily = (f: FamilyId) => {
    setFamily(f);
    // 1 tap sur l'univers = sa base neutre (« juste rap »), couleurs ensuite
    const base = FAMILIES.find((x) => x.id === f)?.defaultSubgenre ?? '';
    pickSubgenre(base);
  };
  const toggleLock = () => {
    if (!sub) return;
    const next = !styleLocked;
    setStyleLocked(next);
    useStore.getState().setSettings({ styleLock: next ? { subgenre: sub.id, intensity: subIntensity } : undefined });
  };
  const [structure, setStructure] = useState<Structure>(pending?.structure ?? 'song');
  const [sampling, setSampling] = useState<SamplingChoice>(pending?.sampling ?? 'auto');
  const [energy, setEnergy] = useState(pending?.energy ?? crewChoice?.brief.energy ?? 0.6);
  const [complexity, setComplexity] = useState(pending?.complexity ?? crewChoice?.brief.complexity ?? 0.55);
  const [prompt, setPrompt] = useState(pending?.prompt ?? '');
  const [autoBpm, setAutoBpm] = useState(!pending?.bpm);
  const [bpm, setBpm] = useState(pending?.bpm ?? 140);
  const [autoKey, setAutoKey] = useState(!pending?.key);
  const [keyRoot, setKeyRoot] = useState(pending?.key?.root ?? 5);
  const [keyScale, setKeyScale] = useState<ScaleName>(pending?.key?.scale ?? 'minor');
  // Blueprint monde profond : prérempli par héros/templates de l'accueil
  // (pendingBrief.worldBlueprintId), modifiable ici, transmis au Brief.
  const [worldBlueprintId, setWorldBlueprintId] = useState(() => {
    const wanted = pending?.worldBlueprintId ?? crewChoice?.brief.worldBlueprintId;
    return wanted && ALL_MUSIC_BLUEPRINTS.some((b) => b.id === wanted) ? wanted : '';
  });
  const [reference, setReference] = useState<ReferenceTrack | null>(null);
  const [refState, setRefState] = useState<{ busy: boolean; error: string }>({ busy: false, error: '' });
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('tout');
  // Option avancée genre : ouverte d’emblée si un sous-genre/verrou est
  // actif, mais refermable par Lorenzo (lot fiab5).
  const [advOpen, setAdvOpen] = useState(() => !!subgenreId || !!settings.styleLock);
  // Catalogue styles/templates : même montage à l'ouverture (37
  // boutons hors DOM tant qu'il est fermé, audit inf14). L'ancre
  // panneau-catalogue ouvre le <details>, onToggle monte le contenu.
  const [catalogueOpen, setCatalogueOpen] = useState(false);
  // Personnalisation : accordéons repliés partout (mobile ET PC) — le
  // résumé porte la valeur, un tap ouvre. Ouverts seulement si un brief
  // prérempli porte des réglages avancés, pour ne rien cacher.
  const [openGroups, setOpenGroups] = useState<Record<GroupId, boolean>>(() => ({
    moteur: false,
    forme: false,
    tempo: !!(pending?.bpm || pending?.key),
    monde: !!pending?.worldBlueprintId,
    reference: false,
  }));
  const toggleGroup = (id: GroupId, open: boolean) =>
    setOpenGroups((g) => (g[id] === open ? g : { ...g, [id]: open }));
  const refInput = useRef<HTMLInputElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  const crewRef = useRef<HTMLDivElement>(null);
  const genresRef = useRef<HTMLDivElement>(null);
  const claude = !DEMO && settings.agentMode === 'claude';
  const gateway = !DEMO && settings.agentMode === 'gateway';
  const claudeOk = claude && !!settings.apiKey;

  useEffect(() => {
    const el = feedRef.current;
    // suivi doux en JS seulement : un scroll-behavior:smooth en CSS
    // rendrait aussi scrollIntoView asynchrone (contraste axe, CI #16)
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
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
  // BPM manuel affiché borné pendant la saisie (lot fiab5) : champ vidé
  // = 0, « - » = NaN, le résumé annonçait « 0 BPM » / « NaN BPM » alors
  // que le brief part borné 50–220.
  const bpmShown = clamp(Number.isFinite(bpm) && bpm > 0 ? Math.round(bpm) : 140, 50, 220);
  const moodLabel = MOODS.find((m) => m.id === mood)?.label ?? mood;
  const engineLabel = claude ? 'Claude' : gateway ? 'Hybride gratuit (local/cloud)' : 'Intégré léger';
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
      setRefState({ busy: false, error: errorFr(e) });
    }
  };

  const start = () => {
    const brief: Brief = {
      genre: freeMode ? '' : genre, free: freeMode || undefined,
      mood: freeMode ? mood : mood || 'neutre',
      structure,
      sampling,
      energy,
      complexity,
      prompt: prompt.trim() || undefined,
      // BPM manuel borné (lot fiab4) : 999 ou champ vide (NaN) partaient
      // tels quels dans le brief, morceau à 999 BPM ou tempo NaN.
      bpm: autoBpm ? undefined : clamp(Number.isFinite(bpm) ? Math.round(bpm) : 140, 50, 220),
      key: autoKey ? undefined : { root: keyRoot, scale: keyScale },
      reference: reference ?? undefined,
      subgenre: !freeMode && subgenreId ? subgenreId : undefined,
      subgenreIntensity: !freeMode && subgenreId ? subIntensity : undefined,
      styleLocked: !freeMode && subgenreId ? styleLocked : undefined,
      worldBlueprintId: !freeMode && worldBlueprintId ? worldBlueprintId : undefined,
      worldDeep: !freeMode && !!worldBlueprintId,
    };
    void generateBeat(brief);
    // on a phone the crew is below the brief: show the team at work
    if (window.innerWidth < 1100) setTimeout(() => crewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };


  // Catalogue styles/templates (audit vécu : retiré de l'accueil
  // Écouter, contraire au libre par défaut ; il vit ici en option
  // avancée, zéro fonction perdue). Un tap remplit le brief complet,
  // Lorenzo n'a plus qu'à lancer l'équipe.
  const applyTemplate = (t: ProjectTemplate) => {
    const brief = templatePendingBrief(t);
    setFreeMode(false);
    if (brief.subgenre) {
      pickSubgenre(brief.subgenre);
      if (brief.subgenreIntensity !== undefined) setSubIntensity(brief.subgenreIntensity);
    }
    setGenre(brief.genre);
    setMood(brief.mood);
    setStructure(brief.structure);
    setSampling(brief.sampling);
    setEnergy(brief.energy);
    setComplexity(brief.complexity);
    setPrompt(brief.prompt);
    setBpm(brief.bpm);
    setAutoBpm(false);
    setWorldBlueprintId(brief.worldBlueprintId);
    useStore.getState().toast(`Template « ${t.name} » chargé : brief complet rempli, lance l’équipe quand tu veux.`);
  };
  const applyBlueprint = (id: string, name: string, bpm: number) => {
    setFreeMode(false);
    setWorldBlueprintId(id);
    setPrompt(name);
    setBpm(bpm);
    setAutoBpm(false);
    useStore.getState().toast(`Style « ${name} » chargé dans le brief : lance l’équipe quand tu veux.`);
  };

  // Barre post-génération : écoute et export sans quitter l'écran Créer.
  const generated = !busy && (!!project.genre || log.some((e) => e.agent === 'producer' && e.kind === 'done'));
  // Bannière d'échec honnête (lot fiab4) : un vieil échec suivi d'un
  // succès ne doit plus annoncer « la dernière demande a échoué ».
  const lastError = log.map((e, i) => (e.kind === 'error' ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
  const lastDone = log.map((e, i) => (e.agent === 'producer' && e.kind === 'done' ? i : -1)).reduce((a, b) => Math.max(a, b), -1);


  return (
    <div className="view cv">
      {/* Audit inf18 : pendant la création, la bannière doublait
          tout cet écran (même phrase, deuxième « Arrêter » à côté
          d'« Arrêter l'équipe »). Ici le détail vit dans le fil et
          l'arrêt dans le CTA ; la bannière revient dès que la crew
          s'arrête (proposition à juger, erreur, pause). */}
      {!busy && <AutoCrewBanner />}
      <RadioPanel />
      <div className="cv-layout">
        {/* ---------- Brief : primaire visible, secondaire en accordéons ---------- */}
        <section className="card cv-brief">
          <div className="cv-brief-head">
            <h2>Nouveau morceau — libre par défaut</h2>
            <p>Zéro geste : la crew crée toute seule à l’ouverture, en piochant et mélangeant ses grammaires internes. Aucun genre à choisir. Pilote en une phrase ou une humeur si tu veux ; genre, sous-genre et fusion restent en option avancée, jamais un passage forcé.</p>
            {crewChoice && <p className="cv-hint">{busy
              ? `La crew crée déjà ce morceau (${crewChoice.label}) : ce brief pilotera le prochain, ou arrête l’équipe ci-dessous.`
              : freeMode ? `Libre par défaut (${crewChoice.label}) : lance ou pilote.` : `Choisi par la crew : ${crewChoice.label}. Change ce que tu veux, ou lance directement.`}</p>}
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
              placeholder="« quelque chose de sombre et lent », « festif, ça danse », « planant avec de la guitare »… (facultatif)"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={2}
            />
          </div>

          <details className="cv-advanced-genre" id="panneau-sousgenres" tabIndex={-1} open={advOpen}
            onToggle={(e) => setAdvOpen(e.currentTarget.open)}>
            <summary>Option avancée : genre, sous-genre et fusion (facultatif){sub ? ` — ${sub.label}` : ''}</summary>
            {advOpen && (<>
            <p className="cv-hint">Par défaut, musique libre : les agents mélangent leurs grammaires et ton goût appris sur tes gardés/jetés. Ouvre seulement si tu veux imposer une couleur précise.</p>
          <div className="field">
            <span className="label" id="lbl-univers">Univers et sous-genre ({SUBGENRES.length} sous-genres réglables)</span>
            <div className="row wrap" role="group" aria-labelledby="lbl-univers">
              {FAMILIES.map((f) => (
                <Chip key={f.id} on={family === f.id && sub} aria-pressed={family === f.id && !!sub} onClick={() => pickFamily(f.id)}>{f.label}</Chip>
              ))}
              <Chip on={freeMode} onClick={() => { pickSubgenre(''); setWorldBlueprintId(''); setFreeMode(true); }}>Libre (les agents mélangent)</Chip>
            </div>
            <div className="row wrap" role="group" aria-label="Sous-genre" style={{ marginTop: 8 }}>
              {subgenresOf(family).map((x) => (
                <Chip key={x.id} on={subgenreId === x.id} onClick={() => pickSubgenre(x.id)} title={x.description}>{x.label}</Chip>
              ))}
            </div>
            {sub ? (
              <>
                <p className="cv-genre-desc">{sub.description} Batterie, basse, harmonie, mélodie et mix suivent cette grammaire.</p>
                <Slider label="Intensité" value={subIntensity} min={0} max={1} step={0.05} fmt={pctLabel}
                  onChange={(v) => {
                    setSubIntensity(v);
                    if (styleLocked) useStore.getState().setSettings({ styleLock: { subgenre: sub.id, intensity: v } });
                  }} />
                <div className="row wrap">
                  <Chip on={styleLocked} onClick={toggleLock}>
                    {styleLocked ? 'Verrouillé : la crew autonome respecte ce sous-genre' : 'Verrouiller ce sous-genre'}
                  </Chip>
                </div>
              </>
            ) : (
              <p className="cv-genre-desc">Libre : aucun genre imposé, mélange selon ton goût.</p>
            )}
          </div>

          <div className="field">
            <span className="label" id="lbl-style">Style</span>
            <div className="genres" ref={genresRef} role="group" aria-labelledby="lbl-style">
              {GENRES.map((x) => (
                <Tgl key={x.id} cls="genre" on={!freeMode && genre === x.id} onClick={() => { setFreeMode(false); setGenre(x.id); if (sub && sub.genre !== x.id) { if (styleLocked) toast(`Style changé : le verrou « ${sub.label} » est levé, retour en automatique pour le sous-genre.`); pickSubgenre(''); } }} title={x.description}>
                  <b>{x.name}</b>
                  <span>{x.bpm[0]}–{x.bpm[1]} BPM</span>
                </Tgl>
              ))}
            </div>
            <p className="cv-genre-desc">{freeMode ? 'Aucun style imposé. Tape un style pour piloter.' : g.description}</p>
          </div>
            </>)}
          </details>

          {/* Catalogue déplacé de l'accueil Écouter (audit vécu) :
              libre par défaut devant, styles/templates en option. */}
          <details className="cv-advanced-genre" id="panneau-catalogue" tabIndex={-1} open={catalogueOpen}
            onToggle={(e) => setCatalogueOpen(e.currentTarget.open)}>
            <summary>Option avancée : styles du monde et templates (facultatif)</summary>
            {catalogueOpen && (<>
            <p className="cv-hint">Par défaut, musique libre : aucun catalogue à parcourir. Ouvre seulement si tu veux partir d’un style du monde ou d’un template complet — un tap remplit le brief, tu lances l’équipe.</p>
            <div className="field">
              <span className="label">Styles du monde</span>
              <ul className="daw-styles">
                {ALL_MUSIC_BLUEPRINTS.map((b) => (
                  <li key={b.id}>
                    <button type="button" onClick={() => applyBlueprint(b.id, b.name, Math.round((b.bpm[0] + b.bpm[1]) / 2))}>
                      <span>{b.name}</span>
                      <small>{b.bpm[0]}–{b.bpm[1]} BPM · {b.mode}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="field">
              <span className="label">Templates — premier morceau en 5 minutes</span>
              <ul className="daw-templates">
                {PROJECT_TEMPLATES.map((t) => (
                  <li key={t.id}>
                    <button type="button" onClick={() => applyTemplate(t)}>
                      <span className="daw-template-name">{t.name}</span>
                      <small>{t.world}{t.bpm > 0 ? ` · ${t.bpm} BPM` : ''} · {t.keyHint}</small>
                      <small className="daw-template-tracks">{t.tracks.join(' · ')}</small>
                    </button>
                  </li>
                ))}
              </ul>
              <ol>{FIRST_TRACK_5_MIN.map((step) => <li key={step}>{step}</li>)}</ol>
            </div>
            </>)}
          </details>

          <div className="field">
            <span className="label" id="lbl-ambiance">Humeur — pilotage en 1 tap (optionnel)</span>
            <div className="row wrap" role="group" aria-labelledby="lbl-ambiance">
              {MOODS.map((m) => (
                <Chip key={m.id} on={mood === m.id} title={mood === m.id ? 'Re-taper pour revenir sans humeur imposée' : undefined} onClick={() => setMood(mood === m.id ? '' : m.id)}>{m.label}</Chip>
              ))}
            </div>
          </div>

          <div className="cv-groups">
            <Group id="moteur" title="Moteur des agents" value={engineLabel} open={openGroups.moteur} onToggle={toggleGroup}>
              <div className="seg" role="group" aria-label="Moteur des agents">
                <Tgl on={!claude && !gateway} onClick={() => useStore.getState().setSettings({ agentMode: 'local' })}>Intégré léger</Tgl>
                <Tgl on={gateway} disabled={DEMO} title={DEMO ? 'Disponible dans l’app Android ou Windows' : 'Renfort cloud gratuit ponctuel, résultats distillés localement'} onClick={() => useStore.getState().setSettings({ agentMode: 'gateway' })}>Cloud gratuit</Tgl>
                <Tgl on={claude} disabled={DEMO} title={DEMO ? 'Disponible dans l’app Android ou Windows' : undefined} onClick={() => useStore.getState().setSettings({ agentMode: 'claude' })}>Claude</Tgl>
              </div>
              <p className="cv-hint">
                {claude
                  ? claudeOk
                    ? `L’équipe locale fait un premier jet, puis Maestro (${modelInfo(settings.model).label}) et ses spécialistes le retravaillent selon ta demande.`
                    : 'Le mode Claude a besoin de ta clé API Anthropic (Réglages). En attendant, l’équipe locale travaille seule.'
                  : gateway
                    ? 'Hybride gratuit branché aux outils des agents : modèle local (Ollama/LM Studio) pour le personnel, cloud gratuit configuré pour le lourd non sensible, budget 0 € par défaut. La génération reste locale ; en cas d’échec ou de refus de routage, l’équipe locale reprend la demande.'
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
                  <span className="label">Structure</span>
                  <div className="seg" role="group" aria-label="Structure">
                    <Tgl on={structure === 'loop'} onClick={() => setStructure('loop')}>Boucle</Tgl>
                    <Tgl on={structure === 'song'} onClick={() => setStructure('song')}>Morceau complet</Tgl>
                  </div>
                </div>
                <div className="field">
                  <span className="label">Sample</span>
                  <div className="seg" role="group" aria-label="Sample">
                    <Tgl on={sampling === 'auto'} onClick={() => setSampling('auto')}>Auto</Tgl>
                    <Tgl on={sampling === 'on'} onClick={() => setSampling('on')}>Oui</Tgl>
                    <Tgl on={sampling === 'off'} onClick={() => setSampling('off')}>Non</Tgl>
                  </div>
                </div>
              </div>
              <Slider label="Énergie" value={energy} min={0} max={1} fmt={pctLabel} onChange={setEnergy} />
              <Slider label="Complexité" value={complexity} min={0} max={1} fmt={pctLabel} onChange={setComplexity} />
            </Group>

            <Group
              id="tempo"
              title="Tempo et tonalité"
              value={`${autoBpm ? (blueprint ? `Tempo auto (${blueprint.bpm[0]}–${blueprint.bpm[1]} BPM, blueprint)` : 'Tempo auto') : `${bpmShown} BPM`} · ${autoKey ? 'Tonalité auto' : `${NOTE_NAMES_FR[keyRoot]} ${SCALE_LABELS[keyScale]}`}`}
              open={openGroups.tempo}
              onToggle={toggleGroup}
            >
              <div className="row wrap" style={{ gap: 14 }}>
                <div className="row">
                  <Chip on={autoBpm} onClick={() => setAutoBpm(!autoBpm)}>Tempo auto</Chip>
                  {!autoBpm && <input className="input" type="number" min={50} max={220} value={Number.isFinite(bpm) ? bpm : ''} onChange={(e) => setBpm(+e.target.value)} onBlur={() => setBpm(clamp(Number.isFinite(bpm) ? Math.round(bpm) : 140, 50, 220))} style={{ width: 88 }} aria-label="BPM (50 à 220)" />}
                </div>
                <div className="row wrap">
                  <Chip on={autoKey} onClick={() => setAutoKey(!autoKey)}>Tonalité auto</Chip>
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
                  if (id) setFreeMode(false);
                  setWorldBlueprintId(id);
                  const bp = ALL_MUSIC_BLUEPRINTS.find((b) => b.id === id);
                  // Tempo auto suit le blueprint : le producteur choisit
                  // dans sa plage, aucun BPM manuel forcé.
                  if (bp) setAutoBpm(true);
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
                    <Btn cls="small ghost" onClick={() => setReference(null)}>Retirer</Btn>
                  </div>
                  <p className="tiny">{describeReference(reference)}</p>
                  <EnergyStrip energy={reference.profile.energy} sections={reference.profile.sections} />
                  <p className="tiny muted">
                    {autoBpm || autoKey ? 'L’équipe en reprend le tempo, la tonalité, le swing, la structure, l’énergie et la couleur du mix' : 'L’équipe en reprend la structure, l’énergie et la couleur du mix'} : inspiration seulement, aucune note, aucun accord ni aucun son n’est copié. Analyse 100 % sur l’appareil, audio jamais envoyé ni conservé.
                  </p>
                </div>
              ) : (
                <div className="row wrap">
                  <Btn disabled={refState.busy} onClick={() => refInput.current?.click()}>
                    {refState.busy ? <><span className="spinner" /> L’oreille écoute…</> : 'Importer un morceau…'}
                  </Btn>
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
            <span><b>{freeMode ? 'Libre' : g.name}</b>{moodLabel ? ` · ${moodLabel}` : ''}</span>
            <span>{structure === 'song' ? 'Morceau complet' : 'Boucle'}</span>
            <span>{autoBpm ? `${freeMode ? 'tempo libre' : `${(blueprint ?? g).bpm[0]}–${(blueprint ?? g).bpm[1]}`} BPM (auto)` : `${bpmShown} BPM`}</span>
            <span>Moteur {engineLabel.toLowerCase()}</span>
            {blueprint && <span>Blueprint {blueprint.name}</span>}
            {reference && <span>Référence {reference.name}</span>}
          </p>

          {/* CTA toujours visible sans scroll : barre sticky en bas du
              conteneur scrollable, fond opaque, safe-area mobile. */}
          <div className="cv-cta">
            {busy ? (
              <Btn cls="big danger" onClick={() => stopCrew()}>
                <span className="spinner" /> Arrêter l’équipe
              </Btn>
            ) : (
              <Btn cls="big primary" onClick={start}>
                <Icon name="agents" /> Lancer l’équipe
              </Btn>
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
                {project.name} · {project.crew?.free?.label ?? GENRES.find((x) => x.id === project.genre)?.name} · {Math.round(project.bpm)} BPM · {keyLabel(project.key)}
              </span>
            ) : undefined}
          />
        </div>

        {/* ---------- Fil d'activité + post-génération + retouches ---------- */}
        <section className="card cv-activity">
          <div className="cv-activity-head">
            <h3>Ton morceau</h3>
            <span className="usage">
              {claude
                ? usage.cost > 0
                  ? `Claude : ${tokensLabel(usage.input + usage.cacheRead + usage.cacheWrite)} jetons lus · ${tokensLabel(usage.output)} écrits · ~${usage.cost < 0.01 ? '< 0,01' : usage.cost.toFixed(2).replace('.', ',')} $ (plafond ${String(settings.maxCostPerRequestUsd).replace('.', ',')} $/demande)`
                  : `Claude configuré · plafond ${String(settings.maxCostPerRequestUsd).replace('.', ',')} $/demande · génération locale d’abord`
                : gateway
                  ? `Hybride gratuit : ${settings.aiModel.trim() || 'modèle à configurer'} · politique ${{ hybrid: 'hybride', local: 'locale', cloud: 'cloud', ask: 'demander' }[settings.aiPolicy]} · budget 0 € · génération locale`
                  : 'Équipe locale : 0 €, aucun envoi réseau'}
            </span>
            {log.length > 0 && !busy && <Btn cls="small ghost" onClick={() => useStore.getState().clearLog()}>Effacer</Btn>}
          </div>

          <PipelineSteps log={log} busy={busy} />

          {generated && (
            <PlayerB compact />
          )}

          {!busy && lastError > lastDone && (
            <div className="row wrap" role="alert">
              <span className="small">La dernière demande a échoué (détail dans le fil ci-dessous). Ton morceau actuel est intact.</span>
              <Btn cls="small" onClick={start}>Relancer l’équipe sur ce brief</Btn>
            </div>
          )}

          {log.length > 0 && (
            <div className="row wrap" role="group" aria-label="Filtrer le fil d’activité">
              {([['tout', 'Tout'], ['messages', 'Messages'], ['outils', 'Outils']] as Array<[FeedFilter, string]>).map(([id, label]) => (
                <Chip key={id} on={feedFilter === id} onClick={() => setFeedFilter(id)}>{label}</Chip>
              ))}
              <span className="tiny muted">{shownLog.length} / {log.length} événements</span>
            </div>
          )}

          {/* inf20 a11y : fil rempli = zone défilante texte-seul, focalisable
              au clavier (scrollable-region-focusable, état post-création
              desktop) — même patron que la frise Morceau. */}
          <div className="cv-feed" ref={feedRef} aria-live="polite" tabIndex={0} role="region" aria-label="Fil d’activité des agents (défile avec les flèches)">
            {log.length === 0 && (
              <div className="cv-empty">
                <b>L’équipe attend ton brief</b>
                <p>Lance l’équipe quand tu veux — aucun style à choisir, libre par défaut : chaque agent te dira ce qu’il fait, en direct.</p>
                <p className="small">Ensuite, demande des changements comme à un producteur : « plus de rolls », « 808 qui glisse », « mets-le en Sol mineur »…</p>
              </div>
            )}
            {log.length > 0 && shownLog.length === 0 && (
              <p className="cv-empty">Rien dans ce filtre pour l’instant.{' '}
                <Btn cls="small ghost" onClick={() => setFeedFilter('tout')}>Tout afficher</Btn>
              </p>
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

          <LessonsPanel />

          {/* Audit inf18 : « Nouvelle batterie », « Refaire le mix »…
              proposés avant tout morceau (projet vide, création en
              cours) — des boutons avant le résultat. Tant qu'il n'y
              a aucune note, une ligne honnête ; les retouches
              reviennent dès le premier morceau. */}
          {isEmptyProject(project) ? (
            <p className="small muted">Retouches rapides : elles arrivent avec ton premier morceau — nouvelle batterie, basse, mélodie, mix et master en un tap.</p>
          ) : (
          <div className="field">
            <span className="label" id="lbl-retouches">Retouches rapides</span>
            <div className="cv-quick" role="group" aria-labelledby="lbl-retouches">
              {QUICK.map((q) => (
                <button key={q.id} className="chip" disabled={busy} onClick={() => void quickAction(q.id)}>{q.label}</button>
              ))}
            </div>
          </div>
          )}

          <CrewChat />
        </section>
      </div>

      {/* Album, fusion au curseur, téléphone-instrument, fredonné/tapé :
          mêmes réglages de style/ambiance que le brief ci-dessus. */}
      <Pts2Panel genre={genre} mood={mood} energy={energy} complexity={complexity} />
    </div>
  );
}
