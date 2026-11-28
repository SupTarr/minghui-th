"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import Header from "@/components/Header";
import ArchiveList from "@/components/ArchiveList";
import SyncConsole from "@/components/SyncConsole";
import SyncControls from "@/components/SyncControls";
import ArticleReader from "@/components/ArticleReader";
import type { Article } from "@/components/types";
import { toYMD, parseArticleDateFromUrl } from "@/lib/date";
import { isImportableArticleUrl } from "@/lib/apiValidation";
import { useGoogleAuth } from "@/hooks/useGoogleAuth";
import { useArticleReader } from "@/hooks/useArticleReader";
import { useArticleSearch } from "@/hooks/useArticleSearch";

// Prepend a freshly synced/imported article, dropping any prior copy with the
// same filePath or url so re-running can't insert a duplicate React key. Two
// entries can lack a filePath (a malformed save response); they are only the
// same article when their urls match, so a missing filePath never matches.
function prependArticle(article: Article, prev: Article[]): Article[] {
  return [
    article,
    ...prev.filter(
      (a) =>
        a.url !== article.url &&
        (!a.filePath || a.filePath !== article.filePath),
    ),
  ];
}

// POST one entry to its per-day index.json. Throws on a non-OK status; callers
// decide how to surface it (a failed index write only costs a re-translation
// next sync — scrape-time dedup self-heals).
async function writeIndexEntry(
  entry: Article,
  opts: { token: string; signal?: AbortSignal },
): Promise<void> {
  const res = await fetch("/api/index", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Google-ID-Token": opts.token,
    },
    body: JSON.stringify({ entries: [entry] }),
    signal: opts.signal,
  });
  if (!res.ok) throw new Error(`Status ${res.status}`);
}

// Map an "Unauthorized:<code>" failure to its Thai log + status-bar messages,
// shared by the sync and import flows (which handled it identically).
function authErrorMessages(
  code: string,
  userEmail: string | null,
): { log: string; status: string } {
  if (code === "403") {
    return {
      log: `❌ อีเมล ${userEmail ?? "นี้"} ไม่อยู่ในรายชื่อที่ได้รับอนุญาตให้ใช้งานระบบ — โปรดติดต่อผู้ดูแลเพื่อขอสิทธิ์`,
      status: "อีเมลไม่ได้รับอนุญาต",
    };
  }
  return {
    log: "❌ เซสชันหมดอายุหรือไม่ถูกต้อง — กรุณากด Sign Out แล้วลงชื่อเข้าใช้ใหม่อีกครั้ง",
    status: "เซสชันหมดอายุ",
  };
}

export default function Dashboard() {
  const [archivedArticles, setArchivedArticles] = useState<Article[]>([]);
  const [newlySynced, setNewlySynced] = useState<Article[]>([]);
  const [activeTab, setActiveTab] = useState<
    "archived" | "newly-synced" | "needs-review"
  >("archived");
  const [isSyncing, setIsSyncing] = useState(false);
  const [importUrl, setImportUrl] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  // URL of the article a Needs-review card is currently re-translating (that
  // card shows the spinner; isImporting gates everything else meanwhile).
  const [retranslatingUrl, setRetranslatingUrl] = useState<string | null>(null);
  const [isRevalidating, setIsRevalidating] = useState(false);
  const [isRebuildingSearch, setIsRebuildingSearch] = useState(false);
  const [newCount, setNewCount] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [progressPercent, setProgressPercent] = useState(0);
  const [logs, setLogs] = useState<string[]>([]);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [archiveError, setArchiveError] = useState(false);
  const [startDate, setStartDate] = useState<string>(() => {
    const d = new Date();
    // 7 inclusive days (today-6 … today) to match the server's MAX_DAYS=7 cap;
    // today-7 would be 8 days and the server silently drops the oldest (the
    // displayed start date), so it would never render.
    d.setDate(d.getDate() - 6);
    return toYMD(d);
  });
  const [endDate, setEndDate] = useState<string>(() => toYMD(new Date()));

  const PAGE_SIZE = 5;
  const [currentPage, setCurrentPage] = useState(1);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // The "Needs review" tab shows EVERY outstanding failure across the whole
  // archive, read in O(1) from the maintained failures index (/api/needs-review)
  // instead of the date-windowed archive list. Fetched on mount so the tab badge
  // is correct from the first paint (not 0 until the tab is opened), and
  // re-fetched on each tab switch (the response is cached, so it's cheap) so it
  // also picks up failures from other sources like the cron.
  const [allFailures, setAllFailures] = useState<Article[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/needs-review")
      .then((res) =>
        res.ok ? res.json() : Promise.reject(new Error(`Status ${res.status}`)),
      )
      .then((data) => {
        if (!cancelled)
          setAllFailures(Array.isArray(data?.articles) ? data.articles : []);
      })
      .catch((e) => {
        if (!cancelled) console.error("Failed to load needs-review:", e);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  // Union the global failures with this session's flagged items so just-synced
  // results appear immediately; newlySynced overrides the fetched copy, so a
  // re-synced article that now PASSes drops out before we keep only FAILED ones.
  const needsReview = useMemo(() => {
    const byUrl = new Map<string, Article>();
    for (const a of allFailures) byUrl.set(a.url, a);
    for (const a of newlySynced) byUrl.set(a.url, a);
    return Array.from(byUrl.values())
      .filter((a) => a.status === "FAILED")
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [allFailures, newlySynced]);

  const isCancelledRef = useRef(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const addLog = useCallback((message: string) => {
    const time = new Date().toLocaleTimeString("th-TH", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    setLogs((prev) => [...prev, `[${time}] ${message}`]);
  }, []);

  const {
    searchInput,
    activeQuery,
    isSearchMode,
    searchResults,
    searchTotal,
    searchTerms,
    isSearching,
    searchError,
    handleSearchInputChange,
    submitSearch,
    clearSearch,
    retrySearch,
  } = useArticleSearch(addLog);

  const listArticles = useMemo(() => {
    // When search is active, show all-time search results across the archive
    // instead of the date-windowed / tab-scoped list.
    if (isSearchMode) return searchResults;
    // The archive list is already date-scoped by the server fetch, so the
    // "archived" tab renders it as-is; "newly-synced" is this session's results,
    // and "needs-review" is every outstanding failure across the whole archive.
    if (activeTab === "newly-synced") return newlySynced;
    if (activeTab === "needs-review") return needsReview;
    return archivedArticles;
  }, [
    isSearchMode,
    searchResults,
    activeTab,
    archivedArticles,
    newlySynced,
    needsReview,
  ]);

  // Reset paging whenever the view (search query, tab, or date filter) changes.
  // Done during render (not in an effect) per React's "adjusting state on prop
  // change" guidance, so it applies before paint without an extra commit.
  const viewKey = `${isSearchMode ? `search:${activeQuery}` : activeTab}|${startDate}|${endDate}`;
  const [prevViewKey, setPrevViewKey] = useState(viewKey);
  if (viewKey !== prevViewKey) {
    setPrevViewKey(viewKey);
    setCurrentPage(1);
  }

  // Clamp the page during render so a shrinking list (e.g. the sync resetting
  // newlySynced to []) can never strand the view on a now-empty page.
  const totalPages = Math.max(1, Math.ceil(listArticles.length / PAGE_SIZE));
  const clampedPage = Math.min(currentPage, totalPages);
  if (clampedPage !== currentPage) {
    setCurrentPage(clampedPage);
  }

  function handleCancel() {
    isCancelledRef.current = true;
    setIsCancelling(true);
    addLog("⚠️ ร้องขอการยกเลิกกระบวนการจากผู้ใช้...");
    setStatusMessage("กำลังยกเลิกกระบวนการ...");
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  }

  const { googleIdToken, userEmail, handleSignOut } = useGoogleAuth(addLog);

  // Logged-out visitors only get the "Archived" tab — the operator-only tabs are
  // hidden. If an admin selected one of those then signed out, snap back so the
  // list isn't stranded on a now-hidden view. Done during render (mirroring the
  // page clamp above) so it applies before paint.
  if (!googleIdToken && activeTab !== "archived") {
    setActiveTab("archived");
  }

  const {
    readingArticlePath,
    articleContent,
    isLoadingArticle,
    articleError,
    readerLanguage,
    setReaderLanguage,
    openArticle,
    closeArticle,
    handleCopyShareLink,
    copied,
  } = useArticleReader(addLog);

  const logEndRef = useRef<HTMLDivElement>(null);

  // Fetches the archive for the [start, end] date range (end defaults to start
  // for a single-day pick — startDate always holds a date, initialized to the
  // last-7-days window). The catalog is date-partitioned, so the server only
  // reads the relevant per-day indexes (never the whole archive).
  const fetchArchivedArticles = useCallback(
    async (start: string, end?: string, signal?: AbortSignal) => {
      try {
        setLoadingInitial(true);
        setArchiveError(false);

        const from = start;
        const to = end || start;

        const res = await fetch(`/api/articles?from=${from}&to=${to}`, {
          signal,
        });
        // Only the latest request may commit state — a stale (superseded) fetch
        // that resolves late is dropped here.
        if (signal?.aborted) return;
        if (res.ok) {
          const data = await res.json();
          if (signal?.aborted) return;
          const sorted = (data.articles || []).sort(
            (a: Article, b: Article) =>
              new Date(b.date).getTime() - new Date(a.date).getTime(),
          );
          setArchivedArticles(sorted);
        } else {
          setArchiveError(true);
          addLog("ระบบเกิดข้อผิดพลาดในการโหลดบทความที่บันทึกไว้");
        }
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return;
        console.error(e);
        setArchiveError(true);
        addLog("ไม่สามารถติดต่อเซิร์ฟเวอร์เพื่อโหลดบทความเก่าได้");
      } finally {
        if (!signal?.aborted) setLoadingInitial(false);
      }
    },
    [addLog],
  );

  // Load the archive on mount and whenever the date filter changes. The
  // controller aborts the previous request so a two-click range pick (which
  // fires two fetches) can't render the slower response's results.
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetchArchivedArticles(startDate, endDate || undefined, controller.signal);
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [fetchArchivedArticles, startDate, endDate]);

  // Auto-scroll terminal logs to bottom
  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  async function handleSync() {
    if (isSyncing || isImporting || isRevalidating || isRebuildingSearch) return;

    setIsSyncing(true);
    isCancelledRef.current = false;
    setIsCancelling(false);
    setNewCount(null);
    setProgressPercent(5);
    setLogs([]);
    setNewlySynced([]);
    setActiveTab("newly-synced");

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      addLog("กำลังเริ่มตรวจสอบบทความใหม่จาก en.minghui.org...");
      setStatusMessage("กำลังตรวจหาบทความใหม่...");

      const scrapeRes = await fetch("/api/scrape", {
        method: "POST",
        headers: {
          "X-Google-ID-Token": googleIdToken || "",
        },
        signal: controller.signal,
      });
      if (scrapeRes.status === 401 || scrapeRes.status === 403) {
        throw new Error(`Unauthorized:${scrapeRes.status}`);
      }
      if (!scrapeRes.ok) {
        throw new Error(`Scrape API failed (Status ${scrapeRes.status})`);
      }

      if (isCancelledRef.current) {
        throw new DOMException("Aborted by user", "AbortError");
      }

      const scrapeData = await scrapeRes.json();
      let newArticles = scrapeData.articles || [];

      // startDate always holds a date (initialized to the 7-day window), so the
      // scraped batch is always range-filtered.
      const end = endDate || startDate;
      newArticles = newArticles.filter(
        (article: Article) => article.date >= startDate && article.date <= end,
      );
      addLog(
        `กรองตามช่วงวันที่เลือก: ${startDate} - ${end} (พบบทความใหม่ ${newArticles.length} รายการหลังจากกรอง)`,
      );

      setNewCount(newArticles.length);
      addLog(`ตรวจสอบเสร็จสิ้น: พบบทความใหม่ ${newArticles.length} รายการ`);

      if (newArticles.length === 0) {
        setStatusMessage("ไม่พบบทความใหม่");
        setProgressPercent(100);
        setIsSyncing(false);
        addLog("ระบบสิ้นสุดการทำงาน เนื่องจากไม่มีบทความใหม่");
        return;
      }

      setProgressPercent(15);

      for (let i = 0; i < newArticles.length; i++) {
        if (isCancelledRef.current) {
          throw new DOMException("Aborted by user", "AbortError");
        }

        const article = newArticles[i];
        const stepWeight = 85 / newArticles.length;
        const currentBaseProgress = 15 + i * stepWeight;

        addLog(`กำลังแปล: ${article.title_en}...`);
        setStatusMessage(
          `กำลังแปล (${i + 1}/${newArticles.length}): ${article.title_en}`,
        );
        setProgressPercent(Math.round(currentBaseProgress + stepWeight * 0.4));

        const transRes = await fetch("/api/translate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Google-ID-Token": googleIdToken || "",
          },
          body: JSON.stringify({ url: article.url }),
          signal: controller.signal,
        });

        if (isCancelledRef.current) {
          throw new DOMException("Aborted by user", "AbortError");
        }

        if (transRes.status === 401 || transRes.status === 403) {
          throw new Error(`Unauthorized:${transRes.status}`);
        }
        if (!transRes.ok) {
          addLog(`❌ แปลล้มเหลวสำหรับบทความ: ${article.title_en}`);
          continue;
        }

        const transData = await transRes.json();
        addLog(`✨ แปลสำเร็จ: "${transData.title_th}"`);

        setStatusMessage(
          `กำลังบันทึก (${i + 1}/${newArticles.length}): ${transData.title_th}`,
        );
        setProgressPercent(Math.round(currentBaseProgress + stepWeight * 0.8));
        addLog(`กำลังบันทึกบทความลง Google Drive...`);

        const saveRes = await fetch("/api/save", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Google-ID-Token": googleIdToken || "",
          },
          body: JSON.stringify({
            url: article.url,
            title_en: article.title_en,
            title_th: transData.title_th,
            content_en: transData.content_en,
            content_th: transData.content_th,
            date: article.date,
            // Prefer the breadcrumb hierarchy /api/translate derived from the
            // page; fall back to the scraped listing values when it's empty.
            category: transData.category || article.category,
            subcategory: transData.subcategory || article.subcategory,
            // Persist the validator's result and flag the catalog entry.
            validation: transData.validation,
          }),
          signal: controller.signal,
        });

        if (isCancelledRef.current) {
          throw new DOMException("Aborted by user", "AbortError");
        }

        if (saveRes.status === 401 || saveRes.status === 403) {
          throw new Error(`Unauthorized:${saveRes.status}`);
        }
        if (!saveRes.ok) {
          addLog(`❌ บันทึกล้มเหลวสำหรับบทความ: ${transData.title_th}`);
          continue;
        }

        const saveData = await saveRes.json();
        addLog(`💾 บันทึกสำเร็จ: ${saveData.entry?.filePath}`);

        const syncedArticle: Article = {
          url: article.url,
          title_en: article.title_en,
          title_th: transData.title_th,
          date: article.date,
          category: saveData.entry?.category ?? article.category,
          subcategory: saveData.entry?.subcategory ?? article.subcategory,
          filePath: saveData.entry?.filePath,
          // Carry the validation flag so it rides into the per-day index and the
          // session's in-memory lists (powering the "Needs review" tab).
          status: saveData.entry?.status,
          failures: saveData.entry?.failures,
        };

        // Dedupe before prepending: re-syncing an article (e.g. after an index
        // write failed on the first pass) would otherwise insert a second card
        // with the same React key.
        setNewlySynced((prev) => prependArticle(syncedArticle, prev));
        setArchivedArticles((prev) => prependArticle(syncedArticle, prev));

        // Write this article's entry to its per-day index.json immediately,
        // right after the save succeeds (the index points at the saved file).
        // Writing per article instead of one batch at the end means a cancel or
        // crash mid-run leaves every already-translated article indexed. A
        // failed index write only costs a re-translation next sync (dedup
        // self-heals), so we warn and keep going.
        try {
          await writeIndexEntry(syncedArticle, {
            token: googleIdToken || "",
            signal: controller.signal,
          });
          addLog("🗂️ อัปเดตดัชนีคลังบทความแล้ว");
        } catch (e) {
          if (isCancelledRef.current) {
            throw new DOMException("Aborted by user", "AbortError");
          }
          const msg = e instanceof Error ? e.message : String(e);
          addLog(
            `⚠️ อัปเดตดัชนีคลังล้มเหลว (${msg}) — บทความถูกบันทึกแล้ว ระบบจะเพิ่มลงดัชนีอัตโนมัติในการซิงค์ครั้งถัดไป`,
          );
        }

        setProgressPercent(Math.round(currentBaseProgress + stepWeight));

        // Rate limit: add 1s delay between articles
        if (i < newArticles.length - 1) {
          addLog("หน่วงเวลา 1 วินาที เพื่อป้องกัน Rate Limit...");
          for (let d = 0; d < 10; d++) {
            if (isCancelledRef.current) {
              throw new DOMException("Aborted by user", "AbortError");
            }
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
        }
      }

      setStatusMessage("เสร็จสิ้นการซิงค์ข้อมูล!");
      setProgressPercent(100);
      addLog("🎉 กระบวนการแปลและบันทึกเสร็จสมบูรณ์แล้ว!");
    } catch (error) {
      const err = error as Error;
      if (err.name === "AbortError" || isCancelledRef.current) {
        addLog("🛑 กระบวนการถูกยกเลิกโดยผู้ใช้");
        setStatusMessage("ยกเลิกกระบวนการซิงค์เรียบร้อยแล้ว");
      } else {
        console.error(err);
        const authMatch = err.message?.match(/Unauthorized:(\d+)/);
        if (authMatch) {
          const { log, status } = authErrorMessages(authMatch[1], userEmail);
          addLog(log);
          setStatusMessage(status);
        } else {
          setStatusMessage("เกิดข้อผิดพลาดในการแปล/บันทึก");
          addLog(`❌ ข้อผิดพลาด: ${err.message || String(err)}`);
        }
      }
    } finally {
      setIsSyncing(false);
      setIsCancelling(false);
      abortControllerRef.current = null;
    }
  }

  // Import a single article by its URL — one handleSync iteration without the
  // scrape: translate → save → index, then surface it like a synced article.
  // Shared by the URL-import box (handleImportUrl) and the per-card
  // "re-translate" action on the Needs-review tab (handleRetranslate).
  // `dateOverride` pins the save to a known day folder: a re-translated
  // article must land on its ORIGINAL day index entry — the stored date can
  // differ from the URL-derived one, and a drifted date would fork the article
  // into a second day. Returns true on success (so the box can clear itself).
  async function importArticleByUrl(
    url: string,
    dateOverride?: string,
  ): Promise<boolean> {
    // The link must match a supported article URL shape (Minghui .../id.html or
    // PureInsight /article/<slug> or /node/<id>). Reject section pages or bad
    // pastes before hitting the network.
    if (!isImportableArticleUrl(url)) {
      addLog(
        "❌ ลิงก์ไม่ถูกต้อง — กรุณาวางลิงก์บทความจาก en.minghui.org (เช่น .../234818.html) หรือ pureinsight.org (เช่น /article/... หรือ /node/...)",
      );
      return false;
    }

    setIsImporting(true);
    isCancelledRef.current = false;
    setIsCancelling(false);

    // Same cancel wiring as handleSync: the shared cancel button aborts this
    // controller, so a hung translate/save can be bailed out of mid-import.
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      addLog(`กำลังนำเข้าบทความจากลิงก์: ${url}`);
      setStatusMessage("กำลังนำเข้าบทความจากลิงก์...");

      const transRes = await fetch("/api/translate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Google-ID-Token": googleIdToken || "",
        },
        body: JSON.stringify({ url }),
        signal: controller.signal,
      });
      if (transRes.status === 401 || transRes.status === 403) {
        throw new Error(`Unauthorized:${transRes.status}`);
      }
      if (!transRes.ok) {
        const detail = await transRes
          .json()
          .then((d) => (d?.error ? `: ${d.error}` : ""))
          .catch(() => "");
        throw new Error(
          `แปลบทความไม่สำเร็จ (สถานะ ${transRes.status})${detail}`,
        );
      }

      const transData = await transRes.json();
      addLog(`✨ แปลสำเร็จ: "${transData.title_th}"`);

      // Canonical URL & publish date come from /api/translate (PureInsight
      // embeds both in HTML; Minghui carries the date in the URL). A re-translate
      // pins its original stored day via dateOverride.
      const canonicalUrl: string = transData.url || url;
      const date =
        dateOverride ??
        transData.date ??
        parseArticleDateFromUrl(canonicalUrl) ??
        toYMD(new Date());

      setStatusMessage(`กำลังบันทึก: ${transData.title_th}`);
      addLog("กำลังบันทึกบทความลง Google Drive...");

      const saveRes = await fetch("/api/save", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Google-ID-Token": googleIdToken || "",
        },
        body: JSON.stringify({
          url: canonicalUrl,
          articleId: transData.articleId,
          title_en: transData.title_en,
          title_th: transData.title_th,
          content_en: transData.content_en,
          content_th: transData.content_th,
          date,
          // A manual import can be from any section, so trust the breadcrumb
          // hierarchy /api/translate read off the page.
          category: transData.category,
          subcategory: transData.subcategory,
          validation: transData.validation,
        }),
        signal: controller.signal,
      });
      if (saveRes.status === 401 || saveRes.status === 403) {
        throw new Error(`Unauthorized:${saveRes.status}`);
      }
      if (!saveRes.ok) {
        const detail = await saveRes
          .json()
          .then((d) => (d?.error ? `: ${d.error}` : ""))
          .catch(() => "");
        throw new Error(
          `บันทึกบทความไม่สำเร็จ (สถานะ ${saveRes.status})${detail}`,
        );
      }

      const saveData = await saveRes.json();
      addLog(`💾 บันทึกสำเร็จ: ${saveData.entry?.filePath}`);

      const importedArticle: Article = {
        url: canonicalUrl,
        title_en: transData.title_en,
        title_th: transData.title_th,
        date,
        category: saveData.entry?.category ?? transData.category,
        subcategory: saveData.entry?.subcategory ?? transData.subcategory,
        filePath: saveData.entry?.filePath,
        status: saveData.entry?.status,
        failures: saveData.entry?.failures,
      };

      // Dedupe before prepending so re-importing the same URL can't double-insert
      // a card with the same React key (matches the sync loop's behavior).
      setNewlySynced((prev) => prependArticle(importedArticle, prev));
      setArchivedArticles((prev) => prependArticle(importedArticle, prev));

      // Write the per-day index entry. A failed index write only costs a
      // re-translation on the next sync (dedup self-heals), so warn and continue.
      try {
        await writeIndexEntry(importedArticle, {
          token: googleIdToken || "",
          signal: controller.signal,
        });
        addLog("🗂️ อัปเดตดัชนีคลังบทความแล้ว");
      } catch (e) {
        if (isCancelledRef.current) {
          throw new DOMException("Aborted by user", "AbortError");
        }
        const msg = e instanceof Error ? e.message : String(e);
        addLog(
          `⚠️ อัปเดตดัชนีคลังล้มเหลว (${msg}) — บทความถูกบันทึกแล้ว ระบบจะเพิ่มลงดัชนีอัตโนมัติในการซิงค์ครั้งถัดไป`,
        );
      }

      setStatusMessage("นำเข้าบทความเสร็จสมบูรณ์!");
      addLog("🎉 นำเข้าบทความจากลิงก์เสร็จสมบูรณ์แล้ว!");
      return true;
    } catch (error) {
      const err = error as Error;
      if (err.name === "AbortError" || isCancelledRef.current) {
        addLog("🛑 กระบวนการถูกยกเลิกโดยผู้ใช้");
        setStatusMessage("ยกเลิกการนำเข้าเรียบร้อยแล้ว");
      } else {
        console.error(err);
        const authMatch = err.message?.match(/Unauthorized:(\d+)/);
        if (authMatch) {
          const { log, status } = authErrorMessages(authMatch[1], userEmail);
          addLog(log);
          setStatusMessage(status);
        } else {
          setStatusMessage("เกิดข้อผิดพลาดในการนำเข้าบทความ");
          addLog(`❌ ข้อผิดพลาด: ${err.message || String(err)}`);
        }
      }
      return false;
    } finally {
      setIsImporting(false);
      setIsCancelling(false);
      abortControllerRef.current = null;
    }
  }

  // The URL-box entry point: jump to the session tab so the result is visible,
  // and clear the box only on success.
  async function handleImportUrl() {
    if (isImporting || isSyncing || isRevalidating || isRebuildingSearch) return;
    const url = importUrl.trim();
    if (!url) return;
    setActiveTab("newly-synced");
    if (await importArticleByUrl(url)) setImportUrl("");
  }

  // One-click repair from a Needs-review card: re-translate + re-save the
  // article in place (same file, same day index entry — dateOverride). Stays on
  // the current tab so the admin can keep working down the failure list; on a
  // PASS the card drops out by itself (the session copy overrides the fetched
  // failures union, and /api/index clears needs-review.json server-side).
  async function handleRetranslate(article: Article) {
    if (isImporting || isSyncing || isRevalidating || isRebuildingSearch) return;
    setRetranslatingUrl(article.url);
    try {
      addLog(`เริ่มแปลใหม่: ${article.title_en}`);
      await importArticleByUrl(article.url, article.date);
    } finally {
      setRetranslatingUrl(null);
    }
  }

  // Web replacement for scripts/backfill-validation.mts: walk every archive day
  // through /api/revalidate (the server re-checks + repairs one day per call, so
  // the loop is cancellable and never hits the per-invocation cap), then rebuild
  // needs-review.json from the accumulated failures. The rebuild is an
  // authoritative OVERWRITE, so it only runs after a complete pass — a partial
  // accumulation (a day errored, or the run was cancelled) would silently drop
  // that day's failures from the "Needs review" tab.
  async function handleRevalidate() {
    if (isSyncing || isImporting || isRevalidating || isRebuildingSearch) return;

    setIsRevalidating(true);
    isCancelledRef.current = false;
    setIsCancelling(false);
    setLogs([]);
    setProgressPercent(0);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      addLog("เริ่มตรวจสอบความถูกต้องของบทความทั้งคลัง...");
      setStatusMessage("กำลังโหลดรายการวันที่ในคลัง...");

      const listRes = await fetch("/api/revalidate", {
        headers: { "X-Google-ID-Token": googleIdToken || "" },
        signal: controller.signal,
      });
      if (listRes.status === 401 || listRes.status === 403) {
        throw new Error(`Unauthorized:${listRes.status}`);
      }
      if (!listRes.ok) {
        throw new Error(`โหลดรายการวันที่ไม่สำเร็จ (สถานะ ${listRes.status})`);
      }
      const listData = await listRes.json();
      const dates: string[] = Array.isArray(listData?.dates)
        ? listData.dates
        : [];
      addLog(`พบโฟลเดอร์วันที่ในคลังทั้งหมด ${dates.length} วัน`);

      const accumulated: Article[] = [];
      const accumulatedArticles: Article[] = [];
      let scanned = 0;
      let failedCount = 0;
      let changed = 0;
      let errorDays = 0;

      for (let i = 0; i < dates.length; i++) {
        if (isCancelledRef.current) {
          throw new DOMException("Aborted by user", "AbortError");
        }
        const date = dates[i];
        setStatusMessage(`กำลังตรวจสอบ (${i + 1}/${dates.length}): ${date}`);

        const res = await fetch("/api/revalidate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Google-ID-Token": googleIdToken || "",
          },
          body: JSON.stringify({ date }),
          signal: controller.signal,
        });
        if (res.status === 401 || res.status === 403) {
          throw new Error(`Unauthorized:${res.status}`);
        }
        if (!res.ok) {
          errorDays++;
          addLog(
            `⚠️ ${date}: ตรวจสอบไม่สำเร็จ (สถานะ ${res.status}) — ข้ามวันนี้`,
          );
          continue;
        }
        const day = await res.json();
        accumulated.push(...(Array.isArray(day.failures) ? day.failures : []));
        accumulatedArticles.push(
          ...(Array.isArray(day.entries) ? day.entries : []),
        );
        scanned += day.scanned ?? 0;
        failedCount += day.failed ?? 0;
        changed += day.changed ?? 0;
        addLog(
          `${date}: ตรวจ ${day.scanned} รายการ — FAILED ${day.failed}` +
            `${day.changed ? `, ซ่อมดัชนี ${day.changed} รายการ` : ""}`,
        );
        setProgressPercent(Math.round(((i + 1) / dates.length) * 95));
      }

      if (errorDays === 0) {
        setStatusMessage("กำลังสร้างดัชนีตรวจทานใหม่...");
        const rebuildRes = await fetch("/api/revalidate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Google-ID-Token": googleIdToken || "",
          },
          body: JSON.stringify({
            rebuild: true,
            failures: accumulated,
            articles: accumulatedArticles,
          }),
          signal: controller.signal,
        });
        if (rebuildRes.status === 401 || rebuildRes.status === 403) {
          throw new Error(`Unauthorized:${rebuildRes.status}`);
        }
        if (rebuildRes.ok) {
          const rebuildData = await rebuildRes.json().catch(() => ({}));
          addLog(
            `🗂️ สร้าง needs-review.json ใหม่แล้ว (${accumulated.length} รายการรอตรวจทาน)` +
              (typeof rebuildData?.searchIndexCount === "number"
                ? ` และอัปเดต search-index.json (${rebuildData.searchIndexCount} บทความ)`
                : ""),
          );
          // The just-computed list IS the authoritative failure set — commit it
          // to the "Needs review" tab now instead of waiting out the CDN window.
          setAllFailures(accumulated);
        } else {
          addLog(
            `⚠️ สร้าง needs-review.json ไม่สำเร็จ (สถานะ ${rebuildRes.status})`,
          );
        }
      } else {
        addLog(
          `⚠️ ข้ามการสร้าง needs-review.json ใหม่ เพราะมี ${errorDays} วันที่ตรวจไม่สำเร็จ — กรุณารันซ้ำอีกครั้ง`,
        );
      }

      setProgressPercent(100);
      setStatusMessage("ตรวจสอบคลังบทความเสร็จสิ้น!");
      addLog(
        `🎉 เสร็จสิ้น: ตรวจ ${scanned} รายการ, FAILED ${failedCount}, ซ่อมดัชนี ${changed} รายการ`,
      );

      // Statuses may have flipped — refresh the visible archive window too.
      fetchArchivedArticles(startDate, endDate || undefined);
    } catch (error) {
      const err = error as Error;
      if (err.name === "AbortError" || isCancelledRef.current) {
        addLog("🛑 กระบวนการถูกยกเลิกโดยผู้ใช้");
        setStatusMessage("ยกเลิกการตรวจสอบเรียบร้อยแล้ว");
      } else {
        console.error(err);
        const authMatch = err.message?.match(/Unauthorized:(\d+)/);
        if (authMatch) {
          const { log, status } = authErrorMessages(authMatch[1], userEmail);
          addLog(log);
          setStatusMessage(status);
        } else {
          setStatusMessage("เกิดข้อผิดพลาดในการตรวจสอบคลัง");
          addLog(`❌ ข้อผิดพลาด: ${err.message || String(err)}`);
        }
      }
    } finally {
      setIsRevalidating(false);
      setIsCancelling(false);
      abortControllerRef.current = null;
    }
  }

  async function handleRebuildSearchIndex() {
    if (isSyncing || isImporting || isRevalidating || isRebuildingSearch) return;

    setIsRebuildingSearch(true);
    setLogs([]);
    setProgressPercent(15);

    try {
      addLog("เริ่มสร้างดัชนีค้นหากลาง (search-index.json) จากดัชนีรายวันทั้งหมด...");
      setStatusMessage("กำลังสร้างดัชนีค้นหาใหม่...");

      const res = await fetch("/api/search/rebuild", {
        method: "POST",
        headers: {
          "X-Google-ID-Token": googleIdToken || "",
        },
      });
      if (res.status === 401 || res.status === 403) {
        throw new Error(`Unauthorized:${res.status}`);
      }
      if (!res.ok) {
        const detail = await res
          .json()
          .then((d) => (d?.error ? `: ${d.error}` : ""))
          .catch(() => "");
        throw new Error(`สร้างดัชนีค้นหาไม่สำเร็จ (สถานะ ${res.status})${detail}`);
      }

      const data = await res.json();
      setProgressPercent(100);
      setStatusMessage("สร้างดัชนีค้นหาใหม่เสร็จสิ้น!");
      addLog(
        `🔍 สร้าง search-index.json สำเร็จ — สแกน ${data.daysScanned} วัน, รวมทั้งหมด ${data.totalArticles} บทความ`,
      );
      if (isSearchMode) retrySearch();
    } catch (error) {
      const err = error as Error;
      console.error(err);
      const authMatch = err.message?.match(/Unauthorized:(\d+)/);
      if (authMatch) {
        const { log, status } = authErrorMessages(authMatch[1], userEmail);
        addLog(log);
        setStatusMessage(status);
      } else {
        setStatusMessage("เกิดข้อผิดพลาดในการสร้างดัชนีค้นหา");
        addLog(`❌ ข้อผิดพลาด: ${err.message || String(err)}`);
      }
    } finally {
      setIsRebuildingSearch(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#060913] text-[#f8fafc] font-sans selection:bg-teal-500 selection:text-slate-950 relative overflow-x-hidden">
      <div className="absolute top-[-10%] left-[20%] w-125 h-125 bg-teal-500/3 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-[20%] right-[10%] w-150 h-150 bg-indigo-500/3 rounded-full blur-[150px] pointer-events-none" />

      <Header googleIdToken={googleIdToken} userEmail={userEmail} />

      <main className="max-w-7xl mx-auto px-4 py-6 sm:px-6 lg:px-8 relative z-10">
        {newCount !== null && (
          <div
            className={`mb-6 p-4 rounded-2xl border flex items-center justify-between animate-fade-in ${
              newCount > 0
                ? "bg-teal-500/10 border-teal-500/20 text-teal-300"
                : "bg-slate-900/40 border-slate-900 text-slate-400"
            }`}
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-2 w-2 relative">
                {newCount > 0 && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 bg-teal-400" />
                )}
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${newCount > 0 ? "bg-teal-500" : "bg-slate-600"}`}
                />
              </span>
              <p className="text-xs font-semibold font-sans">
                พบบทความใหม่สำหรับวันนี้ใน Minghui.org:{" "}
                <span className="font-mono font-bold underline bg-teal-500/10 px-1.5 py-0.5 rounded text-teal-400 ml-1">
                  {newCount}
                </span>{" "}
                รายการ
              </p>
            </div>
            {newCount > 0 && isSyncing && (
              <p className="text-3xs text-slate-500 animate-pulse uppercase tracking-wider font-mono">
                กำลังซิงค์เข้าคลังระบบจัดเก็บ...
              </p>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <ArchiveList
            startDate={startDate}
            setStartDate={setStartDate}
            endDate={endDate}
            setEndDate={setEndDate}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            archivedArticles={archivedArticles}
            newlySynced={newlySynced}
            needsReview={needsReview}
            listArticles={listArticles}
            currentPage={clampedPage}
            setCurrentPage={setCurrentPage}
            pageSize={PAGE_SIZE}
            totalPages={totalPages}
            loadingInitial={loadingInitial}
            archiveError={archiveError}
            onRetryArchive={() =>
              fetchArchivedArticles(startDate, endDate || undefined)
            }
            scrollContainerRef={scrollContainerRef}
            openArticle={openArticle}
            isAuthed={Boolean(googleIdToken)}
            onRetranslate={handleRetranslate}
            retranslatingUrl={retranslatingUrl}
            retranslateDisabled={
              isSyncing || isImporting || isRevalidating || isRebuildingSearch
            }
            searchInput={searchInput}
            activeQuery={activeQuery}
            isSearchMode={isSearchMode}
            searchTotal={searchTotal}
            searchTerms={searchTerms}
            isSearching={isSearching}
            searchError={searchError}
            onSearchInputChange={handleSearchInputChange}
            onSearchSubmit={submitSearch}
            onSearchClear={clearSearch}
            onRetrySearch={retrySearch}
          />

          {/* The sync console + control panel are operator tooling — they mount
              only when an allowed admin is signed in. Logged-out visitors see just
              the (full-width) archive; they sign in from the header. */}
          {googleIdToken && (
            <>
              <SyncConsole
                archivedCount={archivedArticles.length}
                newlyCount={newlySynced.length}
                logs={logs}
                statusMessage={statusMessage}
                progressPercent={progressPercent}
                isSyncing={isSyncing}
                logEndRef={logEndRef}
              />

              <SyncControls
                isSyncing={isSyncing}
                progressPercent={progressPercent}
                startDate={startDate}
                setStartDate={setStartDate}
                endDate={endDate}
                setEndDate={setEndDate}
                userEmail={userEmail}
                isCancelling={isCancelling}
                handleSync={handleSync}
                handleCancel={handleCancel}
                handleSignOut={handleSignOut}
                importUrl={importUrl}
                setImportUrl={setImportUrl}
                isImporting={isImporting}
                handleImportUrl={handleImportUrl}
                isRevalidating={isRevalidating}
                handleRevalidate={handleRevalidate}
                isRebuildingSearch={isRebuildingSearch}
                handleRebuildSearchIndex={handleRebuildSearchIndex}
              />
            </>
          )}
        </div>
      </main>

      {readingArticlePath && (
        <ArticleReader
          articleContent={articleContent}
          isLoadingArticle={isLoadingArticle}
          articleError={articleError}
          readerLanguage={readerLanguage}
          setReaderLanguage={setReaderLanguage}
          closeArticle={closeArticle}
          handleCopyShareLink={handleCopyShareLink}
          copied={copied}
        />
      )}
    </div>
  );
}
