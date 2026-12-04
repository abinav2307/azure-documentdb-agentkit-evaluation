# Agent-kit competitive comparison

Review run: azure-2026-12-03T08-46-43-163Z-8143f0
Upstream baseline: 277ccdbba47a93fe233c09ecd02ef954640e1b02

# Five-vendor competitive evaluation — paper only

**Evidence date: 2026-12-03.** Checkout: `277ccdbba47a93fe233c09ecd02ef954640e1b02` (from `run.json`). Five competing kits were confirmed; **no vendor was left without a comparable kit**. Together with ours, six kits are compared. No kit was installed, started, deployed, or tested by this agent. All capability assessments are **per published docs/files**, not demonstrated behavior. Findings are intentionally empty.

## Kits found

| Vendor | Selected kit and primary evidence | Type | Fetch date |
|---|---|---|---|
| Ours | Local Azure/documentdb-agent-kit checkout; `README.md` and `docs/SKILLS.md` | Skills pack, platform plugins, external MCP integration, local diagnostic toolbox | 2026-12-03 |
| MongoDB Atlas | [mongodb/agent-skills README](https://raw.githubusercontent.com/mongodb/agent-skills/main/README.md), selecting `mongodb-atlas` | Skills plus plugin integrating hosted Atlas MCP | 2026-12-03 |
| Azure Database for PostgreSQL | [microsoft/postgres-skills README](https://raw.githubusercontent.com/microsoft/postgres-skills/main/README.md) | Three skills plus agent plugin and local PostgreSQL MCP integration; includes Azure-specific references | 2026-12-03 |
| AWS Aurora | [AWS Labs postgres MCP README](https://raw.githubusercontent.com/awslabs/mcp/main/src/postgres-mcp-server/README.md) | Bare MCP server for Aurora PostgreSQL and RDS PostgreSQL, not a skills pack | 2026-12-03 |
| Neon | [neondatabase/agent-skills README](https://raw.githubusercontent.com/neondatabase/agent-skills/main/README.md) | Skills, portable/plugin packaging, remote Neon MCP integration | 2026-12-03 |
| Supabase | [supabase/agent-skills README](https://raw.githubusercontent.com/supabase/agent-skills/main/README.md) | Skills and Claude plugins; skill guidance for separate CLI/MCP integration | 2026-12-03 |

Other offerings named in these sources, **not separately evaluated**: MongoDB's self-managed `mongodb` plugin; Neon's separately maintained `postgres-skills` and `neon-for-agent-platforms`; Supabase's downstream plugin repository. No additional vendor was researched or scored. AWS's three discovery searches did not establish an official Aurora skills pack closer than the selected MCP server. This is a limited discovery result, not proof that none exists.

## Scorecard

Scale: **0 absent, 1 weak, 2 adequate, 3 strong**. `U` = **unverified**, not zero. No absence score is inferred from a failed fetch. Totals are partial sums with their verified maximum, **not comparable overall rankings**.

| Kit | Tasks | Accuracy | Triggers | No-portal setup | Tests/evals | Platforms | Docs | Maintenance | Supported subtotal |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Azure DocumentDB — ours | 3 | 2 | 2 | 2 | 3 | 3 | 3 | U | 18/21; 7 dimensions |
| MongoDB Atlas skills/plugin | 2 | U | 3 | 1 | U | 3 | 2 | U | 11/15; 5 dimensions |
| Azure PostgreSQL skills/plugin | 3 | 1 | 2 | 1 | 3 | 2 | 3 | U | 15/21; 7 dimensions |
| AWS Aurora PostgreSQL MCP | 1 | 2 | U | 2 | 1 | 2 | 2 | U | 10/18; 6 dimensions |
| Neon skills/plugins | 3 | 2 | 3 | 2 | 2 | 3 | 3 | U | 18/21; 7 dimensions |
| Supabase skills/plugins | 3 | 2 | 2 | 3 | U | 2 | 3 | U | 15/18; 6 dimensions |

**Our dimension ranks among supported scores:** tasks tied 1st/6; accuracy tied 1st/5; triggers tied 3rd/5; setup tied 2nd/6; tests tied 1st/4; platforms tied 1st/6; docs tied 1st/6; maintenance unranked. Missing scores can change these ranks. An accuracy score of 2 is a small-sample assessment, not a whole-kit accuracy certification.

## Score justifications and dimension comparison

Every assessment below is per published docs/files. Local paths refer to the recorded checkout, not current upstream `main`.

### Coverage of tasks

- **Ours 3:** 17 skills cover provisioning, connections, modeling, indexing, query diagnosis, vector/FTS, monitoring, security, HA, sharding, storage, local development and MCP; no dedicated migration workflow skill in the inventory (`docs/SKILLS.md`, `skills/*/SKILL.md`).
- **MongoDB 2:** README explicitly bundles query authoring, schema design, optimization and Atlas Search/Vector Search with hosted MCP; the sampled optimizer adds Performance Advisor workflows, but full provisioning/security/migration coverage was not established ([README](https://raw.githubusercontent.com/mongodb/agent-skills/main/README.md), [optimizer](https://raw.githubusercontent.com/mongodb/agent-skills/main/skills/mongodb-query-optimizer/SKILL.md)).
- **Azure PostgreSQL 3:** documented generic, Azure, graph and Oracle-application migration workflows span development and operations ([README](https://raw.githubusercontent.com/microsoft/postgres-skills/main/README.md)).
- **AWS 1:** selected server primarily supplies SQL execution, connections and cluster creation, rather than broad task guidance ([README](https://raw.githubusercontent.com/awslabs/mcp/main/src/postgres-mcp-server/README.md)).
- **Neon 3:** connections, schema migrations, isolated branching, diagnostics, autoscaling, search and backend-service skills give broad developer coverage ([README](https://raw.githubusercontent.com/neondatabase/agent-skills/main/README.md), [database skill](https://raw.githubusercontent.com/neondatabase/agent-skills/main/skills/neon-postgres/SKILL.md)).
- **Supabase 3:** database, auth, functions, realtime, storage, vectors, schema workflows and security are explicitly covered ([README](https://raw.githubusercontent.com/supabase/agent-skills/main/README.md), [Supabase skill](https://raw.githubusercontent.com/supabase/agent-skills/main/skills/supabase/SKILL.md)).
- **Lead/trail:** ours is in the broad-coverage group and unusually explicit about local cross-layer diagnostics. Azure PostgreSQL offers a dedicated migration skill; Neon gives a production-like migration-test workflow. Those are better workflow exemplars, not a reason to copy unsupported database features.

### Accuracy — bounded spot checks

- **Ours 2:** three sampled claims have two clear matches and one scope caveat. `documentdb-data-modeling`'s 16 MB limit matches Learn: “The maximum ... BSON document size ... is 16 MB per document.” HA's 99.99% in-region / 99.995% combined HA+DR distinction matches Learn: “The combination of two provides 99.995% SLA.” README's “99.03% MongoDB-compatible” is underqualified: Learn says the figure “counts supported MongoDB operators” and “excludes administrative commands.” Sources: local `README.md:12`, sampled skill descriptions; [size](https://learn.microsoft.com/en-us/azure/documentdb/max-document-size), [HA/DR](https://learn.microsoft.com/en-us/azure/documentdb/high-availability-replication-best-practices), [at a glance](https://learn.microsoft.com/en-us/azure/documentdb/at-a-glance), all fetched through Learn tools on 2026-12-03.
- **MongoDB U:** the optimizer's `collection-indexes` lookup is supported by the official tool table: “Returns information about collection indexes, including ... vector search indexes ... and ... lexical search indexes.” A second independent optimizer/API claim was not verified within the eight-fetch budget; exact argument shapes and Performance Advisor operation enums remain unverified ([optimizer](https://raw.githubusercontent.com/mongodb/agent-skills/main/skills/mongodb-query-optimizer/SKILL.md), [official tools, offset 300000](https://www.mongodb.com/docs/mcp-server/tools/)).
- **Azure PostgreSQL 1:** two checks: the five-day deleted-server recovery window matches Learn; README's upgrade catalog says “no skip-version,” whereas Learn explicitly says “The service provides the flexibility to skip versions and upgrade directly to later versions.” This is a published-text contradiction, not an observed runtime failure ([README](https://raw.githubusercontent.com/microsoft/postgres-skills/main/README.md), [deleted-server docs](https://learn.microsoft.com/en-us/azure/postgresql/backup-restore/how-to-restore-deleted-server), [upgrade docs](https://learn.microsoft.com/en-us/azure/postgresql/configure-maintain/concepts-major-version-upgrade)).
- **AWS 2:** two README prerequisites match official Aurora docs: Data API requires enabling it for the cluster, and it uses database credentials stored in Secrets Manager with appropriate permissions ([README](https://raw.githubusercontent.com/awslabs/mcp/main/src/postgres-mcp-server/README.md), [Data API](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/data-api.html), [enabling](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/data-api.enabling.html)).
- **Neon 2:** two checks: branches are copy-on-write clones with isolated compute; driver guidance distinguishes HTTP one-shot queries and WebSocket transaction support. Official docs support branching and clarify that HTTP also supports **non-interactive transactions**, making the skill's brief driver distinction less precise than the docs ([skill](https://raw.githubusercontent.com/neondatabase/agent-skills/main/skills/neon-postgres/SKILL.md), [branching](https://neon.com/docs/introduction/branching.md), [driver](https://neon.com/docs/serverless/serverless-driver.md)).
- **Supabase 2:** two sampled security claims match official docs: grants control table-level operations while RLS controls rows, and UPDATE requires a corresponding SELECT policy ([skill](https://raw.githubusercontent.com/supabase/agent-skills/main/skills/supabase/SKILL.md), [RLS docs](https://supabase.com/docs/guides/database/postgres/row-level-security.md)). Other claims in the large security checklist were deliberately not checked.
- **Lead/trail:** no kit earns a strong whole-kit accuracy rating from this sample. Supabase's explicit changelog/current-doc lookup and Neon's generated-reference provenance are useful freshness practices. Azure PostgreSQL's actual contradiction demonstrates that plentiful tests and detailed docs do not establish current factual correctness.

### Trigger quality

- **Ours 2:** useful task descriptions and negative query-authoring boundary, but `query-optimization`, `query-optimizer` and `indexing` overlap; `driver` and `connection` also share initialization/pool vocabulary. `AGENTS.md` introduces an optional helper installation question before manual routing (`skills/*/SKILL.md`, `AGENTS.md:39–48`).
- **MongoDB 3:** optimizer explicitly excludes general query writing and describes degraded behavior without database/API access in `compatibility` ([optimizer](https://raw.githubusercontent.com/mongodb/agent-skills/main/skills/mongodb-query-optimizer/SKILL.md)). This score is for the sampled description, not an activation experiment.
- **Azure PostgreSQL 2:** terse umbrella frontmatter is supported by a detailed keyword/reference routing table and managed-service capability gate ([skill](https://raw.githubusercontent.com/microsoft/postgres-skills/main/plugin/skills/postgresql-best-practices/SKILL.md)).
- **AWS U:** exposed tool-description coverage was not sufficiently sampled; internal helper parameter descriptions are not evidence of MCP trigger quality.
- **Neon 3:** database frontmatter assigns new backends/auth/files to a parent and live queries to realtime; it also carries concrete symptom and error triggers ([skill](https://raw.githubusercontent.com/neondatabase/agent-skills/main/skills/neon-postgres/SKILL.md)).
- **Supabase 2:** comprehensive triggers, but “ANY task involving Supabase” and the database-before-any-change description substantially overlap ([Supabase](https://raw.githubusercontent.com/supabase/agent-skills/main/skills/supabase/SKILL.md), [Postgres](https://raw.githubusercontent.com/supabase/agent-skills/main/skills/supabase-postgres-best-practices/SKILL.md)).
- **Lead/trail:** ours trails the sampled MongoDB and Neon descriptions. Neon's explicit parent/sibling ownership is a concrete model for eliminating our neighboring-skill ambiguity.

### Setup without a portal

- **Ours 2:** installer documents `--yes` and environment-supplied credentials; deployment supplies Bicep/CLI paths and README names hosted identity options. However, deployment preflight is user-login oriented and unattended guidance stops at file generation (`docs/installation/requirements-and-flags.md`, `skills/azure-deployment/SKILL.md:18–64`, `README.md:142–154`).
- **MongoDB 1:** marketplace and direct-skill installation are documented, but the selected Atlas plugin's first authentication requires browser OAuth; no unattended alternative was established ([README](https://raw.githubusercontent.com/mongodb/agent-skills/main/README.md)).
- **Azure PostgreSQL 1:** terminal installation and saved read-only profiles avoid a portal, but the documented setup requires a hidden password prompt and user-performed Azure login; an unattended credential path was not established ([setup](https://raw.githubusercontent.com/microsoft/postgres-skills/main/plugin/SETUP.md)).
- **AWS 2:** environment/profile credentials, API-driven cluster creation and connection modes are documented; full end-to-end least-privilege setup is less turnkey ([README](https://raw.githubusercontent.com/awslabs/mcp/main/src/postgres-mcp-server/README.md)).
- **Neon 2:** CLI is the default and existing `DATABASE_URL`/project context is reused, but sampled plugin install still uses OAuth and first-time unattended auth was not established ([skill](https://raw.githubusercontent.com/neondatabase/agent-skills/main/skills/neon-postgres/SKILL.md), [README](https://raw.githubusercontent.com/neondatabase/agent-skills/main/README.md)).
- **Supabase 3:** skill explicitly distinguishes browser OAuth from scoped-token CI authentication, names the environment token path and permission troubleshooting ([skill](https://raw.githubusercontent.com/supabase/agent-skills/main/skills/supabase/SKILL.md)).
- **Lead/trail:** Supabase supplies the clearest published unattended-auth branch. Ours is ahead of browser/prompt-only setup descriptions but needs a coherent pre-authenticated deployment path; noninteractive must not mean bypassing cost approval.

### Testing/evals

- **Ours 3:** deterministic diagnostic contracts, real-model routing/quality experiments and SDK/route-efficiency benchmarks are backed by workflows; PR checks are separated from paid scheduled/manual work (`testing/`, `evals/`, `benchmarks/`, `.github/workflows/diagnostic-regression.yml`, `skill-evaluations.yml`, `skill-efficacy-benchmark.yml`). No run result is certified here.
- **MongoDB U:** `.github/` exists, but fetched material did not establish test/eval jobs before the budget was exhausted.
- **Azure PostgreSQL 3:** published CI has deterministic routing gates, migration tests, actual agent plugin install/list jobs, three-OS MCP launch jobs, database-version SQL validation and MCP integration lanes ([CI](https://raw.githubusercontent.com/microsoft/postgres-skills/main/.github/workflows/ci.yml)). Configured jobs are not verified successes.
- **AWS 1:** pyproject supplies pytest, async/live markers, coverage and test paths, but actual tests and CI execution were not inspected ([pyproject](https://raw.githubusercontent.com/awslabs/mcp/main/src/postgres-mcp-server/pyproject.toml)).
- **Neon 2:** PR/push CI calls `validate:ci`; contributing docs enumerate schema, skill, reference-graph, vendored-copy/hash and version checks. Behavioral model evals were not established ([CI](https://raw.githubusercontent.com/neondatabase/agent-skills/main/.github/workflows/validate.yml), [contributing](https://raw.githubusercontent.com/neondatabase/agent-skills/main/CONTRIBUTING.md)).
- **Supabase U:** contributing docs name `pnpm test` and release automation, but the referenced release workflow fetch returned 404; test implementation/CI coverage was not established ([contributing](https://raw.githubusercontent.com/supabase/agent-skills/main/CONTRIBUTING.md)).
- **Lead/trail:** ours leads in documented real-model comparisons and cost accounting; Azure PostgreSQL leads in explicit platform-install and multi-version sample validation. Both receive 3, with different strengths.

### Platform reach

- **Ours 3:** actual Claude, Codex and Cursor manifests, Gemini extension, `.agents` marketplace and shared MCP configuration; docs also cover Copilot installation (`.claude-plugin/`, `.codex-plugin/`, `.cursor-plugin/`, `.agents/`, `gemini-extension.json`, `mcp.json`, `README.md`). Packaging presence is not install verification.
- **MongoDB 3:** README supplies Claude, Cursor, Codex, Copilot CLI/VS Code and Grok plugin installation paths ([README](https://raw.githubusercontent.com/mongodb/agent-skills/main/README.md)).
- **Azure PostgreSQL 2:** three documented agent platforms, reinforced by CI install jobs ([README](https://raw.githubusercontent.com/microsoft/postgres-skills/main/README.md), [CI](https://raw.githubusercontent.com/microsoft/postgres-skills/main/.github/workflows/ci.yml)).
- **AWS 2:** stdio MCP config examples for Kiro, Cursor, VS Code and Windows; no skills/plugin packaging established ([README](https://raw.githubusercontent.com/awslabs/mcp/main/src/postgres-mcp-server/README.md)).
- **Neon 3:** portable root packaging plus Claude, Cursor, Antigravity, Kimi and Pi integration are documented with distinct paths ([README](https://raw.githubusercontent.com/neondatabase/agent-skills/main/README.md), [contributing](https://raw.githubusercontent.com/neondatabase/agent-skills/main/CONTRIBUTING.md)).
- **Supabase 2:** generic Agent Skills compatibility and concrete Claude plugin commands; the “18+” claim is not treated as 18 independently verified packages ([README](https://raw.githubusercontent.com/supabase/agent-skills/main/README.md)).
- **Lead/trail:** ours is in the strongest reach group, including explicit Gemini packaging. Neon documents additional packaging and source/copy invariants; expanding reach should follow verified demand, not raw client counts.

### Docs

- **Ours 3:** OS-specific installation, verify/update/uninstall/troubleshooting, task catalog, diagnostic examples and separate testing guides are present (`README.md`, `docs/SKILLS.md`, `docs/installation/`, `evals/README.md`).
- **MongoDB 2:** clear per-client install and OAuth guide plus a separate self-managed pointer; sampled main README is less extensive about verification and operational safety ([README](https://raw.githubusercontent.com/mongodb/agent-skills/main/README.md)).
- **Azure PostgreSQL 3:** detailed onboarding, privacy, effective permissions, uninstall/access removal and explicit “when not to use” guidance ([README](https://raw.githubusercontent.com/microsoft/postgres-skills/main/README.md), [setup](https://raw.githubusercontent.com/microsoft/postgres-skills/main/plugin/SETUP.md)).
- **AWS 2:** many connection-mode examples and detailed read-only/TLS boundaries, but long overlapping configuration examples make the initial path less clear ([README](https://raw.githubusercontent.com/awslabs/mcp/main/src/postgres-mcp-server/README.md), [changelog](https://raw.githubusercontent.com/awslabs/mcp/main/src/postgres-mcp-server/CHANGELOG.md)).
- **Neon 3:** installation, prompt examples, source-of-truth rules, migration of stale skill names and reference-generation practices ([README](https://raw.githubusercontent.com/neondatabase/agent-skills/main/README.md), [contributing](https://raw.githubusercontent.com/neondatabase/agent-skills/main/CONTRIBUTING.md)).
- **Supabase 3:** skill supplies security checklist, version discovery, failure recovery, schema-workflow split and current-doc lookup; best-practice references are impact-prioritized ([skills](https://raw.githubusercontent.com/supabase/agent-skills/main/skills/supabase/SKILL.md), [Postgres skill](https://raw.githubusercontent.com/supabase/agent-skills/main/skills/supabase-postgres-best-practices/SKILL.md)).
- **Lead/trail:** ours has strong installation and testing documentation. Azure PostgreSQL better explains that local MCP does not imply local model processing and that agent confirmation is not database-enforced authorization. Supabase supplies a useful impact-priority navigation pattern.

### Maintenance activity

**All six U.** Our last commit date, 90-day commit count and contributor count could not be obtained without a shell. `CHANGELOG.md` has a 2026-11-12 entry, but that is not a Git commit date. GitHub search metadata reported recently updated repositories, but `updated_at` is not a last-commit or issue-responsiveness metric. MongoDB's fetched HTML exposed **83 total commits**, not 90-day activity; last-date cells were placeholders. Neon's/Supabase's initial GitHub pages were HTML headers. AWS's changelog is largely “Unreleased”; it does not establish release timing. Azure PostgreSQL release/issue metrics were not visible. No maintenance leader or rank can be supported.

## Our inventory

All folders are under `skills/`. Names and descriptions were read from frontmatter (descriptions below are condensed, not verbatim).

| Folder | `name` | Description / activation scope |
|---|---|---|
| azure-deployment | documentdb-azure-deployment | Provision clusters with Bicep/CLI/Terraform; firewall, connection retrieval and teardown |
| connection | documentdb-connection | Client pool/timeouts and connection-error tuning for serverless/API/high-traffic workloads |
| data-modeling | documentdb-data-modeling | Embed/reference decisions, document size, denormalization, relationships and schema versions |
| driver | documentdb-driver | Singleton client and connection reuse; directs full pool tuning to connection |
| full-text-search | documentdb-full-text-search | BM25, fuzzy/phrase/prefix, analyzers, hierarchical identifiers and hybrid retrieval |
| high-availability | documentdb-high-availability | Production topology, availability zones, replicas, failover and backup retention |
| indexing | documentdb-indexing | Index types/shapes, query-pattern selection, index budget and write cost |
| local-deployment | documentdb-local-deployment | Local container/Compose, connection/TLS configuration, sample data and parity |
| mcp-setup | documentdb-mcp-setup | Client MCP installation, profiles and connection/auth/profile troubleshooting |
| monitoring | documentdb-monitoring | Diagnostic settings, slow-query logs, metrics, alerts and incidents |
| natural-language-querying | documentdb-natural-language-querying | Read-only find/aggregation generation and SQL-like translation; excludes optimization |
| query-optimization | documentdb-query-optimization | Explain/index-use rules for specific queries; points to optimizer for full workflow |
| query-optimizer | documentdb-query-optimizer | Performance/index diagnosis only; excludes ordinary query authoring |
| security | documentdb-security | TLS, private networking, Entra/RBAC, CMK and compliance posture |
| sharding | documentdb-sharding | When to shard, shard-key choice/change, sizing and skew diagnosis |
| storage | documentdb-storage | Storage-type choice, tier-dependent I/O guidance and change sequencing |
| vector-search | documentdb-vector-search | Vector index choice/tuning/compression for RAG and semantic search |

Packaging: `.claude-plugin/{marketplace,plugin}.json`, `.codex-plugin/plugin.json`, `.cursor-plugin/plugin.json`, `.agents/plugins/marketplace.json`, `gemini-extension.json`, `GEMINI.md`, `AGENTS.md`, shared `mcp.json`, shell/PowerShell installers and OS/client installation guides. The shared MCP config defaults writes/management off and references administrator-supplied connection profiles.

Tests/evals/benchmarks: `testing/` (68 files including harness and scenario contracts), `evals/` (routing/quality experiments and token harness), `benchmarks/documentdb-sdk-skills/`, `benchmarks/documentdb-route-efficiency/`; supporting `compat/`, `scenarios/`, and `.github/agents/skill-reviewer/`. CI inventory: `codeql.yml`, `diagnostic-regression.yml`, `skill-efficacy-benchmark.yml`, `skill-evaluations.yml`, `snyk.yml`. Only the three testing/evaluation workflow bodies were reviewed. Security workflows were inventoried, not evaluated.

## Checks not performed

- **Shell-based checks were NOT run by this agent:** local Git history/count/contributors, link/frontmatter scripts, test suites, linters and benchmark execution. The host owns collection/static checking; no host result is asserted here.
- No competitor cloning/install/deployment/MCP launch, credentials, live database operations or runtime comparisons were performed, by design.
- General WebSearch is unavailable; discovery used GitHub repository metadata search. Initial empty-path listing was rejected; listing `.` succeeded. Existing `priorities.md` was absent.
- Five GitHub API tree/content fetches returned 403; Supabase's referenced release-workflow raw fetch returned 404. All failures are recorded in `blocked`.
- All vendors reached eight fetch attempts (pagination and failures counted). Unsupported accuracy/test/trigger/maintenance metrics remain U; full manifests, all skill bodies, issue responsiveness, releases and execution behavior were not exhaustively verified.

## Evidence appendix

All successful web fetches below were dated **2026-12-03**. Failed attempts are marked. Repository search snippets were used only for discovery, not as proof of kit behavior.

### Discovery searches (FindRepositories)

- MongoDB: `org:mongodb agent skills` — https://api.github.com/search/repositories?per_page=5&q=org%3Amongodb%20agent%20skills
- Azure PostgreSQL: `org:Azure postgresql agent` — https://api.github.com/search/repositories?per_page=5&q=org%3AAzure%20postgresql%20agent ; `postgresql agent skills Azure` — https://api.github.com/search/repositories?per_page=5&q=postgresql%20agent%20skills%20Azure
- AWS: `org:awslabs aurora mcp` — https://api.github.com/search/repositories?per_page=5&q=org%3Aawslabs%20aurora%20mcp ; `org:awslabs mcp` — https://api.github.com/search/repositories?per_page=5&q=org%3Aawslabs%20mcp ; `aurora agent skills` — https://api.github.com/search/repositories?per_page=5&q=aurora%20agent%20skills
- Neon: `org:neondatabase agent skills` — https://api.github.com/search/repositories?per_page=5&q=org%3Aneondatabase%20agent%20skills
- Supabase: `org:supabase agent skills` — https://api.github.com/search/repositories?per_page=5&q=org%3Asupabase%20agent%20skills

### Competitor fetch ledger (8 attempts each)

**MongoDB:**
1. https://github.com/mongodb/agent-skills (offset 0; HTML header)
2. https://raw.githubusercontent.com/mongodb/agent-skills/main/README.md
3. https://api.github.com/repos/mongodb/agent-skills/git/trees/main?recursive=1 (403; tool error rendered URL without query)
4. https://www.mongodb.com/docs/agent-skills/ (offset 0; HTML header)
5. https://github.com/mongodb/agent-skills (offset 180000; directory/83-commit evidence)
6. https://github.com/mongodb/agent-skills/tree/main/skills (offset 160000)
7. https://raw.githubusercontent.com/mongodb/agent-skills/main/skills/mongodb-query-optimizer/SKILL.md
8. https://www.mongodb.com/docs/mcp-server/tools/ (offset 300000)

**Azure PostgreSQL:**
1. https://raw.githubusercontent.com/microsoft/postgres-skills/main/README.md (offset 0)
2. https://api.github.com/repos/microsoft/postgres-skills/git/trees/main?recursive=1 (403)
3. https://raw.githubusercontent.com/microsoft/postgres-skills/main/README.md (offset 16000)
4. https://raw.githubusercontent.com/microsoft/postgres-skills/main/plugin/skills/postgresql-best-practices/SKILL.md
5. https://raw.githubusercontent.com/microsoft/postgres-skills/main/plugin/SETUP.md
6. https://learn.microsoft.com/en-us/azure/postgresql/backup-restore/how-to-restore-deleted-server (Learn fetch)
7. https://learn.microsoft.com/en-us/azure/postgresql/configure-maintain/concepts-major-version-upgrade (Learn fetch)
8. https://raw.githubusercontent.com/microsoft/postgres-skills/main/.github/workflows/ci.yml

**AWS:**
1. https://raw.githubusercontent.com/awslabs/mcp/main/src/postgres-mcp-server/README.md
2. https://api.github.com/repos/awslabs/mcp/contents/src/postgres-mcp-server (403)
3. https://raw.githubusercontent.com/awslabs/mcp/main/src/postgres-mcp-server/awslabs/postgres_mcp_server/server.py (offset 0)
4. https://raw.githubusercontent.com/awslabs/mcp/main/src/postgres-mcp-server/pyproject.toml
5. https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/data-api.html
6. https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/data-api.enabling.html
7. https://raw.githubusercontent.com/awslabs/mcp/main/src/postgres-mcp-server/CHANGELOG.md
8. https://raw.githubusercontent.com/awslabs/mcp/main/src/postgres-mcp-server/awslabs/postgres_mcp_server/server.py (offset 42000)

**Neon:**
1. https://github.com/neondatabase/agent-skills (offset 0; HTML header)
2. https://raw.githubusercontent.com/neondatabase/agent-skills/main/README.md
3. https://api.github.com/repos/neondatabase/agent-skills/git/trees/main?recursive=1 (403)
4. https://raw.githubusercontent.com/neondatabase/agent-skills/main/skills/neon-postgres/SKILL.md
5. https://raw.githubusercontent.com/neondatabase/agent-skills/main/CONTRIBUTING.md
6. https://neon.com/docs/introduction/branching.md
7. https://neon.com/docs/serverless/serverless-driver.md
8. https://raw.githubusercontent.com/neondatabase/agent-skills/main/.github/workflows/validate.yml

**Supabase:**
1. https://github.com/supabase/agent-skills (offset 0; HTML header)
2. https://raw.githubusercontent.com/supabase/agent-skills/main/README.md
3. https://api.github.com/repos/supabase/agent-skills/git/trees/main?recursive=1 (403)
4. https://raw.githubusercontent.com/supabase/agent-skills/main/skills/supabase-postgres-best-practices/SKILL.md
5. https://raw.githubusercontent.com/supabase/agent-skills/main/skills/supabase/SKILL.md
6. https://supabase.com/docs/guides/auth/row-level-security.md (redirected to https://supabase.com/docs/guides/database/postgres/row-level-security.md)
7. https://raw.githubusercontent.com/supabase/agent-skills/main/.github/workflows/release-please.yml (404)
8. https://raw.githubusercontent.com/supabase/agent-skills/main/CONTRIBUTING.md

### Our official-doc checks

Learn search: `Azure DocumentDB 16 MB document size high availability 99.99 99.995 DiskANN HNSW IVF`; full pages fetched:
- https://learn.microsoft.com/en-us/azure/documentdb/max-document-size
- https://learn.microsoft.com/en-us/azure/documentdb/high-availability-replication-best-practices
- https://learn.microsoft.com/en-us/azure/documentdb/at-a-glance

Azure PostgreSQL Learn search: `Azure Database PostgreSQL flexible server deleted server restore five days major version upgrade skip versions`; full pages are in its eight-fetch ledger above. Search-only results were not used as proof.

### Local file-tool evidence

Framework reads: `rules.md`, `rubric.md`, `findings-format.md`. Run reads: `run.json`; `priorities.md` (ENOENT). Repo listings: `.` (including page offset 300), `testing/`; initial empty-directory listing rejected. Repo searches: `skills/` for `description:` and `name:`. Repo reads: `README.md`, `docs/SKILLS.md`, `AGENTS.md`, `CHANGELOG.md`, `docs/installation/requirements-and-flags.md`, `evals/README.md`, `skills/azure-deployment/SKILL.md`, `skills/connection/SKILL.md`, `skills/query-optimizer/SKILL.md`, `skills/storage/SKILL.md`, `skills/sharding/SKILL.md`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `.codex-plugin/plugin.json`, `.cursor-plugin/plugin.json`, `.agents/plugins/marketplace.json`, `gemini-extension.json`, `mcp.json`, `.github/workflows/diagnostic-regression.yml`, `.github/workflows/skill-evaluations.yml`, `.github/workflows/skill-efficacy-benchmark.yml`.

**Commands actually run: none.** Required Git history checks and shell/static/test checks remain blocked; no command transcript is implied by code quoted from published files.

## Host output destinations

`summary/competitive.md`; `priorities.md`; `blocked/competitive-evaluator.jsonl`. This agent returns structured content only; the host writes reports. Top priorities: unattended auth/deployment, privacy/permission boundaries, neighboring-skill routing, real platform-install checks, migration decision workflows.


## Prioritized gaps

# Competitive review priorities

Evidence date: **2026-12-03**; target checkout `277ccdbba47a93fe233c09ecd02ef954640e1b02`.

These are **review priorities, not findings or PR instructions**. Competitor examples are per published docs, not executed behavior. Reviewers must establish the target-kit gap independently and check Azure DocumentDB support before proposing changes. Preserve ours' strengths: broad task coverage, local read-only diagnostics, default write gates, real-model eval design and cost-separated CI.

1. **Make pre-authenticated deployment and unattended auth a complete path.** Better exemplar: [Supabase skill](https://raw.githubusercontent.com/supabase/agent-skills/main/skills/supabase/SKILL.md) distinguishes browser OAuth from scoped-token CI auth and permission errors. **Areas: skills, docs.** Inspect deployment preflight's signed-in-user assumption, installer `--yes`, environment credentials and README hosted identity guidance; ensure an existing approved identity can proceed without browser prompts or renewed configuration questions. Keep explicit approval for paid changes.

2. **Explain model data disclosure and effective permission boundaries at first connection.** Better exemplar: [Azure PostgreSQL setup](https://raw.githubusercontent.com/microsoft/postgres-skills/main/plugin/SETUP.md) states that a local MCP process can still send results into an AI-provider interaction, and agent approvals are not database-enforced authorization. **Areas: docs, root-files, plugins.** Check installation/configuration/security guidance for least-privilege profiles, metadata/row minimization, secret handling, write-gate limitations and a clear remove-access path.

3. **Give neighboring skills an unambiguous owner and fallback, without requiring a helper installation conversation.** Better exemplar: [Neon database frontmatter](https://raw.githubusercontent.com/neondatabase/agent-skills/main/skills/neon-postgres/SKILL.md) routes new backends to its parent and live queries to realtime; [MongoDB optimizer](https://raw.githubusercontent.com/mongodb/agent-skills/main/skills/mongodb-query-optimizer/SKILL.md) excludes general query writing and describes degraded capability. **Areas: skills, root-files, tests.** Review query-optimization/query-optimizer/indexing and driver/connection overlaps; test positive and negative prompts and the AGENTS fallback when find-skills is unavailable.

4. **Validate actual packaged-agent installation and MCP launch, not only manifest structure.** Better exemplar: [Azure PostgreSQL CI](https://raw.githubusercontent.com/microsoft/postgres-skills/main/.github/workflows/ci.yml) configures Claude/Copilot/Codex install-and-list jobs and three-OS launches. **Areas: plugins, tests.** Inspect whether target workflows exercise the exact shipped manifests, client discovery, skill/reference availability and restart/uninstall behavior. Distinguish configured jobs from successful runs; this evaluator ran none.

5. **Add or strengthen an explicit migration assessment, rehearsal and cutover decision workflow.** Better exemplar: [Azure PostgreSQL README](https://raw.githubusercontent.com/microsoft/postgres-skills/main/README.md) has a dedicated Oracle-app migration skill; [Neon database skill](https://raw.githubusercontent.com/neondatabase/agent-skills/main/skills/neon-postgres/SKILL.md) requires migration testing on a production-like branch. **Areas: skills, docs, tests.** Our inventory has modeling/compatibility material but no dedicated migration skill. Look for compatibility stop conditions, connection-change limitations, verified Azure-supported transfer paths, rollback and readback contracts. Do not copy Neon's database branching capability as if DocumentDB had it.

6. **Keep plugin versions, copied skills and MCP dependencies reproducibly synchronized.** Better exemplar: [Neon contributing guide](https://raw.githubusercontent.com/neondatabase/agent-skills/main/CONTRIBUTING.md) centralizes versions and enforces copy/hash invariants in CI. **Areas: plugins, root-files, tests.** Inspect all 0.1.0 manifests, shared/embedded MCP definitions, upstream-main defaults and installer ref controls; determine whether release/version equality and content parity have machine-checked guards before proposing new machinery.

7. **Make current-doc provenance and freshness checks part of the maintenance workflow.** Better exemplars: [Neon's generated reference/hash checks](https://raw.githubusercontent.com/neondatabase/agent-skills/main/CONTRIBUTING.md) and [Supabase's changelog-first rule](https://raw.githubusercontent.com/supabase/agent-skills/main/skills/supabase/SKILL.md). **Areas: skills, docs, tests.** Check canonical Learn scope, refresh dates, duplicated numeric claims and references. Our README's broad 99.03% phrase needs operator-scope review. Azure PostgreSQL's fetched no-skip-version claim contradicts Learn, so do not assume a competitor's elaborate CI makes its facts authoritative.

8. **Route cloud diagnosis through supported live evidence, with clear local-tool boundaries.** Better exemplar: [MongoDB optimizer](https://raw.githubusercontent.com/mongodb/agent-skills/main/skills/mongodb-query-optimizer/SKILL.md) distinguishes connection-backed explain/index inspection from Atlas Performance Advisor access and query-shape-only advice. **Areas: skills, docs, tests.** Review our optimizer/monitoring/toolbox route for target detection, exact available tools, minimal sampling, missing-permission fallback and before/after evidence. Preserve the explicit local-container scope of PostgreSQL-engine diagnostics; do not imply they work against managed Azure internals.

9. **Bound retries and give diagnostic recovery rules instead of open-ended repair loops.** Better exemplar: [Supabase core principles](https://raw.githubusercontent.com/supabase/agent-skills/main/skills/supabase/SKILL.md) stops repeating a failed approach after 2–3 attempts and directs current-doc/log inspection. **Areas: skills, docs, tests.** Inspect deployment preflight's repair/re-run wording, authentication/provider waits and MCP troubleshooting for retry limits, state readback, exact error branches and explicit escalation without switching targets or privileges.

10. **Document release artifacts, downstream propagation and impact-prioritized reference navigation.** Better exemplar: [Supabase README](https://raw.githubusercontent.com/supabase/agent-skills/main/README.md) describes per-skill archives/discovery and impact categories; [contributing guide](https://raw.githubusercontent.com/supabase/agent-skills/main/CONTRIBUTING.md) documents version updates and downstream dispatch. **Areas: root-files, plugins, docs, tests.** Review our changelog-to-manifest update process, consumer pin/update guidance, downstream marketplaces and ordering of high-impact rules. Supabase's referenced release-workflow fetch returned 404, so this is a documented-process exemplar, not verified CI superiority; do not adopt its discovery schema without a separate standards check.

## Review limitations

No shell checks, installs, test suites, link/frontmatter scripts, platform smoke tests, live operations or competitor execution were run by this evaluator. Maintenance ranks are unverified. Five API fetches failed with 403 and the Supabase release-workflow fetch failed with 404; full ledger and per-score caveats are in `summary/competitive.md` and structured `blocked` output. These priorities must not be normalized into PR findings without each reviewer's own evidence.


Paper-only comparison. Competitor kits were not executed. This report is not an upstream code-change proposal.
