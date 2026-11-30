import { CMS_URL } from "astro:env/server";
import type { LiveLoader } from "astro/loaders";
import { z } from "astro/zod";
import GithubSlugger from "github-slugger";
import MarkdownIt from "markdown-it";

export const cmsSlug = z.string().regex(/^[A-Za-z0-9._~-]{1,100}$/)
  .refine((slug) => slug !== "." && slug !== "..");

const publishedEntry = z.object({
  id: z.string(),
  slug: cmsSlug,
  title: z.string(),
  body: z.string(),
  frontmatter: z.record(z.string(), z.unknown()),
});
const publishedEntries = z.array(publishedEntry);
type PublishedEntry = z.infer<typeof publishedEntry>;
type EntryFilter = { id: string } | { slug: string };

const markdown = new MarkdownIt();
markdown.core.ruler.push("heading_ids", ({ tokens }) => {
  const slugger = new GithubSlugger();
  for (const [index, token] of tokens.entries()) {
    if (token.type !== "heading_open") continue;
    const text = tokens[index + 1]?.children
      ?.map((child) => child.content).join("") ?? "";
    token.attrSet("id", slugger.slug(text));
  }
});

export function contentEntry({ id, slug, title, frontmatter }: PublishedEntry) {
  return { id, data: { ...frontmatter, title, slug } };
}

async function fetchPublished(collection: string, key?: string) {
  if (!CMS_URL) throw new Error("Set CMS_URL to the CMS origin.");
  const path = key === undefined ? collection : `${collection}/${encodeURIComponent(key)}`;
  return fetch(new URL(`/api/content/${path}`, CMS_URL), {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
}

export async function loadPublishedCollection(collection: string) {
  const response = await fetchPublished(collection);
  if (!response.ok) throw new Error(`CMS collection "${collection}" returned HTTP ${response.status}.`);
  return publishedEntries.parse(await response.json());
}

export const cmsLoader: LiveLoader<Record<string, unknown>, EntryFilter> = {
  name: "cms",
  async loadCollection({ collection }) {
    const entries = await loadPublishedCollection(collection);
    return { entries: entries.map(contentEntry) };
  },
  async loadEntry({ collection, filter }) {
    const key = "id" in filter ? filter.id : filter.slug;
    if (!cmsSlug.safeParse(key).success) return;

    const response = await fetchPublished(collection, key);
    if (response.status === 404) return;
    if (!response.ok) throw new Error(`CMS entry in "${collection}" returned HTTP ${response.status}.`);

    let entry = publishedEntry.parse(await response.json());
    if ("id" in filter) {
      if (entry.id !== key) return;
    } else if (entry.slug !== key) {
      // The CMS checks UUIDs before slugs. Resolve a collision by slug.
      const match = (await loadPublishedCollection(collection)).find((entry) => entry.slug === key);
      if (!match) return;
      entry = match;
    }

    return { ...contentEntry(entry), rendered: { html: markdown.render(entry.body) } };
  },
};
