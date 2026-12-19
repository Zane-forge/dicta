import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "../../components/Button";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import type { GlassMenuEntry } from "../../components/GlassDropdownMenu";
import { Toaster, type ToastNotice } from "../../components/Toaster";
import { copy, notebookWrongCount } from "../../copy";
import { formatCompactPaperOriginLabel, formatPaperOriginLabel } from "../../lib/exam";
import { HeaderAppearanceActions } from "../../features/home/AppearanceToggle";
import { Sidebar } from "../../features/home/Sidebar";
import {
  BookmarkIcon,
  NotebookShell,
  PaperDetailView,
  SentenceDetailView,
  useMediaClipPlayer,
  useNotebookData,
  useNotebookViewState,
  DialoguePracticeCard,
  WordDetailView,
  type NotebookListRowData,
  type PendingUndo,
} from "../../features/notebook";
import {
  derivePaperItems,
  deriveSentenceItems,
  deriveWordItems,
  loadNotebookLinks,
  saveNotebookLinks,
  setSavedPaperQuestion,
  type MediaClipSpec,
  type NotebookRedoRecord,
  type PaperKindFilter,
  type PaperViewItem,
  type RemoveAction,
  type SourceFilter,
} from "../../lib/notebook";
import { formatLocalIso } from "../../lib/papers/storage";
import { getLearningStorage } from "../../lib/sync/scopedStorage";

const SOURCE_OPTIONS: readonly GlassMenuEntry[] = [
  { value: "all", label: copy.notebookFilterAllSources },
  { value: "intensive", label: copy.notebookFilterIntensive },
  { value: "paper", label: copy.notebookFilterPaper },
];

const PAPER_KIND_OPTIONS: readonly GlassMenuEntry[] = [
  { value: "all", label: copy.notebookFilterAllKinds },
  { value: "completion", label: copy.paperKindCompletion },
  { value: "choice", label: copy.paperKindChoice },
  { value: "matching", label: copy.paperKindMatching },
  { value: "map", label: copy.paperKindMap },
];

function optionLabel(items: readonly GlassMenuEntry[], value: string): string {
  return items.find((item) => item.value === value)?.label ?? items[0]?.label ?? "";
}

function paperRowTitle(item: PaperViewItem): string {
  const q =
    item.numbers.length === 1 ? String(item.numbers[0]) : `${item.numbers[0]}–${item.numbers[item.numbers.length - 1]}`;
  return formatCompactPaperOriginLabel(
    { bookId: item.bookId, bookNumber: item.bookNumber },
    item.test,
    item.part,
    q,
  );
}

function paperDetailTitle(item: PaperViewItem): string {
  const q =
    item.numbers.length === 1 ? String(item.numbers[0]) : `${item.numbers[0]}–${item.numbers[item.numbers.length - 1]}`;
  return formatPaperOriginLabel(
    { bookId: item.bookId, bookNumber: item.bookNumber },
    item.test,
    item.part,
    q,
  );
}

function paperRowSecondary(item: PaperViewItem) {
  if (item.mastered) return copy.notebookMasteredTag;
  if (item.wrongCount > 0) {
    return item.latestStatus === "unanswered" ? copy.notebookUnansweredTag : notebookWrongCount(item.wrongCount);
  }
  return (
    <>
      <BookmarkIcon />
      <span>{copy.notebookSaved}</span>
    </>
  );
}

export function NotebookPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const data = useNotebookData();
  const view = useNotebookViewState();
  const [practicing, setPracticing] = useState(false);
  const [wordsCollapsed, setWordsCollapsed] = useState(() => !searchParams.get("word"));
  const [pendingUndo, setPendingUndo] = useState<PendingUndo | null>(null);
  const [notice, setNotice] = useState<ToastNotice | null>(null);

  const requestedWordId = searchParams.get("word");
  useEffect(() => {
    if (!requestedWordId) return;
    setWordsCollapsed(false);
    view.setTab("word");
    view.setFilter("all");
    view.setQuery("");
    view.setSelectedId(requestedWordId);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("word");
    setSearchParams(nextParams, { replace: true });
  }, [requestedWordId, searchParams, setSearchParams, view.setTab, view.setFilter, view.setQuery, view.setSelectedId]);

  const tab = view.state.tab;
  const currentTabState = view.state[tab];

  const wordItems = useMemo(
    () =>
      deriveWordItems({
        notebook: data.notebook,
        links: data.links,
        sources: data.sources,
        sourceFilter: view.state.word.filter as SourceFilter,
        query: view.state.word.query,
      }),
    [data.notebook, data.links, data.sources, view.state.word.filter, view.state.word.query],
  );

  const sentenceItems = useMemo(
    () =>
      deriveSentenceItems({
        notebook: data.notebook,
        links: data.links,
        sources: data.sources,
        sourceFilter: view.state.sentence.filter as SourceFilter,
        query: view.state.sentence.query,
      }),
    [data.notebook, data.links, data.sources, view.state.sentence.filter, view.state.sentence.query],
  );

  const paperItems = useMemo(
    () =>
      derivePaperItems({
        activity: data.activity,
        links: data.links,
        sources: data.sources,
        kindFilter: view.state.paper.filter as PaperKindFilter,
        query: view.state.paper.query,
      }),
    [data.activity, data.links, data.sources, view.state.paper.filter, view.state.paper.query],
  );

  const activeIds = useMemo(() => {
    if (tab === "word") return wordItems.map((i) => i.id);
    if (tab === "sentence") return sentenceItems.map((i) => i.id);
    return paperItems.map((i) => i.id);
  }, [tab, wordItems, sentenceItems, paperItems]);

  const selectedId =
    currentTabState.selectedId && activeIds.includes(currentTabState.selectedId)
      ? currentTabState.selectedId
      : (activeIds[0] ?? null);

  const activeWord = tab === "word" ? (wordItems.find((i) => i.id === selectedId) ?? null) : null;
  const activeSentence = tab === "sentence" ? (sentenceItems.find((i) => i.id === selectedId) ?? null) : null;
  const activePaper = tab === "paper" ? (paperItems.find((i) => i.id === selectedId) ?? null) : null;

  const activeClips = useMemo<MediaClipSpec[]>(() => {
    if (activeWord) return activeWord.occurrences.flatMap((o) => (o.clip ? [o.clip] : []));
    if (activeSentence) return activeSentence.clip ? [activeSentence.clip] : [];
    if (activePaper?.snapshot) {
      const clips = [...activePaper.snapshot.clips];
      if (activePaper.snapshot.passageClip) clips.push(activePaper.snapshot.passageClip);
      return clips;
    }
    return [];
  }, [activeWord, activeSentence, activePaper]);

  const player = useMediaClipPlayer(activeClips);

  useEffect(() => {
    setPracticing(false);
    player.stop();
  }, [tab, selectedId, player.stop]);

  function notifyError() {
    setNotice({ tone: "error", message: copy.notebookWriteFailed, token: Date.now() });
  }

  function handleRemove(action: RemoveAction) {
    player.stop();
    const result = data.applyRemove(action);
    if (!result.ok) {
      notifyError();
      return;
    }
    if (!result.undo) return;
    setPendingUndo(result.undo);
    setNotice({
      tone: "success",
      message: copy.notebookRemoved,
      actionLabel: copy.notebookUndo,
      token: Date.now(),
    });
  }

  function handleUndo() {
    if (!pendingUndo) return;
    if (!data.applyUndo(pendingUndo)) {
      notifyError();
      return;
    }
    setPendingUndo(null);
    setNotice(null);
  }

  function handleSaveRedo(redo: NotebookRedoRecord) {
    if (!data.saveRedo(redo)) notifyError();
  }

  function handleTogglePaperBookmark(item: PaperViewItem) {
    const storage = getLearningStorage();
    const next = setSavedPaperQuestion(
      loadNotebookLinks(storage),
      {
        groupId: item.groupId,
        bookId: item.bookId,
        bookNumber: item.bookNumber,
        test: item.test,
        part: item.part,
        questionNumbers: item.numbers,
        createdAt: formatLocalIso(new Date()),
      },
      !item.bookmarked,
    );
    if (!saveNotebookLinks(next, storage)) {
      notifyError();
      return;
    }
    data.refresh();
  }

  function handleOpenPaper(groupId: string, attemptId: string | null, questionNumber: number) {
    player.stop();
    const path = attemptId
      ? `/papers/${groupId}/review/${attemptId}?q=${questionNumber}`
      : `/papers/${groupId}/review?q=${questionNumber}`;
    navigate(path, { state: { fromNotebook: true } });
  }

  const listRows: NotebookListRowData[] = useMemo(() => {
    if (tab === "word") {
      return wordItems.map((item) => {
        const masked = practicing && item.id === selectedId;
        return {
          id: item.id,
          primary: masked ? copy.notebookMaskedItem : item.answer,
          muted: masked,
          secondary: masked
            ? undefined
            : item.savedOnly
              ? (
                  <>
                    <BookmarkIcon />
                    <span>{copy.notebookSaved}</span>
                  </>
                )
              : notebookWrongCount(item.wrongCount),
        };
      });
    }
    if (tab === "sentence") {
      return sentenceItems.map((item) => {
        const masked = practicing && item.id === selectedId;
        return {
          id: item.id,
          primary: masked ? copy.notebookMaskedItem : (item.text ?? item.locationLabel),
          multiline: !masked,
          muted: masked,
        };
      });
    }
    return paperItems.map((item) => {
      const masked = practicing && item.id === selectedId;
      return {
        id: item.id,
        primary: paperRowTitle(item),
        secondary: masked ? undefined : paperRowSecondary(item),
      };
    });
  }, [tab, wordItems, sentenceItems, paperItems, practicing, selectedId]);

  const filterItems = tab === "paper" ? PAPER_KIND_OPTIONS : SOURCE_OPTIONS;
  const filterAriaLabel = tab === "paper" ? copy.notebookFilterKindLabel : copy.notebookFilterSourceLabel;
  const filterLabel = optionLabel(filterItems, currentTabState.filter);

  const hasSearch = currentTabState.query.trim().length > 0;
  const emptyText = hasSearch
    ? copy.notebookNoMatch
    : tab === "word"
      ? copy.notebookEmptyWords
      : tab === "sentence"
        ? copy.notebookEmptySentences
        : copy.notebookEmptyPapers;

  let detailTitle: string = "";
  let primaryActionLabel = "";
  let canPractice = false;

  if (activeWord) {
    detailTitle = practicing ? copy.notebookDictationHeading : activeWord.answer;
    primaryActionLabel = practicing ? copy.notebookExitPractice : copy.notebookPracticeWord;
    canPractice = true;
  } else if (activeSentence) {
    detailTitle = practicing ? copy.notebookBlindHeading : activeSentence.locationLabel;
    primaryActionLabel = practicing ? copy.notebookExitPractice : copy.notebookPracticeSentence;
    canPractice = Boolean(activeSentence.clip || activeSentence.text);
  } else if (activePaper) {
    detailTitle = paperDetailTitle(activePaper);
    primaryActionLabel = practicing ? copy.notebookExitPractice : copy.notebookPracticePaper;
    canPractice = Boolean(activePaper.snapshot);
  }

  const detailAction = canPractice ? (
    <Button
      variant="local"
      size="compact"
      onClick={() => {
        player.stop();
        setPracticing((prev) => !prev);
      }}
    >
      {primaryActionLabel}
    </Button>
  ) : null;

  const detailBody = activeWord ? (
    <WordDetailView
      item={activeWord}
      practicing={practicing}
      player={player}
      onRemove={handleRemove}
      onOpenPaper={handleOpenPaper}
      onSaveRedo={handleSaveRedo}
    />
  ) : activeSentence ? (
    <SentenceDetailView
      item={activeSentence}
      practicing={practicing}
      player={player}
      onRemove={handleRemove}
      onOpenPaper={(groupId, questionNumber) => handleOpenPaper(groupId, null, questionNumber)}
    />
  ) : activePaper ? (
    <PaperDetailView
      item={activePaper}
      practicing={practicing}
      player={player}
      onRemove={handleRemove}
      onToggleBookmark={handleTogglePaperBookmark}
      onOpenPaper={handleOpenPaper}
      onSaveRedo={handleSaveRedo}
    />
  ) : null;

  const hideWordsDetail = tab === "word" && wordsCollapsed && currentTabState.query.length === 0;

  return (
    <FullScreenLayout fill>
      <NotebookShell
        sidebar={<Sidebar current="notebook" />}
        headerAction={<HeaderAppearanceActions />}
        tab={tab}
        onTabChange={(nextTab) => {
          player.stop();
          setPracticing(false);
          view.setTab(nextTab);
        }}
        filterAriaLabel={filterAriaLabel}
        filterLabel={filterLabel}
        filterValue={currentTabState.filter}
        filterItems={filterItems}
        onFilterChange={view.setFilter}
        searchQuery={currentTabState.query}
        onSearchChange={(q) => {
          if (tab === "word" && q.length > 0 && wordsCollapsed) setWordsCollapsed(false);
          view.setQuery(q);
        }}
        listLoading={data.loading}
        listEmptyText={emptyText}
        listRows={listRows}
        selectedId={selectedId}
        onSelect={(id) => {
          if (id !== selectedId) {
            player.stop();
            setPracticing(false);
            view.setSelectedId(id);
          }
        }}
        listPreface={tab === "word" ? <DialoguePracticeCard /> : null}
        listCollapsible={tab === "word"}
        listCollapsed={hideWordsDetail}
        onToggleListCollapsed={() => setWordsCollapsed((prev) => !prev)}
        listScrollKey={`${tab}:${currentTabState.filter}:${currentTabState.query}`}
        restoreScrollTop={currentTabState.scrollTop}
        onScrollTopChange={view.setScrollTop}
        detailTitle={hideWordsDetail ? "" : detailTitle}
        detailAction={hideWordsDetail ? null : detailAction}
        detailBody={hideWordsDetail ? null : detailBody}
        detailEmptyText={hideWordsDetail ? copy.notebookWordsHiddenHint : emptyText}
        detailScrollKey={`${selectedId ?? "none"}:${practicing ? "p" : "v"}:${hideWordsDetail ? "h" : "s"}`}
      />
      <Toaster
        notice={notice}
        onClose={() => {
          setNotice(null);
          setPendingUndo(null);
        }}
        onAction={notice?.actionLabel ? handleUndo : undefined}
      />
    </FullScreenLayout>
  );
}
