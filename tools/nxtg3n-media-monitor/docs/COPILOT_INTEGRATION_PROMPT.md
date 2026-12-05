# Prompt for Copilot/Codex inside the existing NXTG3N repository

Implement the website half of the attached NXTG3N Vynce Overshown Media Monitor. Read repository instructions and docs/CMS_CONTRACT.md before editing.

First inspect the actual framework, News storage, athlete data model, auth, hosting and existing tests. Find the current record for Vynce Overshown and his profile at /talent/vynce-overshown. Do not invent a CMS or assume WordPress/Webflow. Preserve existing design and content.

Implement a secure POST /api/integrations/media-mentions according to CMS_CONTRACT.md using the repository's existing backend conventions. Use durable storage, scoped service authentication, raw-body HMAC verification, a five-minute timestamp window, schema validation and a unique external_id constraint. Secrets must come from environment variables; never commit them. Return 201 for new records and 200 for identical retries. Reject conflicting payloads under the same key with 409. Avoid deployment filesystem writes.

Store each approved story once in News and attach an actual athlete relation. Update /news and /talent/vynce-overshown to query the same published records; add a Latest News section to the profile using existing components if needed. Show summary, publisher, source date when known and original source link. Render summary as escaped plain text. Keep source date separate from the site's publish date. Refresh both page caches after commit.

If existing content storage cannot accept runtime writes, prepare a migration and implementation using the repository's established database/provider; report any required connection setup explicitly. Do not introduce fake storage or claim an integration works merely because an HTTP route exists.

Add meaningful tests for authentication, signature/timestamp validation, relation lookup, concurrent duplicate requests, idempotent replay, conflicting replay and display filtering. Run the repository's required checks and production build. Prepare a staging deployment if the environment supports it. Do not publish synthetic demo stories.

Return changed paths, test results, the actual Vynce athlete ID/configuration instructions, required environment variable names and staging verification steps. Do not print secret values.
