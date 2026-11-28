"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Article } from "@/components/types";

const DEBOUNCE_MS = 300;
const MIN_AUTO_SEARCH_LEN = 2;

function syncQueryParam(query: string) {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  const current = params.get("q") ?? "";
  if (current === query) return;
  if (query) {
    params.set("q", query);
  } else {
    params.delete("q");
  }
  const qs = params.toString();
  const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  window.history.replaceState(window.history.state, "", nextUrl);
}

/**
 * Owns archive-wide article search: controlled input, debounced live query
 * (>= 2 chars) + immediate Enter submit (>= 1 char), `?q=` URL synchronization
 * (cooperating with `?article=`), and abort-safe `/api/search` fetching.
 */
export function useArticleSearch(addLog: (message: string) => void) {
  const [searchInput, setSearchInput] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Article[]>([]);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searchTerms, setSearchTerms] = useState<string[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [searchNonce, setSearchNonce] = useState(0);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydratedRef = useRef(false);

  // Hydrate initial `?q=` from the URL on mount and follow browser back/forward.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialQ = (params.get("q") ?? "").trim();
    if (initialQ) {
      setTimeout(() => {
        setSearchInput(initialQ);
        setActiveQuery(initialQ);
      }, 0);
    }
    hydratedRef.current = true;

    function handlePopState() {
      const p = new URLSearchParams(window.location.search);
      const q = (p.get("q") ?? "").trim();
      setSearchInput(q);
      setActiveQuery(q);
    }

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // Debounce live typing into activeQuery.
  const handleSearchInputChange = useCallback((value: string) => {
    setSearchInput(value);
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }

    const trimmed = value.trim();
    if (!trimmed) {
      setActiveQuery("");
      setSearchResults([]);
      setSearchTotal(0);
      setSearchTerms([]);
      setSearchError(false);
      syncQueryParam("");
      return;
    }

    if (trimmed.length >= MIN_AUTO_SEARCH_LEN) {
      debounceRef.current = setTimeout(() => {
        setActiveQuery(trimmed);
        syncQueryParam(trimmed);
      }, DEBOUNCE_MS);
    }
  }, []);

  // Explicit submit (Enter key) allows 1-char queries and skips the debounce.
  const submitSearch = useCallback(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    const trimmed = searchInput.trim();
    if (!trimmed) {
      setActiveQuery("");
      setSearchResults([]);
      setSearchTotal(0);
      setSearchTerms([]);
      setSearchError(false);
      syncQueryParam("");
      return;
    }
    setActiveQuery(trimmed);
    setSearchNonce((n) => n + 1);
    syncQueryParam(trimmed);
  }, [searchInput]);

  const clearSearch = useCallback(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    setSearchInput("");
    setActiveQuery("");
    setSearchResults([]);
    setSearchTotal(0);
    setSearchTerms([]);
    setSearchError(false);
    setIsSearching(false);
    syncQueryParam("");
  }, []);

  const retrySearch = useCallback(() => {
    if (!activeQuery) return;
    setSearchNonce((n) => n + 1);
  }, [activeQuery]);

  // Cleanup any pending debounce timer on unmount.
  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  // Fetch /api/search whenever activeQuery (or retry nonce) changes.
  useEffect(() => {
    if (!activeQuery) return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        setIsSearching(true);
        setSearchError(false);

        const res = await fetch(
          `/api/search?q=${encodeURIComponent(activeQuery)}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;

        if (res.ok) {
          const data = await res.json();
          if (controller.signal.aborted) return;
          setSearchResults(Array.isArray(data?.articles) ? data.articles : []);
          setSearchTotal(typeof data?.total === "number" ? data.total : 0);
          setSearchTerms(Array.isArray(data?.terms) ? data.terms : []);
        } else {
          setSearchError(true);
          addLog(`❌ ค้นหาบทความล้มเหลว (สถานะ ${res.status})`);
        }
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return;
        console.error(e);
        setSearchError(true);
        addLog("❌ ไม่สามารถติดต่อเซิร์ฟเวอร์เพื่อค้นหาบทความได้");
      } finally {
        if (!controller.signal.aborted) setIsSearching(false);
      }
    }, 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeQuery, searchNonce, addLog]);

  return {
    searchInput,
    activeQuery,
    isSearchMode: activeQuery.length > 0,
    searchResults,
    searchTotal,
    searchTerms,
    isSearching,
    searchError,
    handleSearchInputChange,
    submitSearch,
    clearSearch,
    retrySearch,
  };
}
