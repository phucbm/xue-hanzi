"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import { toast } from "sonner";
import { AppLayout } from "@/components/layout/AppLayout";
import { ContentArea } from "@/components/layout/content-area";
import { getWordEntries } from "@/app/actions";
import { upsertFlashcardOnView } from "@/app/actions/flashcards";
import { useHistory } from "@/hooks/useHistory";
import { wordKey, type WordEntry } from "@/core/types";

interface WordDetailPageProps {
  simp: string;
}

export function WordDetailPage({ simp }: WordDetailPageProps) {
  const [entries, setEntries] = useState<WordEntry[]>([]);
  const [activeTab, setActiveTab] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);

  const {
    history,
    addWordEntry,
    addSearchEntry,
    removeEntry,
    clearHistory,
    loggedIn,
    isSynced,
    isSyncing,
    authenticate,
    logout,
  } = useHistory();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getWordEntries(simp)
      .then((result) => {
        if (cancelled) return;
        setEntries(result);
        if (result[0]) setActiveTab(wordKey(result[0]));
      })
      .catch((e) => toast.error(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [simp]);

  const hasTrackedRef = useRef(false);
  useEffect(() => {
    if (hasTrackedRef.current || entries.length === 0) return;
    hasTrackedRef.current = true;
    addWordEntry(wordKey(entries[0]));
    void upsertFlashcardOnView(wordKey(entries[0]));
  }, [entries, addWordEntry]);

  const openWord = useCallback((newSimp: string) => {
    window.location.href = `/word/${encodeURIComponent(newSimp)}`;
  }, []);

  const handleTabChange = useCallback((tab: string) => {
    setActiveTab(tab);
  }, []);

  return (
    <AppLayout
      onSearchSelect={openWord}
      history={history}
      onSearchQuery={addSearchEntry}
      onHistoryRemove={removeEntry}
      onHistoryClear={clearHistory}
      loggedIn={loggedIn}
      isSynced={isSynced}
      isSyncing={isSyncing}
      onAuthenticate={authenticate}
      onLogout={logout}
    >
      <ContentArea
        entries={entries}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        onWordClick={openWord}
        loading={loading}
      />
    </AppLayout>
  );
}
