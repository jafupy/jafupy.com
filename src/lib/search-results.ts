export const maxQueryLength = 160;

export interface SearchResult {
  id: string;
  title: string;
  href: string;
  kind: "Page" | "Post" | "Project" | "Link";
  description?: string;
}

export const searchPages: SearchResult[] = [
  { id: "home", title: "Home", href: "/", kind: "Page" },
  { id: "yap", title: "Yap", href: "/yap/", kind: "Page" },
  { id: "cv", title: "CV / Résumé", href: "/cv", kind: "Page" },
  { id: "tally", title: "Tally", href: "/tally", kind: "Page" },
  { id: "pong", title: "Pong", href: "/tty/pong/", kind: "Page" },
  { id: "snake", title: "Snake", href: "/tty/snake/", kind: "Page" },
];

export function destinationKey(href: string) {
  try {
    const url = new URL(href, "https://jafupy.com");
    if (url.origin !== "https://jafupy.com") return href;
    const path = url.pathname.replace(/\/+$/, "") || "/";
    return `${path}${url.search}${url.hash}`;
  } catch {
    return href.replace(/\/+$/, "") || href;
  }
}

export function dedupeSearchResults<T extends { href: string; kind: string }>(documents: T[]) {
  const rank = (kind: string) => kind === "Post" ? 0 : kind === "Page" ? 1 : kind === "Project" ? 2 : 3;
  const chosen = new Map<string, T>();
  for (const document of documents) {
    const key = destinationKey(document.href);
    const previous = chosen.get(key);
    if (!previous || rank(document.kind) < rank(previous.kind)) chosen.set(key, document);
  }
  return documents.filter((document) => chosen.get(destinationKey(document.href)) === document);
}
