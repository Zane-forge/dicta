import { useState } from "react";
import { useAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { DialogFrame } from "../../components/Modal";
import { copy, fillTemplate } from "../../copy";
import type { UserProfile } from "../../lib/auth/types";
import styles from "./AuthDialog.module.css";

function syncLabel(status: string): string {
  switch (status) {
    case "syncing":
      return copy.accountSyncSyncing;
    case "synced":
      return copy.accountSyncSynced;
    case "offline":
      return copy.accountSyncOffline;
    case "error":
      return copy.accountSyncError;
    default:
      return copy.accountSyncSynced;
  }
}

export function SecurityModal({ user }: { user: UserProfile }) {
  const { syncState, syncNow, logout, logoutOthers, closeDialog } = useAuthSync();
  const [busy, setBusy] = useState<"logout" | "others" | "sync" | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  async function handleLogoutOthers() {
    if (busy) return;
    setErrorText(null);
    setBusy("others");
    try {
      await logoutOthers();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : copy.accountSyncError);
    } finally {
      setBusy(null);
    }
  }

  async function handleLogoutCurrent() {
    if (busy) return;
    setBusy("logout");
    try {
      await logout();
    } finally {
      setBusy(null);
    }
  }

  async function handleRetrySync() {
    if (busy) return;
    setBusy("sync");
    try {
      await syncNow();
    } finally {
      setBusy(null);
    }
  }

  return (
    <DialogFrame
      title={copy.securityModalTitle}
      size="auth"
      layout="standalone"
      plain
      footer={
        <div className={styles.slot}>
          <Button variant="frost" size="large" plain disabled={busy !== null} onClick={closeDialog}>
            {copy.closeLabel}
          </Button>
        </div>
      }
    >
      <div className={styles.infoList}>
        <div className={styles.infoRow}>
          <span className={styles.infoLabel}>{copy.securityPhoneLabel}</span>
          <span className={styles.infoValue}>{user.maskedPhone}</span>
        </div>
        <div className={styles.infoRow}>
          <span className={styles.infoLabel}>{copy.securityAgreementLabel}</span>
          <span className={styles.infoValue}>
            {fillTemplate(copy.securityAgreementMeta, {
              terms: user.termsVersion,
              privacy: user.privacyVersion,
            })}
          </span>
        </div>
        <div className={styles.infoRow}>
          <span className={styles.infoLabel}>{copy.securitySyncStatusLabel}</span>
          <span className={styles.infoValue}>{syncLabel(syncState.status)}</span>
        </div>
      </div>

      <div className={styles.actionStack}>
        {syncState.status === "offline" || syncState.status === "error" ? (
          <Button variant="local" size="default" plain disabled={busy !== null} onClick={() => void handleRetrySync()}>
            {copy.accountSyncRetry}
          </Button>
        ) : null}
        <Button variant="local" size="default" plain disabled={busy !== null} onClick={() => void handleLogoutOthers()}>
          {copy.securityLogoutOthers}
        </Button>
        <Button variant="accent" size="default" plain disabled={busy !== null} onClick={() => void handleLogoutCurrent()}>
          {copy.securityLogoutCurrent}
        </Button>
      </div>

      {errorText ? (
        <p className={styles.error} role="alert">
          {errorText}
        </p>
      ) : null}
    </DialogFrame>
  );
}
