import { useEffect, useRef, useState } from "react";
import { useAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { GlassBadge } from "../../components/GlassBadge";
import { DialogFrame } from "../../components/Modal";
import {
  LEGAL_PRIVACY_VERSION,
  LEGAL_TERMS_VERSION,
  SMS_CODE_MAX_LENGTH,
  SMS_CODE_MIN_LENGTH,
  SMS_RESEND_SECONDS,
} from "../../config";
import { copy, fillTemplate } from "../../copy";
import { sendSmsCode, verifySmsLogin } from "../../lib/auth/api";
import { ApiError } from "../../lib/auth/types";
import { DEFAULT_POINT_POLICY } from "../../lib/points/rules";
import styles from "./AuthDialog.module.css";

const PHONE_REGEX = /^1[3-9]\d{9}$/;
const CODE_REGEX = new RegExp(`^\\d{${SMS_CODE_MIN_LENGTH},${SMS_CODE_MAX_LENGTH}}$`);

export function AuthModal({ hidden = false }: { hidden?: boolean }) {
  const { openLegalModal, closeDialog, completeLogin, showNotice } = useAuthSync();
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [sending, setSending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const sendingRef = useRef(false);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setCooldown((c) => Math.max(0, c - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const cleanPhone = phone.trim();
  const cleanCode = code.trim();

  async function handleSendCode() {
    if (sendingRef.current || cooldown > 0) return;
    if (!PHONE_REGEX.test(cleanPhone)) {
      setErrorText(copy.authInvalidPhone);
      return;
    }
    setErrorText(null);
    sendingRef.current = true;
    setSending(true);
    try {
      const res = await sendSmsCode(cleanPhone);
      setCooldown(res.cooldownSeconds || SMS_RESEND_SECONDS);
      showNotice("success", copy.authCodeSentNotice);
    } catch (err) {
      if (err instanceof ApiError && err.retryAfterSeconds && err.retryAfterSeconds > 0) {
        setCooldown(err.retryAfterSeconds);
      }
      setErrorText(err instanceof Error ? err.message : copy.authInvalidPhone);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  async function handleSubmit() {
    if (submittingRef.current) return;
    if (!PHONE_REGEX.test(cleanPhone)) {
      setErrorText(copy.authInvalidPhone);
      return;
    }
    if (!CODE_REGEX.test(cleanCode)) {
      setErrorText(copy.authInvalidCode);
      return;
    }
    if (!agreed) {
      setErrorText(copy.authNeedAgreement);
      return;
    }
    setErrorText(null);
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await verifySmsLogin({
        phone: cleanPhone,
        code: cleanCode,
        agreedLegal: true,
        termsVersion: LEGAL_TERMS_VERSION,
        privacyVersion: LEGAL_PRIVACY_VERSION,
      });
      await completeLogin(res.user, res.isNewUser, res.registrationPointsGranted);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : copy.authInvalidCode);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const sendLabel = sending
    ? copy.authSendingCode
    : cooldown > 0
      ? fillTemplate(copy.authResendCountdown, { seconds: cooldown })
      : copy.authSendCode;

  if (hidden) return null;

  const registerBonusBadge = fillTemplate(copy.authRegisterBonusBadge, {
    points: DEFAULT_POINT_POLICY.registerBonus,
  });

  return (
    <DialogFrame
      title={copy.authModalTitle}
      description={copy.authModalSubtitle}
      headerAction={<GlassBadge text={registerBonusBadge} plain />}
      size="auth"
      layout="standalone"
      plain
      footer={
        <>
          <div className={styles.slot}>
            <Button variant="frost" size="large" plain disabled={submitting} onClick={closeDialog}>
              {copy.authContinueGuest}
            </Button>
          </div>
          <div className={styles.slot}>
            <Button variant="accent" size="large" plain disabled={submitting} onClick={() => void handleSubmit()}>
              {submitting ? copy.authSubmitting : copy.authSubmit}
            </Button>
          </div>
        </>
      }
    >
      <div className={styles.form}>
        <label className={styles.field}>
          <span className={styles.label}>{copy.authPhoneLabel}</span>
          <input
            className={styles.input}
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            maxLength={11}
            placeholder={copy.authPhonePlaceholder}
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
          />
        </label>

        <label className={styles.field}>
          <span className={styles.label}>{copy.authCodeLabel}</span>
          <div className={styles.inputRow}>
            <input
              className={styles.input}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={SMS_CODE_MAX_LENGTH}
              placeholder={copy.authCodePlaceholder}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            />
            <Button
              variant="local"
              size="default"
              plain
              className={styles.sendBtn}
              disabled={sending || cooldown > 0}
              onClick={() => void handleSendCode()}
            >
              {sendLabel}
            </Button>
          </div>
        </label>

        <div className={styles.agreement}>
          <input
            id="dicta-auth-agree"
            className={styles.checkbox}
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
          />
          <label htmlFor="dicta-auth-agree">
            {copy.authAgreePrefix}
            <button type="button" className={styles.linkBtn} onClick={() => openLegalModal("terms", true)}>
              {copy.accountTerms}
            </button>
            {copy.authAgreeAnd}
            <button type="button" className={styles.linkBtn} onClick={() => openLegalModal("privacy", true)}>
              {copy.accountPrivacy}
            </button>
          </label>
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
