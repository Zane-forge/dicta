import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  AssistantSpeechText,
  computeSpeechCycleDelayMs,
} from "../../components/AssistantSpeechText";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { GlassTabs, type GlassTabOption } from "../../components/GlassTabs";
import { DialogFrame } from "../../components/Modal";
import { ScrollArea } from "../../components/ScrollArea";
import { copy, fillTemplate } from "../../copy";
import { ApiError } from "../../lib/auth/types";
import type { ExamId } from "../../lib/exam";
import {
  createImportJob,
  fetchImportedMaterials,
  fetchImportJob,
  fetchImportQuota,
  importExamLabel,
  recognizeImportImages,
  type ImportedMaterialSummary,
  type ImportJob,
  type ImportQuotaResponse,
} from "../../lib/imports/api";
import {
  estimateImportAudioSeconds,
  IMPORT_MAX_IMAGES,
  validateImportText,
} from "../../lib/imports/wordCount";
import { CloseIcon, ImageUploadIcon, LockIcon, TextInputIcon } from "../home/icons";
import styles from "./ImportMaterialModal.module.css";

type ImportTab = "text" | "image" | "history";

interface SelectedPhoto {
  id: string;
  file: File;
  url: string;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const WAVE_HEIGHTS = [10, 18, 32, 22, 14, 26, 40, 30, 44, 34, 18, 28, 38, 24, 14, 20, 10];

const SAMPLE_PASSAGE =
  "Last September, our university library opened a quiet room where students could take a break between classes. There were no computers or desks, just a few chairs and a view of the garden.\n\n" +
  "At first, the staff expected only a handful of visitors each day. By October, nearly a hundred students were using the room every afternoon. Many said that ten minutes away from their screens helped them concentrate when they returned to their books. The library now plans to open a second room.";

function formatEstimatedDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  const parts: string[] = [];
  if (mins > 0) parts.push(`${mins} 分`);
  if (secs > 0 || mins === 0) parts.push(`${secs} 秒`);
  return parts.join(" ");
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
}

function makeRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `imp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function ImportMaterialModal({
  open,
  exam,
  onClose,
}: {
  open: boolean;
  exam: ExamId;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const auth = useOptionalAuthSync();
  const expectedUserId = auth?.user?.id;
  const examName = importExamLabel(exam);

  const [tab, setTab] = useState<ImportTab>("text");
  const [textDraft, setTextDraft] = useState("");
  const [ocrDraft, setOcrDraft] = useState("");
  const [photos, setPhotos] = useState<SelectedPhoto[]>([]);
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [confirmSample, setConfirmSample] = useState(false);
  const [selectionRange, setSelectionRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });

  const [quota, setQuota] = useState<ImportQuotaResponse | null>(null);
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<ImportJob | null>(null);
  const [showPeakHint, setShowPeakHint] = useState(false);
  const [speechTick, setSpeechTick] = useState(0);
  const [historyItems, setHistoryItems] = useState<ImportedMaterialSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyReloadToken, setHistoryReloadToken] = useState(0);

  const hostRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const ocrVersionRef = useRef(0);
  const ocrAbortRef = useRef<AbortController | null>(null);
  const photosRef = useRef<SelectedPhoto[]>([]);
  photosRef.current = photos;

  const isProofLayout = tab === "image" && photos.length > 0 && !activeJob;
  const currentText = tab === "text" ? textDraft : ocrDraft;
  const validation = useMemo(() => validateImportText(currentText), [currentText]);
  const estimatedSec = useMemo(
    () => estimateImportAudioSeconds(validation.wordCount),
    [validation.wordCount],
  );

  // Clean up object URLs on unmount.
  useEffect(() => {
    return () => {
      ocrAbortRef.current?.abort();
      for (const p of photosRef.current) {
        URL.revokeObjectURL(p.url);
      }
    };
  }, []);

  // Focus trap, Esc close, and restore focus to trigger.
  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const raf = requestAnimationFrame(() => {
      if (tab === "text" && textareaRef.current && !activeJob) {
        textareaRef.current.focus();
      } else {
        const firstFocusable = hostRef.current?.querySelector<HTMLElement>(
          'button:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        firstFocusable?.focus();
      }
    });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const container = hostRef.current;
      if (!container) return;
      const focusables = [
        ...container.querySelectorAll<HTMLElement>(
          'button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((el) => !el.hidden && el.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (event.shiftKey) {
        if (document.activeElement === first || !container.contains(document.activeElement)) {
          event.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !container.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, onClose]);

  // Fetch quota & recover any in-flight job when opened.
  useEffect(() => {
    if (!open || !expectedUserId) return;
    const controller = new AbortController();
    setQuotaLoading(true);
    void fetchImportQuota(expectedUserId, controller.signal)
      .then((res) => {
        setQuota(res);
        if (res.activeJob) {
          setActiveJob(res.activeJob);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
      })
      .finally(() => {
        setQuotaLoading(false);
      });
    return () => controller.abort();
  }, [open, expectedUserId]);

  // Cycle cute typewriter progress lines while OCR or generation is running.
  const isGenerating =
    activeJob !== null &&
    activeJob.status !== "completed" &&
    activeJob.status !== "failed";

  const isAudioStage =
    activeJob !== null &&
    (activeJob.status === "queued" || activeJob.status === "generating_audio");

  useEffect(() => {
    if (!open || !isAudioStage || !activeJob) {
      setShowPeakHint(false);
      return;
    }
    const elapsedMs = Math.max(0, Date.now() - activeJob.createdAt);
    const remainingMs = Math.max(0, 15_000 - elapsedMs);
    if (remainingMs === 0) {
      setShowPeakHint(true);
      return;
    }
    setShowPeakHint(false);
    const timer = window.setTimeout(() => setShowPeakHint(true), remainingMs);
    return () => window.clearTimeout(timer);
  }, [open, isAudioStage, activeJob?.id, activeJob?.createdAt]);

  useEffect(() => {
    setSpeechTick(0);
  }, [open, ocrBusy, isGenerating, activeJob?.status]);

  const ocrSpeechText = useMemo(() => {
    const lines =
      photos.length > 1
        ? [
            fillTemplate(copy.importOcrSpeechMultiFirst, { count: photos.length }),
            ...copy.importOcrSpeechLines.slice(1),
          ]
        : copy.importOcrSpeechLines;
    return lines[speechTick % lines.length] ?? copy.importOcrRecognizing;
  }, [photos.length, speechTick]);

  const generationSpeechText = useMemo(() => {
    if (!activeJob || activeJob.status === "failed" || activeJob.status === "completed") {
      return "";
    }
    if (activeJob.status === "generating_questions") {
      return fillTemplate(
        copy.importStageQuestionsLines[speechTick % copy.importStageQuestionsLines.length] ??
          copy.importStageQuestionsLines[0]!,
        { exam: examName },
      );
    }
    return fillTemplate(
      copy.importStageAudioLines[speechTick % copy.importStageAudioLines.length] ??
        copy.importStageAudioLines[0]!,
      { count: activeJob.wordCount },
    );
  }, [activeJob, examName, speechTick]);

  const activeSpeechText = ocrBusy ? ocrSpeechText : isGenerating ? generationSpeechText : "";

  useEffect(() => {
    if (!open || !activeSpeechText) return;
    const delayMs = computeSpeechCycleDelayMs(activeSpeechText);
    const timer = window.setTimeout(() => {
      setSpeechTick((n) => n + 1);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [open, activeSpeechText, speechTick]);

  // Load user's imported material history when the history tab is active.
  useEffect(() => {
    if (!open || tab !== "history" || !expectedUserId) return;
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError(null);
    void fetchImportedMaterials(expectedUserId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setHistoryItems(res.items);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setHistoryError(err instanceof Error ? err.message : copy.importHistoryLoadFailed);
      })
      .finally(() => {
        if (!controller.signal.aborted) setHistoryLoading(false);
      });
    return () => controller.abort();
  }, [open, tab, expectedUserId, historyReloadToken]);

  // Poll active job status until completed or failed.
  useEffect(() => {
    if (!open || !activeJob || !expectedUserId) return;
    if (activeJob.status === "completed") {
      if (activeJob.materialId) {
        const targetId = activeJob.materialId;
        setActiveJob(null);
        onClose();
        navigate(`/imported/${targetId}`);
      }
      return;
    }
    if (activeJob.status === "failed") return;

    const controller = new AbortController();
    const timer = window.setInterval(() => {
      void fetchImportJob(activeJob.id, expectedUserId, controller.signal)
        .then((res) => {
          setActiveJob(res.job);
          if (res.job.status === "completed") {
            void fetchImportQuota(expectedUserId).then(setQuota).catch(() => {});
          }
        })
        .catch(() => {
          // Transient polling error; keep polling next tick.
        });
    }, 1800);

    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [open, activeJob, expectedUserId, navigate, onClose]);

  const runOcr = useCallback(
    async (targetPhotos: readonly SelectedPhoto[]) => {
      ocrAbortRef.current?.abort();
      const version = ++ocrVersionRef.current;
      if (targetPhotos.length === 0) {
        setOcrBusy(false);
        setOcrError(null);
        return;
      }
      const controller = new AbortController();
      ocrAbortRef.current = controller;
      setOcrBusy(true);
      setOcrError(null);
      setSubmitError(null);

      try {
        const payload = await Promise.all(
          targetPhotos.map(async (photo) => ({
            data: await fileToBase64(photo.file),
            mimeType: photo.file.type || "image/png",
          })),
        );
        if (ocrVersionRef.current !== version) return;
        const result = await recognizeImportImages(payload, expectedUserId, controller.signal);
        if (ocrVersionRef.current !== version) return;
        setOcrDraft(result.text);
        setOcrError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (ocrVersionRef.current !== version) return;
        if (err instanceof ApiError && err.status === 401) {
          onClose();
          auth?.openAuthModal();
          return;
        }
        setOcrError(err instanceof Error ? err.message : "图片识别失败，请重试");
      } finally {
        if (ocrVersionRef.current === version) {
          setOcrBusy(false);
        }
      }
    },
    [auth, expectedUserId, onClose],
  );

  const acceptFiles = useCallback(
    (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      const replaceAll = photosRef.current.length >= IMPORT_MAX_IMAGES;
      const basePhotos = replaceAll ? [] : photosRef.current;

      if (basePhotos.length + incoming.length > IMPORT_MAX_IMAGES) {
        setFileError(copy.importImageInvalid);
        return;
      }
      for (const file of incoming) {
        if (!ALLOWED_MIMES.has(file.type)) {
          setFileError(copy.importImageInvalid);
          return;
        }
        if (file.size > MAX_IMAGE_BYTES) {
          setFileError(copy.importImageTooLarge);
          return;
        }
      }

      setFileError(null);
      if (replaceAll) {
        for (const p of photosRef.current) URL.revokeObjectURL(p.url);
      }
      const nextAdded: SelectedPhoto[] = incoming.map((file) => ({
        id: makeRequestId(),
        file,
        url: URL.createObjectURL(file),
      }));
      const nextPhotos = [...basePhotos, ...nextAdded];
      setPhotos(nextPhotos);
      setActivePhotoIndex(basePhotos.length);
      setTab("image");
      void runOcr(nextPhotos);
    },
    [runOcr],
  );

  // Support pasting screenshots directly while modal is open (when not in job view).
  useEffect(() => {
    if (!open || activeJob) return;
    function handlePaste(event: ClipboardEvent) {
      const files = event.clipboardData?.files;
      if (!files || files.length === 0) return;
      const imageFiles = Array.from(files).filter((f) => f.type.startsWith("image/"));
      if (imageFiles.length === 0) return;
      event.preventDefault();
      acceptFiles(imageFiles);
    }
    document.addEventListener("paste", handlePaste);
    return () => document.removeEventListener("paste", handlePaste);
  }, [open, activeJob, acceptFiles]);

  if (!open) return null;

  const tabs: readonly GlassTabOption<ImportTab>[] = [
    { value: "text", label: copy.importTabText, icon: <TextInputIcon /> },
    { value: "image", label: copy.importTabImage, icon: <ImageUploadIcon /> },
    { value: "history", label: copy.importTabHistory },
  ];

  function handleRemovePhoto(idx: number) {
    const target = photos[idx];
    if (!target) return;
    URL.revokeObjectURL(target.url);
    const nextPhotos = photos.filter((_, i) => i !== idx);
    setPhotos(nextPhotos);
    setActivePhotoIndex(Math.max(0, Math.min(idx, nextPhotos.length - 1)));
    setFileError(null);
    if (nextPhotos.length === 0) {
      ocrAbortRef.current?.abort();
      ocrVersionRef.current += 1;
      setOcrBusy(false);
      setOcrError(null);
      setOcrDraft("");
    } else {
      void runOcr(nextPhotos);
    }
  }

  function handleFillSample() {
    if (textDraft.trim().length > 0 && textDraft.trim() !== SAMPLE_PASSAGE.trim()) {
      setConfirmSample(true);
      return;
    }
    setTextDraft(SAMPLE_PASSAGE);
    setConfirmSample(false);
    setSubmitError(null);
  }

  function handleUseSelection() {
    const el = textareaRef.current;
    if (!el) return;
    const { selectionStart, selectionEnd } = el;
    if (selectionEnd <= selectionStart) {
      el.focus();
      return;
    }
    const clipped = el.value.slice(selectionStart, selectionEnd).trim();
    if (tab === "text") setTextDraft(clipped);
    else setOcrDraft(clipped);
    setSelectionRange({ start: 0, end: 0 });
  }

  async function handleSubmit() {
    if (tab === "history") return;
    if (!validation.ok || ocrBusy || submitting) return;
    if (quota && quota.remaining <= 0) return;

    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await createImportJob(
        {
          exam,
          sourceType: tab,
          text: currentText,
          requestId: makeRequestId(),
        },
        expectedUserId,
      );
      setQuota(res.quota);
      setActiveJob(res.job);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onClose();
        auth?.openAuthModal();
        return;
      }
      setSubmitError(err instanceof Error ? err.message : "提交失败，请重试");
      if (err instanceof ApiError && err.code === "IMPORT_QUOTA_EXCEEDED") {
        setQuota((prev) => (prev ? { ...prev, remaining: 0 } : prev));
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    if (activeJob) return;
    if (event.dataTransfer?.files?.length) {
      acceptFiles(event.dataTransfer.files);
    }
  }

  const quotaExhausted = quota !== null && quota.remaining <= 0;
  const canSubmit = validation.ok && !ocrBusy && !submitting && !quotaExhausted;
  const showClipButton =
    validation.reason === "too_long" && selectionRange.end > selectionRange.start;

  let estimateText: string = copy.importWordHint;
  if (validation.reason === "too_short") {
    estimateText = fillTemplate(copy.importWordTooShort, { diff: validation.diff });
  } else if (validation.reason === "too_long") {
    estimateText = fillTemplate(copy.importWordTooLong, { diff: validation.diff });
  } else if (validation.reason === "ok") {
    estimateText = fillTemplate(copy.importEstimateDuration, {
      duration: formatEstimatedDuration(estimatedSec),
    });
  }

  const disabledReason = ocrBusy
    ? copy.importOcrRecognizing
    : quotaExhausted
      ? copy.importQuotaExhausted
      : !validation.ok
        ? estimateText
        : undefined;

  const activePhoto = photos[activePhotoIndex];

  const renderProgress = () => {
    if (!activeJob) return null;
    const isFailed = activeJob.status === "failed";
    const isQuestions = activeJob.status === "generating_questions";
    const stageTitle = isFailed
      ? copy.importStageFailedTitle
      : isQuestions
        ? copy.importStageQuestionsTitle
        : copy.importStageAudioTitle;
    const rawStageLine = isFailed
      ? activeJob.errorMessage || "生成失败，请重试"
      : generationSpeechText;

    return (
      <div className={styles.progressStage} role="status" aria-live="polite">
        {!isFailed ? (
          <div className={styles.wave} aria-hidden="true">
            {WAVE_HEIGHTS.map((h, i) => (
              <span
                key={i}
                className={styles.waveBar}
                style={{ height: `${h}px`, animationDelay: `${-i * 85}ms` }}
              />
            ))}
          </div>
        ) : null}
        <h3 className={styles.progressTitle}>{stageTitle}</h3>
        <p className={styles.progressDetail}>
          {isFailed ? rawStageLine : <AssistantSpeechText text={rawStageLine} />}
        </p>
        {!isFailed && isAudioStage && showPeakHint ? (
          <p className={styles.peakHint}>{copy.importStageAudioPeakHint}</p>
        ) : null}
        <div className={styles.progressActions}>
          {isFailed ? (
            <>
              <Button
                variant="accent"
                plain
                onClick={() => {
                  setActiveJob(null);
                  void handleSubmit();
                }}
              >
                {copy.importStageRetry}
              </Button>
              <Button variant="frost" plain onClick={() => setActiveJob(null)}>
                {copy.importBackToEdit}
              </Button>
            </>
          ) : (
            <Button variant="frost" plain onClick={onClose}>
              {copy.importClose}
            </Button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      ref={hostRef}
      onDragOver={(e) => {
        e.preventDefault();
        if (!activeJob) setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
    >
      <DialogFrame
        title={copy.importModalTitle}
        description={copy.importModalSubtitle}
        size={isProofLayout ? "importWide" : "import"}
        headerAction={
          <button
            type="button"
            className={styles.closeButton}
            aria-label={copy.importClose}
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        }
        footer={
          activeJob || tab === "history" ? null : (
            <div className={styles.footerBar}>
              <div className={styles.footerMeta}>
                <div className={styles.footerTop}>
                  <span className={styles.examBadge}>
                    {fillTemplate(copy.importExamStyle, { exam: examName })}
                  </span>
                  <span className={styles.footerDivider} aria-hidden="true" />
                  <span className={styles.privacyTag}>
                    <LockIcon />
                    {copy.importPrivateOnly}
                  </span>
                </div>
                <div className={`${styles.quotaLine} ${quotaExhausted ? styles.warn : ""}`}>
                  {quotaLoading && !quota
                    ? copy.importQuotaLoading
                    : quotaExhausted
                      ? copy.importQuotaExhausted
                      : fillTemplate(copy.importQuotaRemaining, {
                          remaining: quota?.remaining ?? 1,
                        })}
                </div>
              </div>
              <Button
                variant="accent"
                plain
                disabled={!canSubmit}
                aria-label={disabledReason ? `${copy.importSubmit}（${disabledReason}）` : copy.importSubmit}
                onClick={() => void handleSubmit()}
              >
                {submitting ? copy.importSubmitting : copy.importSubmit}
              </Button>
            </div>
          )
        }
      >
        {activeJob ? (
          renderProgress()
        ) : (
          <>
            <div className={styles.toolsRow}>
              <GlassTabs
                label={copy.importModeLabel}
                value={tab}
                options={tabs}
                size="sm"
                onChange={(next) => {
                  setTab(next);
                  setConfirmSample(false);
                  setFileError(null);
                  setSubmitError(null);
                }}
              />
              {tab === "text" ? (
                confirmSample ? (
                  <div className={styles.inlineConfirm}>
                    <span>{copy.importSampleConfirm}</span>
                    <button
                      type="button"
                      className={styles.linkAction}
                      onClick={() => {
                        setTextDraft(SAMPLE_PASSAGE);
                        setConfirmSample(false);
                      }}
                    >
                      {copy.importSampleConfirmAction}
                    </button>
                    <button
                      type="button"
                      className={`${styles.linkAction} ${styles.linkActionMuted}`}
                      onClick={() => setConfirmSample(false)}
                    >
                      {copy.cancel}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={styles.linkAction}
                    onClick={handleFillSample}
                  >
                    {copy.importFillSample}
                  </button>
                )
              ) : null}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files) acceptFiles(e.target.files);
                e.target.value = "";
              }}
            />

            {tab === "history" ? (
              <div className={styles.historyPane}>
                {historyLoading ? (
                  <p className={styles.historyEmpty}>{copy.importHistoryLoading}</p>
                ) : historyError ? (
                  <div className={styles.historyEmpty}>
                    <p>{historyError}</p>
                    <Button
                      variant="frost"
                      size="compact"
                      plain
                      onClick={() => setHistoryReloadToken((n) => n + 1)}
                    >
                      {copy.retry}
                    </Button>
                  </div>
                ) : historyItems.length === 0 ? (
                  <div className={styles.historyEmpty}>
                    <p>{copy.importHistoryEmpty}</p>
                    <Button variant="frost" size="compact" plain onClick={() => setTab("text")}>
                      {copy.importTabText}
                    </Button>
                  </div>
                ) : (
                  <ScrollArea className={styles.historyScroll}>
                    <ul className={styles.historyList}>
                      {historyItems.map((item) => {
                        const d = new Date(item.createdAt);
                        const dateText = Number.isFinite(d.getTime())
                          ? `${d.getMonth() + 1}/${d.getDate()}`
                          : "";
                        return (
                          <li key={item.id}>
                            <button
                              type="button"
                              className={styles.historyCard}
                              onClick={() => {
                                onClose();
                                navigate(`/imported/${item.id}`);
                              }}
                            >
                              <div className={styles.historyMain}>
                                <strong className={styles.historyTitle}>{item.title}</strong>
                                <span className={styles.historyMeta}>
                                  {importExamLabel(item.exam)} · {formatEstimatedDuration(item.durationSec)} ·{" "}
                                  {item.questionCount} 道题{dateText ? ` · ${dateText}` : ""}
                                </span>
                              </div>
                              <span className={styles.historyAction}>{copy.importHistoryOpen} ›</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </ScrollArea>
                )}
              </div>
            ) : tab === "image" && photos.length === 0 ? (
              <button
                type="button"
                className={`${styles.dropzone} ${dragActive ? styles.dropzoneActive : ""}`}
                onClick={() => fileInputRef.current?.click()}
              >
                <span className={styles.dropIcon}>
                  <ImageUploadIcon />
                </span>
                <span className={styles.dropTitle}>{copy.importDropTitle}</span>
                <span className={styles.dropHint}>{copy.importDropSub1}</span>
                <span className={styles.dropHint}>{copy.importDropSub2}</span>
              </button>
            ) : (
              <div className={`${styles.work} ${isProofLayout ? styles.workProof : ""}`}>
                {isProofLayout && activePhoto ? (
                  <div className={styles.column}>
                    <div className={styles.fieldHead}>
                      <span className={styles.fieldLabel}>{copy.importOriginalImageLabel}</span>
                      <span className={styles.fieldMeta}>
                        {fillTemplate(copy.importImageIndexLabel, {
                          current: activePhotoIndex + 1,
                          total: photos.length,
                        })}
                      </span>
                    </div>
                    <div className={styles.previewFrame}>
                      <ScrollArea className={styles.previewScroll}>
                        <img
                          className={styles.previewImage}
                          src={activePhoto.url}
                          alt={fillTemplate(copy.importImageIndexLabel, {
                            current: activePhotoIndex + 1,
                            total: photos.length,
                          })}
                        />
                      </ScrollArea>
                    </div>
                    <div className={styles.photoBar}>
                      <div className={styles.photoGroup}>
                        {photos.length > 1
                          ? photos.map((p, idx) => (
                              <button
                                key={p.id}
                                type="button"
                                className={`${styles.photoChip} ${
                                  idx === activePhotoIndex ? styles.photoChipActive : ""
                                }`}
                                aria-pressed={idx === activePhotoIndex}
                                onClick={() => setActivePhotoIndex(idx)}
                              >
                                {fillTemplate(copy.importImageTabLabel, { index: idx + 1 })}
                              </button>
                            ))
                          : null}
                        <button
                          type="button"
                          className={styles.linkAction}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          {photos.length >= IMPORT_MAX_IMAGES
                            ? copy.importChangeImage
                            : copy.importAddImage}
                        </button>
                      </div>
                      <button
                        type="button"
                        className={`${styles.linkAction} ${styles.linkActionMuted}`}
                        onClick={() => handleRemovePhoto(activePhotoIndex)}
                      >
                        {copy.importRemoveImage}
                      </button>
                    </div>
                  </div>
                ) : null}

                <div className={styles.column}>
                  <div className={styles.fieldHead}>
                    <label htmlFor="import-material-textarea" className={styles.fieldLabel}>
                      {isProofLayout ? copy.importProofLabel : copy.importTextLabel}
                    </label>
                    <span
                      className={`${styles.fieldMeta} ${
                        validation.reason === "too_long" ? styles.warn : ""
                      }`}
                    >
                      {fillTemplate(copy.importWordCounter, { count: validation.wordCount })}
                    </span>
                  </div>
                  <textarea
                    id="import-material-textarea"
                    ref={textareaRef}
                    className={styles.textarea}
                    spellCheck={false}
                    value={currentText}
                    placeholder={
                      isProofLayout ? copy.importProofPlaceholder : copy.importTextPlaceholder
                    }
                    onChange={(e) => {
                      if (tab === "text") setTextDraft(e.target.value);
                      else setOcrDraft(e.target.value);
                      setConfirmSample(false);
                      setSubmitError(null);
                    }}
                    onSelect={(e) => {
                      const target = e.currentTarget;
                      setSelectionRange({
                        start: target.selectionStart,
                        end: target.selectionEnd,
                      });
                    }}
                    onKeyUp={(e) => {
                      const target = e.currentTarget;
                      setSelectionRange({
                        start: target.selectionStart,
                        end: target.selectionEnd,
                      });
                    }}
                    onMouseUp={(e) => {
                      const target = e.currentTarget;
                      setSelectionRange({
                        start: target.selectionStart,
                        end: target.selectionEnd,
                      });
                    }}
                  />
                  <div className={styles.fieldFoot}>
                    <span
                      className={
                        validation.reason === "too_short" || validation.reason === "too_long"
                          ? styles.warn
                          : undefined
                      }
                    >
                      {estimateText}
                    </span>
                    {showClipButton ? (
                      <button
                        type="button"
                        className={styles.linkAction}
                        onClick={handleUseSelection}
                      >
                        {copy.importUseSelection}
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            )}

            {ocrBusy ? (
              <div className={styles.ocrSpeechLine} role="status" aria-live="polite">
                <span className={styles.ocrStageTag}>{copy.importOcrRecognizing}</span>
                <span className={styles.ocrSpeechText}>
                  <AssistantSpeechText text={ocrSpeechText} />
                </span>
              </div>
            ) : null}

            {ocrError ? (
              <div className={`${styles.statusBanner} ${styles.statusBannerError}`} role="alert">
                <span>{ocrError}</span>
                <button
                  type="button"
                  className={styles.linkAction}
                  onClick={() => void runOcr(photos)}
                >
                  {copy.importOcrRetry}
                </button>
              </div>
            ) : null}

            {fileError ? (
              <div className={`${styles.statusBanner} ${styles.statusBannerError}`} role="alert">
                <span>{fileError}</span>
              </div>
            ) : null}

            {submitError ? (
              <div className={`${styles.statusBanner} ${styles.statusBannerError}`} role="alert">
                <span>{submitError}</span>
              </div>
            ) : null}
          </>
        )}
      </DialogFrame>
    </div>
  );
}
