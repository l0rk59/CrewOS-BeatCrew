/**
 * AgentHub — roster d'agents musicaux et moteur de réponse local.
 *
 * Aujourd'hui : réponses rule-based, déterministes, qui utilisent le contexte
 * partagé sélectionné (sample / idée / note / release). Aucun appel externe,
 * aucune clé API.
 *
 * Demain : `AgentEngine` est l'interface d'adaptateur. Un moteur Claude ou un
 * LLM local pourra l'implémenter sans toucher à l'UI ni au modèle de données
 * (voir docs/ROADMAP.md, phase 4).
 */
import type { EntityRef, WorkspaceState } from './types';

export interface AgentDef {
  id: string;
  name: string;
  role: string;
  emoji: string;
  specialty: string;
  /** Conseils types du rôle, choisis selon le contexte. */
  tips: string[];
}

export const AGENTS: AgentDef[] = [
  { id: 'direction', name: 'Nova', role: 'Direction artistique', emoji: '🧭', specialty: 'Vision, références, cohérence du projet', tips: [
    'Définis en une phrase ce que l’auditeur doit ressentir à 0:30, puis coupe tout ce qui ne sert pas cette phrase.',
    'Choisis 2 références maximum et note ce que tu empruntes à chacune : groove, texture ou structure — pas les trois.',
    'Le titre de travail doit évoquer l’ambiance ; il guidera les choix de sons plus que n’importe quel preset.',
  ] },
  { id: 'production', name: 'Pulse', role: 'Production', emoji: '🎛️', specialty: 'Beat, structure, énergie', tips: [
    'Construis d’abord la boucle de 8 mesures la plus forte, puis décline intro et break à partir d’elle.',
    'Laisse un élément entrer ou sortir toutes les 4 mesures : c’est le moteur de l’attention.',
    'Teste le beat en mono et à bas volume : si le groove survit, l’arrangement est sain.',
  ] },
  { id: 'batterie', name: 'Kicks', role: 'Batterie', emoji: '🥁', specialty: 'Groove, swing, patterns', tips: [
    'Décale le snare de quelques millisecondes en arrière pour un groove laid-back, en avant pour l’urgence.',
    'Varie la vélocité des hats en motif (accent toutes les 2 croches) plutôt qu’au hasard.',
    'Un ghost note de snare avant le temps 4 relance la boucle sans ajouter d’élément.',
  ] },
  { id: 'basse', name: 'Sub', role: 'Basse', emoji: '🔊', specialty: 'Ligne de basse, 808, sub', tips: [
    'La basse doit répondre au kick, pas le doubler : place ses notes dans les silences du kick.',
    'Accorde ton 808 à la tonalité du morceau, sinon tout le bas du spectre sonnera faux.',
    'Une ligne de basse mémorable tient souvent en 3 notes et un rythme clair.',
  ] },
  { id: 'harmonie', name: 'Chords', role: 'Harmonie', emoji: '🎹', specialty: 'Accords, progressions, voicings', tips: [
    'Essaie la progression en renversements : garder une note commune entre accords rend l’enchaînement fluide.',
    'Un accord de passage (dominante secondaire) avant le refrain crée une tension qui appelle la résolution.',
    'Joue la progression en notes tenues très lentement : si elle émeut à ce tempo, elle tiendra en production.',
  ] },
  { id: 'melodie', name: 'Lyra', role: 'Mélodie', emoji: '🎤', specialty: 'Thèmes, hooks, toplines', tips: [
    'Un hook fort se chante après une seule écoute : limite-le à une octave et un motif rythmique simple.',
    'Répète le motif trois fois, change la fin la quatrième : c’est la formule de mémorisation.',
    'Enregistre la mélodie en la chantonnant avant de la programmer, le phrasé naturel vaut mieux que la grille.',
  ] },
  { id: 'sampling', name: 'Crate', role: 'Sampling', emoji: '💿', specialty: 'Chop, flip, texture', tips: [
    'Choppe sur les transitoires, puis rejoue les tranches dans un ordre qui crée une nouvelle harmonie.',
    'Un pitch de -2 demi-tons + un léger filtre passe-bas donne instantanément une texture « vinyle ».',
    'Layer ton sample avec une version pitchée à l’octave, très bas dans le mix, pour l’épaisseur.',
  ] },
  { id: 'sounddesign', name: 'Wave', role: 'Sound design', emoji: '🌊', specialty: 'Synthèse, textures, FX', tips: [
    'Un son signature naît souvent d’une contrainte : un seul oscillateur, un seul effet, poussés loin.',
    'Automatise un paramètre par section (cutoff, reverb send) plutôt que d’ajouter des pistes.',
    'Enregistre tes expérimentations dans SampleVault avec des tags précis : ta banque personnelle vaut de l’or.',
  ] },
  { id: 'arrangement', name: 'Arc', role: 'Arrangement', emoji: '🧩', specialty: 'Structure, transitions, dynamique', tips: [
    'Dessine la courbe d’énergie du morceau sur papier avant de placer les sections.',
    'Une transition réussie annonce la section suivante : riser, silence d’un temps, ou motif qui se raréfie.',
    'Le deuxième couplet doit différer du premier par au moins un élément audible.',
  ] },
  { id: 'mix', name: 'Fader', role: 'Mix', emoji: '🎚️', specialty: 'Équilibre, EQ, compression, espace', tips: [
    'Règle d’abord les volumes à plat, sans aucun plugin : 80 % du mix est là.',
    'Coupe les graves de tout ce qui n’est pas kick ou basse, la clarté vient du ménage.',
    'Compare en A/B à volume égal avec une référence : sinon tu choisiras toujours le plus fort.',
  ] },
  { id: 'mastering', name: 'Loud', role: 'Mastering', emoji: '💎', specialty: 'Loudness, limiter, formats', tips: [
    'Vise environ -14 LUFS intégrés pour le streaming, avec des crêtes à -1 dBTP.',
    'Si le limiter travaille plus de 2-3 dB en continu, le problème est dans le mix, pas au mastering.',
    'Exporte un master WAV 24 bits et laisse les plateformes convertir : ne livre jamais un MP3 comme master.',
  ] },
  { id: 'critique', name: 'Vera', role: 'Critique', emoji: '🔍', specialty: 'Écoute critique, points faibles', tips: [
    'Écoute le morceau en faisant autre chose : les moments où ton attention décroche sont les vrais problèmes.',
    'Note les 3 premières choses qui te gênent, corrige-les dans l’ordre, puis réécoute demain à froid.',
    'Demande-toi ce qu’un auditeur retiendra après une écoute. Si la réponse est floue, le hook n’est pas prêt.',
  ] },
];

export function agentById(id: string): AgentDef {
  return AGENTS.find((a) => a.id === id) ?? AGENTS[0]!;
}

/** Interface d'adaptateur : le moteur local l'implémente, Claude/LLM local demain. */
export interface AgentEngine {
  id: 'local' | 'claude' | 'llm-local';
  label: string;
  respond(input: {
    agent: AgentDef;
    prompt: string;
    context: EntityRef[];
    state: WorkspaceState;
  }): string;
}

function describeContext(ref: EntityRef, state: WorkspaceState): string | null {
  switch (ref.kind) {
    case 'sample': {
      const s = state.samples.find((x) => x.id === ref.id);
      if (!s) return null;
      const bits = [`sample « ${s.name} » (${s.type}, ${s.durationSec.toFixed(1)} s)`];
      if (s.bpm) bits.push(`${s.bpm} BPM${s.bpmEstimated ? ' (estimé)' : ''}`);
      if (s.musicalKey) bits.push(`tonalité ${s.musicalKey}`);
      if (s.tags.length) bits.push(`tags : ${s.tags.join(', ')}`);
      return bits.join(', ');
    }
    case 'idea': {
      const i = state.ideas.find((x) => x.id === ref.id);
      if (!i) return null;
      const bits = [`idée « ${i.title} » (statut ${i.status})`];
      if (i.bpm) bits.push(`${i.bpm} BPM`);
      if (i.musicalKey) bits.push(i.musicalKey);
      if (i.chords) bits.push(`accords : ${i.chords}`);
      if (i.mood) bits.push(`mood : ${i.mood}`);
      if (i.sampleIds.length) bits.push(`${i.sampleIds.length} sample(s) rattaché(s)`);
      return bits.join(', ');
    }
    case 'note': {
      const n = state.notes.find((x) => x.id === ref.id);
      if (!n) return null;
      return `note « ${n.title} »${n.tags.length ? ` (tags : ${n.tags.join(', ')})` : ''}`;
    }
    case 'release': {
      const r = state.releases.find((x) => x.id === ref.id);
      if (!r) return null;
      const done = r.checklist.filter((c) => c.done).length;
      return `release « ${r.title} » (statut ${r.status}, checklist ${done}/${r.checklist.length})`;
    }
    default:
      return ref.label;
  }
}

/** Petit hash déterministe pour choisir des conseils stables selon la demande. */
function hashCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export const localEngine: AgentEngine = {
  id: 'local',
  label: 'Moteur local (règles, hors ligne)',
  respond({ agent, prompt, context, state }) {
    const descriptions = context
      .map((ref) => describeContext(ref, state))
      .filter((d): d is string => Boolean(d));
    const seed = hashCode(agent.id + prompt + context.map((c) => c.id).join(','));
    const tip1 = agent.tips[seed % agent.tips.length]!;
    const tip2 = agent.tips[(seed + 1) % agent.tips.length]!;

    const lines: string[] = [];
    lines.push(`${agent.emoji} ${agent.name} — ${agent.role}`);
    if (descriptions.length) {
      lines.push(`Contexte pris en compte : ${descriptions.join(' · ')}.`);
    } else {
      lines.push('Aucun contexte partagé sélectionné : rattache un sample, une idée ou une note pour une réponse ciblée.');
    }
    if (prompt.trim()) lines.push(`Ta demande : « ${prompt.trim()} »`);
    lines.push(`1. ${tip1}`);
    lines.push(`2. ${tip2}`);
    lines.push(
      'Prochaine action suggérée : sauvegarde cette réponse dans MindCrew ou transforme-la en idée, puis reviens me voir avec le résultat.',
    );
    return lines.join('\n');
  },
};
