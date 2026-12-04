---
description: Evaluate DocumentDB skills and draft per-skill fixes using the standalone host and an explicitly configured disposable worker.
argument-hint: "[--dry-run] [--skills a,b] [--no-exec] [--resume <run-id>]"
disable-model-invocation: true
---

# Skills-only evaluation

Read `review-kit/rules.md`. Use the standalone host as the single orchestration path:

```powershell
npm run review:azure -- $ARGUMENTS
```

Run interactively in the user's terminal so the host can obtain its own confirmations. Do not
answer confirmation prompts or approve a worker, resource operation, commit or PR on the user's behalf.
If an interactive terminal is unavailable, show the command for the user to run; do not bypass it.

New runs use only:

1. `skill-agent-reviewer`: agent followability and technical correctness.
2. `skill-human-reviewer`: orientation and human readability, after agent review.
3. `skill-execution-tester`: independent end-to-end task design, execution evidence and diagnosis.
4. Fresh `skill-task-runner` contexts: follow only the selected skill on the dedicated worker.
5. `pr-agent`: narrow skill fixes, revalidation, and per-skill proposals.

No competitive evaluation, platform inventory, docs reviewer, plugin reviewer, root-file reviewer,
or repository-wide tests reviewer runs. Supporting files can be read or changed only when directly
required by a skill fix; they are not independent review tracks.

Full execution requires `AGENT_KIT_WORKER_PROFILE` and an explicitly configured disposable SSH
worker. Never execute arbitrary skill code, Docker workflows or infrastructure changes on this
workstation. Worker capabilities and scoped credentials are operator-controlled. Missing
capabilities remain blocked, never silently downgraded.

Use `--dry-run` to prevent commits/pushes (execution/model costs still apply), or `--no-exec` on a
new run for static review without runtime signoff. Existing runs retain their saved scope/backend;
never edit their state to silently migrate them.

Use `--list-branches` and `--summary <branch>` on completed runs to inspect results. Non-dry
publication commits/pushes passing independent proposals only to the fork. Upstream PRs always
need separate `--approve-pr <branch>` approval. Deferred integration retains its merge and approval
gates. Failed or blocked runtime tests never become passing evidence through publication approval.
