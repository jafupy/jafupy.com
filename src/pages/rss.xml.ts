import rss from "@astrojs/rss";
import { getLiveCollection } from "astro:content";
import type { APIRoute } from "astro";
import { getPostHref, sortPostsByDate } from "$/lib/blog";

export const GET: APIRoute = async ({ site }) => {
  const { entries, error } = await getLiveCollection("blog");
  if (!entries) throw error ?? new Error("CMS blog entries are missing.");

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
