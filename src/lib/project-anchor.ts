import { slug } from "github-slugger";

const existingAnchors = new Map([
  ["885a84ba-7817-436c-aadc-b4be62ce9516", "cms"],
  ["1099b62e-b325-4b94-95a8-289cb7aff17a", "tally"],
  ["b189125f-3e41-4b63-9cd0-68a19d997113", "snake"],
]);

export function projectAnchor({ id, data }: { id: string; data: { slug?: string; title: string } }) {
  return data.slug || existingAnchors.get(id) || slug(data.title) || id;
}
