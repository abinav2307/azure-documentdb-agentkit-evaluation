#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { configuration, createClient, runAgent } from './azure-client.mjs';
import { connectLearn, inside } from './azure-tools.mjs';
import { AzureWorkflow, newRunDirectory, git } from './azure-workflow.mjs';
import { openDocumentDB } from './azure-execution.mjs';
import { openWorker } from './worker-execution.mjs';
import { redact } from './documentdb-cluster.mjs';

const HELP = `Standalone Azure OpenAI agent-kit review (Node.js 22+; no Claude Code)

npm run review:azure -- --check
npm run review:azure --
npm run review:azure -- --dry-run [--skills vector-search,full-text-search]
npm run review:azure -- --no-exec
npm run review:azure -- --resume <azure-run-id> [--dry-run]
npm run review:azure -- --resume <azure-run-id> --list-branches
npm run review:azure -- --resume <azure-run-id> --summary <branch>
npm run review:azure -- --resume <azure-run-id> --approve-pr <branch>
npm run review:azure -- --resume <azure-run-id> --repair-dependencies
npm run review:azure -- --resume <azure-run-id> --prepare-integration
npm run review:azure -- --resume <azure-run-id> --approve-integration <branch>

--check      Small billed Responses API/tool-calling connectivity check; no review or Git changes.
--dry-run    No commit, push, or PR. Live DB tasks still run unless --no-exec is also supplied.
--no-exec    Explicit static-only opt-out for NEW runs. New runs otherwise require a disposable full-execution worker.
--resume     Resume only a standalone Azure run, preserving its original skill scope.
--go         Compatibility alias for a non-dry --resume; no Gate 1 prompts.
--list-branches  List saved branches and publication status; no Azure calls.
--summary    Explain exact edits, reasons, evidence, and validation for one branch; no Azure calls.
--approve-pr Approve and open ONE upstream PR from an unchanged pushed branch; no Azure calls.
--repair-dependencies Repartition unpublished cached drafts so shared files and dependent edits stay together; revalidate locally (billed inference/live tasks). Never publishes.
--prepare-integration Verify independent upstream merges, reconcile shared files on current upstream, and revalidate locally (billed inference).
--approve-integration Explicitly commit/push ONE prepared integration branch after verifying its upstream merge dependencies; no Azure calls.

New runs evaluate ONLY skills: skill-agent-reviewer, skill-human-reviewer, skill-execution-tester and pr-agent (fresh task runners for execution).
Full execution requires AGENT_KIT_WORKER_PROFILE and an explicitly approved disposable SSH worker. No arbitrary code runs on this workstation.
Non-dry runs automatically commit/push validated independent changes ONLY to abinav2307/documentdb-agent-kit.
Shared-file integration remains local until upstream merges, revalidation, and explicit --approve-integration.
Legacy runs preserve their saved reviewers, comparison report and execution backend. New runs produce no competitive report.
No upstream commits/pushes. No PR opens without --approve-pr <branch>.
Listing, summaries, publication and PR approval do not repeat reviews or access the cluster.
Dependency repair and integration preparation use billed inference and frozen live checks for changed skills; saved execution mode is preserved.
Live setup: npm run documentdb -- setup --help (separate confirmed provisioning).
Database auth: local DOCUMENTDB_USERNAME/DOCUMENTDB_PASSWORD or DOCUMENTDB_TEST_URI.
az login authenticates management/inference, not NativeAuth database credentials.
Worker capabilities, credentials and Azure resource permissions must be explicitly configured by its operator.

Required: AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_DEPLOYMENT.
Authentication: az login (Entra ID), or AZURE_OPENAI_API_KEY if permitted.
Optional: AZURE_OPENAI_REVIEW_DEPLOYMENT, AGENT_KIT_CONCURRENCY (default 2),
AGENT_KIT_MAX_TURNS (60), AGENT_KIT_MAX_OUTPUT_TOKENS (24000),
AGENT_KIT_REVIEW_ROOT (default: ../agent-kit-review).
AGENT_KIT_WORKER_PROFILE (path to local SSH-worker profile; required for new full-execution runs).
All agents use your primary deployment unless a review deployment is configured.
`;

async function confirmWorker(worker, ask) {
  const scope = worker.info.azure_scope;
  const description = `Disposable worker ${worker.info.id}; capabilities: ${worker.capabilities.join(', ')}.` +
    (scope ? ` Billable Azure operations approved only in subscription ${scope.subscription}, resource group ${scope.resource_group}; worker identity/policy must enforce this scope.` : '');
  if (await ask(`${description}\nType "worker ${worker.info.id}" to authorize this run: `) !== `worker ${worker.info.id}`) {
    throw new Error('Dedicated-worker execution not authorized.');
  }
}

export function argumentsFor(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i++) {
    const option = argv[i];
    if (['--help', '--check', '--dry-run', '--no-exec', '--go', '--list-branches', '--prepare-integration', '--repair-dependencies'].includes(option)) result[option.slice(2)] = true;
    else if (['--resume', '--skills', '--summary', '--approve-pr', '--approve-integration'].includes(option)) {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`${option} needs a value.`);
      result[option.slice(2)] = argv[++i];
    } else throw new Error(`Unknown option: ${option}`);
  }
  if (result.help) return result;
  const actions = ['list-branches', 'summary', 'approve-pr', 'prepare-integration', 'approve-integration', 'repair-dependencies'].filter((key) => result[key]);
  if (actions.length > 1 || (actions.length && (!result.resume || result.go || result['dry-run'] || result['no-exec'] || result.check || result.skills))) {
    throw new Error('Choose one branch command with --resume; do not combine it with review options.');
  }
  for (const key of ['summary', 'approve-pr', 'approve-integration']) {
    if (result[key] && !/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(result[key])) throw new Error(`Invalid --${key} branch name.`);
  }
  if (result.go && (!result.resume || result['dry-run'])) throw new Error('--go requires --resume and cannot be combined with --dry-run.');
  if (result.resume && (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(result.resume) || result.skills)) {
    throw new Error('--resume requires a run id, not a path; it cannot change --skills.');
  }
  if (result.skills) {
    result.skills = result.skills.split(',');
    if (result.skills.some((s) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s))) throw new Error('Invalid --skills list.');
  }
  if (result.check && (result.resume || result.skills || result.go)) throw new Error('--check cannot be combined with workflow options.');
  return result;
}

async function main(argv) {
  const options = argumentsFor(argv);
  if (options.help) { console.log(HELP); return; }
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('The Azure runner and its SDKs require Node.js 22 or later.');
  const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const print = (text) => console.log(redact(String(text)).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, ''));
  const root = path.resolve(process.env.AGENT_KIT_REVIEW_ROOT || path.join(project, '..', 'agent-kit-review'));
  if (inside(root, project)) throw new Error('Review output must be outside the framework repository.');
  const resumePath = options.resume ? path.join(root, options.resume) : null;
  const saved = resumePath ? JSON.parse(fs.readFileSync(path.join(resumePath, 'run.json'), 'utf8')) : null;
  if (saved && saved.runtime !== 'azure-openai') throw new Error('This is not a standalone Azure run. Use Claude Code to resume Claude runs.');
  if (saved?.exec_enabled && options['no-exec']) throw new Error('Cannot disable live validation on resume. Start a new --no-exec run instead.');
  const liveEnabled = saved ? saved.exec_enabled === true : !options['no-exec'];
  const branchCommand = options['list-branches'] || options.summary || options['approve-pr'] ||
    options['prepare-integration'] || options['approve-integration'] || options['repair-dependencies'];
  if (branchCommand || saved?.draft_complete) {
    if (!saved.draft_complete) throw new Error('Drafting is not complete. Finish with --resume <run-id> before using branch commands.');
    if (!inside(fs.realpathSync(resumePath), fs.realpathSync(root))) throw new Error('Run directory escapes the review root.');
    const lockPath = path.join(resumePath, '.azure.lock');
    const lock = fs.openSync(lockPath, 'wx');
    try {
      fs.writeFileSync(lock, `${process.pid}\n`);
      const workflow = new AzureWorkflow({ project, run: resumePath, print });
      workflow.load();
      const plan = JSON.parse(fs.readFileSync(path.join(resumePath, 'pr', 'plan.json'), 'utf8'));
      if (options['list-branches']) workflow.listBranches(plan);
      else if (options.summary) print(workflow.summary(plan, options.summary));
      else if (options['approve-pr']) await workflow.approvePR(plan, options['approve-pr']);
      else if (options['approve-integration']) await workflow.publishBranches(plan, options['approve-integration']);
      else if (options['prepare-integration'] || options['repair-dependencies']) {
        // Check the merge gate before requesting credentials or starting billed inference.
        if (options['prepare-integration']) await workflow.requireMergedDependencies(plan);
        else {
          if (plan.branches.some((b) => b.deferred || b.published_sha || b.publication_branch_selected)) {
            throw new Error('Dependency repair requires unpublished, unprepared drafts. Nothing will be repartitioned.');
          }
          for (const item of plan.branches) await workflow.verifyDraft(item);
        }
        if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Run dependency repair/integration preparation interactively in a terminal.');
        const terminal = createInterface({ input: process.stdin, output: process.stdout });
        let live;
        try {
          if ((await terminal.question('Local preparation incurs model charges and may run bounded live tasks for changed skills; no commits or pushes. Type "start": ')).trim() !== 'start') {
            throw new Error('Local preparation not confirmed.');
          }
          workflow.config = configuration();
          workflow.client = await createClient(workflow.config);
          if (saved.exec_enabled && (options['repair-dependencies'] || plan.deferred.files.some((f) => f.startsWith('skills/')))) {
            live = saved.execution_backend === 'worker' ? await openWorker(process.env.AGENT_KIT_WORKER_PROFILE) : await openDocumentDB(root);
            if (live.target !== saved.documentdb_target) throw new Error('Live cluster does not match the saved run. Preparation refused.');
            if (live.backend === 'worker') await confirmWorker(live, async (prompt) => (await terminal.question(prompt)).trim());
            workflow.live = live;
          }
          if (options['repair-dependencies']) {
            const repaired = await workflow.draft({ deferDependencies: true });
            workflow.listBranches(repaired);
            print('Dependency repair complete. Original proposals/worktrees preserved. Nothing committed or pushed.');
          } else await workflow.prepareIntegration(plan);
        } finally {
          try { if (live) await live.close(); } finally { terminal.close(); }
        }
      }
      else if (options['dry-run']) workflow.listBranches(plan);
      else {
        await workflow.publishBranches(plan);
        await workflow.publishComparison();
      }
    } finally {
      fs.closeSync(lock);
      fs.unlinkSync(lockPath);
    }
    return;
  }
  const config = configuration();
  const client = await createClient(config);
  if (options.check) {
    await runAgent({
      client, model: config.deployment, instructions: 'Call Submit with result {"ok":true}. Do not use any other tool.',
      task: 'Connectivity and function-calling check.', tools: [], dispatch: () => { throw new Error('No tools allowed.'); },
      maxTurns: 3, maxOutputTokens: 2048,
      validate: (r) => { if (r?.ok !== true) throw new Error('Expected ok:true.'); return r; },
    });
    console.log(`Azure Responses API and function calling succeeded: ${config.deployment} at ${config.endpoint}`);
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Run interactively in a terminal; human confirmation and approval gates are required.');
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (prompt) => {
    const answer = (await terminal.question(prompt)).trim();
    if (answer === 'abort') throw new Error('Aborted by user.');
    return answer;
  };
  let learn;
  let live;
  let lock;
  let run;
  try {
    print(`Endpoint: ${config.endpoint}\nPrimary deployment: ${config.deployment}\nReviewer deployment: ${config.reviewDeployment}\n` +
      'Review content and tool results will be sent to this Azure resource. Multiple agents incur model usage charges.\n' +
      (liveEnabled ? !saved || saved.execution_backend === 'worker' ?
        'FULL skill tasks run on your configured disposable SSH worker using its approved capabilities. Commands may create billable resources only when azure capability is explicitly configured. Credentials stay on that worker.\n' :
        'LIVE Azure DocumentDB tasks will write synthetic data and remove only their random task databases; no cluster changes.\n' :
        'STATIC ONLY for this saved/new --no-exec run. No live skill validation.\n') +
      'No arbitrary shell access. Dry-run controls Git publication, not database writes or model charges.\n' +
      (options['dry-run'] ? 'DRY RUN: no commits or pushes.' :
        'Validated branches will be committed and pushed ONLY to your fork; legacy comparison reports retain their original destination.') +
      '\nNo upstream PRs without a separate --approve-pr command. Type "abort" at any prompt to stop.');
    if (await ask('Type "start" to continue: ') !== 'start') throw new Error('Run not confirmed.');
    await git(project, ['--version']);
    print('Running framework self-tests...');
    try {
      await promisify(execFile)(process.execPath, ['--test', path.join(project, 'review-kit', 'tests')],
        { cwd: project, timeout: 180000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
    } catch (error) {
      throw new Error(`Framework self-tests failed:\n${error.stdout || ''}\n${error.stderr || error.message}`);
    }
    if (liveEnabled) live = !saved || saved.execution_backend === 'worker' ?
      await openWorker(process.env.AGENT_KIT_WORKER_PROFILE) : await openDocumentDB(root);
    if (live?.backend === 'worker') await confirmWorker(live, ask);
    run = resumePath || newRunDirectory(root);
    if (!inside(fs.realpathSync(run), fs.realpathSync(root))) throw new Error('Run directory escapes the review root.');
    const lockPath = path.join(run, '.azure.lock');
    lock = fs.openSync(lockPath, 'wx');
    fs.writeFileSync(lock, `${process.pid}\n`);
    print(`Run: ${run}`);
    try {
      learn = await connectLearn();
    } catch (error) {
      print(`Microsoft Learn MCP unavailable: ${error.message}. Agents will use official-page WebFetch; the limitation is recorded.`);
    }
    const workflow = new AzureWorkflow({ project, run, config, client, learn, ask, print, live });
    if (options.resume) {
      workflow.load();
    }
    else await workflow.setup(options.skills, { execEnabled: liveEnabled });
    const planFile = path.join(run, 'pr', 'plan.json');
    let plan;
    if (options.go && workflow.state.draft_complete && fs.existsSync(planFile)) plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
    else {
      await workflow.review();
      plan = await workflow.draft({ deferDependencies: true });
    }
    if (!options['dry-run']) {
      await workflow.publishBranches(plan);
      await workflow.publishComparison();
    } else print(`Dry run complete. Nothing committed or pushed.\nReview ${path.join(run, 'plan.md')} and ${path.join(run, 'validation.md')}\n` +
      `To commit/push to your fork without opening PRs: npm run review:azure -- --resume ${path.basename(run)}\n`);
    print(`List branches: npm run review:azure -- --resume ${path.basename(run)} --list-branches`);
  } finally {
    try {
      if (learn) await learn.client.close();
    } finally {
      try {
        if (live) await live.close();
      } finally {
        if (lock !== undefined) {
          fs.closeSync(lock);
          fs.unlinkSync(path.join(run, '.azure.lock'));
        }
        terminal.close();
      }
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`Azure review failed: ${redact(error.message)}`);
    process.exitCode = 1;
  });
}
