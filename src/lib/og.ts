import { existsSync } from "node:fs";
import { join } from "node:path";

const staticImages: Record<string, string> = {
  "raycast-is-a-terminal": "/og/yap/2026/raycast-is-a-terminal.png",
};

export function postOgImage(year: string, slug: string) {
  if (staticImages[slug]) return staticImages[slug];
  const candidates = [
    `/og/yap/${year}/${slug}.png`,
    `/og/yap/2026/${slug}.png`,
  ];
  for (const href of candidates) {
    if (existsSync(join(process.cwd(), "public", href))) return href;
  }
  return `/og/v2/yap/${year}/${slug}.png`;
}
