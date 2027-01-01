import { addCacheTag } from "@vercel/functions";
import type { APIRoute } from "astro";
import { getLiveEntry } from "astro:content";
import sharp from "sharp";
import { getPostYear } from "$/lib/blog";
import { cmsSlug } from "$/lib/cms";
import { blogPostTag } from "$/lib/cms-cache";

function escapeXml(value: string) {
  return value.replace(/[&<>"']/g, (char) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[char] ?? char
  ));
}

function wrapTitle(title: string) {
  const words = title.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > 22 && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 4);
}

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

  const lines = wrapTitle(post.data.title);
  const text = lines.map((line, index) =>
    `<text x="80" y="${250 + index * 78}" fill="#f4f7fb" font-size="64" font-family="Georgia, serif">${escapeXml(line)}</text>`
  ).join("");
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#101820"/>
  <rect x="48" y="48" width="1104" height="534" fill="none" stroke="#a3e635" stroke-width="4"/>
  <text x="80" y="140" fill="#a3e635" font-size="28" font-family="ui-sans-serif, sans-serif">jafupy.com / yap</text>
  ${text}
  <text x="80" y="540" fill="#9fb0bd" font-size="28" font-family="ui-sans-serif, sans-serif">${escapeXml(post.data.description.slice(0, 70))}</text>
</svg>`;

  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return new Response(png, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=0, must-revalidate",
    },
  });
};
