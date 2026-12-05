import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";
import { athletes } from "../data/athletes";
import { agencyId, mediaRoster, resolvePlayerName, normalizePlayerName } from "./media-roster";

const existingVynce = athletes.find((athlete) => athlete.slug === "vynce-overshown");
if (!existingVynce?.id) throw new Error("Vynce's immutable athlete record is required");
export const vynce = existingVynce;
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const text = (max: number) => z.string().trim().min(1).max(max)
  .refine((value) => !/[<>\u0000-\u0008\u000b-\u001f\u007f]/u.test(value), "Plain text required");
const utcDate = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/)
  .refine((value) => Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 19) === value.slice(0, 19), "Valid UTC timestamp required");

export function publicSourceUrl(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname;
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      !isIP(host.replace(/^\[|\]$/g, "")) && !host.endsWith(".") &&
      host.includes(".") && !/\.(?:localhost|local|internal|test|invalid|example)$/i.test(host) &&
      !["localhost", "metadata.google.internal"].includes(host);
  } catch {
    return false;
  }
}

const baseFields = {
  external_id: hash,
  title: text(300),
  source_name: text(200),
  source_url: z.string().max(2048).refine(publicSourceUrl, "Public HTTPS source required"),
  source_published_at: utcDate.nullable(),
  summary: text(2500),
  content_type: z.enum(["article", "social"]),
  athlete_ids: z.array(z.string().uuid()).min(1).max(6).refine((ids) =>
    new Set(ids).size === ids.length && ids.every((id) => mediaRoster.some((athlete) => athlete.active && athlete.athlete_id === id))),
  tags: z.array(text(100)).min(1).max(20),
  approval_id: z.string().max(129),
  approved_revision: hash,
  reviewer: text(200),
  approved_at: utcDate,
};
const legacySchema = z.strictObject(baseFields).refine((payload) =>
  payload.athlete_ids.length === 1 && payload.athlete_ids[0] === vynce.id &&
  payload.tags.includes(vynce.slug), "Legacy requests are Vynce-only");
export const rosterPayloadSchema = z.strictObject({
  ...baseFields,
  schema_version: z.literal(2),
  agency_id: z.literal(agencyId),
  source_domain: text(253),
  language: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$|^und$/),
  content_fingerprint: hash,
  player_names: z.array(text(200)).min(1).max(6),
  athlete_matches: z.array(z.strictObject({
    athlete_id: z.string().uuid(), player_name: text(200), evidence: text(1000),
    identity_anchor: z.string().max(2048).nullable(),
  })).min(1).max(6),
}).superRefine((payload, context) => {
  const reject = (message: string) => context.addIssue({ code: "custom", message });
  if (!publicSourceUrl(payload.source_url) || new URL(payload.source_url).hostname !== payload.source_domain) reject("Source domain mismatch");
  if (payload.player_names.length !== payload.athlete_matches.length ||
    payload.athlete_ids.length !== payload.athlete_matches.length) reject("Mapping count mismatch");
  for (const [index, match] of payload.athlete_matches.entries()) {
    const athlete = resolvePlayerName(match.player_name);
    if (!athlete || athlete.athlete_id !== match.athlete_id ||
      payload.athlete_ids[index] !== match.athlete_id || payload.player_names[index] !== match.player_name)
      reject("Extracted name does not resolve to approved agency athlete");
    if (athlete && !payload.tags.includes(athlete.slug)) reject("Approved athlete tag missing");
    if (athlete?.require_identity_anchor &&
      !athlete.verified_external_ids.some((anchor: { url: string }) => anchor.url === match.identity_anchor))
      reject("Verified identity anchor required");
    if (athlete && "require_team_context" in athlete && athlete.require_team_context) {
      const evidence = normalizePlayerName(match.evidence);
      if (!athlete.required_team_keywords.some((keyword) => evidence.includes(normalizePlayerName(keyword))) ||
        athlete.excluded_team_keywords?.some((keyword) => evidence.includes(normalizePlayerName(keyword))))
        reject("SEMO Prep identity evidence must distinguish Huskies from Redhawks");
    }
  }
});
export const mediaPayloadSchema = z.union([rosterPayloadSchema, legacySchema]).refine((payload) =>
  payload.approval_id === `${payload.external_id}:${payload.approved_revision}`, "Approval reference mismatch")
  .refine((payload) => !("schema_version" in payload) ||
    reviewedPayloadHash(payload) === payload.approved_revision, "Content or athlete mappings changed after approval");

export type MediaPayload = z.infer<typeof mediaPayloadSchema>;
export type PublishedMedia = {
  id: string;
  slug: string;
  athleteId: string;
  athleteIds?: string[];
  publishedAt: string;
  payload: MediaPayload;
};

export class MediaError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function equal(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function authenticateMedia(headers: Headers, raw: Buffer, token: string, secret: string, now: number) {
  if (!equal(headers.get("authorization") ?? "", `Bearer ${token}`)) throw new MediaError(401, "Unauthorized");
  const stamp = headers.get("x-nxtg3n-timestamp") ?? "";
  if (!/^\d{10}$/.test(stamp) || Math.abs(now / 1000 - Number(stamp)) > 300)
    throw new MediaError(401, "Expired or invalid timestamp");
  const signature = headers.get("x-nxtg3n-signature") ?? "";
  const expected = createHmac("sha256", secret).update(stamp).update(".").update(raw).digest("hex");
  if (!/^[0-9a-f]{64}$/.test(signature) || !equal(signature, expected))
    throw new MediaError(401, "Invalid signature");
}

export function payloadHash(payload: MediaPayload) {
  // Schema fixes top-level field order; array order remains editorially significant.
  return createHash("sha256").update(JSON.stringify(mediaPayloadSchema.parse(payload))).digest("hex");
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  return JSON.stringify(value);
}

export function reviewedPayloadHash(payload: Record<string, unknown>) {
  const snapshot = Object.fromEntries(Object.entries(payload).filter(([key]) =>
    !["approval_id", "approved_revision", "reviewer", "approved_at"].includes(key)));
  return createHash("sha256").update(canonicalJson(snapshot)).digest("hex");
}
