# Roster-driven integration and staging runbook

## Architecture and identity

The existing site is Next.js 16 App Router, deployed using the repository's Vercel
workflow. Its editorial News and roster records were TypeScript arrays, with no
CMS, database, admin login, or persistent athlete IDs. The integration uses Neon
PostgreSQL (selected by the operator), not Vercel's filesystem.

Vynce's existing roster entry is `src/data/athletes.ts`, slug `vynce-overshown`.
It had **no pre-existing immutable ID**. Migration `001_media_mentions.sql` assigns
that same athlete the permanent ID `93c89e32-08a3-4f4a-a56b-4035942ca85e`.
Do not regenerate it when the public slug, name, or school changes.

The shared roster is `src/data/media-roster.json`. Each entry includes
`player_name`, aliases, team keywords, `rss_urls`, `source_ids`,
`verified_external_ids` and active status. No external player IDs or RSS URLs
have been guessed. All `rss_urls` remain empty. Darrion's existing website profile
link redirected to ACM's current `/776` profile during a live check; that confirmed
identity anchor is recorded with its verification note. Other external IDs,
including Caleb's, remain unconfigured. An identity profile is not a verified
News ingestion route.
The five additional permanent IDs are:

| Athlete | Internal ID | Existing profile |
|---|---|---|
| Darrion Brooks | `6bcc5e6d-25e5-4d6e-b6ea-26789ad92803` | `/talent/darrion-brooks` |
| De'Marcus Barr | `c0ef71c0-9479-42e5-b65a-d38613478891` | `/talent/demarcus-barr` |
| Marquis Carver-Smith | `f0937418-9e90-42cf-89e2-e74da47a473a` | `/talent/marquis-carver-smith` |
| Langston J. Wilson | `27e528ef-6045-41cc-9aef-2c3116800eb2` | `/talent/langston-wilson` |
| Caleb Coleman | `3da4f824-d708-47e8-8540-38b561533447` | `/talent/caleb-coleman` |

`/talent/langston-j-wilson` permanently redirects to the existing Langston route.
Existing `generateStaticParams`, roster biographies, public team descriptions and
editorial content are preserved. The monitoring affiliations reflect the supplied
brief, not a claim that external records or transfer dates have been verified.
Unknown affiliation dates stay null. Do not silently rewrite old roster content
to resolve the brief's affiliation differences.

Approved mentions are immutable master rows in `media_news`, with reviewed
many-to-many links in `media_news_athletes` and database-unique external IDs,
original source URLs and non-null content fingerprints. Existing editorial content
is preserved. `/news`, `/news/[slug]`, and profile Latest News use one shared
published-record query/mapping. The homepage's Latest news cards and sitemap use
that query too, so no additional stale News cache remains. The existing `/api/athlete-news` now serves only
approved published database records; the unreviewed Google News connector was
removed. Other profiles are filtered by the many-to-many athlete IDs, not display-name matches.
Legacy static editorial associations remain unchanged.

Migration `002_roster_pipeline.sql` adds agency ownership, reviewed alias and
affiliation tables, an approval revision ledger and the News-athlete junction.
It backfills all legacy News links and approvals without changing News IDs,
slugs, request hashes or payloads. Runtime publication resolves every approved
extracted name through a reviewed database alias under the `nxtg3n` agency.
In one transaction it inserts a hidden master, all validated relationships and
the approval snapshot, then changes status to published. A failed relation rolls
back the entire write. A deferred database constraint also checks that every
approved athlete and revision exists at commit.

The queue remains on the persistent single-host SQLite volume, not Vercel. Its
additive schema migration retains item IDs, published records and audit history,
and introduces `candidate_athletes`, `approval_revisions`, `reviewed_aliases`,
`affiliation_history`, `roster_reviews` and `roster_review_history`. Pre-upgrade
APPROVED items lacking authenticated snapshots return to NEEDS_REVIEW once.
Published items are not reset or republished.

The affected pages use request-time rendering via Next.js `connection()`, with no
Full Route or Data cache. The feed and POST responses are `no-store`. There is no
post-commit invalidation operation that can fail: the next HTTP request sees the
committed record. An already-open browser page needs a refresh. Do not add a CDN
cache override or cache these database queries without implementing invalidation
and a durable retry outbox first.

The receiver checks raw bytes (32 KiB maximum), bearer authentication, a separate
HMAC-SHA256 secret, a +/- five-minute timestamp window, strict field validation,
approval metadata and the actual athlete relationship before insertion. It does
not fetch source URLs. HTTPS URLs must be public-domain URLs without credentials,
nonstandard ports, IP literals or local/reserved suffixes. Identical retries return
200; new records return 201; conflicting or withdrawn records return 409.

## Approval boundary and limitations

There is no existing authenticated website admin to reuse. Review remains the
starter CLI, protected by OS accounts, file permissions and exclusive worker
locking. The HTML export is read-only and **must not be hosted publicly**.
`--reviewer` must now equal the authenticated OS principal returned by `whoami`,
and that principal must appear in root/operator-controlled `NXTG3N_REVIEWERS`.
An arbitrary display-name label can no longer approve or edit content.
Use individual authenticated SSH/OS sessions; never share reviewer accounts.
This is OS authentication, not website SSO. There is still no public admin UI.

The trusted signed publisher attests that an allowed OS-authenticated editor
approved the exact local revision and all selected mappings. The site records the
signed approval snapshot centrally, resolves its names against reviewed agency
aliases, and verifies the v2 canonical content/mapping hash. This does not provide
an independent website SSO challenge or protection against a compromised trusted
signing service. Keep the
signing secret accessible only to the trusted publisher/editor service account.
Do not give it to the collector running in a less-trusted environment.

CLI edits and `map-athletes` reset approval and its hash. Changed roster reviews
also invalidate affected unpublished approvals. Publication rehashes the complete local
payload and rejects tampering, rejected/unapproved revisions and demo items.
Published website payloads and approval metadata cannot be updated in place
(database trigger). To remove a story, set `status='withdrawn'` using an authorized
database role. A changed request under an existing key requires explicit editorial
resolution; never delete the key or silently overwrite the story.

## Required configuration

### Consolidated setup checklist

- [x] Operator reports Neon project `neon-cerulean-kettle` created and connected
  to `nxtg3n-sports-website`; email verification complete.
- [x] Supplied Preview/test connections target different Neon endpoints, including
  normalization of pooled/direct hostname variants. Both files are Git-ignored
  and untracked. Do not assume the Marketplace connection already
  isolates environments. In Vercel, verify the scope of every injected database
  variable; never point Preview or tests at the Production branch.
- [ ] Configure every applicable variable in the table below. Website variables
  belong in Vercel Project Settings > Environment Variables (Preview scope first);
  local runtime credentials belong in ignored root `.env.local`, migration-owner
  credentials in ignored root `.env.preview-owner.local`; test-only
  variables belong in ignored root `.env.test.local`. Runner variables belong in
  protected `/etc/nxtg3n-media-monitor.env`, not a Vercel function filesystem.
  The test file now uses the documented dotenv format without changing its
  connection. Local dedicated bearer/signing secrets have been prepared in
  `.env.local`; Preview reads are enabled and publication is explicitly disabled.
  The actual HTTPS Preview origin still needs `NEXT_PUBLIC_SITE_URL`.
  Vercel settings were not inspected or updated.
- [x] Provision separate migration-owner and restricted website runtime database
  roles using the grants below. Reviewed both migrations and the shared roster,
  and ran isolated PostgreSQL acceptance before migrating Preview.
  Acceptance has passed and Preview is migrated: six athletes, eight normalized
  aliases, twelve affiliations and zero News/approval rows.
  `nxtg3n_preview_runtime` has only the documented table/column grants, no role
  memberships or administrative capabilities. Runtime login, reads, publication
  under equivalent restricted test credentials, and denied editorial/delete
  operations passed. All local credential files remain ignored and untracked.
- [ ] Provision the existing persistent-worker deployment: one host/disk, backups,
  dedicated service account, individual authenticated reviewer accounts, protected
  reviewer allowlist, exclusive worker lock and failure monitoring. No additional
  service is required. The Python process does not automatically load `.env`.
- [ ] Confirm the runner can reach Preview. If Vercel Deployment Protection
  blocks it, configure an approved automation access path; the current publisher
  has no protection-bypass adapter. Never weaken Production protection.
- [ ] Verify sources individually using `SOURCE_VERIFICATION.md`: permitted
  feeds/selectors, exact account/channel identity, positive and negative samples,
  access policy and named reviewer. X additionally requires recent-search
  entitlement/quota and `X_API_TOKEN`; streams require permitted metadata or
  transcript adapters. All 25 registrations remain disabled. Supply Caleb's
  verified identity anchor before approving his mappings.
- [ ] Complete real-story Preview acceptance, including duplicate retry and
  multi-athlete filtering, then record approval before enabling Production.
  Keep both website/runner publishing flags false until the relevant target has
  passed acceptance. Production requires its own database and secrets.

Never paste credentials into chat, command output, git, or public environment
variables. Supply values through Vercel's secret settings or protected local
environment files. Only `NEXT_PUBLIC_SITE_URL` below is public.

| Environment | Name | Value / purpose |
|---|---|---|
| Website | `NXTG3N_DATABASE_URL` | Preferred restricted Neon pooled runtime connection, TLS required; overrides `DATABASE_URL` when nonempty |
| Website fallback / migration operator | `DATABASE_URL` | Legacy website fallback if `NXTG3N_DATABASE_URL` is unset/empty; migration script explicitly uses the owner connection in this variable |
| Website | `NEXT_PUBLIC_SITE_URL` | Actual HTTPS staging origin for Preview; production origin only in Production |
| Website | `NXTG3N_MEDIA_READ_ENABLED` | `true` after the branch has been migrated; otherwise `false` |
| Website | `NXTG3N_MEDIA_PUBLISH_ENABLED` | `false` until staging verification; server write kill switch |
| Both website and publisher | `NXTG3N_CMS_TOKEN` | Dedicated random bearer secret, at least 32 characters |
| Both website and publisher | `NXTG3N_APPROVAL_SECRET` | Different random HMAC secret, at least 32 characters |
| Runner | `NXTG3N_CMS_URL` | `https://YOUR-STAGING-HOST/api/integrations/media-mentions` |
| Runner | `NXTG3N_ATHLETE_ID` | Legacy Vynce-only queue adapter; new roster items use approved internal mappings |
| Runner | `NXTG3N_ROSTER_PATH` | Optional locally; `/opt/nxtg3n-media-monitor/media-roster.json` on the deployed worker |
| Reviewer session | `NXTG3N_REVIEWERS` | Comma-separated allowed OS principals, exactly as `whoami` returns them |
| Migration operator only | `NXTG3N_ROSTER_MIGRATION_REVIEWED` | `true` only after reviewing both migrations and the shared roster/alias/affiliation manifest |
| Runner | `NXTG3N_RUN_ENABLED` | `false` initially; enables scheduled collection/batch processing |
| Runner | `NXTG3N_PUBLISH_ENABLED` | `false` initially; required for any live publishing |
| Runner | `NXTG3N_KILL_FILE` | Absolute persistent path, e.g. `/var/lib/nxtg3n-media-monitor/STOP_PUBLISHING` |
| Runner, X sources only | `X_API_TOKEN` | X developer project bearer credential with recent-search access and quota |
| Tests only | `TEST_DATABASE_URL` | Dedicated isolated Neon test branch, never production/staging content database |
| Tests only | `NXTG3N_TEST_DATABASE_CONFIRMED` | Literal `isolated`, explicit permission to create/drop a temporary test schema |

Use separate staging and production secrets and databases. The monitor does not
load `.env` files automatically. Keep runner flags false in all checked-in
examples. Do not configure this SQLite worker as a Vercel function or Cron job.

## Local checks (Windows PowerShell, repository root)

Use Node.js 24 and Python 3.11+:

```powershell
npm ci
npm test
npx tsc --noEmit
npm run lint
npm run build
Set-Location tools\nxtg3n-media-monitor
python -m venv .venv
& .venv\Scripts\python.exe -m pip install -r requirements-dev.txt
& .venv\Scripts\python.exe -m pytest -q
Set-Location ..\..
```

Run Python tests from the starter directory, not the repository root. If Python's
Windows Store alias is active, select the installed Python interpreter first.

Create a protected, ignored `.env.test.local` containing **only** the two test
variables above, pointed at the isolated test branch, then run:

```powershell
node --env-file=.env.test.local --import tsx --test src\lib\media-postgres.test.ts
```

This test applies the real SQL migration inside a randomly named schema; tests
eight simultaneous inserts, identical replay, conflicting replay, missing athlete,
legacy-to-v2 backfill preserving News IDs, reviewed aliases, immutable review
metadata/relationships, withdrawal, multi-athlete filtering, syndication uniqueness
and rollback after an injected relationship-insert failure; then drops only its
own schema. It refuses to run without explicit isolated-test confirmation or when
test and website hosts match after pooled/direct endpoint normalization. Tests
use a direct Neon hostname, explicitly initialize and verify each test session's
schema, and reserve a connection for each migration's explicit transaction.
Do not point it at a website branch,
even through a different connection URL. Synthetic test rows never use the public
POST endpoint. The ordinary `npm test` reports this test as skipped without a
test database; a skip is **not** PostgreSQL acceptance.

## Exact next deployment step: isolate Neon branches

1. The operator has already connected Neon project `neon-cerulean-kettle` through
   Vercel Marketplace and completed email verification. Inspect its branches
   before selecting or creating a separate Preview/staging branch and an isolated
   test branch. Supply the restricted Preview pooled connection as `NXTG3N_DATABASE_URL` under
   **Project > Settings > Environment Variables**, scoped to Preview only.
   The website prefers `NXTG3N_DATABASE_URL` and falls back to `DATABASE_URL`
   only when the dedicated variable is unset or empty. Both are server-only.
   This lets the website use restricted credentials independently of Marketplace
   variables. Migration commands still explicitly use owner `DATABASE_URL`;
   they do not inherit the website runtime override.
2. Obtain the isolated test connection securely, configure `.env.test.local` as
   described above, and run the isolated PostgreSQL test before changing Preview.
   Preview is already migrated through `002`; do not rerun completed migrations.
   The restricted runtime URL is in `.env.local`; the owner URL is preserved in
   `.env.preview-owner.local`. For future reviewed migration work only, from root:

   ```powershell
   $env:NXTG3N_ROSTER_MIGRATION_REVIEWED = "true"
   node --env-file=.env.preview-owner.local scripts\migrate.mjs
   Remove-Item Env:\NXTG3N_ROSTER_MIGRATION_REVIEWED
   ```

   From an authenticated Windows reviewer session, use `(whoami)` for
   `--reviewer`; in a Linux SSH session use `"$(whoami)"`. Provision that exact
   principal in the protected reviewer allowlist before running review commands.

   This command reads the owner file, requires TLS and logs no connection details.
   Run it as a migration owner; it records the authenticated OS username as the
   roster migration reviewer. It applies the original migration only before v2,
   atomically records v2 application, and transactionally provisions reviewed
   aliases and affiliations from the manifest. Re-running it does not overwrite
   existing News IDs or payloads. Review a backup and test the upgrade on an
   isolated branch before applying it to any existing deployment.

   Runtime database privileges must now include schema `USAGE`; `SELECT` on
   `media_athletes` and `media_athlete_aliases`; `SELECT, INSERT` on `media_news`,
   `media_news_athletes` and `media_approval_revisions`; and **column-scoped
   `UPDATE(status)` on `media_news`**. No runtime DDL, delete, alias/affiliation
   editing, or payload-update permission is needed. A separate migration/editorial
   owner performs registry changes and withdrawals.
   Identity validation uses ordinary transactional reads, not `FOR SHARE`, which
   PostgreSQL would require UPDATE privileges to execute. The isolated database
   test exercises the store under these exact restricted grants; foreign keys,
   atomic relationship publication and approval guards remain enforced.
3. Configure Vercel Preview `NXTG3N_DATABASE_URL` from the restricted runtime URL, not
   the owner URL. Copy the local bearer/signing secrets through protected settings
   to Preview and the authorized publisher only; never into public variables.
   Configure the remaining Preview website variables above, keeping publishing
   disabled. Set `NEXT_PUBLIC_SITE_URL` to the actual HTTPS Preview origin.
   Push a review branch to the repository connected to Vercel to create a Preview
   deployment. Preview migrations have now been applied locally; no Vercel
   deployment was performed by this work.
4. Verify Preview `/news`, the Vynce profile,
   an existing article, and a different athlete profile. With publication disabled,
   the POST endpoint must return 503 and create no rows.
5. To test authenticated writes, enable **Preview only**
   `NXTG3N_MEDIA_PUBLISH_ENABLED=true` and redeploy. Keep Production false.
   If Vercel Deployment Protection is enabled, provision a **Protection Bypass
   for Automation** secret and an operator-approved access path before publishing.
   The current publisher intentionally does not send a Vercel bypass secret;
   use a staging deployment reachable by the runner without interactive login,
   or add and test a narrowly scoped bypass adapter. Never disable Production
   protection to work around Preview access.
6. Only after a source is verified, collect a **real** story, review identity,
   date, attribution and rights, write an original summary and approve it using
   the CLI. Configure the runner for Preview and explicitly allow its live flag.
   Publish that approved real record once, retry the same key with the signed
   client from a protected queue backup if needed, and confirm the same News ID.
   Do not use `demo` or synthetic fixtures for public/staging publication.
7. Check the original source link, publisher, summary and source date on both
   `/news` (including featured/search views) and
   `/talent/vynce-overshown`, and check the article detail URL. Confirm no mention
   appears on another athlete. Confirm wrong token/signature, old timestamp,
   missing approval, edited approval and conflicting key are rejected.
   The offline receiver and publisher suites already cover these rejection paths;
   this step confirms deployed routing, settings, DB privileges and public reads.
8. Record the successful staging check. Only then provision a separate Production
   database, migrate it, configure Production secrets/origin and deliberately
   enable production publishing. Never promote staging/test content or copy its
   SQLite queue to production. Keep live publishing false until this checklist
   actually succeeds.

## Persistent recurring runner (Linux VM alongside Vercel)

The website can remain serverless on Vercel. The Python queue requires **one**
persistent VM/worker, a dedicated OS account, backed-up disk and outbound access
to the approved exact-domain source hosts, X API if used, and the staging/production
website. Configure outbound DNS/IP egress restrictions against rebinding. Run only
verified sources and obey publisher crawl delays/access conditions.

From a checkout on the VM (Debian/Ubuntu example):

```sh
sudo useradd --system --home /var/lib/nxtg3n-media-monitor --shell /usr/sbin/nologin nxtg3n-monitor
sudo install -d /opt/nxtg3n-media-monitor
sudo install -d -m 0700 -o nxtg3n-monitor -g nxtg3n-monitor /var/lib/nxtg3n-media-monitor
sudo rsync -a --exclude=.venv --exclude='*.db*' --exclude=__pycache__ --exclude=.pytest_cache tools/nxtg3n-media-monitor/ /opt/nxtg3n-media-monitor/
sudo install -m 0644 src/data/media-roster.json /opt/nxtg3n-media-monitor/media-roster.json
sudo python3 -m venv /opt/nxtg3n-media-monitor/.venv
sudo /opt/nxtg3n-media-monitor/.venv/bin/python -m pip install -r /opt/nxtg3n-media-monitor/requirements.txt
sudo -u nxtg3n-monitor /opt/nxtg3n-media-monitor/.venv/bin/python /opt/nxtg3n-media-monitor/monitor.py --db /var/lib/nxtg3n-media-monitor/monitor.db init
sudo install -m 0600 /dev/null /etc/nxtg3n-media-monitor.env
sudoedit /etc/nxtg3n-media-monitor.env
sudo install -m 0644 /opt/nxtg3n-media-monitor/deploy/nxtg3n-media-monitor.service /etc/systemd/system/
sudo install -m 0644 /opt/nxtg3n-media-monitor/deploy/nxtg3n-media-monitor.timer /etc/systemd/system/
sudo systemctl daemon-reload
```

Provision the runner variables in the root-owned environment file using the
editor/secret manager, not shell history. Keep both flags false. The root-owned
application directory should be readable by the service account, not writable by
untrusted collectors/reviewers. Do not overwrite an existing secret file on updates.
Reviewers also need the operator-provisioned `NXTG3N_REVIEWERS` and
`NXTG3N_ROSTER_PATH` settings in their authenticated session. Do not put signing
secrets in a shared reviewer-readable export or repository.

Before enabling the timer, run the CLI as the authorized editor, using the same
interpreter, durable DB, and `/usr/bin/flock -n
/var/lib/nxtg3n-media-monitor/worker.lock` for **all** manual operations. Provision
the runner environment securely in that session. Never source an untrusted file.

CLI subcommands after `monitor.py --db /var/lib/nxtg3n-media-monitor/monitor.db`:

```sh
collect --config /opt/nxtg3n-media-monitor/sources.json
health
list --status NEEDS_REVIEW
export --out /var/lib/nxtg3n-media-monitor/review.html
review-roster --reviewer "$(whoami)"
map-athletes RECORD_ID --athlete-id INTERNAL_UUID --athlete-id ANOTHER_INTERNAL_UUID --reviewer "$(whoami)"
edit RECORD_ID --summary-file /protected/path/summary.txt --reviewer "$(whoami)"
approve RECORD_ID --reviewer "$(whoami)"
publish RECORD_ID
publish-approved
```

`review-roster` authorizes the exact aliases, identity anchors and affiliation
configuration for this worker. Re-run it only after inspecting a changed manifest.
Deploy the same manifest and reviewed migration to the website before sending
new names. A config hash mismatch blocks the worker rather than silently accepting
new identities.

`map-athletes` selects a nonempty subset of candidate internal IDs. Unselected
candidates are explicitly rejected. Review both content and all mappings before
`approve`. `--evidence "verified identity explanation"` can record the editor's
resolution; it does not bypass Caleb's external-anchor check or SEMO Prep's
required Huskies/Prep context and Redhawks exclusion. Imported summaries are
never auto-approved. A pending candidate with a changed roster must be checked
again. Existing published content is immutable; corrections require editorial
resolution rather than remapping live records.

The supplied six-field alert shape is accepted only into the local pending queue:

```sh
ingest-alert --source-id acm-athletics --payload-file /protected/path/alert.json
```

Its exact fields are `playerName`, `title`, `sourceName`, `url`, `summary` and
`publishedAt` (strings; an unknown date may be empty). The importer validates the
known player alias and registered source, normalizes metadata, makes candidate
matches, and returns NEEDS_REVIEW. It does not fetch the URL or publish anything.
It is a local OS-protected importer, not an unauthenticated public webhook.
The normalized signed v2 CMS contract is documented in `CMS_CONTRACT.md`.

Canonical URL equality keeps one queue candidate. Exact-content fingerprints flag
syndicated copies; an editor must use
`resolve-syndication COPY_ID --master-id ORIGINAL_ID --reviewer "$(whoami)"` to
reject a flagged copy and retain its audit trail, then review the master.
The CMS's unique URL/fingerprint constraints also reject duplicates under a
different external key with 409. It never silently unions different mappings or
creates one News post per athlete. Semantic same-game deduplication is still a
manual editorial task; equal game subjects are not necessarily duplicate content.

The last two commands are dry-run by default. `publish-approved --live` and
`cycle --config sources.json --live` additionally require the live flag and no
kill file. The batch selects only current APPROVED, due, non-exhausted jobs; the
per-item publisher rechecks approval under the SQLite write lock. Failed sources
do not block already-reviewed jobs. Source failures and exhausted publication
retries produce nonzero exit; alert on systemd failure and source health even when
cooldown skips a run. Configure monitoring for last success and disk/backup health.

After source and staging acceptance, set `NXTG3N_RUN_ENABLED=true`; set
`NXTG3N_PUBLISH_ENABLED=true` only when intentionally publishing to the verified
target. Then:

```sh
sudo systemctl start nxtg3n-media-monitor.service
sudo systemctl status nxtg3n-media-monitor.service
sudo systemctl enable --now nxtg3n-media-monitor.timer
sudo systemctl list-timers nxtg3n-media-monitor.timer
sudo journalctl -u nxtg3n-media-monitor.service
```

No timer is installed or running locally. Preserve the SQLite DB/WAL and audit
records; use SQLite's backup API to a protected persistent backup. Never run
independent replicas with separate queues. Inspect exhausted attempts before
resetting counters. After a crash mid-PUBLISHING, confirm the worker is stopped,
check CMS `external_id`, then use `recover RECORD_ID`; the endpoint's uniqueness
constraint makes a retry safe even if its original response was lost.

## Manual kill switch

Immediate runner stop:

```sh
sudo touch /var/lib/nxtg3n-media-monitor/STOP_PUBLISHING
sudo systemctl disable --now nxtg3n-media-monitor.timer
sudo systemctl stop nxtg3n-media-monitor.service
```

The kill file stops the next cycle and is rechecked before each live item. A request
already committed cannot be recalled by a switch; withdraw it editorially if
necessary. Also set website `NXTG3N_MEDIA_PUBLISH_ENABLED=false` in Vercel and
**redeploy** to refuse new writes (environment changes are not retroactive).
Existing published records remain visible. Set `NXTG3N_MEDIA_READ_ENABLED=false`
and redeploy only if database-backed mentions must also be hidden. Do not delete
database rows, the queue, approval history or idempotency keys to stop publishing.
Re-enable deliberately only after investigation; removing the kill file alone
does not restart a disabled timer or change false environment flags.
