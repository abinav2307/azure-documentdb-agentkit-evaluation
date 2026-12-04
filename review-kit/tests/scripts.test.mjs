import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findingId, normalizeFindings, mergeFindings, branchArea, anchorsOverlap, cmdCollect, cmdLedger, statusRows } from '../scripts/findings.mjs';
import { anchorsOf, slugify, checkLinks } from '../scripts/check-links.mjs';
import { parseFrontmatter } from '../scripts/check-frontmatter.mjs';

const base = {
  agent: 'skill-agent-reviewer',
  file: 'skills/vector-search/SKILL.md',
  anchor: '## Create the index',
  area: 'correctness',
  rule: 'R2.3: placeholders fail fast',
  severity: 'must',
  problem: 'p',
  why: 'w',
  proposed_change: 'c',
  evidence: 'e',
};

function tmpRun() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'akr-'));
  const run = path.join(root, '2026-12-02');
  fs.mkdirSync(run, { recursive: true });
  return run;
}

function writeShard(run, agent, unit, findings) {
  const dir = path.join(run, 'findings', '.shards', agent);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${unit}.jsonl`), findings.map((f) => JSON.stringify(f)).join('\n'));
}

test('finding id is stable across wording, whitespace, and path-separator changes', () => {
  const a = findingId(base);
  assert.equal(findingId({ ...base, rule: 'R2.3: Placeholders must fail fast!', file: 'skills\\vector-search\\SKILL.md', anchor: '  ## Create   the index ' }), a);
  assert.notEqual(findingId({ ...base, rule: 'R2.4: x' }), a);
  assert.notEqual(findingId({ ...base, agent: 'docs-reviewer' }), a);
});

test('normalize rejects bad enums and missing evidence, and drops duplicates', () => {
  const rows = [base, { ...base }, { ...base, area: 'style' }, { ...base, evidence: '' }].map((value, i) => ({ line: i + 1, value }));
  const { kept, errors } = normalizeFindings(rows);
  assert.equal(kept.length, 1);
  assert.equal(errors.length, 2);
});

test('collect + merge: dedupe, cluster overlapping anchors, priority winner, competitive excluded, ledger skips decided ids', () => {
  const run = tmpRun();
  const human = { ...base, agent: 'skill-human-reviewer', area: 'human-readability', severity: 'should', rule: 'H1: orientation', anchor: 'create the index' };
  writeShard(run, 'skill-agent-reviewer', 'vector-search', [base]);
  writeShard(run, 'skill-human-reviewer', 'vector-search', [human]);
  writeShard(run, 'competitive-evaluator', 'all', [{ ...base, agent: 'competitive-evaluator', rule: 'C1: x' }]);
  writeShard(run, 'docs-reviewer', 'all', [{ ...base, agent: 'docs-reviewer', file: 'docs/SKILLS.md', area: 'docs', rule: 'D1: x' }]);
  assert.equal(cmdCollect(run), 0);

  let merged = mergeFindings(run);
  assert.equal(merged.total, 3);
  const cluster = merged.branches.skills[0];
  assert.equal(cluster.findings.length, 2);
  assert.equal(cluster.conflict, true);
  assert.equal(cluster.winner, findingId(base));
  assert.equal(merged.branches.docs.length, 1);

  fs.mkdirSync(path.join(run, 'approvals'), { recursive: true });
  fs.mkdirSync(path.join(run, 'pr'), { recursive: true });
  fs.writeFileSync(path.join(run, 'pr', 'plan.json'), JSON.stringify({ changes: [{ change_id: 'C1', branch: 'review/2026-12-02/docs', finding_ids: [merged.branches.docs[0].findings[0].id] }] }));
  fs.writeFileSync(path.join(run, 'approvals', 'gate1.json'), JSON.stringify({ branches: { 'review/2026-12-02/docs': 'rejected' } }));
  assert.equal(cmdLedger(run), 0);
  merged = mergeFindings(run);
  assert.equal(merged.total, 2);
  assert.equal(merged.skippedPrevious.length, 1);
  assert.equal(statusRows(run).find((r) => r.agent === 'skill-agent-reviewer').must, 1);
});

test('branch areas and anchor overlap', () => {
  assert.equal(branchArea('skills/x/SKILL.md'), 'skills');
  assert.equal(branchArea('.github/workflows/skill-evaluations.yml'), 'tests');
  assert.equal(branchArea('.codex-plugin/plugin.json'), 'plugins');
  assert.equal(branchArea('CONTRIBUTING.md'), 'root-files');
  assert.ok(anchorsOverlap('L10-20', '15-30'));
  assert.ok(!anchorsOverlap('L10-20', 'L21-30'));
});

test('GitHub heading slugs keep inline code text and number duplicates', () => {
  assert.equal(slugify('The tools (`scripts/`)'), 'the-tools-scripts');
  assert.equal(slugify('Installation — macOS'), 'installation--macos');
  const a = anchorsOf('# A\n## Setup\n```\n# not a heading\n```\n## Setup\n');
  assert.ok(a.has('setup') && a.has('setup-1') && !a.has('not-a-heading'));
});

test('checkLinks finds missing files and anchors but ignores external links', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'akr-links-'));
  fs.writeFileSync(path.join(dir, 'a.md'), '# Title\n[ok](b.md#real)\n[bad](b.md#nope)\n[gone](c.md)\n[web](https://x.y/#z)\n');
  fs.writeFileSync(path.join(dir, 'b.md'), '## Real\n');
  const { broken } = checkLinks(dir, []);
  assert.deepEqual(broken.map((b) => b.target).sort(), ['b.md#nope', 'c.md']);
});

test('--learn-legacy flags pre-rename DocumentDB Learn URLs only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'akr-learn-'));
  fs.writeFileSync(
    path.join(dir, 'a.md'),
    '[old](https://learn.microsoft.com/en-us/azure/cosmos-db/mongodb/vcore/introduction)\n' +
      '[new](https://learn.microsoft.com/en-us/azure/documentdb/overview)\n' +
      '[ru](https://learn.microsoft.com/azure/cosmos-db/mongodb/introduction)\n',
  );
  assert.equal(checkLinks(dir, []).legacy.length, 0);
  assert.deepEqual(checkLinks(dir, [], { learnLegacy: true }).legacy.map((l) => l.line), [1]);
});

test('frontmatter parser handles folded descriptions', () => {
  const { fields } = parseFrontmatter('---\nname: x\ndescription: >-\n  line one\n  line two\nlicense: MIT\n---\nbody\n');
  assert.equal(fields.description, 'line one line two');
  assert.equal(fields.license, 'MIT');
});
