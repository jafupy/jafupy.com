import GithubSlugger from "github-slugger";
import MarkdownIt from "markdown-it";

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
  "youtu.be",
  "www.youtu.be",
]);

const CMS_ASSET =
  /^https:\/\/cms\.jafupy\.com\/api\/assets\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/([^/?#]+)$/i;

const IMAGE_ALTS: Record<string, string> = {
  "SCR-20261204-ukcf.png": "The CMS editor",
  "fb1.jpg": "Charlie Day pointing at a wall of papers linked with red string",
};

const CONTENT_FIXES: Array<[string, string]> = [
  ["(/writing/2025/predictions-for-2026)", "(/yap/2025/predictions-for-2026/)"],
  ["(/writing/2025/predictions-for-2026/)", "(/yap/2025/predictions-for-2026/)"],
  ["GPT-6 is a massive leap forward to the 2026 list.", "GPT-6 is a massive leap forward."],
  ["I asked 5 LLMs", "I asked 4 LLMs"],
  ["an result", "a result"],
  ["it it said yes", "it said yes"],
  ["360ºF", "360°F"],
];

const markdown = new MarkdownIt();
markdown.core.ruler.push("heading_ids", ({ tokens }) => {
  const slugger = new GithubSlugger();
  for (const [index, token] of tokens.entries()) {
    if (token.type !== "heading_open") continue;
    const text = tokens[index + 1]?.children
      ?.map((child) => child.content).join("") ?? "";
    token.attrSet("id", slugger.slug(text));
  }
});

const defaultImage = markdown.renderer.rules.image;
markdown.renderer.rules.image = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  const src = token.attrGet("src") ?? "";
  const rewritten = rewriteCmsImage(src);
  if (rewritten) token.attrSet("src", rewritten.src);
  const filename = rewritten?.filename ?? src.split("/").pop() ?? "";
  const alt = token.content || token.attrGet("alt") || "";
  if (!alt || alt === filename || IMAGE_ALTS[filename]) {
    const nextAlt = IMAGE_ALTS[filename] ?? alt;
    if (nextAlt) {
      token.attrSet("alt", nextAlt);
      token.content = nextAlt;
      if (token.children?.length === 1) token.children[0].content = nextAlt;
    }
  }
  token.attrSet("loading", "lazy");
  token.attrSet("decoding", "async");
  return defaultImage
    ? defaultImage(tokens, idx, options, env, self)
    : self.renderToken(tokens, idx, options);
};

export function youtubeIdFromUrl(raw: string): string | undefined {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return;
  if (!YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) return;
  const host = url.hostname.toLowerCase();
  let id: string | undefined;
  if (host === "youtu.be" || host === "www.youtu.be") {
    id = url.pathname.split("/").filter(Boolean)[0];
  } else if (url.pathname.startsWith("/embed/") || url.pathname.startsWith("/shorts/")) {
    id = url.pathname.split("/").filter(Boolean)[1];
  } else {
    id = url.searchParams.get("v") ?? undefined;
  }
  return id && YOUTUBE_ID.test(id) ? id : undefined;
}

export function youtubeEmbed(id: string, title = "YouTube video") {
  const safeTitle = title.replace(/[&<>"']/g, (char) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char] ?? char
  ));
  return (
    `<div class="youtube-embed">` +
    `<iframe src="https://www.youtube-nocookie.com/embed/${id}" title="${safeTitle}" ` +
    `loading="lazy" referrerpolicy="strict-origin-when-cross-origin" ` +
    `allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" ` +
    `allowfullscreen></iframe></div>`
  );
}

function rewriteCmsImage(src: string) {
  const match = CMS_ASSET.exec(src);
  if (!match) return;
  const [, id, filename] = match;
  if (!filename || filename.includes("..")) return;
  return {
    filename,
    src: `/api/cms-image/${id}/${encodeURIComponent(filename)}`,
  };
}

function applyContentFixes(text: string) {
  let next = text;
  for (const [from, to] of CONTENT_FIXES) next = next.replaceAll(from, to);
  return next;
}

function mapOutsideCode(source: string, map: (text: string) => string) {
  const parts: string[] = [];
  const fence = /```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`/g;
  let last = 0;
  for (const match of source.matchAll(fence)) {
    const index = match.index ?? 0;
    parts.push(map(source.slice(last, index)));
    parts.push(match[0]);
    last = index + match[0].length;
  }
  parts.push(map(source.slice(last)));
  return parts.join("");
}

function replaceYoutube(text: string, embeds: string[]) {
  const stash = (id: string, title?: string) => {
    const token = `YOUTUBEEMBEDTOKEN${embeds.length}END`;
    embeds.push(youtubeEmbed(id, title));
    return `\n\n${token}\n\n`;
  };

  let next = text.replace(
    /<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>\s*<\/iframe>/gi,
    (full, src: string) => {
      const id = youtubeIdFromUrl(src);
      return id ? stash(id) : full;
    },
  );

  next = next.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    (full, label: string, href: string) => {
      const id = youtubeIdFromUrl(href);
      return id ? stash(id, label) : full;
    },
  );

  next = next.replace(
    /(^|[\s(])((?:https?:\/\/)(?:www\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)\/[^\s<]+)/gi,
    (full, prefix: string, href: string) => {
      const id = youtubeIdFromUrl(href.replace(/[),.;]+$/, ""));
      return id ? `${prefix}${stash(id)}` : full;
    },
  );

  return next;
}

export function renderMarkdown(source: string) {
  const embeds: string[] = [];
  const prepared = mapOutsideCode(source, (text) =>
    replaceYoutube(applyContentFixes(text), embeds)
  );
  let html = markdown.render(prepared);
  for (const [index, embed] of embeds.entries()) {
    const token = `YOUTUBEEMBEDTOKEN${index}END`;
    html = html.replaceAll(`<p>${token}</p>\n`, `${embed}\n`);
    html = html.replaceAll(token, embed);
  }
  return html;
}
