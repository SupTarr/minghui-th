import { NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import {
  readSearchIndex,
  ARCHIVE_LIST_TAG,
  type Article,
} from "@/lib/gdrive";
import { DEFAULT_SEARCH_LIMIT, searchArticles } from "@/lib/search";

export const dynamic = "force-dynamic";

const MAX_QUERY_LENGTH = 200;
const MAX_LIMIT = 500;

// The archive-wide search index is one root-level file of lightweight metadata,
// so search reads it in O(1) and caches it under the shared archive-list tag
// (purged on sync/import/rebuild). See docs/adr/0002-root-search-index-on-drive.md.
const loadSearchIndexCached = unstable_cache(
  async (): Promise<Article[]> => {
    const entries = await readSearchIndex();
    return entries.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  },
  ["search-index"],
  { tags: [ARCHIVE_LIST_TAG], revalidate: 300 },
);

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const rawQuery = (searchParams.get("q") ?? "").trim();
    const query = rawQuery.slice(0, MAX_QUERY_LENGTH);

    if (!query) {
      return NextResponse.json({
        articles: [],
        total: 0,
        query: "",
        terms: [],
      });
    }

    const rawLimit = Number(searchParams.get("limit"));
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.floor(rawLimit), MAX_LIMIT)
        : DEFAULT_SEARCH_LIMIT;

    const index = await loadSearchIndexCached();
    const { articles, total, terms } = searchArticles(index, query, { limit });

    return NextResponse.json(
      {
        articles,
        total,
        query,
        terms,
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
        },
      },
    );
  } catch (error) {
    const err = error as Error;
    console.error("Error in GET /api/search:", err);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}
