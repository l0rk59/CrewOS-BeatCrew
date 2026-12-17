// Catalogue de packs de contenu installables depuis l'app.
// Socle léger + contenu sur l'appareil (1 To) : licences libres
// vérifiées, tailles annoncées honnêtes, provenance affichée.
//
// Le lecteur SFZ est réel (src/audio/sfz.ts + src/packs/install.ts) :
// Salamander (piano CC BY 3.0), VSCO2 CE, VCSL et Karoryfer sont
// jouables par les agents dès l'installation, préférés à la synthèse
// famille par famille (finder de banks.ts). Le mur CORS des zips GitHub (aucun en-tête CORS,
// pas de proxy tiers) est contourné proprement depuis la v5 : les
// mêmes banques vivent fichier par fichier dans leurs dépôts GitHub
// officiels (branches SFZ), et raw.githubusercontent.com +
// api.github.com envoient Access-Control-Allow-Origin: *. L'app
// télécharge donc automatiquement, fichier par fichier, depuis le
// dépôt officiel épinglé (arbre GitHub = manifeste : chemins et
// tailles exactes vérifiés à l'octet près, reprise par fichier).
// L'import guidé du zip reste possible en secours.

export type PackTier = 'essentiel' | 'monde' | 'complet';

export interface ContentPack {
  id: string;
  name: string;
  tier: PackTier;
  /** URL de téléchargement direct CORS-ok, ou null si import guidé */
  url: string | null;
  /** page officielle à ouvrir dans le navigateur pour l'import guidé */
  sourceUrl?: string;
  fileName: string;
  format: 'sf2' | 'sf3' | 'sfz' | 'zip' | 'midi' | 'ir';
  /** taille du téléchargement (zip/fichier), octets */
  sizeBytes: number;
  sizeApprox: boolean;
  /** taille installée sur l'appareil si différente du téléchargement */
  installedBytes?: number;
  licence: string;
  attribution: string;
  source: string;
  description: string;
  /** jouable par les agents dès l'installation */
  playableNow: boolean;
  blockedReason?: string;
  /**
   * Source de téléchargement automatique fichier par fichier depuis
   * le dépôt GitHub officiel (CORS-ok via raw.githubusercontent.com).
   * ref = branche SFZ officielle ou commit épinglé.
   */
  autoGithub?: { repo: string; ref: string };
}

const AUTO_GITHUB =
  'Téléchargement automatique fichier par fichier depuis le dépôt GitHub officiel (raw.githubusercontent.com, CORS-ok) : le zip de release n’est pas fetchable, mais chaque .sfz/.wav l’est, avec reprise par fichier. Import guidé du zip toujours possible en secours.';

export const CONTENT_PACKS: ContentPack[] = [
  {
    id: 'musescore-general-sf3',
    name: 'MuseScore General (orchestre + kits GM)',
    tier: 'essentiel',
    url: 'https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/MuseScore_General.sf3',
    fileName: 'MuseScore_General.sf3',
    format: 'sf3',
    sizeBytes: 38_000_000,
    sizeApprox: true,
    licence: 'MIT',
    attribution: 'MuseScore General SoundFont — licence MIT, notice conservée',
    source: 'ftp.osuosl.org (miroir officiel MuseScore)',
    description: '128 instruments General MIDI enregistrés + kits de batterie. Les agents choisissent dedans dès l’installation.',
    playableNow: true,
  },
  {
    // Piano d'abord : c'est la famille la plus exposée au « faux
    // instrument ». Le SF2 FreePats n'a pas de source CORS fiable, mais
    // le même piano (Yamaha C5, 16 couches de vélocité) vit en SFZ+FLAC
    // dans le dépôt sfzinstruments officiel : fichier par fichier via
    // raw.githubusercontent.com (CORS-ok), commit épinglé vérifié le
    // 2026-12-17. Licence CC BY 3.0 (README du dépôt), attribution
    // conservée ci-dessous et dans le manifeste installé.
    id: 'salamander-grand-piano',
    name: 'Salamander Grand Piano (Yamaha C5 enregistré, 16 vélocités)',
    tier: 'monde',
    url: null,
    sourceUrl: 'https://github.com/sfzinstruments/SalamanderGrandPiano',
    fileName: 'SalamanderGrandPiano.zip',
    format: 'sfz',
    // ~707 Mio de FLAC 48 kHz/24 bits (FreePats/sfzinstruments)
    sizeBytes: 707 * 1024 * 1024,
    sizeApprox: true,
    installedBytes: 707 * 1024 * 1024,
    licence: 'CC BY 3.0',
    attribution: 'Alexander Holm — Salamander Grand Piano V3, CC BY 3.0 (mapping SFZ : kinwie, sfzinstruments)',
    source: 'github.com/sfzinstruments/SalamanderGrandPiano (commit épinglé, automatique fichier par fichier)',
    autoGithub: { repo: 'sfzinstruments/SalamanderGrandPiano', ref: '3382bf9496bba2486f5ab0de55a264d1dfc38404' },
    description: 'Vrai piano à queue multisample (tierces mineures, 16 couches de vélocité, releases de résonance/martelets exclus de l’attaque par le lecteur). Téléchargé automatiquement avant les gros packs : le piano enregistré remplace la synthèse dès ~700 Mo, sans attendre les ~6 Go de VCSL.',
    playableNow: true,
    blockedReason: AUTO_GITHUB,
  },
  {
    id: 'vsco2-ce',
    name: 'VSCO 2 Community Edition 1.1.0 (orchestre CC0)',
    tier: 'complet',
    url: null,
    sourceUrl: 'https://versilian-studios.com',
    fileName: 'VSCO2-CE.zip',
    format: 'sfz',
    sizeBytes: 2_500_000_000,
    sizeApprox: true,
    installedBytes: 3_000_000_000,
    licence: 'CC0',
    attribution: 'Versilian Studios — VSCO 2 CE, CC0',
    source: 'github.com/sgossner/VSCO-2-CE branche SFZ (automatique) / versilian-studios.com',
    autoGithub: { repo: 'sgossner/VSCO-2-CE', ref: 'SFZ' },
    description: 'Orchestre complet CC0 (~2,5 Go de zip, ~3 Go installé, SFZ+WAV). Lecteur SFZ réel : cordes, cuivres, bois enregistrés, articulations sustain par défaut pour les agents.',
    playableNow: true,
    blockedReason: AUTO_GITHUB,
  },
  {
    id: 'vcsl',
    name: 'VCSL (instruments du monde CC0)',
    tier: 'complet',
    url: null,
    sourceUrl: 'https://github.com/sgossner/VCSL',
    fileName: 'VCSL.zip',
    format: 'sfz',
    // 5 875 Mio annoncés par la source
    sizeBytes: 5_875 * 1024 * 1024,
    sizeApprox: true,
    installedBytes: 5_875 * 1024 * 1024,
    licence: 'CC0',
    attribution: 'Versilian Studios — VCSL, CC0 (inclut l’essentiel de VSCO2 : ne pas additionner les deux)',
    source: 'github.com/sgossner/VCSL branche sfz (automatique fichier par fichier)',
    autoGithub: { repo: 'sgossner/VCSL', ref: 'sfz' },
    description: 'Instruments du monde et percussions CC0 (~5 875 Mio, SFZ+WAV). Inclut l’essentiel de VSCO2 : VCSL seul suffit, VSCO2 n’est pas retéléchargé. Arrive après le cœur de beat (piano/kit/basses/guitare) : ses ~6 Go ne doivent pas retarder ce qui corrige le plus le « faux ».',
    playableNow: true,
    blockedReason: AUTO_GITHUB,
  },
  {
    id: 'big-rusty-drums',
    name: 'Karoryfer Big Rusty Drums v1.100 (kit CC0)',
    tier: 'monde',
    url: null,
    sourceUrl: 'https://karoryfer.com',
    fileName: 'big-rusty-drums.zip',
    format: 'sfz',
    sizeBytes: 619_600_370,
    sizeApprox: false,
    licence: 'CC0',
    attribution: 'Karoryfer Samples — Big Rusty Drums v1.100, CC0 (release ≥ 2022-11-04)',
    source: 'github.com/sfzinstruments/karoryfer.big-rusty-drums (commit épinglé, automatique) / karoryfer.com',
    autoGithub: { repo: 'sfzinstruments/karoryfer.big-rusty-drums', ref: 'f07ce00df34a46b6b08375be56fe116cf15782bc' },
    description: 'Kit de batterie enregistré CC0, round-robin et couches de vélocité réels. Version épinglée : seules les releases Karoryfer à partir du 2022-11-04 sont CC0.',
    playableNow: true,
    blockedReason: AUTO_GITHUB,
  },
  {
    id: 'karoryfer-kits',
    name: 'Karoryfer (autres batteries/basses CC0, releases ≥ 2022-11-04)',
    tier: 'complet',
    url: null,
    sourceUrl: 'https://karoryfer.com',
    fileName: 'karoryfer.zip',
    format: 'sfz',
    // reste des kits après le cœur compté en Monde (approché)
    sizeBytes: 3_200_000_000,
    sizeApprox: true,
    installedBytes: 3_200_000_000,
    licence: 'CC0',
    attribution: 'Karoryfer Samples — CC0 (releases à partir du 2022-11-04 uniquement)',
    source: 'github.com/sfzinstruments (kits Karoryfer CC0, automatique kit par kit) / karoryfer.com',
    description: 'Kits et basses enregistrés CC0 (Swirly Drums, Frankensnare, Meatbass, Growlybass, Shinyguitar, Black and Blue Basses…), téléchargés automatiquement kit par kit depuis leurs dépôts sfzinstruments officiels. Ils s’additionnent dans la banque des agents.',
    playableNow: true,
    blockedReason: AUTO_GITHUB,
  },
  {
    id: 'groove-midi',
    name: 'Groove MIDI Dataset (patterns batterie CC BY 4.0)',
    tier: 'essentiel',
    url: null,
    fileName: 'groove-midi.zip',
    format: 'midi',
    sizeBytes: 3_110_000,
    sizeApprox: false,
    licence: 'CC BY 4.0',
    attribution: 'Google Magenta — Groove MIDI Dataset, CC BY 4.0',
    source: 'magenta.tensorflow.org/datasets/groove',
    description: 'Patterns de batterie humains en MIDI (CC BY 4.0) : corpus libre des agents — caractéristiques générales de groove (densité, micro-timing, vélocités) extraites sans copier les patterns, attribution conservée.',
    playableNow: false,
    blockedReason: 'Archive officielle à importer (pas de source CORS vérifiée pour le zip) ; extraction de caractéristiques branchée, quarantaine licence avant usage.',
  },
];

export const TIER_LABELS: Record<PackTier, { label: string; note: string }> = {
  essentiel: { label: 'Essentiel', note: 'Téléchargé automatiquement à l’ouverture : MuseScore General SF3 (~38 Mo, toutes les familles GM enregistrées) + modèle e5. Le son enregistré remplace déjà la synthèse partout où un programme GM existe.' },
  monde: { label: 'Monde', note: 'Cœur de beat enregistré, dans l’ordre qui corrige le plus le « faux » : piano Salamander (~707 Mio), kit Big Rusty, basses Meatbass/Growlybass, guitare Shinyguitar (CC0/CC-BY, automatique fichier par fichier). ~2,3 Go : les familles les plus exposées arrivent avant les gros packs.' },
  complet: { label: 'Complet', note: 'Monde + kits supplémentaires Karoryfer + VCSL (~5 875 Mio, cordes/vents/instruments du monde CC0, inclut l’essentiel de VSCO2 — pas de double comptage). ~12 Go : ton 1 To a la place.' },
};

function installedOf(pack: ContentPack): number {
  return pack.installedBytes ?? pack.sizeBytes;
}

/**
 * Taille installée cumulée d'un palier, sans double comptage :
 * VCSL inclut l'essentiel de VSCO2 (le plus gros des deux, pas la
 * somme). Les kits/basses/guitare du cœur (Meatbass ~244 Mo,
 * Growlybass ~160 Mo, Shinyguitar ~439 Mo décompressé) vivent dans
 * auto.ts (KARORYFER_AUTO_KITS) : leur somme approchée est comptée
 * ici pour que les paliers affichés restent honnêtes.
 */
export const CORE_KIT_BYTES = 843_000_000;

export function tierBytes(tier: PackTier): number {
  const byId = (id: string) => CONTENT_PACKS.find((p) => p.id === id)!;
  const essentiel = installedOf(byId('musescore-general-sf3'));
  const monde = essentiel
    + installedOf(byId('salamander-grand-piano'))
    + installedOf(byId('big-rusty-drums'))
    + CORE_KIT_BYTES;
  if (tier === 'essentiel') return essentiel;
  if (tier === 'monde') return monde;
  return monde
    + Math.max(installedOf(byId('vsco2-ce')), installedOf(byId('vcsl')))
    + installedOf(byId('karoryfer-kits'));
}

// État installé : dérivé de banks.list() (manifestes OPFS pour les
// packs SFZ, BankInfo.packId pour les SF2/SF3), jamais d'un marqueur
// localStorage qui désynchronise quand une banque est retirée.
