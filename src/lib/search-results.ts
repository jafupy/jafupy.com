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
