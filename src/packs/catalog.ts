// Catalogue de packs de contenu installables depuis l'app.
// Socle léger + contenu sur l'appareil (1 To) : licences libres
// vérifiées, tailles annoncées honnêtes, provenance affichée.
//
// Le lecteur SFZ est réel (src/audio/sfz.ts + src/packs/install.ts) :
// VSCO2 CE, VCSL et Karoryfer sont jouables par les agents dès
// l'installation. Reste le mur CORS : leurs zips hébergés sur GitHub
// ne sont pas fetchables depuis l'app (aucun en-tête CORS, et pas de
// proxy tiers). Chemin honnête : téléchargement depuis la source
// officielle dans le navigateur, puis import du zip/dossier en 1 tap
// ici. Un téléchargement par instrument via raw.githubusercontent.com
// (CORS OK) exigerait de cataloguer des milliers de fichiers par pack
// sans manifeste officiel épinglé : non fait, dit plutôt que bricolé.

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
}

const CORS_GUIDED =
  'Téléchargement direct impossible depuis l’app : la source (GitHub) n’envoie pas les en-têtes CORS et on ne passe pas par un proxy tiers. Télécharge le zip depuis la source officielle dans ton navigateur, puis importe-le ici en 1 tap — installation et lecture SFZ sont réelles.';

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
    id: 'salamander-sf2',
    name: 'Salamander Grand Piano (Yamaha C5 enregistré)',
    tier: 'essentiel',
    url: null,
    fileName: 'SalamanderGrandPiano.sf2',
    format: 'sf2',
    sizeBytes: 296_000_000,
    sizeApprox: true,
    licence: 'CC BY 3.0',
    attribution: 'Alexander Holm — Salamander Grand Piano, CC BY 3.0',
    source: 'freepats.zenvoid.org (téléchargement manuel puis import guidé)',
    description: 'Vrai piano à queue multisample. Lien direct non garanti en CORS : télécharge depuis la source officielle, puis importe le .sf2 ici en 1 tap.',
    playableNow: true,
    blockedReason: 'Pas de lien direct fiable depuis l’app : import guidé depuis la source officielle.',
  },
  {
    id: 'vsco2-ce',
    name: 'VSCO 2 Community Edition 1.1.0 (orchestre CC0)',
    tier: 'monde',
    url: null,
    sourceUrl: 'https://versilian-studios.com',
    fileName: 'VSCO2-CE.zip',
    format: 'sfz',
    sizeBytes: 2_500_000_000,
    sizeApprox: true,
    installedBytes: 3_000_000_000,
    licence: 'CC0',
    attribution: 'Versilian Studios — VSCO 2 CE, CC0',
    source: 'versilian-studios.com (zip GitHub non fetchable en CORS)',
    description: 'Orchestre complet CC0 (~2,5 Go de zip, ~3 Go installé, SFZ+WAV). Lecteur SFZ réel : cordes, cuivres, bois enregistrés, articulations sustain par défaut pour les agents.',
    playableNow: true,
    blockedReason: CORS_GUIDED,
  },
  {
    id: 'vcsl',
    name: 'VCSL (instruments du monde CC0)',
    tier: 'monde',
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
    source: 'github.com/sgossner/VCSL (zip non fetchable en CORS)',
    description: 'Instruments du monde et percussions CC0 (~5 875 Mio, SFZ+WAV). Inclut l’essentiel de VSCO2 : installer VCSL seul suffit pour le palier Monde.',
    playableNow: true,
    blockedReason: CORS_GUIDED,
  },
  {
    id: 'big-rusty-drums',
    name: 'Karoryfer Big Rusty Drums v1.100 (kit CC0)',
    tier: 'complet',
    url: null,
    sourceUrl: 'https://karoryfer.com',
    fileName: 'big-rusty-drums.zip',
    format: 'sfz',
    sizeBytes: 619_600_370,
    sizeApprox: false,
    licence: 'CC0',
    attribution: 'Karoryfer Samples — Big Rusty Drums v1.100, CC0 (release ≥ 2022-11-04)',
    source: 'karoryfer.com (release v1.100 épinglée, zip 619 600 370 octets, non fetchable en CORS)',
    description: 'Kit de batterie enregistré CC0, round-robin et couches de vélocité réels. Version épinglée : seules les releases Karoryfer à partir du 2022-11-04 sont CC0.',
    playableNow: true,
    blockedReason: CORS_GUIDED,
  },
  {
    id: 'karoryfer-kits',
    name: 'Karoryfer (autres batteries/basses CC0, releases ≥ 2022-11-04)',
    tier: 'complet',
    url: null,
    sourceUrl: 'https://karoryfer.com',
    fileName: 'karoryfer.zip',
    format: 'sfz',
    sizeBytes: 4_000_000_000,
    sizeApprox: true,
    installedBytes: 4_000_000_000,
    licence: 'CC0',
    attribution: 'Karoryfer Samples — CC0 (releases à partir du 2022-11-04 uniquement)',
    source: 'karoryfer.com (zips non fetchables en CORS)',
    description: 'Kits et basses enregistrés CC0, à choisir kit par kit (plusieurs Go selon sélection, SFZ). Importe chaque zip ici : ils s’additionnent dans la banque des agents.',
    playableNow: true,
    blockedReason: CORS_GUIDED,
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
    description: 'Patterns de batterie humains en MIDI (3,1 Mo). Import MIDI projet déjà réel ; indexation par style à brancher.',
    playableNow: false,
    blockedReason: 'Indexation des patterns par style non branchée aux agents.',
  },
];

export const TIER_LABELS: Record<PackTier, { label: string; note: string }> = {
  essentiel: { label: 'Essentiel', note: 'Jouable tout de suite par les agents (SF3 en 1 tap, piano en import guidé).' },
  monde: { label: 'Monde', note: 'VCSL seul (~6,2 Go installé, il inclut l’essentiel de VSCO2 — pas de double comptage) ou VSCO2 CE (~3 Go). Import guidé du zip, lecture SFZ réelle.' },
  complet: { label: 'Complet', note: 'Monde + kits/basses Karoryfer CC0 : ~11 Go avec une sélection Karoryfer de ~4 Go, jusqu’à ~17 Go si tu importes tous les kits. Ton 1 To a la place.' },
};

function installedOf(pack: ContentPack): number {
  return pack.installedBytes ?? pack.sizeBytes;
}

/**
 * Taille installée cumulée d'un palier, sans double comptage :
 * VCSL inclut l'essentiel de VSCO2, le palier Monde compte donc le
 * plus gros des deux, pas leur somme.
 */
export function tierBytes(tier: PackTier): number {
  const byId = (id: string) => CONTENT_PACKS.find((p) => p.id === id)!;
  const essentiel = installedOf(byId('musescore-general-sf3')) + installedOf(byId('salamander-sf2'));
  const monde = essentiel + Math.max(installedOf(byId('vsco2-ce')), installedOf(byId('vcsl')));
  if (tier === 'essentiel') return essentiel;
  if (tier === 'monde') return monde;
  return monde + installedOf(byId('big-rusty-drums')) + installedOf(byId('karoryfer-kits'));
}

// État installé : dérivé de banks.list() (manifestes OPFS pour les
// packs SFZ, BankInfo.packId pour les SF2/SF3), jamais d'un marqueur
// localStorage qui désynchronise quand une banque est retirée.
