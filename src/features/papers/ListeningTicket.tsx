import { useState } from "react";
import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { CalendarDate } from "../../components/CalendarDate";
import { shanghaiDay } from "../../lib/calendar";
import type { PaperAttemptRecord } from "../../lib/papers/storage";
import { copy } from "../../copy";
import styles from "./ListeningTicket.module.css";

type Imprint = Pick<PaperAttemptRecord, "stamped" | "stampedAt">;

export function ListeningTicket({ heading, attempt, onStamp }: {
  heading: string;
  attempt: Imprint;
  onStamp: () => Imprint | null;
}) {
  const [imprint, setImprint] = useState<Imprint | null>(null);
  const stamped = attempt.stamped || imprint?.stamped;
  const stampedAt = attempt.stampedAt ?? imprint?.stampedAt;

  return (
    <section className={styles.ticket} aria-label={copy.listeningTicket}>
      <GlassPopover padding="none">
        <div className={styles.face}>
          {stamped && !stampedAt ? (
            <span className={styles.date} title="旧日签未记录盖章日期" aria-label="盖章日期未记录">—</span>
          ) : (
            <CalendarDate className={styles.date} day={stampedAt && shanghaiDay(Date.parse(stampedAt))} />
          )}
          <div className={styles.meta}>
            <h2>{copy.listeningTicket}</h2>
            <p title={heading}>{heading}</p>
          </div>
          <div className={styles.stub}>
            {stamped ? (
              <span role="status" aria-label="逐听 · 已听" className={styles.seal} data-land={Boolean(imprint)}>
                <span>逐听</span><strong>已听</strong>
              </span>
            ) : (
              <Button plain variant="local" className={styles.target} aria-label="给本次练习盖章" onClick={() => setImprint(onStamp())}>
                盖章
              </Button>
            )}
          </div>
        </div>
      </GlassPopover>
    </section>
  );
}
