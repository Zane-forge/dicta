import { Button } from "../../components/Button";
import { DialogFrame } from "../../components/Modal";
import { ScrollArea } from "../../components/ScrollArea";
import { copy, fillTemplate } from "../../copy";
import styles from "./AuthDialog.module.css";
import { LEGAL_DOCUMENTS, type LegalDocKind } from "./legalCopy";

export function LegalModal({
  docKind,
  onClose,
}: {
  docKind: LegalDocKind;
  onClose: () => void;
}) {
  const doc = LEGAL_DOCUMENTS[docKind];
  const meta = fillTemplate(copy.legalVersionMeta, { version: doc.version, date: doc.updatedAt });

  return (
    <DialogFrame
      title={doc.title}
      description={meta}
      size="legal"
      layout="standalone"
      plain
      footer={
        <div className={styles.slot}>
          <Button variant="accent" size="large" plain onClick={onClose}>
            {copy.legalClose}
          </Button>
        </div>
      }
    >
      <ScrollArea className={styles.legalScroll} resetKey={doc.kind}>
        <div className={styles.legalBody}>
          {doc.sections.map((section) => (
            <section key={section.heading} className={styles.legalSection}>
              <h3 className={styles.legalHeading}>{section.heading}</h3>
              {section.paragraphs.map((text, index) => (
                <p key={index} className={styles.legalParagraph}>
                  {text}
                </p>
              ))}
            </section>
          ))}
          <div className={styles.pendingBox}>
            <p className={styles.pendingTitle}>{copy.legalPendingHeading}</p>
            <ul className={styles.pendingList}>
              {doc.pendingItems.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </div>
      </ScrollArea>
    </DialogFrame>
  );
}
