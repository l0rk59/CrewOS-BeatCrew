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
  autoGithub?: {
    repo: string;
    ref: string;
    /**
     * Sous-ensemble du dépôt (préfixes de chemins) : ne télécharger que
     * ces dossiers/fichiers (+ licence), pas tout le dépôt. Sert à
     * faire arriver tôt les familles les plus « clones » d'un gros
     * pack (lames VCSL) sans attendre ses ~6 Go ; le pack complet
     * reste planifié ensuite et écrase/complète sans doublon de
     * contenu utile (mêmes presets, verrous manuels préservés).
     */
    pathPrefixes?: string[];
  };
  /**
   * Instrument connu du pack (catalogue vérifié) : programme GM à
   * appliquer aux presets dont le nom ne dit rien (« 1-solo-mono.sfz »
   * du Bear Sax, « emily_clean.sfz »…). Sans lui, ces presets tombaient
   * en programme inconnu à faible confiance et les agents ne les
   * choisissaient jamais : l'enregistré restait inatteignable (lot inst2).
   */
  gmHint?: { program: number; bank?: number; label: string };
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
    // taille réelle vérifiée (lot inst5) : 39 900 972 o, MIT
    sizeBytes: 39_900_972,
    sizeApprox: false,
    licence: 'MIT',
    attribution: 'MuseScore General SoundFont — licence MIT, notice conservée',
    source: 'ftp.osuosl.org (miroir officiel MuseScore)',
    description: '128 instruments General MIDI enregistrés + kits de batterie. Les agents choisissent dedans dès l’installation.',
    playableNow: true,
  },
  {
    // E-pianos enregistrés réels, petits (~19 Mo) : la famille
    // epiano/wurli modélisée restait la plus « clone » (répétitions
    // corrélées 0,956 avant lot inst3). Wurlitzer EP200, Yamaha CP80
    // et Hohner Pianet T échantillonnés par Greg Sullivan, mapping SFZ
    // kinwie. LICENSE du dépôt relue le 2026-12-18 : CC BY 3.0
    // (attribution conservée ci-dessous et dans le manifeste).
    // Commit épinglé = tête du dépôt (2020-08-23).
    id: 'greg-sullivan-epianos',
    name: 'Greg Sullivan E-Pianos (Wurlitzer EP200, CP80, Pianet T enregistrés)',
    tier: 'essentiel',
    url: null,
    sourceUrl: 'https://github.com/sfzinstruments/GregSullivan.E-Pianos',
    fileName: 'GregSullivan.E-Pianos.zip',
    format: 'sfz',
    sizeBytes: 19_000_000,
    sizeApprox: true,
    licence: 'CC BY 3.0',
    attribution: 'Greg Sullivan — E-Pianos (Wurlitzer EP200, Yamaha CP80, Hohner Pianet T), CC BY 3.0 (mapping SFZ : kinwie, sfzinstruments)',
    source: 'github.com/sfzinstruments/GregSullivan.E-Pianos (commit épinglé, automatique fichier par fichier)',
    autoGithub: { repo: 'sfzinstruments/GregSullivan.E-Pianos', ref: '8c3e581acda3594b553948ff0222d4f84a698376' },
    description: 'Vrais pianos électriques enregistrés (~19 Mo, couches de vélocité) : ils arrivent juste après le SF3, avant les gros packs — le meilleur rapport anti-« faux » par Mo du catalogue avec le steelpan ci-dessous.',
    playableNow: true,
    blockedReason: AUTO_GITHUB,
    gmHint: { program: 5, label: 'piano électrique Greg Sullivan' },
  },
  {
    // Steelpan enregistré réel (~39 Mo, 5 couches de vélocité, pan
    // ténor en do fait main à Trinidad, échantillonné par Jeff
    // Learman). LICENSE relue le 2026-12-18 : Unlicense (domaine
    // public). Commit épinglé = tête du dépôt ce jour-là.
    id: 'jlearman-steeldrum',
    name: 'jSteelDrum (steelpan de Trinidad enregistré, domaine public)',
    tier: 'essentiel',
    url: null,
    sourceUrl: 'https://github.com/jlearman/jlearman.SteelDrum',
    fileName: 'jlearman.SteelDrum.zip',
    format: 'sfz',
    sizeBytes: 39_000_000,
    sizeApprox: true,
    licence: 'Unlicense (domaine public)',
    attribution: 'Jeff Learman — jSteelDrum, Unlicense (domaine public)',
    source: 'github.com/jlearman/jlearman.SteelDrum (commit épinglé, automatique fichier par fichier)',
    autoGithub: { repo: 'jlearman/jlearman.SteelDrum', ref: 'c3647b5bf764a3f8230176e5233432db461a42bf' },
    description: 'Vrai steelpan enregistré (~39 Mo, 5 couches de vélocité) : remplace le modèle steelpan dès le palier Essentiel, sans attendre VCSL.',
    playableNow: true,
    blockedReason: AUTO_GITHUB,
    gmHint: { program: 114, label: 'steelpan jSteelDrum' },
  },
  {
    // Lames/lamelles enregistrées VCSL (lot inst-suite) : marimba,
    // xylophone (3 maillets), kalimbas Kenya/Tanzania et balafon
    // (3 maillets) sont les familles modélisées les plus « clones »
    // en répétition (corrélations > 0,91 mesurées inst3) — mais dans
    // VCSL complet elles n'arrivaient qu'en dernier, après ~6 Go.
    // Même dépôt officiel, même commit épinglé et même licence CC0
    // que le pack vcsl ci-dessous (LICENSE CC0 1.0 relue à la source
    // le 2026-12-18, arbre vérifié au même commit : chemins
    // Idiophones/Struck Idiophones/{Marimba,Balafon,Xylophone} et
    // Idiophones/Plucked Idiophones/Kalimba présents), filtré aux
    // seuls dossiers de ces 4 familles : ~120 Mo estimés d'après les
    // tailles d'arbre (marimba ~33 Mo, kalimbas ~44 Mo, xylophone
    // ~26 Mo, balafon ~11 Mo), téléchargés en Essentiel, avant le
    // piano. Le VCSL complet reste planifié en Complet ; il
    // retéléchargera ces fichiers dans son lot (cache de reprise
    // supprimé après installation), verrous manuels préservés.
    id: 'vcsl-lames',
    name: 'VCSL Lames (marimba, kalimba, xylophone, balafon enregistrés CC0)',
    tier: 'essentiel',
    url: null,
    sourceUrl: 'https://github.com/sgossner/VCSL',
    fileName: 'VCSL-lames.zip',
    format: 'sfz',
    sizeBytes: 120_000_000,
    sizeApprox: true,
    installedBytes: 120_000_000,
    licence: 'CC0',
    attribution: 'Versilian Studios — VCSL (sous-ensemble lames/lamelles), CC0',
    source: 'github.com/sgossner/VCSL (commit épinglé, automatique fichier par fichier, dossiers lames uniquement)',
    autoGithub: {
      repo: 'sgossner/VCSL',
      ref: 'dfcf4a4918771eee884b96ad4493de82ef84daf6',
      pathPrefixes: [
        'Idiophones/Struck Idiophones/Marimba',
        'Idiophones/Struck Idiophones/Balafon',
        'Idiophones/Struck Idiophones/Xylophone',
        'Idiophones/Plucked Idiophones/Kalimba',
      ],
    },
    description: 'Vraies lames/lamelles enregistrées CC0 (~120 Mo) : marimba (3 couches), xylophone et balafon (maillets doux/moyen/dur), kalimbas Kenya et Tanzania (round-robin). Elles remplacent la synthèse marimba/kalimba/xylophone/balafon dès l’Essentiel, sans attendre les ~6 Go de VCSL complet.',
    playableNow: true,
    blockedReason: AUTO_GITHUB,
  },
  {
    // Guitare nylon enregistrée réelle, minuscule (~5,4 Mo) : la
    // famille nylon modélisée sautait en niveau entre prises et
    // restait sans enregistré avant Shinyguitar (archtop acier,
    // palier Monde). FreePats Spanish Classical Guitar v2019-06-18,
    // CC0 : LICENSE (texte CC0 1.0) et README relus à la source le
    // 2026-12-18, commit épinglé = tête du dépôt (2022-07-23),
    // 48 samples FLAC, 1 couche de vélocité, conditions
    // d'enregistrement « far from ideal » dites par l'auteur —
    // honnête : un vrai nylon imparfait, pas un multisample pro.
    id: 'freepats-spanish-nylon',
    name: 'FreePats Spanish Classical Guitar (nylon enregistré CC0)',
    tier: 'essentiel',
    url: null,
    sourceUrl: 'https://github.com/freepats/spanish-classical-guitar',
    fileName: 'spanish-classical-guitar.zip',
    format: 'sfz',
    sizeBytes: 5_373_338,
    sizeApprox: false,
    licence: 'CC0',
    attribution: 'FreePats — Spanish Classical Guitar (Roberto), CC0',
    source: 'github.com/freepats/spanish-classical-guitar (commit épinglé, automatique fichier par fichier)',
    autoGithub: { repo: 'freepats/spanish-classical-guitar', ref: '6f4eb1b092acc88f5448cea1a0001bd07b971af8' },
    description: 'Vraie guitare classique nylon enregistrée CC0 (~5,4 Mo, 48 notes, 1 couche) : elle arrive en Essentiel, avant les e-pianos — le meilleur rapport anti-« faux » par Mo du catalogue. Enregistrement imparfait assumé par FreePats.',
    playableNow: true,
    blockedReason: AUTO_GITHUB,
    gmHint: { program: 24, label: 'guitare nylon Spanish Classical' },
  },
  {
    // Piano droit enregistré réel, petit (~33 Mo) : la famille piano
    // modélisée était la plus clone du catalogue (0,66 de corrélation
    // entre prises avant lot inst7) et le Salamander (~707 Mio)
    // n'arrive qu'en Monde — avant lui, seul le piano SF3 couvrait.
    // FreePats Upright Piano KW v2022-02-21 : Kawai droit enregistré
    // au Zoom H1 dans un salon, 2 couches de vélocité, tessiture
    // 21-108, boucles graves. LICENSE CC0 1.0 et README relus à la
    // source le 2026-12-18 au commit épinglé (tête du dépôt),
    // taille mesurée à l'arbre GitHub filtré : 32 878 894 o.
    // Honnête : un vrai piano droit de salon, pas un queue de studio.
    id: 'freepats-upright-piano-kw',
    name: 'FreePats Upright Piano KW (piano droit Kawai enregistré CC0)',
    tier: 'essentiel',
    url: null,
    sourceUrl: 'https://github.com/freepats/upright-piano-KW',
    fileName: 'upright-piano-KW.zip',
    format: 'sfz',
    sizeBytes: 32_878_894,
    sizeApprox: false,
    licence: 'CC0',
    attribution: 'FreePats — Upright Piano KW (Gonzalo & Roberto), CC0',
    source: 'github.com/freepats/upright-piano-KW (commit épinglé, automatique fichier par fichier)',
    autoGithub: { repo: 'freepats/upright-piano-KW', ref: '570f6c60ed2eff67accad3b85d5b452e57a3ad28' },
    description: 'Vrai piano droit Kawai enregistré CC0 (~33 Mo, 2 couches de vélocité, tessiture complète) : il couvre la famille piano dès l’Essentiel, avant le Salamander du palier Monde. Enregistrement de salon assumé.',
    playableNow: true,
    blockedReason: AUTO_GITHUB,
  },
  {
    // Accordéon bouton enregistré réel, minuscule (~4,5 Mo) :
    // FreePats Button Accordion HN v2024-03-21, Hohner enregistré
    // par Jeff Stauffer, 1 couche, boucles + bruits de relâchement,
    // tessiture étirée 0-127. LICENSE CC0 1.0 et README relus à la
    // source le 2026-12-18 au commit épinglé, taille mesurée à
    // l'arbre filtré : 4 470 533 o.
    id: 'freepats-button-accordion-hn',
    name: 'FreePats Button Accordion HN (accordéon Hohner enregistré CC0)',
    tier: 'essentiel',
    url: null,
    sourceUrl: 'https://github.com/freepats/button-accordion-HN',
    fileName: 'button-accordion-HN.zip',
    format: 'sfz',
    sizeBytes: 4_470_533,
    sizeApprox: false,
    licence: 'CC0',
    attribution: 'FreePats — Button Accordion HN (Jeff Stauffer / michael02022), CC0',
    source: 'github.com/freepats/button-accordion-HN (commit épinglé, automatique fichier par fichier)',
    autoGithub: { repo: 'freepats/button-accordion-HN', ref: 'd70d16456fd99305d1c24c612b205ab38846eb0f' },
    description: 'Vrai accordéon bouton Hohner enregistré CC0 (~4,5 Mo, boucles et relâchements) : quasi gratuit, il arrive en Essentiel juste après la guitare nylon.',
    playableNow: true,
    blockedReason: AUTO_GITHUB,
  },
  {
    // Suite lames VCSL (lot inst4) : mbiras/nyunga, glockenspiel,
    // vibraphone (maillets doux/dur + archet) et tubular bells 1 —
    // familles modélisées clones (mbira 0,79, glockenspiel 0,76,
    // gender/vibraphone/tubular 0,62-0,80 avant geste inst4) qui
    // n'arrivaient qu'avec les ~6 Go de VCSL complet. Pack séparé
    // de vcsl-lames (déjà installé chez qui l'a reçu : un même id
    // élargi ne se retéléchargerait jamais). Même dépôt/commit/
    // licence CC0 que vcsl ; chemins vérifiés à l'arbre épinglé le
    // 2026-12-18, tailles de dossiers mesurées à la source :
    // mbiras+nyunga ~83 Mo, glockenspiel ~17 Mo, vibraphone
    // ~100 Mo, tubular bells 1 ~66 Mo.
    id: 'vcsl-lames2',
    name: 'VCSL Lames 2 (mbira, glockenspiel, vibraphone, tubular bells CC0)',
    tier: 'essentiel',
    url: null,
    sourceUrl: 'https://github.com/sgossner/VCSL',
    fileName: 'VCSL-lames2.zip',
    format: 'sfz',
    sizeBytes: 266_000_000,
    sizeApprox: true,
    installedBytes: 266_000_000,
    licence: 'CC0',
    attribution: 'Versilian Studios — VCSL (sous-ensemble mbira/glockenspiel/vibraphone/tubular), CC0',
    source: 'github.com/sgossner/VCSL (commit épinglé, automatique fichier par fichier, dossiers ciblés uniquement)',
    autoGithub: {
      repo: 'sgossner/VCSL',
      ref: 'dfcf4a4918771eee884b96ad4493de82ef84daf6',
      pathPrefixes: [
        'Idiophones/Plucked Idiophones/Mbira Mavembe (Gandanga), Zimbabwe, Low G',
        'Idiophones/Plucked Idiophones/Mbira dzaVadzimu Nyamaropa, Zimbabwe, Low B',
        'Idiophones/Plucked Idiophones/Nyunga Nyunga, Mozambique, Low F',
        'Idiophones/Struck Idiophones/Glockenspiel',
        'Idiophones/Struck Idiophones/Vibraphone',
        'Idiophones/Struck Idiophones/Tubular Bells 1',
      ],
    },
    description: 'Vraies mbiras (Mavembe, dzaVadzimu, nyunga nyunga), glockenspiel, vibraphone (maillets doux/dur, archet) et tubular bells enregistrés CC0 (~266 Mo) : ils remplacent la synthèse de ces familles dès l’Essentiel, sans attendre VCSL complet.',
    playableNow: true,
    blockedReason: AUTO_GITHUB,
  },
  {
    // Harpe de concert + clavecin français VCSL (lot inst8) :
    // familles harp/harpsichord modélisées sans enregistré avant
    // VCSL complet (~6 Go). Même dépôt/commit épinglé que vcsl ;
    // licence CC0 relue le 2026-12-18 dans le README au commit
    // épinglé (la branche sfz n'a pas de fichier LICENSE, le README
    // dit « open CC0 ... Creative Commons 0 license » et le
    // téléchargeur le conserve). Chemins et tailles mesurés à
    // l'arbre épinglé : Concert Harp 76 694 972 o + .sfz 6 822 o
    // (tessiture 28+, 2 couches), Harpsichord French sustains
    // 87 750 528 o + releases 9 398 996 o + .sfz 7 789 o (24+).
    // Gong 1 VCSL écarté après lecture de son SFZ : 3 touches non
    // pitchées (60-62), le finder strict l'exclurait en automatique
    // et le lecteur transposerait un gong — 31 Mo pour rien.
    id: 'vcsl-harpe-clavecin',
    name: 'VCSL Harpe et clavecin (harpe de concert, clavecin français CC0)',
    tier: 'essentiel',
    url: null,
    sourceUrl: 'https://github.com/sgossner/VCSL',
    fileName: 'VCSL-harpe-clavecin.zip',
    format: 'sfz',
    sizeBytes: 173_863_203,
    sizeApprox: true,
    installedBytes: 173_863_203,
    licence: 'CC0',
    attribution: 'Versilian Studios — VCSL (harpe de concert, clavecin français), CC0',
    source: 'github.com/sgossner/VCSL (commit épinglé, automatique fichier par fichier, dossiers ciblés uniquement)',
    autoGithub: {
      repo: 'sgossner/VCSL',
      ref: 'dfcf4a4918771eee884b96ad4493de82ef84daf6',
      pathPrefixes: [
        'Chordophones/Composite Chordophones/Concert Harp',
        'Chordophones/Zithers/Harpsichord, French',
      ],
    },
    description: 'Vraie harpe de concert et vrai clavecin français enregistrés CC0 (~174 Mo) : ils remplacent la synthèse harpe/clavecin dès l’Essentiel, sans attendre VCSL complet.',
    playableNow: true,
    blockedReason: AUTO_GITHUB,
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
    // Piano connu du catalogue (lot pcfix) : programme 0 garanti même
    // si le nom du .sfz ne dit pas « piano » — sinon le finder
    // préférait le SF3 et le pack installé ne jouait jamais.
    gmHint: { program: 0, label: 'piano Salamander Grand Piano' },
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
    // commit épinglé le 2026-12-18 (tête de la branche SFZ ce jour-là,
    // LICENSE CC0 relue à la source) : une branche mobile pouvait
    // changer contenu/licence sans qu'on le voie
    autoGithub: { repo: 'sgossner/VSCO-2-CE', ref: '6dd651d55dde97fd4028699be9d4481f26917891' },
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
    // commit épinglé le 2026-12-18 (tête de la branche sfz ce jour-là,
    // LICENSE CC0 1.0 relue à la source)
    autoGithub: { repo: 'sgossner/VCSL', ref: 'dfcf4a4918771eee884b96ad4493de82ef84daf6' },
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
    // Swirly Drums (1 821 419 720 o) et Frankensnare (359 077 429 o)
    // mesurés à l'arbre GitHub épinglé le 2026-12-18 (lot inst6,
    // licences CC0 1.0 relues dans le fichier license de chaque
    // dépôt) ; Black and Blue Basses mesuré le même jour au lot
    // inst7 quand le quota API l'a permis : 1 124 158 166 o gardés
    // par le filtre du téléchargeur (le forfait prudent de 1 Go du
    // lot inst6 sous-estimait de ~124 Mo). Les kits déjà comptés
    // (cœur Monde, compléments mesurés) ne sont pas recomptés ici.
    sizeBytes: 1_821_419_720 + 359_077_429 + 1_124_158_166,
    sizeApprox: false,
    installedBytes: 1_821_419_720 + 359_077_429 + 1_124_158_166,
    licence: 'CC0',
    attribution: 'Karoryfer Samples — CC0 (releases à partir du 2022-11-04 uniquement)',
    source: 'github.com/sfzinstruments (kits Karoryfer CC0, automatique kit par kit) / karoryfer.com',
    description: 'Kits et basses enregistrés CC0 : Swirly Drums (~1,82 Go), Frankensnare (~359 Mo) et Black and Blue Basses (~1,12 Go) mesurés à l’arbre GitHub épinglé. Les autres kits Karoryfer sont comptés séparément, sans double comptage. Téléchargés automatiquement kit par kit depuis leurs dépôts sfzinstruments officiels.',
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
  essentiel: { label: 'Essentiel', note: 'Téléchargé automatiquement à l’ouverture : MuseScore General SF3 (~40 Mo, toutes les familles GM enregistrées), guitare nylon FreePats (~5 Mo, CC0), accordéon Hohner FreePats (~4,5 Mo, CC0), piano droit Kawai FreePats (~33 Mo, CC0), e-pianos Greg Sullivan (~19 Mo, Wurlitzer/CP80/Pianet CC BY 3.0), steelpan jSteelDrum (~39 Mo, domaine public), lames VCSL marimba/kalimba/xylophone/balafon (~120 Mo) et mbira/glockenspiel/vibraphone/tubular (~266 Mo, CC0), harpe de concert et clavecin français VCSL (~174 Mo, CC0) + modèle e5. Le son enregistré remplace déjà la synthèse partout où un programme GM existe.' },
  monde: { label: 'Monde', note: 'Cœur de beat enregistré, dans l’ordre qui corrige le plus le « faux » : piano Salamander (~707 Mio), kit Big Rusty, basses Meatbass/Growlybass, guitare Shinyguitar, violoncelle Karoryfer×bigcat, sax Weresax, guitare électrique Emilyguitar (CC0/CC-BY, automatique fichier par fichier, commits épinglés). ~3,4 Go : les familles les plus exposées arrivent avant les gros packs.' },
  complet: { label: 'Complet', note: 'Monde + kits supplémentaires Karoryfer, Bear Sax baryton, Sneakybass, contrebasse Rubner, War Tuba, kit jazz Virtuosity Drums (CC0) + VCSL (~5 875 Mio, cordes/vents/instruments du monde CC0, inclut l’essentiel de VSCO2 — pas de double comptage). ~15 Go : ton 1 To a la place.' },
};

function installedOf(pack: ContentPack): number {
  return pack.installedBytes ?? pack.sizeBytes;
}

/**
 * Taille installée cumulée d'un palier, sans double comptage :
 * VCSL inclut l'essentiel de VSCO2 (le plus gros des deux, pas la
 * somme). Les kits du cœur (Meatbass ~244 Mo, Growlybass ~160 Mo,
 * Shinyguitar ~439 Mo, violoncelle ~142 Mo, Weresax ~203 Mo,
 * Emilyguitar ~126 Mo — trois derniers vérifiés à l'arbre GitHub le
 * 2026-12-17) vivent dans auto.ts (KARORYFER_AUTO_KITS) : leur somme
 * est comptée ici pour que les paliers affichés restent honnêtes.
 */
export const CORE_KIT_BYTES = 1_314_000_000;
/** Compléments Complet vérifiés (Bear Sax, Sneakybass, contrebasse,
 * War Tuba, Virtuosity Drums : tailles d'arbre GitHub 2026-12-17). */
export const COMPLET_KIT_BYTES = 2_457_000_000;

export function tierBytes(tier: PackTier): number {
  const byId = (id: string) => CONTENT_PACKS.find((p) => p.id === id)!;
  const essentiel = installedOf(byId('musescore-general-sf3'))
    + installedOf(byId('freepats-spanish-nylon'))
    + installedOf(byId('freepats-button-accordion-hn'))
    + installedOf(byId('freepats-upright-piano-kw'))
    + installedOf(byId('greg-sullivan-epianos'))
    + installedOf(byId('jlearman-steeldrum'))
    + installedOf(byId('vcsl-lames'))
    + installedOf(byId('vcsl-lames2'))
    + installedOf(byId('vcsl-harpe-clavecin'));
  const monde = essentiel
    + installedOf(byId('salamander-grand-piano'))
    + installedOf(byId('big-rusty-drums'))
    + CORE_KIT_BYTES;
  if (tier === 'essentiel') return essentiel;
  if (tier === 'monde') return monde;
  // les sous-ensembles VCSL de l'Essentiel (lames ~386 Mo, harpe/
  // clavecin ~174 Mo lot inst8) sont dans VCSL complet : soustraits,
  // pas comptés deux fois
  const lames = installedOf(byId('vcsl-lames')) + installedOf(byId('vcsl-lames2'))
    + installedOf(byId('vcsl-harpe-clavecin'));
  return monde
    + Math.max(installedOf(byId('vsco2-ce')), installedOf(byId('vcsl')) - lames)
    + installedOf(byId('karoryfer-kits'))
    + COMPLET_KIT_BYTES;
}

// État installé : dérivé de banks.list() (manifestes OPFS pour les
// packs SFZ, BankInfo.packId pour les SF2/SF3), jamais d'un marqueur
// localStorage qui désynchronise quand une banque est retirée.
