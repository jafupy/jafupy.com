import { addCacheTag } from "@vercel/functions";
import { getLiveCollection } from "astro:content";
import type { APIRoute } from "astro";
import { getPostHref } from "$/lib/blog";
import { contentEntry, loadPublishedCollection } from "$/lib/cms";
import { blogTag, linksTag, projectsTag } from "$/lib/cms-cache";
import { buildSearchIndex } from "$/lib/search";
import { searchPages } from "$/lib/search-results";
import { blogSchema } from "$/live.config";

function safeHref(href: string | undefined, base: URL) {
  const url = href && URL.parse(href, base);
  if (!url || !["http:", "https:", "mailto:", "tel:"].includes(url.protocol)) return;
  if (url.origin === base.origin && !url.pathname.startsWith("//")) {
    return url.pathname + url.search + url.hash;
  }
  return url.href;
}

export const GET: APIRoute = async ({ site, url }) => {
  const base = site ?? new URL("/", url);
  const [posts, projects, links] = await Promise.all([
    loadPublishedCollection("blog"),
    getLiveCollection("projects"),
    getLiveCollection("links"),
  ]);
  if (!projects.entries) throw projects.error ?? new Error("CMS project entries are missing.");
  if (!links.entries) throw links.error ?? new Error("CMS link entries are missing.");

  const index = buildSearchIndex([
    ...searchPages,
    ...posts.map((post) => {
      const { id, data } = contentEntry(post);
      const blog = blogSchema.parse(data);
      return {
        id: `post:${id}`,
        title: blog.title,
        href: getPostHref({ id, data: blog }),
        description: blog.description,
        text: post.body,
        kind: "Post" as const,
      };
    }),
    ...projects.entries.map(({ id, data }) => ({
      id: `project:${id}`,
      title: data.title,
      href: safeHref(data.href, base) ?? `/#${encodeURIComponent(data.slug)}`,
      description: data.description,
      kind: "Project" as const,
    })),
    ...links.entries.flatMap(({ id, data }) => {
      const href = safeHref(data.href, base);
      const destination = URL.parse(data.href, base);
      return href ? [{
        id: `link:${id}`,
        title: data.title?.trim() || (destination?.protocol === "mailto:" ? "Email" : destination?.hostname || href),
        href,
        keywords: data.keywords,
        kind: "Link" as const,
      }] : [];
    }),
  ]);

  await addCacheTag([blogTag, projectsTag, linksTag]);
  return Response.json(index, { headers: { "X-Robots-Tag": "noindex" } });
};
