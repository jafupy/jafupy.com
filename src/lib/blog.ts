import type { LiveDataEntry } from "astro";
import type { z } from "astro/zod";
import type { collections } from "$/live.config";

export type BlogPost = LiveDataEntry<z.infer<NonNullable<typeof collections.blog.schema>>>;

export function getPostSlug(post: BlogPost) {
  return post.data.slug;
}

export function getPostYear(post: BlogPost) {
  return post.data.date.getUTCFullYear().toString();
}

export function getPostHref(post: BlogPost) {
  return `/yap/${getPostYear(post)}/${getPostSlug(post)}/`;
}

export function sortPostsByDate(posts: BlogPost[]) {
  return posts.toSorted(
    (a, b) => b.data.date.valueOf() - a.data.date.valueOf(),
  );
}
