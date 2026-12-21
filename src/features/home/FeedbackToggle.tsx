import { useRef, useState } from "react";
import { Button } from "../../components/Button";
import { GlassAnchorPopover } from "../../components/GlassAnchorPopover";
import { GlassBadge } from "../../components/GlassBadge";
import { GlassTabs, type GlassTabOption } from "../../components/GlassTabs";
import { copy } from "../../copy";
import type { FeedbackCategory } from "../../lib/auth/types";
import toggleStyles from "./AppearanceToggle.module.css";
import styles from "./FeedbackToggle.module.css";
import { FeedbackIcon, ImageUploadIcon } from "./icons";
import { useFeedbackForm } from "./useFeedbackForm";

const CATEGORY_OPTIONS: readonly GlassTabOption<FeedbackCategory>[] = [
  { value: "feature", label: copy.feedbackCategoryFeature },
  { value: "content", label: copy.feedbackCategoryContent },
  { value: "experience", label: copy.feedbackCategoryExperience },
];

export function FeedbackToggle() {
  const [open, setOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const form = useFeedbackForm(() => setOpen(false));

  return (
    <GlassAnchorPopover
      label={copy.feedbackToggleLabel}
      ariaLabel={copy.feedbackToggleLabel}
      open={open}
      onOpenChange={setOpen}
      align="end"
      over="edge"
      triggerClassName={toggleStyles.toggle}
      panelClassName={styles.panel}
      triggerContent={
        <span className={toggleStyles.fontIconWrap}>
          <FeedbackIcon />
        </span>
      }
    >
      <div className={styles.form}>
        <div className={styles.header}>
          <h2 className={styles.title}>{copy.feedbackTitle}</h2>
          <GlassBadge text={copy.feedbackRewardBadge} />
        </div>

        <GlassTabs
          label={copy.feedbackCategoryLabel}
          options={CATEGORY_OPTIONS}
          value={form.category}
          onChange={form.setCategory}
          size="sm"
          fullWidth
        />

        <textarea
          className={styles.textarea}
          value={form.content}
          onChange={(e) => form.setContent(e.target.value)}
          onPaste={form.handlePaste}
          placeholder={copy.feedbackPlaceholder}
          aria-label={copy.feedbackTitle}
          maxLength={1000}
        />

        {form.imageDataUrl ? (
          <div className={styles.previewRow}>
            <div className={styles.thumbWrap}>
              <img className={styles.thumb} src={form.imageDataUrl} alt="" />
              <button
                type="button"
                className={styles.removeThumb}
                aria-label={copy.feedbackRemoveImage}
                onClick={form.clearImage}
              >
                ×
              </button>
            </div>
          </div>
        ) : null}

        {form.error ? (
          <p className={styles.error} role="alert">
            {form.error}
          </p>
        ) : null}

        <div className={styles.footer}>
          <button
            type="button"
            className={styles.uploadButton}
            aria-label={copy.feedbackAttachImage}
            title={copy.feedbackAttachImage}
            onClick={() => fileRef.current?.click()}
          >
            <ImageUploadIcon />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className={styles.fileInput}
            onChange={(e) => {
              const file = e.target.files?.[0] ?? null;
              e.target.value = "";
              void form.attachFile(file);
            }}
          />
          <Button
            variant="accent"
            size="compact"
            disabled={form.submitting || form.content.trim().length === 0}
            onClick={() => void form.handleSubmit()}
          >
            {form.submitting ? copy.feedbackSubmitting : copy.feedbackSubmit}
          </Button>
        </div>
      </div>
    </GlassAnchorPopover>
  );
}
