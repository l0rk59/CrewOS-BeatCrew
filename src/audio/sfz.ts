// Lecteur SFZ : parseur pur (aucun accès disque/réseau) + sélection de
// zones déterministe. C'est le chemin structurel « instruments
// enregistrés » : VSCO2 CE, VCSL et Karoryfer (CC0) sont des banques
// SFZ+WAV de plusieurs Go que l'utilisateur installe sur son appareil
// (voir src/packs/). Le parseur est chargé en chunk paresseux par
// l'installeur et par banks.ts ; le scheduler n'utilise que la
// sélection (tree-shaking : le parseur ne suit pas dans son chunk).
//
// Opcodes P0 supportés : sample, default_path, lokey/hikey/key
// (noms de notes acceptés), pitch_keycenter, pitch_keytrack,
// lovel/hivel, volume (signé, ex. +27 dB chez VSCO2), pan, tune,
// transpose, offset/end, loop_mode/loop_start/loop_end,
// ampeg_attack/hold/decay/sustain/release, seq_length/seq_position,
// lorand/hirand, group/off_by/off_mode, trigger (attack seul joué ;
// release/first/legato exclus de la sélection), amp_veltrack,
// sw_last/sw_default (articulation par défaut), note_offset,
// octave_offset, #define, #include (via callback).
// Tout autre opcode est compté dans le rapport (ignored) : rien n'est
// silencieusement prétendu supporté.

import type { SfZone } from './soundfont';
import { clamp } from '../core/util';

/**
 * Calibration de niveau SFZ par rapport au chemin SoundFont.
 * playZone applique déjà un facteur 0,7 (≈ -3 dB) à toutes les zones ;
 * les banques SFZ (VSCO2/VCSL/Karoryfer) normalisent leurs samples via
 * l'opcode volume signé (souvent +12 à +27 dB sur des prises calmes).
 * On ajoute -2 dB de marge pour les couches qui se superposent
 * (stéréo, doubles) sans écraser le poids des drums/808 enregistrés.
 * À recalibrer à l'écoute sur appareil réel (voir rapport).
 */
export const SFZ_CALIBRATION_DB = -2;

export interface SfzZone extends SfZone {
  /** chemin du sample, relatif à la racine du pack (normalisé, /) */
  samplePath: string;
  gainDb: number;
  velTrack: number;
  oneShot: boolean;
  loopSustain: boolean;
  releaseCap: number;
  trigger: string;
  seqLength: number;
  seqPosition: number;
  loRand: number;
  hiRand: number;
  group: number;
  offBy: number;
  offMode: 'fast' | 'normal';
  keyswitch: number | null;
  /** articulation par défaut déclarée (sw_default), prioritaire sur la 1re déclarée */
  keyswitchDefault: number | null;
  keytrack: number;
}

export interface SfzReport {
  regions: number;
  zones: number;
  /** régions sans sample (keyswitch seuls, etc.) : ignorées, comptées */
  regionsWithoutSample: number;
  /** opcodes non supportés, comptés par nom */
  ignored: Record<string, number>;
  warnings: string[];
}

export interface SfzInstrument {
  /** chemin du fichier .sfz dans le pack */
  path: string;
  zones: SfzZone[];
  report: SfzReport;
}

export interface ParseSfzOptions {
  /** chemin du .sfz dans le pack, pour résoudre sample/default_path/#include */
  path?: string;
  /**
   * Résout un #include : reçoit le chemin écrit et le fichier qui
   * l'inclut, rend le texte ou null (include manquant = avertissement,
   * pas un échec du preset entier).
   */
  resolveInclude?: (includePath: string, fromPath: string) => Promise<string | null> | string | null;
  maxTextBytes?: number;
  maxRegions?: number;
}

const DEFAULT_MAX_TEXT = 8 * 1024 * 1024;
const DEFAULT_MAX_REGIONS = 65_536;
const MAX_OPCODES = 1_000_000;
const MAX_INCLUDE_DEPTH = 8;
const MAX_INCLUDE_TOTAL = 32 * 1024 * 1024;

/** Normalise un chemin de pack : backslashes, ./ et ../ bornés à la racine. */
export function normalizePackPath(p: string): string {
  const parts: string[] = [];
  for (const seg of p.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

export function joinPackPath(dir: string, rel: string): string {
  if (/^[a-zA-Z]:/.test(rel) || rel.startsWith('/') || rel.startsWith('\\')) {
    // chemin absolu Windows/Unix dans un SFZ tiers : on ne garde que la
    // partie relative, le sample est cherché dans le pack
    return normalizePackPath(rel.replace(/^[a-zA-Z]:/, ''));
  }
  return normalizePackPath(dir ? `${dir}/${rel}` : rel);
}

function dirOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

/** Note SFZ : nombre MIDI ou nom (c4, C#4, db3, c-1). null si illisible. */
export function parseSfzNote(raw: string): number | null {
  const s = raw.trim();
  if (/^-?\d+$/.test(s)) {
    const n = Number(s);
    return n >= 0 && n <= 127 ? n : null;
  }
  const m = /^([a-gA-G])(#|b)?(-?\d+)$/.exec(s);
  if (!m) return null;
  const semis: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  let v = semis[m[1].toLowerCase()];
  if (m[2] === '#') v += 1;
  if (m[2] === 'b') v -= 1;
  const midi = (Number(m[3]) + 1) * 12 + v;
  return midi >= 0 && midi <= 127 ? midi : null;
}

function stripComments(text: string): string {
  // /* ... */ puis // en début de ligne ou après un blanc (un chemin de
  // sample contient des backslashes, pas de // ; les URL n'existent pas en SFZ)
  return text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|\s)\/\/[^\n]*/g, '$1');
}

interface RawSection {
  header: string;
  opcodes: Array<[string, string]>;
}

/**
 * Découpe un texte SFZ en sections <header> + opcodes. La valeur d'un
 * opcode court jusqu'au prochain « nom= » : les samples avec espaces
 * et # (fréquents chez Karoryfer/VSCO2) survivent.
 */
function sectionsOf(text: string, report: SfzReport): RawSection[] {
  const out: RawSection[] = [];
  const headerRe = /<([a-zA-Z]+)>/g;
  const heads: Array<{ name: string; start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = headerRe.exec(text))) heads.push({ name: m[1].toLowerCase(), start: m.index, end: m.index + m[0].length });
  let opcodeCount = 0;
  for (let i = 0; i < heads.length; i++) {
    const body = text.slice(heads[i].end, i + 1 < heads.length ? heads[i + 1].start : text.length);
    const opcodes: Array<[string, string]> = [];
    const opRe = /(^|\s)([a-zA-Z][a-zA-Z0-9_]*)=/g;
    const starts: Array<{ name: string; valueAt: number; at: number }> = [];
    let om: RegExpExecArray | null;
    while ((om = opRe.exec(body))) {
      starts.push({ name: om[2].toLowerCase(), valueAt: om.index + om[0].length, at: om.index });
      if (++opcodeCount > MAX_OPCODES) throw new Error('fichier SFZ trop complexe (trop d’opcodes) : import refusé');
    }
    for (let j = 0; j < starts.length; j++) {
      const end = j + 1 < starts.length ? starts[j + 1].at : body.length;
      opcodes.push([starts[j].name, body.slice(starts[j].valueAt, end).trim()]);
    }
    if (heads[i].name === 'region') report.regions++;
    out.push({ header: heads[i].name, opcodes });
  }
  return out;
}

const SUPPORTED = new Set([
  'sample', 'default_path', 'lokey', 'hikey', 'key', 'pitch_keycenter',
  'pitch_keytrack', 'lovel', 'hivel', 'volume', 'pan', 'tune', 'transpose',
  'offset', 'end', 'loop_mode', 'loop_start', 'loop_end', 'loopstart',
  'loopend', 'ampeg_attack', 'ampeg_hold', 'ampeg_decay', 'ampeg_sustain',
  'ampeg_release', 'seq_length', 'seq_position', 'lorand', 'hirand',
  'group', 'off_by', 'off_mode', 'trigger', 'amp_veltrack', 'sw_last',
  'sw_default', 'sw_lokey', 'sw_hikey', 'note_offset', 'octave_offset',
  'label', 'hint_ram_based',
]);

type Opcodes = Map<string, string>;

function num(ops: Opcodes, name: string, dflt: number): number {
  const raw = ops.get(name);
  if (raw === undefined) return dflt;
  const v = Number(raw);
  return Number.isFinite(v) ? v : dflt;
}


function zoneOf(ops: Opcodes, sfzPath: string, index: number, report: SfzReport): SfzZone | null {
  const sample = ops.get('sample');
  if (!sample || sample === '*silence') {
    report.regionsWithoutSample++;
    return null;
  }
  const defaultPath = ops.get('default_path') ?? '';
  const samplePath = joinPackPath(dirOf(sfzPath), defaultPath ? `${defaultPath.replace(/\\/g, '/')}/${sample}` : sample);
  const noteOffset = Math.round(num(ops, 'note_offset', 0)) + Math.round(num(ops, 'octave_offset', 0)) * 12;
  const key = ops.has('key') ? parseSfzNote(ops.get('key')!) : null;
  const lo = clamp((ops.has('lokey') ? parseSfzNote(ops.get('lokey')!) ?? 0 : key ?? 0) + noteOffset, 0, 127);
  const hi = clamp((ops.has('hikey') ? parseSfzNote(ops.get('hikey')!) ?? 127 : key ?? 127) + noteOffset, 0, 127);
  const root = clamp(
    (ops.has('pitch_keycenter') ? parseSfzNote(ops.get('pitch_keycenter')!) ?? key ?? 60 : key ?? 60),
    0, 127,
  );
  const loopMode = (ops.get('loop_mode') ?? 'no_loop').toLowerCase();
  const loopStart = Math.max(0, Math.round(num(ops, 'loop_start', num(ops, 'loopstart', 0))));
  const loopEndRaw = Math.round(num(ops, 'loop_end', num(ops, 'loopend', 0)));
  const offset = Math.max(0, Math.round(num(ops, 'offset', 0)));
  const endRaw = Math.round(num(ops, 'end', -1));
  const volume = clamp(num(ops, 'volume', 0), -60, 36);
  // Zones déclenchées par CC (on_locc64/on_hicc64 : bruit de pédale
  // Salamander) : ce ne sont pas des notes, elles ne doivent pas sonner
  // à chaque attaque. Marquées trigger='cc', exclues par zonesFor comme
  // trigger=release. Sans ce garde, le piano jouerait sa pédale en note.
  const ccTriggered = [...ops.keys()].some((k) => /^on_(lo|hi)cc/.test(k));
  const trigger = ccTriggered ? 'cc' : (ops.get('trigger') ?? 'attack').toLowerCase();
  if (lo > hi) report.warnings.push(`région ${index} : lokey > hikey, jamais jouée`);
  return {
    lo, hi,
    velLo: clamp(Math.round(num(ops, 'lovel', 0)), 0, 127),
    velHi: clamp(Math.round(num(ops, 'hivel', 127)), 0, 127),
    sample: index,
    samplePath,
    root,
    tune: clamp(num(ops, 'tune', 0) + num(ops, 'transpose', 0) * 100, -4800, 4800),
    keytrack: clamp(num(ops, 'pitch_keytrack', 100), 0, 200),
    loop: loopMode === 'loop_continuous' || loopMode === 'loop_sustain',
    loopSustain: loopMode === 'loop_sustain',
    oneShot: loopMode === 'one_shot',
    start: offset,
    end: endRaw > 0 ? endRaw : -1,
    loopStart,
    // 0 = boucler jusqu'à la fin du sample (résolu dans playZone)
    loopEnd: loopEndRaw > loopStart ? loopEndRaw : 0,
    attack: clamp(num(ops, 'ampeg_attack', 0.001), 0, 30),
    hold: clamp(num(ops, 'ampeg_hold', 0), 0, 30),
    decay: clamp(num(ops, 'ampeg_decay', 0), 0, 30),
    sustain: clamp(num(ops, 'ampeg_sustain', 100), 0, 100) / 100,
    // release SFZ non clampée à 6 s comme le SF2 : un piano enregistré
    // relâche longuement, c'est une partie du son adulte
    release: clamp(num(ops, 'ampeg_release', 0.1), 0.001, 30),
    releaseCap: 30,
    attenuation: 0,
    gainDb: volume + SFZ_CALIBRATION_DB,
    pan: clamp(num(ops, 'pan', 0), -100, 100) / 100,
    velTrack: clamp(num(ops, 'amp_veltrack', 100), 0, 100) / 100,
    trigger,
    seqLength: Math.max(1, Math.round(num(ops, 'seq_length', 1))),
    seqPosition: Math.max(1, Math.round(num(ops, 'seq_position', 1))),
    loRand: clamp(num(ops, 'lorand', 0), 0, 1),
    hiRand: clamp(num(ops, 'hirand', 1), 0, 1),
    group: Math.round(num(ops, 'group', 0)),
    offBy: Math.round(num(ops, 'off_by', 0)),
    offMode: (ops.get('off_mode') ?? 'fast').toLowerCase() === 'normal' ? 'normal' : 'fast',
    keyswitch: ops.has('sw_last') ? parseSfzNote(ops.get('sw_last')!) : null,
    keyswitchDefault: ops.has('sw_default') ? parseSfzNote(ops.get('sw_default')!) : null,
  };
}

/**
 * Parse un fichier SFZ (héritage control/global/master/group/region,
 * #define, #include via callback). Pur : aucun accès disque, les
 * quotas bornent un fichier hostile ou démesuré.
 */
export async function parseSfz(text: string, opts: ParseSfzOptions = {}): Promise<SfzInstrument> {
  const path = normalizePackPath(opts.path ?? 'instrument.sfz');
  const maxText = opts.maxTextBytes ?? DEFAULT_MAX_TEXT;
  const maxRegions = opts.maxRegions ?? DEFAULT_MAX_REGIONS;
  const report: SfzReport = { regions: 0, zones: 0, regionsWithoutSample: 0, ignored: {}, warnings: [] };
  const defines = new Map<string, string>();
  let includeBytes = 0;

  const expand = async (raw: string, fromPath: string, depth: number): Promise<string> => {
    if (raw.length > maxText) throw new Error(`fichier SFZ trop gros (${Math.round(raw.length / 1024)} Ko) : import refusé`);
    let out = stripComments(raw);
    // #define $NOM valeur (fin de ligne), substitution ensuite
    out = out.replace(/^[ \t]*#define[ \t]+(\$[A-Za-z0-9_]+)[ \t]+([^\n]*)$/gm, (_all, name: string, value: string) => {
      defines.set(name, value.trim());
      return '';
    });
    for (const [name, value] of defines) out = out.split(name).join(value);
    // #include "chemin" : résolu par l'appelant (disque du pack)
    const includeRe = /^[ \t]*#include[ \t]+"([^"]+)"[ \t]*$/gm;
    const jobs: Array<{ whole: string; inc: string }> = [];
    let im: RegExpExecArray | null;
    while ((im = includeRe.exec(out))) jobs.push({ whole: im[0], inc: im[1] });
    for (const job of jobs) {
      let replacement = '';
      if (depth >= MAX_INCLUDE_DEPTH) {
        report.warnings.push(`#include « ${job.inc} » ignoré : profondeur maximale`);
      } else if (!opts.resolveInclude) {
        report.warnings.push(`#include « ${job.inc} » non résolu (aucun lecteur fourni)`);
      } else {
        const included = await opts.resolveInclude(job.inc, fromPath);
        if (included === null) {
          report.warnings.push(`#include « ${job.inc} » introuvable dans le pack`);
        } else {
          includeBytes += included.length;
          if (includeBytes > MAX_INCLUDE_TOTAL) throw new Error('SFZ : #include trop volumineux au total, import refusé');
          const incPath = joinPackPath(dirOf(fromPath), job.inc);
          replacement = await expand(included, incPath, depth + 1);
        }
      }
      out = out.replace(job.whole, () => replacement);
    }
    return out;
  };

  const expanded = await expand(text, path, 0);
  const sections = sectionsOf(expanded, report);
  if (report.regions > maxRegions) {
    throw new Error(`fichier SFZ trop complexe (${report.regions} régions, maximum ${maxRegions}) : import refusé`);
  }

  const zones: SfzZone[] = [];
  let control: Opcodes = new Map();
  let global: Opcodes = new Map();
  let master: Opcodes = new Map();
  let group: Opcodes = new Map();
  const apply = (into: Opcodes, ops: Array<[string, string]>) => {
    for (const [name, value] of ops) {
      if (!SUPPORTED.has(name)) report.ignored[name] = (report.ignored[name] ?? 0) + 1;
      into.set(name, value);
    }
  };
  for (const section of sections) {
    if (section.header === 'control') {
      control = new Map();
      apply(control, section.opcodes);
      global = new Map(); master = new Map(); group = new Map();
    } else if (section.header === 'global') {
      global = new Map();
      apply(global, section.opcodes);
      master = new Map(); group = new Map();
    } else if (section.header === 'master') {
      master = new Map();
      apply(master, section.opcodes);
      group = new Map();
    } else if (section.header === 'group') {
      group = new Map();
      apply(group, section.opcodes);
    } else if (section.header === 'region') {
      const merged: Opcodes = new Map([...control, ...global, ...master, ...group]);
      apply(merged, section.opcodes);
      const zone = zoneOf(merged, path, zones.length, report);
      if (zone) zones.push(zone);
    } else {
      // <curve>, <effect>, <midi>… : comptés, jamais prétendus joués
      report.ignored[`<${section.header}>`] = (report.ignored[`<${section.header}>`] ?? 0) + 1;
      for (const [name] of section.opcodes) {
        if (!SUPPORTED.has(name)) report.ignored[name] = (report.ignored[name] ?? 0) + 1;
      }
    }
  }
  report.zones = zones.length;
  return { path, zones, report };
}

/* ------------------------------------------------------------------ */
/* Mapping pack -> programme GM approché. Les agents demandent un     */
/* programme GM ; un preset SFZ mélodique vit en bank=1 (prioritaire  */
/* sur le SF3 bank=0 à programme égal), un kit en bank=128.           */
/* ------------------------------------------------------------------ */

// Ordre = priorité : les pièges d'abord (upright piano ≠ contrebasse,
// harpsichord ≠ harp, electric piano ≠ piano, bass guitar ≠ guitare,
// sections de cordes → programme « strings » que les agents demandent,
// sax ténor/soprano → programme sax unique demandé, brass → 56 demandé).
// Un programme GM exact mais jamais demandé par les agents (sax ténor 66,
// brass section 61, jazz guitar 26) rendrait l'instrument enregistré
// inatteignable : la synthèse gagnerait par défaut, c'est le « faux »
// dénoncé. Le nom exact reste visible dans l'étiquette de la piste.
const GM_KEYWORDS: Array<[RegExp, number]> = [
  // basses enregistrées des packs libres (noms sans frontière de mot :
  // « meatbass »/« growlybass » ne matchaient pas /\bbass\b/ et finissaient
  // en mélodie inconnue programme 0, jamais choisies comme basses)
  [/meatbass|sneakybass|rubner|acoustic.?bass/, 32],
  [/growlybass|fashionbass|swagbass|pastabass|black.?and.?blue/, 33],
  [/contrabass|double.?bass|upright.?bass/, 43],
  [/electric.?bass|bass.?guitar|fingered.?bass/, 33],
  [/picked.?bass|pick.?bass/, 34],
  [/fretless/, 35],
  [/slap.?bass/, 36],
  [/synth.?bass|sub.?bass/, 38],
  // sections de cordes avant les solistes : « Violin Section » sert le
  // rôle strings (48), « Violin Sustain » reste le violon solo (40)
  [/(violin|viola|cello|strings?).?section|section.?strings|string.?ensemble|orchestral.?strings/, 48],
  [/pizzicato|pizz/, 45],
  [/violin|violins|fiddle/, 40],
  [/viola/, 41],
  [/cello|violoncell|vc.?arco|vc.?pizz/, 42],
  [/harpsichord|cembalo/, 6],
  [/harp/, 46],
  [/timpani/, 47],
  [/strings/, 48],
  [/choir|chorus|voices|vocal/, 52],
  [/synth.?strings|string.?machine/, 50],
  [/whistle/, 78],
  [/mandolin|ukulele/, 25],
  [/shamisen/, 106],
  [/shakuhachi/, 77],
  [/erhu/, 110],
  [/gamelan|saron|gender/, 112],
  [/agogo/, 113],
  [/woodblock/, 115],
  [/melodic.?tom/, 117],
  [/trumpet/, 56],
  [/trombone/, 57],
  [/tuba/, 58],
  [/english.?horn|cor.?anglais|oboe/, 69],
  [/french.?horn|\bhorns?\b/, 60],
  [/brass/, 56],
  [/saxcordion|faux.?accordion/, 21],
  [/soprano.?sax|alto.?sax|tenor.?sax|baritone.?sax|weresax|bear.?sax|sax/, 65],
  [/bassoon/, 70],
  [/clarinet/, 71],
  [/piccolo/, 72],
  [/pan.?flute|panpipes/, 75],
  [/flute/, 73],
  [/recorder/, 74],
  [/ocarina/, 79],
  // claviers : électrique/FM avant piano acoustique
  [/electric.?piano|fm.?piano|tx81z|rhodes/, 4],
  [/wurlitzer|wurli|pianet/, 5],
  // CP80 = electric grand (programme 2) ; sans ce mot-clé les presets
  // « CP80.sfz » de Greg Sullivan tombaient en inconnu programme 0
  [/cp80|cp70|electric.?grand/, 2],
  [/grand.?piano|upright.?piano|piano|steinway|yamaha.?c/, 0],
  [/clavinet|clavi/, 7],
  [/celesta/, 8],
  [/glockenspiel/, 9],
  [/music.?box/, 10],
  [/vibraphone|vibes/, 11],
  [/marimba|balafon/, 12],
  [/xylophone/, 13],
  [/tubular|chimes|gong|tam.?tam/, 14],
  [/dulcimer|cimbalom/, 15],
  [/organ/, 19],
  [/accordion/, 21],
  [/harmonica/, 22],
  [/nylon|classical.?guitar|spanish.?guitar/, 24],
  [/electric.?guitar|jazz.?guitar|emily.?guitar|emily/, 27],
  [/distortion.?guitar|overdrive.?guitar/, 29],
  [/acoustic.?guitar|steel.?guitar|archtop|guitar/, 25],
  [/oud/, 105],
  [/qanun|kanun|ngoni|guzheng/, 107],
  [/kora/, 108],
  [/tanpura|tambura/, 104],
  [/sitar/, 104],
  [/banjo/, 105],
  [/koto/, 107],
  [/kalimba|mbira|nyunga/, 108],
  [/bagpipe|uilleann/, 109],
  // steel drum avant KIT_RE (/drum/ en faisait un kit batterie) :
  // jSteelDrum est un instrument mélodique programme 114
  [/steel.?pan|steelpan|steel.?drum|handpan/, 114],
  [/taiko/, 116],
  [/synth.?drum/, 118],
  [/pad|atmosphere/, 89],
  [/lead/, 81],
  // « bass » générique en dernier, frontières explicites : ni bassoon,
  // ni bass clarinet (déjà pris), ni bass drum (kit, voir plus bas)
  [/(^| )bass(es)?( |$)/, 33],
];

const KIT_RE = /drum|kit|percussion|snare|kick|hi.?hat|cymbal|tom|shaker|tambourine|conga|bongo|djembe|cajon|clap|rimshot|cowbell|woodblock|bata|surdo|pandeiro|frame.?drum|bodhran|tabla|mridangam|ghatam|kanjira/;

/** Rôle musical d'un preset, pour les agents et la calibration. */
export type SfzRole = 'batterie' | 'percussions' | 'basse' | 'melodie' | 'harmonie' | 'texture';

export interface GmGuess {
  bank: number;
  program: number;
  kit: boolean;
  role: SfzRole;
  /**
   * Confiance du mapping automatique 0..1. Affichée à l'import :
   * un instrument reconnu à 95 % et un inconnu rangé en programme 0
   * à 25 % ne doivent pas se ressembler dans le rapport, et les
   * agents ne laissent pas un inconnu voler la place du piano SF3.
   */
  confidence: number;
  /** raison lisible du mapping, en français, pour le rapport d'import */
  reason: string;
}

export function roleOfProgram(program: number, kit: boolean): SfzRole {
  if (kit) return 'batterie';
  if (program >= 32 && program <= 39) return 'basse';
  if (program >= 88 && program <= 95) return 'texture';
  if (program >= 48 && program <= 63) return 'harmonie';
  if (program >= 112 && program <= 119) return 'percussions';
  return 'melodie';
}

/**
 * Programme GM approché d'un preset SFZ, d'après son chemin/nom, avec
 * confiance et raison. Le nom de fichier prime sur le chemin : un
 * violon dans un pack qui contient aussi des drums reste un violon.
 */
export function guessGmProgramDetailed(pathOrName: string): GmGuess {
  const s = pathOrName.toLowerCase().replace(/[_-]+/g, ' ');
  const base = s.split('/').pop() ?? s;
  // « Bass Drum »/« Kick Drum » sont des percussions, pas des basses
  // mélodiques : le mot-clé bass les envoyait en programme 33.
  if (/bass.?drum|kick.?drum|snare.?drum|drum.?kit/.test(base)) {
    return {
      bank: 128, program: 0, kit: true, role: 'batterie',
      confidence: 0.9, reason: 'percussion reconnue dans le nom du fichier',
    };
  }
  for (const [re, program] of GM_KEYWORDS) {
    if (re.test(base)) {
      return {
        bank: 1, program, kit: false, role: roleOfProgram(program, false),
        confidence: 0.95, reason: 'instrument reconnu dans le nom du fichier',
      };
    }
  }
  if (KIT_RE.test(base)) {
    return {
      bank: 128, program: 0, kit: true, role: 'batterie',
      confidence: 0.9, reason: 'kit/percussions reconnu dans le nom du fichier',
    };
  }
  if (/(^|\/)drums?\//.test(s) || /percussion/.test(s)) {
    return {
      bank: 128, program: 0, kit: true, role: 'batterie',
      confidence: 0.75, reason: 'dossier batterie/percussions du pack',
    };
  }
  for (const [re, program] of GM_KEYWORDS) {
    if (re.test(s)) {
      return {
        bank: 1, program, kit: false, role: roleOfProgram(program, false),
        confidence: 0.8, reason: 'instrument reconnu dans le chemin du pack',
      };
    }
  }
  // inconnu : programme 0 mélodique à faible confiance, trouvable par
  // nom via finder.find ; les agents préfèrent le SF3 pour le piano
  return {
    bank: 1, program: 0, kit: false, role: 'melodie',
    confidence: 0.25, reason: 'instrument non reconnu : rangé en mélodie générique, jouable par son nom',
  };
}

/** Programme GM approché d'un preset SFZ, d'après son chemin/nom. */
export function guessGmProgram(pathOrName: string): { bank: number; program: number; kit: boolean } {
  const g = guessGmProgramDetailed(pathOrName);
  return { bank: g.bank, program: g.program, kit: g.kit };
}

/**
 * Signal de contenu : des zones une touche par zone, clés dans la
 * tessiture batterie GM, racines = touches. Un kit au nom obscur
 * (« Session A.sfz ») est ainsi reconnu comme kit même sans mot-clé.
 * Rend la confiance, ou 0 si le contenu ne ressemble pas à un kit.
 */
export function kitContentConfidence(
  zones: Array<{ lo: number; hi: number; root: number }>,
): number {
  if (zones.length < 8) return 0;
  const single = zones.filter((z) => z.lo === z.hi && z.lo >= 27 && z.lo <= 87);
  const distinct = new Set(single.map((z) => z.lo)).size;
  if (single.length / zones.length >= 0.8 && distinct >= 6) return 0.7;
  return 0;
}

/**
 * Score d'articulation (plus bas = préféré par les agents) : sustain
 * par défaut, jamais pizz/staccato quand un sustain existe.
 */
export function articulationScore(pathOrName: string): number {
  const s = pathOrName.toLowerCase();
  // preset combiné à keyswitch (lot inst5, ex. contrebasse
  // D. Smolken « ..._keyswitch.sfz » / « ..._switched.sfz ») : le
  // moteur ne joue que l'articulation par défaut, mais ses zones
  // (toutes articulations confondues) le faisaient passer devant le
  // preset dédié sustain/pizz du même pack. Pénalisé derrière un
  // preset simple (10), devant pizz/staccato dédiés quand il est le
  // seul choix raisonnable ; jamais exclu.
  if (/keyswitch|switched|\bswitch\b|_ks\b|\bks_/.test(s)) return 45;
  if (/pizz/.test(s)) return 90;
  if (/staccato|spiccato|marcato|short|detache/.test(s)) return 80;
  if (/tremolo|trill/.test(s)) return 70;
  if (/harmonics|sul.?pont|col.?legno|fx|effects/.test(s)) return 60;
  // variantes « tous les RR ensemble » (Growlybass Excessive : 9 voix
  // chorus) et presets de bruits de release seuls : jamais le défaut
  if (/excessive|all.?rr|release.?noise|noises?$/.test(s)) return 65;
  // presets bonus des packs Karoryfer (lot inst2) : synthés dérivés
  // (bearborg/tubaborg/sxnth), bruits de souffle/doigtés seuls, ghost/
  // mute seuls — ils partagent le programme de l'instrument et ne
  // doivent jamais passer devant le vrai solo/sustain du même pack
  if (/borg|sxnth|wind.?noise|breath.?noise|fingering|key.?noise|ghost|bearcussion/.test(s)) return 72;
  if (/\bmute\b|muted/.test(s) && !/sustain|normal|long/.test(s)) return 68;
  if (/release/.test(s) && !/sustain|sus\b|normal|long/.test(s)) return 65;
  if (/sustain|\bsus\b|legato|normal|long|arco|vibrato|non.?vib|nv\b/.test(s)) return 0;
  return 10;
}

/** Nom affichable d'un preset SFZ : nom de fichier sans extension, nettoyé. */
export function sfzPresetName(path: string): string {
  const base = (path.split('/').pop() ?? path).replace(/\.sfz$/i, '');
  return base.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || base;
}

// Sélection de zones (round-robin, lorand/hirand seedé) : module séparé
// pour que le scheduler ne charge pas le parseur.
export { SfzSelector, sfzRand01 } from './sfz-select';
