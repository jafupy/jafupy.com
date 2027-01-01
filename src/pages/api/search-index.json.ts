import { addCacheTag } from "@vercel/functions";
import { getLiveCollection } from "astro:content";
import type { APIRoute } from "astro";
import { projectAnchor } from "$/lib/project-anchor";
import { getPostHref } from "$/lib/blog";
import { blogTag, linksTag, projectsTag } from "$/lib/cms-cache";
import { buildSearchIndex } from "$/lib/search";
import { dedupeSearchResults, searchPages } from "$/lib/search-results";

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
    getLiveCollection("blog"),
    getLiveCollection("projects"),
    getLiveCollection("links"),
  ]);
  if (!posts.entries) throw posts.error ?? new Error("CMS blog entries are missing.");
  if (!projects.entries) throw projects.error ?? new Error("CMS project entries are missing.");
  if (!links.entries) throw links.error ?? new Error("CMS link entries are missing.");

  const index = buildSearchIndex(dedupeSearchResults([
    ...searchPages,
    ...posts.entries.map((post) => ({
      id: `post:${post.id}`,
      title: post.data.title,
      href: getPostHref(post),
      description: post.data.description,
      text: post.data.body,
      kind: "Post" as const,
    })),
    ...projects.entries.map(({ id, data }) => ({
      id: `project:${id}`,
      title: data.title,
      href: safeHref(data.href, base) ?? `/#${encodeURIComponent(projectAnchor({ id, data }))}`,
      description: data.title === "Tally" && /500x faster than cloc/i.test(data.description)
        ? "A really fast codebase line counter. 73x faster than cloc on the Rust standard library."
        : data.description,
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
  ]));

  await addCacheTag([blogTag, projectsTag, linksTag]);
  return Response.json(index, { headers: { "X-Robots-Tag": "noindex" } });
};
