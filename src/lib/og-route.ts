import { addCacheTag } from "@vercel/functions";
import type { APIRoute } from "astro";
import { getLiveEntry } from "astro:content";
import sharp from "sharp";
import { getPostYear } from "$/lib/blog";
import { cmsSlug } from "$/lib/cms";
import { blogPostTag } from "$/lib/cms-cache";
import { renderOgSvg } from "$/lib/og-image";

export const GET: APIRoute = async ({ params }) => {
  const year = params.year ?? "";
  const parsedSlug = cmsSlug.safeParse(params.slug);
  if (!/^\d{4}$/.test(year) || !parsedSlug.success) {
    return new Response(null, { status: 404 });
  }

  const { entry: post, error } = await getLiveEntry("blog", { slug: parsedSlug.data });
  if (error && error.name !== "LiveEntryNotFoundError") throw error;
  await addCacheTag(blogPostTag(parsedSlug.data));
  if (!post || getPostYear(post) !== year) {
    return new Response(null, { status: 404 });
  }

  const png = await sharp(Buffer.from(renderOgSvg(post.data.title, post.data.description))).png().toBuffer();
  return new Response(png, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=0, must-revalidate",
    },
  });
};
