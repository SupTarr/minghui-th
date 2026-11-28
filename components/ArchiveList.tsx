"use client";

import type { RefObject } from "react";
import DateRangePicker from "@/components/DateRangePicker";
import type { Article } from "@/components/types";
import { renderFailures } from "@/lib/validationMessages";
import { getArticleSource } from "@/lib/apiValidation";
import { splitHighlightSegments } from "@/lib/search";

// Render a FAILED article's warning text from validation.json (the single
// source of truth). The record stores only `failures`; text is rendered here.
function failureText(a: Article): string {
  return a.failures?.length ? renderFailures(a.failures) : "";
}

function HighlightedText({
  text,
  terms,
}: {
  text: string;
  terms: string[];
}) {
  if (!terms.length) return <>{text}</>;
  const segments = splitHighlightSegments(text, terms);
  return (
    <>
      {segments.map((seg, i) =>
        seg.match ? (
          <mark
            key={i}
            className="bg-teal-500/20 text-teal-200 rounded px-0.5 not-italic"
          >
            {seg.text}
          </mark>
        ) : (
          <span key={i}>{seg.text}</span>
        ),
      )}
    </>
  );
}

interface ArchiveListProps {
  startDate: string;
  setStartDate: (date: string) => void;
  endDate: string;
  setEndDate: (date: string) => void;
  activeTab: "archived" | "newly-synced" | "needs-review";
  setActiveTab: (tab: "archived" | "newly-synced" | "needs-review") => void;
  archivedArticles: Article[];
  newlySynced: Article[];
  needsReview: Article[];
  listArticles: Article[];
  currentPage: number;
  setCurrentPage: (page: number) => void;
  pageSize: number;
  totalPages: number;
  loadingInitial: boolean;
  archiveError: boolean;
  onRetryArchive: () => void;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  openArticle: (path: string) => void;
  isAuthed: boolean;
  // One-click repair on a Needs-review card: re-translate + re-save in place.
  onRetranslate: (article: Article) => void;
  // URL currently re-translating (that card shows the spinner)...
  retranslatingUrl: string | null;
  // ...while any in-flight operation (sync/import/re-validate) disables all.
  retranslateDisabled: boolean;
  // Archive-wide search state
  searchInput: string;
  activeQuery: string;
  isSearchMode: boolean;
  searchTotal: number;
  searchTerms: string[];
  isSearching: boolean;
  searchError: boolean;
  onSearchInputChange: (value: string) => void;
  onSearchSubmit: () => void;
  onSearchClear: () => void;
  onRetrySearch: () => void;
}

export default function ArchiveList({
  startDate,
  setStartDate,
  endDate,
  setEndDate,
  activeTab,
  setActiveTab,
  archivedArticles,
  newlySynced,
  needsReview,
  listArticles,
  currentPage,
  setCurrentPage,
  pageSize,
  totalPages,
  loadingInitial,
  archiveError,
  onRetryArchive,
  scrollContainerRef,
  openArticle,
  isAuthed,
  onRetranslate,
  retranslatingUrl,
  retranslateDisabled,
  searchInput,
  activeQuery,
  isSearchMode,
  searchTotal,
  searchTerms,
  isSearching,
  searchError,
  onSearchInputChange,
  onSearchSubmit,
  onSearchClear,
  onRetrySearch,
}: ArchiveListProps) {
  function goToPage(page: number) {
    setCurrentPage(page);
    // Jump back to the top of the list so the new page starts in view.
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <section
      className={`${
        isAuthed ? "lg:col-span-6" : "lg:col-span-12"
      } flex flex-col space-y-4 lg:sticky lg:top-24 h-auto lg:h-[calc(100vh-140px)] min-h-125`}
    >
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-widest text-teal-400 font-mono">
            คลังบทความ
          </h2>
          <p className="text-3xs text-slate-500 font-sans mt-0.5">
            Archive Library & Index Ledger
          </p>
        </div>
        <DateRangePicker
          startDate={startDate}
          setStartDate={setStartDate}
          endDate={endDate}
          setEndDate={setEndDate}
          align="left"
          size="sm"
        />
      </div>

      <div className="space-y-1.5">
        <div className="relative">
          <svg
            aria-hidden="true"
            className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
            />
          </svg>
          <input
            type="search"
            value={searchInput}
            onChange={(e) => onSearchInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onSearchSubmit();
              } else if (e.key === "Escape" && searchInput) {
                e.preventDefault();
                onSearchClear();
              }
            }}
            placeholder="พิมพ์ค้นหาบทความทั้งคลัง (ชื่อเรื่องไทย/อังกฤษ, หมวดหมู่, PureInsight)..."
            aria-label="ค้นหาบทความในคลังทั้งหมด"
            className="w-full bg-[#0c1220]/60 border border-slate-900 rounded-xl pl-10 pr-9 py-2.5 text-xs text-slate-200 placeholder:text-slate-500 hover:border-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500/50 focus:border-teal-500/30 transition-all font-sans"
          />
          {searchInput && (
            <button
              type="button"
              onClick={onSearchClear}
              aria-label="ล้างคำค้นหา"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-500 hover:text-slate-200 hover:bg-slate-800/60 transition-colors cursor-pointer"
            >
              <svg
                aria-hidden="true"
                className="w-3.5 h-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          )}
        </div>
        {!isSearchMode && searchInput.trim().length === 1 && (
          <p className="text-4xs text-slate-500 font-sans pl-1">
            พิมพ์อย่างน้อย 2 ตัวอักษร หรือกด Enter เพื่อค้นหา
          </p>
        )}
      </div>

      {isSearchMode ? (
        <div className="flex items-center justify-between gap-2 bg-teal-500/10 border border-teal-500/20 px-3.5 py-2 rounded-xl">
          <div className="text-xs font-sans text-teal-300 min-w-0 truncate">
            <span>ผลการค้นหาทั้งคลัง: </span>
            <span className="font-bold text-teal-200">
              &ldquo;{activeQuery}&rdquo;
            </span>
            {!isSearching && !searchError && (
              <span className="text-teal-400/80 ml-1.5 font-mono text-3xs">
                {searchTotal > listArticles.length
                  ? `(แสดง ${listArticles.length} จาก ${searchTotal} รายการ)`
                  : `(${searchTotal} รายการ)`}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onSearchClear}
            className="text-3xs font-sans font-semibold text-teal-300 hover:text-teal-100 px-2 py-0.5 rounded-md hover:bg-teal-500/15 transition-colors cursor-pointer shrink-0"
          >
            ล้างคำค้น
          </button>
        </div>
      ) : (
        <div className="flex bg-[#0c1220]/60 p-1 border border-slate-900 rounded-xl">
          <button
            type="button"
            aria-pressed={activeTab === "archived"}
            onClick={() => setActiveTab("archived")}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
              activeTab === "archived"
                ? "bg-[#14b8a6]/10 text-teal-400 font-bold border border-teal-500/15"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            ช่วงวันที่เลือก ({archivedArticles.length})
          </button>
          {/* Operator-only views — hidden from logged-out visitors (and so is the
              sync that fills them). The clamp in app/page.tsx keeps a signed-out
              session on "archived". */}
          {isAuthed && (
            <>
              <button
                type="button"
                aria-pressed={activeTab === "newly-synced"}
                onClick={() => setActiveTab("newly-synced")}
                className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                  activeTab === "newly-synced"
                    ? "bg-[#14b8a6]/10 text-teal-400 font-bold border border-teal-500/15"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                แปลรอบนี้ ({newlySynced.length})
              </button>
              <button
                type="button"
                aria-pressed={activeTab === "needs-review"}
                onClick={() => setActiveTab("needs-review")}
                className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                  activeTab === "needs-review"
                    ? "bg-red-500/10 text-red-300 font-bold border border-red-500/20"
                    : needsReview.length > 0
                      ? "text-red-300/80 hover:text-red-200"
                      : "text-slate-400 hover:text-slate-200"
                }`}
              >
                ต้องตรวจสอบ ({needsReview.length})
              </button>
            </>
          )}
        </div>
      )}

      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto scrollbar-thin pr-1 space-y-3 pb-6"
      >
        {isSearchMode && isSearching ? (
          <div className="h-62.5 flex flex-col items-center justify-center text-slate-500 space-y-3">
            <svg
              aria-hidden="true"
              className="animate-spin h-6 w-6 text-teal-500/70"
              viewBox="0 0 24 24"
              fill="none"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
              />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
              />
            </svg>
            <span className="text-3xs uppercase tracking-wider text-slate-500 font-mono">
              กำลังค้นหาจากคลังทั้งหมด...
            </span>
          </div>
        ) : isSearchMode && searchError ? (
          <div className="h-50 flex flex-col items-center justify-center text-center p-6 border border-dashed border-red-500/30 rounded-2xl text-slate-400 space-y-3">
            <span className="text-xs font-sans text-red-300/90">
              ค้นหาไม่สำเร็จ — เซิร์ฟเวอร์ไม่ตอบสนอง
            </span>
            <button
              type="button"
              onClick={onRetrySearch}
              className="text-3xs font-mono uppercase tracking-wider px-3 py-1.5 rounded-lg border border-teal-500/30 text-teal-400 hover:bg-teal-500/10 transition-colors cursor-pointer"
            >
              ลองอีกครั้ง
            </button>
          </div>
        ) : isSearchMode && listArticles.length === 0 ? (
          <div className="h-50 flex flex-col items-center justify-center text-center p-6 border border-dashed border-slate-900 rounded-2xl text-slate-500 space-y-2">
            <span className="text-xs font-sans">
              ไม่พบบทความที่ตรงกับ &ldquo;{activeQuery}&rdquo; ในคลังบทความทั้งหมด
            </span>
            <span className="text-4xs text-slate-600 font-sans">
              ลองค้นหาด้วยคำสั้นลง ชื่อภาษาอังกฤษ หรือชื่อหมวดหมู่
            </span>
          </div>
        ) : !isSearchMode && loadingInitial && activeTab === "archived" ? (
          <div className="h-62.5 flex flex-col items-center justify-center text-slate-500 space-y-3">
            <svg
              aria-hidden="true"
              className="animate-spin h-6 w-6 text-teal-500/70"
              viewBox="0 0 24 24"
              fill="none"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
              />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
              />
            </svg>
            <span className="text-3xs uppercase tracking-wider text-slate-500 font-mono">
              กำลังเชื่อมต่อข้อมูลคลัง...
            </span>
          </div>
        ) : !isSearchMode && activeTab === "archived" && archiveError ? (
          <div className="h-50 flex flex-col items-center justify-center text-center p-6 border border-dashed border-red-500/30 rounded-2xl text-slate-400 space-y-3">
            <span className="text-xs font-sans text-red-300/90">
              โหลดคลังบทความไม่สำเร็จ — เซิร์ฟเวอร์ไม่ตอบสนอง
            </span>
            <button
              type="button"
              onClick={onRetryArchive}
              className="text-3xs font-mono uppercase tracking-wider px-3 py-1.5 rounded-lg border border-teal-500/30 text-teal-400 hover:bg-teal-500/10 transition-colors cursor-pointer"
            >
              ลองอีกครั้ง
            </button>
          </div>
        ) : !isSearchMode &&
          activeTab === "archived" &&
          archivedArticles.length === 0 ? (
          <div className="h-50 flex flex-col items-center justify-center text-center p-6 border border-dashed border-slate-900 rounded-2xl text-slate-500">
            <span className="text-xs font-sans">
              ไม่พบบทความสำหรับช่วงวันที่ระบุ — เลือกวันที่เพื่อดูย้อนหลัง
            </span>
          </div>
        ) : !isSearchMode &&
          activeTab === "newly-synced" &&
          newlySynced.length === 0 ? (
          <div className="h-50 flex flex-col items-center justify-center text-center p-6 border border-dashed border-slate-900 rounded-2xl text-slate-500">
            <span className="text-xs font-sans">
              ยังไม่มีบทความที่ดึงใหม่ในเซสชันนี้
            </span>
          </div>
        ) : !isSearchMode &&
          activeTab === "needs-review" &&
          needsReview.length === 0 ? (
          <div className="h-50 flex flex-col items-center justify-center text-center p-6 border border-dashed border-slate-900 rounded-2xl text-slate-500">
            <span className="text-xs font-sans">
              ไม่มีบทความที่ต้องตรวจสอบในช่วงนี้ — เนื้อหาผ่านการตรวจครบถ้วน
            </span>
          </div>
        ) : (
          <>
            {listArticles
              .slice((currentPage - 1) * pageSize, currentPage * pageSize)
              .map((article: Article, idx: number) => (
                // Wrapper div so the re-translate action can sit next to the
                // card — the card itself is a <button>, and a button may not
                // nest inside another button.
                <div
                  key={article.filePath ?? article.url ?? idx}
                  className="animate-fade-in"
                >
                  <button
                    type="button"
                    disabled={!article.filePath}
                    onClick={() =>
                      article.filePath && openArticle(article.filePath)
                    }
                    className="w-full text-left p-4 rounded-xl bg-[#0c1220]/30 border border-slate-900 hover:border-teal-500/30 hover:bg-[#0c1220]/60 transition-all duration-300 group cursor-pointer shadow-xs active:scale-[0.99] disabled:cursor-default focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/50"
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-3xs font-mono bg-slate-900/80 px-2 py-0.5 rounded text-slate-400 border border-slate-800 shrink-0">
                          {article.date}
                        </span>
                        {getArticleSource(article.url) === "pureinsight" && (
                          <span className="text-3xs font-mono px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20 shrink-0">
                            PureInsight
                          </span>
                        )}
                        {article.category && (
                          <span className="text-3xs font-sans px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-400/90 border border-indigo-500/15 truncate">
                            {article.category}
                          </span>
                        )}
                        {article.subcategory && (
                          <span className="text-3xs font-sans px-2 py-0.5 rounded bg-teal-500/10 text-teal-400/90 border border-teal-500/15 truncate">
                            {article.subcategory}
                          </span>
                        )}
                        {article.status === "FAILED" && (
                          <span className="text-3xs font-mono px-2 py-0.5 rounded bg-red-500/10 text-red-300 border border-red-500/20 shrink-0">
                            ต้องตรวจ
                          </span>
                        )}
                      </div>
                      <svg
                        aria-hidden="true"
                        className="w-3.5 h-3.5 text-slate-600 group-hover:text-teal-400 transition-colors"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25"
                        />
                      </svg>
                    </div>
                    <h3 className="text-sm font-display font-bold text-slate-100 leading-relaxed group-hover:text-teal-400 transition-colors line-clamp-2">
                      {isSearchMode ? (
                        <HighlightedText
                          text={article.title_th}
                          terms={searchTerms}
                        />
                      ) : (
                        article.title_th
                      )}
                    </h3>
                    <p className="text-3xs text-slate-500 font-sans line-clamp-1 mt-1.5 italic group-hover:text-slate-400 transition-colors">
                      {isSearchMode ? (
                        <HighlightedText
                          text={article.title_en}
                          terms={searchTerms}
                        />
                      ) : (
                        article.title_en
                      )}
                    </p>
                    {article.status === "FAILED" && failureText(article) && (
                      <p className="text-3xs text-red-300/80 font-sans line-clamp-2 mt-2 leading-relaxed">
                        ⚠ {failureText(article)}
                      </p>
                    )}
                  </button>
                  {/* One-click repair, only where the admin works the failure
                    list. On a PASS the card drops out of this tab on its own. */}
                  {isAuthed &&
                    !isSearchMode &&
                    activeTab === "needs-review" &&
                    article.status === "FAILED" && (
                      <button
                        type="button"
                        onClick={() => onRetranslate(article)}
                        disabled={retranslateDisabled}
                        className="w-full mt-1.5 py-2 px-3 rounded-lg border border-amber-500/20 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 hover:text-amber-200 transition-all duration-300 text-3xs font-bold font-sans flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {retranslatingUrl === article.url ? (
                          <>
                            <svg
                              className="animate-spin h-3.5 w-3.5"
                              fill="none"
                              viewBox="0 0 24 24"
                            >
                              <circle
                                className="opacity-25"
                                cx="12"
                                cy="12"
                                r="10"
                                stroke="currentColor"
                                strokeWidth="4"
                              />
                              <path
                                className="opacity-75"
                                fill="currentColor"
                                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                              />
                            </svg>
                            กำลังแปลใหม่และบันทึกทับ...
                          </>
                        ) : (
                          <>
                            <svg
                              className="w-3.5 h-3.5"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.2"
                              viewBox="0 0 24 24"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99"
                              />
                            </svg>
                            แปลใหม่และบันทึกทับ
                          </>
                        )}
                      </button>
                    )}
                </div>
              ))}
            {totalPages > 1 && (
              <div className="pt-2 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => goToPage(currentPage - 1)}
                  disabled={currentPage <= 1}
                  className="text-3xs font-mono uppercase tracking-wider px-3 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:border-teal-500/30 hover:text-teal-400 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default disabled:hover:border-slate-800 disabled:hover:text-slate-400"
                >
                  ← ก่อนหน้า
                </button>
                <span className="text-3xs text-slate-500 font-mono uppercase tracking-wider shrink-0">
                  หน้า {currentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => goToPage(currentPage + 1)}
                  disabled={currentPage >= totalPages}
                  className="text-3xs font-mono uppercase tracking-wider px-3 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:border-teal-500/30 hover:text-teal-400 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default disabled:hover:border-slate-800 disabled:hover:text-slate-400"
                >
                  ถัดไป →
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
