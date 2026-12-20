// Anticipation automatique bornée (lot cerveau) : préparer la suite
// sans geste — prochain morceau après un verdict, suite d'album,
// variante quand la prise est forte — sans jamais écraser le projet
// ouvert, une proposition en attente, ni les verrous de Lorenzo.
//
// Logique pure et testée ici ; l'exécution réelle (production stagée,
// sauvegarde séparée, bannière écouter/garder/jeter) vit dans
// state/session.ts et réutilise le pipeline proposition autonome.
// Bornes : autonomie ≥ 2 + autoCrew, kill switch/pause respectés,
// batterie faible non branchée = report, une anticipation par fenêtre
// de 6 h, budget tournoi réduit (eco), annulable à tout moment.

import type { Brief } from '../agents/types';
import type { Project } from '../core/types';
import { episodicLean, reflectMemory, type BrainMemoryState } from './brain-memory';

export const ANTICIPATION_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const ANTICIPATION_IDLE_DELAY_MS = 8000;

export type AnticipationKind = 'prochain' | 'suite-album' | 'variante';

/** Prise forte mesurée (review moyenne ≥ 88, aucun critère sous 70) :
 * déclencheur de la variante anticipée. Seuil strict : les reviews
 * typiques tournent à 81-83, une variante ne se prépare pas à chaque
 * génération. Le proxy review n'est pas l'oreille de Lorenzo — la
 * variante reste une proposition à écouter/garder/jeter. */
export function isStrongTake(reviewScores: Record<string, number> | undefined): boolean {
  // Scores impossibles (inf20) : 200/100 importés déclenchaient
  // une variante « prise forte » sur une mesure qui n'existe pas.
  const raw = Object.values(reviewScores ?? {});
  // Critère impossible présent (inf23) : 101/-5/NaN à côté de trois
  // 88 était filtré et la variante partait sur une review corrompue.
  // Une mesure impossible invalide la prise, elle ne s'efface pas.
  if (raw.some((v) => typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100)) {
    return false;
  }
  const scores = raw;
  if (scores.length < 3) return false;
  const mean = scores.reduce((a, v) => a + v, 0) / scores.length;
  return mean >= 88 && Math.min(...scores) >= 70;
}

export interface AnticipationContext {
  enabled: boolean;
  autonomyLevel: number;
  killSwitch: boolean;
  paused: boolean;
  demo: boolean;
  busy: boolean;
  hasPendingProposal: boolean;
  lastAnticipationAt: number;
  now: number;
  /** 0..1, null = inconnu (PC) : inconnu n'empêche pas, faible connu reporte */
  batteryLevel: number | null;
  charging: boolean | null;
  /** événement déclencheur réel (verdict, album incomplet, prise forte) */
  trigger: 'kept' | 'discarded' | 'album-open' | 'strong-take' | 'boot';
  currentProject: Project | null;
  /** projet du déclencheur, capturé à la programmation (cerveau6) :
   * si Lorenzo a changé de projet pendant le délai idle, préparer la
   * « suite » du nouveau projet (ou contraster sur ses traits) serait
   * une anticipation sur le mauvais morceau — on reporte, son prochain
   * verdict redéclenchera sur le bon. Absent = ancien appelant, inchangé. */
  triggerProjectId?: string;
}

export type AnticipationDecision =
  | { action: 'prepare'; kind: AnticipationKind; reason: string }
  | { action: 'skip'; reason: string };

export function decideAnticipation(ctx: AnticipationContext): AnticipationDecision {
  const skip = (reason: string): AnticipationDecision => ({ action: 'skip', reason });
  // Horloge illisible (inf17) : now NaN rendait la fenêtre 6 h
  // incomparable et préparait quand même — report, comme l'autonomie NaN.
  if (!Number.isFinite(ctx.now) || ctx.now < 0) return skip('Horloge illisible : anticipation reportée.');
  if (ctx.killSwitch) return skip('Kill switch actif : aucune anticipation.');
  if (ctx.paused) return skip('Autonomie en pause : aucune anticipation.');
  // NaN ne contourne aucune borne (inf16) : autonomie NaN passait le
  // test < 2, batterie NaN passait le test < 0,3. Autonomie illisible
  // = report ; batterie illisible = inconnue (comme null, PC).
  if (!ctx.enabled || !Number.isFinite(ctx.autonomyLevel) || ctx.autonomyLevel < 2) {
    return skip('Crew autonome en pause ou niveau Manuel/Suggestions : les agents attendent ta demande.');
  }
  if (ctx.demo) return skip('Démo web : pas d’anticipation.');
  if (ctx.busy) return skip('Équipe déjà au travail : anticipation reportée, jamais en parallèle.');
  if (ctx.hasPendingProposal) {
    return skip('Une proposition attend déjà ton écoute : je n’empile pas, je n’écrase rien.');
  }
  // Batterie impossible importée (inf21) : -1 était bornée à 0 et
  // reportait avec un faux « Batterie 0 % » ; hors 0..1 = inconnue,
  // comme NaN/null (PC), jamais un niveau inventé.
  const battery = ctx.batteryLevel !== null && Number.isFinite(ctx.batteryLevel)
    && ctx.batteryLevel >= 0 && ctx.batteryLevel <= 1 ? ctx.batteryLevel : null;
  if (battery !== null && battery < 0.3 && ctx.charging !== true) {
    return skip(`Batterie ${Math.round(battery * 100)} % non branchée : anticipation reportée pour préserver l’appareil.`);
  }
  // Horloge future (changement d'heure, import) : ne bloque pas
  // l'anticipation pendant 6 h sur une date impossible.
  const lastSane = ctx.lastAnticipationAt > 0 && ctx.lastAnticipationAt <= ctx.now
    ? ctx.lastAnticipationAt : 0;
  if (lastSane && ctx.now - lastSane < ANTICIPATION_MIN_INTERVAL_MS) {
    return skip('Anticipation déjà faite dans les dernières 6 h : budget ressources respecté.');
  }
  if (ctx.triggerProjectId && ctx.currentProject
    && ctx.currentProject.id !== ctx.triggerProjectId
    && (ctx.trigger === 'album-open' || ctx.trigger === 'strong-take')) {
    // Suite d'album/variante héritent de l'univers du projet ouvert :
    // sur un autre projet, ce serait la suite du mauvais morceau.
    return skip('Tu as changé de projet depuis le déclencheur : anticipation reportée plutôt que préparée sur le mauvais morceau.');
  }
  // kept/discarded sur un autre projet que l'ouvert (verdict sur un
  // titre sauvegardé, ou changement pendant le délai) : le prochain
  // libre reste préparé, mais SANS contraste sur les traits du projet
  // ouvert (l'appelant passe current=null au brief dans ce cas).
  const album = ctx.currentProject?.crew?.album;
  if (ctx.trigger === 'album-open') {
    // Raisons fidèles (inf15) : album complet ou absent tombait dans
    // le « aucun déclencheur » générique, et une variante sans projet
    // promettait une comparaison impossible (brief libre déguisé).
    if (!ctx.currentProject || !album
      || !Number.isInteger(album.index) || !Number.isInteger(album.total)
      || album.total < 1 || album.index < 1) {
      return skip('Album ouvert sans titre d’album identifiable : aucune suite anticipée.');
    }
    // Titre d'album vide importé (inf20) : raison « Album «  » »
    // illisible — repli sur le nom du morceau ouvert, fait réel.
    const albumTitle = album.title?.trim() ? album.title : ctx.currentProject.name;
    if (album.index >= album.total) {
      return skip(`Album « ${albumTitle} » complet (${album.index}/${album.total}) : aucune suite à préparer.`);
    }
    return {
      action: 'prepare', kind: 'suite-album',
      reason: `Album « ${albumTitle} » : titre ${album.index}/${album.total} ouvert, je prépare la suite (même univers, projet intact).`,
    };
  }
  if (ctx.trigger === 'strong-take') {
    if (!ctx.currentProject) {
      return skip('Prise forte sans morceau ouvert à comparer : aucune variante anticipée.');
    }
    return {
      action: 'prepare', kind: 'variante',
      reason: 'Prise forte mesurée : je prépare une variante à comparer, sans toucher l’originale.',
    };
  }
  if (ctx.trigger === 'kept' || ctx.trigger === 'discarded') {
    return {
      action: 'prepare', kind: 'prochain',
      reason: ctx.trigger === 'kept'
        ? 'Morceau gardé : je prépare le prochain en arrière-plan, tu n’auras qu’à écouter.'
        : 'Morceau jeté : je prépare une autre direction, en tenant compte du verdict.',
    };
  }
  return skip('Aucun déclencheur d’anticipation (verdict, album ouvert ou prise forte).');
}

/**
 * Brief d'anticipation : libre par défaut (aucun genre imposé), sauf
 * suite d'album/variante qui héritent de l'univers du projet ouvert
 * (genre/humeur/BPM/clé mesurés, pas inventés). Énergie/complexité
 * penchées par les réflexions mémoire, tournoi eco. Graine dérivée du
 * déclencheur + fenêtre : même fenêtre = même préparation, pas de spam.
 */
export function anticipationBrief(
  kind: AnticipationKind,
  current: Project | null,
  memory: BrainMemoryState,
  now: number,
  trigger?: 'kept' | 'discarded' | 'album-open' | 'strong-take',
): { brief: Brief; label: string } {
  const safeNow = Number.isFinite(now) && now > 0 ? now : 0;
  const window = Math.floor(safeNow / ANTICIPATION_MIN_INTERVAL_MS);
  const seed = (window * 104729 + kind.length * 7919 + 31) >>> 0;
  const insights = reflectMemory(memory);
  const calmKept = insights.find((i) => i.label === 'énergie calme' && i.keepRate > 0.6);
  const strongKept = insights.find((i) => i.label === 'énergie forte' && i.keepRate > 0.6);
  // Cible = centroïde des gardés quand il est mesuré (borné), sinon
  // réflexions, sinon neutre — jamais un goût inventé.
  const lean = episodicLean(memory, safeNow);
  // Traits illisibles du projet ouvert (inf17) : énergie/BPM NaN
  // hérités tels quels dans le brief préparé — repli sur le penchant
  // mesuré ou omission, jamais un NaN présenté comme un réglage.
  const finite = (v: number | undefined): v is number =>
    v !== undefined && Number.isFinite(v);
  const clamp01 = (v: number) => Math.max(0.25, Math.min(0.88, v));
  // Goût bimodal : alterner les deux zones gardées par fenêtre (6 h)
  // plutôt que préparer le milieu rejeté entre les modes.
  const mode = lean.modes?.length ? lean.modes[window % lean.modes.length]! : undefined;
  // Après un jeté sans aucun gardé de référence (cerveau4) : préparer
  // le neutre 0,6/0,55 en prétendant « autre direction » était faux.
  // Direction opposée bornée aux traits du morceau jeté, étiquetée.
  const discardedContrast = trigger === 'discarded' && !mode && !lean.target
    && finite(current?.crew?.energy);
  const away = (v: number) => clamp01(v + (v >= 0.55 ? -0.14 : 0.14));
  const energy = mode ? clamp01(mode.energy)
    : lean.target ? clamp01(lean.target.energy)
      : discardedContrast ? away(current!.crew!.energy!)
        : calmKept ? 0.45 : strongKept ? 0.72 : 0.6;
  const complexity = mode ? clamp01(mode.complexity)
    : lean.target ? clamp01(lean.target.complexity)
      : discardedContrast && finite(current?.crew?.complexity)
        ? away(current!.crew!.complexity!) : 0.55;
  const eco = { maxCandidates: 2, maxRounds: 1, budgetMs: 1500 };
  if ((kind === 'suite-album' || kind === 'variante') && current) {
    const album = current.crew?.album;
    return {
      label: kind === 'suite-album'
        ? `suite de l’album « ${album?.title?.trim() ? album.title : current.name} » préparée d’avance`
        : `variante de « ${current.name} » préparée d’avance`,
      brief: {
        genre: current.genre ?? '', mood: current.mood ?? '',
        // BPM hérité borné (inf18) : 9999 importé partait tel quel
        // dans le brief préparé ; hors 30..300, omis, pas inventé.
        ...(finite(current.bpm) && current.bpm >= 30 && current.bpm <= 300
          ? { bpm: current.bpm } : {}), key: current.key,
        structure: 'song', sampling: 'auto',
        // Arc d'album anticipé : ouverture contenue, montée, sommet
        // vers 70 % du parcours, relâchement final — borné ±0,08
        // autour de l'énergie du titre ouvert, BPM/clé hérités.
        // Variante : contraste borné sur la complexité (comparable).
        // Traits hérités toujours bornés 0,15..0,95 (inf18) :
        // énergie 5 / complexité -3 importées partaient telles
        // quelles dans le brief variante/suite.
        energy: (() => {
          const base = finite(current.crew?.energy) ? current.crew!.energy! : energy;
          if (kind === 'variante') return Math.max(0.15, Math.min(0.95, base));
          const pos = album && finite(album.index) && finite(album.total) && album.total > 1
            ? Math.min(1, Math.max(0, album.index / (album.total - 1))) : 0.5;
          const arc = pos < 0.7 ? -0.05 + (pos / 0.7) * 0.13 : 0.08 - ((pos - 0.7) / 0.3) * 0.12;
          return Math.max(0.15, Math.min(0.95, base + arc));
        })(),
        complexity: kind === 'variante'
          ? Math.max(0.15, Math.min(0.95, (finite(current.crew?.complexity) ? current.crew!.complexity! : complexity)
            + ((finite(current.crew?.complexity) ? current.crew!.complexity! : complexity) > 0.55 ? -0.08 : 0.08)))
          : Math.max(0.15, Math.min(0.95,
            finite(current.crew?.complexity) ? current.crew!.complexity! : complexity)),
        seed, tournament: eco,
        // Index fractionnaire importé (inf19) : jamais « Alb — 2.5 »,
        // decideAnticipation reporte déjà, le brief direct omet le nom.
        // Index hors album (inf20) : complet (3/3) ou négatif, le
        // brief direct inventait « Alb — 4 » / « Alb — 0 » ; titre
        // vide : pas de nom «  — 2 ». Nom seulement si la suite
        // existe dans l'album déclaré.
        ...(kind === 'suite-album' && album && album.title?.trim()
          && Number.isInteger(album.index) && Number.isInteger(album.total)
          && album.index >= 1 && album.index < album.total
          ? { name: `${album.title} — ${album.index + 1}` } : {}),
      },
    };
  }
  return {
    label: `prochain morceau libre préparé d’avance${mode ? ` (zone gardée énergie ${Math.round(mode.energy * 100)} %)` : discardedContrast ? ' (direction opposée au morceau jeté, aucun gardé de référence)' : ''}`,
    brief: {
      genre: '', mood: '', free: true,
      structure: 'song', sampling: 'auto',
      energy, complexity, seed, tournament: eco,
    },
  };
}
