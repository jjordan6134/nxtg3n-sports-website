import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { userInfo } from "node:os";
import postgres from "postgres";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
if (process.env.NXTG3N_ROSTER_MIGRATION_REVIEWED !== "true")
  throw new Error("Review media-roster.json and migrations first; then set NXTG3N_ROSTER_MIGRATION_REVIEWED=true");
let sql;
try {
  sql = postgres(process.env.DATABASE_URL, { ssl: "require", max: 1 });
  await sql`CREATE TABLE IF NOT EXISTS media_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  const applied = await sql`SELECT version FROM media_migrations WHERE version = '002'`;
  if (!applied.length) {
    await sql.unsafe(await readFile(new URL("../migrations/001_media_mentions.sql", import.meta.url), "utf8"));
    await sql.unsafe(await readFile(new URL("../migrations/002_roster_pipeline.sql", import.meta.url), "utf8"));
  }
  const raw = await readFile(new URL("../src/data/media-roster.json", import.meta.url), "utf8");
  const registry = JSON.parse(raw);
  const revision = createHash("sha256").update(raw).digest("hex");
  const reviewer = userInfo().username;
  const normalize = (value) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  await sql.begin(async (tx) => {
    for (const athlete of registry.athletes) {
      await tx`INSERT INTO media_athletes(id, slug, name, agency_id, active, registry_revision)
        VALUES (${athlete.athlete_id}, ${athlete.slug}, ${athlete.player_name}, ${registry.agency_id}, ${athlete.active}, ${revision})
        ON CONFLICT (id) DO UPDATE SET active = EXCLUDED.active, registry_revision = EXCLUDED.registry_revision
        WHERE media_athletes.agency_id = EXCLUDED.agency_id AND media_athletes.slug = EXCLUDED.slug`;
      await tx`DELETE FROM media_athlete_aliases WHERE agency_id = ${registry.agency_id} AND athlete_id = ${athlete.athlete_id}`;
      for (const alias of new Map(athlete.aliases.map((name) => [normalize(name), name])).values()) {
        await tx`INSERT INTO media_athlete_aliases(agency_id, athlete_id, alias, normalized_alias, reviewed_by, registry_revision)
          VALUES (${registry.agency_id}, ${athlete.athlete_id}, ${alias}, ${normalize(alias)}, ${reviewer}, ${revision})`;
      }
      for (const affiliation of athlete.affiliations) {
        await tx`INSERT INTO media_affiliations(agency_id, athlete_id, name, valid_from, valid_until, reviewed_by, registry_revision)
          VALUES (${registry.agency_id}, ${athlete.athlete_id}, ${affiliation.name}, ${affiliation.from}, ${affiliation.until}, ${reviewer}, ${revision})
          ON CONFLICT (agency_id, athlete_id, name) DO UPDATE SET valid_from = EXCLUDED.valid_from,
          valid_until = EXCLUDED.valid_until, reviewed_by = EXCLUDED.reviewed_by, registry_revision = EXCLUDED.registry_revision`;
      }
    }
  });
  console.log("Media mentions migration complete.");
} catch {
  console.error("Media migration failed. Inspect the database privately; no connection details logged.");
  process.exitCode = 1;
} finally {
  await sql?.end();
}
