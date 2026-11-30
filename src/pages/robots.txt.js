export const prerender = true;

export const GET = ({ site, url }) => {
  const origin = (site ?? new URL(url.origin)).toString().replace(/\/$/, "");

  return new Response(
    [
      "User-agent: *",
      "Allow: /",
      "",
      `Sitemap: ${origin}/sitemap-index.xml`,
    ].join("\n"),
    {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
      },
    },
  );
};
