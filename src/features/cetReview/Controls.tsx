import { Button } from "../../components/Button";
import { PlayIcon } from "../home/icons";
import { PauseIcon } from "../practice/icons";
import type { PassageAudioPlayer } from "./usePassageAudioPlayer";
import type { PassageRange } from "./types";
import s from "./CetReview.module.css";

export function SparkIcon() {
  return (
    <svg className={s.icon} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <path d="M10 4Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 4ZM19 2V8M16 5H22" />
    </svg>
  );
}

export function PinIcon() {
  return (
    <svg className={s.icon} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 9V4H9M15 4H20V9M20 15V20H15M9 20H4V15" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function BookIcon() {
  return (
    <svg className={s.icon} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20" />
    </svg>
  );
}

export function WaveIcon() {
  return (
    <svg className={s.icon} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12V14M7.5 8V18M12 4V20M16.5 7V17M21 10V14" />
    </svg>
  );
}

export function ResetIcon() {
  return (
    <svg className={s.icon} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 10a8 8 0 1 1 .7 6M4 4v6h6" />
    </svg>
  );
}

export function ChevronDownIcon() {
  return (
    <svg className={s.iconSm} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 10L12 15L17 10" />
    </svg>
  );
}

export function ArrowUpIcon() {
  return (
    <svg className={s.icon} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 19V5M5 12L12 5L19 12" />
    </svg>
  );
}

export function LocateButton({
  onClick,
  label = "定位原文",
  className = s.softBtn,
}: {
  onClick: () => void;
  label?: string;
  className?: string;
}) {
  return (
    <Button size="compact" plain className={className} onClick={onClick} icon={<PinIcon />}>
      {label}
    </Button>
  );
}

export function ClipButton({
  player,
  id,
  clip,
  label,
  className = s.actionBtn,
  ariaLabel,
}: {
  player: PassageAudioPlayer;
  id: string;
  clip: PassageRange;
  label: string;
  className?: string;
  ariaLabel?: string;
}) {
  const playing = player.active === id;
  return (
    <Button
      plain
      className={className}
      size="compact"
      icon={playing ? <PauseIcon /> : <PlayIcon />}
      aria-label={playing ? "暂停" : (ariaLabel ?? label)}
      aria-pressed={playing}
      onClick={() => player.play(id, clip)}
    >
      {label}
    </Button>
  );
}
