import { useCallback, useState, type ClipboardEvent } from "react";
import { useAuthSync } from "../../components/AuthSyncProvider";
import { useExam } from "../../components/ExamProvider";
import { useVisualMode } from "../../components/VisualModeProvider";
import { copy } from "../../copy";
import { submitFeedback } from "../../lib/auth/api";
import { ApiError, type FeedbackCategory } from "../../lib/auth/types";

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("read failed"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

export function useFeedbackForm(onSubmitted: () => void) {
  const { user, showNotice } = useAuthSync();
  const { exam } = useExam();
  const { mode, appearance } = useVisualMode();

  const [category, setCategory] = useState<FeedbackCategory>("feature");
  const [content, setContent] = useState("");
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const attachFile = useCallback(async (file: File | null) => {
    if (!file) return;
    if (!ALLOWED_MIME.has(file.type)) {
      setError(copy.feedbackImageBadType);
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError(copy.feedbackImageTooLarge);
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setImageDataUrl(dataUrl);
      setError(null);
    } catch {
      setError(copy.feedbackImageBadType);
    }
  }, []);

  const handlePaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            void attachFile(file);
            return;
          }
        }
      }
    },
    [attachFile],
  );

  const handleSubmit = useCallback(async () => {
    const trimmed = content.trim();
    if (!trimmed) {
      setError(copy.feedbackEmptyError);
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await submitFeedback(
        {
          category,
          content: trimmed,
          ...(imageDataUrl ? { imageDataUrl } : {}),
          pagePath: typeof window !== "undefined" ? window.location.hash || "/" : "/",
          exam,
          visualMode: mode,
          appearance,
        },
        user?.id,
      );
      setContent("");
      setImageDataUrl(null);
      setCategory("feature");
      onSubmitted();
      showNotice(
        "success",
        result.rewardEligible && result.rewardPoints > 0
          ? copy.feedbackSubmittedLoggedIn
          : copy.feedbackSubmittedGuest,
      );
    } catch (err) {
      const message = err instanceof ApiError && err.status > 0 ? err.message : copy.feedbackSubmitFailed;
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [appearance, category, content, exam, imageDataUrl, mode, onSubmitted, showNotice, submitting, user]);

  return {
    category,
    setCategory,
    content,
    setContent: (next: string) => {
      setContent(next);
      if (error) setError(null);
    },
    imageDataUrl,
    clearImage: () => setImageDataUrl(null),
    attachFile,
    handlePaste,
    handleSubmit,
    error,
    submitting,
  };
}
