import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { MediaError, type MediaPayload, type PublishedMedia, payloadHash, vynce } from "./media-contract";
import { agencyId, normalizePlayerName } from "./media-roster";

let client: ReturnType<typeof postgres> | undefined;
export function mediaDatabaseUrl(env: Record<string, string | undefined> = process.env) {
  const url = env.NXTG3N_DATABASE_URL || env.DATABASE_URL;
  if (!url) throw new MediaError(503, "NXTG3N_DATABASE_URL or DATABASE_URL is required");
  return url;
}

export function mediaDatabase() {
  return client ??= postgres(mediaDatabaseUrl(), { ssl: "require", max: 3, prepare: false });
}

export type MediaStore = {
  insert(payload: MediaPayload): Promise<{ record: PublishedMedia; created: boolean }>;
  list(athleteId?: string): Promise<PublishedMedia[]>;
};

type MediaRow = {
  id: string; slug: string; athlete_id: string; published_at: Date;
  payload: MediaPayload; request_hash: string; status: string;
  athlete_ids: string[];
};
function record(row: MediaRow): PublishedMedia {
  return { id: row.id, slug: row.slug, athleteId: row.athlete_ids[0] ?? row.athlete_id,
    athleteIds: row.athlete_ids, publishedAt: row.published_at.toISOString(), payload: row.payload };
}

export function postgresMediaStore(sql: ReturnType<typeof postgres>): MediaStore {
  return {
    async insert(payload) {
      const requestHash = payloadHash(payload);
      return sql.begin(async (tx) => {
        const athlete = await tx`SELECT id FROM media_athletes WHERE id IN ${tx(payload.athlete_ids)}
          AND agency_id = ${agencyId} AND active = true`;
        if (athlete.length !== payload.athlete_ids.length) throw new MediaError(422, "Athlete relationship not provisioned");
        const matches = "schema_version" in payload ? payload.athlete_matches :
          [{ athlete_id: vynce.id!, player_name: vynce.name, evidence: "Legacy reviewed Vynce relationship" }];
        for (const match of matches) {
          const aliases = await tx`SELECT athlete_id FROM media_athlete_aliases WHERE agency_id = ${agencyId}
            AND normalized_alias = ${normalizePlayerName(match.player_name)}`;
          if (aliases.length !== 1 || aliases[0].athlete_id !== match.athlete_id)
            throw new MediaError(422, "Extracted name lacks a reviewed agency alias");
        }
        const rows = await tx<MediaRow[]>`
          INSERT INTO media_news (id, external_id, slug, athlete_id, request_hash, payload,
            approval_id, approved_revision, reviewer, approved_at, agency_id, source_url, content_fingerprint, status)
          VALUES (${randomUUID()}, ${payload.external_id}, ${`media-${payload.external_id}`},
            ${payload.athlete_ids[0]}, ${requestHash}, ${tx.json(payload)},
            ${payload.approval_id}, ${payload.approved_revision}, ${payload.reviewer}, ${payload.approved_at},
            ${agencyId}, ${payload.source_url}, ${"schema_version" in payload ? payload.content_fingerprint : null}, 'withdrawn')
          ON CONFLICT DO NOTHING RETURNING *`;
        if (rows[0]) {
          for (const match of matches) {
            await tx`INSERT INTO media_news_athletes(agency_id, news_id, athlete_id, extracted_name, match_evidence)
              VALUES (${agencyId}, ${rows[0].id}, ${match.athlete_id}, ${match.player_name}, ${match.evidence})`;
          }
          await tx`INSERT INTO media_approval_revisions(agency_id, news_id, revision, reviewer, approved_at, snapshot)
            VALUES (${agencyId}, ${rows[0].id}, ${payload.approved_revision}, ${payload.reviewer},
              ${payload.approved_at}, ${tx.json(payload)})`;
          await tx`UPDATE media_news SET status = 'published' WHERE id = ${rows[0].id}`;
          return { record: record({ ...rows[0], athlete_ids: payload.athlete_ids }), created: true };
        }
        // A separate statement gets a fresh READ COMMITTED snapshot after a concurrent insert commits.
        const existing = await tx<MediaRow[]>`SELECT n.*, ARRAY(SELECT athlete_id::text FROM media_news_athletes
          WHERE news_id = n.id ORDER BY athlete_id) AS athlete_ids FROM media_news n
          WHERE external_id = ${payload.external_id} AND agency_id = ${agencyId}`;
        if (!existing[0] || existing[0].request_hash !== requestHash || existing[0].status !== "published")
          throw new MediaError(409, "Existing story differs, was withdrawn or is syndicated; editorial resolution required");
        return { record: record(existing[0]), created: false };
      });
    },
    async list(athleteId) {
      const rows = athleteId
        ? await sql<MediaRow[]>`SELECT n.*, ARRAY(SELECT athlete_id::text FROM media_news_athletes WHERE news_id = n.id ORDER BY athlete_id) AS athlete_ids
          FROM media_news n WHERE n.status = 'published' AND n.agency_id = ${agencyId}
          AND EXISTS (SELECT 1 FROM media_news_athletes WHERE news_id = n.id AND athlete_id = ${athleteId})
          ORDER BY n.published_at DESC, n.id`
        : await sql<MediaRow[]>`SELECT n.*, ARRAY(SELECT athlete_id::text FROM media_news_athletes WHERE news_id = n.id ORDER BY athlete_id) AS athlete_ids
          FROM media_news n WHERE n.status = 'published' AND n.agency_id = ${agencyId} ORDER BY n.published_at DESC, n.id`;
      return rows.map(record);
    },
  };
}
