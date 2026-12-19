import { useMemo } from "react";
import { useAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { GlassBadge } from "../../components/GlassBadge";
import { GlassDropdownMenu, type GlassMenuEntry } from "../../components/GlassDropdownMenu";
import { PresetAvatar } from "../../components/PresetAvatar";
import { copy, fillTemplate } from "../../copy";
import { DEFAULT_POINT_POLICY } from "../../lib/points/rules";
import styles from "./AccountEntry.module.css";

function syncHintText(status: string, conflictsCount: number): string {
  if (conflictsCount > 0) return fillTemplate(copy.accountSyncConflicts, { count: conflictsCount });
  if (status === "syncing") return copy.accountSyncSyncing;
  if (status === "offline") return copy.accountSyncOffline;
  if (status === "error") return copy.accountSyncError;
  return copy.accountSyncSynced;
}

export function AccountEntry() {
  const {
    authReady,
    user,
    syncState,
    openAuthModal,
    openProfileModal,
    openSecurityModal,
    openPointsModal,
    openLegalModal,
    openConflictsModal,
    logout,
  } = useAuthSync();

  const conflictsCount = syncState.conflicts.length;

  const pointsBalance = user?.pointsBalance ?? 0;

  const menuItems = useMemo<GlassMenuEntry[]>(() => {
    const items: GlassMenuEntry[] = [
      { value: "points", label: fillTemplate(copy.accountPointsWithBalance, { points: pointsBalance }) },
      { value: "profile", label: copy.accountProfileEdit },
      { value: "security", label: copy.accountSecurity },
    ];
    if (conflictsCount > 0) {
      items.push({
        value: "conflicts",
        label: fillTemplate(copy.accountSyncConflicts, { count: conflictsCount }),
      });
    }
    items.push(
      { value: "terms", label: copy.accountTerms },
      { value: "privacy", label: copy.accountPrivacy },
      { value: "logout", label: copy.accountLogout, destructive: true },
    );
    return items;
  }, [conflictsCount, pointsBalance]);

  if (!user) {
    const registerBonusBadge = fillTemplate(copy.authRegisterBonusBadge, {
      points: DEFAULT_POINT_POLICY.registerBonus,
    });
    return (
      <div className={styles.menuWrap} data-glass-skip="">
        <Button
          variant="nav"
          plain
          className={styles.guestBtn}
          icon={<PresetAvatar avatarId="avatar-1" size="sm" />}
          iconPosition="start"
          aria-label={`${copy.accountGuestTitle}，${registerBonusBadge}`}
          onClick={openAuthModal}
        >
          <span className={styles.textCol}>
            <span className={styles.primaryText}>{copy.accountGuestTitle}</span>
            <span className={styles.secondaryText}>{copy.accountGuestHint}</span>
          </span>
        </Button>
        {authReady ? <GlassBadge text={registerBonusBadge} className={styles.guestBadge} /> : null}
      </div>
    );
  }

  const statusToneClass =
    conflictsCount > 0 || syncState.status === "error"
      ? styles.dotError
      : syncState.status === "offline"
        ? styles.dotWarn
        : styles.dotOk;

  function handleSelect(value: string) {
    if (value === "points") openPointsModal();
    else if (value === "profile") openProfileModal();
    else if (value === "security") openSecurityModal();
    else if (value === "conflicts") openConflictsModal();
    else if (value === "terms") openLegalModal("terms", false);
    else if (value === "privacy") openLegalModal("privacy", false);
    else if (value === "logout") void logout();
  }

  return (
    <div className={styles.menuWrap} data-glass-skip="">
      <GlassDropdownMenu
        label={user.nickname}
        ariaLabel={copy.accountMenuLabel}
        items={menuItems}
        onSelect={handleSelect}
        side="top"
        align="start"
        over="edge"
        plain
        triggerClassName={styles.accountTrigger}
        triggerContent={
          <span className={styles.triggerInner}>
            <PresetAvatar avatarId={user.avatarId} size="sm" />
            <span className={styles.textCol}>
              <span className={styles.primaryText}>{user.nickname}</span>
              <span className={styles.statusRow}>
                <span className={`${styles.dot} ${statusToneClass}`} aria-hidden />
                <span className={styles.secondaryText}>{syncHintText(syncState.status, conflictsCount)}</span>
              </span>
            </span>
          </span>
        }
      />
    </div>
  );
}
