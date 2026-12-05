# Source verification ledger

Checked 2026-10-27 UTC during local integration and roster extension. **0 of 25 source
registrations are verified for ingestion; all 25 remain disabled.** These are reachability/access findings,
not claims of working monitoring. No live stories were collected or published.
No subscription, challenge, paywall, denied endpoint or login was bypassed.

| Source ID | Check / result | Exact blocker / next verification |
|---|---|---|
| `king-athletics` | `https://kingtornado.com/sports/mbball` returns an ad-block notice instead of extractable news. `robots.txt` was read: wildcard crawl delay 30s; `/services/`, `/admin/`, `/site/` and several other paths are disallowed. Existing selectors are still seed values. | King Athletics must supply a permitted, extractable listing/feed and article samples or authorize a specific supported route. Do not query disallowed SIDEARM services or bypass the notice. Validate article body and UTC date on a real positive and negative sample before enabling. |
| `king-mbb-x` | Not queried: `X_API_TOKEN` is not configured. | X developer account/project with **GET /2/tweets/search/recent** access, sufficient quota/billing and bearer token; confirm `KingU_mbb` is the official account and permitted retention/deletion policy. Test real matching/nonmatching posts and cursor recovery. |
| `tornado-x` | Not queried: `X_API_TOKEN` is not configured. | Same X account setting/credential; separately verify `TornadoSN` identity and coverage. Text-only; no transcription of video/audio or linked-story extraction. |
| `tornado-hudl` | No verified King channel identifier or permitted metadata endpoint is available. `method=pending`. | Operator/King must identify the official Hudl channel, access agreement and metadata/transcript mechanism. A Hudl adapter does **not** exist in this starter. Do not enable by inventing a URL/selector. |
| `conference-digital` | `https://www.conferencecarolinasdn.com/` resolves but exposes only a network shell/title, not a verified King channel/feed. `method=pending`. | Conference network/King channel ID and a permitted metadata/transcript API/feed; requires an adapter. Reachable homepage is not ingestion verification. |
| `bristol` | `https://heraldcourier.com/robots.txt` and `/sports/` are reachable. Listing excerpt alone does not establish an ingestible Vynce story, original article URL, body selector, date or access rights. | Verify the complete applicable robots/publisher policy and a permitted RSS/listing plus positive/negative article samples. Obtain publisher permission/subscription rights where needed. No feed/selector was enabled. |
| `johnson-city` | `https://www.johnsoncitypress.com/` redirects to `https://johnsoncitypress.com/` and exposes only a notice/control excerpt. | Publisher-approved feed/listing and accessible article samples, applicable robots/policy and exact domains. Selectors/body/date unverified; no challenge bypass attempted. |
| `kingsport` | `https://www.timesnews.net/` redirects to `https://timesnews.net/` and exposes only a notice/control excerpt. | Same per-publisher feed/body/date/rights verification; do not assume shared publishing software means identical selectors. |
| `wcyb` | `https://wcyb.com/` is reachable but the extracted homepage excerpt is unrelated to a verified sports listing/article. | Official sports RSS/listing, article-scoped body/date selectors and positive/negative tests. Broadcast-only mentions require a separate permitted transcript adapter (not implemented). |
| `wjhl` | `https://www.wjhl.com/` returns **403** to the check. | Publisher-approved API/RSS or explicit permitted access. Stop on 403; do not rotate agents/proxies or automate a challenge. Spoken-only coverage remains unsupported without transcripts. |
| `espn-tricities` | `https://espntricities.com/` returns **403** to the check. | Station-approved article/podcast feed and access route. Audio requires licensed/permitted transcripts and a new adapter, not merely a homepage selector. |
| `wxsm` | Tennessee Association of Broadcasters identifies `https://www.640wxsm.com/` as the official site; the homepage resolves as WXSM-AM but no show/podcast feed or transcript route was verified. | Station confirmation of current feed, rights, metadata and transcripts. Current starter cannot ingest spoken-only radio mentions. |
| `acm-athletics` | `acmtrojans.com/robots.txt` wildcard policy disallows `/services/`, `/admin/`, `/site/` and declares a 30-second delay. The existing public roster link `/624` redirects to `/776` and confirms Darrion's name, wing position and hometown; this is recorded as an identity anchor, not news coverage. Homepage redirects to a splash/ad-block notice. | Obtain a permitted news listing/feed and positive/negative article extraction samples. No notice bypass or disallowed service access. No RSS/body selector has been invented. |
| `acm-streams` | Requested platform registered; no verified channel or ingestion metadata. | ACM must identify the official stream channel and permitted metadata/transcript route; adapter required for audiovisual coverage. |
| `cumberland-times-news` | Requested publisher registered; no claimed feed/domain/selector. | Official publisher URL, access rules, permitted RSS/listing and article samples needed. |
| `semo-prep-streams` | Requested Huskies ecosystem registered separately from Redhawks. | Official SEMO Prep channel ID and allowed metadata/transcripts. Do not substitute Southeast Missouri State sources. |
| `cape-girardeau-sports` | Regional discovery registration, not a fictitious specific publisher. | Identify official local publishers and register each permitted source separately. |
| `semo-prep-x` | `@semoprepmbb` is supplied by the brief, not independently verified. Disabled. | Verify account ownership; provision `X_API_TOKEN` with recent-search access/quota and retention rules. Text only; no guessed numeric account ID. |
| `truman-athletics` | Supplied domain `trumanbulldogs.com` and existing roster link retained; news ingestion not verified. | Verify full access policy, permitted listing/feed, body/date extraction with positive/negative samples. |
| `glvc-network` | Requested platform registered; no verified Truman channel. | GLVC/Truman official channel and licensed metadata/transcripts; adapter required. |
| `kirksville-daily-express` | Requested publisher registered; ingestion unconfigured. | Official publisher URL, access policy, RSS/listing/body/date verification needed. |
| `lkl-tv` | Requested platform registered; audiovisual coverage unsupported. | Official channel, permitted multilingual metadata/transcript access and adapter needed. |
| `eurobasket` | **One shared source**, assigned to both Langston and Caleb, not two copies. Existing public website profile links are not assumed to be ingestion entitlements. | Licensed/permitted news/tracking API or feed, article/date extraction, verified player identity mappings and usage rights. No subscription scraping or guessed player IDs. |
| `lithuanian-pro` | Regional/league discovery registration, not an invented RSS URL. | Identify official league/club publishers, verify current BC Gargždai affiliation, language metadata and permitted feed routes individually. |
| `fiba-transactions` | Requested platform registered, no claimed transaction feed. | Official permitted feed/API and verified Caleb player/profile identity anchor. Caleb name alone, even with basketball context, cannot authorize publication. |

Official WXSM directory reference: https://tabtn.org/stations/wxsm-am/.
The source domains above were checked individually, not enabled in a batch.
No source credentials were available or logged.

The shared registry is `sources.json`; roster-to-source assignments are in
`src/data/media-roster.json`. Sources are fetched once per pass (X pages are one
cursor-aware traversal); each fetched article/post is evaluated against every
active roster entry, not only the source's nominal athlete. Canonical article
URLs are fetched once even when repeated across configured listings.

Before any supported source may run, its deployment configuration must include a
reviewed `verification` object with nonempty `checked_at`, `access_policy`,
`positive_sample`, `negative_sample`, and `reviewed_by`. An enabled-but-unverified
source fails health checks **before network access**. These operator-reviewed
fields are a rollout gate, not evidence manufactured by the program; do not fill
them until the live checks actually pass. Pending platforms must first obtain
a supported adapter. No checked-in source currently has this verification.

## One-source activation procedure

1. Select one source. Obtain written/posted permitted access rules and inspect its
   complete applicable robots policy. Do not use a disallowed path. Configure a
   source-specific crawl interval in the runner/proxy if required (the current
   generic adapter does not implement robots discovery or per-host delays).
2. Verify the official source/account/channel independently. Record final URL,
   redirects, exact allowed domains, method, access limitations and expected cadence.
3. Use a permitted real positive Vynce sample and a negative sample. Verify
   article-scoped extraction, date (or explicit unknown), original attribution,
   no navigation/sidebar false positives, canonical URL and deletion/retention
   obligations. Retain only permitted short evidence or offline fixtures; do not
   copy full copyrighted stories into the repository.
4. Add a narrow RSS or HTML configuration only when those checks succeed. For X,
   verify that source's account and authenticated recent-search access separately.
   `method=pending` sources need an implemented, tested adapter before any enablement.
5. Keep every other source disabled. Enable just this source in a protected
   deployment copy of `sources.json`, then from the starter directory:

   ```sh
   .venv/bin/python monitor.py --db /persistent/protected/monitor.db collect --config sources.json
   .venv/bin/python monitor.py --db /persistent/protected/monitor.db health
   .venv/bin/python monitor.py --db /persistent/protected/monitor.db list --status NEEDS_REVIEW
   ```

6. Require a successful **live extraction**, not merely HTTP 200 or an empty
   queue. Inspect evidence and health. Keep publication disabled during source
   verification. Record the result/date in this ledger before proceeding to
   another source. If the route is blocked, stop and request a permitted feed;
   continue independent website/runner work rather than bypassing restrictions.

All-disabled configuration intentionally causes `collect` to return nonzero with
`No sources enabled`. This is a safe setup failure, not working coverage. Scheduled
collection must remain disabled until a source passes these checks. A successful
staging write alone cannot certify source ingestion or broadcast coverage.
