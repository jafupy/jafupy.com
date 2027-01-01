import { readFileSync } from "node:fs";
import { join } from "node:path";
import opentype from "opentype.js";

const titleSize = 64;
const labelSize = 28;
const maxTextWidth = 1040;

function fontCandidates(name: string) {
  return [
    join(process.cwd(), "src/og/fonts", name),
    join(process.cwd(), "og/fonts", name),
    join(process.cwd(), "fonts", name),
  ];
}

function loadFont(name: string) {
  for (const path of fontCandidates(name)) {
    try {
      return opentype.parse(readFileSync(path));
    } catch {
      // Try the next bundled location used by local preview or the Vercel function.
    }
  }
  throw new Error(`OG font ${name} is missing from the server bundle.`);
}

const titleFont = loadFont("Brygada1918-SemiBold.ttf");
const labelFont = loadFont("BricolageGrotesque-Medium.ttf");

function textWidth(font: opentype.Font, text: string, size: number) {
  return font.getAdvanceWidth(text, size);
}

function wrapText(font: opentype.Font, text: string, size: number, maxWidth: number, maxLines: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (current && textWidth(font, next, size) > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function textPath(font: opentype.Font, text: string, x: number, y: number, size: number, fill: string) {
  const path = font.getPath(text, x, y, size);
  return `<path d="${path.toPathData(2)}" fill="${fill}"/>`;
}

export function renderOgSvg(title: string, description: string) {
  const titleLines = wrapText(titleFont, title, titleSize, maxTextWidth, 4);
  const descriptionLine = wrapText(labelFont, description, labelSize, maxTextWidth, 1)[0] ?? "";
  const titlePaths = titleLines.map((line, index) =>
    textPath(titleFont, line, 80, 250 + index * 78, titleSize, "#f4f7fb")
  ).join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#101820"/>
  <rect x="48" y="48" width="1104" height="534" fill="none" stroke="#a3e635" stroke-width="4"/>
  ${textPath(labelFont, "jafupy.com / yap", 80, 140, labelSize, "#a3e635")}
  ${titlePaths}
  ${textPath(labelFont, descriptionLine, 80, 540, labelSize, "#9fb0bd")}
</svg>`;
}
