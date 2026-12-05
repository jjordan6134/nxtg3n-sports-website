# NXTG3N integration contract

The endpoint is implemented locally in the website repository. Deployment and
staging acceptance are still pending. The v1 Vynce request below remains supported
for existing reviewed queue items; all new roster candidates use v2.

## Roster v2 extension

The same signed POST endpoint accepts the existing common fields below plus:

| Field | Rule |
|---|---|
| `schema_version` | Literal `2` |
| `agency_id` | Literal `nxtg3n`; credentials cannot select another agency |
| `source_domain` | Must equal the HTTPS original URL's hostname |
| `language` | Language tag or `und` if not available |
| `content_fingerprint` | 64-character lowercase SHA-256 content fingerprint |
| `player_names` | Ordered nonempty list of approved extracted player names |
| `athlete_ids` | 1–6 unique, active, internal agency UUIDs, in the same order |
| `athlete_matches` | Same-length array of `{athlete_id, player_name, evidence, identity_anchor}` |

`identity_anchor` is a reviewed external profile URL or null, not an invented
player ID. Caleb requires a configured verified anchor; none is currently
configured. SEMO Prep matches require explicit Prep/Huskies evidence without
Redhawks/Southeast Missouri State conflation. Names resolve through normalized,
reviewed internal aliases and must agree with the requested IDs. A multi-athlete
story is one News record with multiple approved links, not multiple posts.

The worker's `playerName/title/sourceName/url/summary/publishedAt` input is a
**pending local alert format**, not a publishing authorization. The local
`ingest-alert` command stages it in SQLite. It must undergo roster/mapping and
content review before the normalized v2 request can be sent.

### Revision binding

For v2, `approved_revision` is SHA-256 of canonical UTF-8 JSON of the entire
normalized request **excluding only** `approval_id`, `approved_revision`,
`reviewer`, and `approved_at`. Object keys sort recursively; arrays retain order;
no whitespace or ASCII escaping is added. Every content field, metadata value,
external key, agency, athlete ID, extracted name and mapping evidence is bound.
`approval_id` is `external_id:approved_revision`. Changing either content or
mappings without reapproval is rejected even with a valid transport signature.

The local queue separately checks its complete payload hash and stores the
authenticated OS review snapshot. The receiver records the signed snapshot in
`media_approval_revisions`. The publisher is trusted to attest authenticated
human review; the receiver is not a website SSO approval service.

### Publication transaction and legacy upgrade

Migration 002 preserves all legacy News IDs, slugs, payloads, request hashes and
Vynce relationships, backfills the junction and approval ledger, and adds reviewed
alias/affiliation storage with agency ownership. Review the manifest and migration
before setting `NXTG3N_ROSTER_MIGRATION_REVIEWED=true`.

The receiver validates the full payload, active agency membership and every
database alias first. It inserts one hidden master, its relationships and revision,
then publishes, all within one transaction. Relationship failure rolls back the
master; a deferred constraint prevents published rows missing approved links.
Published payloads and relationships are immutable. Only editorial withdrawal is
supported; conflicting corrections require explicit resolution.

Unique original URL and non-null content fingerprint prevent a second master
under a different key. Identical replay under the same key returns 200. Conflicting
payloads, syndicated copies under another key, and withdrawn rows return 409.
Do not silently reassign an old key or attach new mappings to a published story.
Request-time public queries read the same junction for every profile, News list,
article, homepage and sitemap. No post-commit cache invalidation operation exists.

## Request

POST /api/integrations/media-mentions over HTTPS. Accept JSON, maximum 32 KiB.

Headers:

- Authorization: Bearer <scoped integration token>
- Idempotency-Key: <external_id>
- X-NXTG3N-Timestamp: <Unix seconds>
- X-NXTG3N-Signature: <lowercase hex HMAC-SHA256>

Signature input is the timestamp ASCII bytes, a literal period, then the exact raw request body bytes. The shared approval secret is separate from the bearer token. Verify using constant-time comparison and reject timestamps older/newer than five minutes. Replayed requests within the timestamp window must still be harmless because of database uniqueness. The trusted publisher attests that its local approval checks passed; signing is not an independent proof of a particular human's identity. For stronger approval, resolve approval_id against an authenticated central approval ledger.

JSON fields:

| Field | Required | Rule |
|---|---|---|
| external_id | yes | Stable 64-character item key; unique DB constraint |
| title | yes | Plain text, 1–300 characters |
| source_name | yes | Plain text, 1–200 characters |
| source_url | yes | Public HTTPS URL; original source |
| source_published_at | nullable | UTC ISO-8601 timestamp or null |
| summary | yes | Original plain text, 1–2500 characters |
| content_type | yes | article or social in v0.1 |
| athlete_ids | yes | Legacy v1: only resolved existing Vynce athlete ID; v2: all approved agency IDs |
| tags | yes | String array; legacy includes vynce-overshown; v2 includes reviewed athlete slugs |
| approval_id | yes | Stable record:revision reference |
| approved_revision | yes | Local reviewed payload hash |
| reviewer | yes | Nonempty audit identity |
| approved_at | yes | ISO-8601 timestamp |

Reject unknown fields or validate them explicitly. Escape output, never render the summary as raw HTML. The endpoint should validate source URLs but should not fetch arbitrary URLs supplied in requests.

## Atomic write

1. Authenticate, verify signature and validate payload before writes.
2. Look up the athlete relationship by database ID; reject nonexistent/mismatched IDs.
3. Compute a hash of the normalized request payload.
4. In one database transaction, insert a News record with unique external_id, athlete relation, approved metadata and request hash.
5. On uniqueness conflict: identical payload returns the existing record; different payload returns 409 for explicit editorial resolution. No second news post.
6. Commit. The current implementation deliberately reads uncached, request-time records; no refresh can fail after commit. If caching is added later, use a durable refresh outbox and never undo or duplicate a committed post.
7. Return 201 on create or 200 on identical replay:

```json
{"id":"ACTUAL_NEWS_ID","url":"https://nxtg3nsports.com/news/ACTUAL_SLUG","status":"published"}
```

Global News query: published items ordered by site publication time. Athlete query: the same records, filtered by athlete relation. Keep source publication time separate from site publication time. Do not create a second post or copy HTML into the talent profile.

If the site uses static JSON/MDX rather than a writable CMS, implement persistent storage first. Writing to a deployed Next.js filesystem is not a persistence strategy. A commit-based content workflow is a separate adapter and should not be silently substituted.

## Acceptance tests in site repository

- No credentials, wrong signature, expired timestamp: rejected without writes.
- Nonexistent athlete, unsafe source URL, invalid JSON: rejected.
- Two simultaneous identical requests: exactly one News record.
- Same idempotency key, different payload: 409.
- Approved story renders source attribution and original link on /news and /talent/vynce-overshown.
- Rejected/unapproved items never reach the endpoint from publisher.
- Cache-refresh failure and request retry do not duplicate the record.

WordPress and Webflow need native adapters rather than posting this custom payload to their standard endpoints. This package implements the custom endpoint client only.
