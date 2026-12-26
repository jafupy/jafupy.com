export const blogTag = "cms:blog";
export const projectsTag = "cms:projects";
export const linksTag = "cms:links";

export function blogPostTag(id: string) {
  return `${blogTag}:${id}`;
}
