import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { handleMediaMention } from "./media-handler";
import { MediaError, type MediaPayload, type PublishedMedia, payloadHash, reviewedPayloadHash, mediaPayloadSchema, vynce } from "./media-contract";
import { mediaRoster } from "./media-roster";
import type { MediaStore } from "./media-store";
import { mediaNewsItem, newsForAthlete } from "./published-news";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { NewsCard } from "../components/news-card";
import { NewsDirectory } from "../components/news-directory";

const now = Date.parse("2026-10-27T04:30:00Z");
const config = { enabled: true, token: "t".repeat(40), secret: "s".repeat(40), siteUrl: "https://staging.nxtg3nsports.com" };
export function approvedPayload(): MediaPayload {
  const external_id = "a".repeat(64), approved_revision = "b".repeat(64);
  return {
    external_id, title: "Test-only reviewed story", source_name: "Test publisher",
    source_url: "https://kingtornado.com/news/test-only",
    source_published_at: null, summary: "An original test-only summary & attribution.",
    content_type: "article", athlete_ids: [vynce.id!], tags: ["vynce-overshown"],
    approval_id: `${external_id}:${approved_revision}`, approved_revision,
    reviewer: "Test editor", approved_at: "2026-10-27T04:29:00+00:00",
  };
}
function signed(payload: unknown = approvedPayload(), stamp = String(now / 1000), rawBody?: string) {
  const body = rawBody ?? JSON.stringify(payload);
  return new Request(`${config.siteUrl}/api/integrations/media-mentions`, {
    method: "POST", body,
    headers: {
      "Content-Type": "application/json", Authorization: `Bearer ${config.token}`,
      "Idempotency-Key": approvedPayload().external_id,
      "X-NXTG3N-Timestamp": stamp,
      "X-NXTG3N-Signature": createHmac("sha256", config.secret).update(`${stamp}.${body}`).digest("hex"),
    },
  });
}
function fixture() {
  const rows = new Map<string, { record: PublishedMedia; hash: string }>();
  const store: MediaStore = {
    async insert(payload) {
      const previous = rows.get(payload.external_id);
      if (previous) {
        if (previous.hash !== payloadHash(payload)) throw new MediaError(409, "Conflict");
        return { record: previous.record, created: false };
      }
      const record = { id: "test-news", slug: `media-${payload.external_id}`, athleteId: payload.athlete_ids[0], athleteIds: payload.athlete_ids, publishedAt: new Date(now).toISOString(), payload };
      rows.set(payload.external_id, { record, hash: payloadHash(payload) });
      return { record, created: true };
    },
    async list(id) { return [...rows.values()].map((row) => row.record).filter((row) => !id || row.athleteIds?.includes(id)); },
  };
  return { rows, store, send: (request: Request, settings = config) => handleMediaMention(request, settings, () => store, now) };
}

test("kill switch and incomplete/separate credentials fail closed without writes", async () => {
  const f = fixture();
  for (const settings of [{ ...config, enabled: false }, { ...config, secret: "" }, { ...config, secret: config.token }])
    assert.equal((await f.send(signed(), settings)).status, 503);
  assert.equal(f.rows.size, 0);
});

test("missing/wrong bearer, altered signature and expired/future timestamps are rejected without writes", async () => {
  const f = fixture();
  const missing = signed(); missing.headers.delete("authorization");
  const wrong = signed(); wrong.headers.set("authorization", "Bearer wrong");
  const signature = signed(); signature.headers.set("x-nxtg3n-signature", "0".repeat(64));
  for (const request of [missing, wrong, signature, signed(undefined, String(now / 1000 - 301)), signed(undefined, String(now / 1000 + 301))])
    assert.equal((await f.send(request)).status, 401);
  assert.equal(f.rows.size, 0);
});

test("schema rejects unknown fields, nonexistent/extra athletes, unsafe URLs and missing/mismatched approval", async () => {
  const f = fixture();
  const p = approvedPayload();
  const invalid = [
    { ...p, demo: true }, { ...p, athlete_ids: ["93c89e32-08a3-4f4a-a56b-4035942ca85f"] },
    { ...p, athlete_ids: [...p.athlete_ids, "93c89e32-08a3-4f4a-a56b-4035942ca85f"] },
    { ...p, reviewer: "" }, { ...p, approval_id: "unapproved" }, { ...p, approved_revision: "" },
    { ...p, title: "<script>unsafe</script>" }, { ...p, source_published_at: "2026-10-27" },
    { ...p, approved_at: "2026-02-30T00:00:00Z" },
    ...["http://kingtornado.com/story", "https://127.0.0.1/story", "https://[::1]/story", "https://localhost/story", "https://user:pass@kingtornado.com/story", "https://kingtornado.com:8443/story"].map((source_url) => ({ ...p, source_url })),
  ];
  for (const payload of invalid) assert.equal((await f.send(signed(payload))).status, 422);
  const noApproval = { ...p, approved_at: undefined };
  assert.equal((await f.send(signed(noApproval))).status, 422);
  assert.equal(f.rows.size, 0);
});

test("invalid JSON, invalid UTF-8, MIME type and body limit are enforced", async () => {
  const f = fixture();
  assert.equal((await f.send(signed(undefined, undefined, "{"))).status, 400);
  const mime = signed(); mime.headers.set("content-type", "text/plain");
  assert.equal((await f.send(mime)).status, 415);
  assert.equal((await f.send(signed(undefined, undefined, " ".repeat(32769)))).status, 413);
  const mismatch = signed(); mismatch.headers.set("idempotency-key", "other");
  assert.equal((await f.send(mismatch)).status, 422);
  const bytes = Buffer.from([0xff]);
  const bad = signed();
  const headers = new Headers(bad.headers);
  headers.set("x-nxtg3n-signature", createHmac("sha256", config.secret).update(String(now / 1000)).update(".").update(bytes).digest("hex"));
  assert.equal((await f.send(new Request(bad.url, { method: "POST", headers, body: bytes }))).status, 400);
  assert.equal(f.rows.size, 0);
});

test("identical concurrent/retry requests return one stable published result; edits conflict", async () => {
  const f = fixture();
  const responses = await Promise.all([f.send(signed()), f.send(signed())]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 201]);
  assert.deepEqual(await responses[0].json(), await responses[1].json());
  assert.equal(f.rows.size, 1);
  assert.equal((await f.send(signed({ ...approvedPayload(), summary: "Changed after review" }))).status, 409);
  assert.equal(f.rows.size, 1);
});

test("signed roster request publishes one master for two approved mappings; edited mappings cannot reuse approval", async () => {
  const f = fixture();
  const players = mediaRoster.filter((player) => ["vynce-overshown", "darrion-brooks"].includes(player.slug));
  const snapshot = { ...approvedPayload(), schema_version: 2, agency_id: "nxtg3n",
    source_domain: "kingtornado.com", language: "en", content_fingerprint: "d".repeat(64),
    tags: players.map((player) => player.slug),
    athlete_ids: players.map((player) => player.athlete_id), player_names: players.map((player) => player.player_name),
    athlete_matches: players.map((player) => ({ athlete_id: player.athlete_id,
      player_name: player.player_name, evidence: `${player.player_name} in the reviewed story.`, identity_anchor: null })) };
  const revision = reviewedPayloadHash(snapshot);
  const payload = mediaPayloadSchema.parse({ ...snapshot, approved_revision: revision, approval_id: `${snapshot.external_id}:${revision}` });
  assert.equal((await f.send(signed(payload))).status, 201);
  assert.equal((await f.send(signed(payload))).status, 200);
  for (const player of players) assert.equal((await f.store.list(player.athlete_id))[0].id, "test-news");
  assert.equal(f.rows.size, 1);
  assert.equal((await f.send(signed({ ...payload, athlete_ids: [players[0].athlete_id] }))).status, 422);
  assert.equal((await f.send(signed({ ...payload, source_url: "not a URL" }))).status, 422);
});

test("storage outage after authentication returns explicit failure; retry retains identity", async () => {
  const f = fixture();
  const original = console.error;
  const errors: string[] = [];
  console.error = (message: string) => { errors.push(message); };
  try {
    const result = await handleMediaMention(signed(), config, () => { throw new Error("private connection detail"); }, now);
    assert.equal(result.status, 503);
    assert.ok(!JSON.stringify(errors).includes("private connection detail"));
    assert.equal((await f.send(signed())).status, 201);
  } finally { console.error = original; }
});

test("same published record is athlete-filtered and renders summary, source and original link", async () => {
  const f = fixture(); await f.send(signed());
  const item = mediaNewsItem((await f.store.list())[0]);
  assert.equal(newsForAthlete([item], vynce).length, 1);
  assert.equal(newsForAthlete([item], { ...vynce, id: "another-athlete", name: vynce.name }).length, 0);
  const html = renderToStaticMarkup(createElement(NewsCard, { item }));
  assert.ok(html.includes("Test publisher"));
  assert.ok(html.includes("summary &amp; attribution."));
  assert.ok(html.includes('href="https://kingtornado.com/news/test-only"'));
  assert.ok(html.includes(`/news/${item.slug}`));
  assert.ok(html.includes("Source date: Unknown"));
  for (const initialQuery of ["", "Test-only"]) {
    const directory = renderToStaticMarkup(createElement(NewsDirectory, { items: [item], initialQuery }));
    assert.ok(directory.includes("Test publisher"));
    assert.ok(directory.includes(`/news/${item.slug}`));
    assert.ok(directory.includes("summary &amp; attribution."));
  }
});
