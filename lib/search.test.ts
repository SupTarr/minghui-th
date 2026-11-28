import { describe, expect, it } from "vitest";
import {
  parseSearchTerms,
  searchArticles,
  splitHighlightSegments,
} from "./search";
import type { Article } from "./gdrive";

const sampleArticles: Article[] = [
  {
    url: "https://en.minghui.org/html/articles/2026/6/23/234818.html",
    title_th: "การปล่อยวางความกลัวและเดินบนเส้นทางบำเพ็ญ",
    title_en: "Letting Go of Fear on the Cultivation Path",
    date: "2026-06-23",
    category: "Cultivation",
    subcategory: "Experience Sharing",
    filePath: "/2026-06-23/234818.json",
    status: "PASS",
  },
  {
    url: "https://pureinsight.org/article/cultivation-story",
    title_th: "บันทึกการฝึกตนในชีวิตประจำวัน",
    title_en: "Daily Cultivation Notes",
    date: "2026-06-25",
    category: "Cultivation",
    subcategory: "Fear and Courage",
    filePath: "/2026-06-25/pi-7823.json",
    status: "FAILED",
  },
  {
    url: "https://en.minghui.org/html/articles/2026/6/20/234700.html",
    title_th: "ความเมตตาและการปล่อยวาง",
    title_en: "Compassion and Letting Go",
    date: "2026-06-20",
    category: "Community",
    subcategory: "Insights",
    filePath: "/2026-06-20/234700.json",
    status: "PASS",
  },
];

describe("parseSearchTerms", () => {
  it("trims, lowercases, splits whitespace, and deduplicates", () => {
    expect(parseSearchTerms("  Fear   ปล่อยวาง  fear  ")).toEqual([
      "fear",
      "ปล่อยวาง",
    ]);
  });

  it("returns empty array for blank input", () => {
    expect(parseSearchTerms("   ")).toEqual([]);
  });
});

describe("searchArticles", () => {
  it("matches multi-term AND substrings across Thai and English titles", () => {
    const res = searchArticles(sampleArticles, "ปล่อยวาง กลัว");
    expect(res.total).toBe(1);
    expect(res.articles[0].url).toContain("234818");
    expect(res.terms).toEqual(["ปล่อยวาง", "กลัว"]);
  });

  it("ranks title matches ahead of metadata-only matches even if metadata match is newer", () => {
    const res = searchArticles(sampleArticles, "fear");
    expect(res.total).toBe(2);
    // 234818 matches "fear" in title_en (score 2) while pi-7823 matches only in subcategory (score 1)
    expect(res.articles[0].url).toContain("234818");
    expect(res.articles[1].url).toContain("pureinsight.org");
  });

  it("breaks relevance ties by newest Publish Date first", () => {
    const res = searchArticles(sampleArticles, "ปล่อยวาง");
    expect(res.total).toBe(2);
    expect(res.articles[0].date).toBe("2026-06-23");
    expect(res.articles[1].date).toBe("2026-06-20");
  });

  it("matches by upstream Source name and keeps FAILED articles visible", () => {
    const res = searchArticles(sampleArticles, "pureinsight");
    expect(res.total).toBe(1);
    expect(res.articles[0].status).toBe("FAILED");
  });

  it("respects the limit option while returning the full total count", () => {
    const res = searchArticles(sampleArticles, "cultivation", { limit: 1 });
    expect(res.total).toBe(2);
    expect(res.articles).toHaveLength(1);
  });

  it("returns empty results for blank queries", () => {
    const res = searchArticles(sampleArticles, "   ");
    expect(res).toEqual({ articles: [], total: 0, terms: [] });
  });
});

describe("splitHighlightSegments", () => {
  it("splits text into matched and unmatched segments case-insensitively", () => {
    expect(
      splitHighlightSegments("Letting Go of Fear", ["fear", "letting"]),
    ).toEqual([
      { text: "Letting", match: true },
      { text: " Go of ", match: false },
      { text: "Fear", match: true },
    ]);
  });

  it("escapes regex metacharacters safely", () => {
    expect(splitHighlightSegments("a+b (test)", ["a+b"])).toEqual([
      { text: "a+b", match: true },
      { text: " (test)", match: false },
    ]);
  });

  it("returns original text as a single non-match when terms are empty", () => {
    expect(splitHighlightSegments("ความเมตตา", [])).toEqual([
      { text: "ความเมตตา", match: false },
    ]);
  });
});
