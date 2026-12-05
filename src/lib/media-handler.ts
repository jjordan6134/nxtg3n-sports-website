import { authenticateMedia, MediaError, mediaPayloadSchema } from "./media-contract";
import type { MediaStore } from "./media-store";

type Config = { enabled: boolean; token?: string; secret?: string; siteUrl?: string };
const maxBytes = 32 * 1024;
async function readBody(request: Request) {
  if (Number(request.headers.get("content-length")) > maxBytes) throw new MediaError(413, "Request too large");
  const reader = request.body?.getReader();
  if (!reader) throw new MediaError(400, "JSON body required");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new MediaError(413, "Request too large");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}

export async function handleMediaMention(request: Request, config: Config, store: () => MediaStore, now = Date.now()) {
  const respond = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  try {
    if (!config.enabled) throw new MediaError(503, "Media publishing disabled");
    if (!config.token || !config.secret || config.token.length < 32 || config.secret.length < 32 || config.token === config.secret || !config.siteUrl)
      throw new MediaError(503, "Media integration configuration incomplete");
    const site = new URL(config.siteUrl);
    if (site.protocol !== "https:" || site.username || site.password) throw new MediaError(503, "HTTPS site URL required");
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
      throw new MediaError(415, "application/json required");
    const raw = await readBody(request);
    authenticateMedia(request.headers, raw, config.token, config.secret, now);
    let json: unknown;
    try { json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)); }
    catch { throw new MediaError(400, "Invalid JSON"); }
    const parsed = mediaPayloadSchema.safeParse(json);
    if (!parsed.success) throw new MediaError(422, "Invalid media payload or approval metadata");
    const payload = parsed.data;
    if (Date.parse(payload.approved_at) > now + 300_000) throw new MediaError(422, "Approval is in the future");
    if (request.headers.get("idempotency-key") !== payload.external_id) throw new MediaError(422, "Idempotency key mismatch");
    const result = await store().insert(payload);
    return respond({ id: result.record.id, url: new URL(`/news/${result.record.slug}`, site.origin).href, status: "published" }, result.created ? 201 : 200);
  } catch (error) {
    if (error instanceof MediaError) return respond({ error: error.message }, error.status);
    console.error("Media mention ingestion failed; inspect database availability and migration (request and credentials omitted).");
    return respond({ error: "Media storage unavailable" }, 503);
  }
}
