# LotteReal — An AI-Operated Real Estate Web Platform

[![Live site](https://img.shields.io/badge/live-lottes.co.kr-0A66C2)](https://lottes.co.kr/)
[![Deployment](https://img.shields.io/badge/deployment-GitHub%20Pages-222)](./DEPLOY.md)

LotteReal is a production real estate website for Seoul, South Korea. AI agents do day-to-day engineering and operations: they refresh public market data, implement changes, investigate failures, and verify releases. The owner sets product goals and decides which production changes the agents may make. Preparing a change and having permission to release it are separate things.

This is not a one-shot “AI-generated website.” It is a live experiment in **harness engineering**. The repository is the operating environment that gives AI agents the context, tools, tests, evidence requirements, publication boundaries, and rollback paths needed to operate and improve a real service safely over time.

**Live:** [https://lottes.co.kr](https://lottes.co.kr)

## Project thesis

Most AI software demos stop after code generation or require a human to complete the delivery loop. LotteReal explores two harder questions:

> How safely can a goal-directed AI operate a real platform all the way from intent to production, incident response, and continuous improvement?
>
> What does the software development lifecycle become when AI is not merely a coding assistant, but the engineer and operator responsible for closing the loop?

The experiment is whether the repository can carry enough of the operating knowledge that a new agent can pick up a task, reproduce a failure, and show what changed without relying on the previous agent's chat history.

## What the AI operates

The agentic harness can work across the full product lifecycle:

- **Frontend:** responsive property discovery, listing detail flows, multilingual guidance, accessibility, metadata, canonical URLs, and strict Content Security Policy.
- **Backend:** versioned Supabase schema, RPCs, Row Level Security, inquiry handling, public-data access, and privacy boundaries.
- **Content:** sourced market and policy reports generated into stable, indexable static pages.
- **Data quality:** deterministic exports, checksums, atomic publication, schema-aware tests, and source-date validation.
- **Security and privacy:** secret exclusion, customer-data boundaries, dependency integrity, CSP enforcement, and fail-closed repository checks.
- **Delivery:** branch isolation, pull-request CI, deterministic GitHub Pages artifacts, deployment monitoring, production smoke tests, and reversible hotfixes.
- **Operations:** maintenance checks, analytics minimization, incident diagnosis, and turning concrete failures into permanent regressions.
- **Customer inquiries:** AI assists with routine intake and triage under explicit rules. Submitted contact details stay out of public output and engineering examples.

## How we run the SDLC

Routine jobs and open-ended engineering use different tools. A public price refresh follows a repeatable script with input checks and generated output ([example refresh](https://github.com/suh004757/lottereal/commit/8cce1a59418e9d4af3ac709ed6965864b7f5c863)). An agent investigates when the output looks wrong, when concurrent changes conflict, or when a new feature needs a decision. We don't ask a model to improvise a run that can be expressed in code.

1. **Define the observable result.** For a listing change, specify what should appear in each public list, what an old link should show, and what should happen if a lookup fails. For a release, spell out which parts may ship and which must stay off.
2. **Implement and review in isolation.** Agents work on separate branches, use synthetic data for sensitive flows, and write down what they tested. On larger changes, implementation and review are separate passes. Review can send a patch back without holding up unrelated routine work.
3. **Verify the actual output.** A test against a mock does not prove a browser flow, and a good browser flow does not prove that a backend change is ready. CI builds the same Pages artifact used for release. For live changes, we check what actually shipped and keep a rollback path.
4. **Feed failures back into the next run.** If something breaks, reproduce it on the relevant revision, make the smallest fix, and leave a regression test or a release check the next agent can run without reading the old conversation.

## What broke, and what changed

**The deployed artifact needed its own checks.** A correct repository tree was not enough to prove that the site would deploy as intended. Moving the site under `public/` made the boundary explicit, but we still had to harden how the artifact was written and restore the custom 404. The release now builds and checks the artifact rather than publishing the repository root. See [the artifact and 404 fix](https://github.com/suh004757/lottereal/commit/f39a815) and [the deployment guide](./DEPLOY.md).

**Two valid price refreshes could still conflict.** Parallel changes updated the same generated price pages. Choosing one side of a merge could discard valid updates from the other. The resolution merged the current inputs and regenerated the villa price pages on the new base. See [the merge and regeneration](https://github.com/suh004757/lottereal/commit/7c6e8c9).

**An unrelated test could stop a publication.** Article test fixtures passed on the day they were written and failed the next day because they used the real clock. The publisher runs the full suite, so this blocked the publishing path even though the article had not changed. We pinned the clock in the fixtures instead of weakening the publisher checks. See [the clock fix](https://github.com/suh004757/lottereal/commit/f8cf833).

**A passing data check missed a visible UI bug.** After a listing moved to Jamsilsari, the old detail page hid the features list but left its heading above empty space. Testing the old link in a browser exposed what a visibility check on the list alone had missed. The fix hides the heading with the list and keeps the link to the new detail page. See [the detail-page fix](https://github.com/suh004757/lottereal/commit/1be36b1).

**A rehearsal is not an activation.** The [article publishing rehearsal](https://github.com/suh004757/lottereal/commit/5e3f828) exercises the publishing workflow with a fake backend and a temporary Git repository. That lets an agent check what happens when a step fails without creating a public article. We report merged code, rehearsal results, and live behavior separately.

## Harness engineering principles

### 1. The repository is executable context

Architecture, generated/source ownership, security boundaries, and deployment behavior are represented in code rather than left as tribal knowledge. An agent should be able to discover what is public, what is generated, what must remain private, and how to verify a change.

### 2. Production claims require evidence

A task is not complete because code was written. Completion means the relevant tests passed, the deployable artifact was built, the workflow succeeded, and the live behavior was checked. Failed or unavailable verification is reported as a blocker rather than replaced with plausible output.

### 3. Autonomy is bounded by invariants

The harness permits broad execution but protects non-negotiable properties:

- existing public URLs and search indexing remain stable unless a migration is intentional;
- customer data and credentials never enter the public artifact;
- Supabase migrations are versioned, but secrets and real customer records are not committed;
- generated reports are changed through their exporter, not by hand;
- destructive filesystem and publication operations fail closed;
- production changes preserve a rollback path.

### 4. Validation is proportional to risk

A reversible documentation change should not receive the same process as a schema migration. The system uses focused local checks, PR CI, and production smoke tests for ordinary changes, while backend, privacy, security, and destructive changes receive deeper gates.

### 5. Every incident should improve the harness

Review findings are not treated as isolated fixes. For example, deployment issues have produced permanent tests for artifact boundaries, symlink-safe output handling, custom `404.html` behavior, deterministic manifests, and exclusion of repository-only sources.

## Architecture

```text
Official/public sources ─┐
Versioned content ───────┼─> exporters and maintenance tools
Supabase migrations ─────┘              │
                                        ▼
                              tests and policy gates
                                        │
                                        ▼
public/ ──> deterministic artifact builder ──> GitHub Actions ──> GitHub Pages
   │                                                                  │
   └── stable routes, assets, reports, public data                     ▼
                                                             https://lottes.co.kr
```

The source tree and the deployment boundary are intentionally separate. `scripts/build_pages_artifact.py` copies only `public/` into a deterministic artifact. GitHub Pages deploys that artifact—not the repository root.

Repository-only areas such as `scripts/`, `tests/`, `supabase/`, `content/`, `scss/` are excluded from the website.

## Public URL contract

Source files live under `public/`, while production URLs remain clean:

- `index.html` → `https://lottes.co.kr/`
- `listings.html` → `https://lottes.co.kr/jamsilsari/#listings` (기존 주소에서 이동)
- `report.html` → `https://lottes.co.kr/report.html`
- `public/reports/<slug>.html` → `https://lottes.co.kr/reports/<slug>.html`

The artifact builder preserves relative paths, canonical metadata, sitemap entries, assets, and custom-domain configuration. A real static `404.html` is included because deployment uses `.nojekyll`.

## Repository map

| Path | Purpose |
|---|---|
| `public/` | Production website source and the only Pages publication boundary |
| `public/reports/` | Deterministically generated, indexable market and policy reports |
| `public/js/` | Browser application modules and privacy-aware analytics controls |
| `public/Data/` | Versioned data intentionally exposed to browsers |
| `public/admin/` | Administrative browser surface with a separate security boundary |
| `content/` | Versioned report source material and publication inputs |
| `scripts/` | Exporters, maintenance checks, analytics tools, and artifact builders |
| `tests/` | Python and Node regression, privacy, security, and publication contracts |
| `supabase/` | Versioned database migrations, RLS policies, and RPC definitions |
| `scss/` | Style source outside the deployed artifact |
| `docs/` | Public architecture and change-control documentation |

`public/reports/`, `public/Sitemap.xml`, and `public/report.html` are produced as one publication transaction by `scripts/export_static_reports.mjs`. Generated output is not edited manually. After a successful publication the exporter also rebuilds `public/rss.xml` from the published report pages (`scripts/build_report_feed.mjs`, newest 40 publications or material revisions ordered by structured-data `dateModified`, with stable canonical GUIDs and byte-identical output for an unchanged set). Related-report link regeneration is outside the semantic content hash and does not advance `dateModified`.

## Security and privacy model

- No service-role keys, passwords, private keys, customer records, or operational credentials belong in Git.
- Customer contact details and raw inquiries are excluded from public artifacts, CI logs, and public pull requests.
- Public Supabase configuration is treated as public; authorization depends on database privileges and Row Level Security, not obscurity.
- Browser code uses restrictive CSP and referrer policies, with separate policies for public, admin, redirect, and error surfaces.
- Analytics are centralized, minimized, and excluded from the custom 404 page.
- Pinned vendor hashes and forbidden dependency checks protect the browser runtime.
- Repository hygiene tests reject large unreviewed binaries and Office working documents outside the explicit public-download boundary.
- GitHub Pages receives only the generated artifact. README, migrations, tests, scripts, and internal source directories are not deployed.

## Verification

The exact gates depend on the risk of a change. The complete local baseline is:

```bash
python3 -B -m unittest discover -s tests -p 'test_*.py'
node --test tests/*.mjs
python3 scripts/maintenance_check.py
python3 scripts/build_pages_artifact.py \
  --output /tmp/lottereal-site \
  --manifest /tmp/lottereal-manifest.json \
  --revision "$(git rev-parse HEAD)"
python3 scripts/scan_pages_artifact.py \
  --artifact /tmp/lottereal-site \
  --allowlist security/pages-artifact-allowlist.json
git diff --check
```

Pull requests run the regression suites and build the same Pages artifact without deploying it. Merges to `main` deploy through GitHub Actions, after which representative production routes and private-source exclusions are smoke-tested.

See [`DEPLOY.md`](./DEPLOY.md) for the deployment and rollback boundary.

## License

Public to read, but not open source. Any use beyond viewing needs written permission first, including commercial use and any use in a real estate service, even a free one; see [LICENSE](./LICENSE). Third-party components and public-sector data keep their own terms.
