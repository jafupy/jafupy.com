export const blogTag = "cms:blog";
export const projectsTag = "cms:projects";
export const linksTag = "cms:links";

export function blogPostTag(slug: string) {
  return `${blogTag}:${slug}`;
}
