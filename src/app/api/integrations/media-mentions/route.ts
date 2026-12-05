import { handleMediaMention } from "@/lib/media-handler";
import { mediaDatabase, postgresMediaStore } from "@/lib/media-store";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleMediaMention(request, {
    enabled: process.env.NXTG3N_MEDIA_PUBLISH_ENABLED === "true" && process.env.NXTG3N_MEDIA_READ_ENABLED === "true",
    token: process.env.NXTG3N_CMS_TOKEN,
    secret: process.env.NXTG3N_APPROVAL_SECRET,
    siteUrl: process.env.NEXT_PUBLIC_SITE_URL,
  }, () => postgresMediaStore(mediaDatabase()));
}
