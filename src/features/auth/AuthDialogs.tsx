import { useAuthSync } from "../../components/AuthSyncProvider";
import { Modal } from "../../components/Modal";
import { copy, fillTemplate, guestImportSummary } from "../../copy";
import { PointsModal } from "../points/PointsModal";
import { AuthModal } from "./AuthModal";
import { LegalModal } from "./LegalModal";
import { ProfileModal } from "./ProfileModal";
import { SecurityModal } from "./SecurityModal";
import { SyncConflictModal } from "./SyncConflictModal";

export function AuthDialogs() {
  const {
    user,
    activeDialog,
    closeDialog,
    confirmGuestImport,
    skipGuestImport,
  } = useAuthSync();

  const legalFromAuth = activeDialog?.kind === "legal" && Boolean(activeDialog.returnToAuth);
  const showAuth = activeDialog?.kind === "auth" || legalFromAuth;

  return (
    <>
      {showAuth ? <AuthModal hidden={legalFromAuth} /> : null}
      {activeDialog?.kind === "legal" ? (
        <LegalModal docKind={activeDialog.doc} onClose={closeDialog} />
      ) : null}
      {activeDialog?.kind === "profile" && user ? <ProfileModal user={user} /> : null}
      {activeDialog?.kind === "security" && user ? <SecurityModal user={user} /> : null}
      {activeDialog?.kind === "points" && user ? <PointsModal user={user} /> : null}
      {activeDialog?.kind === "conflicts" && user ? <SyncConflictModal /> : null}
      {activeDialog?.kind === "guestImport" && user ? (
        <Modal
          mode="confirm"
          layout="standalone"
          plain
          title={copy.guestImportTitle}
          description={fillTemplate(copy.guestImportDescription, {
            summary: guestImportSummary(activeDialog.summary),
          })}
          cancelLabel={copy.guestImportSkip}
          confirmLabel={copy.guestImportConfirm}
          onClose={skipGuestImport}
          onConfirm={() => void confirmGuestImport()}
        />
      ) : null}
    </>
  );
}
