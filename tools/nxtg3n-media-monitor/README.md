# NXTG3N shared roster media monitor

The pipeline now uses the shared website roster in `src/data/media-roster.json`.
It registers Vynce plus Darrion Brooks, De'Marcus Barr, Marquis Carver-Smith,
Langston J. Wilson and Caleb Coleman. Shared sources are fetched once per pass
(one paginated traversal for X); each article/post is evaluated against every
active roster entry, and one candidate may match multiple athletes.

**25 source registrations, zero verified/active ingestion routes.** All source and
publishing switches remain disabled. See [source coverage](docs/SOURCE_VERIFICATION.md)
and [the updated setup runbook](docs/WEBSITE_SETUP.md) before deployment.
Do not treat registration or an empty queue as working monitoring.

The queue now has durable candidate mappings, reviewed aliases, affiliation
history and approval revision snapshots. `review-roster`, `map-athletes`, `edit`,
`approve`, `reject` and syndication decisions require the authenticated OS principal
from `whoami` in operator-controlled `NXTG3N_REVIEWERS`; arbitrary reviewer labels
are rejected. There is no public admin/review app. Content or mapping edits clear
approval, and changed roster configurations block/invalidate unpublished approval.
Caleb cannot be approved until a verified external identity anchor is configured.

Typical review sequence (after protected environment/OS authorization setup):

```powershell
& .venv\Scripts\python.exe monitor.py review-roster --reviewer (whoami)
& .venv\Scripts\python.exe monitor.py list --status NEEDS_REVIEW
& .venv\Scripts\python.exe monitor.py map-athletes RECORD_ID --athlete-id INTERNAL_UUID --reviewer (whoami)
& .venv\Scripts\python.exe monitor.py edit RECORD_ID --summary-file summary.txt --reviewer (whoami)
& .venv\Scripts\python.exe monitor.py approve RECORD_ID --reviewer (whoami)
& .venv\Scripts\python.exe monitor.py publish RECORD_ID
```

Repeat `--athlete-id` for all approved matches. `publish` remains dry-run by
default. Existing legacy Vynce queue items and their public IDs are preserved;
unpublished pre-upgrade approvals require reapproval under OS authentication.
The historical starter overview below describes the original adapters; the
runbook and v2 contract govern the current deployment/review requirements.

Runnable Python foundation for collecting athlete mentions, reviewing them, and sending approved news to a custom CMS endpoint. Built for the existing NXTG3N website, not a replacement website.

## Status and scope

Implemented and covered by offline tests:

- RSS/Atom, permitted HTML listing/article, and official X recent-search adapters.
- Exact full-name matching; surname plus basketball/King context marked ambiguous.
- Article-scoped extraction; navigation/sidebar removal; JSON-LD metadata fallback.
- Original source, title, UTC publication date when known, and short match evidence.
- SQLite queue, canonical-URL uniqueness, identical-content duplicate flags, source health and audit log.
- Read-only HTML review export and CLI editing/approval/rejection.
- Approval invalidation when a summary changes, content-hash checks, demo-publication block.
- Dry-run publishing; signed, authenticated CMS requests with stable idempotency keys.
- Retry-After deferral, failed-source isolation, X pagination/cursor recovery, publish backoff.

The website adapter, Neon migration and recurring-worker templates are now implemented in this repository; see [website setup](docs/WEBSITE_SETUP.md). Not yet provisioned or verified: database connections, sources, a deployed recurring runner, X account, Airtable/Slack, or staging/live publication. All source configurations and live flags ship disabled. An HTTP 200 from a source is not proof that its article content is extractable.

On the implementation date, direct requests to King's basketball listing and archive returned HTTP 200 but no news article links. The King selectors in sources.json are seed values requiring validation, not working coverage. The athlete profile route was verified publicly as https://nxtg3nsports.com/talent/vynce-overshown.

This MVP deliberately uses an editor-written original summary. It retains short evidence for review rather than copying full articles into your News section. LLM summarization can be added later behind the same approval gate.

## Quick start

Python 3.11+ on a machine with a persistent disk:

```bash
python -m venv .venv
# macOS/Linux:
source .venv/bin/activate
# Windows PowerShell instead: .venv\Scripts\Activate.ps1
python -m pip install -r requirements-dev.txt
python -m pytest -q
python monitor.py init
python monitor.py demo
python monitor.py list
python monitor.py export --out review.html
```

Open review.html to inspect the clearly labeled synthetic example. Demo records are permanently blocked from publishing, even after approval. No real stories are bundled.

## Configure a source

Edit sources.json. For an RSS source, add a verified configuration such as this schematic example; replace every example value before enabling:

```json
{
  "id": "verified-publisher",
  "name": "Verified Publisher",
  "method": "rss",
  "enabled": false,
  "url": "https://publisher.example/sports/rss",
  "allowed_domains": ["publisher.example", "www.publisher.example"],
  "body_selector": "article"
}
```

For HTML, use method `html`, the listing URL, a narrow `link_selector`, and the actual `body_selector`. All redirect and article hosts must be in the exact-domain allowlist. Do not enable a source until its current access policy and at least one positive and negative extraction sample have been checked. Empty listing selectors or unavailable article bodies are health failures.

For either X entry, export X_API_TOKEN using your runner's secret manager and set enabled to true. These adapters inspect post text, not spoken audio or linked article bodies. Linked URLs are retained in the candidate payload for manual follow-up. They do not provide full-account historical coverage or post deletion compliance synchronization; account policies and retention must be addressed before a production rollout.

```bash
python monitor.py collect --config sources.json
python monitor.py health
python monitor.py list --status NEEDS_REVIEW
python monitor.py export
```

`collect` returns nonzero for a degraded source and when no sources are enabled. A source in cooldown is skipped until its retry time. Keep a scheduler alert on nonzero exit and a separate check on last_success/last_error; an existing cooldown may outlive an individual run.

## Editorial workflow

Copy a full record ID from `list` or review.html. Put an original summary in summary.txt outside the application source tree, then:

```bash
python monitor.py edit RECORD_ID --summary-file summary.txt --reviewer "Jerome Jordan"
python monitor.py approve RECORD_ID --reviewer "Jerome Jordan"
# Or reject a candidate still in NEEDS_REVIEW:
python monitor.py reject RECORD_ID --reviewer "Jerome Jordan"
```

Approve only after confirming athlete identity, article date, attribution, factual accuracy, and related-game duplication. A missing publication date remains null. An ambiguous match still requires manual identity resolution. Identical fingerprints flag possible syndicated copies; same-game semantic grouping is not implemented in v0.1 and must be checked by the editor.

The read-only export is not an authenticated web app. The CLI now verifies the OS
principal and reviewer allowlist; `--reviewer` must match `whoami`, not a display
name. Limit OS/DB access to authorized editors. Do not expose this database or CLI
through a public unauthenticated service. Older example labels such as "Jerome
Jordan" below must be replaced with the actual authorized principal.

Source changes are recorded as `source_changed` in the audit table without overwriting editor content or a published story. Investigate those events manually; a full source-revision review screen remains future work.

## Website connection

This repository now implements the custom endpoint with durable Neon PostgreSQL storage, strict signed requests, database idempotency and shared News/profile rendering. No external database has been provisioned and no live content has been published. Follow [WEBSITE_SETUP.md](docs/WEBSITE_SETUP.md) before activating it.

Configure secrets in the runner, not in source code. `.env.example` lists variable names; this script does not automatically read .env files.

```bash
export NXTG3N_ATHLETE_ID='93c89e32-08a3-4f4a-a56b-4035942ca85e'
export NXTG3N_CMS_URL='https://YOUR-STAGING-HOST/api/integrations/media-mentions'
export NXTG3N_CMS_TOKEN='SET_IN_SECRET_MANAGER'
export NXTG3N_APPROVAL_SECRET='SET_A_SEPARATE_RANDOM_SIGNING_SECRET'
python monitor.py publish RECORD_ID
```

Without --live this returns the proposed JSON and performs no CMS network call. Only for the staging acceptance run, with a real human-approved story and matching Preview-only server settings:

```bash
export NXTG3N_PUBLISH_ENABLED=true
python monitor.py publish RECORD_ID --live
```

The CMS must enforce idempotency server-side. A CMS timeout can occur after the server has already committed a post. Retrying with the same key must return the same record. Locally published records return their existing result without resending.

A successful response records PUBLISHED based on the backend's acknowledgment; this version does not independently verify that both public pages render the story. Staging acceptance requires that separate browser/read check.

## Scheduling and operations

Run one collector every 15 minutes on a persistent VM or worker. SQLite is suitable for this single-host starter; do not place it on an ephemeral/serverless filesystem or run independent replicas with separate DB files. Use PostgreSQL and a job queue before scaling across hosts.

Example Linux crontab after installation at /opt/nxtg3n-media-monitor:

```cron
*/15 * * * * cd /opt/nxtg3n-media-monitor && /usr/bin/flock -n /opt/nxtg3n-media-monitor/collector.lock .venv/bin/python monitor.py collect --config sources.json >> /var/log/nxtg3n-media-monitor.log 2>&1
```

The example path is a deployment choice, not an installed location. Run under a dedicated service account, provision secrets through your runner, rotate logs, and alert on source degradation. Do not put secrets directly into crontab. Collecting alone does not publish. `publish-approved` is dry-run by default; `publish-approved --live` additionally requires `NXTG3N_PUBLISH_ENABLED=true` and no kill file. `cycle --config sources.json --live` collects then publishes only approved, due jobs; it also requires `NXTG3N_RUN_ENABLED=true`. Failed sources do not prevent independent approved jobs from being considered, but failures still return nonzero. The default kill file is `STOP_PUBLISHING`, or the absolute `NXTG3N_KILL_FILE` path. Both live flags remain false until staging/source acceptance. Install the supplied single-host systemd service/timer only using the [deployment runbook](docs/WEBSITE_SETUP.md); never use ephemeral Vercel storage for SQLite.

If a process crashes while PUBLISHING, first confirm no worker remains active and inspect the CMS by external_id. Then `python monitor.py recover RECORD_ID` resets that interrupted record for an idempotent retry. Failed publish jobs return to APPROVED with backoff; after five attempts operator investigation is required. Editing/reapproval resets attempts. Do not reset a failing job before understanding the cause.

Use the SQLite backup API for consistent DB backups. Protect backups because they contain review history and draft summaries. Retain audit records according to agency policy; avoid saving full publisher articles.

Network controls: the collector checks exact domains, public IPs and redirects, disables environment proxies, and caps response size. DNS rebinding remains possible between resolution and connection; production must also use an outbound proxy/firewall allowlist. The CMS address is operator-controlled. Browser automation is not included; it needs the same network isolation and access-policy checks.

## Source rollout checklist

1. Verify King's official men’s basketball path and ingestion route; current listing needs further work.
2. Provision X API access and verify both account identities.
3. Verify RSS/listing/body selectors for Bristol Herald Courier, Johnson City Press, Kingsport Times-News, WCYB, WJHL, ESPN Tri-Cities and WXSM.
4. Resolve Hudl and Conference Carolinas channel identifiers and available metadata/transcripts.
5. For every source: record its URL, method, access limitations, expected update cadence, positive fixture, negative fixture, and last successful live check.
6. Treat Google News RSS or a commercial search API as optional discovery. No Google News connector or redirect decoder is bundled; do not interpret its URLs as original publisher URLs.
7. Add permitted transcript adapters if spoken-only broadcast mentions must be detected.
8. Connect staging CMS, validate both destinations, and schedule only verified collectors.

## Reference documentation

- X recent search: https://docs.x.com/x-api/posts/search-recent-posts
- Python SQLite: https://docs.python.org/3/library/sqlite3.html
- Beautiful Soup: https://beautiful-soup-4.readthedocs.io/en/latest/
- WordPress posts: https://developer.wordpress.org/rest-api/reference/posts/
- WordPress authentication: https://developer.wordpress.org/rest-api/using-the-rest-api/authentication/
- Webflow staged items: https://developers.webflow.com/data/reference/cms/collection-items/staged-items/create-item

Live API availability, source permissions and platform policies must be checked at activation. Exact installed dependency versions used in offline verification are recorded in TEST_RESULTS.md.
