import type { APIRoute } from "astro";
import { searchIndex, tokenize, type SearchIndex } from "$/lib/search";
import { maxQueryLength } from "$/lib/search-results";

const headers = { "Cache-Control": "no-store" };

export const GET: APIRoute = async ({ request, url }) => {
  const query = (url.searchParams.get("q") ?? "").slice(0, maxQueryLength);
  const words = tokenize(query);
  const browse = !url.searchParams.has("q");
  if (!browse && !words.length) return Response.json([], { headers });

  try {
    // The fixed URL lets every query reuse the same Vercel ISR entry.
    const cookie = request.headers.get("cookie");
    const response = await fetch(new URL("/api/search-index.json", url.origin), {
      headers: cookie ? { cookie } : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Search index returned HTTP ${response.status}.`);
    const index: SearchIndex = await response.json();
    if (browse) {
      const destinations = new Set<string>();
      const documents = index.documents.filter(({ kind, href }) => {
        if (kind === "Project") return false;
        const destination = `${kind}:${href}`;
        if (destinations.has(destination)) return false;
        destinations.add(destination);
        return true;
      });
      return Response.json(documents, { headers });
    }
    return Response.json(searchIndex(index, words, /[\p{L}\p{N}\p{M}]$/u.test(query)), { headers });
  } catch (error) {
    console.error("Could not load search index.", error);
    return Response.json({ error: "Search is unavailable." }, { headers, status: 503 });
  }
};
