import { addCacheTag } from "@vercel/functions";
import rss from "@astrojs/rss";
import { getLiveCollection } from "astro:content";
import type { APIRoute } from "astro";
import { getPostHref, sortPostsByDate } from "$/lib/blog";
import { blogTag } from "$/lib/cms-cache";

export const GET: APIRoute = async ({ site }) => {
  const { entries, error } = await getLiveCollection("blog");
  if (!entries) throw error ?? new Error("CMS blog entries are missing.");

  await addCacheTag(blogTag);
  return rss({
    title: "Jacob — jafupy.com",
    description: "Writing and thoughts by Jacob.",
    site: site ?? "https://jafupy.com",
    items: sortPostsByDate(entries).map((post) => ({
      title: post.data.title,
      description: post.data.description,
      pubDate: post.data.date,
      link: getPostHref(post),
    })),
  });
};
