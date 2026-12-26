import { timingSafeEqual } from "node:crypto";
import { dangerouslyDeleteByTag } from "@vercel/functions";
import { CMS_WEBHOOK_SECRET } from "astro:env/server";
import type { APIRoute } from "astro";
import { z } from "astro/zod";
import { cmsId, cmsSlug } from "$/lib/cms";
import { blogPostTag, blogTag, linksTag, projectsTag } from "$/lib/cms-cache";

const publication = z.object({ fields: z.record(z.string(), z.unknown()) }).nullable();
const webhook = z.object({
  event: z.literal("content.changed"),
  collection: z.string(),
  changes: z.array(z.object({
    id: cmsId,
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
      for (const publication of [before, after]) {
        const slug = cmsSlug.safeParse(publication?.fields.slug);
        if (slug.success) tags.add(blogPostTag(slug.data));
      }
    }
  }

  if (tags.size) await dangerouslyDeleteByTag([...tags]);
  return new Response(null, { status: 204 });
};
