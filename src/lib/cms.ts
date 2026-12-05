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
  fields: z.record(z.string(), z.unknown()),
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

function contentEntry({ id, slug, fields }: PublishedEntry) {
  return { id, data: { ...fields, slug } };
}

async function fetchPublished(collection: string, filter?: EntryFilter) {
  if (!CMS_URL) throw new Error("Set CMS_URL to the CMS origin.");
  const url = new URL(`/api/content/${encodeURIComponent(collection)}`, CMS_URL);
  if (filter && "id" in filter) url.pathname += `/${encodeURIComponent(filter.id)}`;
  if (filter && "slug" in filter) url.searchParams.set("slug", `eq.${filter.slug}`);
  return fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
}

async function loadPublishedCollection(collection: string, slug?: string) {
  const response = await fetchPublished(collection, slug === undefined ? undefined : { slug });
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
    let entry: PublishedEntry | undefined;
    if ("id" in filter) {
      if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(filter.id)) return;
      const response = await fetchPublished(collection, filter);
      if (response.status === 404) return;
      if (!response.ok) throw new Error(`CMS entry in "${collection}" returned HTTP ${response.status}.`);
      entry = publishedEntry.parse(await response.json());
      if (entry.id.toLowerCase() !== filter.id.toLowerCase()) return;
    } else {
      if (!cmsSlug.safeParse(filter.slug).success) return;
      const entries = await loadPublishedCollection(collection, filter.slug);
      entry = entries.find(({ slug }) => slug === filter.slug);
      if (!entry) {
        // A collection can use a field other than slug for its published URL.
        entry = (await loadPublishedCollection(collection)).find(({ slug }) => slug === filter.slug);
      }
      if (!entry) return;
    }

    const { body } = entry.fields;
    return {
      ...contentEntry(entry),
      rendered: { html: markdown.render(typeof body === "string" ? body : "") },
    };
  },
};
