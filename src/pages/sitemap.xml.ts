import { addCacheTag } from "@vercel/functions";
import type { APIRoute } from "astro";
import { getLiveCollection } from "astro:content";
import { getPostHref } from "$/lib/blog";
import { blogTag } from "$/lib/cms-cache";
import { searchPages } from "$/lib/search-results";

export const GET: APIRoute = async ({ site, url }) => {
  const { entries, error } = await getLiveCollection("blog");
  if (!entries) throw error ?? new Error("CMS blog entries are missing.");

  await addCacheTag(blogTag);
  const paths = [...searchPages.map(({ href }) => href), ...entries.map(getPostHref)];
  const urls = paths.map((path) => `  <url><loc>${new URL(path, site ?? url)}</loc></url>`);

  return new Response(
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...urls,
      "</urlset>",
    ].join("\n"),
    { headers: { "Content-Type": "application/xml; charset=utf-8" } },
  );
};
