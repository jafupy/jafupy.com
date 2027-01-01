import type { APIRoute } from "astro";
import { CMS_URL } from "astro:env/server";
import sharp from "sharp";
import { cmsId } from "$/lib/cms";

const filenamePattern = /^[A-Za-z0-9._~-]{1,180}$/;
const maxWidth = 1600;

export const GET: APIRoute = async ({ params, url }) => {
  const id = cmsId.safeParse(params.id);
  const name = params.name ?? "";
  if (!id.success || !filenamePattern.test(name) || name === "." || name === "..") {
    return new Response(null, { status: 404 });
  }
  if (!CMS_URL) return new Response("CMS is not configured.", { status: 503 });

  const asset = new URL(
    `/api/assets/${encodeURIComponent(id.data)}/${encodeURIComponent(name)}`,
    CMS_URL,
  );
  const upstream = await fetch(asset, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!upstream.ok) {
    return new Response(null, {
      status: upstream.status === 404 ? 404 : 502,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const type = upstream.headers.get("content-type") ?? "";
  if (!type.startsWith("image/")) {
    return new Response(null, { status: 415, headers: { "Cache-Control": "no-store" } });
  }

  const requested = Number(url.searchParams.get("w") ?? "1200");
  const width = Number.isFinite(requested)
    ? Math.min(maxWidth, Math.max(320, Math.round(requested)))
    : 1200;

  const input = Buffer.from(await upstream.arrayBuffer());
  const animated = ((await sharp(input, { failOn: "none" }).metadata()).pages ?? 1) > 1;
  const image = sharp(input, { failOn: "none", animated });
  const meta = await image.metadata();
  const output = await (animated ? image : image.rotate())
    .resize({
      width: Math.min(width, meta.width ?? width),
      withoutEnlargement: true,
    })
    .webp({ quality: 78 })
    .toBuffer();

  return new Response(output, {
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
};
