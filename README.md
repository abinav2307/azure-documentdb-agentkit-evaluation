# Azure DocumentDB skill evaluation

Evaluate the skills in [Azure/documentdb-agent-kit](https://github.com/Azure/documentdb-agent-kit),
exercise real tasks, and turn demonstrated skill defects into reviewable per-skill proposals.

**New runs are skills-only.** No competitive evaluator, platform inventory, docs reviewer, plugin
reviewer, root-file reviewer or repository-wide tests reviewer runs. Supporting documentation,
scripts and manifests may be consulted or changed only when directly needed by a skill fix.

## Workflow

1. **Skill agent review:** technical correctness, trigger quality and agent followability.
2. **Skill human review:** orientation, examples and navigation, after agent review.
3. **Skill execution:** freeze 2-3 representative end-to-end tasks; use a fresh task runner for
   each; independently verify results and cleanup.
4. **PR agent:** draft narrow skill fixes and rerun the same acceptance criteria on revised skills.
5. **Publication:** push passing independent proposals only to your fork; upstream PR approval is
   always separate.

Agents cannot approve their own changes. Code under review is untrusted. A runner's success claim
is not execution proof. Missing capabilities, failed cleanup and invalid tests block runtime
signoff; they are not silently converted into skill defects or passes.

## Review-host setup (PowerShell)

Use Node.js 22+, npm, Git, OpenSSH and an existing Azure OpenAI deployment supporting the Responses
API and function calling. Azure CLI is needed for Entra authentication.

```powershell
npm install
az login
$env:AZURE_OPENAI_ENDPOINT = "https://<existing-resource>.openai.azure.com/"
$env:AZURE_OPENAI_DEPLOYMENT = "<actual-deployment-name>"
# Optional separate deployment for skill reviewers/task runners:
# $env:AZURE_OPENAI_REVIEW_DEPLOYMENT = "<actual-reviewer-deployment-name>"

# Small billed API/tool-calling check:
npm run review:azure -- --check
```

Entra uses `AzureCliCredential`; your identity needs inference permissions, typically Cognitive
Services OpenAI User. `AZURE_OPENAI_API_KEY` is also supported where permitted. Never put secrets
in prompts, source control or command history. The host does not load `.env` files; environment
assignments last only for the terminal and its children.

## Full execution: dedicated disposable worker

**The framework does not provision a VM or execute arbitrary skill code on your workstation.**
An operator must first provide an isolated, disposable VM/worker reachable over SSH. It must not
be a shared development machine, contain production data or have access to production credentials.
The worker is an execution boundary, not a container escape or hostile-code security boundary.
Arbitrary task commands can access that VM; dispose of it after evaluation.

### Configure the worker

1. Copy this framework's `review-kit/scripts/` to the worker. Install Node.js 22+ and the runtimes
   and native tools required by the selected skills. Docker is optional but must have a functional
   daemon when its capability is approved. Install Azure CLI only for approved Azure workflows.
2. Create a dedicated empty task directory outside the worker checkout and user home.
3. Create an operator-owned configuration file outside that task directory. Protect it from
   untrusted task code using OS permissions. Example for a Linux worker:

   ```json
   {
     "id": "documentdb-eval-01",
     "disposable": true,
     "root": "/var/tmp/documentdb-eval",
     "capabilities": ["process", "docker", "database", "network"],
     "environment_names": ["DOCUMENTDB_TEST_URI"]
   }
   ```

   `environment_names` forwards only named variables already present in the remote worker's
   noninteractive SSH environment. The review host does not send its database/cloud credentials.
   The worker redacts configured variable values from file reads and command outputs.
   Do not rely on redaction to make unrestricted credentials safe.

4. Configure SSH key authentication and explicitly verify the worker's host key. The transport
   requires batch authentication and strict host-key checking; agent/X11 forwarding and local SSH
   commands are disabled. Node must be on the noninteractive SSH PATH.
5. On the review workstation, create a local JSON profile, for example
   `C:\agentkit-config\worker.json`:

   ```json
   {
     "id": "documentdb-eval-01",
     "host": "runner@your-disposable-worker",
     "script": "/opt/agentkit/review-kit/scripts/skill-worker.mjs",
     "config": "/etc/agentkit-worker.json",
     "capabilities": ["process", "docker", "database", "network"]
   }
   ```

   Use absolute worker paths without spaces or shell metacharacters. A Windows worker can use
   JSON-escaped paths such as `C:\\agentkit\\review-kit\\scripts\\skill-worker.mjs`.
   The hostname must actually identify a remote disposable worker, not a local SSH alias.

   ```powershell
   $env:AGENT_KIT_WORKER_PROFILE = "C:\agentkit-config\worker.json"
   ```

The host verifies worker identity/configuration and probes Node, Docker's actual daemon and Azure
CLI as applicable. It asks for `worker <id>` approval with the exact capabilities before testing.
No automatic local/bounded fallback occurs. A missing worker is an explicit error; use `--no-exec`
only when you deliberately want static review without runtime signoff.

### Azure resources and costs

Do not grant `azure` capability until the worker has a least-privilege test identity restricted
by Azure RBAC/policy to a dedicated test resource group. Keep production network access and
instance credentials unavailable. Use workload/service-principal credentials scoped to test
resources, not your personal Azure CLI cache; task HOME and Azure CLI configuration are isolated.
Scripts using Azure CLI must authenticate explicitly using the approved worker-held credentials.

For Azure tasks, add `"azure"` to both configurations and add this to the worker config:

```json
"azure_scope": {
  "subscription": "<subscription-guid>",
  "resource_group": "<dedicated-test-resource-group>"
}
```

This declared scope is displayed for approval, **not an authorization sandbox**. The worker's
identity, Azure Policy and network isolation must enforce it. Restrict resource types, SKUs and
regions; enforce resource quotas and scheduled teardown externally. Azure budget alerts are
not a hard spending cap. Data-plane credentials must likewise target dedicated synthetic data.
Worker `azure` approval authorizes potentially billable operations within that configured scope.
Without it, infrastructure tasks must remain blocked, not replaced with fake CRUD checks.

### What full runs verify

Tasks may execute applications and drivers, MCP clients, Docker workflows, read-only queries,
search/index APIs and approved infrastructure workflows. Commands use explicit executables and
argument arrays (no implicit shell), bounded output and a maximum five-minute command timeout.
Runner tools have an 80-call/15-minute budget. Commands are foreground-only: run server startup,
readiness, tests and shutdown within one lifecycle command. Process-tree termination is best-effort;
escaped daemons and external resources still require independent cleanup checks and VM teardown.

Acceptance checks are not given to the task runner. The verifier checks output/behavior, not only
exit status. Read-only results need no artificial persistent writes. Checks that already pass
before execution are rejected as invalid tests. Source snapshots, frozen criteria, exact
commands, exit codes, stdout/stderr, questions, guesses, deviations and cleanup outcomes are saved.
Each task has a new workspace and isolated HOME; source includes only the selected skill plus
non-skill supporting repository files. A skill is signed off only for the scenarios, versions,
worker capabilities and platform actually exercised, never for every claimed platform.

## Run and inspect

```powershell
# Recommended first run: execution and proposals, no commits/pushes.
npm run review:azure -- --dry-run --skills connection,mcp-setup

# All skills:
npm run review:azure -- --dry-run

# Deliberate static-only review: no execution signoff or worker required.
npm run review:azure -- --dry-run --no-exec

# Resume an interrupted run:
npm run review:azure -- --resume <run-id> --dry-run

# Inspect completed proposals without model/worker calls:
npm run review:azure -- --resume <run-id> --list-branches
npm run review:azure -- --resume <run-id> --summary <branch>

# Commit AND push all passing nonempty independent branches to your fork:
npm run review:azure -- --resume <run-id>

# Separately authorize one upstream PR from its unchanged pushed snapshot:
npm run review:azure -- --resume <run-id> --approve-pr <branch>
```

`--dry-run` prevents Git publication, not inference, worker, database or infrastructure costs.
Non-dry runs automatically publish passing independent proposals only to
`abinav2307/documentdb-agent-kit`, never upstream main. They open no PRs. No force pushes, remote
branch overwrites, main updates or branch deletions occur. Git identity/authentication must be
configured. GitHub CLI authentication is required for PR creation and upstream merge verification.
New runs produce no comparison report or evaluation-repository report branch.

Reports are outside this repository under `..\agent-kit-review\<run-id>\`: `plan.md`,
`validation.md`, per-skill summaries, `pr\patches\`, and execution evidence. Full-run evidence is
under `exec\full\<skill>\<phase>\<source-sha256>\`; its frozen `tasks.json` is at the skill level.
Exact matching results are reusable; changed snapshots get new evidence. Old evidence, failed
cleanup and incomplete ownership records are never silently overwritten or ignored.

### Shared dependencies and integration

Each selected skill gets an independent branch for its self-contained changes. Cross-skill edits
are routed to their owner. Shared files and dependent edits stay local in `pr\deferred.json`;
whole-file/finding dependency closure prevents partial fixes. Per-branch changelogs describe only
retained changes. Empty branches need no upstream merge.

All nonempty independent branches must pass, be pushed, and have their recorded PRs merged into
`Azure/documentdb-agent-kit` main before:

```powershell
npm run review:azure -- --resume <run-id> --prepare-integration
npm run review:azure -- --resume <run-id> --summary <integration-branch>
npm run review:azure -- --resume <run-id> --approve-integration <integration-branch>
```

Preparation reconciles against current upstream and revalidates; changed skills repeat frozen
worker tests. It requires billed-inference/worker approval but never commits or pushes. Integration
push approval rechecks merges, validation and the baseline. Its upstream PR needs separate approval.

## Existing runs

Runs without `scope: "skills"` retain their original reviewers, bounded database backend,
comparison report and publication semantics. No saved artifacts are migrated or removed.
Archived role definitions live in `review-kit/legacy-agents/`, outside active agent discovery.
Use the same resume/list/summary commands; completed-run publication needs no inference or worker.
Start a **new run** to use skills-only full execution; do not edit an old run's flags/backend.
`--repair-dependencies` remains available for eligible unpublished legacy drafts; it does not
migrate them to the new execution backend.

The legacy reusable-cluster CLI is retained: `npm run documentdb -- --help`. Provisioning and
deletion remain explicitly confirmed and separate from review. Existing clusters keep incurring
charges until explicitly deleted; stopping the review does not stop their billing.

## Development

```powershell
npm test
```

Node's built-in tests use synthetic local Git repositories, temporary task workspaces, stubbed
model calls and transport tests. They do not provision Azure resources, contact a real worker,
perform paid inference or certify the DocumentDB skills.
The optional `/review-agent-kit` command now delegates to the same host rather than maintaining
a second orchestration pipeline. Historical guard rules remain for old-run compatibility.
