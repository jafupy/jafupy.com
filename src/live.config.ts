// The CMS schema importer recognizes the local name defineCollection.
import { defineLiveCollection as defineCollection } from "astro:content";
import { z } from "astro/zod";
import { cmsLoader } from "./lib/cms";

const blog = defineCollection({
  loader: cmsLoader,
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    description: z.string(),
    slug: z.string(),
  }),
});

const projects = defineCollection({
  loader: cmsLoader,
  schema: z.object({
    title: z.string(),
    description: z.string(),
    href: z.string().optional(),
    order: z.number().default(0),
    slug: z.string(),
  }),
});

export const collections = { blog, projects };
