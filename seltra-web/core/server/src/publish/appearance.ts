/**
 * What a visitor, a search engine and a link preview will see for a published app, read from the app's own
 * index.html: title, description, social card (Open Graph) and the icon. No model, no network: the HTML is read
 * from the workspace and only a few well-known tags are looked at.
 */
export type SiteAppearance = {
  title: string;
  description: string;
  siteName: string;
  /** Absolute URL, or a path inside the app (the dashboard resolves it against the published address). */
  image: string;
  icon: string;
};

const decode = (value: string): string =>
  value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

function attr(tag: string, name: string): string {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i"));
  return decode(match?.[2] ?? match?.[3] ?? "");
}

function metaContent(html: string, key: string): string {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = (attr(tag, "name") || attr(tag, "property")).toLowerCase();
    if (name === key) return attr(tag, "content");
  }
  return "";
}

export function parseAppearance(html: string): SiteAppearance {
  const head = html.slice(0, 32_768);
  const title = decode(head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  let icon = "";
  for (const tag of head.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = attr(tag, "rel").toLowerCase();
    if (/(^|\s)icon($|\s)/.test(rel) && !icon) icon = attr(tag, "href");
  }
  return {
    title: metaContent(head, "og:title") || title,
    description: metaContent(head, "og:description") || metaContent(head, "description"),
    siteName: metaContent(head, "og:site_name"),
    image: metaContent(head, "og:image") || metaContent(head, "twitter:image"),
    icon,
  };
}
