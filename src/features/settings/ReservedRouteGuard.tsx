import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Modal } from "../../components/Modal";
import { SHADOWING_STORAGE_KEY } from "../../config";
import { copy, fillTemplate } from "../../copy";
import { readPaperActivityStore } from "../../lib/papers/storage";
import { formatPaperSetLabel, isPaperSetHeard } from "../../lib/preferences";
import { parseShadowingStore } from "../../lib/shadowing";
import { loadProgress } from "../../lib/storage";
import { getLearningStorage } from "../../lib/sync/scopedStorage";
import { useOptionalLearningSettings } from "./LearningSettingsProvider";

function isHeard(paperSetId: string): boolean {
  const storage = getLearningStorage();
  const progress = loadProgress(storage).store;
  const paperActivity = readPaperActivityStore(storage);
  let shadowing;
  try {
    const rawShadow = storage.getItem(SHADOWING_STORAGE_KEY);
    if (rawShadow) {
      shadowing = parseShadowingStore(JSON.parse(rawShadow) as unknown) ?? undefined;
    }
  } catch {
    shadowing = undefined;
  }
  return isPaperSetHeard(paperSetId, progress, paperActivity, { shadowing });
}

/**
 * 路由级真题保护守卫：
 * 直接输入 URL 或通过任意外部跳转访问已保留套卷时，在用户确认前阻止渲染练习内容与自动播音。
 */
export function ReservedRouteGuard({
  paperSetId,
  bookTitle,
  fallbackPath,
  children,
}: {
  paperSetId: string | null;
  bookTitle?: string;
  fallbackPath: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const settings = useOptionalLearningSettings();

  if (!paperSetId || !settings || !settings.isSetReserved(paperSetId)) {
    return <>{children}</>;
  }

  const label = formatPaperSetLabel(paperSetId, bookTitle);
  const heard = isHeard(paperSetId);

  return (
    <Modal
      mode="confirm"
      primaryButton="cancel"
      title={copy.reserveGuardTitle}
      description={fillTemplate(
        heard ? copy.reserveGuardHeardBody : copy.reserveGuardUnheardBody,
        { label },
      )}
      cancelLabel={copy.reserveGuardKeep}
      confirmLabel={copy.reserveGuardReleaseAndStart}
      onClose={() => navigate(fallbackPath, { replace: true })}
      onConfirm={() => {
        settings.releasePaperReservation(paperSetId);
      }}
    />
  );
}
