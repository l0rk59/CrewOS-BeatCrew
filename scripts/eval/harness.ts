// Harnais d'évaluation reproductible des agents (notes seules).
//
// Génère la suite versionnée de briefs.ts avec produceBeat (sans rendu
// audio : mix/master restent à null dans la ScoreCard, couverture et
// confiance le disent), note chaque morceau avec scoring.ts, et produit
// un rapport JSON + Markdown : médiane/p10 par genre, par blueprint et en
// global, par rôle, couverture/confiance, hard gates, saturation, et —
// avec --mutants — deltas appariés des mutants dégradés (discrimination).
// Avec --baseline <rapport.json>, deltas appariés brief par brief contre
// une baseline précédente de la même suite.
//
// Usage :
//   npm run eval:notes
//   npx jiti scripts/eval/harness.ts --out /tmp/eval --mutants
//   npx jiti scripts/eval/harness.ts --groups genre --limit 15
//   npx jiti scripts/eval/harness.ts --baseline /tmp/eval/eval-notes.json
//
// Aucune écriture dans le dépôt par défaut : la sortie va dans le dossier
// --out (défaut : eval-out/, ignoré par git via eval-*.json pour le JSON ;
// le Markdown est à déplacer/supprimer, il n'est pas commité tel quel).

import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import {
  AGENT_IDS, SCORING_VERSION, scoreProject, type ScoreCard,
} from '../../src/agents/music/scoring';
import type { AgentId } from '../../src/agents/types';
import {
  EVAL_SUITE_VERSION, MUTANTS, applyMutant, evalBriefs,
  type EvalBrief, type EvalGroup,
} from './briefs';

export interface EvalRow {
  id: string;
  group: EvalGroup;
  label: string;
  genre: string;
  subgenre: string | null;
  fusion: string | null;
  worldBlueprintId: string | null;
  seed: number | null;
  global: number | null;
  coverage: number;
  confidence: number;
  roles: Record<AgentId, number | null>;
  hardGateFailures: string[];
}

export interface Stats {
  n: number;
  nulls: number;
  median: number | null;
  p10: number | null;
  mean: number | null;
  min: number | null;
  max: number | null;
}

export interface MutantResult {
  mutant: string;
  label: string;
  targetRole: AgentId;
  n: number;
  /** delta médian (mutant − original) sur le rôle visé */
  medianTargetDelta: number | null;
  medianGlobalDelta: number | null;
  /** part des cas perdant au moins 3 points sur le rôle visé */
  shareLosing3: number | null;
}

export interface EvalReport {
  suiteVersion: string;
  scoringVersion: string;
  provenance: {
    generatedAt: string;
    gitHead: string | null;
    evidence: 'notes';
    briefs: number;
    mutants: boolean;
    note: string;
  };
  rows: EvalRow[];
  summary: {
    global: Stats;
    byGroup: Record<string, Stats>;
    byGenre: Record<string, Stats>;
    byBlueprint: Record<string, Stats>;
    bySubgenre: Record<string, Stats>;
    byFusion: Record<string, Stats>;
    byRole: Record<AgentId, Stats>;
    /** médianes par rôle dans chaque groupe : les zones faibles se voient */
    byGroupRole: Record<string, Record<AgentId, Stats>>;
    coverage: Stats;
    confidence: Stats;
    /** part des scores globaux ≥ 95 (indicateur de saturation) */
    saturationShare: number | null;
    /** part des scores de rôle notés exactement à 100 */
    roleCeilingShare: number | null;
    hardGateFailures: Record<string, number>;
  };
  mutants: MutantResult[];
  baselineDeltas?: {
    comparedBriefs: number;
    global: Stats;
    byRole: Record<AgentId, Stats>;
  };
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Percentile par interpolation linéaire (méthode « type 7 »). */
export function percentile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function stats(values: Array<number | null>): Stats {
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v))
    .sort((a, b) => a - b);
  if (!nums.length) {
    return { n: 0, nulls: values.length, median: null, p10: null, mean: null, min: null, max: null };
  }
  const median = percentile(nums, 0.5);
  const p10 = percentile(nums, 0.1);
  return {
    n: nums.length,
    nulls: values.length - nums.length,
    median: median === null ? null : r1(median),
    p10: p10 === null ? null : r1(p10),
    mean: r1(nums.reduce((a, v) => a + v, 0) / nums.length),
    min: r1(nums[0]),
    max: r1(nums[nums.length - 1]),
  };
}

function rowOf(brief: EvalBrief, card: ScoreCard): EvalRow {
  const roles = {} as Record<AgentId, number | null>;
  for (const agent of AGENT_IDS) roles[agent] = card.roles[agent].score;
  return {
    id: brief.id,
    group: brief.group,
    label: brief.label,
    // Libre : pas de genre imposé — l'ancre du mélange journalisée
    // par le scorer (profil effectif) rend la ligne lisible.
    genre: brief.brief.genre || card.provenance.genreId || '',
    subgenre: brief.brief.subgenre ?? null,
    fusion: brief.brief.fusion
      ? `${brief.brief.genre}x${brief.brief.fusion.genreB ?? brief.brief.fusion.worldBlueprintId ?? '?'}@${brief.brief.fusion.mix}`
      : null,
    worldBlueprintId: brief.brief.worldBlueprintId ?? card.provenance.worldBlueprintId,
    seed: brief.brief.seed ?? null,
    global: card.global,
    coverage: card.coverage,
    confidence: card.confidence,
    roles,
    hardGateFailures: card.hardGates.filter((g) => g.passed === false).map((g) => g.id),
  };
}

export interface RunOptions {
  groups?: EvalGroup[];
  limit?: number;
  mutants?: boolean;
  /** nombre de briefs par mutant (sous-ensemble déterministe) */
  mutantSample?: number;
  gitHead?: string | null;
  onProgress?: (done: number, total: number, id: string) => void;
}

/**
 * Exécute la suite. Déterministe à moteur égal : les seules valeurs qui
 * changent d'un run à l'autre sont generatedAt et gitHead (provenance).
 */
export async function runEval(opts: RunOptions = {}): Promise<EvalReport> {
  let briefs = evalBriefs();
  if (opts.groups?.length) briefs = briefs.filter((b) => opts.groups!.includes(b.group));
  if (opts.limit !== undefined) briefs = briefs.slice(0, opts.limit);

  const rows: EvalRow[] = [];
  const mutantDeltas = new Map<string, { target: number[]; global: number[] }>();
  const mutantSample = opts.mutantSample ?? 36;
  // Sous-ensemble mutants : premiers briefs de chaque groupe concerné,
  // ordre stable, réparti à parts égales (v2 : genre/monde/sous-genre).
  const mutantBriefIds = new Set<string>();
  if (opts.mutants) {
    const groups = [...new Set(MUTANTS.flatMap((m) => m.groups))];
    for (const group of groups) {
      briefs.filter((b) => b.group === group)
        .slice(0, Math.ceil(mutantSample / groups.length))
        .forEach((b) => mutantBriefIds.add(b.id));
    }
  }

  for (let i = 0; i < briefs.length; i++) {
    const brief = briefs[i];
    const project = await produceBeat(brief.brief, {
      log: () => {},
      samples: new SampleStore(),
    });
    const card = scoreProject(project, {
      energy: brief.brief.energy,
      complexity: brief.brief.complexity,
    });
    rows.push(rowOf(brief, card));

    if (mutantBriefIds.has(brief.id)) {
      for (const spec of MUTANTS) {
        if (!spec.groups.includes(brief.group)) continue;
        const mutantProject = applyMutant(project, spec.id);
        // Mutant sans effet sur ce brief (pas de break dans cette
        // forme, pas de mélodie…) : non applicable, pas un delta 0
        // qui dilue la discrimination mesurée.
        if (JSON.stringify(mutantProject.patterns) === JSON.stringify(project.patterns)
          && mutantProject.bpm === project.bpm
          && JSON.stringify(mutantProject.sections) === JSON.stringify(project.sections)) continue;
        const mutantCard = scoreProject(mutantProject, {
          energy: brief.brief.energy,
          complexity: brief.brief.complexity,
        });
        const entry = mutantDeltas.get(spec.id) ?? { target: [], global: [] };
        const before = card.roles[spec.targetRole].score;
        const after = mutantCard.roles[spec.targetRole].score;
        if (before !== null && after !== null) entry.target.push(r1(after - before));
        if (card.global !== null && mutantCard.global !== null) {
          entry.global.push(r1(mutantCard.global - card.global));
        }
        mutantDeltas.set(spec.id, entry);
      }
    }
    opts.onProgress?.(i + 1, briefs.length, brief.id);
  }

  const byKey = (key: (row: EvalRow) => string | null): Record<string, Stats> => {
    const groups = new Map<string, Array<number | null>>();
    for (const row of rows) {
      const k = key(row);
      if (k === null) continue;
      const list = groups.get(k) ?? [];
      list.push(row.global);
      groups.set(k, list);
    }
    return Object.fromEntries(
      [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))
        .map(([k, values]) => [k, stats(values)]),
    );
  };
  const byRole = {} as Record<AgentId, Stats>;
  for (const agent of AGENT_IDS) byRole[agent] = stats(rows.map((r) => r.roles[agent]));
  const byGroupRole: Record<string, Record<AgentId, Stats>> = {};
  for (const group of [...new Set(rows.map((r) => r.group))].sort()) {
    const groupRows = rows.filter((r) => r.group === group);
    byGroupRole[group] = {} as Record<AgentId, Stats>;
    for (const agent of AGENT_IDS) {
      byGroupRole[group][agent] = stats(groupRows.map((r) => r.roles[agent]));
    }
  }

  const globals = rows.map((r) => r.global).filter((v): v is number => v !== null);
  const roleScores = rows.flatMap((r) => AGENT_IDS.map((a) => r.roles[a]))
    .filter((v): v is number => v !== null);
  const hardGateFailures: Record<string, number> = {};
  for (const row of rows) {
    for (const gate of row.hardGateFailures) {
      hardGateFailures[gate] = (hardGateFailures[gate] ?? 0) + 1;
    }
  }

  const mutants: MutantResult[] = MUTANTS
    .filter((spec) => mutantDeltas.has(spec.id))
    .map((spec) => {
      const entry = mutantDeltas.get(spec.id)!;
      return {
        mutant: spec.id,
        label: spec.label,
        targetRole: spec.targetRole,
        n: entry.target.length,
        medianTargetDelta: stats(entry.target).median,
        medianGlobalDelta: stats(entry.global).median,
        shareLosing3: entry.target.length
          ? r3(entry.target.filter((d) => d <= -3).length / entry.target.length)
          : null,
      };
    });

  return {
    suiteVersion: EVAL_SUITE_VERSION,
    scoringVersion: SCORING_VERSION,
    provenance: {
      generatedAt: new Date().toISOString(),
      gitHead: opts.gitHead ?? null,
      evidence: 'notes',
      briefs: rows.length,
      mutants: !!opts.mutants,
      note: 'produceBeat sans rendu audio ; mix/master à null, couverture/confidence le disent. Aucune parole, aucun sample externe.',
    },
    rows,
    summary: {
      global: stats(rows.map((r) => r.global)),
      byGroup: byKey((r) => r.group),
      byGenre: byKey((r) => (r.group === 'genre' ? r.genre : null)),
      byBlueprint: byKey((r) => (r.group === 'world' ? r.worldBlueprintId : null)),
      bySubgenre: byKey((r) => (r.group === 'subgenre' ? r.subgenre : null)),
      byFusion: byKey((r) => (r.group === 'fusion' ? r.fusion : null)),
      byRole,
      byGroupRole,
      coverage: stats(rows.map((r) => r.coverage)),
      confidence: stats(rows.map((r) => r.confidence)),
      saturationShare: globals.length
        ? r3(globals.filter((v) => v >= 95).length / globals.length) : null,
      roleCeilingShare: roleScores.length
        ? r3(roleScores.filter((v) => v >= 99.95).length / roleScores.length) : null,
      hardGateFailures,
    },
    mutants,
  };
}

/** Deltas appariés brief par brief contre une baseline de même suite. */
export function baselineDeltas(
  report: EvalReport, baseline: EvalReport,
): NonNullable<EvalReport['baselineDeltas']> {
  const before = new Map(baseline.rows.map((r) => [r.id, r]));
  const pairs = report.rows.filter((r) => before.has(r.id));
  const delta = (a: number | null, b: number | null) =>
    a === null || b === null ? null : r1(a - b);
  const byRole = {} as Record<AgentId, Stats>;
  for (const agent of AGENT_IDS) {
    byRole[agent] = stats(pairs.map((r) => delta(r.roles[agent], before.get(r.id)!.roles[agent])));
  }
  return {
    comparedBriefs: pairs.length,
    global: stats(pairs.map((r) => delta(r.global, before.get(r.id)!.global))),
    byRole,
  };
}

// ------------------------------------------------------------------ Markdown

function fmt(v: number | null): string {
  return v === null ? '—' : v.toFixed(1).replace('.', ',');
}

function statsTable(title: string, entries: Record<string, Stats>): string[] {
  const lines = [`### ${title}`, '', '| Clé | n | Médiane | p10 | Min | Max |', '|---|---:|---:|---:|---:|---:|'];
  for (const [key, s] of Object.entries(entries)) {
    lines.push(`| ${key} | ${s.n} | ${fmt(s.median)} | ${fmt(s.p10)} | ${fmt(s.min)} | ${fmt(s.max)} |`);
  }
  lines.push('');
  return lines;
}

export function reportMarkdown(report: EvalReport): string {
  const s = report.summary;
  const lines: string[] = [
    `# Évaluation des agents — ${report.suiteVersion} / ${report.scoringVersion}`,
    '',
    `- Généré : ${report.provenance.generatedAt}${report.provenance.gitHead ? ` · HEAD \`${report.provenance.gitHead}\`` : ''}`,
    `- Briefs : ${report.provenance.briefs} · évidence : notes seules (mix/master à null)`,
    `- Score global : médiane ${fmt(s.global.median)}, p10 ${fmt(s.global.p10)}, min ${fmt(s.global.min)}, max ${fmt(s.global.max)} (n=${s.global.n})`,
    `- Couverture médiane ${fmt(s.coverage.median === null ? null : s.coverage.median * 100)} %, confiance médiane ${fmt(s.confidence.median === null ? null : s.confidence.median * 100)} %`,
    `- Saturation : ${s.saturationShare === null ? '—' : `${(s.saturationShare * 100).toFixed(1).replace('.', ',')} %`} des globaux ≥ 95 ; ${s.roleCeilingShare === null ? '—' : `${(s.roleCeilingShare * 100).toFixed(1).replace('.', ',')} %`} des scores de rôle à 100`,
    '',
    ...statsTable('Par groupe', s.byGroup),
    ...statsTable('Par rôle (12 agents)', s.byRole),
    '### Rôles faibles par groupe (3 médianes les plus basses)', '',
    '| Groupe | Rôles faibles (médiane) |', '|---|---|',
    ...Object.entries(s.byGroupRole).map(([group, roles]) => {
      const weak = Object.entries(roles)
        .filter(([, v]) => v.median !== null)
        .sort((a, b) => (a[1].median ?? 0) - (b[1].median ?? 0))
        .slice(0, 3)
        .map(([role, v]) => `${role} ${fmt(v.median)}`)
        .join(' · ');
      return `| ${group} | ${weak} |`;
    }),
    '',
    ...statsTable('Par genre (15 × graines)', s.byGenre),
    ...statsTable('Par blueprint monde (16 × graines)', s.byBlueprint),
    ...statsTable('Par sous-genre réglable (33 × graines)', s.bySubgenre),
    ...statsTable('Par fusion dosée', s.byFusion),
    '### Hard gates en échec',
    '',
  ];
  const gates = Object.entries(s.hardGateFailures);
  if (!gates.length) lines.push('Aucun échec sur la suite.', '');
  else {
    lines.push('| Gate | Morceaux en échec |', '|---|---:|');
    for (const [gate, n] of gates.sort((a, b) => b[1] - a[1])) lines.push(`| ${gate} | ${n} |`);
    lines.push('');
  }
  if (report.mutants.length) {
    lines.push('### Discrimination (mutants dégradés, deltas appariés)', '');
    lines.push('| Mutant | Rôle visé | n | Delta médian rôle | Delta médian global | Part perdant ≥ 3 pts |');
    lines.push('|---|---|---:|---:|---:|---:|');
    for (const m of report.mutants) {
      lines.push(`| ${m.label} | ${m.targetRole} | ${m.n} | ${fmt(m.medianTargetDelta)} | ${fmt(m.medianGlobalDelta)} | ${m.shareLosing3 === null ? '—' : `${(m.shareLosing3 * 100).toFixed(0)} %`} |`);
    }
    lines.push('');
  }
  if (report.baselineDeltas) {
    const d = report.baselineDeltas;
    lines.push('### Deltas appariés vs baseline', '');
    lines.push(`Briefs comparés : ${d.comparedBriefs} · delta global médian ${fmt(d.global.median)}, p10 ${fmt(d.global.p10)}.`, '');
    lines.push(...statsTable('Delta par rôle vs baseline', d.byRole));
  }
  lines.push(
    'Lecture : scores par distance à une bande cible (voir `src/agents/music/scoring.ts`).',
    'Une métrique non mesurable vaut null et réduit la couverture ; le monde est jugé sur son blueprint.',
    '',
  );
  return lines.join('\n');
}

// ------------------------------------------------------------------ CLI

function gitHead(): string | null {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const argValue = (name: string): string | undefined => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const outDir = argValue('--out') ?? 'eval-out';
  const groups = argValue('--groups')?.split(',').filter(Boolean) as EvalGroup[] | undefined;
  const limitRaw = argValue('--limit');
  const report = await runEval({
    groups,
    limit: limitRaw ? Number(limitRaw) : undefined,
    mutants: args.includes('--mutants'),
    gitHead: gitHead(),
    onProgress: (done, total, id) => {
      if (done % 20 === 0 || done === total) console.log(`${done}/${total} ${id}`);
    },
  });
  const baselinePath = argValue('--baseline');
  if (baselinePath) {
    const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as EvalReport;
    if (baseline.suiteVersion !== report.suiteVersion) {
      console.warn(`Attention : baseline ${baseline.suiteVersion} ≠ suite ${report.suiteVersion}, deltas à interpréter avec prudence.`);
    }
    report.baselineDeltas = baselineDeltas(report, baseline);
  }
  mkdirSync(outDir, { recursive: true });
  const jsonPath = join(outDir, 'eval-notes.json');
  const mdPath = join(outDir, 'eval-notes.md');
  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(mdPath, reportMarkdown(report));
  const s = report.summary;
  console.log(`Suite ${report.suiteVersion} / ${report.scoringVersion} : ${report.rows.length} briefs`);
  console.log(`Global médiane ${fmt(s.global.median)} · p10 ${fmt(s.global.p10)} · couverture médiane ${fmt(s.coverage.median === null ? null : s.coverage.median * 100)} %`);
  for (const m of report.mutants) {
    console.log(`Mutant ${m.mutant} : delta médian ${m.targetRole} ${fmt(m.medianTargetDelta)} (n=${m.n})`);
  }
  console.log(`→ ${jsonPath}\n→ ${mdPath}`);
}

const isMain = process.argv[1]?.endsWith('harness.ts') || process.argv[1]?.endsWith('harness.js');
if (isMain) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
