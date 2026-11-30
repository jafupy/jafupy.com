import { timingSafeEqual } from "node:crypto";
import { dangerouslyDeleteByTag } from "@vercel/functions";
import { CMS_WEBHOOK_SECRET } from "astro:env/server";
import type { APIRoute } from "astro";
import { z } from "astro/zod";
import { cmsSlug } from "$/lib/cms";
import { blogPostTag, blogTag, linksTag, projectsTag } from "$/lib/cms-cache";

const publication = z.object({ slug: cmsSlug }).nullable();
const webhook = z.object({
  event: z.literal("content.changed"),
  collection: z.string(),
  changes: z.array(z.object({
    id: z.string(),
    before: publication,
    after: publication,
  })),
});

export const POST: APIRoute = async ({ request }) => {
  if (!CMS_WEBHOOK_SECRET) {
    return new Response("Webhook is not configured", { status: 503 });
  }

  const expected = Buffer.from(`Bearer ${CMS_WEBHOOK_SECRET}`);
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const payload = webhook.safeParse(await request.json().catch(() => null));
  if (!payload.success) return new Response("Invalid CMS webhook", { status: 400 });

  const { collection, changes } = payload.data;
  const tags = new Set<string>();
  if (changes.length && collection === "projects") {
    tags.add(projectsTag);
  }
  if (changes.length && collection === "links") {
    tags.add(linksTag);
  }
  if (changes.length && collection === "blog") {
    tags.add(blogTag);
    for (const { before, after } of changes) {
      if (before) tags.add(blogPostTag(before.slug));
      if (after) tags.add(blogPostTag(after.slug));
    }
  }

  if (tags.size) await dangerouslyDeleteByTag([...tags]);
  return new Response(null, { status: 204 });
};
