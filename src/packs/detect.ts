// Détection automatique du contenu importé : l'utilisateur choisit
// ce qu'il a téléchargé (zip, dossier, fichiers SFZ+WAV en vrac,
// samples seuls, banque SF2/SF3) et l'app comprend toute seule.
// Zéro formulaire, zéro question : ce qui est ambigu est rangé au
// mieux avec une confiance affichée, jamais refusé pour un nom.
//
// Module pur (noms + premiers octets), testable sans DOM : le routage
// réel (fichiers -> installeurs) vit dans download.ts.

import { guessGmProgramDetailed, parseSfzNote, type SfzRole } from '../audio/sfz';

export type DetectedKind = 'zip' | 'soundfont' | 'sfz' | 'audio' | 'autre';

const AUDIO_RE = /\.(wav|wave|flac|ogg|oga|mp3|aif|aiff|m4a)$/i;

/** Classe un fichier par extension, confirmée par les octets magiques si fournis. */
export function detectKind(name: string, head?: Uint8Array): DetectedKind {
  if (head && head.byteLength >= 4) {
    // PK\x03\x04 (zip), PK\x05\x06 (zip vide), PK\x07\x08 (spanned)
    if (head[0] === 0x50 && head[1] === 0x4b && (head[2] === 3 || head[2] === 5 || head[2] === 7)) return 'zip';
    // RIFF....sfbk = SoundFont ; RIFF....WAVE = audio
    const riff = String.fromCharCode(head[0], head[1], head[2], head[3]) === 'RIFF';
    if (riff && head.byteLength >= 12) {
      const form = String.fromCharCode(head[8], head[9], head[10], head[11]);
      if (form === 'sfbk') return 'soundfont';
      if (form === 'WAVE') return 'audio';
    }
    if (String.fromCharCode(head[0], head[1], head[2], head[3]) === 'fLaC') return 'audio';
  }
  if (/\.zip$/i.test(name)) return 'zip';
  if (/\.sf[23]$/i.test(name)) return 'soundfont';
  if (/\.sfz$/i.test(name)) return 'sfz';
  if (AUDIO_RE.test(name)) return 'audio';
  return 'autre';
}

export interface SelectionPlan {
  /** zips à installer un par un (contenu sniffé à l'ouverture) */
  zips: string[];
  /** banques SF2/SF3 à importer telles quelles */
  soundfonts: string[];
  /** groupe SFZ + samples : un pack */
  sfzGroup: string[] | null;
  /** samples seuls : mapping automatique généré, un pack */
  looseAudio: string[] | null;
  /** fichiers ignorés (licence, image, pdf…) : comptés, pas bloquants */
  ignored: string[];
}

/**
 * Plan d'import d'une sélection de fichiers (noms/chemins relatifs).
 * Un dossier dézippé arrive comme une liste de chemins : même plan.
 */
export function planSelection(paths: string[]): SelectionPlan {
  const plan: SelectionPlan = { zips: [], soundfonts: [], sfzGroup: null, looseAudio: null, ignored: [] };
  const sfz: string[] = [];
  const audio: string[] = [];
  const rest: string[] = [];
  for (const p of paths) {
    const kind = detectKind(p);
    if (kind === 'zip') plan.zips.push(p);
    else if (kind === 'soundfont') plan.soundfonts.push(p);
    else if (kind === 'sfz') sfz.push(p);
    else if (kind === 'audio') audio.push(p);
    else rest.push(p);
  }
  if (sfz.length) {
    // les samples accompagnent les SFZ ; les fichiers annexes
    // (licence, readme) voyagent avec le pack, ils font partie de
    // la provenance
    plan.sfzGroup = [...sfz, ...audio, ...rest];
  } else if (audio.length) {
    plan.looseAudio = audio;
    plan.ignored = rest;
  } else {
    plan.ignored = rest;
  }
  return plan;
}

/* ------------------------------------------------------------------ */
/* Mapping automatique de samples libres (sans fichier SFZ)           */
/* ------------------------------------------------------------------ */

export interface AutoMappedInstrument {
  /** nom du preset généré */
  name: string;
  /** chemin du .sfz généré dans le pack */
  sfzPath: string;
  /** texte SFZ généré, prêt à installer avec les samples */
  sfzText: string;
  bank: number;
  program: number;
  kit: boolean;
  role: SfzRole;
  confidence: number;
  reason: string;
  zones: number;
}

/** Touches batterie GM par nom de sample, du plus spécifique au général. */
const DRUM_KEYS: Array<[RegExp, number, string]> = [
  [/kick|bass.?drum|\bbd\b|grosse.?caisse/, 36, 'kick'],
  [/side.?stick|cross.?stick|rimshot|rim\b/, 37, 'rimshot'],
  [/snare|caisse.?claire|\bsd\b/, 38, 'snare'],
  [/clap/, 39, 'clap'],
  [/hat.*(open|ouvert)|open.?hat/, 46, 'hat ouvert'],
  [/hat|hihat|charley|charleston/, 42, 'hat'],
  [/crash/, 49, 'crash'],
  [/ride/, 51, 'ride'],
  [/china/, 52, 'china'],
  [/splash/, 55, 'splash'],
  [/tom.*(floor|bas|low)|floor.?tom/, 41, 'tom bas'],
  [/tom.*(mid|medium)/, 47, 'tom medium'],
  [/tom.*(high|haut)/, 50, 'tom haut'],
  [/tom/, 45, 'tom'],
  [/cowbell|cloche/, 56, 'cowbell'],
  [/shaker/, 70, 'shaker'],
  [/tambourine|tambourin/, 54, 'tambourin'],
  [/conga.*(low|bas)/, 64, 'conga bas'],
  [/conga/, 63, 'conga'],
  [/bongo.*(low|bas)/, 61, 'bongo bas'],
  [/bongo/, 60, 'bongo'],
  [/djembe.*(bass|bas)/, 36, 'djembé basse'],
  [/djembe/, 38, 'djembé'],
  [/cajon.*(bass|bas)/, 36, 'cajón basse'],
  [/cajon/, 38, 'cajón'],
  [/woodblock|clave/, 76, 'woodblock'],
  [/triangle/, 81, 'triangle'],
  [/guiro/, 73, 'güiro'],
  [/cabasa/, 69, 'cabasa'],
  [/maracas?/, 70, 'maracas'],
  [/surdo/, 36, 'surdo'],
  [/pandeiro/, 54, 'pandeiro'],
  [/tabla.*(na|tin|te)/, 38, 'tabla'],
  [/tabla/, 36, 'tabla basse'],
  [/gong/, 49, 'gong'],
  [/snap|finger/, 39, 'snap'],
];

const VELOCITY_WORDS: Array<[RegExp, number, number]> = [
  // [motif, velLo, velHi]
  [/\bppp\b|pianississimo/, 1, 24],
  [/\bpp\b|pianissimo|very.?soft|tres.?doux/, 1, 40],
  [/\bmp\b|mezzo.?piano|soft|doux/, 33, 72],
  [/\bmf\b|mezzo.?forte|medium|moyen/, 65, 100],
  [/\bff\b|fortissimo|very.?loud|tres.?fort/, 104, 127],
  [/\bf\b|forte|loud|fort|hard/, 88, 127],
  [/\bp\b|piano(?!.*grand)/, 1, 56],
];

interface SampleInfo {
  path: string;
  base: string;
  note: number | null;
  velLo: number;
  velHi: number;
  rr: number;
  drumKey: number | null;
  drumName: string | null;
}

function noteOf(base: string): number | null {
  const s = base.replace(/\.[a-z0-9]+$/i, '');
  // note explicite séparée : _C4, -F#3, « Db5 », _c-1 en fin ou milieu
  const m = /(?:^|[\s_\-.])([A-Ga-g])(#|b)?(-?\d)(?=$|[\s_\-.])/.exec(s);
  if (m) {
    const n = parseSfzNote(`${m[1]}${m[2] ?? ''}${m[3]}`);
    if (n !== null) return n;
  }
  // numéro MIDI explicite : midi60, note_60, key60, n60
  const midi = /(?:midi|note|key|pitch)[\s_-]?(\d{1,3})\b/i.exec(s);
  if (midi) {
    const n = Number(midi[1]);
    if (n >= 0 && n <= 127) return n;
  }
  return null;
}

function velocityOf(base: string): [number, number] {
  const s = base.toLowerCase().replace(/[_-]+/g, ' ');
  // vel80, v80, velocity 80 : centre de couche, largeur déduite plus tard
  const explicit = /\b(?:vel|velocity|v)[\s]?(\d{1,3})\b/.exec(s);
  if (explicit) {
    const c = Math.max(1, Math.min(127, Number(explicit[1])));
    return [Math.max(1, c - 15), Math.min(127, c + 15)];
  }
  // vl1..vl4 / layer1.. : couche ordinale, bornes recalculées par groupe
  const layer = /\b(?:vl|layer|couche)[\s]?(\d)\b/.exec(s);
  if (layer) {
    const idx = Math.max(1, Math.min(8, Number(layer[1])));
    return [idx * 1000, idx * 1000 + 999]; // marqueur ordinal, résolu ensuite
  }
  for (const [re, lo, hi] of VELOCITY_WORDS) if (re.test(s)) return [lo, hi];
  return [1, 127];
}

function rrOf(base: string): number {
  const m = /\brr[\s_-]?(\d{1,2})\b/i.exec(base) ?? /\bround[\s_-]?robin[\s_-]?(\d{1,2})\b/i.exec(base);
  return m ? Math.max(1, Math.min(16, Number(m[1]))) : 1;
}

function analyze(path: string): SampleInfo {
  const base = path.split('/').pop() ?? path;
  const s = base.toLowerCase().replace(/[_-]+/g, ' ');
  let drumKey: number | null = null;
  let drumName: string | null = null;
  for (const [re, key, label] of DRUM_KEYS) {
    if (re.test(s)) {
      drumKey = key;
      drumName = label;
      break;
    }
  }
  const [velLo, velHi] = velocityOf(base);
  return { path, base, note: noteOf(base), velLo, velHi, rr: rrOf(base), drumKey, drumName };
}

/** Résout les marqueurs ordinaux de vélocité (vl1..vlN) en plages égales. */
function resolveVelocityLayers(infos: SampleInfo[]): void {
  const ordinals = [...new Set(infos.filter((i) => i.velLo >= 1000).map((i) => Math.floor(i.velLo / 1000)))].sort((a, b) => a - b);
  if (!ordinals.length) return;
  const n = ordinals.length;
  for (const info of infos) {
    if (info.velLo < 1000) continue;
    const rank = ordinals.indexOf(Math.floor(info.velLo / 1000));
    info.velLo = Math.floor((rank * 127) / n) + 1;
    info.velHi = rank === n - 1 ? 127 : Math.floor(((rank + 1) * 127) / n);
  }
}

function sfzEscapePath(p: string): string {
  // le parseur lit la valeur jusqu'au prochain opcode : les espaces
  // et # survivent, seuls les sauts de ligne sont interdits
  return p.replace(/[\r\n]/g, ' ');
}

/**
 * Génère un instrument SFZ depuis des samples libres. Trois cas,
 * décidés par le contenu, jamais par un formulaire :
 * - noms de batterie reconnus -> kit GM (kick 36, snare 38…) ;
 * - notes dans les noms -> instrument mélodique chromatique,
 *   couches de vélocité et round-robin déduits ;
 * - ni l'un ni l'autre -> chaque sample devient une touche du kit
 *   (jouable tout de suite, confiance basse dite).
 */
export function autoMapSamples(paths: string[], packName: string): AutoMappedInstrument | null {
  const infos = paths.filter((p) => AUDIO_RE.test(p)).map(analyze);
  if (!infos.length) return null;
  resolveVelocityLayers(infos);
  const drumCount = infos.filter((i) => i.drumKey !== null).length;
  const noteCount = infos.filter((i) => i.note !== null).length;
  const guess = guessGmProgramDetailed(packName);
  const lines: string[] = [
    `// Mapping automatique BeatCrew depuis ${infos.length} samples libres`,
    '<global>',
    'ampeg_release=1.2',
  ];

  if (drumCount >= Math.max(2, infos.length / 2)) {
    // kit : groupé par touche, RR séquentiel dans chaque touche/vélocité
    const byKey = new Map<string, SampleInfo[]>();
    let fallbackKey = 36;
    for (const info of infos) {
      const key = info.drumKey ?? fallbackKey++;
      const groupKey = `${key}|${info.velLo}-${info.velHi}`;
      const list = byKey.get(groupKey) ?? [];
      list.push({ ...info, drumKey: key });
      byKey.set(groupKey, list);
    }
    let zones = 0;
    for (const list of byKey.values()) {
      list.sort((a, b) => a.rr - b.rr || a.base.localeCompare(b.base));
      list.forEach((info, i) => {
        const choke = info.drumKey === 42 ? ' group=11' : info.drumKey === 46 ? ' group=10 off_by=11' : '';
        const seq = list.length > 1 ? ` seq_length=${list.length} seq_position=${i + 1}` : '';
        lines.push(
          '<region>',
          `sample=${sfzEscapePath(info.path)} key=${info.drumKey} pitch_keycenter=${info.drumKey}` +
            ` lovel=${info.velLo} hivel=${info.velHi} loop_mode=one_shot${seq}${choke}`,
        );
        zones++;
      });
    }
    return {
      name: `${packName} (kit auto)`,
      sfzPath: 'kit-automatique.sfz',
      sfzText: lines.join('\n'),
      bank: 128, program: 0, kit: true, role: 'batterie',
      confidence: Math.round((0.55 + 0.4 * (drumCount / infos.length)) * 100) / 100,
      reason: `${drumCount}/${infos.length} samples reconnus comme éléments de batterie, touches GM déduites`,
      zones,
    };
  }

  if (noteCount >= Math.max(2, infos.length / 2)) {
    const noted = infos.filter((i) => i.note !== null);
    const roots = [...new Set(noted.map((i) => i.note!))].sort((a, b) => a - b);
    // tessiture : chaque racine couvre jusqu'au milieu de la suivante
    const rangeOf = (root: number): [number, number] => {
      const idx = roots.indexOf(root);
      const lo = idx === 0 ? Math.max(0, root - 6) : Math.floor((roots[idx - 1] + root) / 2) + 1;
      const hi = idx === roots.length - 1 ? Math.min(127, root + 6) : Math.floor((root + roots[idx + 1]) / 2);
      return [lo, hi];
    };
    const byGroup = new Map<string, SampleInfo[]>();
    for (const info of noted) {
      const k = `${info.note}|${info.velLo}-${info.velHi}`;
      const list = byGroup.get(k) ?? [];
      list.push(info);
      byGroup.set(k, list);
    }
    let zones = 0;
    for (const list of byGroup.values()) {
      list.sort((a, b) => a.rr - b.rr || a.base.localeCompare(b.base));
      list.forEach((info, i) => {
        const [lo, hi] = rangeOf(info.note!);
        const seq = list.length > 1 ? ` seq_length=${list.length} seq_position=${i + 1}` : '';
        lines.push(
          '<region>',
          `sample=${sfzEscapePath(info.path)} lokey=${lo} hikey=${hi} pitch_keycenter=${info.note}` +
            ` lovel=${info.velLo} hivel=${info.velHi}${seq}`,
        );
        zones++;
      });
    }
    const nameConf = guess.confidence >= 0.8 ? guess.confidence : 0.65;
    return {
      name: `${packName} (auto)`,
      sfzPath: 'instrument-automatique.sfz',
      sfzText: lines.join('\n'),
      bank: 1, program: guess.program, kit: false, role: guess.role,
      confidence: Math.round(Math.min(0.95, nameConf * (0.7 + 0.3 * (noteCount / infos.length))) * 100) / 100,
      reason: `${noteCount}/${infos.length} samples avec note reconnue, tessiture et couches déduites`,
      zones,
    };
  }

  // inconnu : un sample par touche à partir de 36, one-shot, jouable
  infos.slice(0, 64).forEach((info, i) => {
    const key = 36 + i;
    lines.push(
      '<region>',
      `sample=${sfzEscapePath(info.path)} key=${key} pitch_keycenter=${key} loop_mode=one_shot`,
    );
  });
  return {
    name: `${packName} (samples auto)`,
    sfzPath: 'samples-automatique.sfz',
    sfzText: lines.join('\n'),
    bank: 128, program: 0, kit: true, role: 'percussions',
    confidence: 0.35,
    reason: 'ni notes ni noms de batterie reconnus : chaque sample sur une touche du kit, à renommer si besoin',
    zones: Math.min(64, infos.length),
  };
}
