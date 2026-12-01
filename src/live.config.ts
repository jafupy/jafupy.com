// The CMS schema importer recognizes the local name defineCollection.
import { defineLiveCollection as defineCollection } from "astro:content";
import { z } from "astro/zod";
import { cmsLoader } from "./lib/cms";

export const blogSchema = z.object({
  title: z.string(),
  date: z.coerce.date(),
  description: z.string(),
  slug: z.string(),
});

const blog = defineCollection({
  loader: cmsLoader,
  schema: blogSchema,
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

const links = defineCollection({
  loader: cmsLoader,
  schema: z.object({
    title: z.string().optional(),
    href: z.url(),
    keywords: z.array(z.string()).optional(),
  }),
});

export const collections = { blog, projects, links };
