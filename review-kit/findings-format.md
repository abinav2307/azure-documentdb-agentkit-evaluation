# Findings format

Write one JSON object per line (JSON Lines) to your shard, `<run>/findings/.shards/<agent-name>/<unit>.jsonl`:

```json
{
  "id": "",
  "agent": "skill-agent-reviewer",
  "file": "skills/vector-search/SKILL.md",
  "anchor": "## Create the index",
  "area": "correctness",
  "rule": "R2.3: placeholders fail fast",
  "severity": "must",
  "problem": "What is wrong, in one or two sentences.",
  "why": "How it affects an agent or a developer.",
  "proposed_change": "Concrete replacement text or edit.",
  "evidence": "Command output, URL with fetch date, or quoted line."
}
```

## Field rules

| Field | Rule |
| - | - |
| `id` | Leave empty. `findings.mjs normalize` fills it with `sha256(agent, file, anchor, rule code)`. It stays stable across runs, so a later run never proposes the same change twice. |
| `agent` | Your `name` from frontmatter. |
| `file` | Repo-relative path with forward slashes, or `(repo)` for a repo-wide finding. |
| `anchor` | Prefer the exact heading text (`## Create the index`) or a short quoted phrase that's unique in the file. Use a line range only when nothing else is unique, because line numbers drift and break id stability. |
| `area` | One of `correctness`, `agent-readability`, `human-readability`, `docs`, `tests`, `root-files`, `plugins`. |
| `rule` | `<code>: <short name>`, with codes from `rubric.md` or your own prompt. |
| `severity` | `must` or `should`. |
| `proposed_change` | Something the PR agent can apply without guessing: the exact replacement text, or a precise edit instruction. |
| `evidence` | Required. Redact secrets as `<redacted>`. For anything you could not verify, start `problem` with `unverified:`. |

## After writing, validate your shard

```bash
node review-kit/scripts/findings.mjs normalize <run>/findings/.shards/<agent-name>/<unit>.jsonl
```

The script fills in ids, rejects malformed lines, and drops exact duplicates. Fix anything it reports and re-run it until it exits with code 0.

## Summary

Also write a short human summary to `<run>/summary/.shards/<agent-name>/<unit>.md`, covering:

- the top issues
- counts by severity
- what you could not check, and why

## Blocked items

Anything you couldn't do goes to `<run>/blocked/<agent-name>.jsonl` (append one line per item):

```json
{"agent": "skill-execution-tester", "unit": "vector-search", "item": "task 2 on Azure", "reason": "DOCUMENTDB_TEST_URI not set"}
```

Blocked items include guard denials, missing credentials, unreachable URLs, and tools that aren't installed.

## Revalidation mode (used by pr-agent)

If your task prompt says `mode: revalidate`, it also gives you `repo_root`, `files`, `output`, and `target_ids`:

- Review **only** `files`, read from `repo_root` (a pr-agent worktree) instead of `<run>/repo`.
- Apply your normal rules.
- Write findings to `output` (under `<run>/validation/rerun/`) and normalize them.
- Write no summary and no shards.
- For each id in `target_ids`, add a line to your return value saying whether that problem is now `resolved` or `still present`.
- Report any new problem the change introduced as a normal finding.
- `skill-human-reviewer` doesn't stop for missing agent-reviewer output in this mode.
- `skill-execution-tester` re-runs only the tasks whose failures are listed in `target_ids`, using a fresh sandbox copied from `repo_root`.
