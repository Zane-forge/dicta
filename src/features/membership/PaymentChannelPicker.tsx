import { membershipCopy } from "../../copy";
import type { PaymentChannel } from "../../lib/membership";
import { AlipayBadgeIcon, WechatBadgeIcon } from "./icons";
import styles from "./PaymentChannelPicker.module.css";

const ALL_CHANNELS: readonly { id: PaymentChannel; label: string }[] = [
  { id: "wechat", label: membershipCopy.channelWechat },
  { id: "alipay", label: membershipCopy.channelAlipay },
];

export function PaymentChannelPicker({
  value,
  availableChannels,
  disabled = false,
  onChange,
}: {
  value: PaymentChannel;
  availableChannels: readonly PaymentChannel[];
  disabled?: boolean;
  onChange: (next: PaymentChannel) => void;
}) {
  const hasAny = availableChannels.length > 0;
  return (
    <div className={styles.section}>
      <span className={styles.label}>{membershipCopy.paymentChannelLabel}</span>
      <div className={styles.grid} role="radiogroup" aria-label={membershipCopy.paymentChannelLabel}>
        {ALL_CHANNELS.map((item) => {
          const supported = availableChannels.includes(item.id);
          const selected = value === item.id && supported;
          return (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled || !supported}
              className={styles.option}
              data-selected={selected || undefined}
              onClick={() => onChange(item.id)}
            >
              <span className={styles.brand}>
                {item.id === "wechat" ? <WechatBadgeIcon size={20} /> : <AlipayBadgeIcon size={20} />}
                <span>{item.label}</span>
              </span>
              <span className={styles.radio} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      {!hasAny ? <p className={styles.unavailable}>{membershipCopy.channelUnavailable}</p> : null}
    </div>
  );
}
