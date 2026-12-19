import { clamp } from '../core/util'; // clamp unique (lot inf12, factorisation bundle)
/**
 * Voice Sample Lab — phrases courtes, tags, intros et dialogues fictifs.
 *
 * Garde-fous non négociables :
 * - aucun téléchargement/scraping d'extraits film/série/anime protégés ;
 * - import manuel seulement, avec avertissement et RightsLedger ;
 * - voix clonée sans consentement documenté = bloquée en release monétisée ;
 * - archétypes synthétiques originaux, jamais l'imitation d'un acteur ou
 *   d'un personnage identifiable ;
 * - pas d'atelier d'écriture de paroles (exclusion LyricLab de Lorenzo) :
 *   uniquement des phrases de sample/tag/intro/dialogue fictif courtes.
 */

export type VoiceSourceKind =
  | 'personnelle' | 'licenciee' | 'domaine-public' | 'tts-local' | 'tts-cloud'
  | 'synthetique-archetype' | 'import-manuel' | 'clonee';

export interface VoiceRights {
  source: VoiceSourceKind;
  /** description libre de la provenance, obligatoire */
  provenance: string;
  licence: string;
  /** consentement explicite de la personne dont la voix est utilisée/clonée */
  consentementVoix: boolean;
  usageCommercialDeclare: boolean;
  /** true si l'extrait vient d'un film/série/anime/jeu protégé */
  extraitProtege: boolean;
}

export interface VoiceRightsDecision {
  allowed: boolean;
  commercialAllowed: boolean;
  blockers: string[];
  warnings: string[];
  ledger: Record<string, string | boolean>;
}

export function evaluateVoiceRights(r: VoiceRights): VoiceRightsDecision {
  const blockers: string[] = [];
  const warnings: string[] = [];
  if (!r.provenance.trim()) blockers.push('Provenance obligatoire dans le RightsLedger.');
  if (!r.licence.trim()) blockers.push('Licence obligatoire (personnelle, CC0, CC BY, commerciale…).');
  if (r.extraitProtege) {
    blockers.push('Extrait film/série/anime protégé : release monétisée bloquée sans licence écrite du détenteur.');
    warnings.push('Import manuel seulement, aucun téléchargement ni scraping d’extraits protégés.');
  }
  if (r.source === 'clonee' && !r.consentementVoix) {
    blockers.push('Voix clonée sans consentement documenté : bloquée en release monétisée.');
  }
  if ((r.source === 'personnelle' || r.source === 'import-manuel') && !r.consentementVoix) {
    warnings.push('Confirme que la voix est la tienne ou que la personne a consenti à cet usage.');
  }
  if (/nc|non.?commercial|pas d’usage commercial/i.test(r.licence)) {
    blockers.push('Licence non commerciale : bloquée pour les releases monétisées.');
  }
  const commercialAllowed = blockers.length === 0 && r.usageCommercialDeclare;
  if (!r.usageCommercialDeclare) warnings.push('Usage commercial non déclaré : traité comme non commercial par défaut.');
  return {
    allowed: true, // création locale toujours possible, c'est la monétisation qui est gardée
    commercialAllowed,
    blockers,
    warnings,
    ledger: {
      source: r.source, provenance: r.provenance, licence: r.licence,
      consentementVoix: r.consentementVoix, extraitProtege: r.extraitProtege,
      commercialAllowed, blockers: blockers.join(' | '),
    },
  };
}

export interface VoiceArchetype {
  id: string; label: string; pitch: number; formant: number; speed: number;
  emotion: string; note: string;
}

/** Archétypes originaux inspirés de genres, sans identité reconnaissable. */
export const VOICE_ARCHETYPES: VoiceArchetype[] = [
  { id: 'narrateur-cinema', label: 'Narrateur cinéma grave (original)', pitch: -4, formant: -2, speed: 0.92, emotion: 'solennel', note: 'Archétype de genre, aucun acteur imité.' },
  { id: 'heroine-anime', label: 'Héroïne anime énergique (originale)', pitch: 5, formant: 3, speed: 1.08, emotion: 'déterminée', note: 'Archétype de genre, aucun personnage imité.' },
  { id: 'heros-anime', label: 'Héros anime déterminé (original)', pitch: 2, formant: 1, speed: 1.05, emotion: 'intense', note: 'Archétype de genre, aucun personnage imité.' },
  { id: 'conteur', label: 'Vieux conteur (original)', pitch: -2, formant: -1, speed: 0.88, emotion: 'chaleureux', note: 'Voix synthétique originale.' },
  { id: 'radio-animatrice', label: 'Animatrice radio (originale)', pitch: 1, formant: 1, speed: 1.12, emotion: 'pétillante', note: 'Voix synthétique originale.' },
  { id: 'robot', label: 'Robot de bord (original)', pitch: -1, formant: 4, speed: 0.98, emotion: 'neutre', note: 'Voix synthétique originale.' },
  { id: 'tag-producteur', label: 'Tag producteur neutre', pitch: 0, formant: 0, speed: 1, emotion: 'assuré', note: 'Voix originale pour tags et intros de beats.' },
];

/** Refuse les demandes d'imitation identifiable, propose l'archétype proche. */
export function checkImitationRequest(text: string): { ok: boolean; reason?: string } {
  const t = text.toLowerCase();
  if (/(voix|imite|imitation|clone|ressemble).{0,30}(acteur|actrice|personnage|doubleur|doubleuse)/.test(t)
    || /(fais|génère|genere).{0,20}voix de [a-zà-ÿ]+/.test(t)) {
    return { ok: false, reason: 'Imitation d’un acteur/personnage identifiable refusée. Choisis un archétype original de genre (cinéma, anime, radio…).' };
  }
  return { ok: true };
}

export interface TtsProvider {
  id: string; label: string; kind: 'local' | 'cloud'; freeNote: string; licenceNote: string; keyRef?: string;
}

export const TTS_PROVIDERS: TtsProvider[] = [
  { id: 'webspeech', label: 'TTS système du navigateur/Android (français)', kind: 'local', freeNote: 'Gratuit, hors ligne selon la voix installée.', licenceNote: 'Vérifie les conditions de la voix système pour l’usage commercial.' },
  { id: 'piper-kokoro', label: 'Piper / Kokoro via CrewModel Runtime local', kind: 'local', freeNote: 'Modèles ouverts téléchargés en opt-in, aucun cloud.', licenceNote: 'Licence selon le modèle de voix choisi, affichée avant téléchargement.' },
  { id: 'elevenlabs', label: 'ElevenLabs (cloud, clé personnelle)', kind: 'cloud', freeNote: 'Crédits gratuits limités ; plan gratuit sans licence commerciale.', licenceNote: 'Commercial seulement selon le plan payant en vigueur.', keyRef: 'keyref://elevenlabs' },
  { id: 'azure-google', label: 'Azure Speech / Google Cloud TTS (clé personnelle)', kind: 'cloud', freeNote: 'Niveaux gratuits mensuels limités selon fournisseur.', licenceNote: 'Vérifie quotas et droits commerciaux du niveau utilisé.', keyRef: 'keyref://tts-cloud' },
];

export type PhraseKind = 'tag' | 'intro' | 'phrase' | 'dialogue-fictif';

/** Phrases courtes seulement ; l'écriture de paroles reste exclue. */
export function planPhrase(text: string, kind: PhraseKind): { ok: boolean; reason?: string; text: string } {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (/(écris|ecris|compose|génère|genere).{0,30}(paroles|couplet|refrain|texte de chanson)/i.test(clean)) {
    return { ok: false, reason: 'Pas d’atelier d’écriture de paroles : ici, phrases de sample, tags, intros et dialogues fictifs courts.', text: clean };
  }
  const words = clean.split(' ').filter(Boolean).length;
  const max = kind === 'tag' ? 8 : kind === 'intro' ? 25 : 40;
  if (words > max) return { ok: false, reason: `Trop long pour un ${kind} (${words}/${max} mots) : raccourcis en phrase de sample.`, text: clean };
  const imitation = checkImitationRequest(clean);
  if (!imitation.ok) return { ok: false, reason: imitation.reason, text: clean };
  return { ok: clean.length > 0, text: clean };
}

// --- DSP voix pur (testable, aucun accès micro ici) ---

export function detectSilence(samples: Float32Array, threshold = 0.02, minRun = 512): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  let start = -1;
  for (let i = 0; i <= samples.length; i++) {
    const silent = i < samples.length && Math.abs(samples[i]!) < threshold;
    if (silent && start < 0) start = i;
    if (!silent && start >= 0) {
      if (i - start >= minRun) ranges.push({ start, end: i });
      start = -1;
    }
  }
  return ranges;
}

export function trimSilence(samples: Float32Array, threshold = 0.02): Float32Array {
  let a = 0; let b = samples.length;
  while (a < b && Math.abs(samples[a]!) < threshold) a++;
  while (b > a && Math.abs(samples[b - 1]!) < threshold) b--;
  return samples.slice(a, b);
}

export function normalize(samples: Float32Array, targetDb = -1): Float32Array {
  const peak = Math.max(1e-9, ...Array.from(samples, (x) => Math.abs(x)));
  const gain = Math.pow(10, targetDb / 20) / peak;
  return Float32Array.from(samples, (x) => clamp(x * gain, -1, 1));
}

/** Rééchantillonnage linéaire : pitch et vitesse liés (effet voix classique). */
export function resample(samples: Float32Array, ratio: number): Float32Array {
  const n = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos); const frac = pos - i0;
    out[i] = (samples[i0] ?? 0) * (1 - frac) + (samples[i0 + 1] ?? 0) * frac;
  }
  return out;
}

export function pitchShift(samples: Float32Array, semitones: number): Float32Array {
  return resample(samples, Math.pow(2, semitones / 12));
}

/** Time-stretch simple par grains chevauchants (qualité sample, pas mastering). */
export function timeStretch(samples: Float32Array, factor: number): Float32Array {
  if (factor <= 0) return samples;
  const grain = 1024; const hopOut = 512; const hopIn = Math.max(1, Math.round(hopOut / factor));
  const outLen = Math.floor(samples.length * factor) + grain;
  const out = new Float32Array(outLen); const norm = new Float32Array(outLen);
  for (let inPos = 0, outPos = 0; inPos + grain < samples.length && outPos + grain < outLen; inPos += hopIn, outPos += hopOut) {
    for (let i = 0; i < grain; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / grain);
      out[outPos + i]! += samples[inPos + i]! * w;
      norm[outPos + i]! += w;
    }
  }
  for (let i = 0; i < outLen; i++) if (norm[i]! > 1e-6) out[i]! /= norm[i]!;
  return out.slice(0, Math.floor(samples.length * factor));
}

export type VoiceEffect = 'aucun' | 'radio' | 'telephone' | 'cinema' | 'anime';

export function voiceEffect(samples: Float32Array, effect: VoiceEffect, sampleRate = 44100): Float32Array {
  if (effect === 'aucun') return samples;
  if (effect === 'anime') return pitchShift(samples, 3);
  const out = new Float32Array(samples.length);
  let lp = 0; let hp = 0; let prev = 0;
  const lpCoef = effect === 'telephone' ? 0.18 : effect === 'radio' ? 0.35 : 0.8;
  const hpCoef = effect === 'cinema' ? 0.02 : 0.12;
  const delay = Math.floor(sampleRate * 0.11);
  for (let i = 0; i < samples.length; i++) {
    lp += lpCoef * (samples[i]! - lp);
    hp = lp - prev + (1 - hpCoef) * hp; prev = lp;
    let v = effect === 'cinema' ? lp : hp;
    if (effect === 'radio' || effect === 'telephone') v = Math.tanh(v * 2.2) * 0.8;
    if (effect === 'cinema' && i >= delay) v += out[i - delay]! * 0.28; // écho de salle simple
    out[i] = clamp(v, -1, 1);
  }
  return out;
}

/** Découpe en chops sur les silences (pads / séquenceur). */
export function chopBySilence(samples: Float32Array, threshold = 0.02): Float32Array[] {
  const silences = detectSilence(samples, threshold, 2048);
  const chops: Float32Array[] = [];
  let cursor = 0;
  for (const s of silences) {
    if (s.start > cursor) chops.push(trimSilence(samples.slice(cursor, s.start), threshold));
    cursor = s.end;
  }
  if (cursor < samples.length) chops.push(trimSilence(samples.slice(cursor), threshold));
  return chops.filter((c) => c.length > 256);
}

export interface VoiceExportPayload {
  kind: 'voice-sample';
  name: string;
  phrase: string;
  phraseKind: PhraseKind;
  archetypeId?: string;
  targets: ('pads' | 'sequenceur' | 'samplevault')[];
  rights: VoiceRightsDecision;
  createdAt: number;
}

export function buildVoiceExport(input: {
  name: string; phrase: string; phraseKind: PhraseKind; archetypeId?: string;
  targets: VoiceExportPayload['targets']; rights: VoiceRights;
}): VoiceExportPayload {
  return {
    kind: 'voice-sample', name: input.name, phrase: input.phrase, phraseKind: input.phraseKind,
    archetypeId: input.archetypeId, targets: input.targets,
    rights: evaluateVoiceRights(input.rights), createdAt: Date.now(),
  };
}
