import type { MetadataRoute } from "next";
import { publishedNews } from "@/lib/published-news";
import { athletes } from "@/data/athletes";
import { authors } from "@/data/authors";
import { nilGuides } from "@/data/nil-guides";
import { brand } from "@/data/site";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const newsItems = await publishedNews();
  const baseUrl = brand.siteUrl;
  const staticRoutes = ["", "/store", "/nil-power-playbook", "/resources/nil-readiness-checklist", "/news", "/resources", "/resources/athlete-brand-blueprint", "/resources/campaign-budget-planner", "/talent", "/services", "/partners", "/media", "/about", "/staff", "/apply", "/contact", "/privacy", "/terms", "/editorial-standards"];

  const articleRoutes = newsItems.map((item) => `/news/${item.slug}`);
  const athleteRoutes = athletes.map((athlete) => `/talent/${athlete.slug}`);
  const guideRoutes = nilGuides.map((guide) => `/resources/guides/${guide.slug}`);
  const authorRoutes = authors.map((author) => `/authors/${author.slug}`);
  const oneSheetRoutes = athletes.map((athlete) => `/talent/${athlete.slug}/one-sheet`);

  return [...staticRoutes, ...articleRoutes, ...guideRoutes, ...authorRoutes, ...athleteRoutes, ...oneSheetRoutes].map((path) => ({
    url: `${baseUrl}${path}`,
    lastModified: new Date(),
    changeFrequency: "weekly",
    priority: path === "" ? 1 : 0.7,
  }));
}
