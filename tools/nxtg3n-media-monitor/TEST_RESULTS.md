# Verification results

## Restricted Preview runtime follow-up (2026-10-27 UTC)

- Inspected migration state: `002` already applied, so no Preview migration or
  roster provisioning was rerun. Preview retains six athletes and zero News.
- Created `nxtg3n_preview_runtime` with the runbook's explicit SELECT/INSERT and
  column-scoped status UPDATE grants; no administrative capabilities, role
  memberships, permanent DDL, alias editing, payload editing or deletion rights.
  Verified TLS login, reads and permission-denied responses for forbidden edits.
- `.env.local` now holds the restricted URL, dedicated distinct bearer/signing
  secrets, enabled Preview reads and explicitly disabled publication. Owner
  access is preserved in `.env.preview-owner.local`. All credential files are
  Git-ignored and untracked; values were not logged. The test dotenv format was
  corrected in place without changing its connection.
- Removed identity-query `FOR SHARE` locks that unnecessarily required UPDATE
  rights on the registry. Approval validation, FK checks, unique constraints and
  atomic publication remain intact. The actual isolated PostgreSQL test now runs
  all store operations under an ephemeral role with the exact restricted grants,
  including concurrent retries, two-athlete publication and rollback: **passed**.
  The temporary role and schema were removed.
- TypeScript, targeted ESLint and one final production build passed. Local
  production-server checks using the restricted Preview URL passed for News,
  Vynce's profile and the enabled empty athlete feed; publication stayed 503.
  No content was published. No Production settings were changed.
- External setup still requires Vercel Preview variable configuration/deployment,
  its real HTTPS origin, protected worker/reviewer provisioning, permitted source
  access and real-story acceptance. Earlier role/format blockers below are now
  resolved; earlier test/build results remain historical.

## Neon Preview acceptance follow-up (2026-10-27 UTC)

- Both local credential files are Git-ignored and untracked. Preview/test
  endpoints differ after pooled/direct normalization; values were not logged.
  The test file currently contains a bare URL, so this run loaded it in memory
  under the operator's isolated-test authorization. Correct its dotenv format
  before using the standard `--env-file` command in the setup runbook.
- Website integration suite with a real isolated database: **16 passed, zero
  skipped**. This supersedes the earlier database-test skip below. Actual
  acceptance covers migration preservation, eight concurrent duplicate requests,
  conflicts, foreign keys, immutable approvals/links, multi-athlete filtering,
  syndicated uniqueness, injected transaction rollback and JSONB object round-trip.
- Initial failures uncovered a JSONB double-encoding bug, corrected with the
  PostgreSQL driver's JSON helper. Test-only fixes reserve migration sessions,
  explicitly initialize/verify schema search paths over direct Neon connections,
  reject matching pooled/direct website endpoints, bound teardown and correct
  two fixture expectations. An early harness run placed one fixture in the test
  branch's public schema; that exact fixture and dependent rows were removed.
  No fixture was sent to Preview or a website publication endpoint.
- Both migrations and the six-athlete roster were reviewed before applying to
  Preview. Verified version `002`, six matching athlete IDs/slugs, eight aliases,
  twelve affiliations, zero News and zero approval rows.
- TypeScript, targeted ESLint, whitespace checks and one final production build
  passed after the storage fix. Python was unchanged; its prior **48 passed**
  result was not rerun.
- Local production-mode checks with Preview reads enabled: News, all six profiles
  and sitemap returned 200; browser confirmed the Langston alias redirect.
  Preview-backed athlete feed returned 200 with zero database stories; publication
  returned 503. Production publishing was not enabled.
- Remaining acceptance requires Vercel Preview deployment/settings, restricted
  runtime DB credentials (the supplied role can create databases/roles), protected
  runner/reviewer setup and a permitted real source/story. No Vercel deployment,
  source activation or live publication occurred.

## Local roster-pipeline verification (2026-10-27 UTC)

- Python starter, roster, review, deduplication and scheduling/kill-switch suite: **48 passed**. From this
  directory: `.venv\Scripts\python.exe -m pytest -q`.
- Website: `npm test`: **15 passed, 1 skipped** (16 tests total, including the two
  existing form-validation tests). The VS Code test adapter did not discover the
  Node tests, so the repository's `tsx --test` script was used.
- `npx tsc --noEmit`: passed.
- `npm run lint`: passed.
- `npm run build`: passed; `/`, `/news`, `/news/[slug]`, `/sitemap.xml` and `/talent/[slug]` are
  request-time routes. Next.js warns about an unrelated parent-directory lockfile;
  no unrelated project-root configuration was changed.
- `git diff --check`: passed (Windows line-ending notice only).
- Production server smoke checks: `/news`, Vynce's profile and his existing
  commitment article return 200 and render their expected headings. Browser
  verification confirms the profile's Latest News section preserves the existing
  story and the unreviewed automatic feed is absent. Homepage and sitemap smoke
  checks return 200; the sitemap includes the existing Vynce article. A different
  athlete's profile returns 200 without that Vynce article. Local smoke servers
  were stopped after verification. Roster-upgrade production/browser checks also
  confirmed HTTP 200 and the expected H1 for all six monitored profiles, HTTP 200
  for News, the existing Vynce article and sitemap, and the requested Langston
  alias redirecting to his preserved canonical route. Alias feed lookup returns
  the disabled response; POST publication stays 503.
- `/api/athlete-news?slug=vynce-overshown` returns 200 with an explicitly disabled,
  empty feed. POST `/api/integrations/media-mentions` returns 503 while disabled.
  No content was submitted to an enabled endpoint.

The skipped test requires `TEST_DATABASE_URL` and
`NXTG3N_TEST_DATABASE_CONFIRMED=isolated`. It exercises the real migration,
legacy-to-v2 migration with preserved News IDs, eight concurrent writes and
database uniqueness, reviewed alias lookup, FK enforcement, conflict,
immutable approval and relationships, two-athlete filtering, syndication conflict,
and an injected relationship failure that must roll back the master insert. No PostgreSQL connection
was available during this initial offline phase; the follow-up above now verifies
actual database migration/concurrency.
The passing receiver tests use a test-only in-memory store, not production
storage. Rendering tests exercise shared cards, two-athlete master identity and
the featured/search directory, including source attribution and escaped text.
Python tests additionally cover shared-source fetch-once behavior (including
failed and repeated article fetches), spelling/curly-apostrophe variants, similar
name exclusions, SEMO Prep vs Redhawks, Lithuanian team aliases, affiliation date
conflicts and transfers, Caleb identity-anchor enforcement, OS reviewer
authorization, content/mapping/roster approval invalidation, old queue migration,
pending six-field alert import, syndicated-copy rejection, and byte-identical
multi-athlete CMS timeout retries. These are offline test fixtures, not live coverage.

Coverage includes article-only matching, JSON-LD parsing, missing dates, URL deduplication, syndication flags, original-summary requirement, rejected/unapproved publishing blocks, edit invalidation, content tampering, synthetic-demo publication block, no-network dry run, RSS/Atom parsing, domain/private-IP checks, HTML escaping, source isolation, CMS signature/idempotency headers, successful publishing, timeout/backoff recovery, missing-body health failures, Retry-After handling and X pagination failure recovery.

CMS calls in the Python tests are mocked. No real or synthetic story was published.
At this initial offline phase no Neon connection was configured. Neon Preview is
now connected and migrated as described above; X access and the recurring runner
remain unconfigured. The website endpoint and runner templates are not deployed.

Source verification: **0 ingestion routes verified, 25 registrations disabled**. See
[SOURCE_VERIFICATION.md](docs/SOURCE_VERIFICATION.md) for per-source checks and
external blockers. King shows an ad-block notice; WJHL/ESPN requests returned 403.
No access restriction was bypassed. Darrion's existing ACM profile link was
checked and redirected from `/624` to `/776`, confirming identity metadata only.
That is recorded in the roster, not enabled as News coverage.

Dependency installation reported 6 npm audit findings (5 high, 1 critical).
They were not remediated by unrelated automatic upgrades or assessed as part of
this integration. A separate dependency review is needed.

## Installed versions used for these tests

- Node.js: 24.18.0
- Python: 3.12.10 (installed after the initial Python command found only a Store alias)
- SQLite: 3.49.1 (local review queue only)
- requests: 2.34.2
- beautifulsoup4: 4.15.0
- pytest: 9.1.1

The first root-directory Python test invocation failed to import `monitor`;
running from the documented starter directory passed. This is the required
working directory for the original starter's tests.

## Files changed for the integration

Paths are relative to the repository root. The starter was already present as an
untracked directory; untouched starter files are not integration edits.

- Configuration: `.env.example`, `package.json`, `package-lock.json`,
  `.vscode/tasks.json` (production build task), `README.md`.
- Durable backend: `migrations/001_media_mentions.sql`, `scripts/migrate.mjs`,
  `src/lib/media-contract.ts`, `src/lib/media-handler.ts`, `src/lib/media-store.ts`,
  `src/app/api/integrations/media-mentions/route.ts`.
- Roster upgrade: `migrations/002_roster_pipeline.sql`,
  `src/data/media-roster.json`, `src/lib/media-roster.ts`,
  `src/lib/media-roster.test.ts`,
  `src/app/talent/langston-j-wilson/page.tsx`.
- Shared display and identity: `src/data/athletes.ts`, `src/data/news.ts`,
  `src/lib/published-news.ts`, `src/app/page.tsx`, `src/app/sitemap.ts`, `src/app/news/page.tsx`,
  `src/app/news/[slug]/page.tsx`, `src/app/talent/[slug]/page.tsx`,
  `src/app/api/athlete-news/route.ts`, `src/components/news-source.tsx`,
  `src/components/news-card.tsx`, `src/components/news-directory.tsx`,
  `src/components/athlete-news-feed.tsx`.
- Website tests: `src/lib/media-handler.test.ts`, `src/lib/media-postgres.test.ts`.
- Starter: `tools/nxtg3n-media-monitor/monitor.py`, `.env.example`, `sources.json`,
  `README.md`, `TEST_RESULTS.md`, `tests/test_monitor.py`, `tests/test_scheduling.py`,
  `deploy/nxtg3n-media-monitor.service`, `deploy/nxtg3n-media-monitor.timer`,
  `docs/WEBSITE_SETUP.md`, `docs/SOURCE_VERIFICATION.md`.
- Roster queue/review additions: `tools/nxtg3n-media-monitor/roster_pipeline.py`,
  `tests/conftest.py`, `tests/test_roster.py`, `tests/test_additional.py`,
  `docs/CMS_CONTRACT.md`. Existing migration 001 is unchanged by the roster
  upgrade; the additive migration is 002.
