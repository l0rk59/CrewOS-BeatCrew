// Catalogue de packs de contenu téléchargeables depuis l'app.
// Socle léger + contenu sur l'appareil (1 To) : licences libres
// vérifiées, tailles annoncées honnêtes, provenance affichée.
// Un pack n'est proposé en 1 tap que si son format est réellement
// jouable par l'app aujourd'hui (SF2/SF3). Les grosses bibliothèques
// SFZ (VSCO2/VCSL/Karoryfer) sont cataloguées comme paliers à venir :
// l'app ne lit pas encore le SFZ, le dire plutôt que vendre du vide.

export type PackTier = 'essentiel' | 'monde' | 'complet';

export interface ContentPack {
  id: string;
  name: string;
  tier: PackTier;
  /** URL de téléchargement direct, ou null si import guidé seulement */
  url: string | null;
  fileName: string;
  format: 'sf2' | 'sf3' | 'sfz' | 'zip' | 'midi' | 'ir';
  /** taille de téléchargement annoncée, octets (approx. si ~) */
  sizeBytes: number;
  sizeApprox: boolean;
  licence: string;
  attribution: string;
  source: string;
  description: string;
  /** jouable par les agents dès l'installation, aujourd'hui */
  playableNow: boolean;
  blockedReason?: string;
}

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
    name: 'VSCO 2 Community Edition (orchestre CC0)',
    tier: 'monde',
    url: null,
    fileName: 'VSCO2-CE.zip',
    format: 'sfz',
    sizeBytes: 3_000_000_000,
    sizeApprox: true,
    licence: 'CC0',
    attribution: 'Versilian Studios — VSCO 2 CE, CC0',
    source: 'versilian-studios.com',
    description: 'Orchestre complet CC0 (~3 Go, SFZ+WAV). Attend le lecteur SFZ de l’app : catalogué, pas encore jouable.',
    playableNow: false,
    blockedReason: 'Format SFZ non lu par l’app aujourd’hui (chantier lecteur SFZ).',
  },
  {
    id: 'vcsl',
    name: 'VCSL (instruments du monde CC0)',
    tier: 'monde',
    url: null,
    fileName: 'VCSL.zip',
    format: 'sfz',
    sizeBytes: 5_875_000_000,
    sizeApprox: true,
    licence: 'CC0',
    attribution: 'Versilian Studios — VCSL, CC0 (inclut l’essentiel de VSCO2, ne pas additionner)',
    source: 'github.com/sgossner/VCSL',
    description: 'Instruments du monde et percussions CC0 (~5,9 Go, SFZ+WAV). Attend le lecteur SFZ.',
    playableNow: false,
    blockedReason: 'Format SFZ non lu par l’app aujourd’hui (chantier lecteur SFZ).',
  },
  {
    id: 'karoryfer-kits',
    name: 'Karoryfer (batteries/basses CC0, releases ≥ 2022-11-04)',
    tier: 'complet',
    url: null,
    fileName: 'karoryfer.zip',
    format: 'sfz',
    sizeBytes: 4_000_000_000,
    sizeApprox: true,
    licence: 'CC0',
    attribution: 'Karoryfer Samples — CC0 (releases à partir du 2022-11-04 uniquement)',
    source: 'karoryfer.com',
    description: 'Kits et basses enregistrés CC0 (plusieurs Go selon sélection, SFZ). Attend le lecteur SFZ.',
    playableNow: false,
    blockedReason: 'Format SFZ non lu par l’app aujourd’hui (chantier lecteur SFZ).',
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
  essentiel: { label: 'Essentiel', note: 'Jouable tout de suite par les agents (SF2/SF3).' },
  monde: { label: 'Monde', note: 'Orchestre + instruments du monde CC0 — attend le lecteur SFZ.' },
  complet: { label: 'Complet', note: 'Le maximum libre vérifié (~17 Go instruments) — attend le lecteur SFZ.' },
};

export function tierBytes(tier: PackTier): number {
  return CONTENT_PACKS.filter((p) => p.tier === tier).reduce((a, p) => a + p.sizeBytes, 0);
}

const INSTALLED_KEY = 'crewos-beatcrew:packs-installed';

export function loadInstalledPacks(): Record<string, { at: number; bankId?: string; sizeBytes: number }> {
  try {
    const raw = localStorage.getItem(INSTALLED_KEY);
    return raw ? (JSON.parse(raw) as Record<string, { at: number; bankId?: string; sizeBytes: number }>) : {};
  } catch {
    return {};
  }
}

export function markPackInstalled(id: string, info: { bankId?: string; sizeBytes: number }): void {
  try {
    const all = loadInstalledPacks();
    all[id] = { at: Date.now(), ...info };
    localStorage.setItem(INSTALLED_KEY, JSON.stringify(all));
  } catch {
    // stockage plein : la banque reste installée, seul le marqueur manque
  }
}

export function markPackRemoved(id: string): void {
  try {
    const all = loadInstalledPacks();
    delete all[id];
    localStorage.setItem(INSTALLED_KEY, JSON.stringify(all));
  } catch {
    /* idem */
  }
}
