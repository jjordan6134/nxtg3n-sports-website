"use client";

import { useEffect, useRef, useState } from "react";
import { BrandImage } from "@/components/brand-image";
import { athletes } from "@/data/athletes";
import { trackMediaEvent } from "@/lib/analytics";
import type { MediaItem } from "@/data/media";

type RumbleCommand = (command: "play", options: { video: string; div: string; publisher?: string }) => void;

declare global {
  interface Window {
    Rumble?: RumbleCommand & { _: ["play", { video: string; div: string; publisher?: string }][] };
  }
}

const rumbleScriptLoads = new Map<string, Promise<void>>();

function loadRumbleScript(publisherId: string, videoId: string) {
  const scriptUrl = `https://rumble.com/embedJS/${publisherId}.${videoId}/`;
  const existing = rumbleScriptLoads.get(scriptUrl);
  if (existing) return existing;
  const load = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = scriptUrl;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Rumble player script could not load"));
    document.head.append(script);
  });
  rumbleScriptLoads.set(scriptUrl, load);
  return load;
}

function queueRumblePlayer(videoId: string, containerId: string, publisherId: string) {
  if (!window.Rumble) {
    const queue = [] as ["play", { video: string; div: string; publisher?: string }][];
    const rumble = ((command: "play", options: { video: string; div: string; publisher?: string }) => { queue.push([command, options]); }) as RumbleCommand & { _: typeof queue };
    rumble._ = queue;
    window.Rumble = rumble;
  }
  window.Rumble("play", { video: videoId, div: containerId, publisher: publisherId });
}

export function RumblePlayer({ item, athleteSlug, location }: { item: MediaItem; athleteSlug: string; location: string }) {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const containerRef = useRef<HTMLDivElement>(null);
  const videoId = item.videoId;
  const publisherId = item.publisherId;
  const containerId = `rumble_${videoId}`;

  useEffect(() => {
    if (!videoId || !publisherId || !containerRef.current) return;
    const container = containerRef.current;
    let active = true;
    const timer = window.setTimeout(() => {
      if (active && !container.childElementCount) setStatus("failed");
    }, 10000);
    queueRumblePlayer(videoId, containerId, publisherId);
    loadRumbleScript(publisherId, videoId).then(() => {
      if (active) setStatus("ready");
    }).catch(() => {
      if (active) setStatus("failed");
    });
    return () => {
      active = false;
      window.clearTimeout(timer);
      container.replaceChildren();
    };
  }, [containerId, publisherId, videoId]);

  if (!videoId || !publisherId) return <ExternalMediaFallback item={item} athleteSlug={athleteSlug} location={location} />;
  return <div className="relative h-full w-full"><div ref={containerRef} id={containerId} className="rumble-player-container h-full w-full" title={item.playerTitle ?? item.title} />{status === "loading" ? <p className="absolute inset-0 flex items-center justify-center bg-[#0B0E11] text-sm text-[#C7CCD6]" role="status">Loading Rumble player...</p> : null}{status === "failed" ? <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0B0E11] p-5 text-center"><p role="status" className="text-sm text-[#C7CCD6]">Inline playback is unavailable. Watch on Rumble.</p><a href={item.fallbackUrl ?? item.sourceUrl} target="_blank" rel="noopener noreferrer" onClick={() => trackMediaEvent({ name: "athlete_video_external_fallback", properties: { athlete_slug: athleteSlug, platform: "rumble", media_title: item.title, category: item.category ?? item.type, location } })} className="text-sm font-semibold text-[#2AFF7D] underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2AFF7D]">Watch on Rumble</a></div> : null}</div>;
}

export function EmbeddedMediaPlayer({ item, athleteSlug, location }: { item: MediaItem; athleteSlug: string; location: string }) {
  const [loaded, setLoaded] = useState(item.platform === "spotify");
  const [failed, setFailed] = useState(false);
  if (!item.embedUrl || !item.platform || !["youtube", "vimeo", "rumble", "spotify", "direct"].includes(item.platform)) return <ExternalMediaFallback item={item} athleteSlug={athleteSlug} location={location} />;
  const platform = item.platform;
  const embedUrl = platform === "youtube" ? `${item.embedUrl}${item.embedUrl.includes("?") ? "&" : "?"}playsinline=1` : item.embedUrl;
  const analyticsProperties = { athlete_slug: athleteSlug, platform, media_title: item.title, category: item.category ?? item.type, location };
  const actionLabel = platform === "youtube" ? "Watch on YouTube" : platform === "rumble" ? "Watch on Rumble" : platform === "vimeo" ? "Watch on Vimeo" : platform === "spotify" ? "Open in Spotify" : "Open video source";
  const athlete = athletes.find((entry) => entry.slug === (item.athleteSlug ?? athleteSlug));
  return <article className="rounded-[2rem] border border-white/10 bg-[#101722] p-6">
    <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#2AFF7D]">{item.type} {platform === "spotify" ? "player" : "video"}</p>
    <h3 className="mt-3 text-xl font-black text-white">{item.title}</h3>
    <div className={platform === "spotify" ? "mt-5 h-[152px] overflow-hidden rounded-2xl border border-white/10 bg-[#0B0E11]" : "mt-5 aspect-video overflow-hidden rounded-2xl border border-white/10 bg-[#0B0E11]"}>
      {loaded && !failed ? platform === "rumble" && item.publisherId && item.videoId ? <RumblePlayer item={item} athleteSlug={athleteSlug} location={location} /> : platform === "direct" ? <video src={embedUrl} title={item.playerTitle ?? item.title} className="h-full w-full" controls playsInline preload="none" onPlay={() => trackMediaEvent({ name: "athlete_video_play", properties: analyticsProperties })} onEnded={() => trackMediaEvent({ name: "athlete_video_complete", properties: analyticsProperties })} /> : <iframe src={embedUrl} title={item.playerTitle ?? item.title} className="h-full w-full" loading="lazy" sandbox="allow-scripts allow-same-origin allow-presentation" referrerPolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowFullScreen onError={() => setFailed(true)} /> : <button type="button" onClick={() => { setLoaded(true); trackMediaEvent({ name: "athlete_video_preview", properties: analyticsProperties }); trackMediaEvent({ name: "athlete_video_play", properties: analyticsProperties }); }} aria-label={`Play ${item.title}`} className="group relative flex h-full w-full items-end justify-end overflow-hidden bg-[#0B0E11] text-left text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#2AFF7D]"><BrandImage src={athlete?.imagePath} alt="" fill sizes="(max-width: 768px) 100vw, 50vw" className="object-contain" style={{ objectPosition: athlete?.imagePosition ?? "50% 50%" }} /><span className="absolute inset-0 bg-[#0B0E11]/70 transition group-hover:bg-[#0B0E11]/55" /><span className="relative z-10 m-5 flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-2 border-[#2AFF7D] bg-[#0B0E11]/80 text-2xl text-white" aria-hidden="true">▶</span></button>}
    </div>
    {failed ? <p role="status" className="mt-3 text-sm text-[#C7CCD6]">This video could not be embedded. Watch it at the source instead.</p> : null}
    <a href={item.fallbackUrl ?? item.originalUrl ?? item.mediaUrl} target="_blank" rel="noopener noreferrer" onClick={() => trackMediaEvent({ name: "athlete_video_external_fallback", properties: analyticsProperties })} className="mt-4 inline-flex text-sm font-semibold text-[#2AFF7D] underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2AFF7D]">{actionLabel}</a>
  </article>;
}

export const VideoHighlight = EmbeddedMediaPlayer;

export function ExternalMediaFallback({ item, athleteSlug, location }: { item: MediaItem; athleteSlug: string; location: string }) {
  const actionLabel = item.actionLabel ?? `Watch on ${item.sourceName}`;
  return <article className="border border-white/10 bg-[#101722] p-5"><p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#2AFF7D]">{item.sourceName}</p><h3 className="mt-2 text-lg font-black text-white">{item.title}</h3>{item.description ? <p className="mt-3 text-sm leading-6 text-[#C7CCD6]">{item.description}</p> : null}<a href={item.fallbackUrl ?? item.originalUrl ?? item.mediaUrl} target="_blank" rel="noopener noreferrer" onClick={() => trackMediaEvent({ name: "athlete_video_external_fallback", properties: { athlete_slug: athleteSlug, platform: item.platform ?? "external", media_title: item.title, category: item.category ?? item.type, location } })} className="mt-4 inline-flex text-sm font-semibold text-[#2AFF7D] underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2AFF7D]">{actionLabel}</a></article>;
}

export function SocialMediaCard({ item, athleteSlug, location }: { item: MediaItem; athleteSlug: string; location: string }) {
  const label = item.platform === "external" ? item.sourceName : item.platform ?? "Social";
  const actionLabel = item.actionLabel ?? "View on platform";
  function trackOpen() {
    const properties = { media_id: item.id, athlete_slug: athleteSlug, location };
    if (item.type === "social") trackMediaEvent({ name: "athlete_social_open", properties: { athlete_slug: athleteSlug, platform: item.platform ?? "external", media_title: item.title, category: item.category ?? item.type, location } });
    if (item.embedStatus === "fallback") trackMediaEvent({ name: "athlete_video_external_fallback", properties: { athlete_slug: athleteSlug, platform: item.platform ?? "external", media_title: item.title, category: item.category ?? item.type, location } });
    if (item.sourceName === "Rumble") trackMediaEvent({ name: "rumble_media_open", properties });
    else if (item.sourceName === "WANE 15") trackMediaEvent({ name: "wane_interview_open", properties });
    else if (item.platform === "instagram") trackMediaEvent({ name: "instagram_profile_open", properties });
    else if (item.platform === "x") trackMediaEvent({ name: "x_post_open", properties });
    else trackMediaEvent({ name: "social_media_open", properties: { ...properties, platform: item.platform ?? "external" } });
  }
  return <article className="border border-white/10 bg-[#101722] p-5"><p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#2AFF7D]">{label}</p><h3 className="mt-2 text-lg font-black text-white">{item.title}</h3>{item.description ? <p className="mt-3 text-sm leading-6 text-[#C7CCD6]">{item.description}</p> : null}{item.publishedDate ? <time dateTime={item.publishedDate} className="mt-3 block text-sm text-[#C7CCD6]">March 4, 2025</time> : null}<a href={item.originalUrl ?? item.mediaUrl} target="_blank" rel="noopener noreferrer" onClick={trackOpen} className="mt-4 inline-flex text-sm font-semibold text-[#2AFF7D] underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2AFF7D]">{actionLabel}</a></article>;
}

export function MediaDevelopmentState({ title = "Interviews & Athlete Stories in development", description = "Verified interviews, video, and audio sources will appear here when added to the NXTG3N archive." }: { title?: string; description?: string }) {
  return <div className="rounded-[2rem] border border-dashed border-white/15 bg-[#101722] p-6"><p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#2AFF7D]">Media archive</p><h2 className="mt-3 text-2xl font-black text-white">{title}</h2><p className="mt-3 text-[#C7CCD6]">{description}</p></div>;
}

export function MediaKitControls({ athleteSlug, canonicalUrl }: { athleteSlug: string; canonicalUrl: string }) {
  const [status, setStatus] = useState("");
  async function share() {
    try {
      if (navigator.share) {
        await navigator.share({ title: "NXTG3N Sports athlete media kit", url: canonicalUrl });
        trackMediaEvent({ name: "media_kit_share", properties: { athlete_slug: athleteSlug, share_method: "native" } });
      } else {
        await navigator.clipboard.writeText(canonicalUrl);
        setStatus("Link copied");
        trackMediaEvent({ name: "media_kit_share", properties: { athlete_slug: athleteSlug, share_method: "copy_link" } });
      }
    } catch {
      setStatus("Sharing cancelled");
    }
  }
  function printKit() {
    trackMediaEvent({ name: "media_kit_print", properties: { athlete_slug: athleteSlug } });
    window.print();
  }
  return <div className="media-kit-controls flex flex-wrap gap-3"><button type="button" onClick={printKit} className="rounded-full bg-[#1F6AE1] px-4 py-2.5 text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2AFF7D]">Print or Save as PDF</button><button type="button" onClick={share} className="rounded-full border border-white/15 px-4 py-2.5 text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2AFF7D]">Share media kit</button>{status ? <span role="status" className="self-center text-sm text-[#2AFF7D]">{status}</span> : null}</div>;
}
