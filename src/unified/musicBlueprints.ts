/**
 * Blueprints musicaux monde + rap FR mélancolique (sans copie d'artiste, sans cliché culturel) :
 * gabarits de départ pour THE Brain / agents — tempo, mode, groove,
 * arrangement tension-release, palette et QC. Données pures et testées.
 */
export interface MusicBlueprint {
  id: string; name: string; bpm: [number, number]; mode: string;
  groove: string; harmony: string; palette: string[];
  arrangement: string[]; mixNotes: string[]; avoid: string[];
  /** Culture/contexte précis — jamais un continent entier comme preset. */
  culture?: string; // rempli par CULTURE ci-dessous, garanti par test
  /** Provenance : paramètres génériques documentés, aucun sample protégé. */
  provenance?: string;
  /** Sensibilité : sacré/restreint, clichés, confusions à éviter. */
  sensitivity?: string;
}
const PROV = 'Paramètres génériques documentés (système musical), synthèse/modélisation interne ou multisamples licenciés vérifiés ; aucun enregistrement protégé embarqué.';
export const RAP_FR_MELANCHOLIC_BLUEPRINTS: MusicBlueprint[] = [
  {
    id: 'piano-nuit', name: 'Piano de nuit mélancolique', bpm: [72, 86], mode: 'mineur naturel / dorien doux',
    groove: 'kick espacé, snare sec, hats swing 54-58 %, ghost notes discrètes',
    harmony: 'i–VI–III–VII ou i–iv–VI–V, voicings ouverts, pédale de tonique',
    palette: ['piano feutré', '808 ronde longue', 'cordes lointaines', 'texture pluie/vinyle légère'],
    arrangement: ['intro piano seul', 'couplet dépouillé', 'montée cordes', 'drop sobre', 'pont silence', 'outro piano'],
    mixNotes: ['reverb longue mais sidechainée', '808 mono sous 120 Hz', 'ceiling -1 dBTP approx.'],
    avoid: ['copie de mélodie connue', '808 qui masque le kick', 'reverb qui noie la voix'],
  },
  {
    id: 'guitare-cloud', name: 'Guitare cloud introspective', bpm: [80, 96], mode: 'mineur harmonique léger',
    groove: 'arpèges guitare, batterie aérée, percussions organiques',
    harmony: 'i–VII–VI–VII, extensions 9/11, basse mélodique',
    palette: ['guitare nylon/électrique clean', 'pad brumeux', 'basse sub douce', 'shaker'],
    arrangement: ['arpège intro', 'batterie progressive', 'refrain élargi', 'break guitare', 'final'],
    mixNotes: ['delay ping-pong discret', 'chorus léger guitare', 'largeur contrôlée en mono'],
    avoid: ['arpège trop quantifié', 'delay sur les temps forts', 'stéréo excessive basse'],
  },
  {
    id: 'drill-sombre', name: 'Drill sombre cinématique', bpm: [138, 146], mode: 'mineur phrygien occasionnel',
    groove: 'kick syncopé, snare décalé, hats roulants, 808 glissante',
    harmony: 'pédale mineure, cloches/cordes tendues, silences dramatiques',
    palette: ['cordes staccato', 'cloche sombre', '808 glissante', 'drums secs'],
    arrangement: ['tension intro', 'drop', 'couplet', 'coupure', 'drop varié', 'outro'],
    mixNotes: ['transitoires nets', '808 accordée à la tonalité', 'limiteur transparent'],
    avoid: ['808 hors tonalité', 'hats fatigants aigus', 'densité sans respiration'],
  },
];
export const WORLD_MUSIC_BLUEPRINTS: MusicBlueprint[] = [
  { id:'afrobeat', name:'Afrobeat / amapiano', bpm:[102,116], mode:'majeur/mixolydien, log drum amapiano',
    groove:'polyrhythmie 3+2, shakers, kick souple', harmony:'boucles I–IV–V ou ii–V–I enrichies',
    palette:['guitares rythmiques','cuivres','percussions','log drum'], arrangement:['groupe rythmique','cuivres réponse','break percussions','final collectif'],
    mixNotes:['percussions larges mais centre clair','basse ronde'], avoid:['clichés “tribaux”','samples sacrés sans contexte'] },
  { id:'maghreb-levant', name:'Maghreb / Levant (maqâm)', bpm:[80,120], mode:'maqâm hijaz/bayati, quarts de ton optionnels',
    groove:'wahda/maqsum selon contexte, darbuka/riq licenciés', harmony:'mélodie modale, bourdon, modulations maqâm',
    palette:['oud','qanun','ney','cordes'], arrangement:['taqsim inspiré','thème','variations','final'],
    mixNotes:['microtonalité respectée, pas de quantification 12-TET forcée'], avoid:['appropriation sacrée','exotisme décoratif'] },
  { id:'inde', name:'Inde (raga/tala)', bpm:[70,130], mode:'raga (aroha/avaroha), shruti',
    groove:'tala cyclique (teental/keherwa), tabla', harmony:'bourdon tanpura, mélodie ornementée',
    palette:['sitar/sarod','bansuri','tabla','tanpura'], arrangement:['alap','jor','gat','jhala'],
    mixNotes:['ornements préservés','bourdon stable'], avoid:['raga réduit à une “gamme exotique”'] },
  { id:'asie-est', name:'Asie de l’Est / gamelan', bpm:[70,110], mode:'pentatonique/modes locaux, micro-intervalles selon tradition',
    groove:'respiration libre ou pulse discret', harmony:'hétérophonie, silences expressifs',
    palette:['koto/guzheng','shakuhachi','erhu','percussions douces'], arrangement:['espace','motif','variation','retour'],
    mixNotes:['réverbération naturelle','dynamique préservée'], avoid:['cliché pentatonique générique'] },
  { id:'latin-caraibes', name:'Latin / Caraïbes', bpm:[84,110], mode:'majeur/mineur dansant',
    groove:'clave 3-2/2-3, montuno, reggaeton/dembow ou dancehall selon choix', harmony:'ii–V–I, cuivres en réponses',
    palette:['piano montuno','cuivres','congas','basse syncopée'], arrangement:['intro clave','montuno','mambo','break','final'],
    mixNotes:['clave lisible','basse et kick complémentaires'], avoid:['mélanger les claves au hasard'] },
  { id:'flamenco-celtique-balkan', name:'Flamenco (compás 12 temps)', bpm:[50,110], mode:'mode flamenco (phrygien, tierce majeure sur la tonique)',
    groove:'compás 12 temps, accents 3-6-8-10-12, soleá lente / bulerías rapide', harmony:'cadence andalouse iv–III–bII–I, remate sur le 10',
    palette:['guitare flamenca','palmas','cajón'], arrangement:['llamada','falseta','silence','cierre'],
    mixNotes:['attaques naturelles','espace de salle'], avoid:['réduire une tradition à un preset','backbeat 4/4 sous un compás'] },
  { id:'jazz-classique', name:'Jazz / classique / cinématique', bpm:[60,180], mode:'modes, harmonie fonctionnelle, contrepoint',
    groove:'swing, rubato, ostinato', harmony:'ii–V–I, substitutions, modulations, voicings ouverts',
    palette:['piano','contrebasse','cordes','bois','cuivres'], arrangement:['thème','développement','climax','coda'],
    mixNotes:['dynamique large','image orchestrale cohérente'], avoid:['compression qui écrase la dynamique'] },
  { id:'electro-rock-pop', name:'Électronique, rock, pop, R&B mondial', bpm:[90,140], mode:'majeur/mineur, hooks mémorisables',
    groove:'four-on-floor, breakbeat, half-time ou groove R&B', harmony:'boucles I–V–vi–IV et variantes',
    palette:['synthés','guitares','basse','batterie','voix tags'], arrangement:['intro','couplet','pré-refrain','refrain','pont','final'],
    mixNotes:['sidechain mesuré','hook devant'], avoid:['copie de production identifiable'] },
  // Blueprints profonds séparés (mêmes id/noms/BPM que worldMusic.ts,
  // verrouillés par test croisé : le héros ne promet jamais un nom que
  // le moteur profond ne connaît pas).
  { id:'amapiano', name:'Amapiano', bpm:[108,116], mode:'mineur, accords m9 jazzy, log drum mélodique',
    groove:'shaker continu, kick souple, log drum accordé', harmony:'boucles m9, basse log drum',
    palette:['log drum','piano jazzy','shaker','percussions'], arrangement:['accords boucle','shaker','log drum','break','final'],
    mixNotes:['log drum mono grave','shaker large mais doux'], avoid:['confondre avec afrobeat générique'] },
  { id:'gamelan', name:'Gamelan (Java/Bali)', bpm:[60,120], mode:'pelog/slendro approchés, accord d’ensemble',
    groove:'cycle colotomique, kenong/kempul, gong ageng final', harmony:'hétérophonie, silences respectés',
    palette:['métallophones','kenong','gong'], arrangement:['cycle','variation','gong final'],
    mixNotes:['dynamique naturelle','espace'], avoid:['répertoire cérémoniel sans autorisation','quantification 12-TET forcée'] },
  { id:'celtique', name:'Celtique (reel/jig)', bpm:[100,140], mode:'dorien/mixolydien, bourdon',
    groove:'reel 6/8 ou jig, bodhrán', harmony:'bourdon tonique/quinte, thème A/B',
    palette:['fiddle','flûte','bodhrán','bourdon'], arrangement:['thème A','thème B','variations','final'],
    mixNotes:['attaques naturelles'], avoid:['réduire à un preset générique'] },
  { id:'balkan-aksak', name:'Balkan aksak', bpm:[110,160], mode:'mineur harmonique / hijaz',
    groove:'aksak 7/8 (2+2+3), 9/8, 11/8', harmony:'thème hijaz, cuivres',
    palette:['cuivres','accordéon','tapan','basse'], arrangement:['accents aksak','thème','break','final'],
    mixNotes:['accents lisibles'], avoid:['aplatir en 4/4'] },
  { id:'cinematique', name:'Cinématique / orchestral moderne', bpm:[60,120], mode:'mineur, harmonie fonctionnelle',
    groove:'ostinato, swells, impacts synchronisés', harmony:'pédales, cadences suspendues',
    palette:['cordes','cuivres graves','piano','impacts'], arrangement:['ostinato','montée','climax','coda'],
    mixNotes:['dynamique large','ceiling prudent'], avoid:['compression qui écrase la dynamique'] },
];
const CULTURE: Record<string, [string, string]> = {
  'piano-nuit': ['Rap FR mélancolique (traits abstraits)', 'Aucune copie de mélodie/production d’artiste identifiable.'],
  'guitare-cloud': ['Cloud rap / pop mélodique mondiale', 'Aucune copie d’arpège ou de production identifiable.'],
  'drill-sombre': ['Drill UK/NY et rap FR sombre (traits abstraits)', 'Aucune copie de pattern signature d’artiste.'],
  afrobeat: ['Afrique de l’Ouest (afrobeat/afropop) — amapiano = blueprint profond séparé', 'Pas de cliché « tribal », pas de sample sacré/cérémoniel sans contexte et autorisation.'],
  'maghreb-levant': ['Maghreb et Levant, maqâmât et iqa’at', 'Répertoire sacré (soufie, liturgique) hors périmètre sans autorisation ; microtons respectés.'],
  inde: ['Musique classique hindoustanie (raga/tala)', 'Raga = système mélodique vivant, pas une « gamme exotique » ; répertoire dévotionnel avec contexte.'],
  'asie-est': ['Chine/Japon (koto, guzheng, shakuhachi, erhu) — gamelan = blueprint profond séparé', 'Traditions distinctes : ne pas les fusionner en preset générique.'],
  'latin-caraibes': ['Cuba, Porto Rico, Caraïbes (clave, montuno, dembow)', 'Clave structurante : ne pas mélanger 3-2/2-3 au hasard.'],
  'flamenco-celtique-balkan': ['Andalousie (flamenco) — celtique et balkan aksak = blueprints profonds séparés', 'Compás exact ; ne pas réduire une tradition à un preset.'],
  'jazz-classique': ['Jazz et harmonie fonctionnelle — cinématique = blueprint profond séparé', 'Standards protégés non copiés : traits harmoniques génériques seulement.'],
  'electro-rock-pop': ['Pop/électro/rock/R&B mondial contemporain', 'Aucune copie de production ou hook identifiable.'],
  amapiano: ['Afrique du Sud (townships, house/deep house locale)', 'Log drum = système mélodique accordé, pas un effet exotique.'],
  gamelan: ['Indonésie — ensembles gamelan javanais et balinais (distincts)', 'Répertoire cérémoniel hors périmètre sans autorisation ; accord d’ensemble respecté.'],
  celtique: ['Irlande, Écosse, Bretagne (traditions distinctes)', 'Ornements et bourdon selon tradition choisie, pas de fusion générique.'],
  'balkan-aksak': ['Balkans (Bulgarie, Macédoine, Serbie, Roumanie — répertoires distincts)', 'Aksak structurant : ne pas aplatir en 4/4.'],
  cinematique: ['Musique de film contemporaine (hybride orchestral/électronique)', 'Aucun thème de film identifiable copié.'],
};
for (const b of [...RAP_FR_MELANCHOLIC_BLUEPRINTS, ...WORLD_MUSIC_BLUEPRINTS]) {
  const [culture, sensitivity] = CULTURE[b.id] ?? ['Contexte à préciser', 'Vérifier contexte et droits avant usage.'];
  b.culture = culture; b.sensitivity = sensitivity; b.provenance = PROV;
}
export const ALL_MUSIC_BLUEPRINTS = [...RAP_FR_MELANCHOLIC_BLUEPRINTS, ...WORLD_MUSIC_BLUEPRINTS];
export function blueprintForBpm(bpm: number): MusicBlueprint {
  return RAP_FR_MELANCHOLIC_BLUEPRINTS.find((b) => bpm >= b.bpm[0] && bpm <= b.bpm[1])
    ?? RAP_FR_MELANCHOLIC_BLUEPRINTS[0]!;
}
/** Barres du visualiseur : déterministe, borné, sans allocation lourde. */
export function visualizerBars(t: number, count: number, energy: number): number[] {
  const e = Math.min(1, Math.max(0, energy));
  return Array.from({ length: count }, (_, i) => {
    const v = 0.35 + 0.3 * Math.sin(t * 2.1 + i * 0.55) + 0.2 * Math.sin(t * 3.7 + i * 1.3);
    return Math.min(1, Math.max(0.05, v * (0.35 + e)));
  });
}
