# Optional Make.com + Airtable operations layer

This is a manual build recipe, not an imported or deployed Make blueprint. The bundled application currently uses a local CLI review queue. Do not treat an Airtable status cell as sufficient server authentication.

## Airtable table: Media Review

Fields: External ID (single line), Original Headline, Source Name, Source Date (date/time, optional), Source URL (URL), Snippet, Match Evidence, Editorial Summary (long text), Match Confidence, Possible Duplicates, Revision, Status (Needs Review/Needs Changes/Approved/Rejected/Published), Reviewer (collaborator), Approved At, Approved Revision, CMS ID, Public URL, Error.

## Scenario A: discovery

1. Scheduler every 15 minutes.
2. Router to each verified RSS/API source. Use HTTP for X, not a generic assumption that a native module supports search.
3. Iterator over items; resolve original article links.
4. Call an authenticated extraction service wrapping monitor.extract, with source allowlisting. This HTTP wrapper is additional implementation work; the bundled CLI is not an HTTP service.
5. Apply match and duplicate checks; upsert candidate by External ID into central storage.
6. Create/update Airtable review record. Retain the central database's unique constraint; Airtable search-then-create alone is vulnerable to races.
7. Optionally notify a designated Slack review channel after you explicitly configure that destination.

## Scenario B: approval

1. Detect an editor's approval in the restricted review view.
2. Authenticated backend re-reads the record, validates current revision, reviewer identity and nonempty original summary.
3. Store approval in the central ledger. Editing any publishable field clears approval.
4. Trusted publisher signs the approved payload and submits it to the website with the same external_id idempotency key.
5. Record CMS ID and public URL in Airtable. Retry only through central job state.

Do not let arbitrary Airtable webhooks carry a publish=true instruction directly into the CMS. Authenticate callbacks, validate authorization, and resolve the approved revision centrally.

## Scenario C: operations

Scheduled health check -> inspect source last-success timestamps and errors -> notify operator when degraded. Use a failed-job queue for long-running retries. Never route error handlers back to a fresh create-post action. Count successful CMS records, not HTTP attempts, in daily metrics.

## Activation checklist

- Configure Make, Airtable and optional Slack accounts.
- Restrict editor permissions and store tokens in each service's secret/connection settings.
- Implement authenticated collection/review HTTP wrappers before selecting this architecture.
- Validate source rate limits and Make operation costs with real volume.
- Exercise rejection, edit-after-approval, duplicate ingestion and CMS timeout recovery in staging.

No Slack message, email, Airtable write or Make scenario was created by the starter build.
