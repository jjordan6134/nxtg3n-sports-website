import { connection } from "next/server";
import { athletes, type Athlete } from "../data/athletes";
import { newsItems, type NewsItem } from "../data/news";
import type { PublishedMedia } from "./media-contract";
import { mediaDatabase, postgresMediaStore } from "./media-store";

export function mediaNewsItem(record: PublishedMedia): NewsItem {
  const payload = record.payload;
  return {
    slug: record.slug, title: payload.title, summary: payload.summary,
    category: "Athlete News", label: "Media mention", accent: "#1F6AE1",
    athleteId: record.athleteId,
    athleteIds: record.athleteIds ?? [record.athleteId],
    relatedAthlete: athletes.filter((athlete) => (record.athleteIds ?? [record.athleteId]).includes(athlete.id ?? "")).map((athlete) => athlete.name).join(", "),
    author: "NXTG3N Sports Editorial Team", publishedAt: record.publishedAt,
    readTime: "1 min read", content: [payload.summary],
    sourceName: payload.source_name, sourceUrl: payload.source_url,
    sourcePublishedAt: payload.source_published_at,
  };
}

export function newsForAthlete(items: NewsItem[], athlete: Athlete) {
  return items.filter((item) => item.athleteIds ? item.athleteIds.includes(athlete.id ?? "") : item.athleteId
    ? item.athleteId === athlete.id
    : item.relatedAthlete === athlete.name);
}

export async function publishedNews(): Promise<NewsItem[]> {
  // No Full Route/Data cache: committed stories appear on the next request.
  // This avoids a post-commit cache-refresh failure or a refresh retry queue.
  await connection();
  const media = process.env.NXTG3N_MEDIA_READ_ENABLED === "true"
    ? (await postgresMediaStore(mediaDatabase()).list()).map(mediaNewsItem)
    : [];
  return [...media, ...newsItems].sort((a, b) =>
    (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));
}
