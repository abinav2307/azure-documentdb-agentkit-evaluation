import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { configuration, runAgent, functionTool } from '../scripts/azure-client.mjs';
import { safePath, readTools, webURL, fetchPublic } from '../scripts/azure-tools.mjs';
import { AzureWorkflow, git, validateDraft, deferredDependencies, UPSTREAM_URL, FORK_URL, EVALUATION_URL, branchName, mapLimit, writeJSON } from '../scripts/azure-workflow.mjs';
import { argumentsFor } from '../scripts/review-azure.mjs';
import { findingId, statusRows, mergeFindings } from '../scripts/findings.mjs';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const config = {
  deployment: 'my-gpt-6.1-sol', reviewDeployment: 'my-gpt-6.1-sol', concurrency: 2,
  maxTurns: 5, maxOutputTokens: 2000,
};
const finding = {
  agent: 'skill-agent-reviewer', file: 'skills/vector-search/SKILL.md', anchor: 'old guidance',
  area: 'correctness', rule: 'R2.1: incorrect guidance', severity: 'must',
  problem: 'old guidance is incorrect', why: 'Task cannot succeed', proposed_change: 'new guidance',
  evidence: 'Fixture evidence, not a live service claim.',
};
const findingWithId = { ...finding, id: findingId(finding) };
const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'akr-azure-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

test('Git worktree checkout supports Windows paths longer than 260 characters', async (t) => {
  const root = temp(t);
  const source = path.join(root, 'source');
  fs.mkdirSync(source);
  await git(source, ['init']);
  await git(source, ['config', 'core.longpaths', 'false']);
  const relative = path.join('a'.repeat(60), 'b'.repeat(60), 'benchmark_loaders.toml');
  write(path.join(source, relative), 'fixture = true\n');
  await git(source, ['add', '--all']);
  await git(source, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    'commit', '-m', 'Long-path fixture']);
  const worktree = path.join(root, 'worktrees', 'c'.repeat(100));
  assert.ok(path.join(worktree, relative).length > 260);
  await git(source, ['worktree', 'add', '--detach', worktree, 'HEAD']);
  assert.equal(fs.readFileSync(path.join(worktree, relative), 'utf8'), 'fixture = true\n');
  assert.equal((await git(worktree, ['status', '--porcelain'])).trim(), '');
});

test('Azure configuration requires an Azure endpoint and preserves the exact deployment name', () => {
  assert.throws(() => configuration({}), /Set AZURE/);
  for (const endpoint of ['http://r.openai.azure.com', 'https://r.openai.azure.com.evil.example',
    'https://user:secret@r.openai.azure.com', 'https://r.openai.azure.com/private', 'https://r.openai.azure.com/?key=x']) {
    assert.throws(() => configuration({ AZURE_OPENAI_ENDPOINT: endpoint, AZURE_OPENAI_DEPLOYMENT: 'custom' }));
  }
  const c = configuration({ AZURE_OPENAI_ENDPOINT: 'https://r.openai.azure.com/', AZURE_OPENAI_DEPLOYMENT: 'custom-gpt-6.1-sol' });
  assert.equal(c.endpoint, 'https://r.openai.azure.com/openai/v1/');
  assert.equal(c.reviewDeployment, 'custom-gpt-6.1-sol');
  assert.throws(() => configuration({ AZURE_OPENAI_ENDPOINT: c.endpoint, AZURE_OPENAI_DEPLOYMENT: 'x', AGENT_KIT_CONCURRENCY: '0' }));
  for (const name of ['AZURE_OPENAI_DEPLOYMENT', 'AZURE_OPENAI_REVIEW_DEPLOYMENT']) {
    assert.throws(() => configuration({
      AZURE_OPENAI_ENDPOINT: c.endpoint, AZURE_OPENAI_DEPLOYMENT: 'custom-gpt-6.1-sol',
      [name]: c.endpoint,
    }), new RegExp(`${name} must be an Azure deployment name, not a URL`));
  }
});

test('CLI makes execution exclusions explicit and cannot silently expand resumed scope', () => {
  assert.equal(argumentsFor(['--resume', 'azure-run', '--repair-dependencies'])['repair-dependencies'], true);
  assert.equal(argumentsFor(['--resume', 'azure-run', '--prepare-integration'])['prepare-integration'], true);
  assert.equal(argumentsFor(['--resume', 'azure-run', '--approve-integration', 'agentkit-validator-integration'])['approve-integration'],
    'agentkit-validator-integration');
  for (const args of [
    ['--repair-dependencies'], ['--resume', 'azure-run', '--repair-dependencies', '--dry-run'],
    ['--resume', 'azure-run', '--repair-dependencies', '--approve-pr', 'branch'],
    ['--resume', 'azure-run', '--repair-dependencies', '--go'],
    ['--prepare-integration'], ['--resume', 'azure-run', '--prepare-integration', '--dry-run'],
    ['--resume', 'azure-run', '--prepare-integration', '--approve-integration', 'branch'],
    ['--resume', 'azure-run', '--approve-integration', 'branch', '--no-exec'],
  ]) assert.throws(() => argumentsFor(args), /Choose one branch command/);
  assert.equal(argumentsFor(['--dry-run'])['no-exec'], undefined);
  assert.throws(() => argumentsFor(['--go', '--no-exec']), /requires --resume/);
  assert.throws(() => argumentsFor(['--resume', '..\\other']), /run id/);
  assert.throws(() => argumentsFor(['--resume', 'azure-run', '--skills', 'vector-search']), /cannot change/);
  assert.deepEqual(argumentsFor(['--dry-run', '--no-exec', '--skills', 'vector-search,full-text-search']).skills,
    ['vector-search', 'full-text-search']);
  assert.equal(argumentsFor(['--resume', 'azure-run', '--go']).go, true);
  assert.equal(argumentsFor(['--no-exec'])['dry-run'], undefined);
  assert.equal(argumentsFor(['--resume', 'azure-run', '--summary', 'agentkit-validator-documentdb-connection-skill']).summary,
    'agentkit-validator-documentdb-connection-skill');
  for (const args of [
    ['--list-branches'], ['--resume', 'azure-run', '--summary', 'x', '--approve-pr', 'y'],
    ['--resume', 'azure-run', '--approve-pr', 'x', '--dry-run'],
  ]) assert.throws(() => argumentsFor(args), /one branch command/);
});

test('Responses loop retains tool and encrypted reasoning history, validates Submit, and starts fresh', async () => {
  const requests = [];
  let step = 0;
  const client = { responses: { create: async (request) => {
    requests.push(structuredClone(request));
    step++;
    const output = step === 1 ? [
      { type: 'reasoning', id: 'r1', encrypted_content: 'encrypted' },
      { type: 'function_call', name: 'Read', arguments: '{"file":"a"}', call_id: 'c1' },
    ] : [{ type: 'function_call', name: 'Submit', arguments: '{"result":{"ok":true}}', call_id: `c${step}` }];
    return { status: 'completed', output };
  } } };
  const options = {
    client, model: config.deployment, instructions: 'review', task: 'task',
    tools: [functionTool('Read', 'read', { file: { type: 'string' } })],
    dispatch: async () => ({ text: 'evidence' }),
    validate: (r) => { assert.equal(r.ok, true); return r; },
  };
  assert.deepEqual(await runAgent(options), { ok: true });
  assert.equal(requests[0].model, 'my-gpt-6.1-sol');
  assert.equal(requests[0].store, false);
  assert.ok(requests[1].input.some((i) => i.encrypted_content === 'encrypted'));
  assert.ok(requests[1].input.some((i) => i.type === 'function_call_output' && i.output.includes('evidence')));
  await runAgent(options);
  assert.equal(requests[2].input.length, 1);
});

test('Responses loop reports incomplete responses and cannot accept malformed or unvalidated success', async () => {
  const options = { model: 'deployment', instructions: 'x', task: 'x', tools: [],
    dispatch: async () => {}, validate: () => { throw new Error('bad shape'); }, maxTurns: 2 };
  await assert.rejects(runAgent({ ...options, client: { responses: { create: async () =>
    ({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }) } } }), /max_output_tokens/);
  let calls = 0;
  await assert.rejects(runAgent({ ...options, client: { responses: { create: async () => {
    calls++;
    return { status: 'completed', output: [{ type: 'function_call', name: 'Submit', arguments: '{"result":{}}', call_id: `c${calls}` }] };
  } } } }), /turn budget/);
  assert.equal(calls, 2);
});

test('file tools reject traversal, credentials, symlinks, unknown roots, and mutation tools', async (t) => {
  const root = temp(t);
  write(path.join(root, 'a.md'), 'one\ntwo');
  for (const relative of ['..\\secret', '../secret', '.env', '.git/config', 'x/../../a', 'C:\\private', '/private']) {
    assert.throws(() => safePath(root, relative, { missing: true }));
  }
  const outside = temp(t);
  fs.symlinkSync(outside, path.join(root, 'link'), 'junction');
  assert.throws(() => safePath(root, 'link/secret', { missing: true }), /Symbolic/);
  const { dispatch, tools } = readTools({ repo: root });
  assert.equal(tools.some((tool) => ['Bash', 'Write', 'Edit', 'Agent'].includes(tool.name)), false);
  assert.deepEqual((await dispatch('Read', { root: 'repo', file: 'a.md', offset: 2, limit: 1 })).lines, ['2: two']);
  await assert.rejects(dispatch('Read', { root: '__proto__', file: 'a.md' }), /Unknown/);
  await assert.rejects(dispatch('Bash', { command: 'git push' }), /not allowed/);
  await assert.rejects(dispatch('Read', { root: 'repo', file: 'a.md', offset: -1 }), /pagination/);
});

test('web tools refuse private hosts and redirects outside the public allowlist', async () => {
  for (const url of ['http://learn.microsoft.com', 'https://127.0.0.1', 'https://169.254.169.254',
    'https://learn.microsoft.com.evil.example', 'https://secret@github.com']) assert.throws(() => webURL(url));
  await assert.rejects(fetchPublic('https://learn.microsoft.com/doc', async () =>
    new Response(null, { status: 302, headers: { location: 'https://localhost/secret' } })), /allowlist/);
  assert.equal((await fetchPublic('https://learn.microsoft.com/doc', async () => new Response('evidence'))).text, 'evidence');
});

test('draft validation rejects stale, unjustified, private, and conflicting edits before writing', (t) => {
  const root = temp(t);
  write(path.join(root, 'a.md'), 'old guidance\n');
  const base = { summary: 'fix', edits: [{ file: 'a.md', before: 'old guidance', after: 'new guidance', finding_ids: [findingWithId.id] }], rejected: [] };
  const valid = validateDraft(base, [findingWithId], root);
  assert.equal(valid.contents.get(path.join(root, 'a.md')), 'new guidance\n');
  assert.equal(fs.readFileSync(path.join(root, 'a.md'), 'utf8'), 'old guidance\n');
  assert.throws(() => validateDraft({ ...base, edits: [{ ...base.edits[0], before: 'stale' }] }, [findingWithId], root), /exactly once/);
  assert.throws(() => validateDraft({ ...base, edits: [{ ...base.edits[0], file: '.env' }] }, [findingWithId], root), /Private/);
  assert.throws(() => validateDraft({ ...base, edits: [{ ...base.edits[0], finding_ids: ['unknown'] }] }, [findingWithId], root), /known/);
  assert.throws(() => validateDraft({ ...base, rejected: [{ finding_id: findingWithId.id, reason: 'conflict' }] }, [findingWithId], root));
});

test('parallel job failures stop new scheduling and wait for in-flight work', async () => {
  const finished = [];
  await assert.rejects(mapLimit([0, 1, 2], 2, async (i) => {
    if (i === 0) throw new Error('job failed');
    await new Promise((resolve) => setTimeout(resolve, 10));
    finished.push(i);
  }), /job failed/);
  assert.deepEqual(finished, [1]);
});

async function fixture(t, { twoBranches = false, evaluationHasMain = false, liveMode = false,
  sharedFiles = false, essentialDependency = false, independentReference = false, branchChangelog = false,
  scope = 'legacy' } = {}) {
  const root = temp(t);
  const source = path.join(root, 'source');
  fs.mkdirSync(source);
  await git(source, ['init', '-b', 'main']);
  await git(source, ['config', 'user.name', 'Test']);
  await git(source, ['config', 'user.email', 'test@example.invalid']);
  for (const skill of ['vector-search', 'full-text-search']) write(path.join(source, 'skills', skill, 'SKILL.md'),
    `---\nname: ${skill}\ndescription: A test skill\n---\n# Test\nold guidance\n`);
  write(path.join(source, 'AGENTS.md'), 'first guidance\nsecond guidance\n');
  await git(source, ['add', '.']);
  await git(source, ['commit', '-m', 'fixture']);
  const fork = path.join(root, 'fork.git');
  await git(root, ['clone', '--bare', source, fork]);
  const evaluation = path.join(root, 'evaluation.git');
  await git(root, evaluationHasMain ? ['clone', '--bare', source, evaluation] : ['init', '--bare', evaluation]);
  const run = path.join(root, 'azure-test');
  fs.mkdirSync(run);
  const commands = [];
  const gitCommand = async (cwd, args) => {
    commands.push([...args]);
    if (args[0] === 'clone' && args[2] === EVALUATION_URL) {
      const result = await git(cwd, [...args.slice(0, 2), evaluation, ...args.slice(3)]);
      await git(args[3], ['config', 'user.name', 'Test']);
      await git(args[3], ['config', 'user.email', 'test@example.invalid']);
      return result;
    }
    if (args[0] === 'clone' && args[2] === UPSTREAM_URL) args = [...args.slice(0, 2), source, ...args.slice(3)];
    if (args[0] === 'remote' && args[1] === 'add' && args[3] === FORK_URL) args = [...args.slice(0, 3), fork];
    if (args.join(' ') === 'remote get-url --push --all fork') return FORK_URL;
    if (args.join(' ') === 'remote get-url --push --all origin' && cwd.endsWith('comparison-repo')) return EVALUATION_URL;
    if (args.join(' ') === 'remote get-url --push --all origin') return UPSTREAM_URL;
    return git(cwd, args);
  };
  const jobs = [];
  const secondFinding = { ...finding, file: 'skills/full-text-search/SKILL.md' };
  const secondId = findingId(secondFinding);
  const referenceFinding = { ...finding, file: 'skills/vector-search/reference.md', problem: 'Missing standalone reference' };
  const referenceId = findingId(referenceFinding);
  const agentCall = async (options) => {
    jobs.push(options.task);
    let result = { summary: 'Static review only. No shell checks ran.', findings: [], blocked: [] };
    if (options.task.startsWith('Draft group')) {
      const current = options.task.startsWith('Draft group skills-full-text-search.') ? secondFinding : finding;
      result = { summary: 'Fix vector guidance.\n\nFixture evidence; execution NOT tested.', edits: [
        { file: current.file, before: 'old guidance', after: 'new guidance', finding_ids: [findingId(current)] },
      ], rejected: [] };
      if (sharedFiles) result.edits.push({ file: 'AGENTS.md',
        before: current === secondFinding ? 'second guidance' : 'first guidance',
        after: current === secondFinding ? 'second fixed' : 'first fixed',
        finding_ids: [findingId(current)] });
      if (independentReference && current === finding) result.edits.push({
        file: referenceFinding.file, before: '', after: '# Standalone reference\nIndependent guidance.\n',
        finding_ids: [referenceId],
      });
      if (branchChangelog) result.edits.push({
        file: 'CHANGELOG.md', before: '', after: '# Changelog\n\nAll shared identifiers have been updated.\n',
        finding_ids: [...new Set(result.edits.flatMap((e) => e.finding_ids))],
      });
    } else if (options.task.startsWith('Reconcile integration')) {
      result = { summary: 'Reconcile shared guidance after upstream merges.', edits: [{
        file: 'AGENTS.md', before: 'first guidance\nsecond guidance\n', after: 'first fixed\nsecond fixed\n',
        finding_ids: [findingWithId.id, secondId],
      }], rejected: [] };
    } else if (options.task.startsWith('Perform the paper-only')) result.priorities = '# Fixture priorities';
    else if (options.task.startsWith('mode: inventory')) result.platforms = ['Claude Code', 'Copilot'];
    else if (options.task.startsWith('Review skill folder skills/vector-search.')) result.findings =
      independentReference ? [finding, referenceFinding] : [finding];
    else if (twoBranches && options.task.startsWith('Review skill folder skills/full-text-search.')) result.findings = [secondFinding];
    else if (options.task.startsWith('mode: revalidate')) result.resolved_ids =
      [findingWithId.id, secondId, referenceId].filter((id) => options.task.includes(id) &&
        !(essentialDependency && options.task.includes('Shared files') && id !== referenceId));
    return options.validate(result);
  };
  const workflow = new AzureWorkflow({ project, run, config, gitCommand, agentCall, print: () => {},
    live: liveMode ? { target: 'fixture-owned-cluster',
      ...(scope === 'skills' ? { backend: 'worker', info: { id: 'fixture-worker', platform: process.platform } } : {}) } : null,
    skillExecution: async (w, skill, repo, phase = 'baseline') => ({
      skill, phase, target: 'fixture-owned-cluster', status: 'pass', success_rate: '2/2', cleanup_pass: true, tasks: [],
      ...(w.state.execution_backend === 'worker' ? { backend: 'worker' } : {}),
      evidence_path: `exec/${phase}/${skill}/${phase === 'baseline' ? '' : `${'a'.repeat(64)}/`}results.json`,
    }),
    ask: async () => 'confirm' });
  await workflow.setup(undefined, { execEnabled: liveMode, scope });
  await git(workflow.repo, ['config', 'user.name', 'Test']);
  await git(workflow.repo, ['config', 'user.email', 'test@example.invalid']);
  await workflow.review();
  const plan = await workflow.draft();
  return { workflow, plan, run, commands, jobs, fork, evaluation, source };
}

test('all drafts are inventoried before shared files are isolated, and legacy worktrees are preserved on resume', async (t) => {
  const { workflow, plan, run, jobs } = await fixture(t, { twoBranches: true });
  const originalWorktrees = plan.branches.map((b) => b.worktree);
  for (const item of plan.branches) {
    const cache = path.join(run, 'runtime', 'drafts', `${item.area}.json`);
    const proposal = JSON.parse(fs.readFileSync(cache, 'utf8'));
    proposal.edits.push({ file: 'AGENTS.md', before: 'first guidance', after: `first fixed by ${item.area}`,
      finding_ids: proposal.edits[0].finding_ids });
    writeJSON(cache, proposal);
    write(path.join(item.worktree, 'AGENTS.md'), `first fixed by ${item.area}\nsecond guidance\n`);
    await git(item.worktree, ['add', '--', 'AGENTS.md']);
    item.files.push('AGENTS.md');
    const diff = await git(item.worktree, ['diff', workflow.state.upstream_sha, '--binary', '--full-index', '--no-ext-diff', '--no-textconv']);
    item.diff_sha256 = createHash('sha256').update(diff).digest('hex');
  }
  writeJSON(path.join(run, 'pr', 'plan.json'), plan);
  const before = jobs.filter((task) => task.startsWith('Draft group')).length;
  const recovered = await workflow.draft();
  assert.deepEqual(recovered.deferred.files, ['AGENTS.md']);
  assert.equal(jobs.filter((task) => task.startsWith('Draft group')).length, before);
  for (const item of recovered.branches) {
    assert.ok(item.layout_key);
    assert.deepEqual(item.files, [item.area === 'skills-vector-search' ? finding.file : 'skills/full-text-search/SKILL.md']);
    assert.equal(fs.readFileSync(path.join(item.worktree, 'AGENTS.md'), 'utf8'), 'first guidance\nsecond guidance\n');
    assert.equal(item.validation_pass, true);
    assert.match(workflow.summary(recovered, item.branch), /Shared-file changes deferred/);
    assert.doesNotMatch(workflow.summary(recovered, item.branch), /### \d+\. AGENTS.md/);
  }
  for (const wt of originalWorktrees) assert.match(fs.readFileSync(path.join(wt, 'AGENTS.md'), 'utf8'), /first fixed by/);
  assert.ok(fs.existsSync(path.join(run, 'runtime', 'pre-integration-plan.json')));
  const calls = jobs.length;
  await workflow.draft();
  assert.equal(jobs.length, calls);
  fs.appendFileSync(path.join(recovered.branches[0].worktree, finding.file), '\nmanual edit');
  await assert.rejects(workflow.draft(), /unstaged/);
});

test('cached cross-skill proposals are consolidated by owner, revalidated and recovered without losing native drafts', async (t) => {
  const { workflow, plan, run, jobs } = await fixture(t, {
    twoBranches: true, sharedFiles: true, liveMode: true,
  });
  const owner = plan.branches.find((b) => b.area === 'skills-vector-search');
  const source = plan.branches.find((b) => b.area === 'skills-full-text-search');
  const nativePath = path.join(run, 'runtime', 'drafts', `${owner.area}.json`);
  const nativeText = fs.readFileSync(nativePath, 'utf8');
  const sourcePath = path.join(run, 'runtime', 'drafts', `${source.area}.json`);
  const sourceDraft = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  const secondId = findingId({ ...finding, file: 'skills/full-text-search/SKILL.md' });
  sourceDraft.edits.push({ file: finding.file, before: 'old guidance', after: 'incoming guidance',
    finding_ids: [secondId] });
  writeJSON(sourcePath, sourceDraft);
  const deferred = JSON.parse(fs.readFileSync(path.join(run, 'pr', 'deferred.json'), 'utf8'));
  const originalCall = workflow.agentCall;
  const calls = [];
  let mode = 'sibling';
  workflow.agentCall = (options) => {
    if (!options.task.startsWith('Consolidate owned skill')) return originalCall(options);
    calls.push(options.task);
    const ids = [findingWithId.id, secondId];
    if (mode === 'sibling') return options.validate({ summary: 'Wrong owner', edits: [{
      file: 'skills/full-text-search/SKILL.md', before: 'old guidance', after: 'wrong', finding_ids: ids,
    }], rejected: [] });
    if (mode === 'unrelated') return options.validate({ summary: 'Unrelated file', edits: [{
      file: 'unrelated.md', before: '', after: 'wrong', finding_ids: ids,
    }], rejected: [] });
    return options.validate({ summary: 'Combine native and incoming corrections.', edits: [{
      file: finding.file, before: 'old guidance', after: 'combined guidance', finding_ids: ids,
    }, {
      file: 'AGENTS.md', before: 'first guidance', after: 'first fixed', finding_ids: ids,
    }], rejected: [] });
  };
  await assert.rejects(workflow.draft(), /Ownership consolidation cannot edit another skill/);
  mode = 'unrelated';
  await assert.rejects(workflow.draft(), /unrelated supporting files/);
  mode = 'valid';
  const live = [];
  const execute = workflow.skillExecution;
  workflow.skillExecution = async (...args) => { live.push(args[1]); return execute(...args); };
  const before = jobs.filter((task) => task.startsWith('Draft group')).length;
  const recovered = await workflow.draft();
  const routedOwner = recovered.branches.find((b) => b.area === owner.area);
  const routedSource = recovered.branches.find((b) => b.area === source.area);
  assert.ok(routedOwner.ownership_key);
  assert.deepEqual(routedSource.routed_files, [finding.file]);
  assert.deepEqual(routedOwner.files, [finding.file]);
  assert.deepEqual(routedSource.files, ['skills/full-text-search/SKILL.md']);
  assert.equal(fs.readFileSync(path.join(routedOwner.worktree, finding.file), 'utf8').includes('combined guidance'), true);
  assert.match(fs.readFileSync(path.join(owner.worktree, finding.file), 'utf8'), /new guidance/);
  assert.equal(fs.readFileSync(nativePath, 'utf8'), nativeText);
  assert.deepEqual(JSON.parse(fs.readFileSync(sourcePath, 'utf8')), sourceDraft);
  assert.deepEqual(live.sort(), ['full-text-search', 'vector-search']);
  assert.deepEqual(recovered.deferred.files, ['AGENTS.md']);
  assert.ok(fs.existsSync(path.join(run, 'runtime', 'deferred-history', `${deferred.signature}.json`)));
  assert.ok(workflow.summary(recovered, routedOwner.branch).includes('combined guidance'));
  assert.ok(workflow.summary(recovered, routedSource.branch).includes('Cross-skill edits routed'));
  assert.equal(jobs.filter((task) => task.startsWith('Draft group')).length, before);
  assert.equal(calls.length, 3);
  const jobCount = jobs.length;
  await workflow.draft();
  assert.equal(calls.length, 3);
  assert.equal(jobs.length, jobCount);
  workflow.state.skills = ['full-text-search'];
  await assert.rejects(workflow.draft(), /unselected skill vector-search/);
});

test('a skill can send and receive routed edits without cascading proposals between owners', async (t) => {
  const { workflow, run, plan } = await fixture(t, { twoBranches: true });
  const ids = [findingWithId.id, findingId({ ...finding, file: 'skills/full-text-search/SKILL.md' })];
  for (const item of plan.branches) {
    const cache = path.join(run, 'runtime', 'drafts', `${item.area}.json`);
    const proposal = JSON.parse(fs.readFileSync(cache, 'utf8'));
    proposal.edits.push({
      file: item.area === 'skills-vector-search' ? 'skills/full-text-search/SKILL.md' : finding.file,
      before: 'old guidance', after: 'incoming correction', finding_ids: proposal.edits[0].finding_ids,
    });
    writeJSON(cache, proposal);
  }
  const call = workflow.agentCall;
  const owners = [];
  workflow.agentCall = (options) => {
    if (!options.task.startsWith('Consolidate owned skill')) return call(options);
    const area = options.task.startsWith('Consolidate owned skill skills-vector-search.') ?
      'skills-vector-search' : 'skills-full-text-search';
    owners.push(area);
    return options.validate({ summary: `Consolidated ${area}`, edits: [{
      file: `skills/${area.slice(7)}/SKILL.md`, before: 'old guidance', after: 'combined correction', finding_ids: ids,
    }], rejected: [] });
  };
  const recovered = await workflow.draft();
  assert.deepEqual(owners.sort(), ['skills-full-text-search', 'skills-vector-search']);
  for (const item of recovered.branches) {
    assert.equal(item.files.length, 1);
    assert.equal(item.files[0], `skills/${item.area.slice(7)}/SKILL.md`);
    assert.equal(item.routed_files.length, 1);
    assert.ok(item.validation_pass);
  }
  await workflow.draft();
  assert.equal(owners.length, 2);
});

test('integration requires exact upstream merges, fresh revalidation, and separate explicit push approval', async (t) => {
  const { workflow, plan, run, commands, fork, source } = await fixture(t, { twoBranches: true, sharedFiles: true });
  assert.deepEqual(plan.deferred.files, ['AGENTS.md']);
  assert.ok(plan.branches.every((b) => !b.files.includes('AGENTS.md')));
  await assert.rejects(workflow.prepareIntegration(plan), /must pass validation, be pushed/);
  await workflow.publishBranches(plan);
  await assert.rejects(workflow.requireMergedDependencies(plan), /no recorded upstream PR/);
  const statuses = new Map();
  let number = 1;
  for (const item of plan.branches) {
    const url = `${UPSTREAM_URL}/pull/${number++}`;
    writeJSON(path.join(run, 'pr', `opened-${item.area}.json`), { url, commit: item.published_sha });
    statuses.set(url, { url, state: 'OPEN', baseRefName: 'main', headRefOid: item.published_sha,
      headRepositoryOwner: { login: 'abinav2307' }, headRepository: { name: 'documentdb-agent-kit' },
      mergeCommit: { oid: item.published_sha } });
  }
  workflow.githubCommand = async (exe, args) => ({ stdout: JSON.stringify(statuses.get(args[2])) });
  await assert.rejects(workflow.prepareIntegration(plan), /not the expected merged/);
  for (const pr of statuses.values()) pr.state = 'MERGED';
  await assert.rejects(workflow.prepareIntegration(plan), /not present in current upstream/);
  for (const [i, item] of plan.branches.entries()) {
    await git(source, ['fetch', fork, item.branch]);
    // Squash merges must be recognized without requiring the original head to be an ancestor.
    await git(source, ['merge', '--squash', 'FETCH_HEAD']);
    await git(source, ['commit', '-m', `Squash fixture ${i}`]);
    statuses.get(`${UPSTREAM_URL}/pull/${i + 1}`).mergeCommit.oid = (await git(source, ['rev-parse', 'HEAD'])).trim();
  }
  const firstPR = statuses.values().next().value;
  const correctHead = firstPR.headRefOid;
  firstPR.headRefOid = '0'.repeat(40);
  await assert.rejects(workflow.prepareIntegration(plan), /not the expected merged/);
  firstPR.headRefOid = correctHead;
  const manifestPath = path.join(run, 'pr', 'deferred.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  writeJSON(manifestPath, { ...manifest, findings: [] });
  await assert.rejects(workflow.prepareIntegration(plan), /manifest changed/);
  writeJSON(manifestPath, manifest);
  const agentCall = workflow.agentCall;
  workflow.agentCall = (options) => options.task.startsWith('Reconcile integration')
    ? options.validate({ summary: 'Out of scope', edits: [{
      file: finding.file, before: 'new guidance', after: 'unauthorized',
      finding_ids: [findingWithId.id, findingId({ ...finding, file: 'skills/full-text-search/SKILL.md' })],
    }], rejected: [] })
    : agentCall(options);
  await assert.rejects(workflow.prepareIntegration(plan), /only deferred shared files/);
  workflow.agentCall = agentCall;
  const prepared = await workflow.prepareIntegration(plan);
  assert.equal(prepared.validation_pass, true);
  assert.equal(prepared.deferred, true);
  assert.deepEqual(prepared.files, ['AGENTS.md']);
  assert.equal((await git(prepared.worktree, ['rev-parse', 'HEAD'])).trim(), prepared.base_sha);
  assert.equal(fs.readdirSync(path.join(run, 'approvals')).length, 0);
  const pushes = commands.filter((args) => args[0] === 'push').length;
  await workflow.publishBranches(plan);
  assert.equal(commands.filter((args) => args[0] === 'push').length, pushes + 2);
  assert.ok(!prepared.published_sha);
  await assert.rejects(workflow.approvePR(plan, prepared.branch), /committed and pushed/);
  // Upstream movement invalidates the prepared snapshot instead of silently publishing stale validation.
  write(path.join(source, 'upstream.md'), 'A later upstream change\n');
  await git(source, ['add', '--', 'upstream.md']);
  await git(source, ['commit', '-m', 'Upstream advance']);
  await assert.rejects(workflow.publishBranches(plan, prepared.branch), /Upstream changed/);
  const fresh = await workflow.prepareIntegration(plan);
  assert.notEqual(fresh.base_sha, prepared.base_sha);
  const validation = path.join(run, 'validation', `${fresh.area}.json`);
  const checks = JSON.parse(fs.readFileSync(validation, 'utf8'));
  writeJSON(validation, { ...checks, pass: false });
  await assert.rejects(workflow.publishBranches(plan, fresh.branch), /validation failed/);
  writeJSON(validation, checks);
  fs.appendFileSync(path.join(fresh.worktree, 'AGENTS.md'), 'manual edit\n');
  await assert.rejects(workflow.publishBranches(plan, fresh.branch), /unstaged/);
  write(path.join(fresh.worktree, 'AGENTS.md'), 'first fixed\nsecond fixed\n');
  await workflow.publishBranches(plan, fresh.branch);
  assert.ok(fresh.published_sha);
  assert.equal(JSON.parse(fs.readFileSync(path.join(run, 'approvals', 'integration.json'))).diff_sha256, fresh.diff_sha256);
  const changed = (await git(path.dirname(fork), ['--git-dir', fork, 'diff',
    fresh.base_sha, fresh.branch, '--name-only'])).trim();
  assert.equal(changed, 'AGENTS.md');
  assert.ok(commands.filter((args) => args[0] === 'push').every((args) => args[1] === 'fork'));
  workflow.openPR = async () => `${UPSTREAM_URL}/pull/999999`;
  await workflow.approvePR(plan, fresh.branch);
  workflow.githubCommand = async () => { throw new Error('Already-opened approval must not repeat network checks'); };
  await workflow.approvePR(plan, fresh.branch);
  const listing = [];
  workflow.print = (line) => listing.push(line);
  workflow.listBranches(plan);
  assert.ok(listing.some((line) => line.includes(fresh.published_sha)));
  assert.ok(!listing.some((line) => line.includes('LOCAL ONLY')));
});

test('dependency closure keeps whole-file edit chains together without coupling unrelated changelog findings', () => {
  const proposals = new Map([['skill', { edits: [
    { file: 'skills/a/reference.md', finding_ids: ['reference'] },
    { file: 'skills/a/SKILL.md', finding_ids: ['rename', 'wording'] },
    { file: 'skills/a/reference.md', finding_ids: ['wording'] },
    { file: 'AGENTS.md', finding_ids: ['rename'] },
    { file: 'independent.md', finding_ids: ['independent'] },
    { file: 'CHANGELOG.md', finding_ids: ['rename', 'independent'] },
  ] }]]);
  const deferred = deferredDependencies(proposals, ['AGENTS.md']);
  assert.deepEqual(deferred.files, ['AGENTS.md', 'skills/a/SKILL.md', 'skills/a/reference.md']);
  assert.equal(deferred.ids.has('reference'), true);
  assert.equal(deferred.ids.has('independent'), false);
  assert.deepEqual(deferredDependencies(new Map([['other', { edits: [
    { file: 'skills/a/SKILL.md', finding_ids: ['rename'] },
  ] }]]), ['AGENTS.md'], [{ id: 'rename', file: 'AGENTS.md' }]).files,
  ['AGENTS.md', 'skills/a/SKILL.md']);
});

test('dependency repair preserves drafts, narrows changelogs, and validates deferred skills only at final integration', async (t) => {
  const { workflow, plan, run, commands, jobs, fork, source } = await fixture(t, {
    twoBranches: true, sharedFiles: true, essentialDependency: true,
    independentReference: true, branchChangelog: true, liveMode: true,
  });
  assert.ok(plan.branches.every((b) => !b.validation_pass));
  const originals = plan.branches.map((b) => ({
    ...b, cache: fs.readFileSync(path.join(run, 'runtime', 'drafts', `${b.area}.json`), 'utf8'),
  }));
  const liveCalls = [];
  const execution = workflow.skillExecution;
  workflow.skillExecution = async (...args) => { liveCalls.push([args[1], args[3]]); return execution(...args); };
  const repaired = await workflow.draft({ deferDependencies: true });
  assert.deepEqual(repaired.deferred.files, ['AGENTS.md', 'skills/full-text-search/SKILL.md', finding.file]);
  const independent = repaired.branches.find((b) => b.area === 'skills-vector-search');
  const empty = repaired.branches.find((b) => b.area === 'skills-full-text-search');
  assert.equal(independent.validation_pass, true);
  assert.deepEqual(independent.files, ['skills/vector-search/reference.md', 'CHANGELOG.md']);
  assert.equal(empty.has_changes, false);
  assert.equal(liveCalls.length, 1);
  assert.equal(fs.readFileSync(path.join(independent.worktree, finding.file), 'utf8').includes('old guidance'), true);
  assert.doesNotMatch(workflow.summary(repaired, independent.branch), /All shared identifiers have been updated/);
  assert.match(workflow.summary(repaired, independent.branch), /Standalone reference/);
  assert.equal(repaired.rejected.length, 0);
  for (const original of originals) {
    assert.equal(fs.readFileSync(path.join(run, 'runtime', 'drafts', `${original.area}.json`), 'utf8'), original.cache);
    assert.equal(fs.readFileSync(path.join(original.worktree, finding.file), 'utf8').includes(
      original.area === 'skills-vector-search' ? 'new guidance' : 'old guidance'), true);
  }
  const jobCount = jobs.length;
  await workflow.draft({ deferDependencies: true });
  assert.equal(jobs.length, jobCount);
  assert.equal(liveCalls.length, 1);
  assert.equal(commands.some((args) => args[0] === 'push' || args[0] === 'commit'), false);
  await assert.rejects(workflow.prepareIntegration(repaired), /must pass validation, be pushed/);
  await workflow.publishBranches(repaired);
  assert.equal(commands.filter((args) => args[0] === 'push').length, 1);
  await git(source, ['fetch', fork, independent.branch]);
  await git(source, ['merge', '--squash', 'FETCH_HEAD']);
  await git(source, ['commit', '-m', 'Merge independent reference']);
  const url = `${UPSTREAM_URL}/pull/42`;
  writeJSON(path.join(run, 'pr', `opened-${independent.area}.json`), { url, commit: independent.published_sha });
  workflow.githubCommand = async () => ({ stdout: JSON.stringify({
    url, state: 'MERGED', baseRefName: 'main', headRefOid: independent.published_sha,
    headRepositoryOwner: { login: 'abinav2307' }, headRepository: { name: 'documentdb-agent-kit' },
    mergeCommit: { oid: (await git(source, ['rev-parse', 'HEAD'])).trim() },
  }) });
  const agentCall = workflow.agentCall;
  workflow.agentCall = (options) => options.task.startsWith('Reconcile integration') ?
    options.validate({ summary: 'Apply the recorded atomic identifier changes.',
      edits: repaired.deferred.sources.flatMap((s) => s.edits), rejected: [] }) : agentCall(options);
  const prepared = await workflow.prepareIntegration(repaired);
  assert.equal(prepared.validation_pass, true);
  assert.equal(liveCalls.filter(([, phase]) => phase === `draft-${prepared.area}`).length, 2);
  const validationFile = path.join(run, 'validation', `${prepared.area}.json`);
  const checks = JSON.parse(fs.readFileSync(validationFile, 'utf8'));
  assert.equal(Object.keys(checks.live_skills).length, 2);
  workflow.checkIsolation(repaired, prepared.area, prepared.files);
  assert.throws(() => workflow.checkIsolation(repaired, prepared.area, ['unplanned.md']), /Integration scope/);
  checks.live_skills['vector-search'].cleanup_pass = false;
  writeJSON(validationFile, checks);
  const pushes = commands.filter((args) => args[0] === 'push').length;
  await assert.rejects(workflow.publishBranches(repaired, prepared.branch), /passing post-edit evidence/);
  assert.equal(commands.filter((args) => args[0] === 'push').length, pushes);
  checks.live_skills['vector-search'].cleanup_pass = true;
  writeJSON(validationFile, checks);
  await workflow.publishBranches(repaired, prepared.branch);
  assert.ok(prepared.published_sha);
});

test('dependency repair refuses published snapshots instead of silently repartitioning them', async (t) => {
  const { workflow, plan } = await fixture(t, { twoBranches: true, sharedFiles: true });
  await workflow.publishBranches(plan);
  await assert.rejects(workflow.draft({ deferDependencies: true }), /cannot be repartitioned/);
});

test('essential deferred dependencies prevent independent branches from being published', async (t) => {
  const { workflow, plan, commands } = await fixture(t, {
    twoBranches: true, sharedFiles: true, essentialDependency: true,
  });
  assert.ok(plan.branches.every((b) => !b.validation_pass));
  await workflow.publishBranches(plan);
  assert.equal(commands.some((args) => args[0] === 'push' || args[0] === 'commit'), false);
  await assert.rejects(workflow.prepareIntegration(plan), /must pass validation/);
});

test('offline workflow reviews every skill, orders human reviews, drafts and revalidates without commits', async (t) => {
  const { workflow, plan, run, commands, jobs } = await fixture(t);
  assert.deepEqual(workflow.state.skills, ['full-text-search', 'vector-search']);
  assert.equal(workflow.state.exec_enabled, false);
  assert.equal(plan.branches.length, 1);
  assert.equal(plan.branches[0].validation_pass, true);
  assert.match(fs.readFileSync(path.join(plan.branches[0].worktree, finding.file), 'utf8'), /new guidance/);
  assert.match(fs.readFileSync(path.join(run, 'validation.md'), 'utf8'), /No skill execution/);
  assert.ok(jobs.findIndex((s) => s.startsWith('Review skill folder skills/vector-search.')) <
    jobs.findIndex((s) => s.startsWith('Review skill folder skills/vector-search,')));
  assert.equal(commands.some((args) => ['push', 'commit'].includes(args[0])), false);
  assert.equal(fs.readdirSync(path.join(run, 'approvals')).length, 0);
  assert.equal((await git(workflow.repo, ['status', '--porcelain'])).trim(), '');
});

test('new skills-only runs omit repository-wide agents and reports and reject scope expansion', async (t) => {
  const { workflow, plan, run, commands, jobs } = await fixture(t, { scope: 'skills', twoBranches: true });
  assert.equal(workflow.state.scope, 'skills');
  assert.ok(plan.branches.every((b) => b.area.startsWith('skills-')));
  assert.deepEqual(statusRows(run).map((row) => row.agent),
    ['skill-agent-reviewer', 'skill-human-reviewer', 'skill-execution-tester']);
  assert.equal(fs.existsSync(path.join(run, 'platforms.json')), false);
  assert.equal(fs.existsSync(path.join(run, 'priorities.md')), false);
  assert.equal(jobs.some((job) => /paper-only|mode: inventory|repository-wide scope/.test(job)), false);
  const before = commands.length;
  await workflow.publishComparison();
  assert.equal(commands.length, before);
  write(path.join(run, 'findings', 'docs-reviewer.jsonl'), JSON.stringify({
    ...findingWithId, agent: 'docs-reviewer', file: 'README.md',
  }) + '\n');
  assert.equal(mergeFindings(run).branches['root-files'], undefined);
  workflow.agentCall = async (options) => options.validate({
    summary: 'Wrong scope', findings: [{ ...finding, file: 'README.md' }], blocked: [],
  });
  await assert.rejects(workflow.reviewJob('skill-agent-reviewer', 'vector-search', 'A new uncached review'),
    /Skills-only reviewers/);
});

test('new worker-backed skill branches cannot publish using substituted bounded execution evidence', async (t) => {
  const { workflow, plan, run, commands } = await fixture(t, { scope: 'skills', liveMode: true });
  assert.equal(workflow.state.execution_backend, 'worker');
  const branch = plan.branches[0];
  const file = path.join(run, 'validation', `${branch.area}.json`);
  const checks = JSON.parse(fs.readFileSync(file, 'utf8'));
  checks.live.backend = 'bounded';
  writeJSON(file, checks);
  await assert.rejects(workflow.publishBranches(plan), /passing post-edit evidence/);
  assert.equal(commands.some((args) => args[0] === 'commit' || args[0] === 'push'), false);
  checks.live.backend = 'worker';
  writeJSON(file, checks);
  await workflow.publishBranches(plan);
  assert.ok(branch.published_sha);
});

test('publishing commits/pushes only to the fork without prompts, PRs or ledger approval', async (t) => {
  const { workflow, plan, run, commands, fork } = await fixture(t);
  workflow.ask = async () => { throw new Error('No Gate 1 prompts'); };
  workflow.openPR = async () => { throw new Error('PR must not be opened by publication'); };
  await workflow.publishBranches(plan);
  assert.ok(commands.some((a) => a[0] === 'commit'));
  assert.deepEqual(commands.filter((a) => a[0] === 'push'), [
    ['push', 'fork', `${plan.branches[0].branch}:refs/heads/${plan.branches[0].branch}`],
  ]);
  const commit = await git(path.dirname(fork), ['--git-dir', fork, 'log', '-1', '--format=%B', plan.branches[0].branch]);
  assert.match(commit, /Co-authored-by: Copilot/);
  assert.equal(fs.readdirSync(path.join(run, 'approvals')).length, 0);
  assert.equal(fs.existsSync(path.join(path.dirname(run), 'ledger.jsonl')), false);
  const summary = workflow.summary(plan, plan.branches[0].branch);
  for (const expected of [finding.problem, finding.why, finding.evidence, 'old guidance', 'new guidance', 'NOT tested',
    plan.branches[0].published_sha]) assert.ok(summary.includes(expected), expected);
  const offline = await promisify(execFile)(process.execPath, [
    path.join(project, 'review-kit', 'scripts', 'review-azure.mjs'), '--resume', path.basename(run),
    '--summary', plan.branches[0].branch,
  ], { env: { ...process.env, AGENT_KIT_REVIEW_ROOT: path.dirname(run),
    AZURE_OPENAI_ENDPOINT: '', AZURE_OPENAI_DEPLOYMENT: '', AZURE_OPENAI_API_KEY: '' } });
  assert.ok(offline.stdout.includes(summary.trim()));
  const proposalFile = path.join(run, 'runtime', 'drafts', `${plan.branches[0].area}.json`);
  const proposal = JSON.parse(fs.readFileSync(proposalFile, 'utf8'));
  proposal.edits[0].before = '```js\nold guidance\n```';
  writeJSON(proposalFile, proposal);
  assert.ok(workflow.summary(plan, plan.branches[0].branch).includes('Before:\n````\n```js\nold guidance\n```\n````'));
  await workflow.publishBranches(plan);
  assert.equal(commands.filter((a) => a[0] === 'commit').length, 1);
});

test('modified drafts, failed validation and foreign push remotes cannot be published', async (t) => {
  const { workflow, plan, commands } = await fixture(t);
  plan.branches[0].validation_pass = false;
  await workflow.publishBranches(plan);
  assert.equal(commands.some((a) => ['commit', 'push'].includes(a[0])), false);
  plan.branches[0].validation_pass = true;
  const original = workflow.gitCommand;
  workflow.gitCommand = (cwd, args) => args[0] === 'remote' && args[1] === 'get-url'
    ? Promise.resolve(`${FORK_URL}\n${UPSTREAM_URL}`) : original(cwd, args);
  await assert.rejects(workflow.publishBranches(plan), /remote changed/);
  workflow.gitCommand = original;
  fs.appendFileSync(path.join(plan.branches[0].worktree, finding.file), '\nunreviewed change');
  await assert.rejects(workflow.publishBranches(plan), /unstaged/);
  assert.equal(commands.some((a) => ['commit', 'push'].includes(a[0])), false);
});

test('resume recovers a checkpointed draft without repeating agents or overwriting manual edits', async (t) => {
  const { workflow, run, jobs, plan, commands } = await fixture(t);
  const previousCalls = jobs.length;
  fs.unlinkSync(path.join(run, 'pr', 'plan.json'));
  workflow.state.draft_complete = false;
  workflow.saveRun();
  const resumed = new AzureWorkflow({
    project, run, config, gitCommand: workflow.gitCommand, agentCall: workflow.agentCall,
    print: () => {}, ask: async () => { throw new Error('Already confirmed platforms should not be asked again'); },
  });
  resumed.load();
  await resumed.review();
  const recovered = await resumed.draft();
  assert.equal(jobs.length, previousCalls);
  assert.equal(recovered.branches[0].diff_sha256, plan.branches[0].diff_sha256);
  assert.equal(commands.filter((a) => a[0] === 'worktree' && a[1] === 'add').length, 1);
  assert.equal(resumed.state.draft_complete, true);

  fs.unlinkSync(path.join(run, 'pr', 'plan.json'));
  fs.appendFileSync(path.join(plan.branches[0].worktree, finding.file), '\nmanual edit');
  await assert.rejects(resumed.draft(), /edited outside this runner/);
});

test('branch-specific PR approval opens once, records only that branch, and rejects changed fork commits', async (t) => {
  const { workflow, plan, run, commands, fork } = await fixture(t, { twoBranches: true });
  const name = plan.branches[0].branch;
  await assert.rejects(workflow.approvePR(plan, name), /committed and pushed/);
  await workflow.publishBranches(plan);
  const other = plan.branches[1];
  assert.equal(plan.branches.length, 2);
  assert.ok(other.published_sha);
  for (const item of plan.branches) {
    const changed = (await git(path.dirname(fork), ['--git-dir', fork, 'diff',
      workflow.state.upstream_sha, item.branch, '--name-only'])).trim();
    assert.equal(changed, item.files[0]);
  }
  let opened = 0;
  workflow.openPR = async (item) => {
    assert.equal(item.branch, name);
    opened++; return 'https://github.com/Azure/documentdb-agent-kit/pull/999999';
  };
  const remoteTip = workflow.remoteTip.bind(workflow);
  workflow.remoteTip = async () => 'different';
  await assert.rejects(workflow.approvePR(plan, name), /commit changed/);
  workflow.remoteTip = remoteTip;
  await workflow.approvePR(plan, name);
  assert.equal(opened, 1);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(run, 'approvals', 'prs.json')))), [name]);
  await workflow.approvePR(plan, name);
  assert.equal(opened, 1);
  assert.equal(commands.filter((a) => a[0] === 'commit').length, 2);
  assert.equal(fs.existsSync(path.join(run, 'pr', `opened-${other.area}.json`)), false);
  const ledger = fs.readFileSync(path.join(path.dirname(run), 'ledger.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(ledger.every((row) => row.branch === name));
});

test('skill/category names and file isolation are enforced, while tests proposals need no Gate 1', async (t) => {
  const { workflow, plan } = await fixture(t);
  assert.equal(branchName('skills-connection'), 'agentkit-validator-documentdb-connection-skill');
  assert.equal(branchName('docs'), 'agentkit-validator-docs');
  assert.equal(branchName('skills-documentdb-driver'), 'agentkit-validator-documentdb-driver-skill');
  assert.throws(() => branchName('../x'), /Invalid/);
  assert.throws(() => workflow.checkIsolation(plan, 'skills-full-text-search', [finding.file]), /another skill/);
  plan.branches[0].files.push('support.md');
  assert.throws(() => workflow.checkIsolation(plan, 'docs', ['support.md']), /multiple branches/);
  plan.branches[0].files.pop();
  plan.branches[0].files.push('CHANGELOG.md');
  assert.doesNotThrow(() => workflow.checkIsolation(plan, 'skills-connection', ['CHANGELOG.md']));
  assert.doesNotThrow(() => workflow.checkIsolation(plan, 'docs', ['CHANGELOG.md']));
  assert.throws(() => workflow.checkIsolation(plan, 'docs', ['CHANGELOG.md', finding.file]), /another skill/);
  plan.branches[0].files.pop();
  plan.changes[0].requires_signoff = true;
  workflow.ask = async () => { throw new Error('No per-edit prompts'); };
  await workflow.publishBranches(plan);
  assert.ok(plan.branches[0].published_sha);
});

test('legacy saved branches are reused without inference; existing fork branch names are not overwritten', async (t) => {
  const { workflow, plan, run, fork, jobs } = await fixture(t);
  const item = plan.branches[0];
  const preferred = item.branch;
  const old = `review/${workflow.state.run_id}/${item.area}`;
  await git(item.worktree, ['branch', '-m', old]);
  item.branch = old;
  plan.changes[0].branch = old;
  await git(path.dirname(fork), ['--git-dir', fork, 'branch', preferred, workflow.state.upstream_sha]);
  const calls = jobs.length;
  await workflow.publishBranches(plan);
  assert.equal(item.branch, `${preferred}-${workflow.state.run_id}`);
  assert.equal(plan.changes[0].branch, item.branch);
  assert.equal(jobs.length, calls);
  assert.equal((await git(path.dirname(fork), ['--git-dir', fork, 'rev-parse', preferred])).trim(), workflow.state.upstream_sha);
  assert.equal(JSON.parse(fs.readFileSync(path.join(run, 'pr', 'plan.json'))).branches[0].branch, item.branch);
});

test('comparison publication pushes a single Markdown file to an isolated evaluation-repo branch, once', async (t) => {
  const { workflow, run, evaluation, commands } = await fixture(t);
  workflow.ask = async () => { throw new Error('No report approval prompt'); };
  await workflow.publishComparison();
  const report = JSON.parse(fs.readFileSync(path.join(run, 'runtime', 'comparison.json')));
  const files = (await git(path.dirname(evaluation), ['--git-dir', evaluation, 'ls-tree', '-r', '--name-only', report.branch])).trim();
  assert.equal(files, report.file);
  assert.match(report.url, /^https:\/\/github.com\/abinav2307\/azure-documentdb-agentkit-evaluation\/blob\//);
  const content = await git(path.dirname(evaluation), ['--git-dir', evaluation, 'show', `${report.branch}:${report.file}`]);
  assert.match(content, /Fixture priorities/);
  assert.match(content, /not executed/);
  assert.deepEqual(commands.filter((a) => a[0] === 'push'), [
    ['push', 'origin', `${report.branch}:refs/heads/${report.branch}`],
  ]);
  await workflow.publishComparison();
  assert.equal(commands.filter((a) => a[0] === 'commit').length, 1);
  fs.appendFileSync(path.join(run, 'pr', 'comparison-repo', report.file), '\nmanual edit');
  await assert.rejects(workflow.publishComparison(), /edited outside/);
});

test('comparison publication preserves an existing evaluation main and refuses unrelated staged files', async (t) => {
  const { workflow, run, evaluation } = await fixture(t, { evaluationHasMain: true });
  const baseline = (await git(path.dirname(evaluation), ['--git-dir', evaluation, 'rev-parse', 'main'])).trim();
  await workflow.publishComparison();
  const report = JSON.parse(fs.readFileSync(path.join(run, 'runtime', 'comparison.json')));
  const files = (await git(path.dirname(evaluation), ['--git-dir', evaluation, 'diff', 'main', report.branch, '--name-only'])).trim();
  assert.equal(files, report.file);
  assert.equal((await git(path.dirname(evaluation), ['--git-dir', evaluation, 'rev-parse', 'main'])).trim(), baseline);
  const checkout = path.join(run, 'pr', 'comparison-repo');
  write(path.join(checkout, 'unrelated.md'), 'Do not publish');
  await git(checkout, ['add', '--', 'unrelated.md']);
  await assert.rejects(workflow.publishComparison(), /Unexpected files/);
});

test('GitHub PR lookup filters the exact fork without unsupported owner-prefixed --head syntax', async (t) => {
  const root = temp(t);
  fs.mkdirSync(path.join(root, 'blocked'));
  const calls = [];
  const url = `${UPSTREAM_URL}/pull/999999`;
  let candidates = [{ url, headRepositoryOwner: { login: 'someone-else' }, headRepository: { name: 'documentdb-agent-kit' } }];
  const workflow = new AzureWorkflow({ project, run: root, print: () => {}, githubCommand: async (exe, args) => {
    calls.push(args);
    if (args[1] === 'list') return { stdout: JSON.stringify(candidates) };
    return { stdout: url };
  } });
  const item = { branch: 'agentkit-validator-docs', area: 'docs', worktree: root };
  assert.equal(await workflow.openPR(item, 'Title', 'body.md', 'compare-url'), url);
  assert.equal(calls[0][calls[0].indexOf('--head') + 1], item.branch);
  assert.equal(calls[1][calls[1].indexOf('--head') + 1], `abinav2307:${item.branch}`);
  candidates = [{ url, headRepositoryOwner: { login: 'abinav2307' }, headRepository: { name: 'documentdb-agent-kit' } }];
  assert.equal(await workflow.openPR(item, 'Title', 'body.md', 'compare-url'), url);
  assert.equal(calls.filter((args) => args[1] === 'create').length, 1);
  workflow.githubCommand = async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); };
  assert.equal(await workflow.openPR(item, 'Title', 'body.md', 'compare-url'), null);
  assert.match(fs.readFileSync(path.join(root, 'blocked', 'pr-agent.jsonl'), 'utf8'), /not installed/);
});

test('live runs integrate execution reviewers and require passing post-edit evidence before fork publication', async (t) => {
  const { workflow, plan, run, commands, jobs } = await fixture(t, { liveMode: true });
  assert.equal(workflow.state.exec_enabled, true);
  assert.ok(jobs.some((job) => job.startsWith('LIVE HOST EVIDENCE:')));
  const savedChecks = JSON.parse(fs.readFileSync(path.join(run, 'validation', `${plan.branches[0].area}.json`), 'utf8'));
  assert.ok(jobs.some((job) => job.startsWith('mode: revalidate') &&
    job.includes(`run:${savedChecks.live.evidence_path}`)));
  const validationFile = path.join(run, 'validation', `${plan.branches[0].area}.json`);
  const validation = JSON.parse(fs.readFileSync(validationFile, 'utf8'));
  assert.equal(validation.live.phase, `draft-${plan.branches[0].area}`);
  validation.live.status = 'blocked';
  writeJSON(validationFile, validation);
  await assert.rejects(workflow.publishBranches(plan), /lacks passing post-edit evidence/);
  assert.equal(commands.some((args) => args[0] === 'push'), false);
  validation.live.status = 'pass';
  writeJSON(validationFile, validation);
  await workflow.publishBranches(plan);
  assert.ok(plan.branches[0].published_sha);
  workflow.openPR = async () => 'https://github.com/Azure/documentdb-agent-kit/pull/999999';
  await workflow.approvePR(plan, plan.branches[0].branch);
  const body = fs.readFileSync(path.join(run, 'pr', 'drafts', `${plan.branches[0].area}.md`), 'utf8');
  assert.match(body, /Real Azure DocumentDB data-plane tasks: 2\/2, pass/);
  assert.equal(body.includes('fixture-owned-cluster'), false);
});

test('default workflow setup refuses to silently skip a missing live cluster', async () => {
  const workflow = new AzureWorkflow({ project, run: 'unused', config, gitCommand: async () => {
    throw new Error('Git must not run before preflight');
  } });
  await assert.rejects(workflow.setup(), /disposable worker/);
  await assert.rejects(workflow.setup(undefined, { scope: 'legacy' }), /Live DocumentDB preflight is required/);
});
