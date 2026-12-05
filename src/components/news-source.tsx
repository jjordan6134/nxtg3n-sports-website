import type { NewsItem } from "@/data/news";

export function NewsSource({ item }: { item: NewsItem }) {
  if (!item.sourceUrl) return null;
  return <div className="mt-4 text-sm leading-6 text-[#C7CCD6]">
    <p>Source: {item.sourceName}</p>
    <p>Source date: {item.sourcePublishedAt
      ? <time dateTime={item.sourcePublishedAt}>{new Date(item.sourcePublishedAt).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" })}</time>
      : "Unknown"}</p>
    <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#2AFF7D] hover:text-white">Read original coverage</a>
  </div>;
}
