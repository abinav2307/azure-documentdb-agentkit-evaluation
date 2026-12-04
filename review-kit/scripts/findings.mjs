#!/usr/bin/env node
// Findings toolkit for the agent-kit review framework. Zero dependencies (Node 18+).
//
//   findings.mjs id --agent A --file F --anchor X --rule "R2.3: ..."
//   findings.mjs normalize <shard.jsonl>         validate, fill ids, drop exact dupes (rewrites file)
//   findings.mjs collect <run>                   shards -> findings/<agent>.jsonl, summary/<agent>.md
//   findings.mjs status <run> [--json]           per-agent counts by severity + blocked items
//   findings.mjs merge <run>                     dedupe/cluster for pr-agent -> <run>/pr/merged.json
//   findings.mjs ledger <run>                    record Gate 1 decisions in ../ledger.jsonl
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const AREAS = ['correctness', 'agent-readability', 'human-readability', 'docs', 'tests', 'root-files', 'plugins'];
export const SEVERITIES = ['must', 'should'];
export const REQUIRED = ['agent', 'file', 'anchor', 'area', 'rule', 'severity', 'problem', 'why', 'proposed_change', 'evidence'];

// Commit order for pr-agent (agents 1-7). competitive-evaluator never feeds the PR pipeline.
export const PR_AGENT_ORDER = [
  'skill-agent-reviewer',
  'skill-human-reviewer',
  'skill-execution-tester',
  'plugin-standards-reviewer',
  'docs-reviewer',
  'tests-reviewer',
  'root-files-reviewer',
];
export const ALL_AGENTS = ['competitive-evaluator', ...PR_AGENT_ORDER];
export const SKILL_AGENTS = ['skill-agent-reviewer', 'skill-human-reviewer', 'skill-execution-tester'];
export function agentsForRun(run, { findingsOnly = false } = {}) {
  const file = path.join(run, 'run.json');
  if (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).scope === 'skills') return SKILL_AGENTS;
  return findingsOnly ? PR_AGENT_ORDER : ALL_AGENTS;
}

const AREA_PRIORITY = { correctness: 0, 'agent-readability': 1, 'human-readability': 2 };

export function ruleCode(rule) {
  const s = String(rule ?? '').trim();
  const i = s.indexOf(':');
  return (i >= 0 ? s.slice(0, i) : s).trim().toUpperCase();
}

export function normAnchor(anchor) {
  return String(anchor ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normFile(file) {
  return String(file ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

export function findingId({ agent, file, anchor, rule }) {
  const key = [String(agent ?? '').trim(), normFile(file), normAnchor(anchor), ruleCode(rule)].join('\n');
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

export function validateFinding(f) {
  const errors = [];
  if (!f || typeof f !== 'object' || Array.isArray(f)) return ['not a JSON object'];
  for (const k of REQUIRED) {
    if (typeof f[k] !== 'string' || !f[k].trim()) errors.push(`missing or empty "${k}"`);
  }
  if (f.area && !AREAS.includes(f.area)) errors.push(`area "${f.area}" not in ${AREAS.join('|')}`);
  if (f.severity && !SEVERITIES.includes(f.severity)) errors.push(`severity "${f.severity}" not in must|should`);
  if (f.rule && !ruleCode(f.rule)) errors.push('rule has no code before ":"');
  return errors;
}

export function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    try {
      out.push({ line: i + 1, value: JSON.parse(line) });
    } catch (e) {
      out.push({ line: i + 1, error: `invalid JSON: ${e.message}` });
    }
  });
  return out;
}

function writeJsonl(file, items) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, items.map((x) => JSON.stringify(x)).join('\n') + (items.length ? '\n' : ''));
}

export function normalizeFindings(rows) {
  const errors = [];
  const seen = new Set();
  const kept = [];
  for (const r of rows) {
    if (r.error) {
      errors.push(`line ${r.line}: ${r.error}`);
      continue;
    }
    const f = r.value;
    const errs = validateFinding(f);
    if (errs.length) {
      errors.push(`line ${r.line}: ${errs.join('; ')}`);
      continue;
    }
    f.file = normFile(f.file);
    f.id = findingId(f);
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    kept.push(f);
  }
  return { kept, errors };
}

export function cmdNormalize(file) {
  const { kept, errors } = normalizeFindings(readJsonl(file));
  if (errors.length) {
    console.error(`${file}: ${errors.length} invalid line(s), file NOT rewritten:\n  ` + errors.join('\n  '));
    return 1;
  }
  writeJsonl(file, kept);
  console.log(`${file}: ${kept.length} finding(s) OK`);
  return 0;
}

function listDirs(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];
}

function listFiles(dir, ext) {
  return fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile() && d.name.endsWith(ext)).map((d) => d.name).sort()
    : [];
}

export function cmdCollect(run) {
  let rc = 0;
  const shardRoot = path.join(run, 'findings', '.shards');
  for (const agent of listDirs(shardRoot)) {
    const all = [];
    for (const f of listFiles(path.join(shardRoot, agent), '.jsonl')) {
      const { kept, errors } = normalizeFindings(readJsonl(path.join(shardRoot, agent, f)));
      if (errors.length) {
        rc = 1;
        console.error(`${agent}/${f}: ${errors.length} invalid line(s) skipped:\n  ` + errors.join('\n  '));
      }
      all.push(...kept);
    }
    const { kept } = normalizeFindings(all.map((value, i) => ({ line: i + 1, value })));
    writeJsonl(path.join(run, 'findings', `${agent}.jsonl`), kept);
    console.log(`findings/${agent}.jsonl: ${kept.length}`);
  }
  const sumRoot = path.join(run, 'summary', '.shards');
  for (const agent of listDirs(sumRoot)) {
    const parts = listFiles(path.join(sumRoot, agent), '.md').map((f) => {
      const unit = f.replace(/\.md$/, '');
      const body = fs.readFileSync(path.join(sumRoot, agent, f), 'utf8').trim();
      return unit === 'all' ? body : `## ${unit}\n\n${body}`;
    });
    fs.writeFileSync(path.join(run, 'summary', `${agent}.md`), `# ${agent}\n\n${parts.join('\n\n')}\n`);
    console.log(`summary/${agent}.md: ${parts.length} part(s)`);
  }
  return rc;
}

export function statusRows(run) {
  const rows = [];
  for (const agent of agentsForRun(run)) {
    const findings = readJsonl(path.join(run, 'findings', `${agent}.jsonl`)).filter((r) => r.value).map((r) => r.value);
    const blocked = readJsonl(path.join(run, 'blocked', `${agent}.jsonl`)).filter((r) => r.value).map((r) => r.value);
    rows.push({
      agent,
      must: findings.filter((f) => f.severity === 'must').length,
      should: findings.filter((f) => f.severity === 'should').length,
      total: findings.length,
      blocked: blocked.length,
      blockedItems: blocked.map((b) => `${b.unit ? b.unit + ': ' : ''}${b.item} (${b.reason})`),
    });
  }
  return rows;
}

export function cmdStatus(run, asJson) {
  const rows = statusRows(run);
  if (asJson) {
    console.log(JSON.stringify(rows, null, 2));
    return 0;
  }
  const lines = ['| Agent | Must | Should | Total | Blocked |', '| - | - | - | - | - |'];
  for (const r of rows) lines.push(`| ${r.agent} | ${r.must} | ${r.should} | ${r.total} | ${r.blocked} |`);
  const blocked = rows.flatMap((r) => r.blockedItems.map((b) => `- **${r.agent}**: ${b}`));
  if (blocked.length) lines.push('', '**Blocked items**', '', ...blocked);
  console.log(lines.join('\n'));
  return 0;
}

export function branchArea(file) {
  const f = normFile(file);
  if (/^skills\//.test(f)) return 'skills';
  if (/^docs\//.test(f)) return 'docs';
  if (/^(evals|testing|benchmarks|scenarios|compat)\//.test(f) || /^\.github\/workflows\//.test(f)) return 'tests';
  if (/^\.(claude|codex|cursor)-plugin\//.test(f) || /^\.agents\//.test(f) || /^(gemini-extension\.json|mcp\.json|GEMINI\.md)$/.test(f)) {
    return 'plugins';
  }
  return 'root-files';
}

function lineRange(anchor) {
  const m = String(anchor).match(/^\s*L?(\d+)\s*(?:[-–]\s*L?(\d+))?\s*$/i);
  return m ? [Number(m[1]), Number(m[2] ?? m[1])] : null;
}

export function anchorsOverlap(a, b) {
  const na = normAnchor(a);
  const nb = normAnchor(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const ra = lineRange(a);
  const rb = lineRange(b);
  return !!(ra && rb && ra[0] <= rb[1] && rb[0] <= ra[1]);
}

export function priorityKey(f) {
  return [
    AREA_PRIORITY[f.area] ?? 3,
    f.severity === 'must' ? 0 : 1,
    PR_AGENT_ORDER.indexOf(f.agent) === -1 ? 99 : PR_AGENT_ORDER.indexOf(f.agent),
  ];
}

function cmpKey(a, b) {
  const ka = priorityKey(a);
  const kb = priorityKey(b);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
  return 0;
}

export function reviewRoot(run) {
  return path.dirname(path.resolve(run));
}

export function loadLedger(run) {
  return readJsonl(path.join(reviewRoot(run), 'ledger.jsonl')).filter((r) => r.value).map((r) => r.value);
}

export function mergeFindings(run) {
  const decided = new Map(loadLedger(run).map((e) => [e.id, e]));
  const all = [];
  for (const agent of agentsForRun(run, { findingsOnly: true })) {
    for (const r of readJsonl(path.join(run, 'findings', `${agent}.jsonl`))) if (r.value) all.push(r.value);
  }
  const byId = new Map();
  const skippedPrevious = [];
  for (const f of all) {
    const id = f.id || findingId(f);
    if (decided.has(id)) {
      skippedPrevious.push({ id, previous: decided.get(id) });
      continue;
    }
    if (!byId.has(id)) byId.set(id, { ...f, id });
  }
  const branches = {};
  for (const f of byId.values()) {
    const area = branchArea(f.file);
    const clusters = (branches[area] ??= []);
    const hit = clusters.find((c) => c.file === f.file && c.findings.some((g) => anchorsOverlap(g.anchor, f.anchor)));
    if (hit) hit.findings.push(f);
    else clusters.push({ file: f.file, findings: [f] });
  }
  for (const clusters of Object.values(branches)) {
    for (const c of clusters) {
      c.findings.sort(cmpKey);
      c.winner = c.findings[0].id;
      c.conflict = c.findings.length > 1;
      c.individual_signoff = c.findings.some((f) => f.agent === 'tests-reviewer');
    }
    clusters.sort((a, b) => a.file.localeCompare(b.file));
  }
  return { generated_at: new Date().toISOString(), total: byId.size, skippedPrevious, branches };
}

export function cmdMerge(run) {
  const merged = mergeFindings(run);
  const out = path.join(run, 'pr', 'merged.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(merged, null, 2));
  const counts = Object.entries(merged.branches).map(([k, v]) => `${k}=${v.length} cluster(s)`).join(', ');
  console.log(`${out}: ${merged.total} unique finding(s); ${counts || 'none'}; skipped ${merged.skippedPrevious.length} already decided`);
  return 0;
}

// Records Gate 1 decisions so later runs never re-propose the same finding ids.
export function cmdLedger(run) {
  const gate = path.join(run, 'approvals', 'gate1.json');
  const plan = path.join(run, 'pr', 'plan.json');
  if (!fs.existsSync(gate) || !fs.existsSync(plan)) {
    console.error('ledger needs approvals/gate1.json and pr/plan.json');
    return 1;
  }
  const g = JSON.parse(fs.readFileSync(gate, 'utf8'));
  const p = JSON.parse(fs.readFileSync(plan, 'utf8'));
  const runId = path.basename(path.resolve(run));
  const lines = [];
  for (const change of p.changes ?? []) {
    const branchDecision = g.branches?.[change.branch];
    const decision = g.changes?.[change.change_id] ?? (branchDecision === 'approved' || branchDecision === 'rejected' ? branchDecision : undefined);
    if (decision !== 'approved' && decision !== 'rejected') continue;
    for (const id of change.finding_ids ?? []) {
      lines.push({ id, run: runId, branch: change.branch, status: decision, at: new Date().toISOString() });
    }
  }
  const ledger = path.join(reviewRoot(run), 'ledger.jsonl');
  if (lines.length) fs.appendFileSync(ledger, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  console.log(`${ledger}: +${lines.length} decision(s)`);
  return 0;
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function main(argv) {
  const [cmd, target] = argv;
  switch (cmd) {
    case 'id':
      console.log(findingId({ agent: arg(argv, '--agent'), file: arg(argv, '--file'), anchor: arg(argv, '--anchor'), rule: arg(argv, '--rule') }));
      return 0;
    case 'normalize':
      return cmdNormalize(target);
    case 'collect':
      return cmdCollect(target);
    case 'status':
      return cmdStatus(target, argv.includes('--json'));
    case 'merge':
      return cmdMerge(target);
    case 'ledger':
      return cmdLedger(target);
    default:
      console.error('usage: findings.mjs id|normalize|collect|status|merge|ledger ...');
      return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
