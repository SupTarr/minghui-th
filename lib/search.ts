import type { Article } from "./gdrive";
import { getArticleSource } from "./apiValidation";

export const DEFAULT_SEARCH_LIMIT = 200;

/**
 * Splits a user search query into unique, lowercased whitespace-delimited terms.
 */
export function parseSearchTerms(query: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of query.trim().toLowerCase().split(/\s+/)) {
    if (raw && !seen.has(raw)) {
      seen.add(raw);
      terms.push(raw);
    }
  }
  return terms;
}

export interface SearchResult {
  articles: Article[];
  total: number;
  terms: string[];
}

/**
 * Filters and ranks catalog articles by multi-term AND substring match
 * (case-insensitive) across titles, category, subcategory, and upstream source.
 *
 * Ranking: title matches score higher than metadata-only matches, with a bonus
 * when the full query appears verbatim in a title. Ties break by newest
 * Publish Date first.
 */
export function searchArticles(
  articles: Article[],
  query: string,
  options?: { limit?: number },
): SearchResult {
  const normalizedQuery = query.trim().toLowerCase();
  const terms = parseSearchTerms(normalizedQuery);
  if (terms.length === 0) {
    return { articles: [], total: 0, terms: [] };
  }

  const scored: Array<{ article: Article; score: number }> = [];

  for (const article of articles) {
    const titleTh = (article.title_th ?? "").toLowerCase();
    const titleEn = (article.title_en ?? "").toLowerCase();
    const category = (article.category ?? "").toLowerCase();
    const subcategory = (article.subcategory ?? "").toLowerCase();
    const source = getArticleSource(article.url) ?? "";

    let score = 0;
    let allMatched = true;

    for (const term of terms) {
      const inTitle = titleTh.includes(term) || titleEn.includes(term);
      if (inTitle) {
        score += 2;
      } else if (
        category.includes(term) ||
        subcategory.includes(term) ||
        source.includes(term)
      ) {
        score += 1;
      } else {
        allMatched = false;
        break;
      }
    }

    if (!allMatched) continue;

    // Prefer articles where the full query appears verbatim in either title.
    if (
      terms.length > 1 &&
      (titleTh.includes(normalizedQuery) || titleEn.includes(normalizedQuery))
    ) {
      score += 1;
    }

    scored.push({ article, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.article.date ?? "").localeCompare(a.article.date ?? "");
  });

  const limit = options?.limit ?? DEFAULT_SEARCH_LIMIT;
  return {
    articles: scored.slice(0, limit).map((s) => s.article),
    total: scored.length,
    terms,
  };
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Splits `text` into plain and matched segments for safe React highlighting
 * without dangerouslySetInnerHTML. Longer terms take precedence on overlap.
 */
export function splitHighlightSegments(
  text: string,
  terms: string[],
): HighlightSegment[] {
  if (!text) return [];
  const cleaned = terms
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .sort((a, b) => b.length - a.length);

  if (cleaned.length === 0) {
    return [{ text, match: false }];
  }

  const pattern = new RegExp(`(${cleaned.map(escapeRegExp).join("|")})`, "gi");
  const segments: HighlightSegment[] = [];
  let lastIndex = 0;

  for (const m of text.matchAll(pattern)) {
    const start = m.index ?? 0;
    const matchedText = m[0];
    if (!matchedText) continue;
    if (start > lastIndex) {
      segments.push({ text: text.slice(lastIndex, start), match: false });
    }
    segments.push({ text: matchedText, match: true });
    lastIndex = start + matchedText.length;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), match: false });
  }

  return segments.length > 0 ? segments : [{ text, match: false }];
}
