// Cours intégrés (point 6) — les agents expliquent ce qu'ils ont fait
// et pourquoi, DEPUIS LE JOURNAL RÉEL et les métadonnées réelles du
// projet (vision, grille d'accords, scores d'écoute, tournoi, système
// musique du monde). Règle d'honnêteté : chaque leçon cite sa source
// exacte (`evidence`) ; sans journal ni métadonnées, aucune leçon
// n'est fabriquée — on dit quoi faire pour en obtenir.

import type { AgentEvent, AgentId } from '../agents/types';
import { CREW } from '../agents/types';
import type { Project } from '../core/types';
import { keyLabel } from '../core/theory';

export type LessonAction =
  | 'drums' | 'bass' | 'melody' | 'harmony' | 'sample' | 'mix' | 'master' | 'song';

export interface Lesson {
  id: string;
  agent: AgentId;
  title: string;
  /** ce qui s'est réellement passé, cité depuis la source */
  what: string;
  /** le concept derrière, expliqué simplement */
  why: string;
  /** quoi écouter pour l'entendre */
  listenFor: string;
  /** citation exacte de la source (journal ou métadonnée du projet) */
  evidence: string;
  source: 'journal' | 'projet';
  /** extension : essayer tout de suite (retouche rapide réelle) */
  tryIt?: { label: string; action: LessonAction };
}

const PIPELINE: AgentId[] = [
  'director', 'producer', 'harmony', 'melody', 'bass', 'drums',
  'digger', 'sound', 'arranger', 'mix', 'master', 'critic',
];

/** Le concept pédagogique de chaque agent (le « pourquoi » de son métier). */
const CONCEPTS: Record<AgentId, { why: string; listenFor: string; tryIt?: Lesson['tryIt'] }> = {
  director: {
    why: 'Avant la première note, on fixe une direction : une couleur, une signature, un plan. C’est ce qui fait qu’un morceau sonne comme une intention et pas comme un empilement de boucles.',
    listenFor: 'Écoute si tout le morceau semble raconter la même histoire du début à la fin.',
  },
  producer: {
    why: 'Le producteur arbitre : il répartit le travail, fait passer les contrôles qualité et renvoie ce qui ne tient pas. Un bon beat est souvent un beat où quelqu’un a dit non plusieurs fois.',
    listenFor: 'Repère les moments où le morceau respire : ce sont souvent des retraits décidés, pas des ajouts.',
  },
  harmony: {
    why: 'La grille d’accords est le squelette émotionnel : la progression crée tension et résolution, et toutes les autres parties (basse, mélodie) s’appuient sur ses notes.',
    listenFor: 'Suis les accords mesure par mesure : sens-tu le moment où ça « retombe » sur l’accord de départ ?',
    tryIt: { label: 'Essayer une autre grille', action: 'harmony' },
  },
  melody: {
    why: 'Une mélodie mémorable tient à un motif court répété avec variations, pas à beaucoup de notes. Le silence entre les notes fait partie du motif.',
    listenFor: 'Peux-tu fredonner le motif après une écoute ? C’est le test du hook.',
    tryIt: { label: 'Essayer une autre mélodie', action: 'melody' },
  },
  bass: {
    why: 'La basse relie le rythme et l’harmonie : elle joue les fondamentales des accords au moment où le kick frappe, et ses glissés créent le mouvement.',
    listenFor: 'Écoute le dialogue kick/basse : ils ne doivent pas se marcher dessus.',
    tryIt: { label: 'Refaire la basse', action: 'bass' },
  },
  drums: {
    why: 'Le groove vient du placement : swing, ghost notes, accents. Deux patterns aux mêmes notes peuvent sonner mécanique ou vivant selon les micro-décalages et les vélocités.',
    listenFor: 'Tape le temps du pied : les hats te donnent-ils envie de bouger la tête ?',
    tryIt: { label: 'Refaire la batterie', action: 'drums' },
  },
  digger: {
    why: 'Sampler, c’est composer avec la matière des autres disques : découper, retourner, repitcher un fragment jusqu’à ce qu’il devienne un nouvel instrument.',
    listenFor: 'Cherche la texture « vieux disque » sous le morceau : c’est souvent elle qui donne l’âme.',
    tryIt: { label: 'Digger un autre sample', action: 'sample' },
  },
  sound: {
    why: 'Le choix des timbres décide du genre autant que les notes : même mélodie, autre synthé, autre époque. La palette doit rester cohérente.',
    listenFor: 'Compare les timbres : appartiennent-ils au même monde sonore ?',
  },
  arranger: {
    why: 'L’arrangement, c’est l’énergie dans le temps : intro, montée, refrain, pont. On retire des pistes pour que leur retour frappe plus fort.',
    listenFor: 'Note quand les pistes entrent et sortent : chaque retour doit relancer l’écoute.',
    tryIt: { label: 'Refaire la structure complète', action: 'song' },
  },
  mix: {
    why: 'Mixer, c’est donner à chaque piste sa place : niveau, panoramique, EQ, espace (reverb/delay). Si tout est fort, rien ne ressort.',
    listenFor: 'Ferme les yeux : peux-tu situer chaque élément de gauche à droite et de près à loin ?',
    tryIt: { label: 'Refaire le mix', action: 'mix' },
  },
  master: {
    why: 'Le mastering met le morceau au niveau des plateformes (LUFS, plafond true-peak) sans écraser sa dynamique : fort, mais vivant.',
    listenFor: 'Compare avec un morceau pro au même volume : le tien tient-il sans sonner écrasé ?',
    tryIt: { label: 'Refaire le master', action: 'master' },
  },
  critic: {
    why: 'L’écoute critique note le morceau critère par critère (groove, harmonie, espace…) et renvoie la partie la plus faible en réparation. C’est la boucle qui transforme un premier jet en morceau.',
    listenFor: 'Écoute en cherchant le maillon faible : c’est exactement ce que Critik mesure.',
  },
};

function clip(text: string, max = 420): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Construit les leçons du morceau ouvert. Sources, dans l'ordre :
 * journal réel des agents (événements done/info avec leur détail),
 * puis métadonnées réelles du projet. Aucune source = aucune leçon.
 */
export function buildLessons(project: Project, log: AgentEvent[]): Lesson[] {
  const lessons: Lesson[] = [];

  // 1) Journal réel : une leçon par agent ayant réellement parlé,
  //    en citant son message le plus informatif (détail préféré).
  for (const agent of PIPELINE) {
    const events = log.filter((e) => e.agent === agent && (e.kind === 'done' || e.kind === 'info'));
    if (!events.length) continue;
    const best = [...events].sort((a, b) =>
      ((b.detail?.length ?? 0) + b.text.length) - ((a.detail?.length ?? 0) + a.text.length))[0]!;
    const concept = CONCEPTS[agent];
    lessons.push({
      id: `journal-${agent}`,
      agent,
      title: `${CREW[agent].name} (${CREW[agent].role.toLowerCase()}) explique`,
      what: clip(best.text),
      why: concept.why,
      listenFor: concept.listenFor,
      evidence: clip(best.detail ? `${best.text} — ${best.detail}` : best.text, 900),
      source: 'journal',
      ...(concept.tryIt ? { tryIt: concept.tryIt } : {}),
    });
  }

  const crew = project.crew;

  // 2) Direction artistique réelle du projet.
  if (crew?.vision) {
    const v = crew.vision;
    lessons.push({
      id: 'projet-vision', agent: 'director', source: 'projet',
      title: 'La direction de ce morceau',
      what: `Lane « ${v.lane} », couleur ${v.color.join(', ')}. Signature : ${v.signature}.`,
      why: CONCEPTS.director.why,
      listenFor: CONCEPTS.director.listenFor,
      evidence: clip([...v.notes, `Plan : ${v.plan.join(' → ')}`].join(' '), 900),
    });
  }

  // 3) Grille d'accords réelle (progression + accords du premier pattern).
  const firstPattern = project.patterns[0];
  const chords = firstPattern ? project.chords[firstPattern.id] : undefined;
  if (crew?.progression || chords?.length) {
    const names = chords?.map((c) => c.name).join(' – ');
    lessons.push({
      id: 'projet-harmonie', agent: 'harmony', source: 'projet',
      title: `La grille en ${keyLabel(project.key)}`,
      what: [
        crew?.progression ? `Progression ${crew.progression}` : '',
        names ? `accords joués : ${names}` : '',
        `${project.bpm} BPM, swing ${project.swing}`,
      ].filter(Boolean).join(' · ') + '.',
      why: CONCEPTS.harmony.why,
      listenFor: CONCEPTS.harmony.listenFor,
      evidence: clip(`progression=${crew?.progression ?? '—'} ; accords=${names ?? '—'} ; tonalité=${keyLabel(project.key)}`),
      tryIt: CONCEPTS.harmony.tryIt,
    });
  }

  // 4) Scores d'écoute réels : point fort et maillon faible mesurés.
  if (crew?.review && Object.keys(crew.review).length) {
    const entries = Object.entries(crew.review).sort((a, b) => b[1] - a[1]);
    const best = entries[0]!;
    const worst = entries[entries.length - 1]!;
    lessons.push({
      id: 'projet-ecoute', agent: 'critic', source: 'projet',
      title: 'Ce que l’écoute mesurée a trouvé',
      what: `Point fort mesuré : ${best[0]} (${best[1]}/100). Maillon faible : ${worst[0]} (${worst[1]}/100).`,
      why: CONCEPTS.critic.why,
      listenFor: `Concentre-toi sur « ${worst[0]} » : c’est là que la prochaine retouche rapportera le plus.`,
      evidence: clip(entries.map(([k, v]) => `${k} ${v}`).join(' · ')),
    });
  }

  // 5) Tournoi réel : pourquoi cette prise a gagné.
  if (crew?.tournament) {
    const t = crew.tournament;
    lessons.push({
      id: 'projet-tournoi', agent: 'producer', source: 'projet',
      title: 'Pourquoi cette prise a gagné le tournoi',
      what: `${t.candidates} candidat(s) au stade notes, graine gagnante ${t.winnerSeed}`
        + (t.winnerGlobal !== null ? `, score global ${t.winnerGlobal}/100` : '')
        + `. Arrêt : ${t.stopReason}.`,
      why: 'Comparer plusieurs prises et réparer la plus faible vaut mieux que polir la première venue : c’est le tournoi borné, avec budget de temps pour ne jamais bloquer l’écoute.',
      listenFor: CONCEPTS.producer.listenFor,
      evidence: clip(t.rounds.map((r) =>
        `round ${r.round} graine ${r.seed} global ${r.global ?? '—'}${r.weakestRole ? ` faible=${r.weakestRole}` : ''} ${r.action} ${r.accepted ? 'accepté' : 'écarté'}`,
      ).join(' · ') || t.stopReason, 900),
    });
  }

  // 6) Système musique du monde réel, avec ses garde-fous.
  if (crew?.worldDeep) {
    const w = crew.worldDeep;
    lessons.push({
      id: 'projet-monde', agent: 'harmony', source: 'projet',
      title: `${w.name} (${w.culture}) : le système derrière les notes`,
      what: `Échelle ${w.scaleName}, rythme ${w.rhythmName} (${w.cycleSteps} pas, ${w.stepsPerBar}/mesure)`
        + (w.microtonalNotes ? `, ${w.microtonalNotes} note(s) microtonale(s)` : '') + '.',
      why: 'Chaque culture organise hauteur et temps à sa façon : cycle rythmique, échelle parfois microtonale, accents placés. Les agents appliquent le système, pas un cliché sonore.',
      listenFor: 'Compte le cycle rythmique : l’accent ne tombe pas toujours où le 4/4 l’attend.',
      evidence: clip([...w.explanations, ...(w.avoid?.length ? [`À éviter : ${w.avoid.join(' ; ')}`] : [])].join(' '), 900),
    });
  }

  // 7) Structure réelle du morceau.
  if (project.sections.length > 1) {
    lessons.push({
      id: 'projet-structure', agent: 'arranger', source: 'projet',
      title: 'La structure, section par section',
      what: project.sections.map((s) => `${s.name} (${s.bars} mesures)`).join(' → ') + '.',
      why: CONCEPTS.arranger.why,
      listenFor: CONCEPTS.arranger.listenFor,
      evidence: clip(project.sections.map((s) => `${s.name}:${s.bars}`).join(' ')),
      tryIt: CONCEPTS.arranger.tryIt,
    });
  }

  return lessons;
}

/** Message honnête quand il n'y a rien à expliquer (pas de cours fabriqué). */
export function lessonsEmptyMessage(project: Project, log: AgentEvent[]): string | null {
  if (buildLessons(project, log).length) return null;
  return 'Pas encore de cours pour ce morceau : il n’y a ni journal d’agents ni métadonnées de création à expliquer. '
    + 'Lance la crew (ou la radio) et reviens ici : chaque agent expliquera ce qu’il a réellement fait, journal à l’appui.';
}

/** Export texte du cours (extension : garder/partager la leçon du morceau). */
export function lessonsToMarkdown(project: Project, lessons: Lesson[]): string {
  const lines = [
    `# Cours BeatCrew — « ${project.name} »`,
    '',
    `${project.genre ?? 'style libre'}${project.mood ? ` · ${project.mood}` : ''} · ${project.bpm} BPM · ${keyLabel(project.key)}`,
    '',
    'Chaque leçon cite sa source réelle (journal des agents ou métadonnées du projet).',
    '',
  ];
  for (const lesson of lessons) {
    lines.push(
      `## ${lesson.title}`,
      '',
      `**Ce qui s’est passé :** ${lesson.what}`,
      '',
      `**Pourquoi :** ${lesson.why}`,
      '',
      `**À écouter :** ${lesson.listenFor}`,
      '',
      `> Source (${lesson.source}) : ${lesson.evidence}`,
      '',
    );
  }
  return lines.join('\n');
}
