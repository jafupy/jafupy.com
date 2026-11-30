export const homeTag = "cms:home";
export const blogIndexTag = "cms:blog:index";

export function blogPostTag(slug: string) {
  return `cms:blog:post:${slug}`;
}
