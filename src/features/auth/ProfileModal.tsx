import { useEffect, useRef, useState } from "react";
import { useAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { DialogFrame } from "../../components/Modal";
import { PresetAvatar } from "../../components/PresetAvatar";
import { CUSTOM_AVATAR_PREFIX, NICKNAME_MAX_LENGTH, PRESET_AVATARS } from "../../config";
import { copy } from "../../copy";
import { prepareAvatarUpload } from "../../lib/auth/avatarImage";
import type { UserProfile } from "../../lib/auth/types";
import styles from "./AuthDialog.module.css";

export function ProfileModal({ user }: { user: UserProfile }) {
  const { updateProfile, uploadAvatar, closeDialog } = useAuthSync();
  const [nickname, setNickname] = useState(user.nickname);
  const [presetId, setPresetId] = useState<string | null>(
    user.avatarId.startsWith(CUSTOM_AVATAR_PREFIX) ? null : user.avatarId,
  );
  const [pendingBlob, setPendingBlob] = useState<Blob | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    };
  }, [pendingPreviewUrl]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setErrorText(null);
    setProcessing(true);
    try {
      const blob = await prepareAvatarUpload(file);
      const nextUrl = URL.createObjectURL(blob);
      setPendingBlob(blob);
      setPendingPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      setPresetId(null);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : copy.profileAvatarDecodeError);
    } finally {
      setProcessing(false);
    }
  }

  function handleSelectPreset(id: string) {
    setErrorText(null);
    setPendingBlob(null);
    setPendingPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setPresetId(id);
  }

  async function handleSave() {
    if (saving || processing) return;
    const clean = nickname.trim();
    if (clean.length === 0 || clean.length > NICKNAME_MAX_LENGTH) {
      setErrorText(copy.profileNicknameInvalid);
      return;
    }
    setErrorText(null);
    setSaving(true);
    try {
      if (pendingBlob) {
        const nicknameChanged = clean !== user.nickname;
        await uploadAvatar(pendingBlob, { silent: nicknameChanged });
        if (nicknameChanged) {
          await updateProfile({ nickname: clean });
        }
      } else {
        const patch: { nickname: string; avatarId?: string } = { nickname: clean };
        if (presetId) patch.avatarId = presetId;
        await updateProfile(patch);
      }
      closeDialog();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : copy.profileNicknameInvalid);
    } finally {
      setSaving(false);
    }
  }

  const busy = saving || processing;

  return (
    <DialogFrame
      title={copy.profileModalTitle}
      size="auth"
      layout="standalone"
      plain
      footer={
        <>
          <div className={styles.slot}>
            <Button variant="frost" size="large" plain disabled={busy} onClick={closeDialog}>
              {copy.cancel}
            </Button>
          </div>
          <div className={styles.slot}>
            <Button variant="accent" size="large" plain disabled={busy} onClick={() => void handleSave()}>
              {saving ? copy.profileSaving : copy.profileSave}
            </Button>
          </div>
        </>
      }
    >
      <div className={styles.form}>
        <label className={styles.field}>
          <span className={styles.label}>{copy.profileNicknameLabel}</span>
          <input
            className={styles.input}
            type="text"
            maxLength={NICKNAME_MAX_LENGTH}
            placeholder={copy.profileNicknamePlaceholder}
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
          />
        </label>

        <div className={styles.field}>
          <span className={styles.label}>{copy.profileAvatarLabel}</span>

          <div className={styles.avatarUploadRow}>
            <PresetAvatar
              avatarId={presetId ?? user.avatarId}
              previewSrc={pendingPreviewUrl ?? undefined}
              size="lg"
            />
            <div className={styles.avatarUploadCol}>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className={styles.srOnlyInput}
                onChange={(e) => void handleFileChange(e)}
              />
              <div>
                <Button
                  variant="frost"
                  size="compact"
                  plain
                  disabled={busy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {processing ? copy.profileAvatarProcessing : copy.profileAvatarUpload}
                </Button>
              </div>
              <span className={styles.hint}>{copy.profileAvatarUploadHint}</span>
            </div>
          </div>

          <span className={styles.hint}>{copy.profileAvatarPresetLabel}</span>
          <div className={styles.avatarGrid} role="radiogroup" aria-label={copy.profileAvatarPresetLabel}>
            {PRESET_AVATARS.map(({ id, label }) => {
              const selected = !pendingBlob && presetId === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={label}
                  className={styles.avatarChoice}
                  onClick={() => handleSelectPreset(id)}
                >
                  <PresetAvatar avatarId={id} size="md" selected={selected} />
                </button>
              );
            })}
          </div>
        </div>

        {errorText ? (
          <p className={styles.error} role="alert">
            {errorText}
          </p>
        ) : null}
      </div>
    </DialogFrame>
  );
}
