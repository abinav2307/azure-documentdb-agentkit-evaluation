#!/usr/bin/env node
// PreToolUse guard for the agent-kit review framework.
// Enforces the non-negotiable rules mechanically (see review-kit/rules.md):
//   - reviewers write only inside the current run dir (never into <run>/repo, <run>/pr, <run>/approvals)
//   - only pr-agent (or the main thread) may commit, push, or open PRs, and only after the matching gate
//   - pushes go only to abinav2307/documentdb-agent-kit; PRs only to Azure/documentdb-agent-kit
//   - no subagent creates/changes/deletes Azure resources or prints secrets
// Hook input arrives on stdin as JSON; agent_type is present when a subagent made the call.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FORK = 'abinav2307/documentdb-agent-kit';
export const UPSTREAM = 'Azure/documentdb-agent-kit';
export const READONLY_AGENTS = new Set([
  'competitive-evaluator',
  'skill-agent-reviewer',
  'skill-human-reviewer',
  'skill-execution-tester',
  'skill-task-runner',
  'plugin-standards-reviewer',
  'docs-reviewer',
  'tests-reviewer',
  'root-files-reviewer',
]);
const SANDBOX_AGENTS = new Set(['skill-execution-tester', 'skill-task-runner']);
const EXEC_WRITERS = new Set([...SANDBOX_AGENTS, 'tests-reviewer']);

const isWin = process.platform === 'win32';
const norm = (p) => {
  const r = path.resolve(p);
  return isWin ? r.toLowerCase() : r;
};
const within = (child, parent) => {
  const c = norm(child);
  const p = norm(parent);
  return c === p || c.startsWith(p.endsWith(path.sep) ? p : p + path.sep);
};

export function loadContext(projectDir) {
  const reviewRoot = process.env.AGENT_KIT_REVIEW_ROOT || path.resolve(projectDir, '..', 'agent-kit-review');
  let run = null;
  let runJson = {};
  let gate1 = null;
  let gate2 = null;
  try {
    run = fs.readFileSync(path.join(reviewRoot, 'CURRENT_RUN'), 'utf8').trim() || null;
  } catch {}
  if (run) {
    const readJson = (f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(run, f), 'utf8'));
      } catch {
        return null;
      }
    };
    runJson = readJson('run.json') ?? {};
    gate1 = readJson(path.join('approvals', 'gate1.json'));
    gate2 = readJson(path.join('approvals', 'gate2.json'));
  }
  return { reviewRoot, run, runJson, gate1, gate2 };
}

const deny = (reason) => ({ decision: 'deny', reason });
const allow = () => ({ decision: 'allow' });

function checkWrite(agent, filePath, cwd, ctx) {
  if (!filePath) return allow();
  const target = path.resolve(cwd || process.cwd(), filePath);
  const isSub = !!agent;
  if (ctx.run && isSub && (within(target, path.join(ctx.run, 'approvals')) || within(target, path.join(ctx.run, 'run.json')))) {
    return deny('Only the main conversation records gate approvals and run flags (review-kit/rules.md §2).');
  }
  if (!isSub) return allow();
  if (agent === 'pr-agent') {
    if (!ctx.run) return deny('No active run (CURRENT_RUN missing); pr-agent may only write inside a run dir.');
    if (within(target, path.join(ctx.run, 'repo'))) return deny('<run>/repo is the read-only review checkout; edit worktrees under <run>/pr instead.');
    if (within(target, ctx.run)) return allow();
    return deny(`pr-agent may only write inside the run dir ${ctx.run}.`);
  }
  // Read-only reviewers and unknown subagents (built-ins included).
  if (!ctx.run) return deny('No active run (CURRENT_RUN missing); reviewers may only write inside a run dir.');
  for (const sub of ['repo', 'pr']) {
    if (within(target, path.join(ctx.run, sub))) return deny(`Reviewers never write to <run>/${sub} (review-kit/rules.md §1).`);
  }
  if (within(target, path.join(ctx.run, 'exec')) && !EXEC_WRITERS.has(agent)) {
    return deny('Only skill-execution-tester, skill-task-runner, and tests-reviewer write to <run>/exec.');
  }
  if (within(target, ctx.run)) return allow();
  if (SANDBOX_AGENTS.has(agent) && within(target, os.tmpdir())) return allow();
  return deny(`Reviewers may only write inside the run dir ${ctx.run} (review-kit/rules.md §1, §5).`);
}

function gitPushTarget(cmd) {
  // Returns {remote, refs[]} for the first `git push` in the command, ignoring option flags.
  const m = cmd.match(/\bgit\s+(?:-C\s+\S+\s+)?push\b([^;&|\n]*)/);
  if (!m) return null;
  const tokens = m[1].trim().split(/\s+/).filter(Boolean);
  const positional = tokens.filter((t) => !t.startsWith('-'));
  return { flags: tokens.filter((t) => t.startsWith('-')), remote: positional[0], refs: positional.slice(1) };
}

// Only whole-branch "approved" counts; partially approved branches are revised and re-approved first.
const approvedBranches = (gate, key) =>
  new Set(Object.entries(gate?.[key] ?? {}).filter(([, v]) => v === 'approved').map(([k]) => k));

// Compare paths in command text separator- and drive-style-insensitively (C:\x, C:/x and Git Bash /c/x match).
const slashLower = (s) => String(s).replace(/\\/g, '/').toLowerCase().replace(/(^|[^a-z0-9])([a-z]):\//g, '$1/$2/');

// Heuristic: a segment modifies the repo if it redirects into it, or runs a write verb on a path inside it.
export function modifiesRepo(cmd, repo) {
  const ref = slashLower(repo);
  const mentions = (s) => slashLower(s).includes(ref);
  for (const seg of cmd.split(/&&|\|\||[;|\n]/)) {
    for (const m of seg.matchAll(/(?:^|[^0-9&<>])>>?\s*["']?([^\s"']+)/g)) if (mentions(m[1])) return true;
    const copy = seg.trim().match(/^(?:cp|install|rsync|Copy-Item|copy|xcopy|robocopy)\b(.*)$/i);
    if (copy) {
      const args = copy[1].trim().split(/\s+/).filter((a) => a && !a.startsWith('-'));
      if (args.length && mentions(args[args.length - 1])) return true;
    }
    if (mentions(seg) && /(\bsed\s+(-[a-z]*i|--in-place)\b|\btee\b|\bSet-Content\b|\bAdd-Content\b|\bOut-File\b|\bRemove-Item\b|\bMove-Item\b|\bRename-Item\b|(^|\s)(rm|mv|del|rmdir|truncate|chmod|chown|attrib|touch|ln)\s)/i.test(seg)) {
      return true;
    }
  }
  return false;
}

function checkCommand(agent, cmd, ctx) {
  const isSub = !!agent;
  const isPr = agent === 'pr-agent';
  const dry = ctx.runJson?.dry_run !== false;
  const c = cmd.replace(/\s+/g, ' ');

  // Secrets: never print environment credentials.
  if (/(^|[;&|(]\s*)(printenv|env|set)\s*($|[;&|)])/.test(c) || /\bGet-ChildItem\s+env:/i.test(c) || /\bgci\s+env:/i.test(c)) {
    return deny('Dumping the environment can leak credentials (rules.md §6). Check a single variable with: test -n "$VAR" && echo set.');
  }
  if (/\b(echo|printf|Write-(Host|Output)|cat)\b[^;&|]*(\$\{?|\$env:)[A-Za-z_]*(URI|KEY|SECRET|PASSWORD|PASSWD|TOKEN|CONNECTION_STRING|CONN_STR)\b/i.test(c)) {
    return deny('Printing a credential variable is not allowed (rules.md §6). Reference it by name only.');
  }

  if (agent === 'competitive-evaluator' &&
      /(^|[;&|(]\s*)(git\s+clone|gh\s+repo\s+clone|docker|podman|npm|npx|pnpm|yarn|pip3?|pipx|uvx?|bunx?|cargo|go\s+(install|run)|dotnet\s+tool)\b|\b(curl|wget|iwr|Invoke-WebRequest)\b[^;&]*\|\s*(ba|z)?sh\b/i.test(c)) {
    return deny('competitive-evaluator is a paper-only evaluation: no cloning, installing, or running competitor kits. Read published files with WebFetch.');
  }

  if (isSub) {
    if (ctx.run && [path.join(ctx.run, 'approvals'), path.join(ctx.run, 'run.json')].some((p) => modifiesRepo(c, p))) {
      return deny('Only the main conversation records gate approvals and run flags (review-kit/rules.md §2).');
    }
    // Azure / IaC mutations: never from a subagent.
    if (/\baz\s+(?:\S+\s+){0,6}?(create|delete|deploy|update|set|start|stop|restart|purge|assign|add|remove|import|failover|promote|regenerate-keys?)\b/i.test(c) ||
        /\baz\s+deployment\b(?!.*\b(show|list|what-if|validate)\b)/i.test(c) ||
        /\bterraform\s+(apply|destroy|import)\b/i.test(c) ||
        /\b(New|Remove|Set|Update|Start|Stop|Restart)-Az[A-Za-z]+/.test(c)) {
      return deny('Subagents never create, change, or delete Azure resources (rules.md §6). Record a blocked item and ask the user through the orchestrator.');
    }
    if (/\bdocker\s+(system|volume|image|container|network)\s+prune\b/i.test(c)) {
      return deny('Prune commands can remove resources this run did not create. Remove only resources labelled agent-kit-review=<run-id>.');
    }
    if (/\bgh\s+(pr\s+(merge|close|edit|review)|repo\s+(delete|create|edit|sync|rename|archive)|release|secret|workflow\s+run)\b/i.test(c) ||
        /\bgh\s+api\b.*(-X|--method)\s*(POST|PUT|PATCH|DELETE)/i.test(c)) {
      return deny('This GitHub mutation is outside the framework\'s allowed actions.');
    }
    if (/\bgit\s+remote\s+(add|set-url)\b/.test(c) && /github\.com[:/]Azure\/documentdb-agent-kit/i.test(c) && !/\bupstream\b/.test(c)) {
      return deny('Only the remote named "upstream" may point at Azure/documentdb-agent-kit.');
    }
    if (/\bgit\s+remote\s+(add|set-url)\s+fork\b/.test(c) && !c.toLowerCase().includes(FORK.toLowerCase())) {
      return deny(`The "fork" remote must point at ${FORK}.`);
    }
  }

  if (READONLY_AGENTS.has(agent) || (isSub && !isPr)) {
    const mutating = /\bgit\s+(?:-C\s+\S+\s+)?(push|commit|add|reset|checkout|switch|rebase|merge|cherry-pick|revert|stash|clean|rm|mv|apply|am|tag|branch\s+-[dDmM]|worktree|pull)\b/;
    const m = c.match(mutating);
    if (m) {
      if (SANDBOX_AGENTS.has(agent) && m[1] !== 'push' && ctx.run && !slashLower(c).includes(slashLower(path.join(ctx.run, 'repo')))) {
        return allow(); // git inside an exec sandbox app is fine; never in the review checkout, never push
      }
      return deny(`Reviewers are read-only: "git ${m[1]}" is not allowed (rules.md §1).`);
    }
    if (/\bgh\s+pr\s+create\b/.test(c)) return deny('Only pr-agent opens PRs, and only after Gate 2.');
    if (ctx.run && modifiesRepo(c, path.join(ctx.run, 'repo'))) {
      return deny('This command appears to modify <run>/repo, which is read-only for reviewers (rules.md §1).');
    }
    return allow();
  }

  // pr-agent always, and the main thread when it targets the kit: commits, pushes, and PRs require the gates.
  if (!isPr) {
    const lc = slashLower(c);
    const p = gitPushTarget(c);
    const targetsKit =
      (ctx.run && lc.includes(slashLower(ctx.run))) ||
      lc.includes('documentdb-agent-kit') ||
      (p && (p.remote === 'fork' || p.remote === 'upstream'));
    if (!targetsKit) return allow();
  }
  if (/\bgit\s+(?:-C\s+\S+\s+)?commit\b/.test(c)) {
    if (dry) return deny('Dry run: nothing may be committed (run.json dry_run is not false).');
    if (approvedBranches(ctx.gate1, 'branches').size === 0) return deny('Gate 1 not passed: approvals/gate1.json has no approved branch. Nothing is committed before Gate 1.');
  }
  const push = gitPushTarget(c);
  if (push) {
    if (dry) return deny('Dry run: nothing may be pushed.');
    if (push.flags.some((f) => f === '--force' || f === '-f' || f === '--mirror' || f === '--all' || f === '--tags' || f === '--delete' || f === '-d')) {
      return deny('Use --force-with-lease only; --force/--mirror/--all/--tags/--delete are not allowed.');
    }
    const remoteOk = push.remote === 'fork' || (push.remote ?? '').toLowerCase().includes(FORK.toLowerCase());
    if (!remoteOk) return deny(`Pushes go only to the "fork" remote (${FORK}). Got remote "${push.remote ?? '(none)'}".`);
    if (!push.refs.length) return deny('Push an explicit branch: git push fork <branch>.');
    const ok = approvedBranches(ctx.gate1, 'branches');
    for (const ref of push.refs) {
      const branch = ref.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, '');
      if (!ok.has(branch)) return deny(`Gate 1 has not approved branch "${branch}" (approvals/gate1.json).`);
    }
  }
  if (/\bgh\s+pr\s+create\b/.test(c)) {
    if (dry) return deny('Dry run: no PRs are opened.');
    const repo = c.match(/(?:--repo|-R)\s+(\S+)/)?.[1];
    const head = c.match(/(?:--head|-H)\s+(\S+)/)?.[1];
    if (!repo || repo.toLowerCase() !== UPSTREAM.toLowerCase()) return deny(`gh pr create must pass --repo ${UPSTREAM}.`);
    if (!head || !head.toLowerCase().startsWith('abinav2307:')) return deny('gh pr create must pass --head abinav2307:<branch>.');
    const branch = head.slice(head.indexOf(':') + 1);
    if (!approvedBranches(ctx.gate2, 'prs').has(branch)) return deny(`Gate 2 has not approved a PR for "${branch}" (approvals/gate2.json).`);
  }
  return allow();
}

export function evaluate(input, ctx) {
  const agent = input.agent_type || null;
  const tool = input.tool_name;
  const ti = input.tool_input ?? {};
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) return checkWrite(agent, ti.file_path ?? ti.notebook_path, input.cwd, ctx);
  if (tool === 'Bash' || tool === 'PowerShell' || tool === 'Monitor') return checkCommand(agent, String(ti.command ?? ''), ctx);
  return allow();
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  const input = JSON.parse(raw || '{}');
  const projectDir = process.env.CLAUDE_PROJECT_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const result = evaluate(input, loadContext(projectDir));
  if (result.decision === 'deny') {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `[agent-kit-review guard] ${result.reason}` },
    }));
  }
  process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    process.stderr.write(`guard error: ${e.message}`);
    process.exit(2);
  });
}
