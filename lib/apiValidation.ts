// Pure, unit-testable guards/parsers for untrusted inputs at the API boundary.
// Extracted from the route handlers so the security-relevant checks — the SSRF
// host allowlist, stored-field shapes, and Gemini-response parsing — can be
// tested directly (the handlers themselves sit behind auth + network calls).

/** Supported upstream article sources. */
export type ArticleSource = "minghui" | "pureinsight";

/** The Minghui host /api/scrape hardcodes and /api/translate allows. */
export const ALLOWED_ARTICLE_HOST = "en.minghui.org";

/** Hosts /api/translate may fetch (SSRF allowlist). */
export const ALLOWED_ARTICLE_HOSTS = new Set<string>([
  "en.minghui.org",
  "pureinsight.org",
  "www.pureinsight.org",
]);

/** Registrable sites allowed as final redirect targets after fetch(). */
const ALLOWED_ARTICLE_SITES = ["minghui.org", "pureinsight.org"] as const;

function isHostOnSite(hostname: string, site: string): boolean {
  return hostname === site || hostname.endsWith(`.${site}`);
}

/**
 * Derive the upstream {@link ArticleSource} from an article's URL.
 * Returns null for unsupported or malformed URLs.
 */
export function getArticleSource(url: unknown): ArticleSource | null {
  if (typeof url !== "string" || url.length === 0) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (isHostOnSite(parsed.hostname, "pureinsight.org")) return "pureinsight";
  if (isHostOnSite(parsed.hostname, "minghui.org")) return "minghui";
  return null;
}

/** Human-readable source label for UI links (defaults to Minghui.org). */
export function getArticleSourceLabel(url: unknown): string {
  return getArticleSource(url) === "pureinsight"
    ? "PureInsight.org"
    : "Minghui.org";
}

/**
 * True iff `url` is a well-formed https URL on one of the allowed upstream hosts
 * ({@link ALLOWED_ARTICLE_HOSTS}). Blocks SSRF to internal / cloud-metadata hosts.
 */
export function isAllowedArticleUrl(url: unknown): boolean {
  if (typeof url !== "string" || url.length === 0) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" && ALLOWED_ARTICLE_HOSTS.has(parsed.hostname)
  );
}

/**
 * True iff `url` is an https URL anywhere on a supported upstream site
 * (minghui.org or pureinsight.org, exact domain or any subdomain). Validates
 * the FINAL URL after `fetch` follows redirects.
 */
export function isAllowedArticleSiteUrl(url: unknown): boolean {
  if (typeof url !== "string" || url.length === 0) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    ALLOWED_ARTICLE_SITES.some((site) => isHostOnSite(parsed.hostname, site))
  );
}

/**
 * Client-side and boundary shape check for manual URL imports:
 * - Minghui: https://en.minghui.org/.../<digits>.html
 * - PureInsight: https://(www.)?pureinsight.org/article/<slug> or /node/<digits>
 */
export function isImportableArticleUrl(url: unknown): boolean {
  if (!isAllowedArticleUrl(url)) return false;
  const parsed = new URL(url as string);
  const source = getArticleSource(url);
  if (source === "minghui") {
    return /\/\d+\.html$/i.test(parsed.pathname);
  }
  if (source === "pureinsight") {
    return /^\/(?:article\/[^/]+|node\/\d+)\/?$/i.test(parsed.pathname);
  }
  return false;
}

/**
 * True iff `id` is a safe Drive article filename stem:
 * - Minghui: `<digits>` (e.g. `234818`)
 * - PureInsight: `pi-<digits>` (e.g. `pi-7823`)
 */
export function isValidArticleId(id: unknown): boolean {
  return typeof id === "string" && /^(?:pi-)?\d+$/.test(id);
}

/** The registrable minghui.org site — any subdomain — for redirect-target checks. */
const ALLOWED_ARTICLE_SITE = "minghui.org";

/**
 * True iff `url` is an https URL anywhere on the minghui.org site (the exact
 * registrable domain or any subdomain). Looser than {@link isAllowedArticleUrl}
 * by design: it validates the FINAL url after `fetch` follows redirects, so a
 * same-site canonicalization (http→https, or en.→www.) passes while an off-site
 * hop — to an internal/cloud-metadata host or another domain — is rejected.
 */
export function isMinghuiSiteUrl(url: unknown): boolean {
  if (typeof url !== "string" || url.length === 0) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    isHostOnSite(parsed.hostname, ALLOWED_ARTICLE_SITE)
  );
}

/** Stored-article date must be exactly YYYY-MM-DD — it becomes a Drive folder name. */
export function isValidArticleDate(date: unknown): boolean {
  return typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date);
}

/** Reject non-http(s) urls (e.g. javascript:) before storing / rendering as an href. */
export function isHttpUrl(url: unknown): boolean {
  return typeof url === "string" && /^https?:\/\//.test(url);
}

/**
 * Clean Gemini's plain-text (markdown) translation reply.
 * The translate route asks for the Thai markdown DIRECTLY — not JSON — because
 * JSON mode's constrained decoding makes the model close the object early and
 * truncate long bodies (finishReason STOP after one block). The model returns the
 * body verbatim, but can occasionally wrap it in a ```markdown … ``` fence or pad
 * it with surrounding whitespace. Strip a single fence ONLY when it brackets the
 * whole reply (so an inner code block is left intact) and trim. Throws (caught by
 * the route's try/catch) on an empty reply.
 */
export function cleanTranslationText(raw: string): string {
  let text = (raw ?? "").trim();
  const wrapped = text.match(/^```[a-zA-Z]*\s*\n([\s\S]*?)\n?```$/);
  if (wrapped) text = wrapped[1].trim();
  if (!text) {
    throw new Error("Gemini API returned an empty translation.");
  }
  return text;
}

/**
 * Clean Gemini's plain-text TITLE reply. A title is a single line, but despite
 * the prompt's "no quotes / no preamble" instruction the model often wraps a
 * title in quotation marks — and nothing downstream would strip them, so the
 * stored title_th could ship as `"ความเมตตา"`. Reuses {@link cleanTranslationText}
 * (trim, unwrap a stray ``` fence, reject empty), collapses any stray newline to
 * a space, then peels surrounding straight/curly quote pairs. Throws on empty.
 */
export function cleanTitleText(raw: string): string {
  let text = cleanTranslationText(raw).replace(/\s+/g, " ").trim();
  const quotePairs: [string, string][] = [
    ['"', '"'],
    ["'", "'"],
    ["“", "”"], // “ ”
    ["‘", "’"], // ‘ ’
  ];
  for (let peeled = true; peeled;) {
    peeled = false;
    for (const [open, close] of quotePairs) {
      if (text.length >= 2 && text.startsWith(open) && text.endsWith(close)) {
        text = text.slice(open.length, text.length - close.length).trim();
        peeled = true;
      }
    }
  }
  if (!text) {
    throw new Error("Gemini API returned an empty title translation.");
  }
  return text;
}

/**
 * Restores image URLs in `content_th` from `content_en` if the number of image tags match 1:1.
 * LLMs (such as Gemini) can occasionally alter hex hashes or characters in long image URLs
 * during translation. When the count of markdown image tags matches between EN and TH,
 * this function preserves Gemini's translated image captions `![caption]` while keeping
 * the exact image URLs from `content_en`.
 */
export function restoreImageUrls(content_en: string, content_th: string): string {
  if (!content_en || !content_th) return content_th;
  const imgRegex = /!\[(.*?)\]\((.*?)\)/g;
  const enUrls = [...content_en.matchAll(imgRegex)].map((m) => m[2]);
  const thMatches = [...content_th.matchAll(imgRegex)];

  if (enUrls.length > 0 && enUrls.length === thMatches.length) {
    let index = 0;
    return content_th.replace(imgRegex, (match, caption) => {
      const url = enUrls[index++];
      return `![${caption}](${url})`;
    });
  }
  return content_th;
}

