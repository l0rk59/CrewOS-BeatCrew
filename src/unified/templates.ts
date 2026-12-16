/**
 * Templates de projets + parcours « premier morceau en 5 minutes ».
 * Données pures : aucun audio protégé, aucun cliché culturel, provenance claire.
 */
export interface ProjectTemplate {
  id: string; name: string; world: string; bpm: number; keyHint: string;
  tracks: string[]; firstSteps: string[]; blueprintId: string;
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
];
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
