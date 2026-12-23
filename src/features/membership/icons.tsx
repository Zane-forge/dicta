import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

export function CrownIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4L3 18z" />
      <path d="M5 21h14" />
    </svg>
  );
}

export function HeadphonesIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M4 13a8 8 0 0 1 16 0" />
      <rect x="3" y="13" width="4" height="7" rx="2" />
      <rect x="17" y="13" width="4" height="7" rx="2" />
    </svg>
  );
}

export function BookIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H12v18H6.5A2.5 2.5 0 0 0 4 23V5.5z" />
      <path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H12v18h5.5A2.5 2.5 0 0 1 20 23V5.5z" />
    </svg>
  );
}

export function ChatIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.4 0-2.7-.3-3.9-.9L3 21l1.4-5.2A8.5 8.5 0 1 1 21 12z" />
      <path d="M8.5 11.5h7" />
      <path d="M8.5 14.5h4.5" />
    </svg>
  );
}

export function UploadIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M12 16V4" />
      <path d="m7 9 5-5 5 5" />
      <path d="M4 20h16" />
    </svg>
  );
}

export function WaveIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M4 10v4" />
      <path d="M8 7v10" />
      <path d="M12 4v16" />
      <path d="M16 7v10" />
      <path d="M20 10v4" />
    </svg>
  );
}

export function MicIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
    </svg>
  );
}

export function CheckIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

export function ChevronRightIcon({ size = 15, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

export function ChevronLeftIcon({ size = 15, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="m15 6-6 6 6 6" />
    </svg>
  );
}

export function ChevronDownIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function CloseIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

export function WechatBadgeIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <rect width="24" height="24" rx="6" fill="var(--member-pay-wechat)" />
      <path
        d="M9.6 7.4c-2.6 0-4.6 1.7-4.6 3.8 0 1.2.6 2.2 1.7 3l-.4 1.5 1.7-.9c.5.1 1 .2 1.6.2h.3c-.1-.4-.2-.8-.2-1.2 0-2 1.9-3.6 4.4-3.6h.3c-.5-1.6-2.4-2.8-4.8-2.8Zm-1.5 2.7a.7.7 0 1 1 0-1.4.7.7 0 0 1 0 1.4Zm3 0a.7.7 0 1 1 0-1.4.7.7 0 0 1 0 1.4Z"
        fill="#fff"
      />
      <path
        d="M14.7 10.9c-2.2 0-3.9 1.4-3.9 3.1 0 1.7 1.7 3.1 3.9 3.1.5 0 .9-.1 1.4-.2l1.4.7-.3-1.2c.9-.6 1.4-1.5 1.4-2.4 0-1.7-1.7-3.1-3.9-3.1Zm-1.2 2.4a.6.6 0 1 1 0-1.2.6.6 0 0 1 0 1.2Zm2.5 0a.6.6 0 1 1 0-1.2.6.6 0 0 1 0 1.2Z"
        fill="#fff"
      />
    </svg>
  );
}

export function AlipayBadgeIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <rect width="24" height="24" rx="6" fill="var(--member-pay-alipay)" />
      <path
        d="M17.8 14.3c-1.5-.5-3-.9-3.9-1.2.5-.9.9-1.9 1.1-3h-2.5V8.9h3V7.8h-3V6.3h-1.4v1.5H8.2v1.1h2.9v1.2H8.7v1.1h4.6c-.2.7-.5 1.4-.9 2-1.2-.3-2.5-.5-3.4-.3-1.4.3-2.2 1.3-2 2.4.2 1.2 1.4 1.9 2.9 1.7 1.3-.2 2.4-.9 3.3-2 1.3.5 3.1 1.2 4.6 1.7v-2.4Zm-7.6 1.6c-.9.1-1.6-.2-1.7-.8-.1-.6.4-1.1 1.3-1.2.7-.1 1.5.1 2.4.4-.6.9-1.3 1.4-2 1.6Z"
        fill="#fff"
      />
    </svg>
  );
}

export function BenefitIcon({
  benefitKey,
  size = 16,
}: {
  benefitKey: "cetReview" | "aiFollowUp" | "importMaterial" | "mistakeDialogue" | "shadowingScore";
  size?: number;
}) {
  switch (benefitKey) {
    case "cetReview":
      return <BookIcon size={size} />;
    case "aiFollowUp":
      return <ChatIcon size={size} />;
    case "importMaterial":
      return <UploadIcon size={size} />;
    case "mistakeDialogue":
      return <WaveIcon size={size} />;
    case "shadowingScore":
      return <MicIcon size={size} />;
  }
}
