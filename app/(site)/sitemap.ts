import type { MetadataRoute } from "next";
import { site } from "@/content/site";
import { services } from "@/content/services";
import { products } from "@/content/shop";
import { pages } from "@/content/pages";
import { epkComedians } from "@/content/comedians";
import { headlinerShows } from "@/content/shows";
import { youtubeVideos } from "@/content/watch";
import { normalizeCuratedVideos } from "@/lib/videos";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = site.url.replace(/\/$/, "");
  const lastModified = new Date();

  // Video sitemap entries for the clips featured on /watch. Helps Google
  // discover and index the videos embedded on the page (thumbnail, title,
  // description, and the YouTube player URL). No upload date is asserted here.
  const watchVideos = normalizeCuratedVideos(youtubeVideos).map((v) => ({
    title: v.title,
    thumbnail_loc: v.thumbnailUrl,
    description: v.description,
    player_loc: v.embedUrl,
  }));

  const staticRoutes = [
    "",
    "/shows",
    // Open mic, coming soon. The map and the app pages that used to sit
    // under this path are gone, and so is the Log Cabin room.
    "/open-mics",
    "/watch",
    "/epk",
    "/about",
    "/book",
    "/sponsor",
    "/shop",
    "/contact",
  ];

  // Draft services stay reachable by URL but out of the sitemap.
  const serviceRoutes = services
    .filter((s) => !s.draft)
    .map((s) => `/book/${s.slug}`);
  const productRoutes = products.map((p) => `/shop/${p.slug}`);
  const pageRoutes = pages.map((p) => `/${p.slug}`);
  const epkRoutes = epkComedians.map((c) => `/about/${c.slug}`);
  // One page per upcoming headliner. Past shows drop off with the page.
  const showRoutes = headlinerShows.map((s) => `/shows/${s.slug}`);
  // No fragment entries: crawlers collapse /shows#id to /shows, so anchors
  // would only add noise to the URL set.

  return [
    ...staticRoutes,
    ...serviceRoutes,
    ...productRoutes,
    ...pageRoutes,
    ...epkRoutes,
    ...showRoutes,
  ].map((path) => ({
    url: `${base}${path}`,
    lastModified,
    changeFrequency:
      path === "" || path.startsWith("/shows") ? "weekly" : "monthly",
    priority: path === "" ? 1 : 0.7,
    ...(path === "/watch" && watchVideos.length > 0
      ? { videos: watchVideos }
      : {}),
  }));
}
