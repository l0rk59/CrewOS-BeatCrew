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
export const PROJECT_TEMPLATES: ProjectTemplate[] = [
  { id:'rap-neutre', blueprintId:'piano-nuit', genre:'trap', mood:'neutre', subgenre:'rap-neutre', subgenreIntensity:0.7, energy:0.6, complexity:0.55, structure:'song', sampling:'auto', name:'Rap (neutre)', world:'France', bpm:72, keyHint:'Libre — les agents équilibrent',
    tracks:['808','Kick/Snare','Hats','Piano/Pluck','Pad'], firstSteps:['Valider : la crew compose tout','Écouter, garder ou jeter','Régler un sous-genre si tu veux une couleur'] },
  { id:'rap-fr-nuit', blueprintId:'piano-nuit', genre:'trap', mood:'mélancolique', subgenre:'rap-melancolique', subgenreIntensity:0.85, energy:0.5, complexity:0.45, structure:'song', sampling:'auto', name:'Rap mélancolique', world:'France', bpm:80, keyHint:'La mineur',
    tracks:['Piano','808','Kick/Snare','Hats','Pad','Tag voix'], firstSteps:['Choisir 4 accords','Poser kick/snare','808 accordée','Tag TTS original'] },
  { id:'rap-sombre-tpl', blueprintId:'drill-sombre', genre:'trap', mood:'sombre', subgenre:'rap-sombre', subgenreIntensity:0.85, energy:0.65, complexity:0.5, structure:'song', sampling:'off', name:'Rap sombre', world:'Rap FR', bpm:142, keyHint:'Phrygien',
    tracks:['Cordes','Chœurs','808 longue','Drums secs'], firstSteps:['Pédale mineure','808 accordée','Rolls triolets'] },
  { id:'rap-boombap-tpl', blueprintId:'jazz-classique', genre:'boombap', mood:'neutre', subgenre:'rap-boombap', subgenreIntensity:0.85, energy:0.6, complexity:0.6, structure:'song', sampling:'auto', name:'Boom bap', world:'New York / 90s', bpm:92, keyHint:'Dorien',
    tracks:['Sample soul','Kick/Snare MPC','Contrebasse','Piano électrique'], firstSteps:['Digger un sample','Swing croches','Basse qui marche'] },
  { id:'rap-festif-tpl', blueprintId:'electro-rock-pop', genre:'trap', mood:'énergique', subgenre:'rap-festif', subgenreIntensity:0.85, energy:0.8, complexity:0.5, structure:'song', sampling:'off', name:'Rap festif', world:'Club / bounce', bpm:140, keyHint:'Majeur',
    tracks:['Plucks','Cuivres courts','808 bounce','Hats en fête'], firstSteps:['Majeur lumineux','Rolls','Mix qui claque'] },
  { id:'afrobeat-live', blueprintId:'afrobeat', genre:'afrobeats', mood:'joyeux', energy:0.7, complexity:0.65, structure:'song', sampling:'off', name:'Afrobeat collectif', world:'Afrique de l’Ouest', bpm:108, keyHint:'Fa majeur',
    tracks:['Percussions','Guitares','Cuivres','Basse','Shaker'], firstSteps:['Polyrhythmie 3+2','Guitare réponse','Cuivres courts'] },
  { id:'maqam-oud', blueprintId:'maghreb-levant', genre:'rnb', mood:'planant', energy:0.4, complexity:0.6, structure:'song', sampling:'off', name:'Maqâm contemplatif', world:'Maghreb/Levant', bpm:90, keyHint:'Maqâm hijaz (microtons)',
    tracks:['Oud','Qanun','Darbuka','Bourdon'], firstSteps:['Bourdon','Motif modal','Variation ornementée'] },
  { id:'raga-tala', blueprintId:'inde', genre:'lofi', mood:'planant', energy:0.4, complexity:0.65, structure:'song', sampling:'off', name:'Raga / tala', world:'Inde', bpm:100, keyHint:'Raga du soir, tanpura',
    tracks:['Tanpura','Sitar','Tabla','Bansuri'], firstSteps:['Bourdon','Cycle tala','Motif aroha/avaroha'] },
  { id:'latin-clave', blueprintId:'latin-caraibes', genre:'reggaeton', mood:'énergique', energy:0.75, complexity:0.6, structure:'song', sampling:'off', name:'Latin clave', world:'Caraïbes', bpm:96, keyHint:'Do majeur',
    tracks:['Clave','Piano montuno','Congas','Cuivres','Basse'], firstSteps:['Clave 3-2','Montuno','Basse syncopée'] },
  { id:'drill-142', blueprintId:'drill-sombre', genre:'drill', mood:'sombre', subgenre:'rap-drill', subgenreIntensity:0.85, energy:0.7, complexity:0.55, structure:'song', sampling:'off', name:'Drill sombre', world:'Rap FR / drill', bpm:142, keyHint:'Fa# mineur',
    tracks:['Cordes staccato','Cloche','808 glissante','Drums secs'], firstSteps:['Pédale mineure','Snare décalé','808 accordée + glides'] },
  { id:'guitare-cloud-tpl', blueprintId:'guitare-cloud', genre:'trap', mood:'planant', subgenre:'rap-cloud', subgenreIntensity:0.85, energy:0.45, complexity:0.5, structure:'song', sampling:'auto', name:'Guitare cloud', world:'Cloud rap', bpm:88, keyHint:'La mineur',
    tracks:['Guitare arpège','Pad','Basse sub','Shaker'], firstSteps:['Arpège 9/11','Batterie aérée','Delay ping-pong discret'] },
  { id:'amapiano-tpl', blueprintId:'amapiano', genre:'amapiano', mood:'planant', energy:0.6, complexity:0.5, structure:'song', sampling:'off', name:'Amapiano log drum', world:'Afrique du Sud', bpm:112, keyHint:'Sol mineur',
    tracks:['Log drum','Piano jazzy','Shaker','Percussions'], firstSteps:['Accords m9 en boucle','Shaker continu','Log drum mélodique accordé'] },
  { id:'gamelan-tpl', blueprintId:'gamelan', genre:'lofi', mood:'planant', energy:0.35, complexity:0.6, structure:'song', sampling:'off', name:'Gamelan colotomique', world:'Indonésie', bpm:84, keyHint:'Pelog approché (accord d’ensemble)',
    tracks:['Métallophones','Kenong/kempul','Gong ageng'], firstSteps:['Cycle 16 + gong final','Hétérophonie','Silences respectés'] },
  { id:'celtique-reel', blueprintId:'celtique', genre:'house', mood:'énergique', energy:0.75, complexity:0.6, structure:'song', sampling:'off', name:'Reel celtique', world:'Irlande/Écosse/Bretagne', bpm:118, keyHint:'Ré dorien',
    tracks:['Fiddle','Flûte','Bodhrán','Bourdon'], firstSteps:['Thème A/B','Ornements rolls','Bourdon tonique/quinte'] },
  { id:'balkan-aksak-tpl', blueprintId:'balkan-aksak', genre:'jerseyclub', mood:'énergique', energy:0.8, complexity:0.65, structure:'song', sampling:'off', name:'Balkan aksak 7/8', world:'Balkans', bpm:132, keyHint:'La mineur harmonique',
    tracks:['Cuivres','Accordéon','Tapan','Basse'], firstSteps:['Accents 2+2+3','Thème hijaz','Break percussions'] },
  { id:'cinematique-tpl', blueprintId:'cinematique', genre:'trap', mood:'épique', energy:0.65, complexity:0.6, structure:'song', sampling:'off', name:'Cinématique orchestral', world:'Image', bpm:76, keyHint:'Ré mineur',
    tracks:['Cordes ostinato','Cuivres graves','Piano','Impacts'], firstSteps:['Ostinato tension','Swells','Climax synchronisé image'] },
  { id:'asie-est-tpl', blueprintId:'asie-est', genre:'lofi', mood:'planant', energy:0.3, complexity:0.5, structure:'song', sampling:'off', name:'Asie de l’Est contemplatif', world:'Chine/Japon', bpm:72, keyHint:'Modes locaux',
    tracks:['Koto/guzheng','Shakuhachi/erhu','Percussions douces'], firstSteps:['Espace et silences','Motif hétérophonique','Dynamique préservée'] },
  { id:'flamenco-tpl', blueprintId:'flamenco-celtique-balkan', genre:'trap', mood:'sombre', energy:0.55, complexity:0.6, structure:'song', sampling:'off', name:'Flamenco compás (soleá)', world:'Andalousie', bpm:52, keyHint:'Phrygien flamenco',
    tracks:['Guitare flamenca','Palmas','Cajón','Basse'], firstSteps:['Compás 12 temps','Cadence andalouse','Falseta'] },
  { id:'pop-electro', blueprintId:'electro-rock-pop', genre:'rnb', mood:'joyeux', energy:0.65, complexity:0.5, structure:'song', sampling:'auto', name:'Pop électro mondiale', world:'Pop mondiale', bpm:104, keyHint:'Do majeur',
    tracks:['Synthés','Guitare','Basse','Batterie','Hook mélodique'], firstSteps:['Hook d’abord','Couplet dépouillé','Refrain élargi'] },
  { id:'house-dancefloor', blueprintId:'electro-rock-pop', genre:'house', mood:'énergique', energy:0.8, complexity:0.45, structure:'song', sampling:'off', name:'House dancefloor', world:'Club mondial', bpm:124, keyHint:'La mineur',
    tracks:['Kick four-on-floor','Basse offbeat','Accords stabs','Hats ouverts'], firstSteps:['Montée','Drop','Break','Drop varié'] },
  { id:'jazz-swing', blueprintId:'jazz-classique', genre:'rnb', mood:'romantique', energy:0.55, complexity:0.7, structure:'song', sampling:'off', name:'Jazz swing', world:'Jazz', bpm:132, keyHint:'Si bémol majeur',
    tracks:['Piano comping','Contrebasse walking','Ride swing','Cuivres'], firstSteps:['ii–V–I','Voicings drop2','Walking chromatique'] },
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
