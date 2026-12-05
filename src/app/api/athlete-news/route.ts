import { athletes } from "@/data/athletes";
import { mediaDatabase, postgresMediaStore } from "@/lib/media-store";
import { mediaRoster } from "@/lib/media-roster";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  const slug = new URL(request.url).searchParams.get("slug");
  const canonicalSlug = mediaRoster.find((item) => item.route_aliases?.includes(slug ?? ""))?.slug ?? slug;
  const athlete = canonicalSlug ? athletes.find((item) => item.slug === canonicalSlug) : undefined;
  if (slug && !athlete) return Response.json({ error: "Athlete not found" }, { status: 404, headers });
  if (process.env.NXTG3N_MEDIA_READ_ENABLED !== "true")
    return Response.json({ stories: [], disabled: true }, { headers });
  if (slug && !athlete?.id) return Response.json({ stories: [] }, { headers });
  try {
    const records = await postgresMediaStore(mediaDatabase()).list(athlete?.id);
    const stories = records.map((record) => {
      const owners = athletes.filter((item) => (record.athleteIds ?? [record.athleteId]).includes(item.id ?? ""));
      const owner = athlete ?? owners[0];
      return {
        id: record.id, title: record.payload.title, summary: record.payload.summary,
        url: record.payload.source_url, source: record.payload.source_name,
        publishedAt: record.payload.source_published_at, sitePublishedAt: record.publishedAt,
        athleteName: owner?.name, athleteSlug: owner?.slug,
        athletes: owners.map((item) => ({ id: item.id, name: item.name, slug: item.slug })),
      };
    });
    return Response.json({ stories }, { headers });
  } catch {
    console.error("Approved athlete news unavailable; inspect media database configuration.");
    return Response.json({ error: "Approved news unavailable", unavailable: true }, { status: 503, headers });
  }
}
