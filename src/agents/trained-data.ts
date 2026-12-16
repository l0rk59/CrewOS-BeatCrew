// Les données entraînées (grooves de batteurs, progressions de chansons,
// références de mix : voir trained/*.json pour les sources et licences)
// ne servent qu'aux agents locaux, donc elles sont chargées en import()
// dynamique au premier usage (premier produceBeat / reviseBeat, premier
// appel de la crew Claude, ou l'écran des crédits) plutôt que dans le
// chunk d'entrée : l'app démarre sans les parser, et les chunks restent
// des fichiers locaux de dist/, chargeables hors ligne sur Android
// (Capacitor) comme en file:// (Electron).
//
// Vague 4 (budget bundle) : grooves/progressions sont stockés encodés
// sans perte (bitstreams base 64 : millièmes 11 bits, patterns 2 bits
// par pas, hits de fills 17 bits, accords 6 bits + comptes varint) :
// valeurs décodées EXACTEMENT identiques (836/1000 === 0.836 en
// double), donc déterminisme des beats inchangé.
// Les consommateurs (groove.ts, learned.ts, references.ts, ear.ts) lisent
// les données de façon synchrone via trainedData() : tout point d'entrée
// asynchrone doit donc attendre ensureTrainedData() avant de composer.
// Le chargement ne consomme aucun tirage aléatoire.

export interface TrainedData {
  grooves: unknown;
  progressions: unknown;
  references: unknown;
}

const B64 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_';
type Rec = Record<string, unknown>;
const rec = (x: unknown): Rec => (x && typeof x === 'object' ? x as Rec : {});

function bitReader(s: string): (bits: number) => number {
  let acc = 0;
  let nbits = 0;
  let i = 0;
  return (bits: number) => {
    while (nbits < bits) {
      acc = (acc << 6) | Math.max(0, B64.indexOf(s[i++] ?? '0'));
      nbits += 6;
    }
    nbits -= bits;
    const v = (acc >> nbits) & ((1 << bits) - 1);
    acc &= (1 << nbits) - 1;
    return v;
  };
}

/** Décode grooves.json encodé (packed:2, bitstream) vers la forme exacte. */
export function decodeGrooves(raw: unknown): unknown {
  const g = rec(raw);
  if (g.packed !== 2) return raw;
  const fillRoles = Array.isArray(g.fillRoles) ? g.fillRoles as string[] : [];
  const families: Rec = {};
  for (const [name, famRaw] of Object.entries(rec(g.families))) {
    const fam = rec(famRaw);
    const roles: Rec = {};
    for (const [role, statsRaw] of Object.entries(rec(fam.roles))) {
      const stats: Rec = {};
      for (const [key, packed] of Object.entries(rec(statsRaw))) {
        const read = bitReader(String(packed));
        stats[key] = Array.from({ length: 16 }, () => (read(11) - 1000) / 1000);
      }
      roles[role] = stats;
    }
    const stepChars = '.oxX';
    const patterns = (Array.isArray(fam.patterns) ? fam.patterns : []).map((p) => {
      const [n, packed] = p as [number, string];
      const read = bitReader(String(packed));
      const line = () => Array.from({ length: 16 }, () => stepChars[read(2)]).join('');
      return { n, k: line(), s: line(), h: line() };
    });
    const fills = (Array.isArray(fam.fills) ? fam.fills : []).map((packed) => {
      const s = String(packed);
      const read = bitReader(s);
      const count = Math.floor((s.length * 6) / 17);
      return Array.from({ length: count }, (): [string, number, number] => [
        fillRoles[read(4)] ?? 'snare',
        read(6) / 2,
        read(7) / 100,
      ]);
    });
    families[name] = { ...fam, roles, patterns, fills };
  }
  const { packed: _packed, fillRoles: _fillRoles, ...rest } = g;
  return { ...rest, families };
}

/** Décode progressions.json encodé (packed:1) vers la forme historique exacte. */
export function decodeProgressions(raw: unknown): unknown {
  const p = rec(raw);
  if (p.packed !== 1) return raw;
  const tokens = Array.isArray(p.tokens) ? p.tokens as string[] : [];
  const alphabet = String(p.tokenAlphabet ?? '');
  const decodeList = (packed: unknown, bigram: boolean) => String(packed ?? '')
    .split(';').filter(Boolean).map((entry) => {
      const [codes, count] = entry.split(':');
      const chords = [...(codes ?? '')].map((c) => tokens[alphabet.indexOf(c)] ?? 'i');
      return bigram
        ? [chords[0] ?? 'i', chords[1] ?? 'i', parseInt(count ?? '0', 36)]
        : [chords.join(' '), parseInt(count ?? '0', 36)];
    });
  const styles: Rec = {};
  for (const [name, styleRaw] of Object.entries(rec(p.styles))) {
    const style = rec(styleRaw);
    const out: Rec = { ...style };
    for (const key of ['phrases', 'twoChord', 'bigrams']) {
      const modes: Rec = {};
      for (const [mode, packed] of Object.entries(rec(style[key]))) {
        modes[mode] = decodeList(packed, key === 'bigrams');
      }
      out[key] = modes;
    }
    styles[name] = out;
  }
  const { packed: _packed, tokens: _tokens, tokenAlphabet: _alphabet, ...rest } = p;
  return { ...rest, styles };
}

let loaded: TrainedData | null = null;
let loading: Promise<void> | null = null;

/** Charge les trois JSON entraînés, une seule fois ; les appels suivants sont immédiats. */
export function ensureTrainedData(): Promise<void> {
  if (loaded) return Promise.resolve();
  loading ??= (async () => {
    const [grooves, progressions, references] = await Promise.all([
      import('./trained/grooves.json'),
      import('./trained/progressions.json'),
      import('./trained/references.json'),
    ]);
    loaded = {
      grooves: decodeGrooves(grooves.default),
      progressions: decodeProgressions(progressions.default),
      references: references.default,
    };
  })().catch((e: unknown) => {
    // un échec de chargement (fichier local illisible) ne doit pas condamner
    // les tentatives suivantes
    loading = null;
    throw e;
  });
  return loading;
}

/** Les données entraînées, une fois chargées ; lève si ensureTrainedData() n'a pas été attendu. */
export function trainedData(): TrainedData {
  if (!loaded) throw new Error('Données entraînées non chargées : attendre ensureTrainedData() avant de lancer les agents locaux.');
  return loaded;
}
