/**
 * Templates de projets + parcours « premier morceau en 5 minutes ».
 * Chaque template est un brief complet prêt à valider (vague 2) :
 * genre, ambiance, énergie, complexité, structure, sampling, BPM et
 * blueprint monde cohérent — Lorenzo valide/écoute/garde, il ne
 * paramètre pas. Données pures : aucun audio protégé, aucun cliché
 * culturel, provenance claire. Les anciens templates podcast/DJ/film
 * (blueprints incohérents, hors génération musicale) ont été retirés.
 */
import { ALL_MUSIC_BLUEPRINTS } from './musicBlueprints';

export interface ProjectTemplate {
  id: string; name: string; world: string; bpm: number; keyHint: string;
  tracks: string[]; firstSteps: string[]; blueprintId: string;
  /** Brief complet transmis tel quel à l'écran Créer. */
  genre: string; mood: string; energy: number; complexity: number;
  /** Sous-genre réglable porté par le template (grammaire complète). */
  subgenre?: string; subgenreIntensity?: number;
  structure: 'song' | 'loop'; sampling: 'auto' | 'on' | 'off';
  /** Provenance/sensibilité héritées du blueprint (remplies ci-dessous). */
  provenance?: string; sensitivity?: string;
}
// TPL(id, blueprintId, genre, mood, energy, complexity, structure,
// sampling, name, world, bpm, keyHint, tracks, firstSteps, reste?)
// — fabrique positionnelle (lot E marge bundle), valeurs inchangées.
const TPL = (id: string, blueprintId: string, genre: string, mood: string, energy: number, complexity: number, structure: ProjectTemplate['structure'], sampling: ProjectTemplate['sampling'], name: string, world: string, bpm: number, keyHint: string, tracks: string[], firstSteps: string[], extra?: Partial<ProjectTemplate>): ProjectTemplate =>
  ({ id, blueprintId, genre, mood, energy, complexity, structure, sampling, name, world, bpm, keyHint, tracks, firstSteps, ...extra });
export const PROJECT_TEMPLATES: ProjectTemplate[] = [
  TPL('rap-neutre', 'piano-nuit', 'trap', 'neutre', 0.6, 0.55, 'song', 'auto', 'Rap (neutre)', 'France', 72, 'Libre — les agents équilibrent', ['808','Kick/Snare','Hats','Piano/Pluck','Pad'], ['Valider : la crew compose tout','Écouter, garder ou jeter','Régler un sous-genre si tu veux une couleur'], { subgenre: 'rap-neutre', subgenreIntensity: 0.7 }),
  TPL('rap-fr-nuit', 'piano-nuit', 'trap', 'mélancolique', 0.5, 0.45, 'song', 'auto', 'Rap mélancolique', 'France', 80, 'La mineur', ['Piano','808','Kick/Snare','Hats','Pad','Tag voix'], ['Choisir 4 accords','Poser kick/snare','808 accordée','Tag TTS original'], { subgenre: 'rap-melancolique', subgenreIntensity: 0.85 }),
  TPL('rap-sombre-tpl', 'drill-sombre', 'trap', 'sombre', 0.65, 0.5, 'song', 'off', 'Rap sombre', 'Rap FR', 142, 'Phrygien', ['Cordes','Chœurs','808 longue','Drums secs'], ['Pédale mineure','808 accordée','Rolls triolets'], { subgenre: 'rap-sombre', subgenreIntensity: 0.85 }),
  TPL('rap-boombap-tpl', 'jazz-classique', 'boombap', 'neutre', 0.6, 0.6, 'song', 'auto', 'Boom bap', 'New York / 90s', 92, 'Dorien', ['Sample soul','Kick/Snare MPC','Contrebasse','Piano électrique'], ['Digger un sample','Swing croches','Basse qui marche'], { subgenre: 'rap-boombap', subgenreIntensity: 0.85 }),
  TPL('rap-festif-tpl', 'electro-rock-pop', 'trap', 'énergique', 0.8, 0.5, 'song', 'off', 'Rap festif', 'Club / bounce', 140, 'Majeur', ['Plucks','Cuivres courts','808 bounce','Hats en fête'], ['Majeur lumineux','Rolls','Mix qui claque'], { subgenre: 'rap-festif', subgenreIntensity: 0.85 }),
  TPL('afrobeat-live', 'afrobeat', 'afrobeats', 'joyeux', 0.7, 0.65, 'song', 'off', 'Afrobeat collectif', 'Afrique de l’Ouest', 108, 'Fa majeur', ['Percussions','Guitares','Cuivres','Basse','Shaker'], ['Polyrhythmie 3+2','Guitare réponse','Cuivres courts']),
  TPL('maqam-oud', 'maghreb-levant', 'rnb', 'planant', 0.4, 0.6, 'song', 'off', 'Maqâm contemplatif', 'Maghreb/Levant', 90, 'Maqâm hijaz (microtons)', ['Oud','Qanun','Darbuka','Bourdon'], ['Bourdon','Motif modal','Variation ornementée']),
  TPL('raga-tala', 'inde', 'lofi', 'planant', 0.4, 0.65, 'song', 'off', 'Raga / tala', 'Inde', 100, 'Raga du soir, tanpura', ['Tanpura','Sitar','Tabla','Bansuri'], ['Bourdon','Cycle tala','Motif aroha/avaroha']),
  TPL('latin-clave', 'latin-caraibes', 'reggaeton', 'énergique', 0.75, 0.6, 'song', 'off', 'Latin clave', 'Caraïbes', 96, 'Do majeur', ['Clave','Piano montuno','Congas','Cuivres','Basse'], ['Clave 3-2','Montuno','Basse syncopée']),
  TPL('drill-142', 'drill-sombre', 'drill', 'sombre', 0.7, 0.55, 'song', 'off', 'Drill sombre', 'Rap FR / drill', 142, 'Fa# mineur', ['Cordes staccato','Cloche','808 glissante','Drums secs'], ['Pédale mineure','Snare décalé','808 accordée + glides'], { subgenre: 'rap-drill', subgenreIntensity: 0.85 }),
  TPL('guitare-cloud-tpl', 'guitare-cloud', 'trap', 'planant', 0.45, 0.5, 'song', 'auto', 'Guitare cloud', 'Cloud rap', 88, 'La mineur', ['Guitare arpège','Pad','Basse sub','Shaker'], ['Arpège 9/11','Batterie aérée','Delay ping-pong discret'], { subgenre: 'rap-cloud', subgenreIntensity: 0.85 }),
  TPL('amapiano-tpl', 'amapiano', 'amapiano', 'planant', 0.6, 0.5, 'song', 'off', 'Amapiano log drum', 'Afrique du Sud', 112, 'Sol mineur', ['Log drum','Piano jazzy','Shaker','Percussions'], ['Accords m9 en boucle','Shaker continu','Log drum mélodique accordé']),
  TPL('gamelan-tpl', 'gamelan', 'lofi', 'planant', 0.35, 0.6, 'song', 'off', 'Gamelan colotomique', 'Indonésie', 84, 'Pelog approché (accord d’ensemble)', ['Métallophones','Kenong/kempul','Gong ageng'], ['Cycle 16 + gong final','Hétérophonie','Silences respectés']),
  TPL('celtique-reel', 'celtique', 'house', 'énergique', 0.75, 0.6, 'song', 'off', 'Reel celtique', 'Irlande/Écosse/Bretagne', 118, 'Ré dorien', ['Fiddle','Flûte','Bodhrán','Bourdon'], ['Thème A/B','Ornements rolls','Bourdon tonique/quinte']),
  TPL('balkan-aksak-tpl', 'balkan-aksak', 'jerseyclub', 'énergique', 0.8, 0.65, 'song', 'off', 'Balkan aksak 7/8', 'Balkans', 132, 'La mineur harmonique', ['Cuivres','Accordéon','Tapan','Basse'], ['Accents 2+2+3','Thème hijaz','Break percussions']),
  TPL('cinematique-tpl', 'cinematique', 'trap', 'épique', 0.65, 0.6, 'song', 'off', 'Cinématique orchestral', 'Image', 76, 'Ré mineur', ['Cordes ostinato','Cuivres graves','Piano','Impacts'], ['Ostinato tension','Swells','Climax synchronisé image']),
  TPL('asie-est-tpl', 'asie-est', 'lofi', 'planant', 0.3, 0.5, 'song', 'off', 'Asie de l’Est contemplatif', 'Chine/Japon', 72, 'Modes locaux', ['Koto/guzheng','Shakuhachi/erhu','Percussions douces'], ['Espace et silences','Motif hétérophonique','Dynamique préservée']),
  TPL('flamenco-tpl', 'flamenco-celtique-balkan', 'trap', 'sombre', 0.55, 0.6, 'song', 'off', 'Flamenco compás (soleá)', 'Andalousie', 52, 'Phrygien flamenco', ['Guitare flamenca','Palmas','Cajón','Basse'], ['Compás 12 temps','Cadence andalouse','Falseta']),
  TPL('pop-electro', 'electro-rock-pop', 'rnb', 'joyeux', 0.65, 0.5, 'song', 'auto', 'Pop électro mondiale', 'Pop mondiale', 104, 'Do majeur', ['Synthés','Guitare','Basse','Batterie','Hook mélodique'], ['Hook d’abord','Couplet dépouillé','Refrain élargi']),
  TPL('house-dancefloor', 'electro-rock-pop', 'house', 'énergique', 0.8, 0.45, 'song', 'off', 'House dancefloor', 'Club mondial', 124, 'La mineur', ['Kick four-on-floor','Basse offbeat','Accords stabs','Hats ouverts'], ['Montée','Drop','Break','Drop varié']),
  TPL('jazz-swing', 'jazz-classique', 'rnb', 'romantique', 0.55, 0.7, 'song', 'off', 'Jazz swing', 'Jazz', 132, 'Si bémol majeur', ['Piano comping','Contrebasse walking','Ride swing','Cuivres'], ['ii–V–I','Voicings drop2','Walking chromatique']),
];
const TEMPLATE_PROVENANCE = 'Paramètres génériques documentés, synthèse interne ou multisamples licenciés vérifiés ; aucun enregistrement protégé, aucun répertoire sacré/restreint sans autorisation.';
for (const t of PROJECT_TEMPLATES) {
  t.provenance = TEMPLATE_PROVENANCE;
  t.sensitivity = t.world.includes('Indonésie') || t.world.includes('Maghreb')
    ? 'Contexte culturel précis requis ; répertoire cérémoniel/sacré hors périmètre sans autorisation.'
    : 'Traits génériques seulement : aucune copie d’artiste, de thème ou de production identifiable.';
}
export const FIRST_TRACK_5_MIN = [
  '0:00 Choisir un template : le brief complet est déjà rempli (genre, ambiance, énergie, blueprint monde)',
  '0:30 Valider en un geste : la crew compose, arrange, règle effets/mix et masterise toute seule',
  '2:30 Écouter le morceau fini dans le lecteur',
  '3:30 Garder, retoucher en une phrase, ou jeter et relancer un autre template',
  '4:15 Verrouiller ce que tu aimes dans Mix : tes verrous protègent les prochaines générations',
  '4:45 Vérifier le QC affiché (volume mesuré, review des agents)',
  '5:00 Exporter WAV/MP3 + snapshot versionné',
];
/** Validation formats distribution (sans promettre d'enregistrement officiel). */
export function validateIsrc(isrc: string): boolean {
  return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc.replace(/-/g, '').toUpperCase());
}
export function validateUpc(upc: string): boolean {
  const d = upc.replace(/\D/g, '');
  if (d.length !== 12) return false;
  const sum = [...d].reduce((a, c, i) => a + Number(c) * (i % 2 === 0 ? 3 : 1), 0);
  return sum % 10 === 0;
}

/**
 * Brief complet d'un template : tout est déjà décidé (genre, ambiance,
 * énergie, complexité, structure, sampling, BPM, blueprint, sections et
 * palette du blueprint) — l'écran Créer n'attend que la validation.
 */
export function templatePendingBrief(t: ProjectTemplate): {
  prompt: string; genre: string; mood: string; bpm: number;
  energy: number; complexity: number;
  structure: 'song' | 'loop'; sampling: 'auto' | 'on' | 'off';
  worldBlueprintId: string;
  subgenre?: string; subgenreIntensity?: number;
} {
  const blueprint = ALL_MUSIC_BLUEPRINTS.find((b) => b.id === t.blueprintId);
  const sections = blueprint ? blueprint.arrangement.join(' → ') : '';
  const palette = blueprint ? blueprint.palette.join(', ') : t.tracks.join(', ');
  return {
    prompt: `${t.name} (${t.world}) — pistes : ${t.tracks.join(', ')}. Palette : ${palette}. Sections : ${sections}. Premiers pas des agents : ${t.firstSteps.join(' ; ')}.`,
    genre: t.genre,
    mood: t.mood,
    bpm: t.bpm,
    energy: t.energy,
    complexity: t.complexity,
    structure: t.structure,
    sampling: t.sampling,
    worldBlueprintId: t.blueprintId,
    subgenre: t.subgenre,
    subgenreIntensity: t.subgenreIntensity,
  };
}
