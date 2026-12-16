/**
 * Templates de projets + parcours « premier morceau en 5 minutes ».
 * Données pures : aucun audio protégé, aucun cliché culturel, provenance claire.
 */
export interface ProjectTemplate {
  id: string; name: string; world: string; bpm: number; keyHint: string;
  tracks: string[]; firstSteps: string[]; blueprintId: string;
  /** Provenance/sensibilité héritées du blueprint (remplies ci-dessous). */
  provenance?: string; sensitivity?: string;
}
export const PROJECT_TEMPLATES: ProjectTemplate[] = [
  { id:'rap-fr-nuit', blueprintId:'piano-nuit', name:'Rap FR nuit', world:'France', bpm:80, keyHint:'La mineur',
    tracks:['Piano','808','Kick/Snare','Hats','Pad','Tag voix'], firstSteps:['Choisir 4 accords','Poser kick/snare','808 accordée','Tag TTS original'] },
  { id:'afrobeat-live', blueprintId:'afrobeat', name:'Afrobeat collectif', world:'Afrique de l’Ouest', bpm:108, keyHint:'Fa majeur',
    tracks:['Percussions','Guitares','Cuivres','Basse','Shaker'], firstSteps:['Polyrhythmie 3+2','Guitare réponse','Cuivres courts'] },
  { id:'maqam-oud', blueprintId:'maghreb-levant', name:'Maqâm contemplatif', world:'Maghreb/Levant', bpm:90, keyHint:'Maqâm hijaz (microtons)',
    tracks:['Oud','Qanun','Darbuka','Bourdon'], firstSteps:['Bourdon','Motif modal','Variation ornementée'] },
  { id:'raga-tala', blueprintId:'inde', name:'Raga / tala', world:'Inde', bpm:100, keyHint:'Raga du soir, tanpura',
    tracks:['Tanpura','Sitar','Tabla','Bansuri'], firstSteps:['Bourdon','Cycle tala','Motif aroha/avaroha'] },
  { id:'latin-clave', blueprintId:'latin-caraibes', name:'Latin clave', world:'Caraïbes', bpm:96, keyHint:'Do majeur',
    tracks:['Clave','Piano montuno','Congas','Cuivres','Basse'], firstSteps:['Clave 3-2','Montuno','Basse syncopée'] },
  { id:'film-foley', blueprintId:'jazz-classique', name:'Film / Foley / jeu', world:'Image', bpm:72, keyHint:'Libre, timecode',
    tracks:['Ambiance','Foley','Thème','Impacts','Dialogue tag'], firstSteps:['Marqueurs timecode','Ambiance','Impacts synchrones'] },
  { id:'podcast', blueprintId:'electro-rock-pop', name:'Podcast / voix', world:'Voix', bpm:0, keyHint:'—',
    tracks:['Voix','Jingle','Ambiance','Chapitres'], firstSteps:['Niveau -16 LUFS approx.','Chapitres','Export + métadonnées'] },
  { id:'dj-live', blueprintId:'electro-rock-pop', name:'DJ / live set', world:'Scène', bpm:124, keyHint:'Camelot',
    tracks:['Deck A','Deck B','Pads','Effets','Setlist'], firstSteps:['Grille BPM','Points cue','Transition testée'] },
  { id:'drill-142', blueprintId:'drill-sombre', name:'Drill sombre', world:'Rap FR / drill', bpm:142, keyHint:'Fa# mineur',
    tracks:['Cordes staccato','Cloche','808 glissante','Drums secs'], firstSteps:['Pédale mineure','Snare décalé','808 accordée + glides'] },
  { id:'guitare-cloud-tpl', blueprintId:'guitare-cloud', name:'Guitare cloud', world:'Cloud rap', bpm:88, keyHint:'La mineur',
    tracks:['Guitare arpège','Pad','Basse sub','Shaker'], firstSteps:['Arpège 9/11','Batterie aérée','Delay ping-pong discret'] },
  { id:'amapiano-tpl', blueprintId:'amapiano', name:'Amapiano log drum', world:'Afrique du Sud', bpm:112, keyHint:'Sol mineur',
    tracks:['Log drum','Piano jazzy','Shaker','Percussions'], firstSteps:['Accords m9 en boucle','Shaker continu','Log drum mélodique accordé'] },
  { id:'gamelan-tpl', blueprintId:'gamelan', name:'Gamelan colotomique', world:'Indonésie', bpm:84, keyHint:'Pelog approché (accord d’ensemble)',
    tracks:['Métallophones','Kenong/kempul','Gong ageng'], firstSteps:['Cycle 16 + gong final','Hétérophonie','Silences respectés'] },
  { id:'celtique-reel', blueprintId:'celtique', name:'Reel celtique', world:'Irlande/Écosse/Bretagne', bpm:118, keyHint:'Ré dorien',
    tracks:['Fiddle','Flûte','Bodhrán','Bourdon'], firstSteps:['Thème A/B','Ornements rolls','Bourdon tonique/quinte'] },
  { id:'balkan-aksak-tpl', blueprintId:'balkan-aksak', name:'Balkan aksak 7/8', world:'Balkans', bpm:132, keyHint:'La mineur harmonique',
    tracks:['Cuivres','Accordéon','Tapan','Basse'], firstSteps:['Accents 2+2+3','Thème hijaz','Break percussions'] },
  { id:'cinematique-tpl', blueprintId:'cinematique', name:'Cinématique orchestral', world:'Image', bpm:76, keyHint:'Ré mineur',
    tracks:['Cordes ostinato','Cuivres graves','Piano','Impacts'], firstSteps:['Ostinato tension','Swells','Climax synchronisé image'] },
  { id:'asie-est-tpl', blueprintId:'asie-est', name:'Asie de l’Est contemplatif', world:'Chine/Japon', bpm:72, keyHint:'Modes locaux',
    tracks:['Koto/guzheng','Shakuhachi/erhu','Percussions douces'], firstSteps:['Espace et silences','Motif hétérophonique','Dynamique préservée'] },
  { id:'flamenco-tpl', blueprintId:'flamenco-celtique-balkan', name:'Flamenco compás', world:'Andalousie', bpm:120, keyHint:'Phrygien flamenco',
    tracks:['Guitare flamenca','Palmas','Cajón','Basse'], firstSteps:['Compás 12 temps','Cadence andalouse','Falseta'] },
  { id:'jazz-swing', blueprintId:'jazz-classique', name:'Jazz swing', world:'Jazz', bpm:132, keyHint:'Si bémol majeur',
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
  '0:00 Choisir un template monde ou rap FR',
  '0:30 Écouter le blueprint, changer BPM/tonalité',
  '1:30 Poser harmonie + groove (agents en assisté)',
  '2:30 Basse/808 accordée + mélodie ou sample licencié',
  '3:30 Effets auto, verrouiller ce que tu aimes',
  '4:15 QC export (peak/LUFS approximatifs) + droits',
  '5:00 Exporter WAV/stems + snapshot versionné',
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

/** Brief prérempli d'un template : blueprint profond + BPM branchés UI. */
export function templatePendingBrief(t: ProjectTemplate): {
  prompt: string; bpm?: number; worldBlueprintId: string;
} {
  return {
    prompt: `${t.name} (${t.world}) — pistes : ${t.tracks.join(', ')}. Premiers pas : ${t.firstSteps.join(' ; ')}.`,
    bpm: t.bpm > 0 ? t.bpm : undefined,
    worldBlueprintId: t.blueprintId,
  };
}
