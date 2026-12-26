import { defineLiveCollection } from "astro:content";
import { z } from "astro/zod";
import { cmsLoader } from "./lib/cms";

const blog = defineLiveCollection({
  loader: cmsLoader,
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    description: z.string(),
    slug: z.string(),
    body: z.string().optional(),
  }),
});

const projects = defineLiveCollection({
  loader: cmsLoader,
  schema: z.object({
    title: z.string(),
    description: z.string(),
    href: z.string().optional(),
    order: z.number().default(0),
    slug: z.string().optional(),
  }),
});

const links = defineLiveCollection({
  loader: cmsLoader,
  schema: z.object({
    title: z.string().optional(),
    href: z.url(),
    keywords: z.array(z.string()).optional(),
  }),
});

export const collections = { blog, projects, links };
