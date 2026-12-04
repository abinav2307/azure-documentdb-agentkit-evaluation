import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DocumentDBSession, mongoCommand, executeSkill, validateTasks } from '../scripts/azure-execution.mjs';

function fixture(t, { noWrite = false, blocked = false, cleanupFails = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'akr-live-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo');
  const skill = path.join(repo, 'skills', 'connection');
  fs.mkdirSync(skill, { recursive: true });
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '# Test skill\nInsert a synthetic record using an insert command.');
  const databases = new Map();
  const drops = [];
  const live = new DocumentDBSession({
    db: (name) => ({
      command: async (c) => {
        const docs = databases.get(name) || [];
        if (c.insert) { docs.push(...c.documents); databases.set(name, docs); return { ok: 1, n: c.documents.length }; }
        if (c.find) return { ok: 1, cursor: { firstBatch: docs } };
        if (c.count) return { ok: 1, n: docs.length };
        throw new Error('Unsupported mock command');
      },
      dropDatabase: async () => {
        if (cleanupFails) throw new Error('cleanup unavailable');
        drops.push(name); databases.delete(name);
      },
    }),
    close: async () => {},
  }, { target: 'fixture-owned-Azure-cluster', env: { DOCUMENTDB_PASSWORD: 'fixture-secret' } });
  const tasks = { tasks: ['write-read', 'persist-record'].map((id) => ({
    id, title: 'Insert record a with value 1.', blocked_reason: blocked ? 'Infrastructure task requires forbidden cluster changes.' : null,
    seed: [], checks: [
      { command: { find: 'records' }, path: ['cursor', 'firstBatch'], operator: 'equals', expected: [{ _id: 'a', value: 1 }] },
      { command: { count: 'records' }, path: ['n'], operator: 'equals', expected: 1 },
    ],
  })) };
  const calls = [];
  const workflow = {
    run: path.join(root, 'run'), repo, live, state: { run_id: 'azure-fixture' },
    config: { deployment: 'planner', reviewDeployment: 'runner', maxTurns: 5, maxOutputTokens: 2000 },
    usage: () => () => {},
    agentCall: async (call) => {
      calls.push(call);
      if (call.model === 'planner') return call.validate(structuredClone(tasks));
      assert.equal(call.task.includes('checks'), false);
      assert.equal(call.tools.some((tool) => ['WebFetch', 'Bash', 'Write'].includes(tool.name)), false);
      assert.ok((await call.dispatch('Read', { root: 'repo', file: 'SKILL.md' })).lines[0].includes('# Test skill'));
      await assert.rejects(call.dispatch('Read', { root: 'repo', file: '..\\tasks.json' }), /Private/);
      if (!noWrite) await call.dispatch('MongoCommand', {
        command: { insert: 'records', documents: [{ _id: 'a', value: 1 }] }, source: '# Test skill',
      });
      return call.validate({ task_completed: true, summary: 'Runner claims success', guesses: [], questions: [], deviations: [], stuck: [] });
    },
  };
  return { workflow, calls, live, tasks, drops, root };
}

test('MongoDB boundary denies foreign databases, server code, namespace escapes and mutation in verification', async () => {
  for (const command of [
    { dropDatabase: 1 }, { eval: 'evil' }, { insert: 'system.users', documents: [{}] },
    { find: 'records', $db: 'production' }, { find: 'records', filter: { $where: 'evil' } },
    { aggregate: 'records', pipeline: [{ $out: { db: 'production', coll: 'x' } }] },
    { aggregate: 'records', pipeline: [{ $facet: { x: [{ $merge: 'other' }] } }] },
    { aggregate: 'records', pipeline: [{ $lookup: { from: 'other', pipeline: [] } }] },
    { createUser: 'test' }, { renameCollection: 'records', to: 'production.records' },
  ]) assert.throws(() => mongoCommand(command));
  assert.throws(() => mongoCommand({ insert: 'records', documents: [{}] }, { readOnly: true }), /verification/);
  assert.throws(() => mongoCommand({ explain: { delete: 'records', deletes: [{}] } }), /verification/);
  const bounded = mongoCommand({ find: 'records' });
  assert.equal(bounded.limit, 50);
  assert.equal(bounded.maxTimeMS, 10000);
  let accessed = false;
  const live = new DocumentDBSession({ db: () => { accessed = true; } }, { target: 'test' });
  await assert.rejects(live.command('production', { find: 'records' }), /allocated/);
  await assert.rejects(live.drop('production'), /not allocated/);
  assert.equal(accessed, false);
});

test('live harness isolates task databases, verifies persistence independently, freezes checks and cleans up', async (t) => {
  const { workflow, calls, live, drops } = fixture(t);
  const result = await executeSkill(workflow, 'connection', workflow.repo);
  assert.equal(result.status, 'pass');
  assert.equal(result.success_rate, '2/2');
  assert.equal(drops.length, 2);
  assert.notEqual(drops[0], drops[1]);
  assert.equal(live.owned.size, 0);
  assert.equal(result.tasks[0].checks.every((c) => c.pass && c.exit_code === 0), true);
  const count = calls.length;
  await executeSkill(workflow, 'connection', workflow.repo);
  assert.equal(calls.length, count);
  fs.appendFileSync(path.join(workflow.repo, 'skills', 'connection', 'SKILL.md'), '\nChanged guidance.');
  const updated = await executeSkill(workflow, 'connection', workflow.repo, 'draft-skills-connection');
  assert.equal(updated.status, 'pass');
  assert.equal(calls.filter((c) => c.model === 'planner').length, 1);
  assert.equal(updated.tasks[0].checks[0].expected[0].value, 1);
  const transcript = fs.readFileSync(path.join(workflow.run, 'exec', 'baseline', 'connection', 'write-read', 'transcript.jsonl'), 'utf8');
  assert.match(transcript, /negative-control/);
  assert.match(transcript, /independent-verifier/);
});

test('changed drafts get separate evidence while legacy results and frozen acceptance checks are preserved', async (t) => {
  const { workflow, calls } = fixture(t);
  const baseline = await executeSkill(workflow, 'connection', workflow.repo);
  const taskFile = path.join(workflow.run, 'exec', 'baseline', 'connection', 'tasks.json');
  const frozen = fs.readFileSync(taskFile, 'utf8');
  const skillFile = path.join(workflow.repo, 'skills', 'connection', 'SKILL.md');
  fs.appendFileSync(skillFile, '\nFirst draft.');
  const first = await executeSkill(workflow, 'connection', workflow.repo, 'draft-skills-connection');
  const firstFile = path.join(workflow.run, first.evidence_path);
  const firstBytes = fs.readFileSync(firstFile, 'utf8');
  const legacyFile = path.join(path.dirname(path.dirname(firstFile)), 'results.json');
  fs.writeFileSync(legacyFile, firstBytes);
  const reusedLegacy = await executeSkill(workflow, 'connection', workflow.repo, 'draft-skills-connection');
  assert.equal(path.join(workflow.run, reusedLegacy.evidence_path), legacyFile);
  const reference = path.join(workflow.repo, 'skills', 'connection', 'reference.md');
  fs.writeFileSync(reference, 'Updated reference for the next draft.');
  const second = await executeSkill(workflow, 'connection', workflow.repo, 'draft-skills-connection');
  assert.notEqual(second.source_sha256, first.source_sha256);
  assert.notEqual(second.evidence_path, first.evidence_path);
  assert.equal(path.basename(path.dirname(path.join(workflow.run, second.evidence_path))), second.source_sha256);
  assert.equal(fs.readFileSync(firstFile, 'utf8'), firstBytes);
  assert.equal(fs.readFileSync(legacyFile, 'utf8'), firstBytes);
  assert.equal(fs.readFileSync(taskFile, 'utf8'), frozen);
  assert.equal(calls.filter((call) => call.model === 'planner').length, 1);
  assert.deepEqual(second.tasks.map((task) => task.checks.map(({ command, path, operator, expected }) =>
    ({ command, path, operator, expected }))),
  baseline.tasks.map((task) => task.checks.map(({ command, path, operator, expected }) =>
    ({ command, path, operator, expected }))));
  const count = calls.length;
  assert.equal((await executeSkill(workflow, 'connection', workflow.repo, 'draft-skills-connection')).evidence_path,
    second.evidence_path);
  assert.equal(calls.length, count);
  await assert.rejects(executeSkill(workflow, 'connection', workflow.repo), /baseline evidence does not match/);
});

test('versioned evidence never bypasses cluster, cleanup or incomplete-task guards', async (t) => {
  const { workflow, calls, live } = fixture(t);
  await executeSkill(workflow, 'connection', workflow.repo);
  fs.appendFileSync(path.join(workflow.repo, 'skills', 'connection', 'SKILL.md'), '\nDraft.');
  const draft = await executeSkill(workflow, 'connection', workflow.repo, 'draft-skills-connection');
  const resultFile = path.join(workflow.run, draft.evidence_path);
  const count = calls.length;
  workflow.live = { target: 'another-cluster' };
  await assert.rejects(executeSkill(workflow, 'connection', workflow.repo, 'draft-skills-connection'), /skill\/cluster/);
  workflow.live = live;
  fs.writeFileSync(resultFile, JSON.stringify({ ...draft, cleanup_pass: false }));
  fs.appendFileSync(path.join(workflow.repo, 'skills', 'connection', 'SKILL.md'), '\nAnother revision.');
  await assert.rejects(executeSkill(workflow, 'connection', workflow.repo, 'draft-skills-connection'), /cleanup failed/);
  fs.writeFileSync(resultFile, JSON.stringify(draft));
  const interrupted = path.join(path.dirname(path.dirname(resultFile)), '0'.repeat(64), 'interrupted-task');
  fs.mkdirSync(interrupted, { recursive: true });
  const ownership = path.join(interrupted, 'ownership.json');
  fs.writeFileSync(ownership, '{"database":"fixture-owned-only"}');
  await assert.rejects(executeSkill(workflow, 'connection', workflow.repo, 'draft-skills-connection'), /Incomplete live evidence/);
  assert.equal(fs.readFileSync(ownership, 'utf8'), '{"database":"fixture-owned-only"}');
  assert.equal(calls.length, count);
});

test('runner claims do not override failed read-back checks; unsupported tasks are blocked and cleanup failures fail', async (t) => {
  const failed = fixture(t, { noWrite: true });
  assert.equal((await executeSkill(failed.workflow, 'connection', failed.workflow.repo)).status, 'fail');
  assert.equal(failed.drops.length, 2);
  const blocked = fixture(t, { blocked: true });
  const result = await executeSkill(blocked.workflow, 'connection', blocked.workflow.repo);
  assert.equal(result.status, 'blocked');
  assert.equal(result.success_rate, '0/2');
  assert.equal(blocked.drops.length, 0);
  assert.equal(blocked.calls.length, 1);
  const cleanup = fixture(t, { cleanupFails: true });
  const dirty = await executeSkill(cleanup.workflow, 'connection', cleanup.workflow.repo);
  assert.equal(dirty.status, 'fail');
  assert.equal(dirty.cleanup_pass, false);
  await assert.rejects(cleanup.live.close(), /cleanup failed/);
});

test('invalid acceptance designs are rejected and pre-satisfied checks cannot certify a task', async (t) => {
  const { workflow, tasks, calls } = fixture(t);
  const invalid = structuredClone(tasks);
  invalid.tasks[0].checks[0] = { command: { ping: 1 }, path: ['ok'], operator: 'equals', expected: 1 };
  assert.throws(() => validateTasks(invalid), /not permitted/);
  for (const task of tasks.tasks) {
    task.checks[0].expected = [];
    task.checks[1].expected = 0;
  }
  const result = await executeSkill(workflow, 'connection', workflow.repo);
  assert.equal(result.status, 'blocked');
  assert.equal(calls.length, 1);
  assert.match(result.tasks[0].failure, /already pass/);
});
