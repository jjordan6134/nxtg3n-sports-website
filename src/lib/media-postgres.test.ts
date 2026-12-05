import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { postgresMediaStore } from "./media-store";
import { mediaPayloadSchema, reviewedPayloadHash, vynce } from "./media-contract";
import { mediaRoster, normalizePlayerName } from "./media-roster";

test("PostgreSQL: migration, concurrent uniqueness, conflict, FK, immutable approval and published athlete filter", {
  skip: !process.env.TEST_DATABASE_URL ? "TEST_DATABASE_URL must point to an isolated test branch" : false,
}, async () => {
  assert.equal(process.env.NXTG3N_TEST_DATABASE_CONFIRMED, "isolated");
  // Neon transaction pooling does not preserve the startup search_path.
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.hostname = url.hostname.replace(/-pooler(?=\.)/, "");
  for (const websiteUrl of [process.env.NXTG3N_DATABASE_URL, process.env.DATABASE_URL]) {
    if (!websiteUrl) continue;
    const website = new URL(websiteUrl);
    assert.notEqual(url.hostname, website.hostname.replace(/-pooler(?=\.)/, ""),
      "Test and website endpoints must differ, including pooled/direct variants");
  }
  const schema = `media_test_${randomUUID().replaceAll("-", "")}`;
  const runtimeRole = `media_runtime_${randomUUID().replaceAll("-", "")}`;
  const admin = postgres(url.toString(), { ssl: "require", max: 1 });
  let sql: ReturnType<typeof postgres> | undefined;
  let runtime: ReturnType<typeof postgres> | undefined;
  let runtimeRoleCreated = false;
  try {
    await admin.unsafe(`CREATE SCHEMA "${schema}"`);
    sql = postgres(url.toString(), { ssl: "require", max: 4, prepare: false, max_lifetime: 0 });
    const database = sql;
    const connections = await Promise.all(Array.from({ length: 4 }, () => database.reserve()));
    try {
      for (const connection of connections) {
        await connection.unsafe(`SET search_path TO "${schema}"`);
        assert.equal((await connection`SELECT current_schema() AS name`)[0].name, schema,
          "Refuse fixture writes unless the isolated schema search_path is active");
      }
    } finally {
      for (const connection of connections) connection.release();
    }
    const applyMigration = async (name: string) => {
      const connection = await database.reserve();
      try {
        await connection.unsafe(await readFile(new URL(`../../migrations/${name}`, import.meta.url), "utf8"));
      } finally {
        connection.release();
      }
    };
    await applyMigration("001_media_mentions.sql");
    // Apply the original storage model first and preserve a pre-upgrade approved row.
    const legacyId = randomUUID();
    const legacyExternal = "1".repeat(64), legacyRevision = "2".repeat(64);
    await sql`INSERT INTO media_news(id, external_id, slug, athlete_id, request_hash, payload,
      approval_id, approved_revision, reviewer, approved_at)
      VALUES (${legacyId}, ${legacyExternal}, 'legacy-preserved', ${vynce.id!}, ${"3".repeat(64)},
      ${sql.json({ source_url: "https://kingtornado.com/legacy-preserved", athlete_ids: [vynce.id!] })},
      ${`${legacyExternal}:${legacyRevision}`}, ${legacyRevision}, 'legacy-editor', now())`;
    await applyMigration("002_roster_pipeline.sql");
    assert.equal((await sql`SELECT id FROM media_news WHERE slug='legacy-preserved'`)[0].id, legacyId);
    assert.equal((await sql`SELECT athlete_id FROM media_news_athletes WHERE news_id=${legacyId}`)[0].athlete_id, vynce.id);
    await sql`UPDATE media_news SET status='withdrawn' WHERE id=${legacyId}`;
    for (const player of mediaRoster) {
      await sql`INSERT INTO media_athletes(id, slug, name, registry_revision) VALUES
        (${player.athlete_id}, ${player.slug}, ${player.player_name}, 'test-reviewed')
        ON CONFLICT(id) DO NOTHING`;
      for (const alias of new Map(player.aliases.map((alias) => [normalizePlayerName(alias), alias])).values()) {
        await sql`INSERT INTO media_athlete_aliases(agency_id, athlete_id, alias, normalized_alias, reviewed_by, registry_revision)
          VALUES ('nxtg3n', ${player.athlete_id}, ${alias}, ${normalizePlayerName(alias)}, 'test-editor', 'test-reviewed')`;
      }
    }
    const password = randomUUID();
    await sql.unsafe(`CREATE ROLE "${runtimeRole}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
    runtimeRoleCreated = true;
    await sql`GRANT USAGE ON SCHEMA ${sql(schema)} TO ${sql(runtimeRole)}`;
    await sql`GRANT SELECT ON media_athletes, media_athlete_aliases TO ${sql(runtimeRole)}`;
    await sql`GRANT SELECT, INSERT ON media_news, media_news_athletes, media_approval_revisions TO ${sql(runtimeRole)}`;
    await sql`GRANT UPDATE(status) ON media_news TO ${sql(runtimeRole)}`;
    const runtimeUrl = new URL(url);
    runtimeUrl.username = runtimeRole;
    runtimeUrl.password = password;
    runtime = postgres(runtimeUrl.toString(), { ssl: "require", max: 4, prepare: false, max_lifetime: 0 });
    const runtimeDatabase = runtime;
    const runtimeConnections = await Promise.all(Array.from({ length: 4 }, () => runtimeDatabase.reserve()));
    try {
      for (const connection of runtimeConnections) {
        await connection.unsafe(`SET search_path TO "${schema}"`);
        assert.equal((await connection`SELECT current_schema() AS name`)[0].name, schema);
      }
    } finally {
      for (const connection of runtimeConnections) connection.release();
    }
    const store = postgresMediaStore(runtime);
    const external_id = "c".repeat(64), approved_revision = "d".repeat(64);
    const payload = mediaPayloadSchema.parse({
      external_id, title: "Isolated database test", source_name: "Test publisher",
      source_url: "https://kingtornado.com/test-only", source_published_at: null,
      summary: "Never published on a website.", content_type: "article",
      athlete_ids: [vynce.id], tags: ["vynce-overshown"],
      approval_id: `${external_id}:${approved_revision}`, approved_revision,
      reviewer: "Test", approved_at: new Date().toISOString(),
    });
    const results = await Promise.all(Array.from({ length: 8 }, () => store.insert(payload)));
    assert.equal(results.filter((result) => result.created).length, 1);
    assert.equal(new Set(results.map((result) => result.record.id)).size, 1);
    assert.equal((await store.list()).length, 1);
    assert.deepEqual((await store.list())[0].payload, payload, "JSONB must round-trip as an object, not an encoded string");
    assert.equal((await store.list(vynce.id)).length, 1);
    assert.equal((await store.list(randomUUID())).length, 0);
    await assert.rejects(store.insert({ ...payload, summary: "Conflicting revision" }), { status: 409 });
    await assert.rejects(store.insert({ ...payload, athlete_ids: [randomUUID()] }), { name: "ZodError" });
    const otherExternal = "e".repeat(64);
    await assert.rejects(sql`
      INSERT INTO media_news (id, external_id, slug, athlete_id, request_hash, payload,
        approval_id, approved_revision, reviewer, approved_at)
      SELECT ${randomUUID()}, ${otherExternal}, 'test-missing-athlete', ${randomUUID()},
        request_hash, payload, ${otherExternal} || ':' || approved_revision, approved_revision, reviewer, approved_at
      FROM media_news LIMIT 1`, { code: "23503" });
    await assert.rejects(sql`UPDATE media_news SET payload = '{}'::jsonb WHERE external_id = ${external_id}`);
    await assert.rejects(sql`UPDATE media_news SET athlete_id = ${randomUUID()} WHERE external_id = ${external_id}`);
    await assert.rejects(sql`DELETE FROM media_news_athletes WHERE news_id=${results[0].record.id}`);
    await sql`UPDATE media_news SET status = 'withdrawn' WHERE external_id = ${external_id}`;
    assert.equal((await store.list()).length, 0);
    await assert.rejects(store.insert(payload), { status: 409 });

    const players = mediaRoster.filter((player) => ["darrion-brooks", "marquis-carver-smith"].includes(player.slug));
    const snapshot = {
      ...payload, schema_version: 2, agency_id: "nxtg3n", external_id: "4".repeat(64),
      source_url: "https://acmtrojans.com/test-only-multi", source_domain: "acmtrojans.com",
      content_fingerprint: "5".repeat(64), language: "en",
      tags: players.map((player) => player.slug),
      athlete_ids: players.map((player) => player.athlete_id), player_names: players.map((player) => player.player_name),
      athlete_matches: players.map((player) => ({ athlete_id: player.athlete_id,
        player_name: player.player_name, evidence: "Test-only verified mapping", identity_anchor: null })),
    };
    const revision = reviewedPayloadHash(snapshot);
    const multi = mediaPayloadSchema.parse({ ...snapshot, approved_revision: revision, approval_id: `${snapshot.external_id}:${revision}` });
    const before = Number((await sql`SELECT count(*) FROM media_news`)[0].count);
    await sql.unsafe(`CREATE FUNCTION test_fail_mapping() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected test-only mapping failure'; END; $$;
      CREATE TRIGGER injected_failure BEFORE INSERT ON media_news_athletes
      FOR EACH ROW EXECUTE FUNCTION test_fail_mapping();`);
    await assert.rejects(store.insert(multi));
    assert.equal(Number((await sql`SELECT count(*) FROM media_news`)[0].count), before, "Master write must roll back with failed mappings");
    await sql.unsafe('DROP TRIGGER injected_failure ON media_news_athletes');
    const master = await store.insert(multi);
    assert.equal((await store.list(players[0].athlete_id))[0].id, master.record.id);
    assert.equal((await store.list(players[1].athlete_id))[0].id, master.record.id);
    assert.equal((await store.list()).length, 1);
    const changed = { ...multi, external_id: "6".repeat(64), source_url: "https://anotherpublisher.com/syndicated" };
    const syndicated = mediaPayloadSchema.parse({ ...changed, source_domain: "anotherpublisher.com",
      approved_revision: reviewedPayloadHash({ ...changed, source_domain: "anotherpublisher.com" }),
      approval_id: `${changed.external_id}:${reviewedPayloadHash({ ...changed, source_domain: "anotherpublisher.com" })}` });
    await assert.rejects(store.insert(syndicated), { status: 409 });
    assert.equal((await store.list()).length, 1);
  } finally {
    await runtime?.end({ timeout: 5 });
    await sql?.end({ timeout: 5 });
    await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    if (runtimeRoleCreated) await admin.unsafe(`DROP ROLE "${runtimeRole}"`);
    await admin.end({ timeout: 5 });
  }
});
