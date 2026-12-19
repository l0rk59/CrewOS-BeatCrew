import { clamp } from '../core/util'; // clamp unique (lot inf12, factorisation bundle)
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
// MB(id, name, bpm, mode, groove, harmony, palette, arrangement,
// mixNotes, avoid) — fabrique positionnelle (lot E marge bundle).
const MB = (id: string, name: string, bpm: [number, number], mode: string, groove: string, harmony: string, palette: string[], arrangement: string[], mixNotes: string[], avoid: string[]): MusicBlueprint =>
  ({ id, name, bpm, mode, groove, harmony, palette, arrangement, mixNotes, avoid });
export const RAP_FR_MELANCHOLIC_BLUEPRINTS: MusicBlueprint[] = [
  MB('piano-nuit', 'Piano de nuit mélancolique', [72, 86], 'mineur naturel / dorien doux', 'kick espacé, snare sec, hats swing 54-58 %, ghost notes discrètes', 'i–VI–III–VII ou i–iv–VI–V, voicings ouverts, pédale de tonique', ['piano feutré', '808 ronde longue', 'cordes lointaines', 'texture pluie/vinyle légère'], ['intro piano seul', 'couplet dépouillé', 'montée cordes', 'drop sobre', 'pont silence', 'outro piano'], ['reverb longue mais sidechainée', '808 mono sous 120 Hz', 'ceiling -1 dBTP approx.'], ['copie de mélodie connue', '808 qui masque le kick', 'reverb qui noie la voix']),
  MB('guitare-cloud', 'Guitare cloud introspective', [80, 96], 'mineur harmonique léger', 'arpèges guitare, batterie aérée, percussions organiques', 'i–VII–VI–VII, extensions 9/11, basse mélodique', ['guitare nylon/électrique clean', 'pad brumeux', 'basse sub douce', 'shaker'], ['arpège intro', 'batterie progressive', 'refrain élargi', 'break guitare', 'final'], ['delay ping-pong discret', 'chorus léger guitare', 'largeur contrôlée en mono'], ['arpège trop quantifié', 'delay sur les temps forts', 'stéréo excessive basse']),
  MB('drill-sombre', 'Drill sombre cinématique', [138, 146], 'mineur phrygien occasionnel', 'kick syncopé, snare décalé, hats roulants, 808 glissante', 'pédale mineure, cloches/cordes tendues, silences dramatiques', ['cordes staccato', 'cloche sombre', '808 glissante', 'drums secs'], ['tension intro', 'drop', 'couplet', 'coupure', 'drop varié', 'outro'], ['transitoires nets', '808 accordée à la tonalité', 'limiteur transparent'], ['808 hors tonalité', 'hats fatigants aigus', 'densité sans respiration']),
];
export const WORLD_MUSIC_BLUEPRINTS: MusicBlueprint[] = [
  MB('afrobeat', 'Afrobeat / amapiano', [102,116], 'majeur/mixolydien, log drum amapiano', 'polyrhythmie 3+2, shakers, kick souple', 'boucles I–IV–V ou ii–V–I enrichies', ['guitares rythmiques','cuivres','percussions','log drum'], ['groupe rythmique','cuivres réponse','break percussions','final collectif'], ['percussions larges mais centre clair','basse ronde'], ['clichés “tribaux”','samples sacrés sans contexte']),
  MB('maghreb-levant', 'Maghreb / Levant (maqâm)', [80,120], 'maqâm hijaz/bayati, quarts de ton optionnels', 'wahda/maqsum selon contexte, darbuka/riq licenciés', 'mélodie modale, bourdon, modulations maqâm', ['oud','qanun','ney','cordes'], ['taqsim inspiré','thème','variations','final'], ['microtonalité respectée, pas de quantification 12-TET forcée'], ['appropriation sacrée','exotisme décoratif']),
  MB('inde', 'Inde (raga/tala)', [70,130], 'raga (aroha/avaroha), shruti', 'tala cyclique (teental/keherwa), tabla', 'bourdon tanpura, mélodie ornementée', ['sitar/sarod','bansuri','tabla','tanpura'], ['alap','jor','gat','jhala'], ['ornements préservés','bourdon stable'], ['raga réduit à une “gamme exotique”']),
  MB('asie-est', 'Asie de l’Est / gamelan', [70,110], 'pentatonique/modes locaux, micro-intervalles selon tradition', 'respiration libre ou pulse discret', 'hétérophonie, silences expressifs', ['koto/guzheng','shakuhachi','erhu','percussions douces'], ['espace','motif','variation','retour'], ['réverbération naturelle','dynamique préservée'], ['cliché pentatonique générique']),
  MB('latin-caraibes', 'Latin / Caraïbes', [84,110], 'majeur/mineur dansant', 'clave 3-2/2-3, montuno, reggaeton/dembow ou dancehall selon choix', 'ii–V–I, cuivres en réponses', ['piano montuno','cuivres','congas','basse syncopée'], ['intro clave','montuno','mambo','break','final'], ['clave lisible','basse et kick complémentaires'], ['mélanger les claves au hasard']),
  MB('flamenco-celtique-balkan', 'Flamenco (compás 12 temps)', [50,110], 'mode flamenco (phrygien, tierce majeure sur la tonique)', 'compás 12 temps, accents 3-6-8-10-12, soleá lente / bulerías rapide', 'cadence andalouse iv–III–bII–I, remate sur le 10', ['guitare flamenca','palmas','cajón'], ['llamada','falseta','silence','cierre'], ['attaques naturelles','espace de salle'], ['réduire une tradition à un preset','backbeat 4/4 sous un compás']),
  MB('jazz-classique', 'Jazz / classique / cinématique', [60,180], 'modes, harmonie fonctionnelle, contrepoint', 'swing, rubato, ostinato', 'ii–V–I, substitutions, modulations, voicings ouverts', ['piano','contrebasse','cordes','bois','cuivres'], ['thème','développement','climax','coda'], ['dynamique large','image orchestrale cohérente'], ['compression qui écrase la dynamique']),
  MB('electro-rock-pop', 'Électronique, rock, pop, R&B mondial', [90,140], 'majeur/mineur, hooks mémorisables', 'four-on-floor, breakbeat, half-time ou groove R&B', 'boucles I–V–vi–IV et variantes', ['synthés','guitares','basse','batterie','voix tags'], ['intro','couplet','pré-refrain','refrain','pont','final'], ['sidechain mesuré','hook devant'], ['copie de production identifiable']),
  // Blueprints profonds séparés (mêmes id/noms/BPM que worldMusic.ts,
  // verrouillés par test croisé : le héros ne promet jamais un nom que
  // le moteur profond ne connaît pas).
  MB('amapiano', 'Amapiano', [108,116], 'mineur, accords m9 jazzy, log drum mélodique', 'shaker continu, kick souple, log drum accordé', 'boucles m9, basse log drum', ['log drum','piano jazzy','shaker','percussions'], ['accords boucle','shaker','log drum','break','final'], ['log drum mono grave','shaker large mais doux'], ['confondre avec afrobeat générique']),
  MB('gamelan', 'Gamelan (Java/Bali)', [60,120], 'pelog/slendro approchés, accord d’ensemble', 'cycle colotomique, kenong/kempul, gong ageng final', 'hétérophonie, silences respectés', ['métallophones','kenong','gong'], ['cycle','variation','gong final'], ['dynamique naturelle','espace'], ['répertoire cérémoniel sans autorisation','quantification 12-TET forcée']),
  MB('celtique', 'Celtique (reel/jig)', [100,140], 'dorien/mixolydien, bourdon', 'reel 6/8 ou jig, bodhrán', 'bourdon tonique/quinte, thème A/B', ['fiddle','flûte','bodhrán','bourdon'], ['thème A','thème B','variations','final'], ['attaques naturelles'], ['réduire à un preset générique']),
  MB('balkan-aksak', 'Balkan aksak', [110,160], 'mineur harmonique / hijaz', 'aksak 7/8 (2+2+3), 9/8, 11/8', 'thème hijaz, cuivres', ['cuivres','accordéon','tapan','basse'], ['accents aksak','thème','break','final'], ['accents lisibles'], ['aplatir en 4/4']),
  MB('cinematique', 'Cinématique / orchestral moderne', [60,120], 'mineur, harmonie fonctionnelle', 'ostinato, swells, impacts synchronisés', 'pédales, cadences suspendues', ['cordes','cuivres graves','piano','impacts'], ['ostinato','montée','climax','coda'], ['dynamique large','ceiling prudent'], ['compression qui écrase la dynamique']),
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
  const e = clamp(energy);
  return Array.from({ length: count }, (_, i) => {
    const v = 0.35 + 0.3 * Math.sin(t * 2.1 + i * 0.55) + 0.2 * Math.sin(t * 3.7 + i * 1.3);
    return clamp(v * (0.35 + e), 0.05, 1);
  });
}
