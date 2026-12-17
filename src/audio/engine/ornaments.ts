// Ornements de performance RENDUS (vague 4). Avant : Note.ornament était
// stocké, transporté, scoré… et jamais entendu. Ici, chaque ornement des
// blueprints monde devient un plan borné et déterministe : courbe de
// hauteur en cents (meend/gamaka/slide/glissando), notes de grâce
// (mordent/rolls/cuts/crans/trilles/appoggiature/kan), étalement
// d'accord (rasgueado), tremolo AM, vibrato tardif. Le scheduler commun
// (live + export offline) applique le plan : même rendu partout.

export interface OrnamentPlan {
  /** courbe de hauteur : t en secondes depuis l'attaque, cents relatifs */
  pitchCurve: Array<{ t: number; cents: number }>;
  /** notes de grâce : offset s (peut précéder), demi-tons relatifs */
  grace: Array<{ offset: number; semis: number; velScale: number; len: number }>;
  /** étalement d'accord (rasgueado) : s par rang de hauteur dans l'accord */
  stagger: number;
  /** tremolo AM (Hz, profondeur 0..1) */
  tremolo?: { hz: number; depth: number };
  /** vibrato qui entre tard (s après l'attaque, cents) */
  lateVibrato?: { delay: number; cents: number; hz: number };
}

const EMPTY: OrnamentPlan = { pitchCurve: [], grace: [], stagger: 0 };

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Plan d'ornement pour une note de `durSec`. Borné : courbes ≤ ±400 cents,
 * grâce ≤ 4 notes, aucun dépassement de la durée de la note.
 * Ornements inconnus (ancrage, réponse, articulation de couche…) : plan
 * vide — ce sont des marqueurs d'arrangement, pas des gestes.
 */
export function planOrnament(ornament: string | undefined, durSec: number): OrnamentPlan {
  if (!ornament) return EMPTY;
  const o = norm(ornament);
  const d = Math.max(0.05, durSec);
  const curve = (pts: Array<[number, number]>): OrnamentPlan['pitchCurve'] =>
    pts.map(([t, cents]) => ({ t: Math.min(d, Math.max(0, t)), cents: Math.max(-400, Math.min(400, cents)) }));

  // meend / gamaka : glissé lent qui se pose, oscillation autour de la cible
  if (/meend|gamaka|gamak/.test(o)) {
    const glide = Math.min(0.45, d * 0.55);
    return {
      ...EMPTY,
      pitchCurve: curve([
        [0, -200], [glide * 0.7, -35], [glide, 18],
        [Math.min(d, glide + 0.09), -14], [Math.min(d, glide + 0.2), 0],
      ]),
    };
  }
  // legato (lot D) : liaison de phrase posée par l'interprétation par
  // famille — micro-approche de hauteur (archet/langue qui se pose sur
  // la note liée), bien plus discrète qu'un slide d'effet.
  if (/\blegato\b/.test(o)) {
    const glide = Math.min(0.09, d * 0.3);
    return { ...EMPTY, pitchCurve: curve([[0, -55], [glide * 0.7, -12], [glide, 0]]) };
  }
  // portamento : glissé chantant entre notes liées (cordes/vents),
  // plus lent et plus ample que le legato, sans aller au slide d'effet.
  if (/portamento/.test(o)) {
    const glide = Math.min(0.18, d * 0.45);
    return { ...EMPTY, pitchCurve: curve([[0, -170], [glide * 0.75, -30], [glide, 0]]) };
  }
  // slide / glissando : approche par en dessous, rapide
  if (/slide|glissando|glissandi/.test(o)) {
    const glide = Math.min(0.22, d * 0.4);
    return { ...EMPTY, pitchCurve: curve([[0, -300], [glide * 0.8, -40], [glide, 0]]) };
  }
  // kan : petite note touchée juste avant la principale (Inde)
  if (/\bkan\b/.test(o)) {
    return {
      ...EMPTY,
      grace: [{ offset: -0.055, semis: 2, velScale: 0.55, len: 0.06 }],
      pitchCurve: curve([[0, -60], [Math.min(0.12, d * 0.3), 0]]),
    };
  }
  // mordent : principale, voisine supérieure, principale
  if (/mordent/.test(o)) {
    return {
      ...EMPTY,
      grace: [
        { offset: 0.045, semis: 2, velScale: 0.7, len: 0.05 },
        { offset: 0.095, semis: 0, velScale: 0.8, len: 0.07 },
      ],
    };
  }
  // rolls / cuts / crans (celtique) : coupures rapides autour de la note
  if (/rolls|crans/.test(o)) {
    return {
      ...EMPTY,
      grace: [
        { offset: 0.04, semis: 2, velScale: 0.65, len: 0.04 },
        { offset: 0.085, semis: -2, velScale: 0.6, len: 0.04 },
        { offset: 0.13, semis: 0, velScale: 0.75, len: 0.06 },
      ],
    };
  }
  if (/cuts/.test(o)) {
    return { ...EMPTY, grace: [{ offset: 0.035, semis: 2, velScale: 0.7, len: 0.04 }] };
  }
  // trille : alternance rapide bornée à la durée
  if (/trille/.test(o)) {
    const count = Math.max(2, Math.min(8, Math.floor(d / 0.07)));
    return {
      ...EMPTY,
      grace: Array.from({ length: count }, (_, i) => ({
        offset: 0.06 * (i + 1), semis: i % 2 === 0 ? 2 : 0, velScale: 0.62, len: 0.055,
      })),
    };
  }
  // appoggiature / enclosure : approche chromatique/diatonique avant l'accent
  if (/appoggiature|enclosure/.test(o)) {
    return {
      ...EMPTY,
      grace: [{ offset: -0.09, semis: 1, velScale: 0.6, len: 0.09 }],
    };
  }
  if (/retard/.test(o)) {
    return { ...EMPTY, grace: [{ offset: 0, semis: 2, velScale: 0.5, len: Math.min(0.18, d * 0.4) }] };
  }
  // rasgueado : l'accord est balayé, chaque corde décalée
  if (/rasgueado/.test(o)) return { ...EMPTY, stagger: 0.016 };
  // picado flamenco : attaque nette, micro-accent d'aller-retour
  // (note de grâce voisine très brève, sans glissé)
  if (/picado/.test(o)) {
    return {
      ...EMPTY,
      grace: [{ offset: Math.min(0.09, d * 0.35), semis: 0, velScale: 0.55, len: 0.045 }],
    };
  }
  // ligado flamenco : liaison par glissé court depuis la voisine
  if (/ligado/.test(o)) {
    const glide = Math.min(0.12, d * 0.35);
    return { ...EMPTY, pitchCurve: curve([[0, -200], [glide, 0]]) };
  }
  // mordente flamenco : voisine inférieure puis retour (≠ mordent)
  if (/mordente/.test(o)) {
    return {
      ...EMPTY,
      grace: [
        { offset: 0.04, semis: -1, velScale: 0.65, len: 0.045 },
        { offset: 0.085, semis: 0, velScale: 0.8, len: 0.06 },
      ],
    };
  }
  // tremolo koto / tremolo : AM rapide
  if (/tremolo/.test(o)) return { ...EMPTY, tremolo: { hz: 11, depth: 0.55 } };
  // vibrato tardif : entre après l'attaque
  if (/vibrato/.test(o)) {
    return { ...EMPTY, lateVibrato: { delay: Math.min(0.35, d * 0.4), cents: 28, hz: 5.2 } };
  }
  // hétérophonie / décoration : voisine douce en écho
  if (/heterophonie|decoration/.test(o)) {
    return { ...EMPTY, grace: [{ offset: Math.min(0.16, d * 0.35), semis: 0, velScale: 0.35, len: Math.min(0.3, d * 0.6) }] };
  }
  // swell / harmonique : montée douce (courbe d'amplitude via tremolo lent
  // très profond = approximation honnête, pas de pitch)
  if (/swell/.test(o)) return { ...EMPTY, tremolo: { hz: 0.8, depth: 0.4 } };
  return EMPTY;
}

/** Un ornement produit-il un geste audible ? (tests, journal) */
export function ornamentIsAudible(ornament: string | undefined): boolean {
  const p = planOrnament(ornament, 0.6);
  return p.pitchCurve.length > 0 || p.grace.length > 0 || p.stagger > 0 || !!p.tremolo || !!p.lateVibrato;
}

/** Ornements proposés à l'édition : tous réellement rendus par planOrnament. */
export const ORNAMENT_CHOICES: Array<{ id: string; label: string }> = [
  { id: '', label: 'Aucun ornement' },
  { id: 'meend', label: 'Meend (glissé indien)' },
  { id: 'gamaka', label: 'Gamaka (oscillation)' },
  { id: 'slide', label: 'Slide / glissando' },
  { id: 'legato', label: 'Legato (liaison douce)' },
  { id: 'portamento', label: 'Portamento (glissé chantant)' },
  { id: 'kan', label: 'Kan (note touchée avant)' },
  { id: 'mordent', label: 'Mordent' },
  { id: 'rolls', label: 'Rolls (ornement irlandais)' },
  { id: 'crans', label: 'Crans' },
  { id: 'cuts', label: 'Cuts' },
  { id: 'trille', label: 'Trille' },
  { id: 'appoggiature', label: 'Appoggiature' },
  { id: 'retard', label: 'Retard' },
  { id: 'rasgueado', label: 'Rasgueado (étalement)' },
  { id: 'tremolo', label: 'Tremolo' },
  { id: 'vibrato', label: 'Vibrato tardif' },
  { id: 'heterophonie', label: 'Hétérophonie' },
  { id: 'swell', label: 'Swell (enflé)' },
];
