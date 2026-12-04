# Agent-readiness rubric

"Agent-ready" means a coding agent with only a terminal, the repo, and credentials can use each skill to complete a real task correctly, without asking a human and without guessing.

- **Must** failures block publishing. 
- **Should** items are improvements.
- Put the rule code and short name in the finding's `rule` field, for example `R2.3: placeholders fail fast`. The code before the colon feeds the stable finding id, so never renumber codes.

## R1. Setup works without a portal

| Code | Severity | Check |
| - | - | - |
| R1.1 | must | Every Azure step has a CLI, Bicep, or Terraform path. A portal-only step is a failure. |
| R1.2 | must | Commands, flags, and API versions come from a real run or a fetched current reference (cite it). |
| R1.3 | must | No interactive prompts on the agent path. Credentials come from environment variables the user sets. |
| R1.4 | should | No step relies on shell state from an earlier session, or the doc says "run as one script". |
| R1.5 | must | Where a human must act (sign in, supply credentials, grant a role), the doc says exactly what the agent should ask the human for. |
| R1.6 | should | Exact Azure permissions (role names or actions) are named, with what to do on a 403. |

## R2. Every step can be checked

| Code | Severity | Check |
| - | - | - |
| R2.1 | must | Prerequisites have a check command and the expected output. |
| R2.2 | must | Scripts check exit codes and fail with specific messages. |
| R2.3 | must | Placeholders fail fast if they are not replaced. |
| R2.4 | should | Samples print fixed success output, including for cleanup, and the doc shows how to read the exit code. |
| R2.5 | should | Created resources are read back. |
| R2.6 | should | Checks read fresh data, not cached state. |

## R3. Wording leaves nothing to guess

| Code | Severity | Check |
| - | - | - |
| R3.1 | must | Full value patterns are given, or the value is read from the API. |
| R3.2 | must | Version statements can be read only one way. |
| R3.3 | should | Direct and transitive dependencies are stated. |
| R3.4 | must | Shared values (connection URIs and their options) appear in one exact form everywhere. |
| R3.5 | should | File-writing steps run in the folder that reads the file, after `.gitignore` covers it. |
| R3.6 | should | Waits are polling rules with an interval and a limit. |

## R4. Failures can be diagnosed

| Code | Severity | Check |
| - | - | - |
| R4.1 | should | Errors print type and message with secrets removed. |
| R4.2 | should | Troubleshooting is keyed on exact exception types and message prefixes, one action per row. |
| R4.3 | should | Troubleshooting covers errors from porting existing apps, not just the sample. |

## R5. Code can be reused

| Code | Severity | Check |
| - | - | - |
| R5.1 | should | Reusable setup is separated from sample-only code. |
| R5.2 | should | When two APIs touch the same data, the sample verifies the stored form through the second API. |
| R5.3 | must | Code was built and run against pinned versions. |

## R6. Migration readers get a decision rule

| Code | Severity | Check |
| - | - | - |
| R6.1 | must | Explicit stop conditions (when not to migrate or use the feature). |
| R6.2 | should | Concrete code changes for the go path. |
| R6.3 | should | States what changing the connection does not do. |
| R6.4 | should | Every kind of limit is named (size, count, rate, tier, feature). |

## R7. Secrets, cost, and destructive actions need approval

| Code | Severity | Check |
| - | - | - |
| R7.1 | must | Credentials never go in chat, command text, or output. |
| R7.2 | must | Secret files are git-ignored before they are written, and scripts check this. |
| R7.3 | must | Agents must get the user's approval before creating paid resources or deleting databases or clusters. |
| R7.4 | must | Every created resource has a cleanup command that can remove only what the sample created. |

## R8. Linked files stay in sync

| Code | Severity | Check |
| - | - | - |
| R8.1 | must | Anchors resolve. Run `node review-kit/scripts/check-links.mjs <repo>`. |
| R8.2 | should | Values produced in one file and used in another are defined in one place. |
| R8.3 | should | Branches inside shared files are labeled. |

## R9. Matches Microsoft Learn

Check these with the Learn MCP server, following `rules.md` §4 ("Microsoft Learn MCP"). Every R9 finding cites a fetched Learn page and quotes it.

| Code | Severity | Check |
| - | - | - |
| R9.1 | must | Limits, tiers, quotas, and SLAs (document size, index count, vector dimensions, storage, IOPS, connections, SLA percentages) match the current Learn page. |
| R9.2 | must | Features, commands, operators, and index options the kit uses are supported by Azure DocumentDB according to Learn (feature-compatibility, index, and vector/full-text search pages). |
| R9.3 | must | Resource types, API versions, CLI command groups, and Bicep/Terraform properties match the Learn quickstarts and reference pages. |
| R9.4 | should | Preview or GA status matches Learn. Preview features are labelled as preview in the kit. |
| R9.5 | should | A requirement, limitation, or prerequisite that Learn states for this task, and that an agent would hit, is missing from the kit. |
| R9.6 | should | Links to Learn use the canonical `learn.microsoft.com/.../azure/documentdb/` path, not a legacy path that redirects (such as `cosmos-db/mongodb/vcore`). Run `node review-kit/scripts/check-links.mjs <repo> --learn-legacy`. |
| R9.7 | should | Product naming matches Learn: "Azure DocumentDB (with MongoDB compatibility)" on first use, then "Azure DocumentDB". Retired names are used only where explicitly explaining the rename. |
| R9.8 | should	| Product-specific claims and procedures validated against Microsoft Learn include a relevant, canonical Learn link in the skill or its linked reference file, near the supported guidance or in a clearly mapped References section. Links support the actual claim, not merely the product overview. |

## Skill-only rules (skill-agent-reviewer and skill-execution-tester)

| Code | Severity | Check |
| - | - | - |
| SK1.1 | must | Triggering: the frontmatter `description` makes the skill load for prompts it should handle. |
| SK1.2 | must | Triggering: the skill stays unloaded for neighbouring skills' prompts (for example vector search vs. full-text search, `query-optimization` vs. `query-optimizer`). |
| SK2.1 | should | SKILL.md stays lean. The Agent Skills spec recommends fewer than 500 lines and fewer than 5,000 tokens (https://agentskills.io/specification). |
| SK2.2 | should | Long detail moves to reference files loaded only when needed, one level deep from SKILL.md. |
| SK3.1 | must | Frontmatter is valid against the Agent Skills spec. Run `node review-kit/scripts/check-frontmatter.mjs <repo>` and cite its output. |

## Agent-specific rule codes

Each agent defines its own extra codes in its system prompt:

| Prefix | Agent |
| - | - |
| `H*` | skill-human-reviewer |
| `X*` | skill-execution-tester |
| `P*` | plugin-standards-reviewer |
| `D*` | docs-reviewer |
| `T*` | tests-reviewer |
| `F*` | root-files-reviewer |
