import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import {
  listDateFolders,
  readDayIndex,
  writeSearchIndex,
  ARCHIVE_LIST_TAG,
  type Article,
} from "@/lib/gdrive";
import { authorize } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const CONCURRENCY = 8;

/**
 * Admin-only authoritative rebuild of `/search-index.json` from every
 * `/{YYYY-MM-DD}/index.json` folder in Google Drive. Reads only lightweight
 * day indexes (never full article bodies), so it completes quickly even across
 * hundreds of days.
 */
export async function POST(req: Request) {
  try {
    const auth = await authorize(req);
    if (!auth.authorized) {
      return NextResponse.json(
        { error: "Unauthorized", reason: auth.reason },
        { status: auth.status },
      );
    }

    const dates = await listDateFolders();
    const byUrl = new Map<string, Article>();
    const failedDays: string[] = [];

    for (let i = 0; i < dates.length; i += CONCURRENCY) {
      const batch = dates.slice(i, i + CONCURRENCY);
      const results = await Promise.all(
        batch.map(async (date) => {
          try {
            const entries = await readDayIndex(date);
            return { date, entries, ok: true as const };
          } catch (e) {
            console.error(
              `Failed reading day index ${date} during search rebuild:`,
              e,
            );
            return { date, entries: [] as Article[], ok: false as const };
          }
        }),
      );

      for (const r of results) {
        if (!r.ok) {
          failedDays.push(r.date);
          continue;
        }
        for (const entry of r.entries) {
          if (entry?.url) byUrl.set(entry.url, entry);
        }
      }
    }

    // Refuse to overwrite the search index with a partial scan if every day
    // failed (still write when partial days succeeded only if zero failed,
    // matching revalidate's authoritative-overwrite discipline).
    if (failedDays.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: `Skipped search index overwrite because ${failedDays.length} day(s) failed to load`,
          daysScanned: dates.length,
          failedDays,
        },
        { status: 500 },
      );
    }

    const entries = Array.from(byUrl.values()).sort((a, b) =>
      (b.date ?? "").localeCompare(a.date ?? ""),
    );

    await writeSearchIndex(entries);
    revalidateTag(ARCHIVE_LIST_TAG, { expire: 0 });

    return NextResponse.json({
      success: true,
      daysScanned: dates.length,
      totalArticles: entries.length,
    });
  } catch (error) {
    const err = error as Error;
    console.error("Error in POST /api/search/rebuild:", err);
    return NextResponse.json(
      { error: err.message || "Internal Server Error" },
      { status: 500 },
    );
  }
}
