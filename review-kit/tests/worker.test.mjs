import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { workerRequest, workerConfiguration } from '../scripts/skill-worker.mjs';
import { openWorker, workerProfile, executeWorkerSkill, validateWorkerTasks } from '../scripts/worker-execution.mjs';
import { writeJSON } from '../scripts/azure-workflow.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'akr-worker-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const remote = path.join(root, 'disposable');
  const repo = path.join(root, 'repo');
  const run = path.join(root, 'run');
  fs.mkdirSync(remote);
  fs.mkdirSync(run);
  fs.mkdirSync(path.join(repo, 'skills', 'query'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'skills', 'query', 'SKILL.md'), '# Query\nFilter and sort the supplied synthetic rows.\n');
  fs.writeFileSync(path.join(repo, 'asset.bin'), Buffer.from([0, 255, 17, 128]));
  const config = { id: 'test-worker', disposable: true, root: remote, capabilities: ['process'], environment_names: [] };
  const profileFile = path.join(root, 'profile.json');
  writeJSON(profileFile, { id: config.id, host: 'runner@test-worker.invalid', script: '/opt/review/skill-worker.mjs',
    config: '/opt/review/worker.json', capabilities: ['process'] });
  return { root, remote, repo, run, config, profileFile };
}
const command = (code) => ({ file: process.execPath, args: ['-e', code] });
const rows = JSON.stringify([{ id: 'a', amount: 10 }, { id: 'b', amount: 20 }, { id: 'c', amount: 5 }]);
function design() {
  return { tasks: ['Find qualifying orders newest first', 'Return the smallest order'].map((title, i) => ({
    id: `query-${i}`, title, capabilities: ['process'], blocked_reason: null,
    files: [{ path: 'app/rows.json', content: rows }], setup: [],
    verify: [{ command: command(`const assert=require('node:assert/strict');const rows=require('./rows.json');const query=require('./query.cjs');assert.deepEqual(query(rows),${i ? '["c"]' : '["b","a"]'});assert.equal(JSON.stringify(require('./rows.json')),${JSON.stringify(rows)});console.log('RESULTS_VERIFIED');`),
      stdout_includes: ['RESULTS_VERIFIED'] }],
    cleanup: [],
    cleanup_checks: [{ command: command(`const assert=require('node:assert/strict');assert.equal(JSON.stringify(require('./rows.json')),${JSON.stringify(rows)});console.log('NO_EXTERNAL_RESOURCES_DATA_UNCHANGED');`),
      stdout_includes: ['NO_EXTERNAL_RESOURCES_DATA_UNCHANGED'] }],
  })) };
}
async function workflowFixture(t) {
  const f = fixture(t);
  const requests = [];
  const live = await openWorker(f.profileFile, async (profile, req) => {
    requests.push(req);
    return workerRequest(f.config, req);
  });
  const calls = [];
  const workflow = {
    repo: f.repo, run: f.run, live, state: { documentdb_target: live.target }, config: { deployment: 'planner', reviewDeployment: 'runner' },
    usage: () => () => {},
    agentCall: async (options) => {
      calls.push({ model: options.model, task: options.task });
      if (options.model === 'planner') return options.validate(design());
      assert.equal(options.task.includes('RESULTS_VERIFIED'), false);
      const code = options.task === 'Return the smallest order' ?
        'module.exports=rows=>[rows.reduce((a,b)=>a.amount<b.amount?a:b).id];' :
        'module.exports=rows=>rows.filter(r=>r.amount>=10).sort((a,b)=>b.amount-a.amount).map(r=>r.id);';
      await options.dispatch('WorkerWrite', { path: 'app/query.cjs', content: code });
      const result = await options.dispatch('WorkerCommand', { command: command("console.log('application executed')"), source: '# Query — filter and sort', deviation: '' });
      assert.equal(result.exit_code, 0);
      return options.validate({ task_completed: true, summary: 'Executed query implementation', guesses: [], questions: [], deviations: [], stuck: [] });
    },
  };
  return { ...f, workflow, live, calls, requests };
}

test('full worker executes generated code and read-only outcomes with independent checks, frozen criteria and source-versioned evidence', async (t) => {
  const { workflow, calls, requests, remote, repo, run } = await workflowFixture(t);
  const baseline = await executeWorkerSkill(workflow, 'query', repo);
  assert.equal(baseline.status, 'pass');
  assert.equal(baseline.success_rate, '2/2');
  assert.equal(baseline.cleanup_pass, true);
  assert.deepEqual(fs.readdirSync(remote), []);
  const count = requests.length;
  await executeWorkerSkill(workflow, 'query', repo);
  assert.equal(requests.length, count);
  fs.appendFileSync(path.join(repo, 'skills', 'query', 'SKILL.md'), '\nClarify ordering.');
  const draft = await executeWorkerSkill(workflow, 'query', repo, 'draft-skills-query');
  assert.equal(draft.status, 'pass');
  assert.notEqual(draft.evidence_path, baseline.evidence_path);
  assert.equal(calls.filter((c) => c.model === 'planner').length, 1);
  assert.equal(calls.filter((c) => c.model === 'runner').length, 4);
  const transcript = fs.readFileSync(path.join(path.dirname(path.join(run, draft.evidence_path)), 'query-0', 'transcript.jsonl'), 'utf8');
  assert.match(transcript, /negative-control/);
  assert.match(transcript, /independent-verifier/);
  assert.match(transcript, /cleanup-verifier/);
  assert.match(transcript, /runner-source/);
  await assert.rejects(executeWorkerSkill(workflow, 'query', repo), /baseline source changed/);
});

test('worker failures stay failures regardless of runner claims; unavailable capabilities and invalid designs are distinct blockers', async (t) => {
  const { workflow, repo } = await workflowFixture(t);
  const original = workflow.agentCall;
  workflow.agentCall = async (options) => options.model === 'runner' ?
    options.validate({ task_completed: true, summary: 'False claim', guesses: [], questions: [], deviations: [], stuck: [] }) :
    original(options);
  const failed = await executeWorkerSkill(workflow, 'query', repo);
  assert.equal(failed.status, 'fail');
  assert.equal(failed.tasks[0].classification, 'acceptance_failure');
  assert.equal(failed.cleanup_pass, true);
});

test('worker reports pre-satisfied tests and missing capabilities without running a task agent', async (t) => {
  const { workflow, repo, calls } = await workflowFixture(t);
  workflow.agentCall = async (options) => {
    assert.equal(options.model, 'planner');
    const tasks = design();
    tasks.tasks[0].verify = [{ command: command("console.log('ALREADY')"), stdout_includes: ['ALREADY'] }];
    tasks.tasks[1].capabilities.push('azure');
    return options.validate(tasks);
  };
  const result = await executeWorkerSkill(workflow, 'query', repo);
  assert.equal(result.status, 'blocked');
  assert.equal(result.tasks[0].classification, 'test_design_defect');
  assert.equal(result.tasks[1].classification, 'unsupported_capability');
  assert.equal(result.cleanup_pass, true);
  assert.equal(calls.length, 0);
});

test('incomplete cleanup is preserved and blocks later source versions rather than being ignored', async (t) => {
  const { workflow, repo, run, requests } = await workflowFixture(t);
  const original = workflow.agentCall;
  workflow.agentCall = async (options) => {
    if (options.model !== 'planner') return original(options);
    const tasks = design();
    tasks.tasks[0].cleanup_checks = [{ command: command('process.exit(2)'), stdout_includes: ['GONE'] }];
    return options.validate(tasks);
  };
  const result = await executeWorkerSkill(workflow, 'query', repo);
  assert.equal(result.cleanup_pass, false);
  assert.equal(result.status, 'blocked');
  assert.equal(fs.existsSync(path.join(run, result.evidence_path)), true);
  const count = requests.length;
  fs.appendFileSync(path.join(repo, 'skills', 'query', 'SKILL.md'), '\nRevised.');
  await assert.rejects(executeWorkerSkill(workflow, 'query', repo, 'draft-skills-query'), /cleanup/);
  assert.equal(requests.length, count);
});

test('worker profile and capability preflight fail explicitly without localhost or shell-command fallback', async (t) => {
  const f = fixture(t);
  const profile = JSON.parse(fs.readFileSync(f.profileFile, 'utf8'));
  assert.throws(() => workerProfile({ ...profile, host: 'localhost' }), /Localhost/);
  assert.throws(() => workerProfile({ ...profile, script: '/opt/test;evil' }), /safe absolute/);
  assert.throws(() => workerConfiguration({ ...f.config, disposable: false }), /disposable/);
  assert.throws(() => workerConfiguration({ ...f.config, capabilities: ['process', 'azure'] }), /azure_scope/);
  await assert.rejects(openWorker(null), /AGENT_KIT_WORKER_PROFILE/);
  await assert.rejects(openWorker(f.profileFile, async () => ({ id: 'wrong' })), /identity/);
  const request = async (profile, req) => {
    const info = await workerRequest(f.config, req);
    info.probes.process.exit_code = 9;
    return info;
  };
  await assert.rejects(openWorker(f.profileFile, request), /preflight failed/);
});

test('worker constrains file paths, redacts configured secrets and records command timeout/nonzero exit', async (t) => {
  const f = fixture(t);
  const session = 'a'.repeat(32);
  await workerRequest(f.config, { action: 'prepare', session, files: [] });
  await assert.rejects(workerRequest(f.config, { action: 'write', session, path: 'app/../../escape', content: 'bad' }), /parent paths/);
  await assert.rejects(workerRequest(f.config, { action: 'release', session }), /independently verified/);
  const secretName = 'AKR_TEST_WORKER_SECRET';
  const previous = process.env[secretName];
  process.env[secretName] = 'synthetic-only-test-secret';
  t.after(() => { if (previous === undefined) delete process.env[secretName]; else process.env[secretName] = previous; });
  const config = { ...f.config, environment_names: [secretName] };
  const output = await workerRequest(config, { action: 'command', session,
    command: command(`console.log(process.env.${secretName});process.exit(3);`) });
  assert.equal(output.exit_code, 3);
  assert.equal(output.stdout.includes(process.env[secretName]), false);
  assert.match(output.stdout, /redacted/);
  const timeout = await workerRequest(f.config, { action: 'command', session,
    command: { ...command('setTimeout(()=>{},10000)'), timeout_ms: 50 } });
  assert.equal(timeout.timed_out, true);
  await workerRequest(f.config, { action: 'release', session, cleanup_verified: true });
});

test('worker task designs require meaningful executable checks and explicit cleanup verification', () => {
  const tasks = design();
  delete tasks.tasks[0].cleanup_checks;
  assert.throws(() => validateWorkerTasks(tasks), /cleanup checks/);
  const unsafe = design();
  unsafe.tasks[0].files[0].path = 'app/../../escape';
  assert.throws(() => validateWorkerTasks(unsafe), /app/);
});

test('worker JSON transport entry point preserves binary sources and rejects unknown sessions', (t) => {
  const f = fixture(t);
  const configFile = path.join(f.root, 'worker.json');
  writeJSON(configFile, f.config);
  const script = fileURLToPath(new URL('../scripts/skill-worker.mjs', import.meta.url));
  const invoke = (request) => {
    const result = spawnSync(process.execPath, [script, '--config', configFile], {
      input: JSON.stringify(request), encoding: 'utf8', windowsHide: true, timeout: 10000,
    });
    assert.equal(result.error, undefined);
    return { exit: result.status, ...JSON.parse(result.stdout) };
  };
  assert.equal(invoke({ action: 'inspect' }).result.id, f.config.id);
  const session = 'b'.repeat(32);
  const bytes = fs.readFileSync(path.join(f.repo, 'asset.bin'));
  assert.equal(invoke({ action: 'prepare', session, files: [{
    path: 'source/asset.bin', encoding: 'base64', content: bytes.toString('base64'),
  }] }).exit, 0);
  assert.deepEqual(fs.readFileSync(path.join(f.remote, session, 'source', 'asset.bin')), bytes);
  assert.equal(invoke({ action: 'command', session: 'c'.repeat(32), command: command('process.exit(0)') }).exit, 1);
  assert.equal(invoke({ action: 'release', session, cleanup_verified: true }).result.released, true);
});
