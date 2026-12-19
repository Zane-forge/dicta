import { useState } from "react";
import { PRESET_AVATARS, resolveAvatarUrl } from "../config";
import styles from "./PresetAvatar.module.css";

export function PresetAvatar({
  avatarId,
  previewSrc,
  size = "sm",
  selected = false,
}: {
  avatarId: string;
  previewSrc?: string;
  size?: "sm" | "md" | "lg";
  selected?: boolean;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const resolved = previewSrc ?? resolveAvatarUrl(avatarId);
  const src = failedSrc === resolved ? PRESET_AVATARS[0].src : resolved;
  const sizeClass = size === "lg" ? styles.lg : size === "md" ? styles.md : styles.sm;
  const classes = [styles.avatar, sizeClass, selected ? styles.selected : ""].filter(Boolean).join(" ");

  return (
    <span className={classes} aria-hidden>
      <img
        className={styles.image}
        src={src}
        alt=""
        onError={() => {
          if (src !== PRESET_AVATARS[0].src) setFailedSrc(resolved);
        }}
      />
    </span>
  );
}
