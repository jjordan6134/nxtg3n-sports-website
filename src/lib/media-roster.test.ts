import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mediaPayloadSchema, reviewedPayloadHash, type MediaPayload } from "./media-contract";
import { mediaRoster, resolvePlayerName } from "./media-roster";
import { athletes } from "../data/athletes";
import { mediaNewsItem, newsForAthlete } from "./published-news";
import { NewsCard } from "../components/news-card";

export function rosterTestPayload(): MediaPayload {
  const players = mediaRoster.filter((player) => ["darrion-brooks", "marquis-carver-smith"].includes(player.slug));
  const snapshot = {
    schema_version: 2, agency_id: "nxtg3n", external_id: "f".repeat(64),
    title: "Test-only two-athlete story", source_name: "Test publisher",
    source_url: "https://acmtrojans.com/test-only", source_domain: "acmtrojans.com",
    source_published_at: null, summary: "Original test-only summary.", language: "en",
    content_type: "article", content_fingerprint: "9".repeat(64),
    player_names: players.map((player) => player.player_name),
    athlete_ids: players.map((player) => player.athlete_id),
    athlete_matches: players.map((player) => ({
      player_name: player.player_name, athlete_id: player.athlete_id,
      evidence: `${player.player_name} named in the test report.`, identity_anchor: null,
    })),
    tags: ["media-mention", ...players.map((player) => player.slug)],
  };
  const revision = reviewedPayloadHash(snapshot);
  return mediaPayloadSchema.parse({ ...snapshot, approval_id: `${snapshot.external_id}:${revision}`,
    approved_revision: revision, reviewer: "test-os-editor", approved_at: "2026-10-27T00:00:00Z" });
}

test("roster IDs map to existing routes; spelling variants resolve without fuzzy similar-name matching", () => {
  for (const player of mediaRoster) {
    assert.equal(athletes.find((athlete) => athlete.slug === player.slug)?.id, player.athlete_id);
    assert.equal(resolvePlayerName(player.player_name)?.athlete_id, player.athlete_id);
  }
  assert.equal(resolvePlayerName("De\u2019Marcus Barr")?.slug, "demarcus-barr");
  assert.equal(resolvePlayerName("DeMarcus Barr")?.slug, "demarcus-barr");
  assert.equal(resolvePlayerName("Langston Jake Wilson")?.slug, "langston-wilson");
  assert.equal(resolvePlayerName("Marquis Carver Smith")?.slug, "marquis-carver-smith");
  assert.equal(resolvePlayerName("Darrin Brooks"), undefined);
  assert.equal(resolvePlayerName("Caleb Colemans"), undefined);
});

test("two athletes see the same master record, attribution and escaped summary", () => {
  const payload = rosterTestPayload();
  const item = mediaNewsItem({ id: "one-master", slug: "one-story", athleteId: payload.athlete_ids[0],
    athleteIds: payload.athlete_ids, publishedAt: "2026-10-27T01:00:00Z", payload });
  for (const id of payload.athlete_ids) {
    const athlete = athletes.find((athlete) => athlete.id === id)!;
    assert.equal(newsForAthlete([item], athlete)[0], item);
  }
  assert.equal(newsForAthlete([item], athletes.find((athlete) => athlete.slug === "vynce-overshown")!).length, 0);
  const html = renderToStaticMarkup(createElement(NewsCard, { item }));
  assert.ok(html.includes('href="/news/one-story"'));
  assert.ok(html.includes('href="https://acmtrojans.com/test-only"'));
  assert.ok(html.includes("Darrion Brooks, Marquis Carver-Smith"));
});

test("signed approval revision binds content, names, athlete IDs, evidence and agency ownership", () => {
  const payload = rosterTestPayload();
  assert.ok(mediaPayloadSchema.safeParse(payload).success);
  for (const altered of [
    { ...payload, summary: "Edited" },
    { ...payload, athlete_ids: [...payload.athlete_ids].reverse() },
    { ...payload, agency_id: "another-agency" },
    { ...payload, player_names: ["Similar person", "Marquis Carver-Smith"] },
    { ...payload, athlete_matches: [] },
    { ...payload, source_domain: "other.example" },
    { ...payload, content_fingerprint: "8".repeat(64) },
  ]) assert.equal(mediaPayloadSchema.safeParse(altered).success, false);
});

test("Caleb name alone fails even if the request has a newly calculated approval hash", () => {
  const base = rosterTestPayload();
  const caleb = mediaRoster.find((player) => player.slug === "caleb-coleman")!;
  const changed = { ...base, athlete_ids: [caleb.athlete_id], player_names: [caleb.player_name],
    tags: [caleb.slug],
    athlete_matches: [{ athlete_id: caleb.athlete_id, player_name: caleb.player_name,
      evidence: "Caleb Coleman played basketball", identity_anchor: null }] };
  const revision = reviewedPayloadHash(changed);
  const parsed = mediaPayloadSchema.safeParse({ ...changed, approved_revision: revision,
    approval_id: `${changed.external_id}:${revision}` });
  assert.equal(parsed.success, false);
  assert.ok(JSON.stringify(parsed.error).includes("Verified identity anchor required"));
});

test("SEMO Prep mappings require explicit Prep evidence, not generic Huskies or Redhawks", () => {
  const base = rosterTestPayload();
  const barr = mediaRoster.find((player) => player.slug === "demarcus-barr")!;
  for (const [evidence, expected] of [
    ["De'Marcus Barr plays for SEMO Prep Huskies.", true],
    ["De'Marcus Barr plays for Southeast Missouri State Redhawks.", false],
    ["De'Marcus Barr plays for Connecticut Huskies.", false],
  ] as const) {
    const changed = { ...base, athlete_ids: [barr.athlete_id], player_names: ["De'Marcus Barr"], tags: [barr.slug],
      athlete_matches: [{ athlete_id: barr.athlete_id, player_name: "De'Marcus Barr", evidence, identity_anchor: null }] };
    const revision = reviewedPayloadHash(changed);
    assert.equal(mediaPayloadSchema.safeParse({ ...changed, approved_revision: revision,
      approval_id: `${changed.external_id}:${revision}` }).success, expected);
  }
});
